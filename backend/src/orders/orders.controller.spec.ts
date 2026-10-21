import { GUARDS_METADATA } from '@nestjs/common/constants';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { StaffAuthGuard } from '../auth/staff-auth.guard';
import { OrderStatus } from './order-status.enum';
import { OrdersController } from './orders.controller';

describe('OrdersController status route', () => {
  it('requires JWT authentication and staff authorization', () => {
    const classGuards = Reflect.getMetadata(
      GUARDS_METADATA,
      OrdersController,
    ) as Function[];
    const methodGuards = Reflect.getMetadata(
      GUARDS_METADATA,
      OrdersController.prototype.updateStatus,
    ) as Function[];

    expect(classGuards).toContain(JwtAuthGuard);
    expect(methodGuards).toContain(StaffAuthGuard);
  });

  it('keeps customer cancellation behind JWT without the staff-only guard', () => {
    const methodGuards = Reflect.getMetadata(
      GUARDS_METADATA,
      OrdersController.prototype.cancel,
    ) as Function[] | undefined;

    expect(methodGuards ?? []).not.toContain(StaffAuthGuard);
  });

  it('delegates a customer order status update to the service by order id', async () => {
    const result = { id: 'customer-order', status: OrderStatus.PREPARING };
    const ordersService = {
      updateStatus: jest.fn().mockResolvedValue(result),
    };
    const controller = new OrdersController(ordersService as never);

    await expect(
      controller.updateStatus('customer-order', OrderStatus.PREPARING),
    ).resolves.toBe(result);
    expect(ordersService.updateStatus).toHaveBeenCalledWith(
      'customer-order',
      OrderStatus.PREPARING,
    );
  });
});
