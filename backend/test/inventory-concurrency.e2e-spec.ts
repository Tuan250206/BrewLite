import { randomUUID } from 'node:crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { InventoryModule } from '../src/inventory/inventory.module';
import { InventoryService } from '../src/inventory/inventory.service';
import { OrdersModule } from '../src/orders/orders.module';
import { OrdersService } from '../src/orders/orders.service';
import { ProductSize } from '../src/orders/dto/create-order.dto';
import { PrismaModule } from '../src/prisma.module';
import { PrismaService } from '../src/prisma.service';

describe('Inventory concurrency (e2e)', () => {
  let moduleRef: TestingModule;
  let inventoryService: InventoryService;
  let ordersService: OrdersService;
  let prisma: PrismaService;
  let productId: string;
  let userId: string;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule, InventoryModule, OrdersModule],
    }).compile();

    inventoryService = moduleRef.get(InventoryService);
    ordersService = moduleRef.get(OrdersService);
    prisma = moduleRef.get(PrismaService);
  });

  beforeEach(async () => {
    const product = await prisma.product.create({
      data: {
        name: `inventory-test-${randomUUID()}`,
        price: 10000,
        imageUrl: '/test.jpg',
        stock: 1,
      },
    });

    productId = product.id;

    const user = await prisma.user.create({
      data: {
        email: `inventory-test-${randomUUID()}@example.com`,
        passwordHash: 'not-used-in-this-test',
      },
    });
    userId = user.id;
  });

  afterEach(async () => {
    const orders = await prisma.order.findMany({
      where: { userId },
      select: { id: true },
    });
    const orderIds = orders.map((order) => order.id);

    await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.order.deleteMany({ where: { userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.product.deleteMany({
      where: { id: productId },
    });
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  it('chỉ cho một yêu cầu mua món cuối cùng thành công', async () => {
    const results = await Promise.allSettled([
      inventoryService.reserveStock([{ productId, qty: 1 }]),
      inventoryService.reserveStock([{ productId, qty: 1 }]),
    ]);

    const successfulRequests = results.filter(
      (result) => result.status === 'fulfilled',
    );
    const rejectedRequests = results.filter(
      (result) => result.status === 'rejected',
    );

    expect(successfulRequests).toHaveLength(1);
    expect(rejectedRequests).toHaveLength(1);

    const productAfterRequests = await prisma.product.findUnique({
      where: { id: productId },
    });

    expect(productAfterRequests?.stock).toBe(0);
  });

  it('chỉ tạo một đơn khi hai yêu cầu đặt món cuối cùng chạy đồng thời', async () => {
    const orderRequest = {
      items: [{ productId, size: ProductSize.M, qty: 1 }],
    };

    const results = await Promise.allSettled([
      ordersService.create(userId, orderRequest),
      ordersService.create(userId, orderRequest),
    ]);

    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === 'rejected'),
    ).toHaveLength(1);

    const [productAfterRequests, ordersAfterRequests] = await Promise.all([
      prisma.product.findUnique({ where: { id: productId } }),
      prisma.order.findMany({ where: { userId } }),
    ]);

    expect(productAfterRequests?.stock).toBe(0);
    expect(ordersAfterRequests).toHaveLength(1);
  });
});
