import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { InventoryService } from '../inventory/inventory.service';
import { OrderStatus } from '../orders/order-status.enum';
import { Prisma } from '@prisma/client';

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventoryService: InventoryService,
  ) {}

  async processPayment(
    userId: string,
    dto: CreatePaymentDto,
    idempotencyKey: string,
  ) {
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const existingPayment = await transaction.payment.findUnique({
          where: { idempotencyKey },
          include: {
            order: { select: { id: true, status: true, userId: true } },
          },
        });

        if (existingPayment) {
          return this.replayExistingPayment(existingPayment, userId, dto);
        }

        const order = await transaction.order.findFirst({
          where: { id: dto.orderId, userId },
          select: {
            id: true,
            status: true,
            total: true,
            items: {
              select: {
                productId: true,
                qty: true,
              },
            },
          },
        });

        if (!order) {
          throw new NotFoundException('Không tìm thấy đơn hàng cần thanh toán');
        }

        if (order.status !== OrderStatus.PENDING) {
          throw new BadRequestException(
            `Không thể thanh toán cho đơn hàng có trạng thái hiện tại là ${order.status}`,
          );
        }

        const nextStatus = dto.simulateFail
          ? OrderStatus.PAYMENT_FAILED
          : OrderStatus.PAID;
        const result = await transaction.order.updateMany({
          where: { id: order.id, userId, status: OrderStatus.PENDING },
          data: { status: nextStatus },
        });

        if (result.count !== 1) {
          throw new ConflictException(
            'Đơn hàng vừa được xử lý bởi yêu cầu khác',
          );
        }

        if (!dto.simulateFail) {
          await this.inventoryService.reserveStockInTransaction(
            transaction,
            order.items,
          );
        }

        const payment = await transaction.payment.create({
          data: {
            orderId: order.id,
            idempotencyKey,
            amount: order.total,
            method: dto.method,
          },
        });

        return {
          success: !dto.simulateFail,
          message: dto.simulateFail
            ? 'Thanh toán không thành công. Giao dịch bị từ chối.'
            : 'Thanh toán đơn hàng thành công',
          orderId: order.id,
          paymentId: payment.id,
          status: nextStatus,
        };
      });
    } catch (error) {
      const isUniqueKeyConflict =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002';
      if (!isUniqueKeyConflict && !(error instanceof ConflictException)) {
        throw error;
      }

      const existingPayment = await this.prisma.payment.findUnique({
        where: { idempotencyKey },
        include: {
          order: { select: { id: true, status: true, userId: true } },
        },
      });

      if (existingPayment) {
        return this.replayExistingPayment(existingPayment, userId, dto);
      }

      if (isUniqueKeyConflict) {
        throw new ConflictException(
          'Idempotency-Key đã được sử dụng cho một yêu cầu thanh toán khác',
        );
      }

      throw error;
    }
  }

  private replayExistingPayment(
    payment: {
      id: string;
      orderId: string;
      method: string;
      order: { id: string; status: string; userId: string | null };
    },
    userId: string,
    dto: CreatePaymentDto,
  ) {
    if (payment.order.userId !== userId) {
      throw new NotFoundException('Không tìm thấy đơn hàng cần thanh toán');
    }

    if (payment.orderId !== dto.orderId || payment.method !== dto.method) {
      throw new ConflictException(
        'Idempotency-Key đã được sử dụng với thông tin thanh toán khác',
      );
    }

    const failed = payment.order.status === OrderStatus.PAYMENT_FAILED;

    return {
      success: !failed,
      message: failed
        ? 'Thanh toán không thành công. Giao dịch bị từ chối.'
        : 'Thanh toán đơn hàng thành công',
      orderId: payment.orderId,
      paymentId: payment.id,
      status: payment.order.status,
    };
  }
}
