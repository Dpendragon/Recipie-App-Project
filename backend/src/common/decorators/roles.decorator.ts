import { SetMetadata } from '@nestjs/common';
import { Role } from '../../generated/prisma/enums';

// Đánh dấu route chỉ dành cho các vai trò được liệt kê. RolesGuard đọc metadata này.
// Route không gắn @Roles thì mọi tài khoản đã đăng nhập đều vào được.
export const ROLES_KEY = 'roles';
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
