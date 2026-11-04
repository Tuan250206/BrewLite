import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import type { Response } from 'express';
import { PaymentsService } from './payments.service';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { PaymentWebhookDto } from './dto/payment-webhook.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { VnpayReturnQuery } from './vnpay.service';

type AuthenticatedRequest = Request & {
  user: { userId: string; email: string };
};

@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @UseGuards(JwtAuthGuard)
  @Post()
  async processPayment(
    @Req() request: AuthenticatedRequest,
    @Body() dto: CreatePaymentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    if (!idempotencyKey?.trim()) {
      throw new BadRequestException('Thiếu header Idempotency-Key');
    }

    return this.paymentsService.processPayment(
      request.user.userId,
      dto,
      idempotencyKey.trim(),
      request.ip ?? '127.0.0.1',
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get('orders/:orderId/status')
  getOrderPaymentStatus(
    @Req() request: AuthenticatedRequest,
    @Param('orderId') orderId: string,
  ) {
    return this.paymentsService.getOrderPaymentStatus(
      request.user.userId,
      orderId,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Post('orders/:orderId/resume')
  resumeOrderPayment(
    @Req() request: AuthenticatedRequest,
    @Param('orderId') orderId: string,
  ) {
    return this.paymentsService.resumeOrderPayment(
      request.user.userId,
      orderId,
      request.ip ?? '127.0.0.1',
    );
  }

  @Post('gateway-confirm/:token')
  confirmAtMockGateway(@Param('token') token: string) {
    return this.paymentsService.requestGatewayConfirmation(token);
  }

  @Post('webhook')
  receiveGatewayWebhook(
    @Body() payload: PaymentWebhookDto,
    @Headers('x-mock-gateway-signature') signature?: string,
  ) {
    return this.paymentsService.handleGatewayWebhook(payload, signature ?? '');
  }

  @Get('vnpay/return')
  async receiveVnpayReturn(
    @Query() query: VnpayReturnQuery,
    @Res() response: Response,
  ) {
    const frontendUrl = await this.paymentsService.handleVnpayReturn(query);
    return response.redirect(302, frontendUrl);
  }

  @Get('vnpay/ipn')
  receiveVnpayIpn(@Query() query: VnpayReturnQuery) {
    return this.paymentsService.handleVnpayIpn(query);
  }
}