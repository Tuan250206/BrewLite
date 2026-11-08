import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { IngredientUsage, Prisma, StockReason } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import {
  availableCups,
  costForSize,
  isSizeCode,
  RecipeQuantityLine,
  requirementsForItem,
  SharedIngredientQuantity,
  SIZE_CODES,
  SIZE_FACTORS,
} from './recipe-calculator';

/** Dòng hàng cần TRỪ kho: cần size để tính định lượng. */
export interface StockItemInput {
  productId: string;
  size: string;
  qty: number;
}

/** Dòng hàng của đơn CŨ (trả tiền trước khi có sổ kho): hoàn theo Product.stock. */
export interface LegacyStockItem {
  productId: string;
  qty: number;
}

export interface RestoreResult {
  restoredIngredients: number;
  restoredLegacyProducts: number;
}

/** API cũ (trừ theo Product.stock). Giữ tạm để orders/payments còn biên dịch. */
export interface StockRequest {
  productId: string;
  qty: number;
}

type DbClient = Pick<
  Prisma.TransactionClient,
  'ingredient' | 'product' | 'recipeItem' | 'stockMovement'
>;

interface RecipeSnapshot {
  shared: SharedIngredientQuantity[];
  linesByProduct: Map<string, RecipeQuantityLine[]>;
  ingredientNames: Map<string, string>;
  productNames: Map<string, string>;
}

function formatQty(value: Prisma.Decimal): string {
  return value.toDecimalPlaces(3).toString();
}

function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Sắp theo id: mọi transaction khóa nguyên liệu cùng thứ tự -> không deadlock. */
function sortIds(totals: Map<string, Prisma.Decimal>): string[] {
  return Array.from(totals.keys()).sort();
}

@Injectable()
export class InventoryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Số ly còn làm được của từng món.
   * Món chưa khai công thức thì trả Product.stock (dữ liệu cũ) để menu không
   * báo "Hết hàng" sai.
   */
  async getAvailabilityByProduct(): Promise<Map<string, number>> {
    const [snapshot, products, ingredients] = await Promise.all([
      this.loadRecipeSnapshot(this.prisma),
      this.prisma.product.findMany({ select: { id: true, stock: true } }),
      this.prisma.ingredient.findMany({ select: { id: true, stockQty: true } }),
    ]);

    const stockById = new Map(ingredients.map((item) => [item.id, item.stockQty]));
    const availability = new Map<string, number>();

    for (const product of products) {
      const lines = snapshot.linesByProduct.get(product.id);
      const cups = lines
        ? availableCups(lines, snapshot.shared, stockById)
        : null;
      availability.set(product.id, cups ?? product.stock);
    }

    return availability;
  }

  /** Kiểm tra đủ nguyên liệu cho cả đơn (chỉ đọc, không ghi). */
  async assertOrderAvailabilityInTransaction(
    client: DbClient,
    items: StockItemInput[],
  ): Promise<void> {
    const { snapshot, totals, firstUse } = await this.buildRequirements(
      client,
      items,
    );
    if (totals.size === 0) {
      return;
    }

    const ids = sortIds(totals);
    const rows = await client.ingredient.findMany({
      where: { id: { in: ids } },
      select: { id: true, stockQty: true },
    });
    const stockById = new Map(rows.map((row) => [row.id, row.stockQty]));

    for (const ingredientId of ids) {
      const required = totals.get(ingredientId) ?? new Prisma.Decimal(0);
      const available = stockById.get(ingredientId) ?? new Prisma.Decimal(0);
      if (available.lt(required)) {
        const ingredientName =
          snapshot.ingredientNames.get(ingredientId) ?? 'nguyên liệu';
        const productName = firstUse.get(ingredientId) ?? 'Món';
        throw new BadRequestException(
          `Không đủ tồn kho cho "${productName}": ${ingredientName} cần ${formatQty(required)} nhưng chỉ còn ${formatQty(available)}`,
        );
      }
    }
  }

  /**
   * Trừ kho khi đơn chuyển PAID: gộp định lượng mọi dòng, sắp theo id,
   * trừ bằng updateMany có điều kiện (chống bán quá tồn) và ghi sổ.
   * Idempotent: nếu đã có dòng ORDER cho nguyên liệu đó thì bỏ qua.
   */
  async deductForOrderInTransaction(
    client: DbClient,
    orderId: string,
    items: StockItemInput[],
  ): Promise<{ deductedIngredients: number }> {
    const { snapshot, totals } = await this.buildRequirements(client, items);
    if (totals.size === 0) {
      return { deductedIngredients: 0 };
    }

    let deductedIngredients = 0;

    for (const ingredientId of sortIds(totals)) {
      const required = totals.get(ingredientId) ?? new Prisma.Decimal(0);
      if (required.lte(0)) {
        continue;
      }

      const already = await client.stockMovement.findFirst({
        where: { orderId, ingredientId, reason: StockReason.ORDER },
        select: { id: true },
      });
      if (already) {
        continue;
      }

      const updated = await client.ingredient.updateMany({
        where: { id: ingredientId, stockQty: { gte: required } },
        data: { stockQty: { decrement: required } },
      });
      if (updated.count === 0) {
        const ingredientName =
          snapshot.ingredientNames.get(ingredientId) ?? 'nguyên liệu';
        throw new BadRequestException(
          `Không đủ tồn kho để xuất "${ingredientName}"`,
        );
      }

      await client.stockMovement.create({
        data: {
          ingredientId,
          change: required.negated(),
          reason: StockReason.ORDER,
          orderId,
        },
      });
      deductedIngredients += 1;
    }

    await this.recalculateProductStocksInTransaction(client);
    return { deductedIngredients };
  }

  /**
   * Hoàn kho khi hủy đơn đã thanh toán.
   * Cộng lại ĐÚNG phần đã trừ trong sổ (không tính lại công thức, vì công thức
   * có thể đã bị sửa sau khi bán). Đơn cũ không có sổ -> hoàn theo Product.stock.
   */
  async restoreForOrderInTransaction(
    client: DbClient,
    orderId: string,
    legacyItems: LegacyStockItem[] = [],
  ): Promise<RestoreResult> {
    const movements = await client.stockMovement.findMany({
      where: { orderId, reason: StockReason.ORDER },
      select: { ingredientId: true, change: true },
    });

    if (movements.length === 0) {
      const restoredLegacyProducts = await this.restoreLegacyProductStockInTransaction(
        client,
        legacyItems,
      );
      return {
        restoredIngredients: 0,
        restoredLegacyProducts,
      };
    }

    const totals = new Map<string, Prisma.Decimal>();
    for (const movement of movements) {
      const quantity = movement.change.abs();
      totals.set(
        movement.ingredientId,
        (totals.get(movement.ingredientId) ?? new Prisma.Decimal(0)).plus(
          quantity,
        ),
      );
    }

    for (const ingredientId of sortIds(totals)) {
      const quantity = totals.get(ingredientId) ?? new Prisma.Decimal(0);
      if (quantity.lte(0)) {
        continue;
      }

      await client.ingredient.updateMany({
        where: { id: ingredientId },
        data: { stockQty: { increment: quantity } },
      });
      await client.stockMovement.create({
        data: {
          ingredientId,
          change: quantity,
          reason: StockReason.ORDER_CANCELLED,
          orderId,
        },
      });
    }

    await this.recalculateProductStocksInTransaction(client);
    return {
      restoredIngredients: totals.size,
      restoredLegacyProducts: 0,
    };
  }

  /**
   * Ghi lại Product.stock = số ly còn làm được (size M).
   * Chỉ đụng tới món CÓ công thức; món chưa có công thức giữ nguyên stock cũ.
   */
  async recalculateProductStocksInTransaction(
    client: DbClient,
  ): Promise<Map<string, number>> {
    const [snapshot, ingredients] = await Promise.all([
      this.loadRecipeSnapshot(client),
      client.ingredient.findMany({ select: { id: true, stockQty: true } }),
    ]);

    const stockById = new Map(ingredients.map((item) => [item.id, item.stockQty]));
    const availability = new Map<string, number>();

    for (const [productId, lines] of snapshot.linesByProduct) {
      const cups = availableCups(lines, snapshot.shared, stockById) ?? 0;
      availability.set(productId, cups);

      await client.product.updateMany({
        where: { id: productId, stock: { not: cups } },
        data: { stock: cups },
      });
    }

    return availability;
  }

  /** Gộp định lượng của mọi dòng hàng thành nhu cầu theo từng nguyên liệu. */
  private async buildRequirements(client: DbClient, items: StockItemInput[]) {
    const snapshot = await this.loadRecipeSnapshot(client);
    const totals = new Map<string, Prisma.Decimal>();
    const firstUse = new Map<string, string>();

    for (const item of items) {
      const lines = snapshot.linesByProduct.get(item.productId);
      if (!lines || lines.length === 0 || item.qty <= 0) {
        continue;
      }

      const size = isSizeCode(item.size) ? item.size : 'M';
      const perItem = requirementsForItem(lines, snapshot.shared, size, item.qty);
      const productName = snapshot.productNames.get(item.productId) ?? 'Món';

      for (const [ingredientId, quantity] of perItem) {
        const rounded = quantity.toDecimalPlaces(3);
        totals.set(
          ingredientId,
          (totals.get(ingredientId) ?? new Prisma.Decimal(0)).plus(rounded),
        );
        if (!firstUse.has(ingredientId)) {
          firstUse.set(ingredientId, productName);
        }
      }
    }

    return { snapshot, totals, firstUse };
  }

  private async loadRecipeSnapshot(client: DbClient): Promise<RecipeSnapshot> {
    const [ingredients, recipeItems, products] = await Promise.all([
      client.ingredient.findMany({
        select: { id: true, name: true, usageType: true, perCupQty: true },
      }),
      client.recipeItem.findMany({
        select: { productId: true, ingredientId: true, qtySizeM: true },
      }),
      client.product.findMany({ select: { id: true, name: true } }),
    ]);

    const shared: SharedIngredientQuantity[] = ingredients.flatMap((item) =>
      item.usageType !== IngredientUsage.RECIPE && item.perCupQty
        ? [
            {
              id: item.id,
              usageType: item.usageType,
              perCupQty: item.perCupQty,
            },
          ]
        : [],
    );

    const linesByProduct = new Map<string, RecipeQuantityLine[]>();
    for (const line of recipeItems) {
      const lines = linesByProduct.get(line.productId) ?? [];
      lines.push({
        ingredientId: line.ingredientId,
        qtySizeM: line.qtySizeM,
      });
      linesByProduct.set(line.productId, lines);
    }

    return {
      shared,
      linesByProduct,
      ingredientNames: new Map(ingredients.map((item) => [item.id, item.name])),
      productNames: new Map(products.map((item) => [item.id, item.name])),
    };
  }

  /** Đơn cũ: hoàn thẳng vào Product.stock, không có sổ kho để dựa vào. */
  private async restoreLegacyProductStockInTransaction(
    client: DbClient,
    items: LegacyStockItem[],
  ): Promise<number> {
    const totals = new Map<string, number>();
    for (const item of items) {
      if (item.qty <= 0) {
        continue;
      }
      totals.set(item.productId, (totals.get(item.productId) ?? 0) + item.qty);
    }

    const productIds = Array.from(totals.keys()).sort();
    for (const productId of productIds) {
      await client.product.updateMany({
        where: { id: productId },
        data: { stock: { increment: totals.get(productId) ?? 0 } },
      });
    }

    return productIds.length;
  }

  // ---------------------------------------------------------------------------
  // STAFF: quản lý nguyên liệu
  // ---------------------------------------------------------------------------

  /** Danh sách nguyên liệu kèm số công thức đang dùng và cờ sắp hết. */
  async listIngredients() {
    const rows = await this.prisma.ingredient.findMany({
      orderBy: [{ usageType: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        unit: true,
        usageType: true,
        perCupQty: true,
        stockQty: true,
        minStock: true,
        unitCost: true,
        _count: { select: { recipeItems: true } },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      unit: row.unit,
      usageType: row.usageType,
      perCupQty: row.perCupQty === null ? null : Number(row.perCupQty),
      stockQty: Number(row.stockQty),
      minStock: Number(row.minStock),
      unitCost: Number(row.unitCost),
      recipeCount: row._count.recipeItems,
      belowMinStock: Number(row.stockQty) <= Number(row.minStock),
    }));
  }

  /**
   * Sửa thông tin nguyên liệu. KHÔNG nhận stockQty: mọi thay đổi tồn kho phải
   * đi qua adjustStock() để luôn có dòng sổ.
   */
  async updateIngredient(
    id: string,
    input: {
      name?: string;
      unit?: string;
      usageType?: IngredientUsage;
      perCupQty?: number;
      minStock?: number;
      unitCost?: number;
    },
  ) {
    const existing = await this.prisma.ingredient.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy nguyên liệu');
    }

    const nextUsage = input.usageType ?? existing.usageType;
    const referenced = await this.prisma.recipeItem.count({
      where: { ingredientId: id },
    });
    if (nextUsage !== IngredientUsage.RECIPE && referenced > 0) {
      throw new ConflictException(
        `Nguyên liệu đang nằm trong ${referenced} công thức, hãy gỡ khỏi công thức trước`,
      );
    }

    const nextPerCup =
      input.perCupQty !== undefined
        ? input.perCupQty
        : nextUsage === IngredientUsage.RECIPE
          ? null
          : Number(existing.perCupQty ?? 0);
    this.assertPerCupRule(nextUsage, nextPerCup);

    const nextName = input.name?.trim() ?? existing.name;
    if (nextName !== existing.name) {
      const duplicated = await this.prisma.ingredient.findUnique({
        where: { name: nextName },
        select: { id: true },
      });
      if (duplicated) {
        throw new ConflictException(`Nguyên liệu "${nextName}" đã tồn tại`);
      }
    }

    const updated = await this.prisma.$transaction(async (transaction) => {
      const row = await transaction.ingredient.update({
        where: { id },
        data: {
          name: nextName,
          unit: input.unit?.trim() ?? existing.unit,
          usageType: nextUsage,
          perCupQty:
            nextPerCup === null ? null : new Prisma.Decimal(nextPerCup),
          minStock:
            input.minStock !== undefined
              ? new Prisma.Decimal(input.minStock)
              : existing.minStock,
          unitCost:
            input.unitCost !== undefined
              ? new Prisma.Decimal(input.unitCost)
              : existing.unitCost,
        },
      });

      // Đổi định lượng/loại -> số ly còn làm được đổi theo.
      await this.recalculateProductStocksInTransaction(transaction);
      return row;
    });

    return {
      id: updated.id,
      name: updated.name,
      unit: updated.unit,
      usageType: updated.usageType,
      perCupQty: updated.perCupQty === null ? null : Number(updated.perCupQty),
      minStock: Number(updated.minStock),
      unitCost: Number(updated.unitCost),
    };
  }

  /** Nhập kho (RESTOCK) hoặc điều chỉnh tay (ADJUSTMENT). Luôn ghi sổ. */
  async adjustStock(
    id: string,
    input: { quantity: number; reason: 'RESTOCK' | 'ADJUSTMENT'; note?: string },
    staffId: string,
  ) {
    if (input.reason === 'RESTOCK' && input.quantity <= 0) {
      throw new BadRequestException('Số lượng nhập kho phải lớn hơn 0');
    }
    if (input.reason === 'ADJUSTMENT' && input.quantity === 0) {
      throw new BadRequestException('Số lượng điều chỉnh phải khác 0');
    }

    const delta = new Prisma.Decimal(input.quantity);

    return this.prisma.$transaction(async (transaction) => {
      const ingredient = await transaction.ingredient.findUnique({
        where: { id },
        select: { id: true, name: true, unit: true, stockQty: true },
      });
      if (!ingredient) {
        throw new NotFoundException('Không tìm thấy nguyên liệu');
      }

      const updated = await transaction.ingredient.updateMany({
        where:
          delta.lt(0)
            ? { id, stockQty: { gte: delta.negated() } }
            : { id },
        data: { stockQty: { increment: delta } },
      });
      if (updated.count === 0) {
        throw new BadRequestException(
          `Không thể trừ ${formatQty(delta.abs())} ${ingredient.unit}: tồn chỉ còn ${formatQty(ingredient.stockQty)}`,
        );
      }

      await transaction.stockMovement.create({
        data: {
          ingredientId: id,
          change: delta,
          reason:
            input.reason === 'RESTOCK'
              ? StockReason.RESTOCK
              : StockReason.ADJUSTMENT,
          staffId,
          note: input.note ?? null,
        },
      });

      await this.recalculateProductStocksInTransaction(transaction);

      const fresh = await transaction.ingredient.findUniqueOrThrow({
        where: { id },
        select: { stockQty: true, minStock: true },
      });

      return {
        id,
        name: ingredient.name,
        unit: ingredient.unit,
        stockQty: Number(fresh.stockQty),
        minStock: Number(fresh.minStock),
      };
    });
  }

  /** Toàn bộ công thức: định lượng 3 size, số ly còn làm được và COGS. */
  async listRecipes() {
    const [products, ingredients, recipeItems] = await Promise.all([
      this.prisma.product.findMany({
        orderBy: { name: 'asc' },
        select: { id: true, name: true, price: true },
      }),
      this.prisma.ingredient.findMany({
        select: {
          id: true,
          name: true,
          unit: true,
          usageType: true,
          perCupQty: true,
          unitCost: true,
          stockQty: true,
        },
      }),
      this.prisma.recipeItem.findMany({
        select: { productId: true, ingredientId: true, qtySizeM: true },
      }),
    ]);

    const ingredientById = new Map(ingredients.map((item) => [item.id, item]));
    const stockById = new Map(
      ingredients.map((item) => [item.id, item.stockQty]),
    );
    const unitCostById = new Map(
      ingredients.map((item) => [item.id, Number(item.unitCost)]),
    );
    const shared: SharedIngredientQuantity[] = ingredients.flatMap((item) =>
      item.usageType !== IngredientUsage.RECIPE && item.perCupQty
        ? [
            {
              id: item.id,
              usageType: item.usageType,
              perCupQty: item.perCupQty,
            },
          ]
        : [],
    );

    const linesByProduct = new Map<string, RecipeQuantityLine[]>();
    for (const line of recipeItems) {
      const list = linesByProduct.get(line.productId) ?? [];
      list.push({
        ingredientId: line.ingredientId,
        qtySizeM: line.qtySizeM,
      });
      linesByProduct.set(line.productId, list);
    }

    return products.map((product) => {
      const lines = linesByProduct.get(product.id) ?? [];

      return {
        productId: product.id,
        productName: product.name,
        price: product.price,
        hasRecipe: lines.length > 0,
        // null = chưa có công thức (khác hẳn 0 = hết hàng).
        availableCups: availableCups(lines, shared, stockById),
        lines: lines.map((line) => {
          const ingredient = ingredientById.get(line.ingredientId);
          const qtyM = line.qtySizeM.toNumber();
          return {
            ingredientId: line.ingredientId,
            ingredientName: ingredient?.name ?? '',
            unit: ingredient?.unit ?? '',
            stockQty: ingredient ? Number(ingredient.stockQty) : 0,
            qtySizeM: qtyM,
            qtySizeS: roundQty(qtyM * SIZE_FACTORS.S),
            qtySizeL: roundQty(qtyM * SIZE_FACTORS.L),
            costSizeM: Math.round(
              qtyM * (ingredient ? Number(ingredient.unitCost) : 0),
            ),
          };
        }),
        cost: SIZE_CODES.map((size) =>
          costForSize({
            lines,
            shared,
            unitCostById,
            size,
            basePrice: product.price,
          }),
        ),
      };
    });
  }

  /**
   * Lưu công thức của 1 món: ghi đè toàn bộ, không sửa từng dòng.
   * items = [] nghĩa là xoá công thức, món quay về dùng Product.stock cũ.
  */
  async saveRecipe(
    productId: string,
    input: { items: Array<{ ingredientId: string; qtySizeM: number }> },
  ) {
    const items = input.items.map((item) => ({
      ingredientId: item.ingredientId,
      qtySizeM: new Prisma.Decimal(item.qtySizeM),
    }));

    if (items.some((item) => item.qtySizeM.lte(0))) {
      throw new BadRequestException('Định lượng mỗi dòng phải lớn hơn 0');
    }

    const uniqueIds = Array.from(
      new Set(items.map((item) => item.ingredientId)),
    );
    if (uniqueIds.length !== items.length) {
      throw new BadRequestException(
        'Một nguyên liệu chỉ được xuất hiện một lần trong công thức',
      );
    }

    return this.prisma.$transaction(async (transaction) => {
      const product = await transaction.product.findUnique({
        where: { id: productId },
        select: { id: true, name: true },
      });
      if (!product) {
        throw new NotFoundException('Không tìm thấy sản phẩm');
      }

      if (uniqueIds.length > 0) {
        const found = await transaction.ingredient.findMany({
          where: { id: { in: uniqueIds } },
          select: { id: true, name: true, usageType: true },
        });

        if (found.length !== uniqueIds.length) {
          const foundIds = new Set(found.map((row) => row.id));
          const missing = uniqueIds.filter((id) => !foundIds.has(id));
          throw new BadRequestException(
            `Không tìm thấy nguyên liệu: ${missing.join(', ')}`,
          );
        }

        const sharedUsed = found.filter(
          (row) => row.usageType !== IngredientUsage.RECIPE,
        );
        if (sharedUsed.length > 0) {
          throw new BadRequestException(
            `${sharedUsed.map((row) => row.name).join(', ')} là bao bì/đường/đá: dùng định lượng mỗi ly, không khai trong công thức`,
          );
        }
      }

      // Dòng bị bỏ khỏi công thức thì xoá; dòng còn lại thì cập nhật tại chỗ.
      await transaction.recipeItem.deleteMany({
        where: { productId, ingredientId: { notIn: uniqueIds } },
      });

      for (const item of items) {
        await transaction.recipeItem.upsert({
          where: {
            productId_ingredientId: {
              productId,
              ingredientId: item.ingredientId,
            },
          },
          update: { qtySizeM: item.qtySizeM },
          create: {
            productId,
            ingredientId: item.ingredientId,
            qtySizeM: item.qtySizeM,
          },
        });
      }

      // Đổi công thức -> số ly và Product.stock đổi ngay, không chờ bán.
      const availability =
        await this.recalculateProductStocksInTransaction(transaction);

      return {
        productId,
        productName: product.name,
        lineCount: items.length,
        availableCups: availability.get(productId) ?? 0,
      };
    });
  }

  /**
   * RECIPE lấy định lượng từ công thức nên perCupQty phải rỗng.
   * Bao bì/đường/đá thì bắt buộc > 0, nếu không phép tính số ly sẽ bỏ qua
   * nguyên liệu đó và kho bị trừ thiếu.
   */
  private assertPerCupRule(
    usageType: IngredientUsage,
    perCupQty: number | null,
  ) {
    if (usageType === IngredientUsage.RECIPE) {
      if (perCupQty !== null && perCupQty > 0) {
        throw new BadRequestException(
          'Nguyên liệu RECIPE không dùng perCupQty, định lượng nằm trong công thức',
        );
      }
      return;
    }
    if (!perCupQty || perCupQty <= 0) {
      throw new BadRequestException(
        'Bao bì / đường / đá phải có định lượng mỗi ly lớn hơn 0',
      );
    }
  }

  // ---------------------------------------------------------------------------
  // LEGACY: chỉ còn test cũ (inventory.service.spec.ts, e2e) dùng. Luồng thật
  // đã dùng deductForOrderInTransaction / restoreForOrderInTransaction.
  // ---------------------------------------------------------------------------

  async reserveStock(items: StockRequest[]) {
    this.validateItems(items);
    return this.prisma.$transaction((transaction) =>
      this.reserveStockInTransaction(transaction, items),
    );
  }

  async reserveStockInTransaction(
    transaction: Prisma.TransactionClient,
    items: StockRequest[],
  ) {
    this.validateItems(items);
    const reservedItems: StockRequest[] = [];

    for (const item of items) {
      const result = await transaction.product.updateMany({
        where: { id: item.productId, stock: { gte: item.qty } },
        data: { stock: { decrement: item.qty } },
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

  async restoreStockInTransaction(
    transaction: Prisma.TransactionClient,
    items: StockRequest[],
  ) {
    this.validateItems(items);

    const restoredItems = new Map<string, number>();
    for (const item of items) {
      restoredItems.set(
        item.productId,
        (restoredItems.get(item.productId) ?? 0) + item.qty,
      );
    }

    for (const [productId, qty] of restoredItems) {
      const result = await transaction.product.updateMany({
        where: { id: productId },
        data: { stock: { increment: qty } },
      });

      if (result.count === 0) {
        const product = await transaction.product.findUnique({
          where: { id: productId },
          select: { id: true },
        });
        if (!product) {
          throw new NotFoundException(
            `Không tìm thấy sản phẩm có id ${productId}`,
          );
        }

        throw new ConflictException(
          `Không thể khôi phục tồn kho cho sản phẩm ${productId}`,
        );
      }
    }

    return {
      restoredItems: Array.from(restoredItems, ([productId, qty]) => ({
        productId,
        qty,
      })),
    };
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