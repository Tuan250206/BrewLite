import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { CreatePromotionDto } from './dto/create-promotion.dto';
import { UpdatePromotionDto } from './dto/update-promotion.dto';

@Injectable()
export class PromotionsService {
  constructor(private readonly prisma: PrismaService) {}

  findAll() {
    return this.prisma.promotion.findMany({
      orderBy: { createdAt: 'desc' },
    });
  }

  findActive(now = new Date()) {
    return this.prisma.promotion.findMany({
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
  }

  async create(dto: CreatePromotionDto) {
    const code = dto.code.trim().toUpperCase();
    this.assertDateRange(dto.startsAt, dto.expiresAt);

    if (await this.prisma.promotion.findUnique({ where: { code } })) {
      throw new ConflictException('Promotion code already exists');
    }

    return this.prisma.promotion.create({
      data: {
        ...dto,
        code,
        startsAt: new Date(dto.startsAt),
        expiresAt: new Date(dto.expiresAt),
      },
    });
  }

  async update(id: string, dto: UpdatePromotionDto) {
    const existing = await this.prisma.promotion.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Promotion not found');
    }

    const startsAt = dto.startsAt ?? existing.startsAt.toISOString();
    const expiresAt = dto.expiresAt ?? existing.expiresAt.toISOString();
    this.assertDateRange(startsAt, expiresAt);

    const code = dto.code?.trim().toUpperCase();
    if (code && code !== existing.code) {
      const duplicate = await this.prisma.promotion.findUnique({
        where: { code },
      });
      if (duplicate) {
        throw new ConflictException('Promotion code already exists');
      }
    }

    return this.prisma.promotion.update({
      where: { id },
      data: {
        ...dto,
        ...(code ? { code } : {}),
        ...(dto.startsAt ? { startsAt: new Date(dto.startsAt) } : {}),
        ...(dto.expiresAt ? { expiresAt: new Date(dto.expiresAt) } : {}),
      },
    });
  }

  async remove(id: string) {
    const existing = await this.prisma.promotion.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Promotion not found');
    }
    return this.prisma.promotion.delete({ where: { id } });
  }

  private assertDateRange(startsAt: string, expiresAt: string) {
    if (new Date(expiresAt).getTime() <= new Date(startsAt).getTime()) {
      throw new BadRequestException(
        'Promotion expiry must be after its start date',
      );
    }
  }
}
