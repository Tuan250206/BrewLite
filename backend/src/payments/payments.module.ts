import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { InventoryModule } from '../inventory/inventory.module';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { MockPaymentGatewayService } from './mock-payment-gateway.service';
import { VnpayService } from './vnpay.service';

@Module({
  imports: [AuthModule, InventoryModule],
  controllers: [PaymentsController],
  providers: [PaymentsService, MockPaymentGatewayService, VnpayService],
})
export class PaymentsModule {}