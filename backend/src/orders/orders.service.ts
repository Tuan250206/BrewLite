import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma.service';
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
  constructor(private readonly prisma: PrismaService) {}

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

      const total = orderItems.reduce((sum, item) => sum + item.lineTotal, 0);
      return transaction.order.create({
        data: {
          userId,
          status: OrderStatus.PENDING,
          total,
          items: { create: orderItems },
        },
        include: { items: true },
      });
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

  async updateStatus(userId: string, orderId: string, status: OrderStatus) {
    return this.transitionStatus(orderId, status, userId);
  }

  async updateStatusForStaff(orderId: string, status: OrderStatus) {
    return this.transitionStatus(orderId, status);
  }

  async cancel(userId: string, orderId: string) {
    return this.transitionStatus(orderId, OrderStatus.CANCELLED, userId, true);
  }

  private async transitionStatus(
    orderId: string,
    status: OrderStatus,
    userId?: string,
    badRequestOnOwnerMismatch = false,
  ) {
    if (!Object.values(OrderStatus).includes(status)) {
      throw new BadRequestException('Invalid order status');
    }

    return this.prisma.$transaction(async (transaction) => {
      const order = await transaction.order.findUnique({
        where: { id: orderId },
        include: { items: { select: { productId: true, qty: true } } },
      });
      if (!order) {
        throw new NotFoundException('Order not found');
      }
      if (userId && order.userId !== userId) {
        if (badRequestOnOwnerMismatch) {
          throw new BadRequestException('Bạn không có quyền hủy đơn hàng này');
        }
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

      if (order.status === OrderStatus.PAID && status === OrderStatus.CANCELLED) {
        const quantitiesByProduct = new Map<string, number>();
        for (const item of order.items) {
          quantitiesByProduct.set(
            item.productId,
            (quantitiesByProduct.get(item.productId) ?? 0) + item.qty,
          );
        }

        for (const [productId, qty] of quantitiesByProduct) {
          const result = await transaction.product.updateMany({
            where: { id: productId },
            data: { stock: { increment: qty } },
          });
          if (result.count !== 1) {
            throw new NotFoundException(`Product not found: ${productId}`);
          }
        }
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

      return transaction.order.findUniqueOrThrow({
        where: { id: orderId },
      });
    });
  }
}
