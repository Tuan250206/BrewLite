import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { OrdersService } from './orders.service';

@Injectable()
export class OrderExpiryService {
  private readonly logger = new Logger(OrderExpiryService.name);

  constructor(private readonly ordersService: OrdersService) {}

  /**
   * Mỗi phút (giây thứ 0) quét hai loại đơn cần dọn:
   * - PENDING quá hạn thanh toán (+1 phút ân hạn).
   * - PAYMENT_FAILED quá hạn lưu trữ 24 giờ.
   * `waitForCompletion` bảo đảm lượt trước xong mới chạy lượt sau.
   */
  @Cron(CronExpression.EVERY_MINUTE, {
    name: 'expire-pending-orders',
    waitForCompletion: true,
  })
  async expirePendingOrders() {
    await this.cancelExpired(
      'đơn quá hạn thanh toán',
      () => this.ordersService.findExpiredPendingOrders(),
      (orderId) => this.ordersService.expirePendingOrder(orderId),
    );
    await this.cancelExpired(
      'đơn thanh toán thất bại quá hạn lưu trữ',
      () => this.ordersService.findStaleFailedOrders(),
      (orderId) => this.ordersService.expireStaleFailedOrder(orderId),
    );
  }

  private async cancelExpired(
    label: string,
    findCandidates: () => Promise<Array<{ id: string }>>,
    cancel: (orderId: string) => Promise<unknown>,
  ) {
    let candidates: Array<{ id: string }>;
    try {
      candidates = await findCandidates();
    } catch (error) {
      this.logger.error(`Không đọc được danh sách ${label}`, error as Error);
      return;
    }

    for (const order of candidates) {
      try {
        await cancel(order.id);
        this.logger.log(`Tự hủy ${label}: ${order.id}`);
      } catch {
        // Đơn vừa được thanh toán hoặc hủy bởi request khác → bỏ qua.
      }
    }
  }
}