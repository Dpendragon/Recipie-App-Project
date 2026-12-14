import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RecipeSource, Role } from '../generated/prisma/enums';
import { resolveLimit } from '../common/dto/pagination.dto';
import { isLocalId } from '../common/utils/recipe-id';
import { DELETED_AUTHOR_NAME } from '../reviews/reviews.service';

export type PageMeta = { nextCursor: number | null; hasMore: boolean };

export type AdminUserItem = {
  id: number;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  role: Role;
  createdAt: Date;
};

export type AdminReviewItem = {
  id: number;
  recipeId: string;
  source: RecipeSource;
  recipeTitle: string;
  rating: number;
  comment: string | null;
  createdAt: Date;
  updatedAt: Date;
  author: { id: number; name: string; email: string };
};

const ADMIN_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  avatarUrl: true,
  role: true,
  createdAt: true,
} as const;

// take = limit + 1: dòng thừa chỉ dùng để biết còn trang sau, không trả ra.
function takePage<T extends { id: number }>(
  rows: T[],
  limit: number,
): { data: T[]; meta: PageMeta } {
  const hasMore = rows.length > limit;
  const data = hasMore ? rows.slice(0, limit) : rows;
  const nextCursor = hasMore ? data[data.length - 1].id : null;
  return { data, meta: { nextCursor, hasMore } };
}

function cursorArgs(cursor?: number): {
  cursor?: { id: number };
  skip?: number;
} {
  return cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 };
}

// Chỉ dùng cho các route gắn @Roles(Role.ADMIN). Không đụng tới dữ liệu cá nhân
// (yêu thích, mua sắm, kế hoạch) của người khác.
@Injectable()
export class AdminService {
  constructor(private readonly prisma: PrismaService) {}

  // Danh sách tài khoản còn hoạt động, mới nhất trước, tìm theo tên hoặc email.
  async listUsers(query: {
    q?: string;
    cursor?: number;
    limit?: number;
  }): Promise<{ data: AdminUserItem[]; meta: PageMeta }> {
    const limit = resolveLimit(query.limit);

    const rows = await this.prisma.user.findMany({
      where: {
        deletedAt: null,
        ...(query.q
          ? {
              OR: [
                { email: { contains: query.q } },
                { name: { contains: query.q } },
              ],
            }
          : {}),
      },
      select: ADMIN_USER_SELECT,
      orderBy: { id: 'desc' },
      take: limit + 1,
      ...cursorArgs(query.cursor),
    });

    return takePage(rows, limit);
  }

  async updateUserRole(
    actorId: number,
    targetId: number,
    role: Role,
  ): Promise<AdminUserItem> {
    // Tự hạ quyền mình sẽ tự khoá mình khỏi trang quản trị.
    if (actorId === targetId) {
      throw new BadRequestException('Không thể tự đổi vai trò của chính mình');
    }

    // Đếm và cập nhật trong cùng một transaction để hai admin hạ quyền nhau
    // cùng lúc không làm hệ thống mất admin cuối cùng.
    return this.prisma.$transaction(async (tx) => {
      const target = await tx.user.findUnique({
        where: { id: targetId },
        select: { id: true, role: true, deletedAt: true },
      });

      if (!target || target.deletedAt !== null) {
        throw new NotFoundException('Không tìm thấy người dùng');
      }

      if (target.role === Role.ADMIN && role !== Role.ADMIN) {
        const otherAdmins = await tx.user.count({
          where: { role: Role.ADMIN, deletedAt: null, id: { not: targetId } },
        });
        if (otherAdmins === 0) {
          throw new BadRequestException(
            'Không thể hạ quyền quản trị viên cuối cùng',
          );
        }
      }

      return tx.user.update({
        where: { id: targetId },
        data: { role },
        select: ADMIN_USER_SELECT,
      });
    });
  }

  // Đánh giá mới nhất của mọi người dùng, để kiểm duyệt.
  async listReviews(query: {
    cursor?: number;
    limit?: number;
  }): Promise<{ data: AdminReviewItem[]; meta: PageMeta }> {
    const limit = resolveLimit(query.limit);

    const rows = await this.prisma.recipeReview.findMany({
      include: {
        user: {
          select: { id: true, name: true, email: true, deletedAt: true },
        },
      },
      orderBy: { id: 'desc' },
      take: limit + 1,
      ...cursorArgs(query.cursor),
    });

    const page = takePage(rows, limit);

    return {
      data: page.data.map((row) => ({
        id: row.id,
        recipeId: row.recipeId,
        source: row.source,
        recipeTitle: row.titleSnapshot,
        rating: row.rating,
        comment: row.comment,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        author: {
          id: row.user.id,
          name:
            row.user.deletedAt === null && row.user.name?.trim()
              ? row.user.name.trim()
              : DELETED_AUTHOR_NAME,
          email: row.user.email,
        },
      })),
      meta: page.meta,
    };
  }

  async removeReview(id: number): Promise<void> {
    const result = await this.prisma.recipeReview.deleteMany({
      where: { id },
    });
    if (result.count === 0) {
      throw new NotFoundException('Không tìm thấy đánh giá');
    }
  }

  // Giống RecipesService.remove nhưng bỏ bước kiểm tra tác giả.
  async removeRecipe(id: string): Promise<void> {
    if (!isLocalId(id)) {
      throw new NotFoundException('Không tìm thấy công thức');
    }

    const result = await this.prisma.recipe.deleteMany({
      where: { id: Number(id) },
    });
    if (result.count === 0) {
      throw new NotFoundException('Không tìm thấy công thức');
    }
  }
}
