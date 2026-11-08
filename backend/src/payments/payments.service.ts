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
import { VnpayReturnQuery, VnpayService } from './vnpay.service';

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
    qrCodeDataUrl: string | null;
  };
};

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentGateway: MockPaymentGatewayService,
    private readonly inventoryService: InventoryService,
    private readonly vnpayService: VnpayService,
  ) {}

  async processPayment(
    userId: string,
    dto: CreatePaymentDto,
    idempotencyKey: string,
    clientIp = '127.0.0.1',
  ) {
    const useVnpay =
      (process.env.PAYMENT_PROVIDER ?? 'vnpay').trim().toLowerCase() ===
      'vnpay';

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
          },
        });
        if (!order) {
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

        // Mỗi lần tạo liên kết thanh toán (đặt đơn mới, thử lại, hoặc "tiếp tục
        // thanh toán") là một Payment mới. Đóng các Payment cũ còn PENDING của cùng
        // đơn để: (1) chỉ còn một liên kết VNPAY sống, (2) nhân viên không bị chặn
        // hủy đơn vì còn giao dịch treo khi khách đã trả bằng liên kết mới.
        await transaction.payment.updateMany({
          where: { orderId: order.id, status: PaymentStatus.PENDING },
          data: { status: PaymentStatus.PAYMENT_FAILED },
        });

        const payment = await transaction.payment.create({
          data: {
            orderId: order.id,
            idempotencyKey,
            amount: order.total,
            method: dto.method,
          },
        });

        if (useVnpay) {
          const vnpaySession = this.vnpayService.createPaymentUrl({
            transactionReference: payment.id,
            amountVnd: order.total,
            orderDescription: `Thanh toan don hang ${order.id}`,
            clientIp,
          });

          await transaction.payment.update({
            where: { id: payment.id },
            data: {
              providerTransactionId: vnpaySession.transactionReference,
              gatewayPaymentUrl: vnpaySession.paymentUrl,
            },
          });

          return {
            success: true,
            message: 'Đã khởi tạo yêu cầu thanh toán VNPAY',
            orderId: order.id,
            paymentId: payment.id,
            amount: order.total,
            status: PaymentStatus.PENDING,
            gateway: {
              name: 'VNPAY',
              transactionId: vnpaySession.transactionReference,
              paymentUrl: vnpaySession.paymentUrl,
              qrCodeDataUrl: null,
            },
          };
        } else {
          const gatewaySession = await this.paymentGateway.initializePayment({
            orderId: order.id,
            amount: order.total,
            method: dto.method,
          });
          await transaction.payment.update({
            where: { id: payment.id },
            data: {
              providerTransactionId: gatewaySession.transactionId,
              gatewayPaymentUrl: gatewaySession.paymentUrl,
              confirmationTokenHash: gatewaySession.confirmationTokenHash,
              expiresAt: gatewaySession.expiresAt,
            },
          });

          return {
            success: true,
            message:
              'Đã khởi tạo yêu cầu thanh toán tại cổng thanh toán thử nghiệm',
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
          };
        }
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

  /**
   * Tạo lại liên kết thanh toán VNPAY cho đơn đang chờ.
   * Cố ý KHÔNG gia hạn `paymentDeadlineAt`: khách chỉ được trả trong cửa sổ
   * 15 phút tính từ lúc tạo đơn, quá hạn thì cron tự hủy.
   */
  async resumeOrderPayment(
    userId: string,
    orderId: string,
    clientIp = '127.0.0.1',
  ) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, userId },
      select: { id: true, status: true, paymentDeadlineAt: true },
    });

    if (!order) {
      throw new NotFoundException('Không tìm thấy đơn hàng cần thanh toán');
    }
    if (order.status !== OrderStatus.PENDING) {
      throw new ConflictException(
        'Chỉ đơn đang chờ thanh toán mới có thể tiếp tục thanh toán',
      );
    }
    // Trong 1 phút ân hạn (chờ IPN về muộn) đơn vẫn là PENDING nhưng đã hết hạn
    // thanh toán; không được cấp thêm liên kết mới lúc này.
    if (order.paymentDeadlineAt.getTime() <= Date.now()) {
      throw new ConflictException(
        'Đơn đã quá hạn thanh toán. Vui lòng đặt đơn hàng mới',
      );
    }

    // Tái dùng nguyên luồng tạo payment: giữ kiểm tra điểm, kiểm tra đơn đã hủy,
    // và sinh `vnp_TxnRef` mới vì mỗi Payment có providerTransactionId riêng.
    return this.processPayment(
      userId,
      { orderId: order.id, method: 'CARD' },
      `resume-${order.id}-${Date.now()}`,
      clientIp,
    );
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

    return this.applyVerifiedPayment(payload);
  }

  async handleVnpayReturn(query: VnpayReturnQuery) {
    if (!this.vnpayService.verifyReturn(query)) {
      return this.createVnpayFrontendReturnUrl('invalid');
    }

    const transactionReference = query.vnp_TxnRef;
    if (!transactionReference) {
      return this.createVnpayFrontendReturnUrl('invalid');
    }

    const payment = await this.prisma.payment.findFirst({
      where: { providerTransactionId: transactionReference },
      select: { orderId: true },
    });
    if (!payment) {
      return this.createVnpayFrontendReturnUrl('invalid');
    }

    if (
      process.env.VNPAY_RETURN_FALLBACK_ENABLED?.trim().toLowerCase() ===
      'true'
    ) {
      const result = await this.handleVnpayIpn(query);
      if (result.RspCode === '00') {
        const status =
          query.vnp_ResponseCode === '00' &&
          query.vnp_TransactionStatus === '00'
            ? 'paid'
            : 'failed';
        return this.createVnpayFrontendReturnUrl(status, payment.orderId);
      }
    }

    return this.createVnpayFrontendReturnUrl('pending', payment.orderId);
  }

  private createVnpayFrontendReturnUrl(
    status: 'pending' | 'paid' | 'failed' | 'invalid',
    orderId?: string,
  ) {
    const frontendUrl = new URL(
      process.env.FRONTEND_URL?.trim() || 'http://localhost:3000',
    );
    const returnUrl = new URL('/', frontendUrl);
    returnUrl.searchParams.set('vnpayReturn', status);
    if (orderId) {
      returnUrl.searchParams.set('orderId', orderId);
    }
    return returnUrl.toString();
  }

  async handleVnpayIpn(query: VnpayReturnQuery) {
    if (!this.vnpayService.verifyReturn(query)) {
      return { RspCode: '97', Message: 'Invalid signature' };
    }

    const transactionReference = query.vnp_TxnRef;
    const amountInVnpayUnits = Number(query.vnp_Amount);
    if (
      !transactionReference ||
      !Number.isSafeInteger(amountInVnpayUnits) ||
      amountInVnpayUnits <= 0 ||
      amountInVnpayUnits % 100 !== 0 ||
      (query.vnp_CurrCode !== undefined && query.vnp_CurrCode !== 'VND')
    ) {
      return { RspCode: '04', Message: 'Invalid amount or transaction' };
    }

    const amount = amountInVnpayUnits / 100;
    const payment = await this.prisma.payment.findFirst({
      where: { providerTransactionId: transactionReference },
      select: { amount: true, status: true },
    });

    if (!payment) {
      return { RspCode: '01', Message: 'Order not found' };
    }
    if (payment.amount !== amount) {
      return { RspCode: '04', Message: 'Invalid amount' };
    }

    const nextStatus =
      query.vnp_ResponseCode === '00' &&
      query.vnp_TransactionStatus === '00'
        ? PaymentStatus.PAID
        : PaymentStatus.PAYMENT_FAILED;

    if (payment.status === nextStatus) {
      return { RspCode: '00', Message: 'Confirm Success' };
    }
    if (payment.status !== PaymentStatus.PENDING) {
      return { RspCode: '02', Message: 'Order already confirmed' };
    }

    await this.applyVerifiedPayment({
      eventId: query.vnp_TransactionNo ?? transactionReference,
      transactionId: transactionReference,
      amount,
      status: nextStatus,
      occurredAt: query.vnp_PayDate ?? new Date().toISOString(),
    });

    return { RspCode: '00', Message: 'Confirm Success' };
  }

  private async applyVerifiedPayment(payload: {
    eventId: string;
    transactionId: string;
    amount: number;
    status: 'PAID' | 'PAYMENT_FAILED';
    occurredAt: string;
  }) {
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
              items: { select: { productId: true, size: true, qty: true } },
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
        // Trừ kho theo NGUYÊN LIỆU (nguồn chuẩn) + ghi sổ StockMovement.
        // Nếu thiếu hàng, cả transaction rollback: Payment và Order vẫn PENDING,
        // không có chuyện thu tiền mà không xuất được hàng.
        await this.inventoryService.deductForOrderInTransaction(
          transaction,
          payment.order.id,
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
      };
    },
    userId: string,
    dto: CreatePaymentDto,
  ) {
    const useVnpay =
      (process.env.PAYMENT_PROVIDER ?? 'vnpay').trim().toLowerCase() ===
      'vnpay';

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
      !payment.gatewayPaymentUrl
    ) {
      throw new ConflictException(
        'Giao dịch chưa được khởi tạo đầy đủ tại cổng thanh toán',
      );
    }

    if (useVnpay) {
      return {
        success: true,
        message: 'Đã khởi tạo yêu cầu thanh toán VNPAY',
        orderId: payment.orderId,
        paymentId: payment.id,
        amount: payment.amount,
        status: payment.status,
        gateway: {
          name: 'VNPAY',
          transactionId: payment.providerTransactionId,
          paymentUrl: payment.gatewayPaymentUrl,
          qrCodeDataUrl: null,
        },
      };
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
    };
  }
}
