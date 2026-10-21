import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma.service';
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
      data: { status: OrderStatus.PENDING },
    });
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
  };
  const mockPrismaService = {
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        { provide: PrismaService, useValue: mockPrismaService },
      ],
    }).compile();

    ordersService = module.get<OrdersService>(OrdersService);
    jest.clearAllMocks();
    mockPrismaService.$transaction.mockImplementation(
      (callback: (transaction: typeof mockTransaction) => Promise<unknown>) =>
        callback(mockTransaction),
    );
    mockTransaction.product.findMany.mockResolvedValue([product]);
    mockTransaction.order.create.mockImplementation(({ data }) =>
      Promise.resolve(data),
    );
  });

  it('applies a currently valid promotion to the order total', async () => {
    mockTransaction.promotion.findUnique.mockResolvedValue({
      code: 'BREW10',
      isActive: true,
      discountPercent: 10,
      startsAt: new Date('2020-01-01T00:00:00.000Z'),
      expiresAt: new Date('2099-01-01T00:00:00.000Z'),
    });

    const result = await ordersService.create('user-1', {
      items: [{ productId: 'product-1', size: 'M' as const, qty: 2 }],
      promotionCode: ' brew10 ',
    });

    expect(result.promotionCode).toBe('BREW10');
    expect(result.promoDiscount).toBe(11800);
    expect(result.total).toBe(106200);
  });

  it('rejects an expired or inactive promotion code', async () => {
    mockTransaction.promotion.findUnique.mockResolvedValue({
      code: 'OLD10',
      isActive: false,
      discountPercent: 10,
      startsAt: new Date('2020-01-01T00:00:00.000Z'),
      expiresAt: new Date('2020-02-01T00:00:00.000Z'),
    });

    await expect(
      ordersService.create('user-1', {
        items: [{ productId: 'product-1', size: 'M' as const, qty: 1 }],
        promotionCode: 'OLD10',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(mockTransaction.order.create).not.toHaveBeenCalled();
  });
});
