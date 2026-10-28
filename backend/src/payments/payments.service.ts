import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { MockPaymentGatewayService } from './mock-payment-gateway.service';
import {
  LoyaltyTransactionStatus,
  LoyaltyTransactionType,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import { InventoryService } from '../inventory/inventory.service';
import { OrderStatus } from '../orders/order-status.enum';
import { randomUUID } from 'node:crypto';

type PaymentProcessResult = {
  success: boolean;
  message: string;
  orderId: string;
  paymentId: string;
  amount: number;
  status: PaymentStatus;
  gateway: {
    name: string;
    transactionId: string;
    paymentUrl: string;
    qrCodeDataUrl: string;
  };
  mockEmail:
    | ReturnType<MockPaymentGatewayService['createConfirmationEmail']>['email']
    | null;
};

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentGateway: MockPaymentGatewayService,
    private readonly inventoryService: InventoryService,
  ) {}

  async processPayment(
    userId: string,
    dto: CreatePaymentDto,
    idempotencyKey: string,
  ) {
    let paymentResult: PaymentProcessResult;
    try {
      paymentResult = await this.prisma.$transaction(async (transaction) => {
        const lockedOrders = await transaction.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "Order"
          WHERE "id" = ${dto.orderId} AND "userId" = ${userId}
          FOR UPDATE
        `;
        if (lockedOrders.length === 0) {
          throw new NotFoundException('Không tìm thấy đơn hàng cần thanh toán');
        }

        const order = await transaction.order.findFirst({
          where: { id: dto.orderId, userId },
          select: {
            id: true,
            status: true,
            total: true,
            pointsRedeemed: true,
            user: { select: { email: true } },
          },
        });
        if (!order || !order.user?.email) {
          throw new NotFoundException('Không tìm thấy đơn hàng cần thanh toán');
        }
        if (order.status === OrderStatus.CANCELLED) {
          throw new ConflictException(
            'Không thể tạo thanh toán cho đơn hàng đã hủy',
          );
        }

        const existingPayment = await transaction.payment.findUnique({
          where: { idempotencyKey },
          include: {
            order: {
              select: {
                id: true,
                userId: true,
                user: { select: { email: true } },
              },
            },
          },
        });

        if (existingPayment) {
          return this.replayExistingPayment(existingPayment, userId, dto);
        }

        if (order.pointsRedeemed > 0) {
          const reservation =
            await transaction.loyaltyTransaction.findFirst({
              where: {
                orderId: order.id,
                type: LoyaltyTransactionType.REDEEM,
                status: LoyaltyTransactionStatus.RESERVED,
              },
              select: { id: true },
            });
          if (!reservation) {
            throw new ConflictException(
              'Điểm đổi chưa được giữ lại cho đơn hàng',
            );
          }
        }

        const payment = await transaction.payment.create({
          data: {
            orderId: order.id,
            idempotencyKey,
            amount: order.total,
            method: dto.method,
          },
        });

        const gatewaySession = await this.paymentGateway.initializePayment({
          orderId: order.id,
          amount: order.total,
          method: dto.method,
        });
        const mockEmail = this.paymentGateway.createConfirmationEmail({
          customerEmail: order.user.email,
          orderId: order.id,
          amount: order.total,
          transactionId: gatewaySession.transactionId,
          method: dto.method,
        });

        await transaction.payment.update({
          where: { id: payment.id },
          data: {
            providerTransactionId: gatewaySession.transactionId,
            gatewayPaymentUrl: gatewaySession.paymentUrl,
            confirmationTokenHash: mockEmail.tokenHash,
            expiresAt: mockEmail.expiresAt,
            testAccount: mockEmail.testAccount,
            testCredentialHash: mockEmail.testCredentialHash,
          },
        });

        return {
          success: true,
          message: 'Đã khởi tạo yêu cầu thanh toán tại cổng thanh toán thử nghiệm',
          orderId: order.id,
          paymentId: payment.id,
          amount: order.total,
          status: PaymentStatus.PENDING,
          gateway: {
            name: 'BrewLite Mock Payment Gateway',
            transactionId: gatewaySession.transactionId,
            paymentUrl: gatewaySession.paymentUrl,
            qrCodeDataUrl: gatewaySession.qrCodeDataUrl,
          },
          mockEmail: mockEmail.email,
        };
      });
    } catch (error) {
      const isUniqueKeyConflict =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002';
      if (!isUniqueKeyConflict && !(error instanceof ConflictException)) {
        throw error;
      }

      const existingPayment = await this.prisma.payment.findUnique({
        where: { idempotencyKey },
        include: {
          order: {
            select: {
              id: true,
              userId: true,
              user: { select: { email: true } },
            },
          },
        },
      });

      if (existingPayment) {
        paymentResult = await this.replayExistingPayment(
          existingPayment,
          userId,
          dto,
        );
      } else if (isUniqueKeyConflict) {
        throw new ConflictException(
          'Idempotency-Key đã được sử dụng cho một yêu cầu thanh toán khác',
        );
      } else {
        throw error;
      }
    }

    if (dto.simulateFail && paymentResult.status === PaymentStatus.PENDING) {
      const confirmationUrl = paymentResult.mockEmail?.confirmationUrl;
      const confirmationToken = confirmationUrl
        ? new URL(confirmationUrl).searchParams.get('token')
        : null;

      if (!confirmationToken) {
        throw new ConflictException(
          'Không thể mô phỏng thất bại: thiếu liên kết xác nhận giao dịch',
        );
      }

      const failureResult = await this.requestGatewayConfirmation(
        confirmationToken,
        PaymentStatus.PAYMENT_FAILED,
      );
      return {
        ...paymentResult,
        status: PaymentStatus.PAYMENT_FAILED,
        message: failureResult.message,
      };
    }

    return paymentResult;
  }

  async requestGatewayConfirmation(
    token: string,
    requestedStatus: 'PAID' | 'PAYMENT_FAILED' = PaymentStatus.PAID,
  ) {
    const confirmationTokenHash = this.paymentGateway.hashConfirmationToken(token);

    const payment = await this.prisma.payment.findFirst({
      where: { confirmationTokenHash },
      select: {
        status: true,
        amount: true,
        providerTransactionId: true,
        expiresAt: true,
        order: { select: { id: true } },
      },
    });

    if (!payment?.providerTransactionId) {
      throw new NotFoundException(
        'Liên kết xác nhận không hợp lệ hoặc đã được sử dụng',
      );
    }

    if (payment.status === PaymentStatus.PAID) {
      return {
        success: true,
        status: PaymentStatus.PAID,
        orderId: payment.order.id,
        message: 'Giao dịch này đã được xác nhận trước đó',
      };
    }

    if (payment.status !== PaymentStatus.PENDING) {
      throw new ConflictException('Giao dịch này không còn ở trạng thái chờ');
    }

    const status =
      payment.expiresAt && payment.expiresAt.getTime() > Date.now()
        ? requestedStatus
        : PaymentStatus.PAYMENT_FAILED;

    return this.paymentGateway.sendPaymentWebhook({
      eventId: randomUUID(),
      transactionId: payment.providerTransactionId,
      amount: payment.amount,
      status,
      occurredAt: new Date().toISOString(),
    });
  }

  async getOrderPaymentStatus(userId: string, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, userId },
      select: {
        id: true,
        status: true,
        payments: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { status: true },
        },
      },
    });

    if (!order) {
      throw new NotFoundException('Không tìm thấy đơn hàng');
    }

    return {
      orderId: order.id,
      orderStatus: order.status,
      paymentStatus: order.payments[0]?.status ?? null,
    };
  }

  async handleGatewayWebhook(
    payload: {
      eventId: string;
      transactionId: string;
      amount: number;
      status: 'PAID' | 'PAYMENT_FAILED';
      occurredAt: string;
    },
    signature: string,
  ) {
    if (!this.paymentGateway.verifyWebhookSignature(payload, signature)) {
      throw new ConflictException('Chữ ký webhook không hợp lệ');
    }

    return this.prisma.$transaction(async (transaction) => {
      const paymentReference = await transaction.payment.findFirst({
        where: { providerTransactionId: payload.transactionId },
        select: { order: { select: { id: true } } },
      });

      if (!paymentReference) {
        throw new NotFoundException('Không tìm thấy giao dịch của webhook');
      }

      const lockedOrders = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Order"
        WHERE "id" = ${paymentReference.order.id}
        FOR UPDATE
      `;
      if (lockedOrders.length === 0) {
        throw new NotFoundException('Không tìm thấy đơn hàng của giao dịch');
      }

      const payment = await transaction.payment.findFirst({
        where: { providerTransactionId: payload.transactionId },
        select: {
          id: true,
          amount: true,
          status: true,
          order: {
            select: {
              id: true,
              userId: true,
              status: true,
              pointsRedeemed: true,
              items: { select: { productId: true, qty: true } },
            },
          },
        },
      });
      if (!payment) {
        throw new NotFoundException('Không tìm thấy giao dịch của webhook');
      }

      if (payment.amount !== payload.amount) {
        throw new ConflictException(
          'Số tiền webhook không khớp với giao dịch',
        );
      }

      const nextStatus =
        payload.status === PaymentStatus.PAID
          ? PaymentStatus.PAID
          : PaymentStatus.PAYMENT_FAILED;
      if (payment.status === nextStatus) {
        return {
          success: true,
          duplicate: true,
          status: payment.status,
          orderId: payment.order.id,
        };
      }
      if (payment.status !== PaymentStatus.PENDING) {
        throw new ConflictException(
          'Giao dịch đã được xử lý với trạng thái khác',
        );
      }

      if (payment.order.status !== OrderStatus.PENDING) {
        throw new ConflictException(
          'Đơn hàng không còn ở trạng thái chờ thanh toán',
        );
      }

      if (nextStatus === PaymentStatus.PAID) {
        await this.inventoryService.reserveStockInTransaction(
          transaction,
          payment.order.items,
        );
      }

      const nextOrderStatus =
        nextStatus === PaymentStatus.PAID
          ? OrderStatus.PAID
          : OrderStatus.PAYMENT_FAILED;
      const paymentUpdate = await transaction.payment.updateMany({
        where: { id: payment.id, status: PaymentStatus.PENDING },
        data: { status: nextStatus },
      });
      const orderUpdate = await transaction.order.updateMany({
        where: { id: payment.order.id, status: OrderStatus.PENDING },
        data: { status: nextOrderStatus },
      });

      if (paymentUpdate.count !== 1 || orderUpdate.count !== 1) {
        throw new ConflictException(
          'Giao dịch vừa được xử lý bởi yêu cầu khác',
        );
      }

      if (payment.order.pointsRedeemed > 0) {
        const reservation = await transaction.loyaltyTransaction.findFirst({
          where: {
            orderId: payment.order.id,
            type: LoyaltyTransactionType.REDEEM,
            status: LoyaltyTransactionStatus.RESERVED,
          },
          orderBy: { createdAt: 'desc' },
        });
        if (!reservation) {
          throw new ConflictException(
            'Không tìm thấy điểm đã giữ cho đơn hàng',
          );
        }

        if (nextStatus === PaymentStatus.PAID) {
          const reservationUpdate =
            await transaction.loyaltyTransaction.updateMany({
              where: {
                id: reservation.id,
                status: LoyaltyTransactionStatus.RESERVED,
              },
              data: { status: LoyaltyTransactionStatus.POSTED },
            });
          if (reservationUpdate.count !== 1) {
            throw new ConflictException(
              'Điểm giữ của đơn hàng vừa được xử lý bởi yêu cầu khác',
            );
          }
        } else {
          const reservationUpdate =
            await transaction.loyaltyTransaction.updateMany({
              where: {
                id: reservation.id,
                status: LoyaltyTransactionStatus.RESERVED,
              },
              data: { status: LoyaltyTransactionStatus.RELEASED },
            });
          if (reservationUpdate.count !== 1) {
            throw new ConflictException(
              'Điểm giữ của đơn hàng vừa được xử lý bởi yêu cầu khác',
            );
          }

          const balanceUpdate = await transaction.user.updateMany({
            where: { id: reservation.userId },
            data: { loyaltyPoints: { increment: -reservation.pointsDelta } },
          });
          if (balanceUpdate.count !== 1) {
            throw new ConflictException(
              'Không thể hoàn điểm đã giữ cho khách hàng',
            );
          }

          await transaction.loyaltyTransaction.create({
            data: {
              userId: reservation.userId,
              orderId: payment.order.id,
              paymentId: payment.id,
              type: LoyaltyTransactionType.REDEEM_REFUND,
              status: LoyaltyTransactionStatus.POSTED,
              pointsDelta: -reservation.pointsDelta,
              idempotencyKey: `loyalty-refund:${reservation.id}`,
              reversesTransactionId: reservation.id,
            },
          });
        }
      }

      if (nextStatus === PaymentStatus.PAID && payment.order.userId) {
        const points = Math.floor(payment.amount / 10000);
        const userUpdate = await transaction.user.updateMany({
          where: { id: payment.order.userId },
          data: { loyaltyPoints: { increment: points } },
        });

        if (userUpdate.count === 1) {
          await transaction.loyaltyTransaction.create({
            data: {
              userId: payment.order.userId,
              orderId: payment.order.id,
              paymentId: payment.id,
              type: LoyaltyTransactionType.EARN,
              status: LoyaltyTransactionStatus.POSTED,
              pointsDelta: points,
              idempotencyKey: `loyalty-earn:${payment.order.id}`,
              earnedForOrderId: payment.order.id,
            },
          });
        }
      }

      return {
        success: true,
        eventId: payload.eventId,
        status: nextStatus,
        orderId: payment.order.id,
        message:
          nextStatus === PaymentStatus.PAID
            ? 'Webhook đã xác nhận thanh toán thành công'
            : 'Webhook thông báo thanh toán thất bại',
      };
    });
  }

  private async replayExistingPayment(
    payment: {
      id: string;
      orderId: string;
      method: string;
      providerTransactionId: string | null;
      gatewayPaymentUrl: string | null;
      amount: number;
      status: PaymentStatus;
      order: {
        id: string;
        userId: string | null;
        user: { email: string } | null;
      };
    },
    userId: string,
    dto: CreatePaymentDto,
  ) {
    if (payment.order.userId !== userId) {
      throw new NotFoundException('Không tìm thấy đơn hàng cần thanh toán');
    }

    if (payment.orderId !== dto.orderId || payment.method !== dto.method) {
      throw new ConflictException(
        'Idempotency-Key đã được sử dụng với thông tin thanh toán khác',
      );
    }

    if (
      !payment.providerTransactionId ||
      !payment.gatewayPaymentUrl ||
      !payment.order.user?.email
    ) {
      throw new ConflictException(
        'Giao dịch chưa được khởi tạo đầy đủ tại cổng thanh toán',
      );
    }

    const mockEmail =
      payment.status === PaymentStatus.PENDING
        ? this.paymentGateway.createConfirmationEmail({
            customerEmail: payment.order.user.email,
            orderId: payment.orderId,
            amount: payment.amount,
            transactionId: payment.providerTransactionId,
            method: payment.method,
          })
        : null;

    if (mockEmail) {
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: {
          confirmationTokenHash: mockEmail.tokenHash,
          expiresAt: mockEmail.expiresAt,
          testAccount: mockEmail.testAccount,
          testCredentialHash: mockEmail.testCredentialHash,
        },
      });
    }

    return {
      success: true,
      message: 'Đã khởi tạo yêu cầu thanh toán tại cổng thanh toán thử nghiệm',
      orderId: payment.orderId,
      paymentId: payment.id,
      amount: payment.amount,
      status: payment.status,
      gateway: {
        name: 'BrewLite Mock Payment Gateway',
        transactionId: payment.providerTransactionId,
        paymentUrl: payment.gatewayPaymentUrl,
        qrCodeDataUrl: await this.paymentGateway.createQrCode(payment.gatewayPaymentUrl),
      },
      mockEmail: mockEmail?.email ?? null,
    };
  }
}
