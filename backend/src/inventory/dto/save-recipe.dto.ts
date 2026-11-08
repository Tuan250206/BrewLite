import { Type } from 'class-transformer';
import {
  IsArray,
  IsNotEmpty,
  IsNumber,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

export class SaveRecipeLineDto {
  @IsString()
  @IsNotEmpty({ message: 'Thiếu ingredientId' })
  ingredientId!: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 }, { message: 'Định lượng phải là số' })
  @Min(0.001, { message: 'Định lượng phải lớn hơn 0' })
  qtySizeM!: number;
}

export class SaveRecipeDto {
  // Mảng rỗng được phép: dùng để xoá công thức của món.
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SaveRecipeLineDto)
  items!: SaveRecipeLineDto[];
}