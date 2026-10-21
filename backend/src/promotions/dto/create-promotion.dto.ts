import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreatePromotionDto {
  @ApiProperty({ example: 'BREW10' })
  @IsString()
  @MinLength(3)
  @MaxLength(30)
  code!: string;

  @ApiProperty({ example: 'Giảm 10% cho đơn hàng' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  description!: string;

  @ApiProperty({ example: 10, minimum: 1, maximum: 100 })
  @IsNumber()
  @Min(1)
  @Max(100)
  discountPercent!: number;

  @ApiPropertyOptional({ example: 80000, minimum: 0, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  minimumOrderAmount?: number;

  @ApiProperty({ example: '2026-10-20T00:00:00.000Z' })
  @IsDateString()
  startsAt!: string;

  @ApiProperty({ example: '2026-12-31T23:59:59.000Z' })
  @IsDateString()
  expiresAt!: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
