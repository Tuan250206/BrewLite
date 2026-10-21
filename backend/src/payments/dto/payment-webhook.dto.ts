import { IsIn, IsNumber, IsString, IsUUID } from 'class-validator';

export class PaymentWebhookDto {
  @IsUUID()
  eventId: string;

  @IsUUID()
  transactionId: string;

  @IsNumber()
  amount: number;

  @IsIn(['PAID', 'PAYMENT_FAILED'])
  status: 'PAID' | 'PAYMENT_FAILED';

  @IsString()
  occurredAt: string;
}
