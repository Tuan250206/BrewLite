import { VnpayService, VnpayReturnQuery } from './vnpay.service';

describe('VnpayService', () => {
  const originalEnvironment = {
    VNP_TMN_CODE: process.env.VNP_TMN_CODE,
    VNP_HASH_SECRET: process.env.VNP_HASH_SECRET,
    VNP_PAYMENT_URL: process.env.VNP_PAYMENT_URL,
    VNP_RETURN_URL: process.env.VNP_RETURN_URL,
    VNP_IPN_URL: process.env.VNP_IPN_URL,
  };
  let service: VnpayService;

  beforeEach(() => {
    process.env.VNP_TMN_CODE = 'TESTTMNCODE';
    process.env.VNP_HASH_SECRET = 'test-hash-secret';
    process.env.VNP_PAYMENT_URL =
      'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html';
    process.env.VNP_RETURN_URL =
      'https://brewlite.example/payments/vnpay/return';
    process.env.VNP_IPN_URL =
      'https://brewlite.example/payments/vnpay/ipn';
    service = new VnpayService();
  });

  afterAll(() => {
    for (const [key, value] of Object.entries(originalEnvironment)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it('creates a signed payment URL with VND converted to VNPAY units', () => {
    const result = service.createPaymentUrl({
      transactionReference: 'payment-123',
      amountVnd: 12500,
      orderDescription: 'Thanh toán đơn hàng 123',
      clientIp: '203.0.113.10',
      createdAt: new Date('2026-10-28T17:00:00.000Z'),
    });
    const url = new URL(result.paymentUrl);

    expect(result.transactionReference).toBe('payment-123');
    expect(url.origin + url.pathname).toBe(
      'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
    );
    expect(url.searchParams.get('vnp_Amount')).toBe('1250000');
    expect(url.searchParams.get('vnp_CurrCode')).toBe('VND');
    expect(url.searchParams.get('vnp_TxnRef')).toBe('payment-123');
    expect(url.searchParams.get('vnp_OrderInfo')).toBe(
      'Thanh toán đơn hàng 123',
    );
    expect(url.searchParams.get('vnp_CreateDate')).toBe('20261029000000');
    expect(url.searchParams.get('vnp_IpAddr')).toBe('203.0.113.10');
    expect(url.searchParams.get('vnp_SecureHash')).toMatch(/^[a-f0-9]{128}$/);
    expect(url.search).toContain('Thanh+to%C3%A1n+');

    const returnQuery = Object.fromEntries(
      url.searchParams.entries(),
    ) as VnpayReturnQuery;
    expect(service.verifyReturn(returnQuery)).toBe(true);
  });

  it('rejects a callback if a signed value was changed', () => {
    const result = service.createPaymentUrl({
      transactionReference: 'payment-123',
      amountVnd: 12500,
      orderDescription: 'Order 123',
      clientIp: '203.0.113.10',
    });
    const returnQuery = Object.fromEntries(
      new URL(result.paymentUrl).searchParams.entries(),
    ) as VnpayReturnQuery;
    returnQuery.vnp_Amount = '1';

    expect(service.verifyReturn(returnQuery)).toBe(false);
  });

  it('rejects malformed hashes and callbacks for another merchant', () => {
    expect(
      service.verifyReturn({
        vnp_TmnCode: 'TESTTMNCODE',
        vnp_SecureHash: 'invalid',
      }),
    ).toBe(false);
    expect(
      service.verifyReturn({
        vnp_TmnCode: 'OTHER-MERCHANT',
        vnp_SecureHash: 'a'.repeat(128),
      }),
    ).toBe(false);
  });

  it('rejects invalid payment amounts', () => {
    expect(() =>
      service.createPaymentUrl({
        transactionReference: 'payment-123',
        amountVnd: 1.5,
        orderDescription: 'Order 123',
        clientIp: '203.0.113.10',
      }),
    ).toThrow('Số tiền thanh toán VNPAY phải là số nguyên dương tính bằng VND');
  });

  it('refuses placeholder callback URLs', () => {
    process.env.VNP_RETURN_URL =
      'https://your-public-backend.example/payments/vnpay/return';

    expect(() =>
      service.createPaymentUrl({
        transactionReference: 'payment-123',
        amountVnd: 12500,
        orderDescription: 'Order 123',
        clientIp: '203.0.113.10',
      }),
    ).toThrow('VNP_RETURN_URL phải là URL HTTPS thực tế, không dùng placeholder');
  });
});
