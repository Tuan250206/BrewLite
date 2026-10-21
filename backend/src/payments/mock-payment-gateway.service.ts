import { Injectable } from '@nestjs/common';
import {
  createHmac,
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import QRCode from 'qrcode';

export interface MockGatewayWebhook {
  eventId: string;
  transactionId: string;
  amount: number;
  status: 'PAID' | 'PAYMENT_FAILED';
  occurredAt: string;
}

@Injectable()
export class MockPaymentGatewayService {
  private readonly webhookSecret =
    process.env.MOCK_GATEWAY_WEBHOOK_SECRET ??
    (process.env.NODE_ENV === 'production'
      ? ''
      : 'brewlite-local-mock-webhook-secret');

  hashConfirmationToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  createQrCode(paymentUrl: string) {
    return QRCode.toDataURL(paymentUrl);
  }

  async sendPaymentWebhook(payload: MockGatewayWebhook) {
    if (!this.webhookSecret) {
      throw new Error(
        'MOCK_GATEWAY_WEBHOOK_SECRET must be configured in production',
      );
    }

    const body = JSON.stringify(payload);
    const signature = createHmac('sha256', this.webhookSecret)
      .update(body)
      .digest('hex');
    const webhookUrl =
      process.env.PAYMENT_WEBHOOK_URL ??
      'http://127.0.0.1:3001/payments/webhook';
    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Mock-Gateway-Signature': signature,
      },
      body,
    });

    const result = await response.json();
    if (!response.ok) {
      const message =
        typeof result.message === 'string'
          ? result.message
          : 'BrewLite từ chối webhook thanh toán';
      throw new Error(message);
    }

    return result;
  }

  verifyWebhookSignature(payload: MockGatewayWebhook, signature: string) {
    if (!this.webhookSecret || !/^[a-f0-9]{64}$/i.test(signature)) {
      return false;
    }

    const expected = createHmac('sha256', this.webhookSecret)
      .update(JSON.stringify(payload))
      .digest();
    const received = Buffer.from(signature, 'hex');
    return (
      expected.length === received.length &&
      timingSafeEqual(expected, received)
    );
  }

  async initializePayment(input: {
    orderId: string;
    amount: number;
    method: string;
  }) {
    const transactionId = randomUUID();
    const frontendUrl =
      process.env.FRONTEND_URL?.replace(/\/+$/, '') ?? 'http://localhost:3000';
    const paymentUrl = new URL('/mock-gateway', frontendUrl);
    paymentUrl.searchParams.set('transactionId', transactionId);
    paymentUrl.searchParams.set('orderId', input.orderId);
    paymentUrl.searchParams.set('amount', String(input.amount));
    paymentUrl.searchParams.set('method', input.method);

    return {
      transactionId,
      paymentUrl: paymentUrl.toString(),
      qrCodeDataUrl: await this.createQrCode(paymentUrl.toString()),
    };
  }

  createConfirmationEmail(input: {
    customerEmail: string;
    orderId: string;
    amount: number;
    transactionId: string;
    method: string;
  }) {
    const token = randomBytes(32).toString('hex');
    const testAccount = `demo-${randomBytes(4).toString('hex')}@brewlite.test`;
    const testCredential = randomBytes(9).toString('base64url');
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const frontendUrl =
      process.env.FRONTEND_URL?.replace(/\/+$/, '') ?? 'http://localhost:3000';
    const confirmationUrl = new URL('/mock-gateway', frontendUrl);
    confirmationUrl.searchParams.set('token', token);
    confirmationUrl.searchParams.set('orderId', input.orderId);
    confirmationUrl.searchParams.set('amount', String(input.amount));
    confirmationUrl.searchParams.set('transactionId', input.transactionId);
    confirmationUrl.searchParams.set('method', input.method);

    return {
      tokenHash: this.hashConfirmationToken(token),
      expiresAt,
      testAccount,
      testCredentialHash: createHash('sha256')
        .update(testCredential)
        .digest('hex'),
      email: {
        to: input.customerEmail,
        from: 'BrewLite Mock Payment Gateway <no-reply@brewlite.test>',
        subject: `Xác nhận thanh toán đơn hàng ${input.orderId}`,
        orderId: input.orderId,
        transactionId: input.transactionId,
        amount: input.amount,
        method: input.method,
        testAccount,
        testCredential,
        confirmationUrl: confirmationUrl.toString(),
        expiresAt: expiresAt.toISOString(),
      },
    };
  }
}
