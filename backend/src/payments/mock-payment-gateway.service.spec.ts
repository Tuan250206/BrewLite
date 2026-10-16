import { MockPaymentGatewayService } from './mock-payment-gateway.service';

describe('MockPaymentGatewayService', () => {
  it('returns a gateway URL and a QR code encoding the order payment details', async () => {
    const gateway = new MockPaymentGatewayService();
    const session = await gateway.initializePayment({
      orderId: 'order-1',
      amount: 12500,
      method: 'WALLET',
    });
    const paymentUrl = new URL(session.paymentUrl);

    expect(paymentUrl.pathname).toBe('/mock-gateway');
    expect(paymentUrl.searchParams.get('transactionId')).toBe(
      session.transactionId,
    );
    expect(paymentUrl.searchParams.get('orderId')).toBe('order-1');
    expect(paymentUrl.searchParams.get('amount')).toBe('12500');
    expect(paymentUrl.searchParams.get('method')).toBe('WALLET');
    expect(session.qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);
  });

  it('creates a mock email with an expiring confirmation link and virtual test account', () => {
    const gateway = new MockPaymentGatewayService();
    const email = gateway.createConfirmationEmail({
      customerEmail: 'customer@gmail.com',
      orderId: 'order-1',
      amount: 12500,
      transactionId: 'gateway-tx-1',
      method: 'WALLET',
    });
    const confirmationUrl = new URL(email.email.confirmationUrl);
    const token = confirmationUrl.searchParams.get('token');
    if (!token) {
      throw new Error('Mock confirmation link must contain a token');
    }

    expect(email.email.to).toBe('customer@gmail.com');
    expect(email.email.testAccount).toMatch(/@brewlite\.test$/);
    expect(email.email.testCredential).toBeTruthy();
    expect(confirmationUrl.pathname).toBe('/mock-gateway');
    expect(confirmationUrl.searchParams.get('orderId')).toBe('order-1');
    expect(confirmationUrl.searchParams.get('amount')).toBe('12500');
    expect(confirmationUrl.searchParams.get('transactionId')).toBe(
      'gateway-tx-1',
    );
    expect(confirmationUrl.searchParams.get('method')).toBe('WALLET');
    expect(confirmationUrl.searchParams.has('simulateFail')).toBe(false);
    expect(token).toBeTruthy();
    expect(email.tokenHash).toBe(gateway.hashConfirmationToken(token));
    expect(email.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(email.email.amount).toBe(12500);
    expect(email.email.method).toBe('WALLET');
  });

  it('sends a signed webhook to the payment callback endpoint', async () => {
    const gateway = new MockPaymentGatewayService();
    const payload = {
      eventId: '8d44c7ee-2562-4c31-915d-2b87c34f3916',
      transactionId: 'a2a6b8ed-a6b9-48a1-bbef-0f54c047d15d',
      amount: 12500,
      status: 'PAID' as const,
      occurredAt: new Date().toISOString(),
    };
    const originalFetch = global.fetch;
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, status: 'PAID' }),
    });
    global.fetch = fetchMock;

    try {
      await expect(gateway.sendPaymentWebhook(payload)).resolves.toMatchObject({
        success: true,
        status: 'PAID',
      });
      const [url, request] = fetchMock.mock.calls[0] as [
        string,
        RequestInit,
      ];
      const headers = new Headers(request.headers);

      expect(url).toBe('http://127.0.0.1:3001/payments/webhook');
      expect(request.method).toBe('POST');
      expect(headers.get('x-mock-gateway-signature')).toMatch(/^[a-f0-9]{64}$/);
      expect(
        gateway.verifyWebhookSignature(
          payload,
          headers.get('x-mock-gateway-signature')!,
        ),
      ).toBe(true);
    } finally {
      global.fetch = originalFetch;
    }
  });
});
