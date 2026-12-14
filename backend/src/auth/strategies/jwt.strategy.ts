import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../prisma/prisma.service';

// Payload do bước đăng nhập ký: { sub: user.id, rv: user.resetVersion }.
// Token cấp trước khi có rv không mang trường này, coi như rv = 0.
type JwtPayload = { sub: number; rv?: number };

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      // Thiếu JWT_SECRET thì dừng ngay lúc khởi động, không chạy với khoá rỗng.
      secretOrKey: configService.getOrThrow<string>('JWT_SECRET'),
    });
  }

  async validate(payload: JwtPayload) {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        name: true,
        avatarUrl: true,
        role: true,
        createdAt: true,
        resetVersion: true,
        deletedAt: true,
      },
    });

    // Token cũ của một tài khoản đã xoá phải bị từ chối dù chữ ký JWT vẫn còn hạn.
    if (!user || user.deletedAt !== null) {
      throw new UnauthorizedException();
    }

    // Đặt lại mật khẩu làm resetVersion tăng: mọi token cấp trước đó hết hiệu lực.
    if ((payload.rv ?? 0) !== user.resetVersion) {
      throw new UnauthorizedException();
    }

    // req.user chỉ chứa các trường công khai.
    // role đọc từ DB mỗi request (không ghi vào JWT) nên đổi vai trò có hiệu lực ngay.
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      avatarUrl: user.avatarUrl,
      role: user.role,
      createdAt: user.createdAt,
    };
  }
}
