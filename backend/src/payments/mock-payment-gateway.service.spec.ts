import { MockPaymentGatewayService } from './mock-payment-gateway.service';

describe('MockPaymentGatewayService', () => {
  // URL cổng giả lập dựng từ FRONTEND_URL; xoá để không dính env của suite chạy trước.
  beforeEach(() => {
    delete process.env.FRONTEND_URL;
  });

  it('returns a gateway URL and a QR code encoding the order payment details', async () => {
    const gateway = new MockPaymentGatewayService();
    const session = await gateway.initializePayment({
      orderId: 'order-1',
      amount: 12500,
      method: 'CARD',
    });
    const paymentUrl = new URL(session.paymentUrl);

    expect(paymentUrl.pathname).toBe('/mock-gateway');
    expect(paymentUrl.searchParams.get('transactionId')).toBe(
      session.transactionId,
    );
    expect(paymentUrl.searchParams.get('orderId')).toBe('order-1');
    expect(paymentUrl.searchParams.get('amount')).toBe('12500');
    expect(paymentUrl.searchParams.get('method')).toBe('CARD');
    expect(session.qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);
  });

  it('creates a direct expiring confirmation URL without an email flow', async () => {
    const gateway = new MockPaymentGatewayService();
    const session = await gateway.initializePayment({
      orderId: 'order-1',
      amount: 12500,
      method: 'CARD',
    });
    const confirmationUrl = new URL(session.paymentUrl);
    const token = confirmationUrl.searchParams.get('token');
    if (!token) {
      throw new Error('Mock confirmation link must contain a token');
    }

    expect(confirmationUrl.pathname).toBe('/mock-gateway');
    expect(confirmationUrl.searchParams.get('orderId')).toBe('order-1');
    expect(confirmationUrl.searchParams.get('amount')).toBe('12500');
    expect(confirmationUrl.searchParams.get('transactionId')).toBe(
      session.transactionId,
    );
    expect(confirmationUrl.searchParams.get('method')).toBe('CARD');
    expect(confirmationUrl.searchParams.has('simulateFail')).toBe(false);
    expect(token).toBeTruthy();
    expect(session.confirmationTokenHash).toBe(
      gateway.hashConfirmationToken(token),
    );
    expect(session.expiresAt.getTime()).toBeGreaterThan(Date.now());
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
      const [url, request] = fetchMock.mock.calls[0] as [string, RequestInit];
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
