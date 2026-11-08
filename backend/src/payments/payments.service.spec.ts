import { Test, TestingModule } from '@nestjs/testing';
import {
  LoyaltyTransactionStatus,
  LoyaltyTransactionType,
  PaymentStatus,
} from '@prisma/client';
import { InventoryService } from '../inventory/inventory.service';
import { PrismaService } from '../prisma.service';
import { OrderStatus } from '../orders/order-status.enum';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { MockPaymentGatewayService } from './mock-payment-gateway.service';
import { PaymentsService } from './payments.service';
import { VnpayService } from './vnpay.service';

describe('PaymentsService', () => {
  let paymentsService: PaymentsService;
  const originalFrontendUrl = process.env.FRONTEND_URL;

  const transaction = {
    $queryRaw: jest.fn(),
    payment: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
    order: {
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
    user: {
      updateMany: jest.fn(),
    },
    loyaltyTransaction: {
      create: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const prisma = {
    $transaction: jest.fn(),
    payment: {
      findUnique: jest.fn(),
      update: jest.fn(),
      findFirst: jest.fn(),
    },
    order: {
      findFirst: jest.fn(),
    },
  };
  const gateway = {
    initializePayment: jest.fn(),
    createQrCode: jest.fn(),
    hashConfirmationToken: jest.fn(),
    sendPaymentWebhook: jest.fn(),
    verifyWebhookSignature: jest.fn(),
  };
  const inventory = {
    reserveStockInTransaction: jest.fn(),
    deductForOrderInTransaction: jest.fn(),
  };
  const vnpay = {
    createPaymentUrl: jest.fn(),
    verifyReturn: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PaymentsService,
        { provide: PrismaService, useValue: prisma },
        { provide: MockPaymentGatewayService, useValue: gateway },
        { provide: InventoryService, useValue: inventory },
        { provide: VnpayService, useValue: vnpay },
      ],
    }).compile();

    paymentsService = module.get<PaymentsService>(PaymentsService);
    jest.clearAllMocks();
    process.env.PAYMENT_PROVIDER = 'mock';
    transaction.$queryRaw.mockResolvedValue([{ id: 'order-1' }]);
    prisma.$transaction.mockImplementation(
      (callback: (tx: typeof transaction) => Promise<unknown>) =>
        callback(transaction),
    );
    transaction.user.updateMany.mockResolvedValue({ count: 1 });
    transaction.loyaltyTransaction.updateMany.mockResolvedValue({ count: 1 });
  });

  afterAll(() => {
    if (originalFrontendUrl === undefined) {
      delete process.env.FRONTEND_URL;
    } else {
      process.env.FRONTEND_URL = originalFrontendUrl;
    }
  });

  it('creates a pending payment request through the gateway', async () => {
    const order = {
      id: 'order-1',
      status: OrderStatus.PENDING,
      total: 12500,
      pointsRedeemed: 0,
    };
    const payment = { id: 'payment-1' };
    const gatewaySession = {
      transactionId: 'gateway-tx-1',
      paymentUrl:
        'http://localhost:3000/mock-gateway?token=raw-token&transactionId=gateway-tx-1',
      qrCodeDataUrl: 'data:image/png;base64,qr',
      confirmationTokenHash: 'hashed-token',
      expiresAt: new Date(Date.now() + 60000),
    };
    const dto: CreatePaymentDto = {
      orderId: order.id,
      method: 'CARD',
    };
    transaction.payment.findUnique.mockResolvedValue(null);
    transaction.order.findFirst.mockResolvedValue(order);
    transaction.payment.create.mockResolvedValue(payment);
    gateway.initializePayment.mockResolvedValue(gatewaySession);

    await expect(
      paymentsService.processPayment('user-1', dto, 'key-1'),
    ).resolves.toMatchObject({
      success: true,
      status: PaymentStatus.PENDING,
      amount: 12500,
      orderId: order.id,
      paymentId: payment.id,
      gateway: {
        transactionId: gatewaySession.transactionId,
        paymentUrl: gatewaySession.paymentUrl,
        qrCodeDataUrl: gatewaySession.qrCodeDataUrl,
      },
    });

    expect(gateway.initializePayment).toHaveBeenCalledWith({
      orderId: order.id,
      amount: order.total,
      method: dto.method,
    });
    expect(transaction.payment.update).toHaveBeenCalledWith({
      where: { id: payment.id },
      data: {
        providerTransactionId: gatewaySession.transactionId,
        gatewayPaymentUrl: gatewaySession.paymentUrl,
        confirmationTokenHash: gatewaySession.confirmationTokenHash,
        expiresAt: gatewaySession.expiresAt,
      },
    });
    const lockQuery = transaction.$queryRaw.mock.calls[0][0] as TemplateStringsArray;
    expect(lockQuery.join('')).toContain('FOR UPDATE');
    expect(transaction.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      transaction.payment.create.mock.invocationCallOrder[0],
    );
  });

  it('creates and stores a VNPAY payment URL when VNPAY is selected', async () => {
    process.env.PAYMENT_PROVIDER = 'vnpay';
    transaction.payment.findUnique.mockResolvedValue(null);
    transaction.order.findFirst.mockResolvedValue({
      id: 'order-1',
      status: OrderStatus.PENDING,
      total: 12500,
      pointsRedeemed: 0,
      user: { email: 'customer@gmail.com' },
    });
    transaction.payment.create.mockResolvedValue({ id: 'payment-1' });
    vnpay.createPaymentUrl.mockReturnValue({
      transactionReference: 'payment-1',
      paymentUrl: 'https://sandbox.vnpayment.vn/payment?signature=test',
    });

    await expect(
      paymentsService.processPayment(
        'user-1',
        { orderId: 'order-1', method: 'CARD' },
        'vnpay-key',
        '203.0.113.10',
      ),
    ).resolves.toMatchObject({
      success: true,
      gateway: {
        name: 'VNPAY',
        transactionId: 'payment-1',
        paymentUrl: 'https://sandbox.vnpayment.vn/payment?signature=test',
        qrCodeDataUrl: null,
      },
    });
    expect(vnpay.createPaymentUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        transactionReference: 'payment-1',
        amountVnd: 12500,
        clientIp: '203.0.113.10',
      }),
    );
    expect(transaction.payment.update).toHaveBeenCalledWith({
      where: { id: 'payment-1' },
      data: {
        providerTransactionId: 'payment-1',
        gatewayPaymentUrl:
          'https://sandbox.vnpayment.vn/payment?signature=test',
      },
    });
    expect(gateway.initializePayment).not.toHaveBeenCalled();
  });

  it('processes a valid successful VNPAY IPN idempotently', async () => {
    vnpay.verifyReturn.mockReturnValue(true);
    prisma.payment.findFirst.mockResolvedValue({
      amount: 12500,
      status: PaymentStatus.PENDING,
    });
    transaction.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      amount: 12500,
      status: PaymentStatus.PENDING,
      order: {
        id: 'order-1',
        userId: 'user-1',
        status: OrderStatus.PENDING,
        pointsRedeemed: 0,
        items: [],
      },
    });
    transaction.payment.updateMany.mockResolvedValue({ count: 1 });
    transaction.order.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      paymentsService.handleVnpayIpn({
        vnp_TmnCode: 'TEST',
        vnp_TxnRef: 'payment-1',
        vnp_Amount: '1250000',
        vnp_ResponseCode: '00',
        vnp_TransactionStatus: '00',
        vnp_SecureHash: 'signed',
      }),
    ).resolves.toEqual({ RspCode: '00', Message: 'Confirm Success' });
    expect(vnpay.verifyReturn).toHaveBeenCalled();
    expect(transaction.payment.updateMany).toHaveBeenCalledWith({
      where: { id: 'payment-1', status: PaymentStatus.PENDING },
      data: { status: PaymentStatus.PAID },
    });
  });

  it('does not update payment status from the browser return callback', async () => {
    vnpay.verifyReturn.mockReturnValue(true);
    prisma.payment.findFirst.mockResolvedValue({ orderId: 'order-1' });
    process.env.FRONTEND_URL = 'http://localhost:3000';
    await expect(
      paymentsService.handleVnpayReturn({
        vnp_TxnRef: 'payment-1',
        vnp_ResponseCode: '00',
        vnp_TransactionStatus: '00',
        vnp_SecureHash: 'signed',
      }),
    ).resolves.toBe(
      'http://localhost:3000/?vnpayReturn=pending&orderId=order-1',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.payment.findFirst).toHaveBeenCalledWith({
      where: { providerTransactionId: 'payment-1' },
      select: { orderId: true },
    });
  });

  it('redirects invalid VNPAY returns without exposing payment details', async () => {
    vnpay.verifyReturn.mockReturnValue(false);

    await expect(
      paymentsService.handleVnpayReturn({
        vnp_TxnRef: 'payment-1',
        vnp_SecureHash: 'invalid',
      }),
    ).resolves.toBe('http://localhost:3000/?vnpayReturn=invalid');
    expect(prisma.payment.findFirst).not.toHaveBeenCalled();
  });

  it('marks a valid failed VNPAY transaction as payment failed', async () => {
    vnpay.verifyReturn.mockReturnValue(true);
    prisma.payment.findFirst.mockResolvedValue({
      amount: 12500,
      status: PaymentStatus.PENDING,
    });
    transaction.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      amount: 12500,
      status: PaymentStatus.PENDING,
      order: {
        id: 'order-1',
        userId: 'user-1',
        status: OrderStatus.PENDING,
        pointsRedeemed: 0,
        items: [],
      },
    });
    transaction.payment.updateMany.mockResolvedValue({ count: 1 });
    transaction.order.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      paymentsService.handleVnpayIpn({
        vnp_TxnRef: 'payment-1',
        vnp_Amount: '1250000',
        vnp_CurrCode: 'VND',
        vnp_ResponseCode: '24',
        vnp_TransactionStatus: '02',
        vnp_SecureHash: 'signed',
      }),
    ).resolves.toEqual({ RspCode: '00', Message: 'Confirm Success' });
    expect(transaction.payment.updateMany).toHaveBeenCalledWith({
      where: { id: 'payment-1', status: PaymentStatus.PENDING },
      data: { status: PaymentStatus.PAYMENT_FAILED },
    });
    expect(transaction.order.updateMany).toHaveBeenCalledWith({
      where: { id: 'order-1', status: OrderStatus.PENDING },
      data: { status: OrderStatus.PAYMENT_FAILED },
    });
  });

  it('rejects unknown VNPAY transactions and mismatched amounts', async () => {
    vnpay.verifyReturn.mockReturnValue(true);
    const query = {
      vnp_TxnRef: 'unknown-payment',
      vnp_Amount: '1250000',
      vnp_CurrCode: 'VND',
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
      vnp_SecureHash: 'signed',
    };

    prisma.payment.findFirst.mockResolvedValue(null);
    await expect(paymentsService.handleVnpayIpn(query)).resolves.toEqual({
      RspCode: '01',
      Message: 'Order not found',
    });

    prisma.payment.findFirst.mockResolvedValue({
      amount: 15000,
      status: PaymentStatus.PENDING,
    });
    await expect(paymentsService.handleVnpayIpn(query)).resolves.toEqual({
      RspCode: '04',
      Message: 'Invalid amount',
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects VNPAY IPNs with invalid signatures or currencies', async () => {
    vnpay.verifyReturn.mockReturnValue(false);
    await expect(
      paymentsService.handleVnpayIpn({
        vnp_TxnRef: 'payment-1',
        vnp_Amount: '1250000',
        vnp_CurrCode: 'VND',
      }),
    ).resolves.toEqual({ RspCode: '97', Message: 'Invalid signature' });
    expect(prisma.payment.findFirst).not.toHaveBeenCalled();

    vnpay.verifyReturn.mockReturnValue(true);
    await expect(
      paymentsService.handleVnpayIpn({
        vnp_TxnRef: 'payment-1',
        vnp_Amount: '1250000',
        vnp_CurrCode: 'USD',
      }),
    ).resolves.toEqual({
      RspCode: '04',
      Message: 'Invalid amount or transaction',
    });
    expect(prisma.payment.findFirst).not.toHaveBeenCalled();
  });

  it('does not create a payment when redeemed points are not reserved', async () => {
    transaction.payment.findUnique.mockResolvedValue(null);
    transaction.order.findFirst.mockResolvedValue({
      id: 'order-1',
      status: OrderStatus.PENDING,
      total: 80000,
      pointsRedeemed: 20,
      user: { email: 'customer@gmail.com' },
    });
    transaction.loyaltyTransaction.findFirst.mockResolvedValue(null);

    await expect(
      paymentsService.processPayment(
        'user-1',
        { orderId: 'order-1', method: 'CARD' },
        'payment-key',
      ),
    ).rejects.toThrow('Điểm đổi chưa được giữ lại');
    expect(transaction.payment.create).not.toHaveBeenCalled();
    expect(gateway.initializePayment).not.toHaveBeenCalled();
  });

  it('reuses the existing gateway session for an idempotent retry', async () => {
    const payment = {
      id: 'payment-1',
      orderId: 'order-1',
      method: 'CARD',
      status: PaymentStatus.PENDING,
      amount: 12500,
      providerTransactionId: 'gateway-tx-1',
      gatewayPaymentUrl:
        'http://localhost:3000/mock-gateway?token=stored-token&transactionId=gateway-tx-1',
      order: {
        id: 'order-1',
        userId: 'user-1',
      },
    };
    const dto: CreatePaymentDto = { orderId: 'order-1', method: 'CARD' };
    transaction.order.findFirst.mockResolvedValue({
      id: 'order-1',
      status: OrderStatus.PENDING,
      total: 12500,
      pointsRedeemed: 0,
    });
    transaction.payment.findUnique.mockResolvedValue(payment);
    gateway.createQrCode.mockResolvedValue('data:image/png;base64,qr');

    await expect(
      paymentsService.processPayment('user-1', dto, 'key-1'),
    ).resolves.toMatchObject({
      paymentId: payment.id,
      gateway: {
        transactionId: payment.providerTransactionId,
        paymentUrl: payment.gatewayPaymentUrl,
        qrCodeDataUrl: 'data:image/png;base64,qr',
      },
    });
    expect(gateway.initializePayment).not.toHaveBeenCalled();
  });

  it('does not create a payment for a cancelled order', async () => {
    transaction.order.findFirst.mockResolvedValue({
      id: 'order-1',
      status: OrderStatus.CANCELLED,
      total: 80000,
      pointsRedeemed: 0,
      user: { email: 'customer@gmail.com' },
    });
    transaction.payment.findUnique.mockResolvedValue(null);

    await expect(
      paymentsService.processPayment(
        'user-1',
        { orderId: 'order-1', method: 'CARD' },
        'payment-key',
      ),
    ).rejects.toThrow('đơn hàng đã hủy');
    expect(transaction.payment.create).not.toHaveBeenCalled();
    expect(gateway.initializePayment).not.toHaveBeenCalled();
  });

  it('resumes a pending order with a fresh gateway session', async () => {
    const gatewaySession = {
      transactionId: 'gateway-tx-resume',
      paymentUrl:
        'http://localhost:3000/mock-gateway?token=raw-token&transactionId=gateway-tx-resume',
      qrCodeDataUrl: 'data:image/png;base64,qr',
      confirmationTokenHash: 'hashed-token',
      expiresAt: new Date(Date.now() + 60000),
    };
    prisma.order.findFirst.mockResolvedValue({
      id: 'order-1',
      status: OrderStatus.PENDING,
      paymentDeadlineAt: new Date(Date.now() + 10 * 60 * 1000),
    });
    transaction.order.findFirst.mockResolvedValue({
      id: 'order-1',
      status: OrderStatus.PENDING,
      total: 12500,
      pointsRedeemed: 0,
    });
    transaction.payment.findUnique.mockResolvedValue(null);
    transaction.payment.create.mockResolvedValue({ id: 'payment-2' });
    gateway.initializePayment.mockResolvedValue(gatewaySession);

    await expect(
      paymentsService.resumeOrderPayment('user-1', 'order-1', '10.0.0.1'),
    ).resolves.toMatchObject({
      success: true,
      status: PaymentStatus.PENDING,
      gateway: { transactionId: gatewaySession.transactionId },
    });

    // Mỗi lần tiếp tục thanh toán phải sinh idempotency key mới cho Payment mới.
    expect(transaction.payment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          orderId: 'order-1',
          idempotencyKey: expect.stringMatching(/^resume-order-1-\d+$/),
        }),
      }),
    );
    // Payment treo của liên kết cũ phải bị đóng, nếu không nhân viên sẽ bị chặn
    // hủy đơn vì tưởng còn giao dịch đang chờ xác nhận.
    expect(transaction.payment.updateMany).toHaveBeenCalledWith({
      where: { orderId: 'order-1', status: PaymentStatus.PENDING },
      data: { status: PaymentStatus.PAYMENT_FAILED },
    });
    expect(gateway.initializePayment).toHaveBeenCalledWith({
      orderId: 'order-1',
      amount: 12500,
      method: 'CARD',
    });
  });

  it('refuses to resume an order that is no longer pending', async () => {
    prisma.order.findFirst.mockResolvedValue({
      id: 'order-1',
      status: OrderStatus.PAID,
    });

    await expect(
      paymentsService.resumeOrderPayment('user-1', 'order-1'),
    ).rejects.toThrow('Chỉ đơn đang chờ thanh toán');
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(gateway.initializePayment).not.toHaveBeenCalled();
  });

  it('refuses to resume an order owned by another user', async () => {
    prisma.order.findFirst.mockResolvedValue(null);

    await expect(
      paymentsService.resumeOrderPayment('user-1', 'order-1'),
    ).rejects.toThrow('Không tìm thấy đơn hàng cần thanh toán');
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(transaction.payment.create).not.toHaveBeenCalled();
  });

  it('refuses to resume once the payment deadline has passed', async () => {
    // Đơn còn PENDING trong 1 phút ân hạn nhưng đã quá 15 phút thanh toán.
    prisma.order.findFirst.mockResolvedValue({
      id: 'order-1',
      status: OrderStatus.PENDING,
      paymentDeadlineAt: new Date(Date.now() - 30 * 1000),
    });

    await expect(
      paymentsService.resumeOrderPayment('user-1', 'order-1'),
    ).rejects.toThrow('Đơn đã quá hạn thanh toán');
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(transaction.payment.create).not.toHaveBeenCalled();
  });

  it('asks the mock gateway to send a signed payment webhook after confirmation', async () => {
    gateway.hashConfirmationToken.mockReturnValue('hashed-token');
    prisma.payment.findFirst.mockResolvedValue({
      status: PaymentStatus.PENDING,
      amount: 12500,
      providerTransactionId: 'gateway-tx-1',
      expiresAt: new Date(Date.now() + 60000),
    });
    gateway.sendPaymentWebhook.mockResolvedValue({
      success: true,
      status: PaymentStatus.PAID,
      orderId: 'order-1',
    });

    await expect(
      paymentsService.requestGatewayConfirmation('raw-token'),
    ).resolves.toMatchObject({
      success: true,
      status: PaymentStatus.PAID,
      orderId: 'order-1',
    });
    expect(gateway.sendPaymentWebhook).toHaveBeenCalledWith(
      expect.objectContaining({
        transactionId: 'gateway-tx-1',
        amount: 12500,
        status: PaymentStatus.PAID,
      }),
    );
    expect(transaction.payment.updateMany).not.toHaveBeenCalled();
  });

  it('asks the mock gateway to report a failed payment when declined', async () => {
    gateway.hashConfirmationToken.mockReturnValue('hashed-token');
    prisma.payment.findFirst.mockResolvedValue({
      status: PaymentStatus.PENDING,
      amount: 12500,
      providerTransactionId: 'gateway-tx-1',
      expiresAt: new Date(Date.now() + 60000),
      order: { id: 'order-1' },
    });
    gateway.sendPaymentWebhook.mockResolvedValue({
      success: true,
      status: PaymentStatus.PAYMENT_FAILED,
      orderId: 'order-1',
    });

    await expect(
      paymentsService.requestGatewayConfirmation(
        'raw-token',
        PaymentStatus.PAYMENT_FAILED,
      ),
    ).resolves.toMatchObject({
      success: true,
      status: PaymentStatus.PAYMENT_FAILED,
      orderId: 'order-1',
    });
    expect(gateway.sendPaymentWebhook).toHaveBeenCalledWith(
      expect.objectContaining({
        transactionId: 'gateway-tx-1',
        amount: 12500,
        status: PaymentStatus.PAYMENT_FAILED,
      }),
    );
  });

  it('returns the latest payment status only for the owning user', async () => {
    prisma.order.findFirst.mockResolvedValue({
      id: 'order-1',
      status: OrderStatus.PENDING,
      payments: [{ status: PaymentStatus.PAID }],
    });

    await expect(
      paymentsService.getOrderPaymentStatus('user-1', 'order-1'),
    ).resolves.toEqual({
      orderId: 'order-1',
      orderStatus: OrderStatus.PENDING,
      paymentStatus: PaymentStatus.PAID,
    });
    expect(prisma.order.findFirst).toHaveBeenCalledWith({
      where: { id: 'order-1', userId: 'user-1' },
      select: {
        id: true,
        status: true,
        payments: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { status: true },
        },
      },
    });
  });

  it('does not expose payment status for an order owned by another user', async () => {
    prisma.order.findFirst.mockResolvedValue(null);

    await expect(
      paymentsService.getOrderPaymentStatus('user-2', 'order-1'),
    ).rejects.toThrow('Không tìm thấy đơn hàng');
  });

  it('updates payment and order only after a valid signed webhook', async () => {
    const webhook = {
      eventId: '8d44c7ee-2562-4c31-915d-2b87c34f3916',
      transactionId: 'gateway-tx-1',
      amount: 12500,
      status: 'PAID' as const,
      occurredAt: new Date().toISOString(),
    };
    gateway.verifyWebhookSignature.mockReturnValue(true);
    transaction.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      amount: 12500,
      status: PaymentStatus.PENDING,
      order: {
        id: 'order-1',
        userId: 'user-1',
        status: OrderStatus.PENDING,
        items: [{ productId: 'product-1', qty: 2 }],
      },
    });
    transaction.payment.updateMany.mockResolvedValue({ count: 1 });
    transaction.order.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      paymentsService.handleGatewayWebhook(webhook, 'valid-signature'),
    ).resolves.toMatchObject({
      success: true,
      status: PaymentStatus.PAID,
      orderId: 'order-1',
    });
    expect(inventory.deductForOrderInTransaction).toHaveBeenCalledWith(
      transaction,
      'order-1',
      [{ productId: 'product-1', qty: 2 }],
    );
    expect(transaction.payment.updateMany).toHaveBeenCalledWith({
      where: { id: 'payment-1', status: PaymentStatus.PENDING },
      data: { status: PaymentStatus.PAID },
    });
    expect(transaction.order.updateMany).toHaveBeenCalledWith({
      where: { id: 'order-1', status: OrderStatus.PENDING },
      data: { status: OrderStatus.PAID },
    });
    expect(transaction.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { loyaltyPoints: { increment: 1 } },
    });
    expect(transaction.loyaltyTransaction.create).toHaveBeenCalledWith({
      data: {
        userId: 'user-1',
        orderId: 'order-1',
        paymentId: 'payment-1',
        type: LoyaltyTransactionType.EARN,
        status: LoyaltyTransactionStatus.POSTED,
        pointsDelta: 1,
        idempotencyKey: 'loyalty-earn:order-1',
        earnedForOrderId: 'order-1',
      },
    });
  });

  it('does not award points for a duplicate successful webhook', async () => {
    const webhook = {
      eventId: 'duplicate-event',
      transactionId: 'gateway-tx-1',
      amount: 12500,
      status: 'PAID' as const,
      occurredAt: new Date().toISOString(),
    };
    gateway.verifyWebhookSignature.mockReturnValue(true);
    transaction.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      amount: 12500,
      status: PaymentStatus.PAID,
      order: {
        id: 'order-1',
        userId: 'user-1',
        status: OrderStatus.PAID,
        items: [],
      },
    });

    await expect(
      paymentsService.handleGatewayWebhook(webhook, 'valid-signature'),
    ).resolves.toMatchObject({ success: true, duplicate: true });
    expect(transaction.user.updateMany).not.toHaveBeenCalled();
    expect(transaction.loyaltyTransaction.create).not.toHaveBeenCalled();
  });

  it('does not award points for a failed payment webhook', async () => {
    const webhook = {
      eventId: 'failed-event',
      transactionId: 'gateway-tx-1',
      amount: 12500,
      status: 'PAYMENT_FAILED' as const,
      occurredAt: new Date().toISOString(),
    };
    gateway.verifyWebhookSignature.mockReturnValue(true);
    transaction.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      amount: 12500,
      status: PaymentStatus.PENDING,
      order: {
        id: 'order-1',
        userId: 'user-1',
        status: OrderStatus.PENDING,
        items: [],
      },
    });
    transaction.payment.updateMany.mockResolvedValue({ count: 1 });
    transaction.order.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      paymentsService.handleGatewayWebhook(webhook, 'valid-signature'),
    ).resolves.toMatchObject({
      success: true,
      status: PaymentStatus.PAYMENT_FAILED,
    });
    expect(transaction.user.updateMany).not.toHaveBeenCalled();
    expect(transaction.loyaltyTransaction.create).not.toHaveBeenCalled();
  });

  it('rejects a late successful webhook after cancellation invalidated the pending payment', async () => {
    const webhook = {
      eventId: 'late-paid-event',
      transactionId: 'gateway-tx-1',
      amount: 12500,
      status: 'PAID' as const,
      occurredAt: new Date().toISOString(),
    };
    gateway.verifyWebhookSignature.mockReturnValue(true);
    transaction.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      amount: 12500,
      status: PaymentStatus.PAYMENT_FAILED,
      order: {
        id: 'order-1',
        userId: 'user-1',
        status: OrderStatus.CANCELLED,
        pointsRedeemed: 20,
        items: [],
      },
    });

    await expect(
      paymentsService.handleGatewayWebhook(webhook, 'valid-signature'),
    ).rejects.toThrow('Giao dịch đã được xử lý với trạng thái khác');
    expect(transaction.$queryRaw).toHaveBeenCalledTimes(1);
    expect(transaction.loyaltyTransaction.findFirst).not.toHaveBeenCalled();
    expect(transaction.user.updateMany).not.toHaveBeenCalled();
    expect(transaction.loyaltyTransaction.create).not.toHaveBeenCalled();
  });

  it('releases and refunds reserved points when payment fails', async () => {
    const webhook = {
      eventId: 'failed-redeem-event',
      transactionId: 'gateway-tx-1',
      amount: 80000,
      status: 'PAYMENT_FAILED' as const,
      occurredAt: new Date().toISOString(),
    };
    const reservation = {
      id: 'redeem-1',
      userId: 'user-1',
      pointsDelta: -20,
    };
    gateway.verifyWebhookSignature.mockReturnValue(true);
    transaction.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      amount: 80000,
      status: PaymentStatus.PENDING,
      order: {
        id: 'order-1',
        userId: 'user-1',
        status: OrderStatus.PENDING,
        pointsRedeemed: 20,
        items: [],
      },
    });
    transaction.payment.updateMany.mockResolvedValue({ count: 1 });
    transaction.order.updateMany.mockResolvedValue({ count: 1 });
    transaction.loyaltyTransaction.findFirst.mockResolvedValue(reservation);

    await expect(
      paymentsService.handleGatewayWebhook(webhook, 'valid-signature'),
    ).resolves.toMatchObject({
      success: true,
      status: PaymentStatus.PAYMENT_FAILED,
    });
    expect(transaction.$queryRaw).toHaveBeenCalledTimes(1);
    expect(
      transaction.$queryRaw.mock.invocationCallOrder[0],
    ).toBeLessThan(transaction.payment.findFirst.mock.invocationCallOrder[1]);
    expect(transaction.loyaltyTransaction.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'redeem-1',
        status: LoyaltyTransactionStatus.RESERVED,
      },
      data: { status: LoyaltyTransactionStatus.RELEASED },
    });
    expect(transaction.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { loyaltyPoints: { increment: 20 } },
    });
    expect(transaction.loyaltyTransaction.create).toHaveBeenCalledWith({
      data: {
        userId: 'user-1',
        orderId: 'order-1',
        paymentId: 'payment-1',
        type: LoyaltyTransactionType.REDEEM_REFUND,
        status: LoyaltyTransactionStatus.POSTED,
        pointsDelta: 20,
        idempotencyKey: 'loyalty-refund:redeem-1',
        reversesTransactionId: 'redeem-1',
      },
    });
  });

  it('confirms a redemption reservation when payment succeeds', async () => {
    const webhook = {
      eventId: 'paid-redeem-event',
      transactionId: 'gateway-tx-1',
      amount: 80000,
      status: 'PAID' as const,
      occurredAt: new Date().toISOString(),
    };
    gateway.verifyWebhookSignature.mockReturnValue(true);
    transaction.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      amount: 80000,
      status: PaymentStatus.PENDING,
      order: {
        id: 'order-1',
        userId: 'user-1',
        status: OrderStatus.PENDING,
        pointsRedeemed: 20,
        items: [],
      },
    });
    transaction.payment.updateMany.mockResolvedValue({ count: 1 });
    transaction.order.updateMany.mockResolvedValue({ count: 1 });
    transaction.loyaltyTransaction.findFirst.mockResolvedValue({
      id: 'redeem-1',
      userId: 'user-1',
      pointsDelta: -20,
    });

    await expect(
      paymentsService.handleGatewayWebhook(webhook, 'valid-signature'),
    ).resolves.toMatchObject({ success: true, status: PaymentStatus.PAID });
    expect(transaction.loyaltyTransaction.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'redeem-1',
        status: LoyaltyTransactionStatus.RESERVED,
      },
      data: { status: LoyaltyTransactionStatus.POSTED },
    });
    expect(transaction.loyaltyTransaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: LoyaltyTransactionType.EARN,
        }),
      }),
    );
  });

  it('does not refund points again for a duplicate failed webhook', async () => {
    const webhook = {
      eventId: 'duplicate-failed-event',
      transactionId: 'gateway-tx-1',
      amount: 80000,
      status: 'PAYMENT_FAILED' as const,
      occurredAt: new Date().toISOString(),
    };
    gateway.verifyWebhookSignature.mockReturnValue(true);
    transaction.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      amount: 80000,
      status: PaymentStatus.PAYMENT_FAILED,
      order: {
        id: 'order-1',
        userId: 'user-1',
        status: OrderStatus.PAYMENT_FAILED,
        pointsRedeemed: 20,
        items: [],
      },
    });

    await expect(
      paymentsService.handleGatewayWebhook(webhook, 'valid-signature'),
    ).resolves.toMatchObject({ success: true, duplicate: true });
    expect(transaction.loyaltyTransaction.findFirst).not.toHaveBeenCalled();
    expect(transaction.user.updateMany).not.toHaveBeenCalled();
    expect(transaction.loyaltyTransaction.create).not.toHaveBeenCalled();
  });

  it('rolls back payment failure when refund ledger creation fails', async () => {
    const webhook = {
      eventId: 'refund-error-event',
      transactionId: 'gateway-tx-1',
      amount: 80000,
      status: 'PAYMENT_FAILED' as const,
      occurredAt: new Date().toISOString(),
    };
    gateway.verifyWebhookSignature.mockReturnValue(true);
    transaction.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      amount: 80000,
      status: PaymentStatus.PENDING,
      order: {
        id: 'order-1',
        userId: 'user-1',
        status: OrderStatus.PENDING,
        pointsRedeemed: 20,
        items: [],
      },
    });
    transaction.payment.updateMany.mockResolvedValue({ count: 1 });
    transaction.order.updateMany.mockResolvedValue({ count: 1 });
    transaction.loyaltyTransaction.findFirst.mockResolvedValue({
      id: 'redeem-1',
      userId: 'user-1',
      pointsDelta: -20,
    });
    transaction.loyaltyTransaction.create.mockRejectedValue(
      new Error('Refund ledger unavailable'),
    );

    await expect(
      paymentsService.handleGatewayWebhook(webhook, 'valid-signature'),
    ).rejects.toThrow('Refund ledger unavailable');
    expect(transaction.loyaltyTransaction.updateMany).toHaveBeenCalled();
    expect(transaction.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { loyaltyPoints: { increment: 20 } },
    });
  });

  it('rolls back payment confirmation when loyalty recording fails', async () => {
    const webhook = {
      eventId: 'loyalty-error-event',
      transactionId: 'gateway-tx-1',
      amount: 25000,
      status: 'PAID' as const,
      occurredAt: new Date().toISOString(),
    };
    gateway.verifyWebhookSignature.mockReturnValue(true);
    transaction.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      amount: 25000,
      status: PaymentStatus.PENDING,
      order: {
        id: 'order-1',
        userId: 'user-1',
        status: OrderStatus.PENDING,
        items: [],
      },
    });
    transaction.payment.updateMany.mockResolvedValue({ count: 1 });
    transaction.order.updateMany.mockResolvedValue({ count: 1 });
    transaction.loyaltyTransaction.create.mockRejectedValue(
      new Error('Loyalty ledger unavailable'),
    );

    await expect(
      paymentsService.handleGatewayWebhook(webhook, 'valid-signature'),
    ).rejects.toThrow('Loyalty ledger unavailable');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(transaction.payment.updateMany).toHaveBeenCalled();
    expect(transaction.order.updateMany).toHaveBeenCalled();
    expect(transaction.user.updateMany).toHaveBeenCalled();
  });

  it('does not award points when the order has no valid user', async () => {
    const webhook = {
      eventId: 'anonymous-order-event',
      transactionId: 'gateway-tx-1',
      amount: 12500,
      status: 'PAID' as const,
      occurredAt: new Date().toISOString(),
    };
    gateway.verifyWebhookSignature.mockReturnValue(true);
    transaction.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      amount: 12500,
      status: PaymentStatus.PENDING,
      order: {
        id: 'order-1',
        userId: null,
        status: OrderStatus.PENDING,
        items: [],
      },
    });
    transaction.payment.updateMany.mockResolvedValue({ count: 1 });
    transaction.order.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      paymentsService.handleGatewayWebhook(webhook, 'valid-signature'),
    ).resolves.toMatchObject({ success: true, status: PaymentStatus.PAID });
    expect(transaction.user.updateMany).not.toHaveBeenCalled();
    expect(transaction.loyaltyTransaction.create).not.toHaveBeenCalled();
  });

  it('rejects unsigned webhook requests', async () => {
    gateway.verifyWebhookSignature.mockReturnValue(false);
    await expect(
      paymentsService.handleGatewayWebhook(
        {
          eventId: '8d44c7ee-2562-4c31-915d-2b87c34f3916',
          transactionId: 'gateway-tx-1',
          amount: 12500,
          status: 'PAID',
          occurredAt: new Date().toISOString(),
        },
        'invalid-signature',
      ),
    ).rejects.toThrow('Chữ ký webhook không hợp lệ');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
