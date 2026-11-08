import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { InventoryService } from '../inventory/inventory.service';

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventoryService: InventoryService,
  ) {}

  async findAll() {
    const [products, availability] = await Promise.all([
      this.prisma.product.findMany({ orderBy: { name: 'asc' } }),
      this.inventoryService.getAvailabilityByProduct(),
    ]);

    return products.map((product) =>
      this.withComputedStock(product, availability),
    );
  }

  async findOne(id: string) {
    const product = await this.prisma.product.findUnique({ where: { id } });
    if (!product) {
      throw new NotFoundException(`Không tìm thấy sản phẩm có id ${id}`);
    }

    const availability = await this.inventoryService.getAvailabilityByProduct();
    return this.withComputedStock(product, availability);
  }

  /**
   * `stock` từ nay là SỐ LY còn làm được (tính từ Ingredient.stockQty), không
   * còn là cột Product.stock thô. Giữ nguyên tên field để menu không phải sửa.
   */
  private withComputedStock<T extends { id: string; stock: number }>(
    product: T,
    availability: Map<string, number>,
  ): T {
    return { ...product, stock: availability.get(product.id) ?? product.stock };
  }
}