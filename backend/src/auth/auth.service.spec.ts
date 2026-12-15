// bcryptjs được mock: kết quả compare do từng test quyết định, hash trả chuỗi
// "hashed:<giá trị>" để kiểm tra được service lưu bản băm chứ không lưu bản gốc.
jest.mock('bcryptjs', () => ({ hash: jest.fn(), compare: jest.fn() }));

import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { compare, hash } from 'bcryptjs';
import { Role } from '../generated/prisma/enums';
import { MailerService } from '../mailer/mailer.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';

// Thời gian được cố định bằng fake timers để mọi phép tính hạn OTP và cửa sổ
// 15 phút luôn cho cùng kết quả. setImmediate/nextTick vẫn chạy thật để các
// promise của NestJS không bị treo.
const NOW = new Date('2026-03-10T08:00:00.000Z');
const MINUTE = 60 * 1000;

const hashMock = hash as unknown as jest.Mock;
const compareMock = compare as unknown as jest.Mock;

const prismaMock = {
  user: {
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  passwordResetOtp: {
    findMany: jest.fn(),
    create: jest.fn(),
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    updateMany: jest.fn(),
  },
};
const jwtMock = { signAsync: jest.fn(), verifyAsync: jest.fn() };
const configMock = { get: jest.fn() };
const mailerMock = { sendOtpEmail: jest.fn() };

const PUBLIC_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  avatarUrl: true,
  role: true,
  createdAt: true,
};

function userRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 7,
    email: 'an@gmail.com',
    passwordHash: 'hashed:Matkhau123',
    resetVersion: 2,
    name: 'An',
    avatarUrl: null,
    role: Role.USER,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    deletedAt: null,
    ...overrides,
  };
}

function otpRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 30,
    userId: 7,
    otpHash: 'hashed:123456',
    expiresAt: new Date(NOW.getTime() + 5 * MINUTE),
    attempts: 0,
    consumedAt: null,
    createdAt: new Date(NOW.getTime() - 5 * MINUTE),
    ...overrides,
  };
}

// Lấy mã "code" trong body lỗi 400 của luồng OTP (OTP_EXPIRED, OTP_LOCKED, OTP_WRONG).
async function otpErrorOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as BadRequestException).getResponse() as {
      code: string;
      message: string;
    };
  }
  throw new Error('Mong đợi BadRequestException nhưng không có lỗi');
}

describe('AuthService', () => {
  let service: AuthService;
  let warnSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;

  beforeEach(async () => {
    jest.resetAllMocks();
    hashMock.mockImplementation(async (value: string) => `hashed:${value}`);
    configMock.get.mockImplementation((key: string) =>
      key === 'RESET_TOKEN_SECRET' ? 'reset-secret' : undefined,
    );
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    // Tạo service mới cho mỗi test: bộ đếm xin OTP trong bộ nhớ không bị dùng lại.
    const moduleRef = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: JwtService, useValue: jwtMock },
        { provide: ConfigService, useValue: configMock },
        { provide: MailerService, useValue: mailerMock },
      ],
    }).compile();
    service = moduleRef.get(AuthService);

    jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate'] });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('register (UC-01)', () => {
    const dto = { email: 'an@gmail.com', password: 'Matkhau123', name: 'An' };

    it('lưu bản băm của mật khẩu và chỉ trả các cột công khai', async () => {
      // Arrange
      prismaMock.user.findUnique.mockResolvedValue(null);
      const created = { id: 7, email: dto.email, name: 'An', avatarUrl: null, role: Role.USER };
      prismaMock.user.create.mockResolvedValue(created);

      // Act
      const result = await service.register(dto);

      // Assert
      expect(hashMock).toHaveBeenCalledWith('Matkhau123', 10);
      expect(prismaMock.user.create).toHaveBeenCalledWith({
        data: { email: 'an@gmail.com', passwordHash: 'hashed:Matkhau123', name: 'An' },
        select: PUBLIC_USER_SELECT,
      });
      expect(result).toBe(created);
    });

    it('không gửi name thì lưu name = null', async () => {
      // Arrange
      prismaMock.user.findUnique.mockResolvedValue(null);
      prismaMock.user.create.mockResolvedValue({ id: 7 });

      // Act
      await service.register({ email: dto.email, password: dto.password });

      // Assert
      expect(prismaMock.user.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ name: null }) }),
      );
    });

    it('email đã tồn tại thì 409, không băm mật khẩu và không tạo tài khoản', async () => {
      // Arrange
      prismaMock.user.findUnique.mockResolvedValue({ id: 1 });

      // Act + Assert
      await expect(service.register(dto)).rejects.toThrow(ConflictException);
      expect(hashMock).not.toHaveBeenCalled();
      expect(prismaMock.user.create).not.toHaveBeenCalled();
    });

    it('hai request đăng ký cùng lúc (Prisma báo P2002) thì cũng trả 409', async () => {
      // Arrange
      prismaMock.user.findUnique.mockResolvedValue(null);
      prismaMock.user.create.mockRejectedValue({ code: 'P2002' });

      // Act + Assert
      await expect(service.register(dto)).rejects.toThrow(ConflictException);
    });

    it('lỗi database khác thì ném lại nguyên lỗi, không đổi thành 409', async () => {
      // Arrange
      prismaMock.user.findUnique.mockResolvedValue(null);
      const dbError = new Error('Mất kết nối database');
      prismaMock.user.create.mockRejectedValue(dbError);

      // Act + Assert
      await expect(service.register(dto)).rejects.toBe(dbError);
    });
  });

  describe('login (UC-02)', () => {
    const dto = { email: 'an@gmail.com', password: 'Matkhau123' };

    it('đúng mật khẩu thì ký JWT { sub, rv } và trả thông tin công khai kèm role', async () => {
      // Arrange
      prismaMock.user.findUnique.mockResolvedValue(userRow({ role: Role.ADMIN }));
      compareMock.mockResolvedValue(true);
      jwtMock.signAsync.mockResolvedValue('jwt-token');

      // Act
      const result = await service.login(dto);

      // Assert
      expect(compareMock).toHaveBeenCalledWith('Matkhau123', 'hashed:Matkhau123');
      expect(jwtMock.signAsync).toHaveBeenCalledWith({ sub: 7, rv: 2 });
      expect(result).toEqual({
        accessToken: 'jwt-token',
        user: { id: 7, email: 'an@gmail.com', name: 'An', avatarUrl: null, role: Role.ADMIN },
      });
      expect(result.user).not.toHaveProperty('passwordHash');
    });

    it('sai mật khẩu thì 401 và không ký token', async () => {
      // Arrange
      prismaMock.user.findUnique.mockResolvedValue(userRow());
      compareMock.mockResolvedValue(false);

      // Act + Assert
      await expect(service.login(dto)).rejects.toThrow(UnauthorizedException);
      expect(jwtMock.signAsync).not.toHaveBeenCalled();
    });

    it('email không tồn tại thì 401, vẫn so mật khẩu với mã băm giả để thời gian phản hồi như nhau', async () => {
      // Arrange
      prismaMock.user.findUnique.mockResolvedValue(null);
      compareMock.mockResolvedValue(false);

      // Act + Assert
      await expect(service.login(dto)).rejects.toThrow('Email hoặc mật khẩu không đúng');
      expect(compareMock).toHaveBeenCalledWith('Matkhau123', expect.stringMatching(/^\$2b\$10\$/));
      expect(jwtMock.signAsync).not.toHaveBeenCalled();
    });

    it('tài khoản đã xoá thì 401 dù mật khẩu đúng (so với mã băm giả, không dùng hash thật)', async () => {
      // Arrange
      prismaMock.user.findUnique.mockResolvedValue(userRow({ deletedAt: NOW }));
      compareMock.mockResolvedValue(true);

      // Act + Assert
      await expect(service.login(dto)).rejects.toThrow(UnauthorizedException);
      expect(compareMock).not.toHaveBeenCalledWith('Matkhau123', 'hashed:Matkhau123');
      expect(jwtMock.signAsync).not.toHaveBeenCalled();
    });
  });

  describe('updateProfile (UC-04)', () => {
    it('không gửi name lẫn avatarUrl thì 400 và không cập nhật', async () => {
      // Act + Assert
      await expect(service.updateProfile(7, {})).rejects.toThrow(BadRequestException);
      expect(prismaMock.user.update).not.toHaveBeenCalled();
    });

    it('chỉ gửi name thì chỉ đổi tên, avatarUrl để undefined (Prisma giữ nguyên)', async () => {
      // Arrange
      const updated = { id: 7, name: 'Bình' };
      prismaMock.user.update.mockResolvedValue(updated);

      // Act
      const result = await service.updateProfile(7, { name: 'Bình' });

      // Assert
      expect(prismaMock.user.update).toHaveBeenCalledWith({
        where: { id: 7 },
        data: { name: 'Bình', avatarUrl: undefined },
        select: PUBLIC_USER_SELECT,
      });
      expect(result).toBe(updated);
    });

    it('gửi avatarUrl = null là xoá ảnh (null được truyền xuống DB)', async () => {
      // Arrange
      prismaMock.user.update.mockResolvedValue({ id: 7 });

      // Act
      await service.updateProfile(7, { avatarUrl: null });

      // Assert
      expect(prismaMock.user.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { name: undefined, avatarUrl: null } }),
      );
    });
  });

  describe('forgotPassword (UC-03)', () => {
    const neutral = { message: 'Nếu email tồn tại, mã xác nhận đã được gửi' };

    it.each([
      ['không tồn tại', null],
      ['đã bị xoá', userRow({ deletedAt: NOW })],
    ])('email %s thì vẫn trả câu trung tính, không tạo OTP, không gửi mail', async (_label, user) => {
      // Arrange
      prismaMock.user.findUnique.mockResolvedValue(user);

      // Act
      const result = await service.forgotPassword({ email: 'an@gmail.com' });

      // Assert
      expect(result).toEqual(neutral);
      expect(prismaMock.passwordResetOtp.create).not.toHaveBeenCalled();
      expect(mailerMock.sendOtpEmail).not.toHaveBeenCalled();
    });

    it('tạo OTP 6 chữ số, lưu bản băm, hạn 10 phút và gửi đúng mã qua email', async () => {
      // Arrange
      prismaMock.user.findUnique.mockResolvedValue(userRow());
      prismaMock.passwordResetOtp.findMany.mockResolvedValue([]);
      mailerMock.sendOtpEmail.mockResolvedValue(undefined);

      // Act
      const result = await service.forgotPassword({ email: 'an@gmail.com' });

      // Assert
      expect(result).toEqual(neutral);
      expect(prismaMock.passwordResetOtp.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: 7, createdAt: { gte: new Date(NOW.getTime() - 15 * MINUTE) } },
        }),
      );
      const [to, otp, minutes] = mailerMock.sendOtpEmail.mock.calls[0] as [string, string, number];
      expect(to).toBe('an@gmail.com');
      expect(otp).toMatch(/^\d{6}$/);
      expect(minutes).toBe(10);
      expect(prismaMock.passwordResetOtp.create).toHaveBeenCalledWith({
        data: {
          userId: 7,
          otpHash: `hashed:${otp}`,
          expiresAt: new Date(NOW.getTime() + 10 * MINUTE),
        },
      });
    });

    it('đã xin 2 lần trong 15 phút thì lần thứ 3 vẫn được tạo OTP (biên dưới giới hạn)', async () => {
      // Arrange
      prismaMock.user.findUnique.mockResolvedValue(userRow());
      prismaMock.passwordResetOtp.findMany.mockResolvedValue([{ createdAt: NOW }, { createdAt: NOW }]);

      // Act
      await service.forgotPassword({ email: 'an@gmail.com' });

      // Assert
      expect(prismaMock.passwordResetOtp.create).toHaveBeenCalledTimes(1);
    });

    it('DB đã có 3 lần xin trong 15 phút thì trả câu trung tính, ghi cảnh báo, không tạo OTP', async () => {
      // Arrange
      prismaMock.user.findUnique.mockResolvedValue(userRow());
      prismaMock.passwordResetOtp.findMany.mockResolvedValue([
        { createdAt: NOW },
        { createdAt: NOW },
        { createdAt: NOW },
      ]);

      // Act
      const result = await service.forgotPassword({ email: 'an@gmail.com' });

      // Assert
      expect(result).toEqual(neutral);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(prismaMock.passwordResetOtp.create).not.toHaveBeenCalled();
      expect(mailerMock.sendOtpEmail).not.toHaveBeenCalled();
    });

    it('gửi email lỗi thì vẫn trả câu trung tính và ghi log lỗi', async () => {
      // Arrange
      prismaMock.user.findUnique.mockResolvedValue(userRow());
      prismaMock.passwordResetOtp.findMany.mockResolvedValue([]);
      mailerMock.sendOtpEmail.mockRejectedValue(new Error('Brevo lỗi'));

      // Act
      const result = await service.forgotPassword({ email: 'an@gmail.com' });

      // Assert
      expect(result).toEqual(neutral);
      expect(prismaMock.passwordResetOtp.create).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalledTimes(1);
    });

    // Bộ đếm trong bộ nhớ: HÀNH VI HIỆN TẠI, NHÓM CHƯA XÁC NHẬN YÊU CẦU.
    // Lần thứ 4 trong 15 phút trả 429 (khác với giới hạn trên DB vốn im lặng trả
    // câu trung tính), và được tính cho cả email không tồn tại.
    describe('giới hạn số lần xin OTP trong bộ nhớ (hành vi hiện tại, chưa được nhóm xác nhận)', () => {
      async function statusOf(promise: Promise<unknown>) {
        try {
          await promise;
          return 'ok';
        } catch (error) {
          expect(error).toBeInstanceOf(HttpException);
          const httpError = error as HttpException;
          expect(httpError.getResponse()).toMatchObject({ code: 'OTP_TOO_MANY_REQUESTS' });
          return httpError.getStatus();
        }
      }

      beforeEach(() => {
        prismaMock.user.findUnique.mockResolvedValue(null);
      });

      it('lần thứ 4 cùng email trong 15 phút thì 429 và không truy vấn DB nữa', async () => {
        // Arrange
        for (let i = 0; i < 3; i++) {
          await service.forgotPassword({ email: 'khongco@gmail.com' });
        }

        // Act
        const status = await statusOf(service.forgotPassword({ email: 'khongco@gmail.com' }));

        // Assert
        expect(status).toBe(HttpStatus.TOO_MANY_REQUESTS);
        expect(prismaMock.user.findUnique).toHaveBeenCalledTimes(3);
      });

      it('email khác không bị ảnh hưởng bởi giới hạn của email trước', async () => {
        // Arrange
        for (let i = 0; i < 3; i++) {
          await service.forgotPassword({ email: 'a@gmail.com' });
        }

        // Act
        const status = await statusOf(service.forgotPassword({ email: 'b@gmail.com' }));

        // Assert
        expect(status).toBe('ok');
      });

      it.each([
        ['14 phút 59 giây sau thì vẫn bị chặn', 15 * MINUTE - 1000, HttpStatus.TOO_MANY_REQUESTS],
        ['đúng 15 phút sau thì được xin lại', 15 * MINUTE, 'ok'],
      ])('%s', async (_label, elapsed, expected) => {
        // Arrange
        for (let i = 0; i < 3; i++) {
          await service.forgotPassword({ email: 'a@gmail.com' });
        }
        jest.setSystemTime(NOW.getTime() + elapsed);

        // Act
        const status = await statusOf(service.forgotPassword({ email: 'a@gmail.com' }));

        // Assert
        expect(status).toBe(expected);
      });
    });
  });

  describe('verifyResetOtp (UC-03)', () => {
    const dto = { email: 'an@gmail.com', otp: '123456' };

    it.each([
      ['không tồn tại', null],
      ['đã bị xoá', userRow({ deletedAt: NOW })],
    ])('tài khoản %s thì OTP_EXPIRED, không tra bảng OTP', async (_label, user) => {
      // Arrange
      prismaMock.user.findUnique.mockResolvedValue(user);

      // Act
      const body = await otpErrorOf(service.verifyResetOtp(dto));

      // Assert
      expect(body.code).toBe('OTP_EXPIRED');
      expect(prismaMock.passwordResetOtp.findFirst).not.toHaveBeenCalled();
    });

    it.each([
      ['chưa từng xin OTP', null],
      ['OTP mới nhất đã được dùng', otpRow({ consumedAt: NOW })],
      ['OTP hết hạn 1 ms trước', otpRow({ expiresAt: new Date(NOW.getTime() - 1) })],
    ])('%s thì OTP_EXPIRED, không tăng số lần thử', async (_label, record) => {
      // Arrange
      prismaMock.user.findUnique.mockResolvedValue(userRow());
      prismaMock.passwordResetOtp.findFirst.mockResolvedValue(record);

      // Act
      const body = await otpErrorOf(service.verifyResetOtp(dto));

      // Assert
      expect(body.code).toBe('OTP_EXPIRED');
      expect(prismaMock.passwordResetOtp.updateMany).not.toHaveBeenCalled();
    });

    it('lấy OTP mới nhất của user và giữ lượt thử bằng updateMany có điều kiện', async () => {
      // Arrange
      prismaMock.user.findUnique.mockResolvedValue(userRow());
      prismaMock.passwordResetOtp.findFirst.mockResolvedValue(otpRow());
      prismaMock.passwordResetOtp.updateMany.mockResolvedValue({ count: 1 });
      compareMock.mockResolvedValue(true);
      jwtMock.signAsync.mockResolvedValue('reset-jwt');

      // Act
      await service.verifyResetOtp(dto);

      // Assert
      expect(prismaMock.passwordResetOtp.findFirst).toHaveBeenCalledWith({
        where: { userId: 7 },
        orderBy: { createdAt: 'desc' },
      });
      expect(prismaMock.passwordResetOtp.updateMany).toHaveBeenNthCalledWith(1, {
        where: { id: 30, consumedAt: null, expiresAt: { gt: NOW }, attempts: { lt: 5 } },
        data: { attempts: { increment: 1 } },
      });
    });

    it('OTP hết hạn đúng thời điểm hiện tại: lọt kiểm tra đầu (<) nhưng giữ lượt thất bại nên vẫn OTP_EXPIRED', async () => {
      // Arrange
      prismaMock.user.findUnique.mockResolvedValue(userRow());
      prismaMock.passwordResetOtp.findFirst.mockResolvedValue(otpRow({ expiresAt: NOW }));
      prismaMock.passwordResetOtp.updateMany.mockResolvedValue({ count: 0 });
      prismaMock.passwordResetOtp.findUnique.mockResolvedValue({
        consumedAt: null,
        attempts: 0,
        expiresAt: NOW,
      });

      // Act
      const body = await otpErrorOf(service.verifyResetOtp(dto));

      // Assert
      expect(prismaMock.passwordResetOtp.updateMany).toHaveBeenCalledTimes(1);
      expect(body.code).toBe('OTP_EXPIRED');
      expect(compareMock).not.toHaveBeenCalled();
    });

    describe('không giữ được lượt thử (updateMany trả count = 0)', () => {
      beforeEach(() => {
        prismaMock.user.findUnique.mockResolvedValue(userRow());
        prismaMock.passwordResetOtp.findFirst.mockResolvedValue(otpRow());
        prismaMock.passwordResetOtp.updateMany.mockResolvedValue({ count: 0 });
      });

      it.each([
        ['bản ghi đã biến mất', null],
        ['vừa bị request khác dùng', { consumedAt: NOW, attempts: 1, expiresAt: otpRow().expiresAt }],
        ['vừa hết hạn', { consumedAt: null, attempts: 1, expiresAt: NOW }],
      ])('%s thì OTP_EXPIRED', async (_label, current) => {
        // Arrange
        prismaMock.passwordResetOtp.findUnique.mockResolvedValue(current);

        // Act
        const body = await otpErrorOf(service.verifyResetOtp(dto));

        // Assert
        expect(body.code).toBe('OTP_EXPIRED');
        expect(compareMock).not.toHaveBeenCalled();
      });

      it('đã đủ 5 lần thử thì OTP_LOCKED', async () => {
        // Arrange
        prismaMock.passwordResetOtp.findUnique.mockResolvedValue({
          consumedAt: null,
          attempts: 5,
          expiresAt: otpRow().expiresAt,
        });

        // Act
        const body = await otpErrorOf(service.verifyResetOtp(dto));

        // Assert
        expect(body.code).toBe('OTP_LOCKED');
      });

      it('trường hợp còn lại (chưa dùng, còn hạn, dưới 5 lần) thì OTP_EXPIRED', async () => {
        // Arrange
        prismaMock.passwordResetOtp.findUnique.mockResolvedValue({
          consumedAt: null,
          attempts: 4,
          expiresAt: otpRow().expiresAt,
        });

        // Act
        const body = await otpErrorOf(service.verifyResetOtp(dto));

        // Assert
        expect(body.code).toBe('OTP_EXPIRED');
      });
    });

    it.each([
      [0, 'OTP_WRONG', 'còn 4 lần thử'],
      [3, 'OTP_WRONG', 'còn 1 lần thử'],
      [4, 'OTP_LOCKED', 'quá nhiều lần'],
    ])(
      'sai OTP khi đã thử %i lần thì %s (%s), không đánh dấu đã dùng',
      async (attempts, code, messagePart) => {
        // Arrange
        prismaMock.user.findUnique.mockResolvedValue(userRow());
        prismaMock.passwordResetOtp.findFirst.mockResolvedValue(otpRow({ attempts }));
        prismaMock.passwordResetOtp.updateMany.mockResolvedValue({ count: 1 });
        compareMock.mockResolvedValue(false);

        // Act
        const body = await otpErrorOf(service.verifyResetOtp(dto));

        // Assert
        expect(body.code).toBe(code);
        expect(body.message).toContain(messagePart);
        expect(prismaMock.passwordResetOtp.updateMany).toHaveBeenCalledTimes(1);
        expect(jwtMock.signAsync).not.toHaveBeenCalled();
      },
    );

    it('OTP đúng nhưng đánh dấu đã dùng thất bại (request khác dùng trước) thì OTP_EXPIRED', async () => {
      // Arrange
      prismaMock.user.findUnique.mockResolvedValue(userRow());
      prismaMock.passwordResetOtp.findFirst.mockResolvedValue(otpRow());
      prismaMock.passwordResetOtp.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 0 });
      compareMock.mockResolvedValue(true);

      // Act
      const body = await otpErrorOf(service.verifyResetOtp(dto));

      // Assert
      expect(body.code).toBe('OTP_EXPIRED');
      expect(jwtMock.signAsync).not.toHaveBeenCalled();
    });

    it('OTP đúng thì đánh dấu đã dùng và trả resetToken ký bằng secret riêng, hạn 10 phút', async () => {
      // Arrange
      prismaMock.user.findUnique.mockResolvedValue(userRow());
      prismaMock.passwordResetOtp.findFirst.mockResolvedValue(otpRow());
      prismaMock.passwordResetOtp.updateMany.mockResolvedValue({ count: 1 });
      compareMock.mockResolvedValue(true);
      jwtMock.signAsync.mockResolvedValue('reset-jwt');

      // Act
      const result = await service.verifyResetOtp(dto);

      // Assert
      expect(compareMock).toHaveBeenCalledWith('123456', 'hashed:123456');
      expect(prismaMock.passwordResetOtp.updateMany).toHaveBeenNthCalledWith(2, {
        where: { id: 30, consumedAt: null, expiresAt: { gt: NOW } },
        data: { consumedAt: NOW },
      });
      expect(jwtMock.signAsync).toHaveBeenCalledWith(
        { sub: 7, purpose: 'password_reset', resetVersion: 2 },
        { secret: 'reset-secret', expiresIn: '10m' },
      );
      expect(result).toEqual({ resetToken: 'reset-jwt' });
    });

  });

  describe('resetPassword (UC-03)', () => {
    const dto = { resetToken: 'reset-jwt', newPassword: 'MatkhauMoi456' };
    const validPayload = { sub: 7, purpose: 'password_reset', resetVersion: 2 };

    it('resetToken sai chữ ký hoặc hết hạn thì 401, không tra user', async () => {
      // Arrange
      jwtMock.verifyAsync.mockRejectedValue(new Error('jwt expired'));

      // Act + Assert
      await expect(service.resetPassword(dto)).rejects.toThrow(
        'Phiên đặt lại mật khẩu đã hết hạn. Vui lòng thực hiện lại từ đầu',
      );
      expect(jwtMock.verifyAsync).toHaveBeenCalledWith('reset-jwt', { secret: 'reset-secret' });
      expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
    });

    it.each([
      ['purpose khác password_reset (vd token đăng nhập)', { sub: 7, purpose: 'login', resetVersion: 2 }],
      ['thiếu purpose', { sub: 7, resetVersion: 2 }],
      ['thiếu resetVersion', { sub: 7, purpose: 'password_reset' }],
      ['resetVersion là chuỗi', { sub: 7, purpose: 'password_reset', resetVersion: '2' }],
      ['resetVersion không nguyên', { sub: 7, purpose: 'password_reset', resetVersion: 1.5 }],
      ['resetVersion âm', { sub: 7, purpose: 'password_reset', resetVersion: -1 }],
    ])('payload không hợp lệ (%s) thì 401', async (_label, payload) => {
      // Arrange
      jwtMock.verifyAsync.mockResolvedValue(payload);

      // Act + Assert
      await expect(service.resetPassword(dto)).rejects.toThrow('resetToken không hợp lệ');
      expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
    });

    it.each([
      ['user không tồn tại', null],
      ['user đã bị xoá', userRow({ deletedAt: NOW })],
    ])('%s thì 401 "Tài khoản không tồn tại"', async (_label, user) => {
      // Arrange
      jwtMock.verifyAsync.mockResolvedValue(validPayload);
      prismaMock.user.findUnique.mockResolvedValue(user);

      // Act + Assert
      await expect(service.resetPassword(dto)).rejects.toThrow('Tài khoản không tồn tại');
      expect(prismaMock.user.updateMany).not.toHaveBeenCalled();
    });

    it('mật khẩu mới trùng mật khẩu cũ thì 400 và không cập nhật', async () => {
      // Arrange
      jwtMock.verifyAsync.mockResolvedValue(validPayload);
      prismaMock.user.findUnique.mockResolvedValue(userRow());
      compareMock.mockResolvedValue(true);

      // Act + Assert
      await expect(service.resetPassword(dto)).rejects.toThrow(BadRequestException);
      expect(compareMock).toHaveBeenCalledWith('MatkhauMoi456', 'hashed:Matkhau123');
      expect(prismaMock.user.updateMany).not.toHaveBeenCalled();
    });

    it('token bị dùng đồng thời (updateMany trả count = 0) thì 401', async () => {
      // Arrange
      jwtMock.verifyAsync.mockResolvedValue(validPayload);
      prismaMock.user.findUnique.mockResolvedValue(userRow());
      compareMock.mockResolvedValue(false);
      prismaMock.user.updateMany.mockResolvedValue({ count: 0 });

      // Act + Assert
      await expect(service.resetPassword(dto)).rejects.toThrow(UnauthorizedException);
    });

    it('thành công: lưu bản băm mật khẩu mới và tăng resetVersion để vô hiệu token cũ', async () => {
      // Arrange
      jwtMock.verifyAsync.mockResolvedValue(validPayload);
      prismaMock.user.findUnique.mockResolvedValue(userRow());
      compareMock.mockResolvedValue(false);
      prismaMock.user.updateMany.mockResolvedValue({ count: 1 });

      // Act
      const result = await service.resetPassword(dto);

      // Assert
      expect(prismaMock.user.findUnique).toHaveBeenCalledWith({ where: { id: 7 } });
      expect(prismaMock.user.updateMany).toHaveBeenCalledWith({
        where: { id: 7, resetVersion: 2 },
        data: { passwordHash: 'hashed:MatkhauMoi456', resetVersion: { increment: 1 } },
      });
      expect(result).toEqual({ message: 'Đặt lại mật khẩu thành công' });
    });

    it('resetVersion = 0 (tài khoản chưa đặt lại lần nào) là hợp lệ', async () => {
      // Arrange
      jwtMock.verifyAsync.mockResolvedValue({ ...validPayload, resetVersion: 0 });
      prismaMock.user.findUnique.mockResolvedValue(userRow({ resetVersion: 0 }));
      compareMock.mockResolvedValue(false);
      prismaMock.user.updateMany.mockResolvedValue({ count: 1 });

      // Act
      const result = await service.resetPassword(dto);

      // Assert
      expect(result).toEqual({ message: 'Đặt lại mật khẩu thành công' });
    });

  });
});
