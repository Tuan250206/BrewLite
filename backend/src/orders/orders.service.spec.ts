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
      findUnique: jest.fn(),
      updateMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    product: {
      updateMany: jest.fn(),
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
    mockTransaction.order.findUnique.mockResolvedValue({
      ...failedOrder,
      items: [],
    });
    mockTransaction.order.updateMany.mockResolvedValue({ count: 1 });
    mockTransaction.product.updateMany.mockResolvedValue({ count: 1 });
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
    mockTransaction.order.findUnique.mockResolvedValue({
      ...failedOrder,
      status: OrderStatus.PAID,
      items: [],
    });
    mockTransaction.order.findUniqueOrThrow.mockResolvedValue({
      ...failedOrder,
      status: OrderStatus.PREPARING,
    });

    await expect(
      ordersService.updateStatusForStaff('order-1', OrderStatus.PREPARING),
    ).resolves.toMatchObject({ status: OrderStatus.PREPARING });
    expect(mockTransaction.order.updateMany).toHaveBeenCalledWith({
      where: { id: 'order-1', status: OrderStatus.PAID },
      data: { status: OrderStatus.PREPARING },
    });
  });

  it('allows staff to cancel a paid order', async () => {
    mockTransaction.order.findUnique.mockResolvedValue({
      ...failedOrder,
      status: OrderStatus.PAID,
      items: [
        { productId: 'product-1', qty: 2 },
        { productId: 'product-1', qty: 1 },
        { productId: 'product-2', qty: 3 },
      ],
    });
    mockTransaction.order.findUniqueOrThrow.mockResolvedValue({
      ...failedOrder,
      status: OrderStatus.CANCELLED,
    });

    await expect(
      ordersService.updateStatusForStaff('order-1', OrderStatus.CANCELLED),
    ).resolves.toMatchObject({ status: OrderStatus.CANCELLED });
    expect(mockTransaction.order.updateMany).toHaveBeenCalledWith({
      where: { id: 'order-1', status: OrderStatus.PAID },
      data: { status: OrderStatus.CANCELLED },
    });
    expect(mockTransaction.product.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: 'product-1' },
      data: { stock: { increment: 3 } },
    });
    expect(mockTransaction.product.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: 'product-2' },
      data: { stock: { increment: 3 } },
    });
  });

  it('restores stock when a customer cancels a paid order', async () => {
    mockTransaction.order.findUnique.mockResolvedValue({
      ...failedOrder,
      status: OrderStatus.PAID,
      items: [{ productId: 'product-1', qty: 2 }],
    });
    mockTransaction.order.findUniqueOrThrow.mockResolvedValue({
      ...failedOrder,
      status: OrderStatus.CANCELLED,
    });

    await expect(
      ordersService.updateStatus('user-1', 'order-1', OrderStatus.CANCELLED),
    ).resolves.toMatchObject({ status: OrderStatus.CANCELLED });
    expect(mockTransaction.product.updateMany).toHaveBeenCalledWith({
      where: { id: 'product-1' },
      data: { stock: { increment: 2 } },
    });
  });

  it('rejects an unknown order status for staff updates', async () => {
    await expect(
      ordersService.updateStatusForStaff('order-1', 'UNKNOWN' as OrderStatus),
    ).rejects.toThrow(BadRequestException);
    expect(mockTransaction.order.findUnique).not.toHaveBeenCalled();
  });
});
