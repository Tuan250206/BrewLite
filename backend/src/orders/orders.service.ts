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
import { SIZE_PRICE_DELTAS } from '../inventory/recipe-calculator';

// Chênh giá theo size: giá trị lấy từ recipe-calculator để chỉ có một nơi
// khai báo con số (tránh sửa một chỗ quên chỗ kia).
const SIZE_MODIFIERS: Record<ProductSize, number> = {
  [ProductSize.S]: SIZE_PRICE_DELTAS.S,
  [ProductSize.M]: SIZE_PRICE_DELTAS.M,
  [ProductSize.L]: SIZE_PRICE_DELTAS.L,
};

const TOPPING_PRICES: Record<ToppingType, number> = {
  [ToppingType.TRAN_CHAU_DEN]: 10000,
  [ToppingType.THACH_TRAI_CAY]: 8000,
  [ToppingType.CREAM_CHEESE]: 15000,
  [ToppingType.PUDDING_TRUNG]: 10000,
};

const PAYMENT_WINDOW_MS = 15 * 60 * 1000;
const EXPIRY_WINDOW_MS = 60 * 1000;
// Đơn thanh toán thất bại được giữ lại 24 giờ cho khách thử lại / nhân viên đối
// soát, sau đó cron tự chuyển sang CANCELLED để lịch sử không tồn đọng mãi.
const FAILED_RETENTION_MS = 24 * 60 * 60 * 1000;
type CancellationPolicy = 'customer' | 'staff' | 'expiry';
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

      // Chặn sớm theo tồn kho NGUYÊN LIỆU (nguồn chuẩn). Đây chỉ là kiểm tra
      // mềm; chốt chặn thật nằm ở bước trừ kho khi đơn chuyển PAID.
      await this.inventoryService.assertOrderAvailabilityInTransaction(
        transaction,
        dto.items.map((item) => ({
          productId: item.productId,
          size: item.size,
          qty: item.qty,
        })),
      );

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
          paymentDeadlineAt: new Date(Date.now() + PAYMENT_WINDOW_MS),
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
      include: {
        // Kèm tên món để trang Lịch sử đơn hàng dựng lại được danh sách sản phẩm
        // khi khách bấm "Thử lại" thanh toán.
        items: { include: { product: { select: { name: true } } } },
        
        // Đơn CANCELLED mà từng có giao dịch PAID/REFUNDED thì chắc chắn do
        // nhân viên hủy: khách bị chặn hủy đơn đã thanh toán, cron chỉ dọn
        // PENDING/PAYMENT_FAILED. Trang Lịch sử dùng dấu hiệu này để báo khách.
        
        // PAID hoặc REFUNDED: nhân viên hủy đơn đã thanh toán sẽ lật Payment
        // sang REFUNDED, nên phải tính cả hai mới nhận ra đơn bị hủy.
        payments: {
          where: {
            status: { in: [PaymentStatus.PAID, PaymentStatus.REFUNDED] },
          },
          select: { id: true },
          take: 1,
        },
      },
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
    return this.performCancellation(orderId, userId, 'customer');
  }

  /** Đơn PENDING đã quá hạn thanh toán, dùng cho job tự hủy. */
  findExpiredPendingOrders(limit = 50) {
    return this.prisma.order.findMany({
      where: {
        status: OrderStatus.PENDING,
        // Chỉ hủy khi đã quá hạn thêm 1 phút, để IPN giao dịch vừa thanh toán kịp về.
        paymentDeadlineAt: { lt: new Date(Date.now() - EXPIRY_WINDOW_MS) },
      },
      select: { id: true },
      orderBy: { paymentDeadlineAt: 'asc' },
      take: limit,
    });
  }

  /** Tự hủy một đơn quá hạn; ném lỗi nếu đơn vừa đổi trạng thái. */
  expirePendingOrder(orderId: string) {
    return this.performCancellation(orderId, null, 'expiry');
  }

  /** Đơn thanh toán thất bại đã quá hạn lưu trữ (24 giờ), dùng cho job dọn dẹp. */
  findStaleFailedOrders(limit = 50) {
    return this.prisma.order.findMany({
      where: {
        status: OrderStatus.PAYMENT_FAILED,
        paymentDeadlineAt: {
          lt: new Date(Date.now() - FAILED_RETENTION_MS),
        },
      },
      select: { id: true },
      orderBy: { paymentDeadlineAt: 'asc' },
      take: limit,
    });
  }

  /** Tự hủy đơn thanh toán thất bại đã quá hạn lưu trữ. */
  expireStaleFailedOrder(orderId: string) {
    return this.performCancellation(orderId, null, 'expiry');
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
    policy: CancellationPolicy,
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

      if (policy === 'staff') {
        // Nhân viên chỉ hủy đơn đã thanh toán và phải còn trong 15 phút đầu.
        if (order.status !== OrderStatus.PAID) {
          throw new BadRequestException(
            'Nhân viên chỉ có thể hủy đơn đã thanh toán',
          );
        }
        if (Date.now() - order.createdAt.getTime() > PAYMENT_WINDOW_MS) {
          throw new BadRequestException(
            'Đã quá 15 phút kể từ khi tạo đơn, không thể hủy đơn hàng',
          );
        }
      } else if (policy === 'expiry') {
        // PENDING: quá hạn thanh toán thêm 1 phút (đợi IPN vừa thanh toán về).
        // PAYMENT_FAILED: quá hạn lưu trữ 24 giờ, dọn khỏi lịch sử của khách.
        const expiredPending =
          order.status === OrderStatus.PENDING &&
          order.paymentDeadlineAt.getTime() <= Date.now() - EXPIRY_WINDOW_MS;
        const staleFailed =
          order.status === OrderStatus.PAYMENT_FAILED &&
          order.paymentDeadlineAt.getTime() <=
            Date.now() - FAILED_RETENTION_MS;

        if (!expiredPending && !staleFailed) {
          throw new ConflictException(
            'Đơn hàng không còn ở trạng thái cần tự hủy',
          );
        }
      } else if (order.status === OrderStatus.CANCELLED) {
        throw new BadRequestException('Đơn hàng đã được hủy trước đó.');
      } else if (
        order.status !== OrderStatus.PENDING &&
        order.status !== OrderStatus.PAYMENT_FAILED
      ) {
        // Khách tuyệt đối không được tự hủy đơn đã thanh toán.
        throw new BadRequestException(
          'Đơn đã thanh toán không thể tự hủy. Vui lòng liên hệ nhân viên.',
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
      if (unresolvedPayment && policy === 'staff') {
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
        // Hoàn kho theo sổ StockMovement: đúng bằng số đã trừ lúc thanh toán,
        // kể cả khi công thức bị sửa sau đó. Đơn cũ chưa có sổ thì tự rơi về
        // nhánh hoàn theo Product.stock bên trong service.
        await this.inventoryService.restoreForOrderInTransaction(
          transaction,
          orderId,
          order.items.map((item) => ({
            productId: item.productId,
            qty: item.qty,
          })),
        );

        // Tiền là giả lập nên không hoàn thật, nhưng bản ghi Payment phải đúng:
        // PAID -> REFUNDED. Order vẫn PAID -> CANCELLED theo state machine.
        await transaction.payment.updateMany({
          where: { orderId, status: PaymentStatus.PAID },
          data: { status: PaymentStatus.REFUNDED },
        });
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

      if (unresolvedPayment) {
        // Đóng giao dịch còn treo để IPN đến muộn không thể biến đơn đã hủy
        // thành PAID (tiền đã trừ nhưng đơn đã hủy).
        await transaction.payment.updateMany({
          where: { orderId, status: PaymentStatus.PENDING },
          data: { status: PaymentStatus.PAYMENT_FAILED },
        });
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
      return this.performCancellation(orderId, null, 'staff');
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
        data: {
          status: nextStatus,
          // Thử lại = mở lại cửa sổ thanh toán tính từ bây giờ, không dùng mốc
          // createdAt cũ (nếu không đơn cũ sẽ bị cron hủy ngay phút sau).
          ...(nextStatus === OrderStatus.PENDING
            ? { paymentDeadlineAt: new Date(Date.now() + PAYMENT_WINDOW_MS) }
            : {}),
        },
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
