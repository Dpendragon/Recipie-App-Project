import { Transform } from 'class-transformer';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import { Role } from '../../generated/prisma/enums';

// GET /admin/users?q=&cursor=&limit=
export class AdminUsersQueryDto extends PaginationQueryDto {
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString({ message: 'Từ khoá không hợp lệ' })
  @MaxLength(255, { message: 'Từ khoá tối đa 255 ký tự' })
  q?: string;
}

// PATCH /admin/users/:id/role
export class UpdateUserRoleDto {
  @IsEnum(Role, { message: 'Vai trò phải là USER hoặc ADMIN' })
  role!: Role;
}
