import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  LoyaltyTransactionStatus,
  LoyaltyTransactionType,
  PaymentStatus,
} from '@prisma/client';
import { Test, TestingModule } from '@nestjs/testing';
import { InventoryService } from '../inventory/inventory.service';
import { PrismaService } from '../prisma.service';
import { ProductSize } from './dto/create-order.dto';
import { OrderStatus } from './order-status.enum';
import { OrdersService } from './orders.service';

describe('OrdersService payment failure transitions', () => {
  let ordersService: OrdersService;

  const mockTransaction = {
    order: {
      findFirst: jest.fn(),
      updateMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    user: { updateMany: jest.fn() },
    loyaltyTransaction: {
      findFirst: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
    },
  };
  const mockPrismaService = {
    $transaction: jest.fn(),
  };
  const failedOrder = {
    id: 'order-1',
    userId: 'user-1',
    status: OrderStatus.PAYMENT_FAILED,
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        InventoryService,
        { provide: PrismaService, useValue: mockPrismaService },
      ],
    }).compile();

    ordersService = module.get<OrdersService>(OrdersService);
    jest.clearAllMocks();
    mockPrismaService.$transaction.mockImplementation(
      (callback: (transaction: typeof mockTransaction) => Promise<unknown>) =>
        callback(mockTransaction),
    );
    mockTransaction.order.findFirst.mockResolvedValue(failedOrder);
    mockTransaction.order.updateMany.mockResolvedValue({ count: 1 });
    mockTransaction.user.updateMany.mockResolvedValue({ count: 1 });
    mockTransaction.loyaltyTransaction.count.mockResolvedValue(1);
    mockTransaction.loyaltyTransaction.create.mockResolvedValue({});
    mockTransaction.order.findUniqueOrThrow.mockImplementation(
      ({ where }: { where: { id: string } }) =>
        Promise.resolve({ ...failedOrder, id: where.id }),
    );
  });

  it('moves a failed payment back to PENDING for retry', async () => {
    mockTransaction.order.findUniqueOrThrow.mockResolvedValue({
      ...failedOrder,
      status: OrderStatus.PENDING,
    });

    await expect(
      ordersService.retryPayment('user-1', 'order-1'),
    ).resolves.toMatchObject({ status: OrderStatus.PENDING });
    expect(mockTransaction.order.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'order-1',
        userId: 'user-1',
        status: OrderStatus.PAYMENT_FAILED,
      },
      data: {
        status: OrderStatus.PENDING,
        // Thử lại mở lại cửa sổ thanh toán tính từ bây giờ, không dùng mốc cũ.
        paymentDeadlineAt: expect.any(Date),
      },
    });
    expect(mockTransaction.user.updateMany).not.toHaveBeenCalled();
    expect(mockTransaction.loyaltyTransaction.create).not.toHaveBeenCalled();
  });

  it('re-reserves redeemed points before allowing payment retry', async () => {
    mockTransaction.order.findFirst.mockResolvedValue({
      ...failedOrder,
      pointsRedeemed: 20,
    });
    mockTransaction.loyaltyTransaction.findFirst.mockResolvedValue({
      id: 'redeem-1',
      status: 'RELEASED',
    });
    mockTransaction.order.findUniqueOrThrow.mockResolvedValue({
      ...failedOrder,
      status: OrderStatus.PENDING,
      pointsRedeemed: 20,
    });

    await expect(
      ordersService.retryPayment('user-1', 'order-1'),
    ).resolves.toMatchObject({ status: OrderStatus.PENDING });
    expect(mockTransaction.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'user-1', loyaltyPoints: { gte: 20 } },
      data: { loyaltyPoints: { decrement: 20 } },
    });
    expect(mockTransaction.loyaltyTransaction.create).toHaveBeenCalledWith({
      data: {
        userId: 'user-1',
        orderId: 'order-1',
        type: 'REDEEM',
        status: 'RESERVED',
        pointsDelta: -20,
        idempotencyKey: 'loyalty-redeem:order-1:2',
      },
    });
  });

  it('rejects retry without enough points and rolls back the order transition', async () => {
    mockTransaction.order.findFirst.mockResolvedValue({
      ...failedOrder,
      pointsRedeemed: 20,
    });
    mockTransaction.loyaltyTransaction.findFirst.mockResolvedValue({
      id: 'redeem-1',
      status: 'RELEASED',
    });
    mockTransaction.user.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      ordersService.retryPayment('user-1', 'order-1'),
    ).rejects.toThrow('Số dư điểm thưởng không đủ');
    expect(mockTransaction.order.updateMany).toHaveBeenCalled();
    expect(mockTransaction.loyaltyTransaction.create).not.toHaveBeenCalled();
    expect(mockTransaction.order.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('rejects a concurrent retry before reserving points twice', async () => {
    mockTransaction.order.findFirst.mockResolvedValue({
      ...failedOrder,
      pointsRedeemed: 20,
    });
    mockTransaction.order.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      ordersService.retryPayment('user-1', 'order-1'),
    ).rejects.toThrow(ConflictException);
    expect(mockTransaction.user.updateMany).not.toHaveBeenCalled();
    expect(mockTransaction.loyaltyTransaction.create).not.toHaveBeenCalled();
  });

  it('moves a failed payment to CANCELLED', async () => {
    mockTransaction.order.findUniqueOrThrow.mockResolvedValue({
      ...failedOrder,
      status: OrderStatus.CANCELLED,
    });

    await expect(
      ordersService.cancelFailedPayment('user-1', 'order-1'),
    ).resolves.toMatchObject({ status: OrderStatus.CANCELLED });
    expect(mockTransaction.order.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'order-1',
        userId: 'user-1',
        status: OrderStatus.PAYMENT_FAILED,
      },
      data: { status: OrderStatus.CANCELLED },
    });
  });

  it('does not transition an order that does not belong to the user', async () => {
    mockTransaction.order.findFirst.mockResolvedValue(null);

    await expect(
      ordersService.retryPayment('another-user', 'order-1'),
    ).rejects.toThrow(NotFoundException);
    expect(mockTransaction.order.updateMany).not.toHaveBeenCalled();
  });

  it('only allows actions on PAYMENT_FAILED orders', async () => {
    mockTransaction.order.findFirst.mockResolvedValue({
      ...failedOrder,
      status: OrderStatus.PENDING,
    });

    await expect(
      ordersService.cancelFailedPayment('user-1', 'order-1'),
    ).rejects.toThrow(BadRequestException);
    expect(mockTransaction.order.updateMany).not.toHaveBeenCalled();
  });
});

describe('OrdersService staff status updates', () => {
  let ordersService: OrdersService;
  const transaction = {
    order: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
  };
  const prisma = {
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(
      (callback: (tx: typeof transaction) => Promise<unknown>) =>
        callback(transaction),
    );
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        InventoryService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    ordersService = module.get(OrdersService);
  });

  it.each([
    [OrderStatus.PAID, OrderStatus.PREPARING],
    [OrderStatus.PREPARING, OrderStatus.READY],
    [OrderStatus.READY, OrderStatus.COMPLETED],
  ])(
    'allows the operational transition %s -> %s for a paid customer order',
    async (currentStatus, nextStatus) => {
      const order = {
        id: 'customer-order',
        status: currentStatus,
        payments: [{ id: 'paid-payment' }],
      };
      transaction.order.findUnique.mockResolvedValue(order);
      transaction.order.updateMany.mockResolvedValue({ count: 1 });
      transaction.order.findUniqueOrThrow.mockResolvedValue({
        ...order,
        status: nextStatus,
      });

      await expect(
        ordersService.updateStatus('customer-order', nextStatus),
      ).resolves.toMatchObject({ id: 'customer-order', status: nextStatus });
      expect(transaction.order.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'customer-order' } }),
      );
      expect(transaction.order.updateMany).toHaveBeenCalledWith({
        where: { id: 'customer-order', status: currentStatus },
        data: { status: nextStatus },
      });
    },
  );

  it.each([OrderStatus.PAID, OrderStatus.PAYMENT_FAILED])(
    'rejects staff from manually setting payment status %s',
    async (status) => {
      await expect(
        ordersService.updateStatus('customer-order', status),
      ).rejects.toThrow(BadRequestException);
      expect(transaction.order.findUnique).not.toHaveBeenCalled();
      expect(transaction.order.updateMany).not.toHaveBeenCalled();
    },
  );

  it('does not move an unpaid order to PREPARING', async () => {
    transaction.order.findUnique.mockResolvedValue({
      id: 'customer-order',
      status: OrderStatus.PENDING,
      payments: [],
    });

    await expect(
      ordersService.updateStatus('customer-order', OrderStatus.PREPARING),
    ).rejects.toThrow(BadRequestException);
    expect(transaction.order.updateMany).not.toHaveBeenCalled();
  });

  it('requires a PAID payment even if the order is already marked PAID', async () => {
    transaction.order.findUnique.mockResolvedValue({
      id: 'customer-order',
      status: OrderStatus.PAID,
      payments: [],
    });

    await expect(
      ordersService.updateStatus('customer-order', OrderStatus.PREPARING),
    ).rejects.toThrow('chưa có thanh toán hợp lệ');
    expect(transaction.order.updateMany).not.toHaveBeenCalled();
  });

  it('rejects invalid operational transitions', async () => {
    transaction.order.findUnique.mockResolvedValue({
      id: 'customer-order',
      status: OrderStatus.PREPARING,
      payments: [{ id: 'paid-payment' }],
    });

    await expect(
      ordersService.updateStatus('customer-order', OrderStatus.COMPLETED),
    ).rejects.toThrow(BadRequestException);
    expect(transaction.order.updateMany).not.toHaveBeenCalled();
  });

  it('returns not found for an unknown customer order', async () => {
    transaction.order.findUnique.mockResolvedValue(null);

    await expect(
      ordersService.updateStatus('missing-order', OrderStatus.PREPARING),
    ).rejects.toThrow(NotFoundException);
    expect(transaction.order.updateMany).not.toHaveBeenCalled();
  });

  it('rejects a status update when another request changed the order', async () => {
    transaction.order.findUnique.mockResolvedValue({
      id: 'customer-order',
      status: OrderStatus.PAID,
      payments: [{ id: 'paid-payment' }],
    });
    transaction.order.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      ordersService.updateStatus('customer-order', OrderStatus.PREPARING),
    ).rejects.toThrow(ConflictException);
    expect(transaction.order.findUniqueOrThrow).not.toHaveBeenCalled();
  });
});

describe('OrdersService promotions', () => {
  let ordersService: OrdersService;
  const product = {
    id: 'product-1',
    name: 'Brew Latte',
    price: 59000,
    stock: 10,
  };
  const mockTransaction = {
    product: { findMany: jest.fn() },
    promotion: { findUnique: jest.fn() },
    order: { create: jest.fn() },
    user: { updateMany: jest.fn() },
    loyaltyTransaction: { create: jest.fn() },
  };
  const mockPrismaService = {
    $transaction: jest.fn(),
  };
  const mockInventoryService = {
    assertOrderAvailabilityInTransaction: jest.fn(),
    restoreForOrderInTransaction: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        { provide: InventoryService, useValue: mockInventoryService },
        { provide: PrismaService, useValue: mockPrismaService },
      ],
    }).compile();

    ordersService = module.get<OrdersService>(OrdersService);
    jest.clearAllMocks();
    mockInventoryService.assertOrderAvailabilityInTransaction.mockResolvedValue(
      undefined,
    );
    mockInventoryService.restoreForOrderInTransaction.mockResolvedValue({
      restoredIngredients: 0,
      restoredLegacyProducts: 0,
    });
    mockPrismaService.$transaction.mockImplementation(
      (callback: (transaction: typeof mockTransaction) => Promise<unknown>) =>
        callback(mockTransaction),
    );
    mockTransaction.product.findMany.mockResolvedValue([product]);
    mockTransaction.user.updateMany.mockResolvedValue({ count: 1 });
    mockTransaction.loyaltyTransaction.create.mockResolvedValue({});
    mockTransaction.order.create.mockImplementation(({ data }) =>
      Promise.resolve({ id: 'order-created', ...data }),
    );
  });

  describe('OrdersService cancellation and loyalty refunds', () => {
    let ordersService: OrdersService;
    const transaction = {
      $queryRaw: jest.fn(),
      product: {
        updateMany: jest.fn(),
        findUnique: jest.fn(),
      },
      order: {
        findUnique: jest.fn(),
        updateMany: jest.fn(),
        findUniqueOrThrow: jest.fn(),
      },
      payment: { findFirst: jest.fn(), updateMany: jest.fn() },
      loyaltyTransaction: {
        findFirst: jest.fn(),
        updateMany: jest.fn(),
        create: jest.fn(),
      },
      user: { updateMany: jest.fn() },
    };
    const prisma = { $transaction: jest.fn() };
    const inventory = {
      assertOrderAvailabilityInTransaction: jest.fn(),
      restoreForOrderInTransaction: jest.fn(),
    };
    const order = {
      id: 'order-cancel',
      userId: 'user-1',
      status: OrderStatus.PENDING,
      pointsRedeemed: 20,
      items: [{ productId: 'product-1', qty: 2 }],
      // Đơn vừa tạo: còn trong cửa sổ 15 phút nên staff hủy được.
      createdAt: new Date(),
      paymentDeadlineAt: new Date(Date.now() + 10 * 60 * 1000),
    };
    const reservation = {
      id: 'redeem-reservation-1',
      userId: 'user-1',
      pointsDelta: -20,
      type: LoyaltyTransactionType.REDEEM,
      status: LoyaltyTransactionStatus.RESERVED,
      reversedBy: null,
    };

    beforeEach(async () => {
      jest.resetAllMocks();
      inventory.assertOrderAvailabilityInTransaction.mockResolvedValue(
        undefined,
      );
      inventory.restoreForOrderInTransaction.mockResolvedValue({
        restoredIngredients: 0,
        restoredLegacyProducts: 0,
      });
      prisma.$transaction.mockImplementation(
        (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      );
      transaction.$queryRaw.mockResolvedValue([{ id: order.id }]);
      transaction.order.findUnique.mockResolvedValue(order);
      transaction.payment.findFirst.mockResolvedValue(null);
      transaction.payment.updateMany.mockResolvedValue({ count: 0 });
      transaction.product.updateMany.mockResolvedValue({ count: 1 });
      transaction.product.findUnique.mockResolvedValue({ id: 'product-1' });
      transaction.loyaltyTransaction.findFirst.mockResolvedValue(reservation);
      transaction.loyaltyTransaction.updateMany.mockResolvedValue({ count: 1 });
      transaction.loyaltyTransaction.create.mockResolvedValue({});
      transaction.user.updateMany.mockResolvedValue({ count: 1 });
      transaction.order.updateMany.mockResolvedValue({ count: 1 });
      transaction.order.findUniqueOrThrow.mockResolvedValue({
        ...order,
        status: OrderStatus.CANCELLED,
      });

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          OrdersService,
          { provide: InventoryService, useValue: inventory },
          { provide: PrismaService, useValue: prisma },
        ],
      }).compile();
      ordersService = module.get(OrdersService);
    });

    it('cancels an unpaid order and refunds its reserved points atomically', async () => {
      await expect(
        ordersService.cancel('user-1', order.id),
      ).resolves.toMatchObject({ status: OrderStatus.CANCELLED });

      expect(transaction.loyaltyTransaction.updateMany).toHaveBeenCalledWith({
        where: {
          id: reservation.id,
          status: LoyaltyTransactionStatus.RESERVED,
        },
        data: { status: LoyaltyTransactionStatus.RELEASED },
      });
      expect(transaction.user.updateMany).toHaveBeenCalledWith({
        where: { id: 'user-1', loyaltyPoints: { gte: -20 } },
        data: { loyaltyPoints: { increment: 20 } },
      });
      expect(transaction.loyaltyTransaction.create).toHaveBeenCalledWith({
        data: {
          userId: 'user-1',
          orderId: order.id,
          type: LoyaltyTransactionType.REDEEM_REFUND,
          status: LoyaltyTransactionStatus.POSTED,
          pointsDelta: 20,
          idempotencyKey: `loyalty-refund:${reservation.id}`,
          reversesTransactionId: reservation.id,
        },
      });
      expect(transaction.order.updateMany).toHaveBeenCalledWith({
        where: {
          id: order.id,
          userId: 'user-1',
          status: OrderStatus.PENDING,
        },
        data: { status: OrderStatus.CANCELLED },
      });
      expect(transaction.payment.updateMany).not.toHaveBeenCalled();

      const lockQuery = transaction.$queryRaw.mock
        .calls[0][0] as TemplateStringsArray;
      expect(lockQuery.join('')).toContain('FOR UPDATE');
      expect(transaction.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        transaction.payment.findFirst.mock.invocationCallOrder[0],
      );
    });

    it('blocks staff cancellation while a payment is still pending at the gateway', async () => {
      transaction.order.findUnique.mockResolvedValue({
        ...order,
        status: OrderStatus.PAID,
      });
      transaction.payment.findFirst.mockResolvedValueOnce({
        id: 'pending-payment',
      });

      await expect(
        ordersService.updateStatusForStaff(order.id, OrderStatus.CANCELLED),
      ).rejects.toThrow('giao dịch thanh toán vẫn đang chờ xác nhận');
      expect(transaction.payment.findFirst).toHaveBeenCalledTimes(1);
      expect(transaction.payment.updateMany).not.toHaveBeenCalled();
      expect(transaction.loyaltyTransaction.updateMany).not.toHaveBeenCalled();
      expect(transaction.user.updateMany).not.toHaveBeenCalled();
      expect(transaction.order.updateMany).not.toHaveBeenCalled();
      expect(transaction.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        transaction.payment.findFirst.mock.invocationCallOrder[0],
      );
    });

    it('rejects a pending Order with an already paid Payment', async () => {
      transaction.payment.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'payment-1', status: PaymentStatus.PAID });

      await expect(ordersService.cancel('user-1', order.id)).rejects.toThrow(
        'Trạng thái đơn không khớp',
      );
      expect(transaction.loyaltyTransaction.updateMany).not.toHaveBeenCalled();
      expect(transaction.user.updateMany).not.toHaveBeenCalled();
      expect(transaction.order.updateMany).not.toHaveBeenCalled();
    });

    it('rejects a PAID Order with no matching PAID Payment', async () => {
      transaction.order.findUnique.mockResolvedValue({
        ...order,
        status: OrderStatus.PAID,
      });
      transaction.payment.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);

      await expect(
        ordersService.updateStatusForStaff(order.id, OrderStatus.CANCELLED),
      ).rejects.toThrow('không tìm thấy giao dịch PAID tương ứng');
      expect(transaction.order.updateMany).not.toHaveBeenCalled();
    });

    it('cancels a PAID order, refunds redeemed points, reverses EARN, and restores stock', async () => {
      const paidRedeem = {
        ...reservation,
        status: LoyaltyTransactionStatus.POSTED,
      };
      const earned = {
        id: 'earn-transaction-1',
        userId: 'user-1',
        pointsDelta: 50,
        status: LoyaltyTransactionStatus.POSTED,
        reversedBy: null,
      };
      transaction.order.findUnique.mockResolvedValue({
        ...order,
        status: OrderStatus.PAID,
      });
      transaction.payment.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'paid-payment',
          status: PaymentStatus.PAID,
        });
      transaction.loyaltyTransaction.findFirst
        .mockResolvedValueOnce(paidRedeem)
        .mockResolvedValueOnce(earned);

      await expect(
        ordersService.updateStatusForStaff(order.id, OrderStatus.CANCELLED),
      ).resolves.toMatchObject({ status: OrderStatus.CANCELLED });

      expect(transaction.user.updateMany).toHaveBeenCalledWith({
        where: { id: 'user-1', loyaltyPoints: { gte: 30 } },
        data: { loyaltyPoints: { increment: -30 } },
      });
      expect(transaction.loyaltyTransaction.create).toHaveBeenCalledWith({
        data: {
          userId: 'user-1',
          orderId: order.id,
          type: LoyaltyTransactionType.REDEEM_REFUND,
          status: LoyaltyTransactionStatus.POSTED,
          pointsDelta: 20,
          idempotencyKey: `loyalty-refund:${paidRedeem.id}`,
          reversesTransactionId: paidRedeem.id,
        },
      });
      expect(transaction.loyaltyTransaction.create).toHaveBeenCalledWith({
        data: {
          userId: 'user-1',
          orderId: order.id,
          type: LoyaltyTransactionType.EARN_REVERSAL,
          status: LoyaltyTransactionStatus.POSTED,
          pointsDelta: -50,
          idempotencyKey: `loyalty-earn-reversal:${earned.id}`,
          reversesTransactionId: earned.id,
        },
      });
      expect(inventory.restoreForOrderInTransaction).toHaveBeenCalledWith(
        transaction,
        order.id,
        [{ productId: 'product-1', qty: 2 }],
      );
      // Staff hủy hộ nên CAS không ràng buộc userId.
      expect(transaction.order.updateMany).toHaveBeenCalledWith({
        where: {
          id: order.id,
          status: OrderStatus.PAID,
        },
        data: { status: OrderStatus.CANCELLED },
      });
    });

    it('cancels a PAID order without redeemed points and reverses its EARN', async () => {
      transaction.order.findUnique.mockResolvedValue({
        ...order,
        status: OrderStatus.PAID,
        pointsRedeemed: 0,
      });
      transaction.payment.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'paid-payment',
          status: PaymentStatus.PAID,
        });
      transaction.loyaltyTransaction.findFirst.mockResolvedValue({
        id: 'earn-transaction-1',
        userId: 'user-1',
        pointsDelta: 10,
        status: LoyaltyTransactionStatus.POSTED,
        reversedBy: null,
      });

      await expect(
        ordersService.updateStatusForStaff(order.id, OrderStatus.CANCELLED),
      ).resolves.toMatchObject({ status: OrderStatus.CANCELLED });
      expect(transaction.loyaltyTransaction.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          type: LoyaltyTransactionType.EARN_REVERSAL,
          pointsDelta: -10,
        }),
      });
      expect(inventory.restoreForOrderInTransaction).toHaveBeenCalledWith(
        transaction,
        order.id,
        [{ productId: 'product-1', qty: 2 }],
      );
    });

    it('rejects PAID cancellation when the current balance cannot cover EARN reversal', async () => {
      transaction.order.findUnique.mockResolvedValue({
        ...order,
        status: OrderStatus.PAID,
      });
      transaction.payment.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'paid-payment',
          status: PaymentStatus.PAID,
        });
      transaction.loyaltyTransaction.findFirst
        .mockResolvedValueOnce({
          ...reservation,
          status: LoyaltyTransactionStatus.POSTED,
        })
        .mockResolvedValueOnce({
          id: 'earn-transaction-1',
          userId: 'user-1',
          pointsDelta: 50,
          status: LoyaltyTransactionStatus.POSTED,
          reversedBy: null,
        });
      transaction.user.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        ordersService.updateStatusForStaff(order.id, OrderStatus.CANCELLED),
      ).rejects.toThrow('Không đủ điểm hiện có');
      expect(transaction.loyaltyTransaction.create).not.toHaveBeenCalled();
      expect(inventory.restoreForOrderInTransaction).not.toHaveBeenCalled();
      expect(transaction.order.updateMany).not.toHaveBeenCalled();
    });

    it('restores stock when a PAID order has no Loyalty entries', async () => {
      transaction.order.findUnique.mockResolvedValue({
        ...order,
        status: OrderStatus.PAID,
        pointsRedeemed: 0,
      });
      transaction.payment.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'paid-payment',
          status: PaymentStatus.PAID,
        });
      transaction.loyaltyTransaction.findFirst.mockResolvedValue(null);

      await expect(
        ordersService.updateStatusForStaff(order.id, OrderStatus.CANCELLED),
      ).resolves.toMatchObject({ status: OrderStatus.CANCELLED });
      expect(transaction.user.updateMany).not.toHaveBeenCalled();
      expect(transaction.loyaltyTransaction.create).not.toHaveBeenCalled();
      expect(inventory.restoreForOrderInTransaction).toHaveBeenCalledWith(
        transaction,
        order.id,
        [{ productId: 'product-1', qty: 2 }],
      );
    });

    it('does not cancel or restore stock twice for an already cancelled order', async () => {
      transaction.order.findUnique.mockResolvedValue({
        ...order,
        status: OrderStatus.CANCELLED,
      });

      await expect(ordersService.cancel('user-1', order.id)).rejects.toThrow(
        BadRequestException,
      );
      expect(transaction.payment.findFirst).not.toHaveBeenCalled();
      expect(transaction.user.updateMany).not.toHaveBeenCalled();
      expect(transaction.loyaltyTransaction.create).not.toHaveBeenCalled();
      expect(inventory.restoreForOrderInTransaction).not.toHaveBeenCalled();
    });

    it('does not commit cancellation when restoring stock fails', async () => {
      transaction.order.findUnique.mockResolvedValue({
        ...order,
        status: OrderStatus.PAID,
      });
      transaction.payment.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'paid-payment',
          status: PaymentStatus.PAID,
        });
      transaction.loyaltyTransaction.findFirst
        .mockResolvedValueOnce({
          ...reservation,
          status: LoyaltyTransactionStatus.POSTED,
        })
        .mockResolvedValueOnce({
          id: 'earn-transaction-1',
          userId: 'user-1',
          pointsDelta: 10,
          status: LoyaltyTransactionStatus.POSTED,
          reversedBy: null,
        });
      inventory.restoreForOrderInTransaction.mockRejectedValueOnce(
        new ConflictException('Không đủ tồn kho để hoàn đơn'),
      );

      await expect(
        ordersService.updateStatusForStaff(order.id, OrderStatus.CANCELLED),
      ).rejects.toThrow(ConflictException);
      expect(transaction.user.updateMany).toHaveBeenCalled();
      expect(transaction.loyaltyTransaction.create).toHaveBeenCalledTimes(2);
      expect(transaction.order.updateMany).not.toHaveBeenCalled();
      expect(transaction.order.findUniqueOrThrow).not.toHaveBeenCalled();
    });

    it('does not commit EARN balance reversal when its ledger entry fails', async () => {
      transaction.order.findUnique.mockResolvedValue({
        ...order,
        status: OrderStatus.PAID,
        pointsRedeemed: 0,
      });
      transaction.payment.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'paid-payment',
          status: PaymentStatus.PAID,
        });
      transaction.loyaltyTransaction.findFirst.mockResolvedValue({
        id: 'earn-transaction-1',
        userId: 'user-1',
        pointsDelta: 10,
        status: LoyaltyTransactionStatus.POSTED,
        reversedBy: null,
      });
      transaction.loyaltyTransaction.create.mockRejectedValue(
        new Error('EARN reversal ledger unavailable'),
      );

      await expect(
        ordersService.updateStatusForStaff(order.id, OrderStatus.CANCELLED),
      ).rejects.toThrow('EARN reversal ledger unavailable');
      expect(transaction.user.updateMany).toHaveBeenCalled();
      expect(inventory.restoreForOrderInTransaction).not.toHaveBeenCalled();
      expect(transaction.order.updateMany).not.toHaveBeenCalled();
    });

    it('does not refund twice when cancelling an order whose points were already released', async () => {
      transaction.order.findUnique.mockResolvedValue({
        ...order,
        status: OrderStatus.PAYMENT_FAILED,
      });
      transaction.loyaltyTransaction.findFirst.mockResolvedValue({
        ...reservation,
        status: LoyaltyTransactionStatus.RELEASED,
        reversedBy: { id: 'refund-1' },
      });

      await expect(
        ordersService.cancel('user-1', order.id),
      ).resolves.toMatchObject({ status: OrderStatus.CANCELLED });
      expect(transaction.loyaltyTransaction.updateMany).not.toHaveBeenCalled();
      expect(transaction.user.updateMany).not.toHaveBeenCalled();
      expect(transaction.loyaltyTransaction.create).not.toHaveBeenCalled();
    });

    it('rejects duplicate cancellation without refunding points again', async () => {
      transaction.order.findUnique.mockResolvedValue({
        ...order,
        status: OrderStatus.CANCELLED,
      });

      await expect(ordersService.cancel('user-1', order.id)).rejects.toThrow(
        BadRequestException,
      );
      expect(transaction.loyaltyTransaction.updateMany).not.toHaveBeenCalled();
      expect(transaction.user.updateMany).not.toHaveBeenCalled();
    });

    it('rolls back cancellation when refund ledger creation fails', async () => {
      transaction.loyaltyTransaction.create.mockRejectedValue(
        new Error('Refund ledger unavailable'),
      );

      await expect(ordersService.cancel('user-1', order.id)).rejects.toThrow(
        'Refund ledger unavailable',
      );
      expect(transaction.loyaltyTransaction.updateMany).toHaveBeenCalled();
      expect(transaction.user.updateMany).toHaveBeenCalled();
      expect(transaction.order.updateMany).not.toHaveBeenCalled();
    });

    it('rejects cancellation when a redeemed order has no matching reservation', async () => {
      transaction.loyaltyTransaction.findFirst.mockResolvedValue(null);

      await expect(ordersService.cancel('user-1', order.id)).rejects.toThrow(
        'Không tìm thấy điểm đã giữ hợp lệ',
      );
      expect(transaction.user.updateMany).not.toHaveBeenCalled();
      expect(transaction.order.updateMany).not.toHaveBeenCalled();
    });

    it('rejects customer cancellation of a paid order', async () => {
      transaction.order.findUnique.mockResolvedValue({
        ...order,
        status: OrderStatus.PAID,
      });
      transaction.payment.findFirst.mockResolvedValue({
        id: 'paid-payment',
        status: PaymentStatus.PAID,
      });

      await expect(ordersService.cancel('user-1', order.id)).rejects.toThrow(
        'Đơn đã thanh toán không thể tự hủy',
      );
      expect(transaction.order.updateMany).not.toHaveBeenCalled();
      expect(inventory.restoreForOrderInTransaction).not.toHaveBeenCalled();
    });

    it('auto-cancels a pending order whose payment window has expired', async () => {
      // Quá `paymentDeadlineAt` thêm hơn 1 phút ân hạn cho IPN về muộn.
      transaction.order.findUnique.mockResolvedValue({
        ...order,
        paymentDeadlineAt: new Date(Date.now() - 2 * 60 * 1000),
      });

      await expect(
        ordersService.expirePendingOrder(order.id),
      ).resolves.toMatchObject({ status: OrderStatus.CANCELLED });
      // Job hủy hộ nên CAS không ràng buộc userId.
      expect(transaction.order.updateMany).toHaveBeenCalledWith({
        where: { id: order.id, status: OrderStatus.PENDING },
        data: { status: OrderStatus.CANCELLED },
      });
      expect(transaction.loyaltyTransaction.updateMany).toHaveBeenCalledWith({
        where: {
          id: reservation.id,
          status: LoyaltyTransactionStatus.RESERVED,
        },
        data: { status: LoyaltyTransactionStatus.RELEASED },
      });
    });

    it('waits out the one-minute grace before auto-cancelling', async () => {
      transaction.order.findUnique.mockResolvedValue({
        ...order,
        paymentDeadlineAt: new Date(Date.now() - 30 * 1000),
      });

      await expect(ordersService.expirePendingOrder(order.id)).rejects.toThrow(
        'không còn ở trạng thái cần tự hủy',
      );
      expect(transaction.order.updateMany).not.toHaveBeenCalled();
      expect(transaction.loyaltyTransaction.updateMany).not.toHaveBeenCalled();
      expect(inventory.restoreForOrderInTransaction).not.toHaveBeenCalled();
    });

    it('auto-cancels a failed payment kept beyond the 24-hour retention', async () => {
      transaction.order.findUnique.mockResolvedValue({
        ...order,
        status: OrderStatus.PAYMENT_FAILED,
        paymentDeadlineAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
      });
      // Webhook PAYMENT_FAILED đã hoàn điểm nên job chỉ đổi trạng thái.
      transaction.loyaltyTransaction.findFirst.mockResolvedValue({
        ...reservation,
        status: LoyaltyTransactionStatus.RELEASED,
        reversedBy: { id: 'refund-1' },
      });

      await expect(
        ordersService.expireStaleFailedOrder(order.id),
      ).resolves.toMatchObject({ status: OrderStatus.CANCELLED });
      expect(transaction.order.updateMany).toHaveBeenCalledWith({
        where: { id: order.id, status: OrderStatus.PAYMENT_FAILED },
        data: { status: OrderStatus.CANCELLED },
      });
      expect(transaction.user.updateMany).not.toHaveBeenCalled();
    });

    it('keeps a failed payment order still inside the 24-hour retention', async () => {
      transaction.order.findUnique.mockResolvedValue({
        ...order,
        status: OrderStatus.PAYMENT_FAILED,
        paymentDeadlineAt: new Date(Date.now() - 60 * 60 * 1000),
      });

      await expect(
        ordersService.expireStaleFailedOrder(order.id),
      ).rejects.toThrow('không còn ở trạng thái cần tự hủy');
      expect(transaction.order.updateMany).not.toHaveBeenCalled();
    });
  });

  it('applies a currently valid promotion to the order total', async () => {
    mockTransaction.promotion.findUnique.mockResolvedValue({
      code: 'BREW10',
      isActive: true,
      discountPercent: 10,
      minimumOrderAmount: 100000,
      startsAt: new Date('2020-01-01T00:00:00.000Z'),
      expiresAt: new Date('2099-01-01T00:00:00.000Z'),
    });

    const result = await ordersService.create('user-1', {
      items: [{ productId: 'product-1', size: ProductSize.M, qty: 2 }],
      promotionCode: ' brew10 ',
    });

    expect(result.promotionCode).toBe('BREW10');
    expect(result.promoDiscount).toBe(11800);
    expect(result.total).toBe(106200);
  });

  it.each([
    [
      'inactive',
      {
        isActive: false,
        startsAt: new Date('2020-01-01T00:00:00.000Z'),
        expiresAt: new Date('2099-01-01T00:00:00.000Z'),
      },
    ],
    [
      'expired',
      {
        isActive: true,
        startsAt: new Date('2020-01-01T00:00:00.000Z'),
        expiresAt: new Date('2020-02-01T00:00:00.000Z'),
      },
    ],
  ])('rejects an %s promotion code', async (_state, dates) => {
    mockTransaction.promotion.findUnique.mockResolvedValue({
      code: 'OLD10',
      discountPercent: 10,
      minimumOrderAmount: 100000,
      ...dates,
    });

    await expect(
      ordersService.create('user-1', {
        items: [{ productId: 'product-1', size: ProductSize.M, qty: 1 }],
        promotionCode: 'OLD10',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(mockTransaction.order.create).not.toHaveBeenCalled();
  });

  const activePromotion = (
    code: string,
    minimumOrderAmount: number,
    discountPercent = 10,
  ) => ({
    code,
    isActive: true,
    discountPercent,
    minimumOrderAmount,
    startsAt: new Date('2020-01-01T00:00:00.000Z'),
    expiresAt: new Date('2099-01-01T00:00:00.000Z'),
  });

  it('rejects a subtotal below the minimum stored on the promotion', async () => {
    mockTransaction.product.findMany.mockResolvedValue([
      { ...product, price: 90000 },
    ]);
    mockTransaction.promotion.findUnique.mockResolvedValue(
      activePromotion('BREW10', 100000),
    );

    await expect(
      ordersService.create('user-1', {
        items: [{ productId: 'product-1', size: ProductSize.M, qty: 1 }],
        promotionCode: 'BREW10',
      }),
    ).rejects.toThrow('Cần thêm 10.000đ');
    expect(mockTransaction.order.create).not.toHaveBeenCalled();
  });

  it.each([100000, 150000])(
    'applies a promotion with a 100000 minimum when subtotal is %i',
    async (subtotal) => {
      mockTransaction.product.findMany.mockResolvedValue([
        { ...product, price: subtotal },
      ]);
      mockTransaction.promotion.findUnique.mockResolvedValue(
        activePromotion('BREW10', 100000),
      );

      const result = await ordersService.create('user-1', {
        items: [{ productId: 'product-1', size: ProductSize.M, qty: 1 }],
        promotionCode: 'BREW10',
      });

      const discount = Math.round((subtotal * 10) / 100);
      expect(result.promoDiscount).toBe(discount);
      expect(result.total).toBe(subtotal - discount);
      expect(mockTransaction.order.create).toHaveBeenCalled();
    },
  );

  it('applies the same database minimum rule to a new promotion code', async () => {
    mockTransaction.product.findMany.mockResolvedValue([
      { ...product, price: 79000 },
    ]);
    mockTransaction.promotion.findUnique.mockResolvedValue(
      activePromotion('SUMMER15', 80000, 15),
    );

    await expect(
      ordersService.create('user-1', {
        items: [{ productId: 'product-1', size: ProductSize.M, qty: 1 }],
        promotionCode: 'SUMMER15',
      }),
    ).rejects.toThrow('Cần thêm 1.000đ');
    expect(mockTransaction.order.create).not.toHaveBeenCalled();
  });

  it('applies a new promotion when subtotal meets its database minimum', async () => {
    mockTransaction.product.findMany.mockResolvedValue([
      { ...product, price: 80000 },
    ]);
    mockTransaction.promotion.findUnique.mockResolvedValue(
      activePromotion('SUMMER15', 80000, 15),
    );

    const result = await ordersService.create('user-1', {
      items: [{ productId: 'product-1', size: ProductSize.M, qty: 1 }],
      promotionCode: 'SUMMER15',
    });

    expect(result.promoDiscount).toBe(12000);
    expect(result.total).toBe(68000);
  });

  it('does not impose a minimum when the promotion minimum is zero', async () => {
    mockTransaction.product.findMany.mockResolvedValue([product]);
    mockTransaction.promotion.findUnique.mockResolvedValue(
      activePromotion('BREW40', 0),
    );

    const result = await ordersService.create('user-1', {
      items: [{ productId: 'product-1', size: ProductSize.M, qty: 1 }],
      promotionCode: 'BREW40',
    });

    expect(result.promoDiscount).toBe(5900);
    expect(result.total).toBe(53100);
  });

  it('rejects a promotion that does not exist', async () => {
    mockTransaction.promotion.findUnique.mockResolvedValue(null);

    await expect(
      ordersService.create('user-1', {
        items: [{ productId: 'product-1', size: ProductSize.M, qty: 1 }],
        promotionCode: 'MISSING',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(mockTransaction.order.create).not.toHaveBeenCalled();
  });

  it('creates an order without a promotion regardless of subtotal', async () => {
    mockTransaction.product.findMany.mockResolvedValue([product]);

    const result = await ordersService.create('user-1', {
      items: [{ productId: 'product-1', size: ProductSize.M, qty: 1 }],
    });

    expect(mockTransaction.promotion.findUnique).not.toHaveBeenCalled();
    expect(result.total).toBe(product.price);
    expect(result.promoDiscount).toBe(0);
    expect(result.pointsRedeemed).toBe(0);
    expect(mockTransaction.user.updateMany).not.toHaveBeenCalled();
    expect(mockTransaction.loyaltyTransaction.create).not.toHaveBeenCalled();
    expect(mockTransaction.order.create).toHaveBeenCalled();
  });

  it('keeps applying other active promotion codes without a minimum subtotal', async () => {
    mockTransaction.product.findMany.mockResolvedValue([product]);
    mockTransaction.promotion.findUnique.mockResolvedValue({
      code: 'OTHER10',
      isActive: true,
      discountPercent: 10,
      startsAt: new Date('2020-01-01T00:00:00.000Z'),
      expiresAt: new Date('2099-01-01T00:00:00.000Z'),
    });

    const result = await ordersService.create('user-1', {
      items: [{ productId: 'product-1', size: ProductSize.M, qty: 1 }],
      promotionCode: 'OTHER10',
    });

    expect(result.promoDiscount).toBe(5900);
    expect(result.total).toBe(53100);
    expect(mockTransaction.order.create).toHaveBeenCalled();
  });

  it('reserves points and applies them after the promotion discount', async () => {
    mockTransaction.promotion.findUnique.mockResolvedValue(
      activePromotion('BREW10', 0),
    );

    const result = await ordersService.create('user-1', {
      items: [{ productId: 'product-1', size: ProductSize.M, qty: 2 }],
      promotionCode: 'BREW10',
      pointsRedeemed: 20,
    });

    expect(result.promoDiscount).toBe(11800);
    expect(result.pointsRedeemed).toBe(20);
    expect(result.total).toBe(104200);
    expect(mockTransaction.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'user-1', loyaltyPoints: { gte: 20 } },
      data: { loyaltyPoints: { decrement: 20 } },
    });
    expect(mockTransaction.order.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          total: 104200,
          promoDiscount: 11800,
          pointsRedeemed: 20,
        }),
      }),
    );
    expect(mockTransaction.loyaltyTransaction.create).toHaveBeenCalledWith({
      data: {
        userId: 'user-1',
        orderId: 'order-created',
        type: 'REDEEM',
        status: 'RESERVED',
        pointsDelta: -20,
        idempotencyKey: 'loyalty-redeem:order-created',
      },
    });
  });

  it('rejects redemption when the conditional balance update finds insufficient points', async () => {
    mockTransaction.user.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      ordersService.create('user-1', {
        items: [{ productId: 'product-1', size: ProductSize.M, qty: 1 }],
        pointsRedeemed: 10,
      }),
    ).rejects.toThrow('Số dư điểm thưởng không đủ');
    expect(mockTransaction.order.create).not.toHaveBeenCalled();
    expect(mockTransaction.loyaltyTransaction.create).not.toHaveBeenCalled();
  });

  it('rejects redemption below the minimum of 10 points', async () => {
    await expect(
      ordersService.create('user-1', {
        items: [{ productId: 'product-1', size: ProductSize.M, qty: 1 }],
        pointsRedeemed: 9,
      }),
    ).rejects.toThrow('tối thiểu 10 điểm');
    expect(mockTransaction.user.updateMany).not.toHaveBeenCalled();
    expect(mockTransaction.order.create).not.toHaveBeenCalled();
  });

  it('rejects redemption exceeding 50 percent of the post-promotion total', async () => {
    await expect(
      ordersService.create('user-1', {
        items: [{ productId: 'product-1', size: ProductSize.M, qty: 1 }],
        pointsRedeemed: 296,
      }),
    ).rejects.toThrow('giới hạn 50%');
    expect(mockTransaction.user.updateMany).not.toHaveBeenCalled();
    expect(mockTransaction.order.create).not.toHaveBeenCalled();
  });

  it('allows only one of two concurrent redemptions to consume the remaining balance', async () => {
    let balance = 15;
    mockTransaction.user.updateMany.mockImplementation(
      ({
        where,
        data,
      }: {
        where: { loyaltyPoints: { gte: number } };
        data: { loyaltyPoints: { decrement: number } };
      }) => {
        const points = data.loyaltyPoints.decrement;
        if (balance < where.loyaltyPoints.gte) {
          return Promise.resolve({ count: 0 });
        }
        balance -= points;
        return Promise.resolve({ count: 1 });
      },
    );

    const makeOrder = () =>
      ordersService.create('user-1', {
        items: [{ productId: 'product-1', size: ProductSize.M, qty: 1 }],
        pointsRedeemed: 10,
      });
    const results = await Promise.all([
      makeOrder().then(
        () => 'created',
        () => 'rejected',
      ),
      makeOrder().then(
        () => 'created',
        () => 'rejected',
      ),
    ]);

    expect(results.sort()).toEqual(['created', 'rejected']);
    expect(balance).toBe(5);
    expect(mockTransaction.order.create).toHaveBeenCalledTimes(1);
    expect(mockTransaction.loyaltyTransaction.create).toHaveBeenCalledTimes(1);
  });

  it('propagates a ledger failure so the order transaction rolls back', async () => {
    mockTransaction.loyaltyTransaction.create.mockRejectedValue(
      new Error('Loyalty ledger unavailable'),
    );

    await expect(
      ordersService.create('user-1', {
        items: [{ productId: 'product-1', size: ProductSize.M, qty: 1 }],
        pointsRedeemed: 10,
      }),
    ).rejects.toThrow('Loyalty ledger unavailable');
    expect(mockTransaction.user.updateMany).toHaveBeenCalled();
    expect(mockTransaction.order.create).toHaveBeenCalled();
    expect(mockTransaction.loyaltyTransaction.create).toHaveBeenCalled();
  });
});

// Giữ lại hành vi staff-transition của main, nhưng đi qua InventoryService
// (nguồn duy nhất xử lý tồn kho) sau khi merge.
describe('OrdersService staff transitions', () => {
  let ordersService: OrdersService;

  const mockTransaction = {
    $queryRaw: jest.fn(),
    order: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    payment: { findFirst: jest.fn(), updateMany: jest.fn() },
    loyaltyTransaction: {
      findFirst: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
    },
    user: { updateMany: jest.fn() },
    product: { updateMany: jest.fn(), findUnique: jest.fn() },
  };
  const mockPrismaService = { $transaction: jest.fn() };
  const mockInventoryService = {
    assertOrderAvailabilityInTransaction: jest.fn(),
    restoreForOrderInTransaction: jest.fn(),
  };
  const paidOrder = {
    id: 'order-1',
    userId: 'user-1',
    status: OrderStatus.PAID,
    pointsRedeemed: 0,
    items: [] as Array<{ productId: string; qty: number }>,
    // Nhân viên chỉ hủy được trong 15 phút đầu nên đơn mẫu phải là đơn vừa tạo.
    createdAt: new Date(),
    paymentDeadlineAt: new Date(Date.now() + 10 * 60 * 1000),
  };
  const redeemReservation = {
    id: 'redeem-1',
    userId: 'user-1',
    pointsDelta: -20,
    status: LoyaltyTransactionStatus.POSTED,
    reversedBy: null as { id: string } | null,
  };
  const earnedTransaction = {
    id: 'earn-1',
    userId: 'user-1',
    pointsDelta: 11,
    status: LoyaltyTransactionStatus.POSTED,
    reversedBy: null as { id: string } | null,
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        { provide: InventoryService, useValue: mockInventoryService },
        { provide: PrismaService, useValue: mockPrismaService },
      ],
    }).compile();

    ordersService = module.get<OrdersService>(OrdersService);
    jest.clearAllMocks();
    mockInventoryService.assertOrderAvailabilityInTransaction.mockResolvedValue(
      undefined,
    );
    mockInventoryService.restoreForOrderInTransaction.mockResolvedValue({
      restoredIngredients: 0,
      restoredLegacyProducts: 0,
    });
    mockPrismaService.$transaction.mockImplementation(
      (callback: (transaction: typeof mockTransaction) => Promise<unknown>) =>
        callback(mockTransaction),
    );
    mockTransaction.$queryRaw.mockResolvedValue([{ id: 'order-1' }]);
    mockTransaction.order.findUnique.mockResolvedValue(paidOrder);
    mockTransaction.order.updateMany.mockResolvedValue({ count: 1 });
    mockTransaction.payment.findFirst.mockResolvedValue(null);
    mockTransaction.payment.updateMany.mockResolvedValue({ count: 1 });
    mockTransaction.loyaltyTransaction.findFirst.mockResolvedValue(null);
    mockTransaction.loyaltyTransaction.create.mockResolvedValue({});
    mockTransaction.loyaltyTransaction.updateMany.mockResolvedValue({
      count: 1,
    });
    mockTransaction.user.updateMany.mockResolvedValue({ count: 1 });
    mockTransaction.product.updateMany.mockResolvedValue({ count: 1 });
    mockTransaction.product.findUnique.mockResolvedValue({ id: 'product-1' });
    mockTransaction.order.findUniqueOrThrow.mockImplementation(
      ({ where }: { where: { id: string } }) =>
        Promise.resolve({ ...paidOrder, id: where.id }),
    );
  });

  it('allows staff to advance a paid order to PREPARING', async () => {
    mockTransaction.order.findUniqueOrThrow.mockResolvedValue({
      ...paidOrder,
      status: OrderStatus.PREPARING,
    });

    await expect(
      ordersService.updateStatusForStaff('order-1', OrderStatus.PREPARING),
    ).resolves.toMatchObject({ status: OrderStatus.PREPARING });
    expect(mockTransaction.order.updateMany).toHaveBeenCalledWith({
      where: { id: 'order-1', status: OrderStatus.PAID },
      data: { status: OrderStatus.PREPARING },
    });
    expect(mockTransaction.product.updateMany).not.toHaveBeenCalled();
  });

  it('refunds redeemed points and reverses earned points when staff cancels a paid order', async () => {
    mockTransaction.order.findUnique.mockResolvedValue({
      ...paidOrder,
      pointsRedeemed: 20,
      items: [
        { productId: 'product-1', qty: 2 },
        { productId: 'product-1', qty: 1 },
        { productId: 'product-2', qty: 3 },
      ],
    });
    mockTransaction.payment.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'payment-1', status: PaymentStatus.PAID });
    mockTransaction.loyaltyTransaction.findFirst
      .mockResolvedValueOnce(redeemReservation)
      .mockResolvedValueOnce(earnedTransaction);
    mockTransaction.order.findUniqueOrThrow.mockResolvedValue({
      ...paidOrder,
      status: OrderStatus.CANCELLED,
    });

    await expect(
      ordersService.updateStatusForStaff('order-1', OrderStatus.CANCELLED),
    ).resolves.toMatchObject({ status: OrderStatus.CANCELLED });

    // Hoàn 20 điểm đã đổi, thu hồi 11 điểm đã tích => net +9 vào ví điểm.
    expect(mockTransaction.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'user-1', loyaltyPoints: { gte: -9 } },
      data: { loyaltyPoints: { increment: 9 } },
    });
    expect(mockTransaction.loyaltyTransaction.create).toHaveBeenNthCalledWith(
      1,
      {
        data: {
          userId: 'user-1',
          orderId: 'order-1',
          type: LoyaltyTransactionType.REDEEM_REFUND,
          status: LoyaltyTransactionStatus.POSTED,
          pointsDelta: 20,
          idempotencyKey: 'loyalty-refund:redeem-1',
          reversesTransactionId: 'redeem-1',
        },
      },
    );
    expect(mockTransaction.loyaltyTransaction.create).toHaveBeenNthCalledWith(
      2,
      {
        data: {
          userId: 'user-1',
          orderId: 'order-1',
          type: LoyaltyTransactionType.EARN_REVERSAL,
          status: LoyaltyTransactionStatus.POSTED,
          pointsDelta: -11,
          idempotencyKey: 'loyalty-earn-reversal:earn-1',
          reversesTransactionId: 'earn-1',
        },
      },
    );
    expect(
      mockInventoryService.restoreForOrderInTransaction,
    ).toHaveBeenCalledWith(mockTransaction, 'order-1', [
      { productId: 'product-1', qty: 2 },
      { productId: 'product-1', qty: 1 },
      { productId: 'product-2', qty: 3 },
    ]);
    // Nhánh staff hủy hộ nên CAS không ràng buộc userId.
    expect(mockTransaction.order.updateMany).toHaveBeenCalledWith({
      where: { id: 'order-1', status: OrderStatus.PAID },
      data: { status: OrderStatus.CANCELLED },
    });
  });

  it('releases the reserved points when the customer cancels an unpaid order', async () => {
    mockTransaction.order.findUnique.mockResolvedValue({
      ...paidOrder,
      status: OrderStatus.PENDING,
      pointsRedeemed: 20,
      items: [],
    });
    mockTransaction.loyaltyTransaction.findFirst.mockResolvedValue({
      ...redeemReservation,
      status: LoyaltyTransactionStatus.RESERVED,
    });
    mockTransaction.order.findUniqueOrThrow.mockResolvedValue({
      ...paidOrder,
      status: OrderStatus.CANCELLED,
    });

    // Nhân viên không còn quyền hủy đơn chưa thanh toán: đi qua luồng của khách.
    await ordersService.cancel('user-1', 'order-1');

    expect(mockTransaction.order.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'order-1',
        userId: 'user-1',
        status: OrderStatus.PENDING,
      },
      data: { status: OrderStatus.CANCELLED },
    });
    expect(mockTransaction.loyaltyTransaction.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'redeem-1',
        status: LoyaltyTransactionStatus.RESERVED,
      },
      data: { status: LoyaltyTransactionStatus.RELEASED },
    });
    expect(mockTransaction.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'user-1', loyaltyPoints: { gte: -20 } },
      data: { loyaltyPoints: { increment: 20 } },
    });
    expect(mockTransaction.loyaltyTransaction.create).toHaveBeenCalledTimes(1);
    expect(mockTransaction.loyaltyTransaction.create).toHaveBeenCalledWith({
      data: {
        userId: 'user-1',
        orderId: 'order-1',
        type: LoyaltyTransactionType.REDEEM_REFUND,
        status: LoyaltyTransactionStatus.POSTED,
        pointsDelta: 20,
        idempotencyKey: 'loyalty-refund:redeem-1',
        reversesTransactionId: 'redeem-1',
      },
    });
    // Đơn chưa thanh toán nên kho chưa từng bị trừ.
    expect(mockTransaction.product.updateMany).not.toHaveBeenCalled();
  });

  it('keeps the ledger untouched when the customer cancels a failed payment order', async () => {
    mockTransaction.order.findUnique.mockResolvedValue({
      ...paidOrder,
      status: OrderStatus.PAYMENT_FAILED,
      pointsRedeemed: 20,
      items: [],
    });
    mockTransaction.loyaltyTransaction.findFirst.mockResolvedValue({
      ...redeemReservation,
      status: LoyaltyTransactionStatus.RELEASED,
      reversedBy: { id: 'refund-1' },
    });
    mockTransaction.order.findUniqueOrThrow.mockResolvedValue({
      ...paidOrder,
      status: OrderStatus.CANCELLED,
    });

    await expect(
      ordersService.cancel('user-1', 'order-1'),
    ).resolves.toMatchObject({ status: OrderStatus.CANCELLED });

    expect(mockTransaction.order.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'order-1',
        userId: 'user-1',
        status: OrderStatus.PAYMENT_FAILED,
      },
      data: { status: OrderStatus.CANCELLED },
    });
    // Webhook PAYMENT_FAILED đã hoàn điểm nên hủy đơn không được hoàn lần hai.
    expect(mockTransaction.user.updateMany).not.toHaveBeenCalled();
    expect(mockTransaction.loyaltyTransaction.create).not.toHaveBeenCalled();
    expect(mockTransaction.product.updateMany).not.toHaveBeenCalled();
  });

  it('rejects staff cancellation of an unpaid order', async () => {
    mockTransaction.order.findUnique.mockResolvedValue({
      ...paidOrder,
      status: OrderStatus.PENDING,
      items: [],
    });

    await expect(
      ordersService.updateStatusForStaff('order-1', OrderStatus.CANCELLED),
    ).rejects.toThrow('Nhân viên chỉ có thể hủy đơn đã thanh toán');
    expect(mockTransaction.order.updateMany).not.toHaveBeenCalled();
    expect(mockTransaction.product.updateMany).not.toHaveBeenCalled();
  });

  it('rejects staff cancellation of a failed payment order', async () => {
    mockTransaction.order.findUnique.mockResolvedValue({
      ...paidOrder,
      status: OrderStatus.PAYMENT_FAILED,
      pointsRedeemed: 20,
      items: [],
    });

    await expect(
      ordersService.updateStatusForStaff('order-1', OrderStatus.CANCELLED),
    ).rejects.toThrow('Nhân viên chỉ có thể hủy đơn đã thanh toán');
    expect(
      mockTransaction.loyaltyTransaction.updateMany,
    ).not.toHaveBeenCalled();
    expect(mockTransaction.user.updateMany).not.toHaveBeenCalled();
    expect(mockTransaction.order.updateMany).not.toHaveBeenCalled();
  });

  it('rejects staff cancellation once the 15-minute window has passed', async () => {
    mockTransaction.order.findUnique.mockResolvedValue({
      ...paidOrder,
      createdAt: new Date(Date.now() - 16 * 60 * 1000),
      items: [],
    });

    await expect(
      ordersService.updateStatusForStaff('order-1', OrderStatus.CANCELLED),
    ).rejects.toThrow('Đã quá 15 phút kể từ khi tạo đơn');
    expect(mockTransaction.order.updateMany).not.toHaveBeenCalled();
    expect(mockTransaction.product.updateMany).not.toHaveBeenCalled();
  });

  it('rejects the cancellation when the customer already spent the earned points', async () => {
    mockTransaction.order.findUnique.mockResolvedValue({
      ...paidOrder,
      pointsRedeemed: 20,
      items: [{ productId: 'product-1', qty: 1 }],
    });
    mockTransaction.payment.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'payment-1', status: PaymentStatus.PAID });
    mockTransaction.loyaltyTransaction.findFirst
      .mockResolvedValueOnce(redeemReservation)
      .mockResolvedValueOnce(earnedTransaction);
    mockTransaction.user.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      ordersService.updateStatusForStaff('order-1', OrderStatus.CANCELLED),
    ).rejects.toThrow(
      new ConflictException(
        'Không đủ điểm hiện có để thu hồi điểm tích lũy của đơn hàng',
      ),
    );
    expect(mockTransaction.loyaltyTransaction.create).not.toHaveBeenCalled();
    expect(mockTransaction.order.updateMany).not.toHaveBeenCalled();
  });

  it('rejects the cancellation while a payment is awaiting confirmation', async () => {
    mockTransaction.order.findUnique.mockResolvedValue({
      ...paidOrder,
      items: [{ productId: 'product-1', qty: 1 }],
    });
    mockTransaction.payment.findFirst.mockResolvedValue({ id: 'payment-1' });

    await expect(
      ordersService.updateStatusForStaff('order-1', OrderStatus.CANCELLED),
    ).rejects.toThrow(
      new ConflictException(
        'Không thể hủy đơn khi giao dịch thanh toán vẫn đang chờ xác nhận',
      ),
    );
    expect(mockTransaction.order.updateMany).not.toHaveBeenCalled();
  });

  it('rejects cancelling an order that is already being prepared', async () => {
    mockTransaction.order.findUnique.mockResolvedValue({
      ...paidOrder,
      status: OrderStatus.PREPARING,
      items: [{ productId: 'product-1', qty: 1 }],
    });

    await expect(
      ordersService.updateStatusForStaff('order-1', OrderStatus.CANCELLED),
    ).rejects.toThrow(BadRequestException);
    expect(mockTransaction.product.updateMany).not.toHaveBeenCalled();
    expect(mockTransaction.order.updateMany).not.toHaveBeenCalled();
  });

  it('rejects an unknown order status for staff updates', async () => {
    await expect(
      ordersService.updateStatusForStaff('order-1', 'UNKNOWN' as OrderStatus),
    ).rejects.toThrow(BadRequestException);
    expect(mockTransaction.order.findUnique).not.toHaveBeenCalled();
  });
});

describe('OrdersService expiry candidate queries', () => {
  let ordersService: OrdersService;
  const prisma = { order: { findMany: jest.fn() } };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        InventoryService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    ordersService = module.get(OrdersService);
    jest.clearAllMocks();
    prisma.order.findMany.mockResolvedValue([]);
  });

  it('selects pending orders one grace minute past their payment deadline', async () => {
    const before = Date.now();
    await ordersService.findExpiredPendingOrders();
    const after = Date.now();

    const args = prisma.order.findMany.mock.calls[0][0] as {
      where: { status: OrderStatus; paymentDeadlineAt: { lt: Date } };
      take: number;
    };
    expect(args.where.status).toBe(OrderStatus.PENDING);
    // Cutoff = lúc chạy - 1 phút ân hạn cho IPN về muộn.
    expect(args.where.paymentDeadlineAt.lt.getTime()).toBeGreaterThanOrEqual(
      before - 60 * 1000,
    );
    expect(args.where.paymentDeadlineAt.lt.getTime()).toBeLessThanOrEqual(
      after - 60 * 1000,
    );
    expect(args.take).toBe(50);
  });

  it('selects failed payments kept past the 24-hour retention', async () => {
    const before = Date.now();
    await ordersService.findStaleFailedOrders();
    const after = Date.now();

    const args = prisma.order.findMany.mock.calls[0][0] as {
      where: { status: OrderStatus; paymentDeadlineAt: { lt: Date } };
      take: number;
    };
    expect(args.where.status).toBe(OrderStatus.PAYMENT_FAILED);
    // Cutoff = lúc chạy - 24 giờ lưu trữ.
    expect(args.where.paymentDeadlineAt.lt.getTime()).toBeGreaterThanOrEqual(
      before - 24 * 60 * 60 * 1000,
    );
    expect(args.where.paymentDeadlineAt.lt.getTime()).toBeLessThanOrEqual(
      after - 24 * 60 * 60 * 1000,
    );
    expect(args.take).toBe(50);
  });
});

describe('OrdersService order history query', () => {
  let ordersService: OrdersService;
  const prisma = { order: { findMany: jest.fn() } };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        InventoryService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    ordersService = module.get(OrdersService);
    jest.clearAllMocks();
    prisma.order.findMany.mockResolvedValue([]);
  });

  it('returns PAID and REFUNDED payments so the history page can flag staff cancellations', async () => {
    await ordersService.findMine('user-1');

    // Trang Lịch sử dựa vào "CANCELLED + có Payment PAID" để biết đơn bị nhân
    // viên hủy, nên query phải chỉ trả về giao dịch PAID.
    const args = prisma.order.findMany.mock.calls[0][0] as {
      where: { userId: string };
      include: {
        payments: { where: { status: PaymentStatus }; select: { id: true } };
      };
    };
    expect(args.where).toEqual({ userId: 'user-1' });
    expect(args.include.payments).toEqual({
      where: {
        status: { in: [PaymentStatus.PAID, PaymentStatus.REFUNDED] },
      },
      select: { id: true },
      take: 1,
    });
  });
});
