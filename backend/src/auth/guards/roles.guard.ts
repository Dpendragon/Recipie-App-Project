import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { Role } from '../../generated/prisma/enums';

// Kiểm tra vai trò. Chạy SAU JwtAuthGuard nên req.user đã có role (đọc từ DB ở mỗi request).
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    // Route không gắn @Roles: chỉ cần đăng nhập (JwtAuthGuard đã lo).
    if (!roles || roles.length === 0) {
      return true;
    }

    const user = context
      .switchToHttp()
      .getRequest<{ user?: { role?: Role } }>().user;

    if (!user?.role || !roles.includes(user.role)) {
      throw new ForbiddenException('Bạn không có quyền thực hiện thao tác này');
    }

    return true;
  }
}
