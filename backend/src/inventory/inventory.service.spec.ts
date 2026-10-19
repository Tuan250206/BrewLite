import{
    BadRequestException,
    ConflictException,
    NotFoundException,
} from '@nestjs/common';

import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma.service';
import { InventoryService } from './inventory.service';

describe('InventoryService', () =>{
    let inventoryService: InventoryService;
    const mockTransaction = {
        product: {
            updateMany: jest.fn(),
            findUnique: jest.fn(),
        },
    };

    const mockPrismaService = {
        $transaction: jest.fn(),
    }

    beforeEach(async () => {
        const module: TestingModule = await
        Test.createTestingModule({
            providers:[
                InventoryService,
                {
                    provide: PrismaService,
                    useValue: mockPrismaService,
                },
            ],
        }).compile();
        inventoryService = module.get<InventoryService>(InventoryService);
        jest.clearAllMocks();

        mockPrismaService.$transaction.mockImplementation(async (callback: (transaction: typeof mockTransaction) => unknown) =>
        callback(mockTransaction),
        );
    });

    it('trừ kho khi sản phẩm còn đủ số lượng', async () => {
    mockTransaction.product.updateMany.mockResolvedValue({count:1});
    const result = await inventoryService.reserveStock([{productId: 'product-1', qty:2},])
    expect(mockTransaction.product.updateMany).toHaveBeenCalledWith({
            where: { 
                id: 'product-1',
                stock:{gte: 2},
            },
            data:{
                stock: {decrement: 2},
            },
        });
        expect(result.reservedItems).toEqual([
            {productId: 'product-1',qty: 2},
        ]);
    });
    it('báo lỗi nếu tồn kho không đủ',async() => {
        mockTransaction.product.updateMany.mockResolvedValue({ count : 0});
        mockTransaction.product.findUnique.mockResolvedValue({ id: 'product-1'});

            await expect(
                inventoryService.reserveStock([
                    {productId: 'product-1', qty: 2},
                ]),
            ).rejects.toThrow(ConflictException);
    });
    it ('báo lỗi nếu không tìm thấy sản phẩm', async () => {
        mockTransaction.product.updateMany.mockResolvedValue({ count: 0});
        mockTransaction.product.findUnique.mockResolvedValue(null);

        await expect(
            inventoryService.reserveStock([
                {productId: 'missing-product', qty: 1},
            ]),
        ).rejects.toThrow(NotFoundException);
    });

    it('từ chối số lượng bằng 0', async () => {
        await expect(
            inventoryService.reserveStock([
                { productId :'product-1', qty : 0},
            ]),
        ).rejects.toThrow(BadRequestException);
    });
});