import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { Role } from '../../generated/prisma/enums';
import { JwtStrategy } from './jwt.strategy';

const NOW = new Date('2026-01-02T03:04:05.000Z');

describe('JwtStrategy', () => {
  const prismaMock = { user: { findUnique: jest.fn() } };
  const config = { getOrThrow: () => 'test-secret' };
  let strategy: JwtStrategy;

  beforeEach(() => {
    jest.clearAllMocks();
    strategy = new JwtStrategy(
      config as unknown as ConfigService,
      prismaMock as unknown as PrismaService,
    );
  });

  it('req.user có role đọc từ database', async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: 9,
      email: 'admin@gmail.com',
      name: 'Admin',
      avatarUrl: null,
      role: Role.ADMIN,
      createdAt: NOW,
      resetVersion: 0,
      deletedAt: null,
    });

    const user = await strategy.validate({ sub: 9, rv: 0 });

    expect(user).toEqual({
      id: 9,
      email: 'admin@gmail.com',
      name: 'Admin',
      avatarUrl: null,
      role: Role.ADMIN,
      createdAt: NOW,
    });
  });

  it('tài khoản đã xoá thì 401', async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: 9,
      role: Role.USER,
      resetVersion: 0,
      deletedAt: NOW,
    });

    await expect(strategy.validate({ sub: 9 })).rejects.toThrow(
      UnauthorizedException,
    );
  });
});
