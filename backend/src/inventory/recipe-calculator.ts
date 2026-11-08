import { IngredientUsage, Prisma } from '@prisma/client';

/** Hệ số size theo mục 2C. Bao bì KHÔNG nhân hệ số này. */
export type SizeCode = 'S' | 'M' | 'L';

export const SIZE_CODES: readonly SizeCode[] = ['S', 'M', 'L'];

export const SIZE_FACTORS: Record<SizeCode, number> = {
  S: 0.8,
  M: 1,
  L: 1.25,
};

/** Chênh giá bán so với size M. */
export const SIZE_PRICE_DELTAS: Record<SizeCode, number> = {
  S: -5000,
  M: 0,
  L: 10000,
};

export function isSizeCode(value: string): value is SizeCode {
  return SIZE_CODES.includes(value as SizeCode);
}

export interface RecipeQuantityLine {
  ingredientId: string;
  qtySizeM: Prisma.Decimal;
}

/** Nguyên liệu dùng chung cho mọi món (usageType = PACKAGING | SUGAR | ICE). */
export interface SharedIngredientQuantity {
  id: string;
  usageType: IngredientUsage;
  perCupQty: Prisma.Decimal;
}

export interface SizeCostBreakdown {
  size: SizeCode;
  sizeFactor: number;
  price: number;
  cogsRecipe: number;
  cogsSugarIce: number;
  cogsPackaging: number;
  cogs: number;
  grossProfit: number;
  marginPercent: number;
}

const addQuantity = (
  totals: Map<string, Prisma.Decimal>,
  ingredientId: string,
  quantity: Prisma.Decimal,
) => {
  totals.set(
    ingredientId,
    (totals.get(ingredientId) ?? new Prisma.Decimal(0)).plus(quantity),
  );
};

/**
 * Lượng cần trừ cho MỘT dòng đơn:
 * - nguyên liệu riêng = qtySizeM x hệ số size x số ly
 * - đường/đá       = perCupQty x hệ số size x số ly 
 * - bao bì         = perCupQty x số ly 
 */
export function requirementsForItem(
  lines: RecipeQuantityLine[],
  shared: SharedIngredientQuantity[],
  size: SizeCode,
  cups: number,
): Map<string, Prisma.Decimal> {
  const factor = new Prisma.Decimal(SIZE_FACTORS[size]);
  const cupCount = new Prisma.Decimal(cups);
  const totals = new Map<string, Prisma.Decimal>();

  for (const line of lines) {
    addQuantity(
      totals,
      line.ingredientId,
      line.qtySizeM.mul(factor).mul(cupCount),
    );
  }

  for (const ingredient of shared) {
    const quantity =
      ingredient.usageType === IngredientUsage.PACKAGING
        ? ingredient.perCupQty.mul(cupCount)
        : ingredient.perCupQty.mul(factor).mul(cupCount);
    addQuantity(totals, ingredient.id, quantity);
  }

  return totals;
}

/**
 * Số ly còn làm được với size M làm chuẩn:
 * min(floor(tồn kho / định lượng)) trên mọi nguyên liệu của món.
 * Trả null khi món chưa có công thức, để nơi gọi dùng Product.stock cũ.
 */
export function availableCups(
  lines: RecipeQuantityLine[],
  shared: SharedIngredientQuantity[],
  stockById: Map<string, Prisma.Decimal>,
): number | null {
  if (lines.length === 0) {
    return null;
  }

  const cupsFrom = (ingredientId: string, perCup: Prisma.Decimal) => {
    if (perCup.lte(0)) {
      return Number.POSITIVE_INFINITY;
    }
    const stock = stockById.get(ingredientId) ?? new Prisma.Decimal(0);
    return Math.max(0, Math.floor(stock.toNumber() / perCup.toNumber()));
  };

  let minimum = Number.POSITIVE_INFINITY;
  for (const line of lines) {
    minimum = Math.min(minimum, cupsFrom(line.ingredientId, line.qtySizeM));
  }
  for (const ingredient of shared) {
    minimum = Math.min(minimum, cupsFrom(ingredient.id, ingredient.perCupQty));
  }

  return Number.isFinite(minimum) ? minimum : 0;
}

const roundTo = (value: number, digits = 0) => {
  const multiplier = 10 ** digits;
  return Math.round(value * multiplier) / multiplier;
};

/**
 * COGS + lợi nhuận gộp cho 1 size (mục 3):
 * (COGS riêng + COGS đường/đá) x hệ số size + COGS bao bì.
 * COGS topping = 0 ở phiên bản này.
 */
export function costForSize(params: {
  lines: RecipeQuantityLine[];
  shared: SharedIngredientQuantity[];
  unitCostById: Map<string, number>;
  size: SizeCode;
  basePrice: number;
}): SizeCostBreakdown {
  const { lines, shared, unitCostById, size, basePrice } = params;
  const factor = SIZE_FACTORS[size];
  const unitCostOf = (ingredientId: string) => unitCostById.get(ingredientId) ?? 0;

  let cogsRecipe = 0;
  for (const line of lines) {
    cogsRecipe += line.qtySizeM.toNumber() * factor * unitCostOf(line.ingredientId);
  }

  let cogsSugarIce = 0;
  let cogsPackaging = 0;
  for (const ingredient of shared) {
    const perCupCost = ingredient.perCupQty.toNumber() * unitCostOf(ingredient.id);
    if (ingredient.usageType === IngredientUsage.PACKAGING) {
      cogsPackaging += perCupCost;
    } else {
      cogsSugarIce += perCupCost * factor;
    }
  }

  const cogs = cogsRecipe + cogsSugarIce + cogsPackaging;
  const price = basePrice + SIZE_PRICE_DELTAS[size];
  const grossProfit = price - cogs;

  return {
    size,
    sizeFactor: factor,
    price,
    cogsRecipe: roundTo(cogsRecipe),
    cogsSugarIce: roundTo(cogsSugarIce),
    cogsPackaging: roundTo(cogsPackaging),
    cogs: roundTo(cogs),
    grossProfit: roundTo(grossProfit),
    marginPercent: price > 0 ? roundTo((grossProfit / price) * 100, 1) : 0,
  };
}