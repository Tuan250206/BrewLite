import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  LoyaltyTransactionStatus,
  LoyaltyTransactionType,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { InventoryService } from '../inventory/inventory.service';
import { CreateOrderDto, ProductSize, ToppingType } from './dto/create-order.dto';
import { OrderStatus } from './order-status.enum';
import { assertTransition } from './order-state-machine';

const SIZE_MODIFIERS: Record<ProductSize, number> = {
  [ProductSize.S]: -5000,
  [ProductSize.M]: 0,
  [ProductSize.L]: 10000,
};

const TOPPING_PRICES: Record<ToppingType, number> = {
  [ToppingType.TRAN_CHAU_DEN]: 10000,
  [ToppingType.THACH_TRAI_CAY]: 8000,
  [ToppingType.CREAM_CHEESE]: 15000,
  [ToppingType.PUDDING_TRUNG]: 10000,
};

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventoryService: InventoryService,
  ) {}

  async create(userId: string, dto: CreateOrderDto) {
    if (dto.items.length === 0) {
      throw new BadRequestException('Order must contain at least one item');
    }

    return this.prisma.$transaction(async (transaction) => {
      const productIds = dto.items.map((item) => item.productId);
      const products = await transaction.product.findMany({
        where: { id: { in: productIds } },
      });
      const productsById = new Map(
        products.map((product) => [product.id, product]),
      );

      const orderItems = dto.items.map((item) => {
        const product = productsById.get(item.productId);
        if (!product) {
          throw new NotFoundException(`Product not found: ${item.productId}`);
        }
        if (product.stock < item.qty) {
          throw new BadRequestException(
            `Insufficient stock for: ${product.name}`,
          );
        }

        const sizeModifier = SIZE_MODIFIERS[item.size] ?? 0;
        const toppingPrice = item.topping && item.topping.length > 0 ? item.topping.reduce((sum, t) => sum + (TOPPING_PRICES[t] ?? 0), 0) : 0;
        const unitPrice = Math.max(0, product.price + sizeModifier + toppingPrice);

        return {
          productId: product.id,
          size: item.size,
          topping: item.topping && item.topping.length > 0 ? item.topping.join(', ') : null,
          qty: item.qty,
          lineTotal: unitPrice * item.qty,
        };
      });

      const subtotal = orderItems.reduce((sum, item) => sum + item.lineTotal, 0);
      const appliedPromotion = await this.resolveActivePromotion(
        transaction,
        dto.promotionCode,
      );
      if (
        appliedPromotion &&
        subtotal < appliedPromotion.minimumOrderAmount
      ) {
        const amountRemaining = appliedPromotion.minimumOrderAmount - subtotal;
        throw new BadRequestException(
          `Đơn hàng chưa đạt mức tối thiểu của mã ${appliedPromotion.code}. Cần thêm ${amountRemaining.toLocaleString('vi-VN')}đ.`,
        );
      }

      const discountAmount = appliedPromotion
        ? Math.round((subtotal * appliedPromotion.discountPercent) / 100)
        : 0;
      const totalAfterPromotion = Math.max(0, subtotal - discountAmount);
      const pointsRedeemed = dto.pointsRedeemed ?? 0;

      if (!Number.isInteger(pointsRedeemed) || pointsRedeemed < 0) {
        throw new BadRequestException(
          'Số điểm sử dụng phải là số nguyên không âm',
        );
      }
      if (pointsRedeemed > 0 && pointsRedeemed < 10) {
        throw new BadRequestException(
          'Cần sử dụng tối thiểu 10 điểm mỗi lần đổi',
        );
      }
      const maximumRedeemablePoints = Math.floor(
        (totalAfterPromotion * 0.5) / 100,
      );
      if (pointsRedeemed > maximumRedeemablePoints) {
        throw new BadRequestException(
          'Số điểm sử dụng vượt quá giới hạn 50% tổng tiền sau khuyến mãi',
        );
      }

      const total = totalAfterPromotion - pointsRedeemed * 100;
      if (pointsRedeemed > 0) {
        const balanceUpdate = await transaction.user.updateMany({
          where: {
            id: userId,
            loyaltyPoints: { gte: pointsRedeemed },
          },
          data: { loyaltyPoints: { decrement: pointsRedeemed } },
        });
        if (balanceUpdate.count !== 1) {
          throw new BadRequestException('Số dư điểm thưởng không đủ');
        }
      }

      const order = await transaction.order.create({
        data: {
          userId,
          status: OrderStatus.PENDING,
          total,
          promotionCode: appliedPromotion?.code ?? null,
          promoDiscount: discountAmount,
          pointsRedeemed,
          items: { create: orderItems },
        },
        include: { items: true },
      });

      if (pointsRedeemed > 0) {
        await transaction.loyaltyTransaction.create({
          data: {
            userId,
            orderId: order.id,
            type: LoyaltyTransactionType.REDEEM,
            status: LoyaltyTransactionStatus.RESERVED,
            pointsDelta: -pointsRedeemed,
            idempotencyKey: `loyalty-redeem:${order.id}`,
          },
        });
      }

      return order;
    });
  }

  findMine(userId: string) {
    return this.prisma.order.findMany({
      where: { userId },
      include: { items: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  findAllForStaff() {
    return this.prisma.order.findMany({
      include: {
        user: { select: { email: true } },
        items: { include: { product: { select: { name: true } } } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async updateStatus(orderId: string, status: OrderStatus) {
    const operationalStatuses = [
      OrderStatus.PREPARING,
      OrderStatus.READY,
      OrderStatus.COMPLETED,
    ];
    if (!operationalStatuses.includes(status)) {
      throw new BadRequestException(
        'Order status can only be changed to an operational status',
      );
    }

    return this.prisma.$transaction(async (transaction) => {
      const order = await transaction.order.findUnique({
        where: { id: orderId },
        include: {
          payments: {
            where: { status: PaymentStatus.PAID },
            select: { id: true },
            take: 1,
          },
        },
      });

      if (!order) {
        throw new NotFoundException('Order not found');
      }

      assertTransition(order.status as OrderStatus, status);

      if (order.payments.length === 0) {
        throw new BadRequestException(
          'Không thể xử lý đơn hàng khi chưa có thanh toán hợp lệ',
        );
      }

      const result = await transaction.order.updateMany({
        where: { id: orderId, status: order.status },
        data: { status },
      });

      if (result.count !== 1) {
        throw new ConflictException(
          'Đơn hàng vừa được xử lý bởi yêu cầu khác',
        );
      }

      return transaction.order.findUniqueOrThrow({
        where: { id: orderId },
      });
    });
  }

  cancel(userId: string, orderId: string) {
    return this.performCancellation(orderId, userId);
  }

  /**
   * Một nguồn logic hủy duy nhất cho khách tự hủy (`ownerUserId` = id khách) và
   * staff hủy (`ownerUserId` = null, chủ điểm lấy từ chính đơn hàng). Điểm được
   * xử lý theo trạng thái đơn:
   * - PENDING: điểm đang giữ (RESERVED) được giải phóng và hoàn lại cho khách.
   * - PAID: hoàn điểm đã đổi (REDEEM_REFUND) và thu hồi điểm đã tích (EARN_REVERSAL).
   * - PAYMENT_FAILED: điểm đã được hoàn ở webhook, chỉ kiểm tra tính nhất quán.
   */
  private async performCancellation(
    orderId: string,
    ownerUserId: string | null,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const lockedOrders = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE
      `;
      if (lockedOrders.length === 0) {
        throw new NotFoundException('Không tìm thấy đơn hàng');
      }

      const order = await transaction.order.findUnique({
        where: { id: orderId },
        include: {
          items: { select: { productId: true, qty: true } },
        },
      });
      if (!order) {
        throw new NotFoundException('Không tìm thấy đơn hàng');
      }

      if (ownerUserId !== null && order.userId !== ownerUserId) {
        throw new BadRequestException('Bạn không có quyền hủy đơn hàng này');
      }

      // Chủ sở hữu điểm luôn lấy từ đơn hàng: staff hủy hộ khách nên không dùng
      // id nhân viên. Đơn khách vãng lai không có điểm để xử lý.
      const ledgerUserId = order.userId;

      if (order.pointsRedeemed > 0 && !ledgerUserId) {
        throw new ConflictException(
          'Đơn hàng có điểm đổi nhưng không xác định được chủ sở hữu điểm',
        );
      }

      if (
        order.status !== OrderStatus.PENDING &&
        order.status !== OrderStatus.PAID &&
        order.status !== OrderStatus.PAYMENT_FAILED
      ) {
        throw new BadRequestException(
          'Chỉ có thể hủy đơn hàng đang chờ, thanh toán thất bại hoặc đã thanh toán',
        );
      }

      assertTransition(order.status as OrderStatus, OrderStatus.CANCELLED);

      const unresolvedPayment = await transaction.payment.findFirst({
        where: {
          orderId,
          status: PaymentStatus.PENDING,
        },
        select: { id: true },
      });
      if (unresolvedPayment) {
        throw new ConflictException(
          'Không thể hủy đơn khi giao dịch thanh toán vẫn đang chờ xác nhận',
        );
      }

      const paidPayment = await transaction.payment.findFirst({
        where: {
          orderId,
          status: PaymentStatus.PAID,
        },
        select: { id: true, status: true },
      });
      if (order.status === OrderStatus.PAID && !paidPayment) {
        throw new ConflictException(
          'Đơn đã thanh toán nhưng không tìm thấy giao dịch PAID tương ứng',
        );
      }
      if (order.status === OrderStatus.PENDING && paidPayment) {
        throw new ConflictException(
          'Trạng thái đơn không khớp với giao dịch đã thanh toán',
        );
      }

      let redeemRefund = 0;
      let redeemReservation:
        | {
            id: string;
            userId: string;
            pointsDelta: number;
            status: LoyaltyTransactionStatus;
            reversedBy: { id: string } | null;
          }
        | undefined;

      if (order.pointsRedeemed > 0) {
        const reservation = await transaction.loyaltyTransaction.findFirst({
          where: {
            orderId,
            type: LoyaltyTransactionType.REDEEM,
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          include: { reversedBy: { select: { id: true } } },
        });
        if (
          !reservation ||
          reservation.userId !== ledgerUserId ||
          reservation.pointsDelta !== -order.pointsRedeemed
        ) {
          throw new ConflictException(
            'Không tìm thấy điểm đã giữ hợp lệ để hoàn cho đơn hàng',
          );
        }

        if (
          (order.status === OrderStatus.PENDING &&
            reservation.status !== LoyaltyTransactionStatus.RESERVED) ||
          (order.status === OrderStatus.PAID &&
            reservation.status !== LoyaltyTransactionStatus.POSTED) ||
          (order.status === OrderStatus.PAYMENT_FAILED &&
            (reservation.status !== LoyaltyTransactionStatus.RELEASED ||
              !reservation.reversedBy))
        ) {
          throw new ConflictException(
            'Trạng thái điểm đổi không khớp với trạng thái đơn hàng',
          );
        }

        if (
          order.status !== OrderStatus.PAYMENT_FAILED &&
          reservation.reversedBy
        ) {
          throw new ConflictException(
            'Điểm đổi của đơn hàng đã được hoàn trước đó',
          );
        }

        if (order.status !== OrderStatus.PAYMENT_FAILED) {
          redeemReservation = reservation;
          redeemRefund = -reservation.pointsDelta;
        }

        if (reservation.status === LoyaltyTransactionStatus.RESERVED) {
          const released =
            await transaction.loyaltyTransaction.updateMany({
              where: {
                id: reservation.id,
                status: LoyaltyTransactionStatus.RESERVED,
              },
              data: { status: LoyaltyTransactionStatus.RELEASED },
            });
          if (released.count !== 1) {
            throw new ConflictException(
              'Điểm giữ của đơn hàng vừa được xử lý bởi yêu cầu khác',
            );
          }
        }
      }

      let earnReversal = 0;
      let earnedTransaction:
        | {
            id: string;
            userId: string;
            pointsDelta: number;
            status: LoyaltyTransactionStatus;
            reversedBy: { id: string } | null;
          }
        | undefined;

      if (order.status === OrderStatus.PAID) {
        const earned = await transaction.loyaltyTransaction.findFirst({
          where: {
            earnedForOrderId: orderId,
            type: LoyaltyTransactionType.EARN,
          },
          include: { reversedBy: { select: { id: true } } },
        });

        if (earned) {
          if (
            earned.userId !== ledgerUserId ||
            earned.status !== LoyaltyTransactionStatus.POSTED ||
            earned.pointsDelta < 0
          ) {
            throw new ConflictException(
              'Giao dịch điểm tích lũy của đơn hàng không hợp lệ',
            );
          }
          if (earned.reversedBy) {
            throw new ConflictException(
              'Điểm tích lũy của đơn hàng đã bị thu hồi trước đó',
            );
          }

          earnedTransaction = earned;
          earnReversal = earned.pointsDelta;
        }
      }

      if ((redeemRefund > 0 || earnReversal > 0) && ledgerUserId) {
        const balanceUpdate = await transaction.user.updateMany({
          where: {
            id: ledgerUserId,
            loyaltyPoints: { gte: earnReversal - redeemRefund },
          },
          data: {
            loyaltyPoints: { increment: redeemRefund - earnReversal },
          },
        });
        if (balanceUpdate.count !== 1) {
          throw new ConflictException(
            'Không đủ điểm hiện có để thu hồi điểm tích lũy của đơn hàng',
          );
        }
      }

      if (redeemReservation) {
        await transaction.loyaltyTransaction.create({
          data: {
            userId: redeemReservation.userId,
            orderId,
            type: LoyaltyTransactionType.REDEEM_REFUND,
            status: LoyaltyTransactionStatus.POSTED,
            pointsDelta: redeemRefund,
            idempotencyKey: `loyalty-refund:${redeemReservation.id}`,
            reversesTransactionId: redeemReservation.id,
          },
        });
      }

      if (earnedTransaction) {
        await transaction.loyaltyTransaction.create({
          data: {
            userId: earnedTransaction.userId,
            orderId,
            type: LoyaltyTransactionType.EARN_REVERSAL,
            status: LoyaltyTransactionStatus.POSTED,
            pointsDelta: -earnReversal,
            idempotencyKey: `loyalty-earn-reversal:${earnedTransaction.id}`,
            reversesTransactionId: earnedTransaction.id,
          },
        });
      }

      if (order.status === OrderStatus.PAID) {
        await this.inventoryService.restoreStockInTransaction(
          transaction,
          order.items,
        );
      }

      const update = await transaction.order.updateMany({
        where:
          ownerUserId === null
            ? { id: orderId, status: order.status }
            : { id: orderId, userId: ownerUserId, status: order.status },
        data: { status: OrderStatus.CANCELLED },
      });
      if (update.count !== 1) {
        throw new ConflictException(
          'Đơn hàng vừa được xử lý bởi yêu cầu khác',
        );
      }

      return transaction.order.findUniqueOrThrow({
        where: { id: orderId },
      });
    });
  }

  /**
   * Staff transitions (from main): chỉ áp dụng cho luồng vận hành của quầy.
   * Stock và điểm đi qua service tương ứng để chỉ có một nguồn logic duy nhất,
   * thay cho việc main tự update `product.stock` ngay trong transaction.
   */
  async updateStatusForStaff(orderId: string, status: OrderStatus) {
    return this.transitionStatus(orderId, status);
  }

  private async transitionStatus(orderId: string, status: OrderStatus) {
    if (!Object.values(OrderStatus).includes(status)) {
      throw new BadRequestException('Invalid order status');
    }

    if (status === OrderStatus.CANCELLED) {
      // Staff hủy đơn dùng chung pipeline với khách tự hủy: khoá dòng đơn, kiểm
      // tra thanh toán, hoàn/thu hồi điểm rồi mới hoàn kho và đổi trạng thái.
      return this.performCancellation(orderId, null);
    }

    return this.prisma.$transaction(async (transaction) => {
      const order = await transaction.order.findUnique({
        where: { id: orderId },
      });
      if (!order) {
        throw new NotFoundException('Order not found');
      }

      assertTransition(order.status as OrderStatus, status);

      const update = await transaction.order.updateMany({
        where: { id: orderId, status: order.status },
        data: { status },
      });
      if (update.count !== 1) {
        throw new ConflictException(
          'Đơn hàng vừa được xử lý bởi yêu cầu khác',
        );
      }

      return transaction.order.findUniqueOrThrow({
        where: { id: orderId },
      });
    });
  }

  retryPayment(userId: string, orderId: string) {
    return this.transitionFailedPayment(userId, orderId, OrderStatus.PENDING);
  }

  cancelFailedPayment(userId: string, orderId: string) {
    return this.transitionFailedPayment(userId, orderId, OrderStatus.CANCELLED);
  }

  private async transitionFailedPayment(
    userId: string,
    orderId: string,
    nextStatus: OrderStatus.PENDING | OrderStatus.CANCELLED,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const order = await transaction.order.findFirst({
        where: { id: orderId, userId },
      });

      if (!order) {
        throw new NotFoundException('Không tìm thấy đơn hàng');
      }

      if (order.status !== OrderStatus.PAYMENT_FAILED) {
        throw new BadRequestException(
          'Chỉ có thể thử lại hoặc hủy đơn hàng thanh toán thất bại',
        );
      }

      assertTransition(order.status as OrderStatus, nextStatus);

      const result = await transaction.order.updateMany({
        where: {
          id: orderId,
          userId,
          status: OrderStatus.PAYMENT_FAILED,
        },
        data: { status: nextStatus },
      });

      if (result.count !== 1) {
        throw new ConflictException(
          'Đơn hàng vừa được xử lý bởi yêu cầu khác',
        );
      }

      if (nextStatus === OrderStatus.PENDING && order.pointsRedeemed > 0) {
        const previousReservation =
          await transaction.loyaltyTransaction.findFirst({
            where: {
              orderId,
              type: LoyaltyTransactionType.REDEEM,
            },
            orderBy: { createdAt: 'desc' },
          });
        if (
          !previousReservation ||
          previousReservation.status !== LoyaltyTransactionStatus.RELEASED
        ) {
          throw new ConflictException(
            'Điểm của đơn hàng chưa được hoàn để có thể thử lại',
          );
        }

        const balanceUpdate = await transaction.user.updateMany({
          where: {
            id: userId,
            loyaltyPoints: { gte: order.pointsRedeemed },
          },
          data: { loyaltyPoints: { decrement: order.pointsRedeemed } },
        });
        if (balanceUpdate.count !== 1) {
          throw new BadRequestException(
            'Số dư điểm thưởng không đủ để thử lại thanh toán',
          );
        }

        const reservationCount = await transaction.loyaltyTransaction.count({
          where: {
            orderId,
            type: LoyaltyTransactionType.REDEEM,
          },
        });
        await transaction.loyaltyTransaction.create({
          data: {
            userId,
            orderId,
            type: LoyaltyTransactionType.REDEEM,
            status: LoyaltyTransactionStatus.RESERVED,
            pointsDelta: -order.pointsRedeemed,
            idempotencyKey: `loyalty-redeem:${orderId}:${reservationCount + 1}`,
          },
        });
      }

      return transaction.order.findUniqueOrThrow({
        where: { id: orderId },
      });
    });
  }

  private async resolveActivePromotion(
    transaction: Prisma.TransactionClient,
    promotionCode: string | undefined,
  ) {
    const code = promotionCode?.trim().toUpperCase();
    if (!code) {
      return null;
    }

    const promotion = await transaction.promotion.findUnique({
      where: { code },
    });
    const now = new Date();
    if (
      !promotion ||
      !promotion.isActive ||
      promotion.startsAt.getTime() > now.getTime() ||
      promotion.expiresAt.getTime() < now.getTime()
    ) {
      throw new BadRequestException(
        'Mã khuyến mãi không hợp lệ hoặc đã hết hạn',
      );
    }

    return promotion;
  }
}
