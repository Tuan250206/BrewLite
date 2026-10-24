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
    order: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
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

  it('allows staff to advance a paid order to PREPARING', async () => {
    mockPrismaService.order.findUnique.mockResolvedValue({
      ...failedOrder,
      status: OrderStatus.PAID,
    });
    mockPrismaService.order.update.mockResolvedValue({
      ...failedOrder,
      status: OrderStatus.PREPARING,
    });

    await expect(
      ordersService.updateStatusForStaff('order-1', OrderStatus.PREPARING),
    ).resolves.toMatchObject({ status: OrderStatus.PREPARING });
    expect(mockPrismaService.order.update).toHaveBeenCalledWith({
      where: { id: 'order-1' },
      data: { status: OrderStatus.PREPARING },
    });
  });

  it('rejects an unknown order status for staff updates', async () => {
    await expect(
      ordersService.updateStatusForStaff('order-1', 'UNKNOWN' as OrderStatus),
    ).rejects.toThrow(BadRequestException);
    expect(mockPrismaService.order.findUnique).not.toHaveBeenCalled();
  });
});
