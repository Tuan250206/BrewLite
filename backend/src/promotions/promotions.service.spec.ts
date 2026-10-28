import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma.service';
import { CreatePromotionDto } from './dto/create-promotion.dto';
import { UpdatePromotionDto } from './dto/update-promotion.dto';
import { PromotionsService } from './promotions.service';

describe('PromotionsService', () => {
  let service: PromotionsService;
  const prisma = {
    promotion: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PromotionsService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = module.get(PromotionsService);
  });

  it('lists only currently valid promotions', async () => {
    const now = new Date('2026-10-20T12:00:00.000Z');
    const activePromotions = [{ code: 'BREW10', minimumOrderAmount: 80000 }];
    prisma.promotion.findMany.mockResolvedValue(activePromotions);

    await expect(service.findActive(now)).resolves.toBe(activePromotions);

    expect(prisma.promotion.findMany).toHaveBeenCalledWith({
      where: {
        isActive: true,
        startsAt: { lte: now },
        expiresAt: { gte: now },
      },
      orderBy: { discountPercent: 'desc' },
      select: {
        id: true,
        code: true,
        description: true,
        discountPercent: true,
        minimumOrderAmount: true,
        startsAt: true,
        expiresAt: true,
      },
    });
  });

  it('normalizes promotion codes and stores the date range', async () => {
    prisma.promotion.findUnique.mockResolvedValue(null);
    prisma.promotion.create.mockImplementation(({ data }) =>
      Promise.resolve(data),
    );

    const result = await service.create({
      code: ' brew10 ',
      description: 'Giảm giá',
      discountPercent: 10,
      startsAt: '2026-10-20T00:00:00.000Z',
      expiresAt: '2026-11-20T00:00:00.000Z',
    });

    expect(result.code).toBe('BREW10');
    expect(result.startsAt).toEqual(new Date('2026-10-20T00:00:00.000Z'));
    expect(prisma.promotion.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ code: 'BREW10' }),
    });
    expect(prisma.promotion.create).toHaveBeenCalledWith({
      data: expect.not.objectContaining({
        minimumOrderAmount: expect.anything(),
      }),
    });
  });

  it('stores a supplied minimum order amount', async () => {
    prisma.promotion.findUnique.mockResolvedValue(null);
    prisma.promotion.create.mockImplementation(({ data }) =>
      Promise.resolve(data),
    );

    await service.create({
      code: 'BREW10',
      description: 'Giảm giá',
      discountPercent: 10,
      minimumOrderAmount: 80000,
      startsAt: '2026-10-20T00:00:00.000Z',
      expiresAt: '2026-11-20T00:00:00.000Z',
    });

    expect(prisma.promotion.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ minimumOrderAmount: 80000 }),
    });
  });

  it('updates the minimum order amount', async () => {
    prisma.promotion.findUnique.mockResolvedValue({
      id: 'promotion-1',
      code: 'BREW10',
      startsAt: new Date('2026-10-20T00:00:00.000Z'),
      expiresAt: new Date('2026-11-20T00:00:00.000Z'),
    });
    prisma.promotion.update.mockResolvedValue({
      id: 'promotion-1',
      minimumOrderAmount: 80000,
    });

    await service.update(
      'promotion-1',
      plainToInstance(UpdatePromotionDto, { minimumOrderAmount: 80000 }),
    );

    expect(prisma.promotion.update).toHaveBeenCalledWith({
      where: { id: 'promotion-1' },
      data: { minimumOrderAmount: 80000 },
    });
  });

  it('accepts an omitted minimum order amount', async () => {
    const dto = plainToInstance(CreatePromotionDto, {
      code: 'BREW10',
      description: 'Giảm giá',
      discountPercent: 10,
      startsAt: '2026-10-20T00:00:00.000Z',
      expiresAt: '2026-11-20T00:00:00.000Z',
    });

    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it.each([-1, 80000.5, '80000'])(
    'rejects invalid minimum order amount %p',
    async (minimumOrderAmount) => {
      const dto = plainToInstance(CreatePromotionDto, {
        code: 'BREW10',
        description: 'Giảm giá',
        discountPercent: 10,
        minimumOrderAmount,
        startsAt: '2026-10-20T00:00:00.000Z',
        expiresAt: '2026-11-20T00:00:00.000Z',
      });

      const errors = await validate(dto);

      expect(errors.find((error) => error.property === 'minimumOrderAmount'))
        .toBeDefined();
    },
  );

  it('accepts a valid minimum order amount', async () => {
    const dto = plainToInstance(CreatePromotionDto, {
      code: 'BREW10',
      description: 'Giảm giá',
      discountPercent: 10,
      minimumOrderAmount: 80000,
      startsAt: '2026-10-20T00:00:00.000Z',
      expiresAt: '2026-11-20T00:00:00.000Z',
    });

    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('rejects duplicate codes', async () => {
    prisma.promotion.findUnique.mockResolvedValue({ id: 'existing' });

    await expect(
      service.create({
        code: 'brew10',
        description: 'Giảm giá',
        discountPercent: 10,
        startsAt: '2026-10-20T00:00:00.000Z',
        expiresAt: '2026-11-20T00:00:00.000Z',
      }),
    ).rejects.toThrow(ConflictException);
    expect(prisma.promotion.create).not.toHaveBeenCalled();
  });

  it('rejects invalid date ranges', async () => {
    await expect(
      service.create({
        code: 'BREW10',
        description: 'Giảm giá',
        discountPercent: 10,
        startsAt: '2026-11-20T00:00:00.000Z',
        expiresAt: '2026-10-20T00:00:00.000Z',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.promotion.create).not.toHaveBeenCalled();
  });

  it('returns not found when updating a missing promotion', async () => {
    prisma.promotion.findUnique.mockResolvedValue(null);

    await expect(service.update('missing', { isActive: false })).rejects.toThrow(
      NotFoundException,
    );
  });

  it('deletes an existing promotion', async () => {
    prisma.promotion.findUnique.mockResolvedValue({ id: 'promotion-1' });
    prisma.promotion.delete.mockResolvedValue({ id: 'promotion-1' });

    await expect(service.remove('promotion-1')).resolves.toEqual({
      id: 'promotion-1',
    });
    expect(prisma.promotion.delete).toHaveBeenCalledWith({
      where: { id: 'promotion-1' },
    });
  });
});
