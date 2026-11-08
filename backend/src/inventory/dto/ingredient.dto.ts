import { IngredientUsage, StockReason } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';

const QTY = { maxDecimalPlaces: 3 };

export class UpdateIngredientDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'Tên nguyên liệu không được để trống' })
  name?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'Đơn vị không được để trống' })
  unit?: string;

  @IsOptional()
  @IsEnum(IngredientUsage, { message: 'Loại nguyên liệu không hợp lệ' })
  usageType?: IngredientUsage;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(QTY)
  @Min(0)
  perCupQty?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(QTY)
  @Min(0)
  minStock?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  unitCost?: number;
}

export class AdjustStockDto {
  @Type(() => Number)
  @IsNumber(QTY, { message: 'Số lượng phải là số' })
  quantity!: number;

  @IsIn([StockReason.RESTOCK, StockReason.ADJUSTMENT], {
    message: 'Lý do chỉ nhận RESTOCK hoặc ADJUSTMENT',
  })
  reason!: 'RESTOCK' | 'ADJUSTMENT';

  @IsOptional()
  @IsString()
  note?: string;
}