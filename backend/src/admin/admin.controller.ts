import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiAdminOnly } from '../common/swagger/api-error.decorators';
import { Roles } from '../common/decorators/roles.decorator';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
import { Role } from '../generated/prisma/enums';
import { AdminService } from './admin.service';
import { AdminUsersQueryDto, UpdateUserRoleDto } from './dto/admin-query.dto';

type AuthUser = { id: number };

// Toàn bộ controller chỉ dành cho ADMIN. Token USER gọi vào nhận 403.
@ApiTags('Admin')
@ApiAdminOnly()
@Roles(Role.ADMIN)
@Controller('admin')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  // GET /admin/users?q=&cursor=&limit=
  @Get('users')
  listUsers(@Query() query: AdminUsersQueryDto) {
    return this.adminService.listUsers(query);
  }

  // PATCH /admin/users/:id/role  body { role: 'ADMIN' | 'USER' }
  @Patch('users/:id/role')
  updateUserRole(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateUserRoleDto,
  ) {
    return this.adminService.updateUserRole(user.id, id, dto.role);
  }

  // GET /admin/reviews?cursor=&limit=
  @Get('reviews')
  listReviews(@Query() query: PaginationQueryDto) {
    return this.adminService.listReviews(query);
  }

  // DELETE /admin/reviews/:id
  @Delete('reviews/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeReview(@Param('id', ParseIntPipe) id: number) {
    return this.adminService.removeReview(id);
  }

  // DELETE /admin/recipes/:id — chỉ công thức LOCAL
  @Delete('recipes/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeRecipe(@Param('id') id: string) {
    return this.adminService.removeRecipe(id);
  }
}
