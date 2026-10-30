import { IsIn, IsNotEmpty, IsString } from 'class-validator';

export class CreatePaymentDto {
  @IsNotEmpty({ message: 'Mã đơn hàng không được để trống' })
  @IsString({ message: 'Mã đơn hàng phải là chuỗi ký tự' })
  orderId: string;

  @IsNotEmpty({ message: 'Vui lòng chọn phương thức thanh toán' })
  @IsIn(['CARD'], {
    message: 'Phương thức thanh toán hiện chỉ hỗ trợ VNPAY',
  })
  method: 'CARD';
}