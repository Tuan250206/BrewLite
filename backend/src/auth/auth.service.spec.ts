import { Test, TestingModule } from '@nestjs/testing';
import { AuthService } from './auth.service';
import { PrismaService } from '../prisma.service';
import { JwtService } from '@nestjs/jwt';
import {
  ConflictException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';

describe('AuthService', () => {
  let authService: AuthService;
  let prismaService: any;

  // Giả lập dữ liệu trả về từ DB
  const mockUser = {
    id: 'user-uuid-123',
    email: 'customer@example.com',
    passwordHash: '$2b$10$hashedpasswordstring',
    role: 'CUSTOMER',
    loyaltyPoints: 0,
    createdAt: new Date(),
  };

  const mockPrismaService = {
    user: {
      findUnique: jest.fn(),
      create: jest.fn(),
    },
  };

  const mockJwtService = {
    signAsync: jest.fn().mockResolvedValue('mock-jwt-token'),
  };

  let hashedPassword: string;

  beforeAll(async () => {
    hashedPassword = await bcrypt.hash('password123', 4);
  });

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
        {
          provide: JwtService,
          useValue: mockJwtService,
        },
      ],
    }).compile();

    authService = module.get<AuthService>(AuthService);
    prismaService = module.get<PrismaService>(PrismaService);

    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(authService).toBeDefined();
  });

  describe('register', () => {
    it('Đăng ký tài khoản mới thành công (mật khẩu đã băm)', async () => {
      // Mock: không tìm thấy user trùng email
      prismaService.user.findUnique.mockResolvedValue(null);

      prismaService.user.create.mockResolvedValue({
        id: 'new-user-id',
        email: 'newuser@example.com',
        loyaltyPoints: 0,
        role: 'CUSTOMER',
      });

      const result = await authService.register({
        email: 'newuser@example.com',
        password: 'password123',
      });

      expect(prismaService.user.findUnique).toHaveBeenCalledWith({
        where: { email: 'newuser@example.com' },
      });
      expect(prismaService.user.create).toHaveBeenCalled();
      const createdData = prismaService.user.create.mock.calls[0][0].data;
      expect(createdData.passwordHash).not.toBe('password123');
      await expect(
        bcrypt.compare('password123', createdData.passwordHash),
      ).resolves.toBe(true);
      expect(result).toBeDefined();
    });

    it('Đăng ký lỗi khi email bị trùng (ném ra ConflictException/BadRequest)', async () => {
      // Mock: đã tồn tại email trong DB
      prismaService.user.findUnique.mockResolvedValue(mockUser);

      await expect(
        authService.register({
          email: 'customer@example.com',
          password: 'password123',
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('login', () => {
    it('Đăng nhập thành công trả về accessToken và object user', async () => {
      prismaService.user.findUnique.mockResolvedValue({
        ...mockUser,
        passwordHash: hashedPassword,
      });

      const result = await authService.login({
        email: 'customer@example.com',
        password: 'password123',
      });

      expect(result).toHaveProperty('accessToken', 'mock-jwt-token');
      expect(result).toHaveProperty('user');
      expect(result.user.email).toBe('customer@example.com');
      expect(result.user.loyaltyPoints).toBe(0);
      expect(result.user.role).toBe('CUSTOMER');
      expect(mockJwtService.signAsync).toHaveBeenCalledWith({
        sub: mockUser.id,
        email: mockUser.email,
        role: 'CUSTOMER',
      });
    });

    it('includes the staff role in the login response and JWT', async () => {
      prismaService.user.findUnique.mockResolvedValue({
        ...mockUser,
        email: 'staff@example.com',
        role: 'STAFF',
        passwordHash: hashedPassword,
      });

      const result = await authService.login({
        email: 'staff@example.com',
        password: 'password123',
      });

      expect(result.user.role).toBe('STAFF');
      expect(mockJwtService.signAsync).toHaveBeenCalledWith({
        sub: mockUser.id,
        email: 'staff@example.com',
        role: 'STAFF',
      });
    });

    it('Đăng nhập thất bại khi sai mật khẩu (ném ra UnauthorizedException)', async () => {
      prismaService.user.findUnique.mockResolvedValue({
        ...mockUser,
        passwordHash: hashedPassword,
      });

      await expect(
        authService.login({
          email: 'customer@example.com',
          password: 'wrongpassword',
        }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('Đăng nhập thất bại khi email không tồn tại', async () => {
      prismaService.user.findUnique.mockResolvedValue(null);

      await expect(
        authService.login({
          email: 'notfound@example.com',
          password: 'password123',
        }),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('getLoyaltyPoints', () => {
    it('returns the authenticated user current loyalty points', async () => {
      prismaService.user.findUnique.mockResolvedValue({ loyaltyPoints: 100 });

      await expect(
        authService.getLoyaltyPoints(mockUser.id),
      ).resolves.toEqual({ loyaltyPoints: 100 });
      expect(prismaService.user.findUnique).toHaveBeenCalledWith({
        where: { id: mockUser.id },
        select: { loyaltyPoints: true },
      });
    });

    it('rejects when the user account no longer exists', async () => {
      prismaService.user.findUnique.mockResolvedValue(null);

      await expect(
        authService.getLoyaltyPoints(mockUser.id),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
