import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtSignOptions } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { MailerModule } from '../mailer/mailer.module';

@Module({
  imports: [
    // PassportModule: nền tảng "xác thực" mà JwtStrategy dựa vào.
    PassportModule,
    MailerModule,

    // JwtModule: cung cấp JwtService để KÝ (tạo) và KIỂM TRA token.
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: configService.get<string>('JWT_SECRET'),
        signOptions: {
          expiresIn: (configService.get<string>('JWT_EXPIRES_IN') ??
            '30d') as JwtSignOptions['expiresIn'],
        },
      }),
    }),
  ],

  controllers: [AuthController],

  providers: [
    AuthService,
    JwtStrategy,

    // APP_GUARD là một "token đặc biệt" của NestJS
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },

    // Đăng ký NGAY SAU JwtAuthGuard: guard toàn cục chạy theo thứ tự khai báo,
    // nên lúc kiểm tra vai trò thì req.user đã có.
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
  ],
})
export class AuthModule {}
