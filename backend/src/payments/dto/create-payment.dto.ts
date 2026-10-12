import { IsNotEmpty, IsString, IsIn, IsOptional, IsBoolean } from 'class-validator';

export class CreatePaymentDto {
  @IsNotEmpty({ message: 'Mã đơn hàng không được để trống' })
  @IsString({ message: 'Mã đơn hàng phải là chuỗi ký tự' })
  orderId: string;

  @IsNotEmpty({ message: 'Vui lòng chọn phương thức thanh toán' })
  @IsIn(['WALLET', 'CARD'], {
    message: 'Phương thức chỉ có thể là WALLET hoặc CARD',
  })
  method: 'WALLET' | 'CARD';

  @IsOptional()
  @IsBoolean()
  simulateFail?: boolean; // Cờ dùng để kiểm thử trường hợp thanh toán thất bại
}