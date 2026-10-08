import { BadRequestException } from '@nestjs/common';
import { assertTransition, canTransition } from './order-state-machine';
import { OrderStatus } from './order-status.enum';

describe('Order state machine', () => {
  it('allows the successful order flow', () => {
    expect(() => {
      assertTransition(OrderStatus.PENDING, OrderStatus.PAID);
      assertTransition(OrderStatus.PAID, OrderStatus.PREPARING);
      assertTransition(OrderStatus.PREPARING, OrderStatus.READY);
      assertTransition(OrderStatus.READY, OrderStatus.COMPLETED);
    }).not.toThrow();
  });

  it('allows payment failure retry and cancellation', () => {
    expect(canTransition(OrderStatus.PENDING, OrderStatus.PAYMENT_FAILED)).toBe(
      true,
    );
    expect(canTransition(OrderStatus.PAYMENT_FAILED, OrderStatus.PENDING)).toBe(
      true,
    );
    expect(
      canTransition(OrderStatus.PAYMENT_FAILED, OrderStatus.CANCELLED),
    ).toBe(true);
  });

  it.each([
    [OrderStatus.PENDING, OrderStatus.COMPLETED],
    [OrderStatus.PAID, OrderStatus.READY],
    [OrderStatus.COMPLETED, OrderStatus.PENDING],
    [OrderStatus.CANCELLED, OrderStatus.PENDING],
  ])('rejects %s -> %s', (from, to) => {
    expect(() => assertTransition(from, to)).toThrow(BadRequestException);
  });
});
