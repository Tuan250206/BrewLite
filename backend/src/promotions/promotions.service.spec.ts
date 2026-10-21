import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma.service';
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
    prisma.promotion.findMany.mockResolvedValue([]);

    await service.findActive(now);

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
