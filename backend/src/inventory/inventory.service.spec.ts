import { ConflictException, NotFoundException } from '@nestjs/common';
import { InventoryService } from './inventory.service';

describe('InventoryService.restoreStockInTransaction', () => {
  const prisma = { $transaction: jest.fn() };
  const inventoryService = new InventoryService(prisma as never);
  const transaction = {
    product: {
      updateMany: jest.fn(),
      findUnique: jest.fn(),
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    transaction.product.updateMany.mockResolvedValue({ count: 1 });
    transaction.product.findUnique.mockResolvedValue({ id: 'product-1' });
  });

  it('restores aggregated quantities for each product', async () => {
    await expect(
      inventoryService.restoreStockInTransaction(transaction as never, [
        { productId: 'product-1', qty: 2 },
        { productId: 'product-2', qty: 1 },
        { productId: 'product-1', qty: 3 },
      ]),
    ).resolves.toEqual({
      restoredItems: [
        { productId: 'product-1', qty: 5 },
        { productId: 'product-2', qty: 1 },
      ],
    });

    expect(transaction.product.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: 'product-1' },
      data: { stock: { increment: 5 } },
    });
    expect(transaction.product.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: 'product-2' },
      data: { stock: { increment: 1 } },
    });
  });

  it('rejects restoration requests with invalid quantities', async () => {
    await expect(
      inventoryService.restoreStockInTransaction(transaction as never, [
        { productId: 'product-1', qty: 0 },
      ]),
    ).rejects.toThrow();
    expect(transaction.product.updateMany).not.toHaveBeenCalled();
  });

  it('reports a missing product rather than silently skipping restoration', async () => {
    transaction.product.updateMany.mockResolvedValue({ count: 0 });
    transaction.product.findUnique.mockResolvedValue(null);

    await expect(
      inventoryService.restoreStockInTransaction(transaction as never, [
        { productId: 'missing-product', qty: 1 },
      ]),
    ).rejects.toThrow(NotFoundException);
  });

  it('reports a failed stock update for an existing product', async () => {
    transaction.product.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      inventoryService.restoreStockInTransaction(transaction as never, [
        { productId: 'product-1', qty: 1 },
      ]),
    ).rejects.toThrow(ConflictException);
  });

  it('does not start its own transaction', async () => {
    await inventoryService.restoreStockInTransaction(transaction as never, [
      { productId: 'product-1', qty: 1 },
    ]);

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
