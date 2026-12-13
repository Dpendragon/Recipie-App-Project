import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { compare, hash } from 'bcryptjs';
import { randomInt } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { MailerService } from '../mailer/mailer.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { VerifyResetOtpDto } from './dto/verify-reset-otp.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';

// Số "vòng băm" của bcrypt. Càng cao càng an toàn nhưng càng chậm.
const BCRYPT_ROUNDS = 10;

// Một mã băm "giả" (băm từ một chuỗi vô nghĩa). Dùng khi đăng nhập bằng email KHÔNG tồn tại.
const DUMMY_HASH =
  '$2b$10$5n9SSNTapo69SrJz298bjeatCnT3zzkm7/FvYFge3WYa4K6K0q6Dq';

const OTP_EXPIRES_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5;
const OTP_MAX_REQUESTS = 3;
const OTP_REQUEST_WINDOW_MINUTES = 15;

// Danh sách cột được phép trả về cho client.
const PUBLIC_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  avatarUrl: true,
  role: true,
  createdAt: true,
} as const;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly otpRequestLimits = new Map<
    string,
    { count: number; windowStartedAt: number }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly mailer: MailerService,
  ) {}

  // ĐĂNG KÝ — tạo tài khoản mới
  async register(dto: RegisterDto) {
    // Email này đã có ai dùng chưa?
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email },
      select: { id: true },
    });
    if (existing) {
      // 409 Conflict = "xung đột dữ liệu".
      throw new ConflictException('Email đã được sử dụng');
    }

    // Băm mật khẩu.
    const passwordHash = await hash(dto.password, BCRYPT_ROUNDS);

    // Ghi vào database.
    try {
      return await this.prisma.user.create({
        data: {
          email: dto.email,
          passwordHash,
          name: dto.name ?? null,
        },
        select: PUBLIC_USER_SELECT,
      });
    } catch (error) {
      // 2 request đăng ký CÙNG email gần như cùng lúc. Prisma báo lỗi
      // mã P2002 ("Unique constraint failed"). Đổi thành lỗi 409.
      if ((error as { code?: string }).code === 'P2002') {
        throw new ConflictException('Email đã được sử dụng');
      }
      throw error;
    }
  }

  // ĐĂNG NHẬP — kiểm tra email + mật khẩu, trả về JWT
  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    const activeUser = user && user.deletedAt === null ? user : null;

    const passwordMatches = await compare(
      dto.password,
      activeUser ? activeUser.passwordHash : DUMMY_HASH,
    );

    if (!activeUser || !passwordMatches) {
      throw new UnauthorizedException('Email hoặc mật khẩu không đúng');
    }

    // Tạo JWT.
    // rv = resetVersion: đặt lại mật khẩu sẽ làm token này hết hiệu lực.
    const accessToken = await this.jwtService.signAsync({
      sub: activeUser.id,
      rv: activeUser.resetVersion,
    });

    return {
      accessToken,
      user: {
        id: activeUser.id,
        email: activeUser.email,
        name: activeUser.name,
        avatarUrl: activeUser.avatarUrl,
        role: activeUser.role,
      },
    };
  }

  // CẬP NHẬT THÔNG TIN CÁ NHÂN (UC-04) — chỉ đổi tên và ảnh đại diện.
  // Field vắng mặt thì giữ nguyên; gửi null là xoá giá trị cũ.
  async updateProfile(userId: number, dto: UpdateProfileDto) {
    if (dto.name === undefined && dto.avatarUrl === undefined) {
      throw new BadRequestException('Không có thông tin để cập nhật');
    }

    return this.prisma.user.update({
      where: { id: userId },
      data: { name: dto.name, avatarUrl: dto.avatarUrl },
      select: PUBLIC_USER_SELECT,
    });
  }

  // Sinh mã OTP 6 số, lưu bản băm vào DB, gửi email.
  async forgotPassword(dto: ForgotPasswordDto) {
    const neutralResponse = {
      message: 'Nếu email tồn tại, mã xác nhận đã được gửi',
    };

    this.enforcePublicOtpRequestLimit(dto.email);

    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (!user || user.deletedAt !== null) {
      return neutralResponse;
    }

    // Chống spam: mỗi tài khoản chỉ được xin mã tối đa 3 lần trong 15 phút.
    const windowStart = new Date(
      Date.now() - OTP_REQUEST_WINDOW_MINUTES * 60 * 1000,
    );
    const recentRequests = await this.prisma.passwordResetOtp.findMany({
      where: { userId: user.id, createdAt: { gte: windowStart } },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    });

    if (recentRequests.length >= OTP_MAX_REQUESTS) {
      this.logger.warn(`Email ${user.email} xin OTP quá ${OTP_MAX_REQUESTS} lần`);
      return neutralResponse;
    }

    const otp = randomInt(0, 1_000_000).toString().padStart(6, '0');

    await this.prisma.passwordResetOtp.create({
      data: {
        userId: user.id,
        otpHash: await hash(otp, BCRYPT_ROUNDS),
        expiresAt: new Date(Date.now() + OTP_EXPIRES_MINUTES * 60 * 1000),
      },
    });

    try {
      await this.mailer.sendOtpEmail(user.email, otp, OTP_EXPIRES_MINUTES);
    } catch (error) {
      this.logger.error('Gửi email OTP thất bại', error as Error);
    }

    return neutralResponse;
  }

  private enforcePublicOtpRequestLimit(email: string) {
    const now = Date.now();
    const windowMs = OTP_REQUEST_WINDOW_MINUTES * 60 * 1000;

    for (const [key, limit] of this.otpRequestLimits) {
      if (now - limit.windowStartedAt >= windowMs) {
        this.otpRequestLimits.delete(key);
      }
    }

    const limit = this.otpRequestLimits.get(email);
    if (!limit || now - limit.windowStartedAt >= windowMs) {
      this.otpRequestLimits.set(email, { count: 1, windowStartedAt: now });
      return;
    }

    if (limit.count >= OTP_MAX_REQUESTS) {
      throw new HttpException(
        {
          message: 'Bạn đã yêu cầu mã quá nhiều lần. Vui lòng thử lại sau',
          code: 'OTP_TOO_MANY_REQUESTS',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    limit.count += 1;
  }

  // Kiểm tra OTP. Đúng thì trả về resetToken (JWT sống ngắn).
  async verifyResetOtp(dto: VerifyResetOtpDto) {
    const expiredError = new BadRequestException({
      message: 'Mã xác nhận đã hết hạn hoặc đã được sử dụng. Vui lòng gửi lại mã',
      code: 'OTP_EXPIRED',
    });

    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (!user || user.deletedAt !== null) {
      throw expiredError;
    }

    const record = await this.prisma.passwordResetOtp.findFirst({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
    });

    if (!record || record.consumedAt !== null || record.expiresAt < new Date()) {
      throw expiredError;
    }

    const lockedError = new BadRequestException({
      message: 'Bạn đã nhập sai quá nhiều lần. Vui lòng gửi lại mã mới',
      code: 'OTP_LOCKED',
    });

    const reservation = await this.prisma.passwordResetOtp.updateMany({
      where: {
        id: record.id,
        consumedAt: null,
        expiresAt: { gt: new Date() },
        attempts: { lt: OTP_MAX_ATTEMPTS },
      },
      data: { attempts: { increment: 1 } },
    });
    if (reservation.count === 0) {
      const currentRecord = await this.prisma.passwordResetOtp.findUnique({
        where: { id: record.id },
        select: { consumedAt: true, attempts: true, expiresAt: true },
      });

      if (
        !currentRecord ||
        currentRecord.consumedAt !== null ||
        currentRecord.expiresAt <= new Date()
      ) {
        throw expiredError;
      }

      if (currentRecord.attempts >= OTP_MAX_ATTEMPTS) {
        throw lockedError;
      }

      throw expiredError;
    }

    const otpMatches = await compare(dto.otp, record.otpHash);
    if (!otpMatches) {
      const attemptsLeft = OTP_MAX_ATTEMPTS - (record.attempts + 1);
      if (attemptsLeft > 0) {
        throw new BadRequestException({
          message: `Mã xác nhận không đúng. Bạn còn ${attemptsLeft} lần thử`,
          code: 'OTP_WRONG',
        });
      }
      throw lockedError;
    }

    const marked = await this.prisma.passwordResetOtp.updateMany({
      where: {
        id: record.id,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { consumedAt: new Date() },
    });
    if (marked.count === 0) {
      throw expiredError;
    }

    const resetToken = await this.jwtService.signAsync(
      {
        sub: user.id,
        purpose: 'password_reset',
        resetVersion: user.resetVersion,
      },
      { secret: this.getResetTokenSecret(), expiresIn: '10m' },
    );

    return { resetToken };
  }

  // Đặt mật khẩu mới bằng resetToken.
  async resetPassword(dto: ResetPasswordDto) {
    // Kiểm tra chữ ký + hạn của resetToken.
    let payload: { sub: number; purpose?: string; resetVersion?: number };
    try {
      payload = await this.jwtService.verifyAsync(dto.resetToken, {
        secret: this.getResetTokenSecret(),
      });
    } catch {
      throw new UnauthorizedException(
        'Phiên đặt lại mật khẩu đã hết hạn. Vui lòng thực hiện lại từ đầu',
      );
    }

    if (
      payload.purpose !== 'password_reset' ||
      typeof payload.resetVersion !== 'number' ||
      !Number.isInteger(payload.resetVersion) ||
      payload.resetVersion < 0
    ) {
      throw new UnauthorizedException('resetToken không hợp lệ');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
    });
    if (
      !user ||
      user.deletedAt !== null ||
      user.resetVersion !== payload.resetVersion
    ) {
      throw new UnauthorizedException('Tài khoản không tồn tại');
    }

    // Mật khẩu mới không được trùng mật khẩu cũ
    const sameAsOld = await compare(dto.newPassword, user.passwordHash);
    if (sameAsOld) {
      throw new BadRequestException('Mật khẩu mới không được trùng mật khẩu cũ');
    }

    const updated = await this.prisma.user.updateMany({
      where: { id: user.id, resetVersion: payload.resetVersion },
      data: {
        passwordHash: await hash(dto.newPassword, BCRYPT_ROUNDS),
        resetVersion: { increment: 1 },
      },
    });
    if (updated.count === 0) {
      throw new UnauthorizedException(
        'Phiên đặt lại mật khẩu đã hết hạn. Vui lòng thực hiện lại từ đầu',
      );
    }

    return { message: 'Đặt lại mật khẩu thành công' };
  }

  private getResetTokenSecret(): string {
    const secret = this.config.get<string>('RESET_TOKEN_SECRET');
    if (!secret) {
      this.logger.error('Thiếu RESET_TOKEN_SECRET trong file .env');
      throw new InternalServerErrorException('Máy chủ chưa được cấu hình');
    }
    return secret;
  }
}
