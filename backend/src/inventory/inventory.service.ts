import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';

export interface StockRequest {
  productId: string;
  qty: number;
}

@Injectable()
export class InventoryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Reserve stock for all requested products in one database transaction.
   * The conditional update is atomic: a product is decremented only while its
   * current stock is still greater than or equal to the requested quantity.
   */
  async reserveStock(items: StockRequest[]) {
    this.validateItems(items);
    return this.prisma.$transaction((transaction) =>
      this.reserveStockInTransaction(transaction, items),
    );
  }

  /** Reserve stock using a caller's transaction (for example, order creation). */
  async reserveStockInTransaction(
    transaction: Prisma.TransactionClient,
    items: StockRequest[],
  ) {
    this.validateItems(items);
    const reservedItems: StockRequest[] = [];

    for (const item of items) {
      const result = await transaction.product.updateMany({
        where: {
          id: item.productId,
          stock: { gte: item.qty },
        },
        data: {
          stock: { decrement: item.qty },
        },
      });

      if (result.count === 0) {
        const product = await transaction.product.findUnique({
          where: { id: item.productId },
          select: { id: true },
        });

        if (!product) {
          throw new NotFoundException(
            `Không tìm thấy sản phẩm có id ${item.productId}`,
          );
        }

        throw new ConflictException(
          `Sản phẩm ${item.productId} không đủ tồn kho`,
        );
      }

      reservedItems.push(item);
    }

    return { reservedItems };
  }

  private validateItems(items: StockRequest[]) {
    if (items.length === 0) {
      throw new BadRequestException('Đơn hàng phải có ít nhất một sản phẩm');
    }

    for (const item of items) {
      if (!Number.isInteger(item.qty) || item.qty <= 0) {
        throw new BadRequestException('Số lượng phải là số nguyên lớn hơn 0');
      }
    }
  }
}
