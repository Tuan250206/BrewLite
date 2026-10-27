import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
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

  async create(userId: string, dto: any) {
    // 1. Lấy danh sách sản phẩm từ request frontend gửi lên
    let rawItems = dto?.items || (Array.isArray(dto) ? dto : null);

    // 2. Nếu frontend không gửi kèm items, thử query từ bảng CartItem trong database
    if (!rawItems || !Array.isArray(rawItems) || rawItems.length === 0) {
      const cartItems = await (this.prisma as any).cartItem.findMany({
        where: { userId },
        include: { product: true },
      });
      if (cartItems && cartItems.length > 0) {
        rawItems = cartItems.map((item: any) => ({
          productId: item.productId,
          qty: item.qty || 1,
          size: item.size || 'M',
          topping: item.topping || '',
        }));
      }
    }

    if (!rawItems || !Array.isArray(rawItems) || rawItems.length === 0) {
      throw new BadRequestException('Giỏ hàng trống');
    }

    // 3. Tính toán tổng tiền và chuẩn hóa dữ liệu từng món
    const orderItems: any[] = [];
    for (const item of rawItems) {
      const productId = item.productId || item.id;
      const qty = Number(item.qty || 1);
      const size = item.size || 'M';
      const topping = item.topping || '';

      const product = await this.prisma.product.findUnique({
        where: { id: productId },
      });

      if (!product) {
        throw new NotFoundException(`Không tìm thấy sản phẩm với id: ${productId}`);
      }

      const basePrice = product.price || 0;
      const sizeExtra = SIZE_MODIFIERS[size as ProductSize] || 0;
      const toppingExtra = TOPPING_PRICES[topping as ToppingType] || 0;
      const unitPrice = basePrice + sizeExtra + toppingExtra;
      const lineTotal = unitPrice * qty;

      orderItems.push({
        productId,
        qty,
        size,
        topping,
        unitPrice,
        lineTotal,
      });
    }

    const total = orderItems.reduce((sum, item) => sum + item.lineTotal, 0);

    // 4. Tạo đơn PENDING; tồn kho chỉ trừ khi thanh toán thành công (PAID)
    return await this.prisma.$transaction(async (transaction) => {
      for (const item of orderItems) {
        const product = await transaction.product.findUnique({
          where: { id: item.productId },
          select: { id: true, stock: true },
        });
        if (!product) {
          throw new NotFoundException(
            `Không tìm thấy sản phẩm với id: ${item.productId}`,
          );
        }
        if (product.stock < item.qty) {
          throw new ConflictException(
            `Sản phẩm ${item.productId} không đủ tồn kho`,
          );
        }
      }

      const order = await transaction.order.create({
        data: {
          userId,
          status: OrderStatus.PENDING,
          total,
          items: {
            create: orderItems.map((item) => ({
              productId: item.productId,
              qty: item.qty,
              size: item.size,
              topping: item.topping,
              lineTotal: item.lineTotal,
            })),
          },
        },
        include: { items: true },
      });

      // 5. Xóa giỏ hàng trong database nếu có lưu
      try {
        await (transaction as any).cartItem.deleteMany({ where: { userId } });
      } catch (e) {}

      return order;
    });
  }

  async findMine(userId: string) {
    return this.prisma.order.findMany({
      where: { userId },
      include: {
        items: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });
  }

  async updateStatus(userId: string, orderId: string, status: OrderStatus) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, userId },
      include: { items: true },
    });

    if (!order) {
      throw new NotFoundException('Không tìm thấy đơn hàng');
    }

    if (
      status === OrderStatus.CANCELLED &&
      order.status === OrderStatus.PAID
    ) {
      for (const item of order.items) {
        try {
          await this.prisma.product.update({
            where: { id: item.productId },
            data: { stock: { increment: (item as any).qty || 1 } },
          });
        } catch (e) {}
      }
    }

    return this.prisma.order.update({
      where: { id: orderId },
      data: { status },
      include: { items: true },
    });
  }

  async cancel(userId: string, orderId: string) {
    return this.updateStatus(userId, orderId, OrderStatus.CANCELLED);
  }

  async retryPayment(userId: string, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, userId },
      include: { items: true },
    });

    if (!order) {
      throw new NotFoundException('Không tìm thấy đơn hàng');
    }
    return order;
  }
}