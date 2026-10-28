import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export enum ProductSize {
  S = 'S',
  M = 'M',
  L = 'L',
}

export enum ToppingType {
  TRAN_CHAU_DEN = 'Trân châu đen',
  THACH_TRAI_CAY = 'Thạch trái cây',
  CREAM_CHEESE = 'Cream Cheese',
  PUDDING_TRUNG = 'Pudding trứng',
}

export class CreateOrderItemDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  productId!: string;

  @ApiProperty({ enum: ProductSize, example: ProductSize.M })
  @IsEnum(ProductSize)
  size!: ProductSize;

  // Cho phép Swagger chọn nhiều topping và validate mảng enum
  @ApiPropertyOptional({
    enum: ToppingType,
    isArray: true,
    example: [ToppingType.TRAN_CHAU_DEN, ToppingType.PUDDING_TRUNG],
  })
  @IsOptional()
  @IsArray()
  @IsEnum(ToppingType, { each: true })
  topping?: ToppingType[];

  @ApiProperty({ minimum: 1, example: 1 })
  @IsInt()
  @Min(1)
  qty!: number;
}

export class CreateOrderDto {
  @ApiProperty({ type: [CreateOrderItemDto] })
  @ValidateNested({ each: true })
  @Type(() => CreateOrderItemDto)
  items!: CreateOrderItemDto[];

  @ApiPropertyOptional({ type: Number, minimum: 0, default: 0, example: 10 })
  @IsOptional()
  @IsInt()
  @Min(0)
  // Optional ở tầng type: client được phép bỏ qua, giá trị mặc định 0 do
  // OrdersService.create() chuẩn hoá qua `dto.pointsRedeemed ?? 0`.
  pointsRedeemed?: number = 0;

  @ApiPropertyOptional({ example: 'BREW10' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  promotionCode?: string;
}