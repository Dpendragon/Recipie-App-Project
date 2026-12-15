// Xác minh database và dọn dữ liệu cho Integration Test.
import type { PrismaService } from '../../../src/prisma/prisma.service';
import { EXPECTED_DATABASE, UnsafeIntegrationEnvError } from '../env';

// Mọi user do integration test tạo phải dùng đuôi email này.
export const TEST_EMAIL_DOMAIN = '@it.example.test';

export interface DatabaseIdentity {
  database: string;
  user: string;
  version: string;
}

// Lớp chặn 2: hỏi chính MySQL đang kết nối tới database nào.
export async function verifyDatabase(
  prisma: PrismaService,
): Promise<DatabaseIdentity> {
  const rows = await prisma.$queryRaw<
    { db: string | null; usr: string; ver: string }[]
  >`SELECT DATABASE() AS db, CURRENT_USER() AS usr, VERSION() AS ver`;
  const row = rows[0];
  if (!row || row.db !== EXPECTED_DATABASE) {
    throw new UnsafeIntegrationEnvError(
      `SELECT DATABASE() trả "${row?.db ?? 'null'}", cần "${EXPECTED_DATABASE}"`,
    );
  }
  return { database: row.db, user: row.usr, version: row.ver };
}

// Xoá toàn bộ dữ liệu nghiệp vụ và user. Chỉ chạy khi:
// - SELECT DATABASE() đúng recipe_it, và
// - không có user nào ngoài đuôi @it.example.test (nếu có, rất có thể đây là
//   database thật bị trỏ nhầm: dừng, không xoá gì).
export async function resetDatabase(prisma: PrismaService): Promise<void> {
  await verifyDatabase(prisma);

  const foreignUsers = await prisma.user.count({
    where: { NOT: { email: { endsWith: TEST_EMAIL_DOMAIN } } },
  });
  if (foreignUsers > 0) {
    throw new UnsafeIntegrationEnvError(
      `có ${foreignUsers} user không thuộc ${TEST_EMAIL_DOMAIN}, từ chối dọn dữ liệu`,
    );
  }

  // Bảng User không cascade: xoá bảng con trước. Favorite/Review/MealPlan/
  // ShoppingItem lưu id công thức dạng chuỗi nên không phụ thuộc bảng recipes.
  await prisma.$transaction([
    prisma.passwordResetOtp.deleteMany(),
    prisma.mealPlanEntry.deleteMany(),
    prisma.recipeReview.deleteMany(),
    prisma.shoppingItem.deleteMany(),
    prisma.favorite.deleteMany(),
    prisma.recipeIngredient.deleteMany(),
    prisma.recipe.deleteMany(),
    prisma.ingredientNutrition.deleteMany(),
    prisma.ingredient.deleteMany(),
    prisma.user.deleteMany(),
  ]);
}
