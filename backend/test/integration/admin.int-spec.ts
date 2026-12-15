// Nhóm 3: Integration Test cho Admin.
// AppModule thật + database recipe_it. Không mock AuthService, PrismaService,
// JwtAuthGuard, RolesGuard hay JwtStrategy.
//
// API Admin thực tế (admin.controller.ts, @Roles(ADMIN) ở cấp controller):
//   GET    /admin/users             danh sách tài khoản còn hoạt động (q, cursor, limit)
//   PATCH  /admin/users/:id/role    đổi vai trò USER/ADMIN
//   GET    /admin/reviews           danh sách đánh giá để kiểm duyệt
//   DELETE /admin/reviews/:id       xoá cứng một đánh giá (204)
//   DELETE /admin/recipes/:id       xoá cứng một công thức LOCAL (204)
// Không có API Admin xoá mềm tài khoản.
//
// Fixture: user/admin tạo qua API thật (helper Nhóm 1), role ADMIN đặt trực tiếp trong
// recipe_it. Công thức và dữ liệu liên quan (review, favorite, ...) ghi bằng Prisma để
// không phụ thuộc vào nhóm Recipes/Reviews chưa kiểm thử.
import request from 'supertest';
import { createTestApp, TestApp } from './helpers/app';
import { createAuthedUser, RegisteredUser } from './helpers/auth';
import { resetDatabase } from './helpers/db';

type AuthedUser = RegisteredUser & { token: string };

const FORBIDDEN = 'Bạn không có quyền thực hiện thao tác này';
const ADMIN_USER_KEYS = [
  'avatarUrl',
  'createdAt',
  'email',
  'id',
  'name',
  'role',
].sort();

describe('Admin (integration, Nhóm 3)', () => {
  let t: TestApp;
  const http = () => request(t.app.getHttpServer());
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    t = await createTestApp();
  });

  // resetDatabase tự xác minh SELECT DATABASE() = recipe_it trước khi xoá.
  beforeEach(async () => {
    await resetDatabase(t.prisma);
  });

  afterAll(async () => {
    if (t) {
      await resetDatabase(t.prisma);
      await t.close();
    }
  });

  // ---------- fixture ----------

  async function createAdmin(name = 'Admin'): Promise<AuthedUser> {
    const admin = await createAuthedUser(t.app, { name });
    // Token đã cấp vẫn dùng được: role được JwtStrategy đọc từ database mỗi request.
    await t.prisma.user.update({
      where: { id: admin.id },
      data: { role: 'ADMIN' },
    });
    return admin;
  }

  async function seedRecipe(authorId: number, title = 'Canh chua cá lóc') {
    const ingredient = await t.prisma.ingredient.create({
      data: {
        nameVi: `Cá lóc ${Date.now()}`,
        nameEn: `snakehead-${Date.now()}-${Math.random()}`,
      },
    });
    return t.prisma.recipe.create({
      data: {
        authorId,
        title,
        servings: 2,
        steps: 'Nấu canh',
        imageUrl: 'https://fake-cloudinary.invalid/canh.jpg',
        ingredients: {
          create: [
            { nameVi: 'Cá lóc', ingredientId: ingredient.id, sortOrder: 0 },
            { nameVi: 'Me', sortOrder: 1 },
          ],
        },
      },
      include: { ingredients: true },
    });
  }

  function seedReview(
    userId: number,
    recipeId: string,
    rating = 5,
    titleSnapshot = 'Canh chua cá lóc',
  ) {
    return t.prisma.recipeReview.create({
      data: {
        userId,
        recipeId,
        source: 'LOCAL',
        titleSnapshot,
        rating,
        comment: `Nhận xét ${rating} sao`,
      },
    });
  }

  // ---------- Phân quyền ----------

  type Route = {
    name: string;
    send: (h: Record<string, string>) => request.Test;
  };
  const routes: Route[] = [
    {
      name: 'GET /admin/users',
      send: (h) => http().get('/admin/users').set(h),
    },
    {
      name: 'PATCH /admin/users/:id/role',
      send: (h) =>
        http().patch('/admin/users/1/role').set(h).send({ role: 'ADMIN' }),
    },
    {
      name: 'GET /admin/reviews',
      send: (h) => http().get('/admin/reviews').set(h),
    },
    {
      name: 'DELETE /admin/reviews/:id',
      send: (h) => http().delete('/admin/reviews/1').set(h),
    },
    {
      name: 'DELETE /admin/recipes/:id',
      send: (h) => http().delete('/admin/recipes/1').set(h),
    },
  ];

  describe('Phân quyền', () => {
    it('401: không có token hoặc token không hợp lệ, trên mọi route Admin', async () => {
      for (const route of routes) {
        for (const headers of [{}, bearer('not.a.jwt')]) {
          const res = await route.send(headers);
          expect({ route: route.name, status: res.status }).toEqual({
            route: route.name,
            status: 401,
          });
        }
      }
    });

    it('403: user thường bị chặn trên mọi route Admin; dữ liệu không bị đổi/xoá', async () => {
      const user = await createAuthedUser(t.app);
      const recipe = await seedRecipe(user.id);
      const review = await seedReview(user.id, String(recipe.id));

      const attempts: [string, () => request.Test][] = [
        ['GET /admin/users', () => http().get('/admin/users')],
        ['GET /admin/reviews', () => http().get('/admin/reviews')],
        // Tự nâng quyền chính mình.
        [
          'PATCH /admin/users/:id/role',
          () =>
            http()
              .patch(`/admin/users/${user.id}/role`)
              .send({ role: 'ADMIN' }),
        ],
        [
          'DELETE /admin/reviews/:id',
          () => http().delete(`/admin/reviews/${review.id}`),
        ],
        [
          'DELETE /admin/recipes/:id',
          () => http().delete(`/admin/recipes/${recipe.id}`),
        ],
      ];
      for (const [name, makeReq] of attempts) {
        const res = await makeReq().set(bearer(user.token));
        expect({
          name,
          status: res.status,
          message: (res.body as { message?: string }).message,
        }).toEqual({ name, status: 403, message: FORBIDDEN });
      }

      const row = await t.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(row.role).toBe('USER');
      expect(
        await t.prisma.recipeReview.count({ where: { id: review.id } }),
      ).toBe(1);
      expect(await t.prisma.recipe.count({ where: { id: recipe.id } })).toBe(1);
    });

    it('200: admin truy cập được các route đọc', async () => {
      const admin = await createAdmin();
      await http().get('/admin/users').set(bearer(admin.token)).expect(200);
      await http().get('/admin/reviews').set(bearer(admin.token)).expect(200);
    });

    it('quyền lấy từ database: cùng một token, nâng lên ADMIN → 200, hạ về USER → 403', async () => {
      const user = await createAuthedUser(t.app);
      await http().get('/admin/users').set(bearer(user.token)).expect(403);

      await t.prisma.user.update({
        where: { id: user.id },
        data: { role: 'ADMIN' },
      });
      await http().get('/admin/users').set(bearer(user.token)).expect(200);

      await t.prisma.user.update({
        where: { id: user.id },
        data: { role: 'USER' },
      });
      const res = await http().get('/admin/users').set(bearer(user.token));
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ message: FORBIDDEN });
    });

    it('401: admin bị xoá mềm thì token cũ không còn dùng được', async () => {
      const admin = await createAdmin();
      await t.prisma.user.update({
        where: { id: admin.id },
        data: { deletedAt: new Date() },
      });
      await http().get('/admin/users').set(bearer(admin.token)).expect(401);
    });
  });

  // ---------- GET /admin/users ----------

  describe('GET /admin/users', () => {
    it('chỉ trả tài khoản còn hoạt động, mới nhất trước, không lộ trường nhạy cảm', async () => {
      const admin = await createAdmin('Quản Trị');
      const alice = await createAuthedUser(t.app, { name: 'Alice' });
      const deleted = await createAuthedUser(t.app, { name: 'Đã Xoá' });
      await t.prisma.user.update({
        where: { id: deleted.id },
        data: { deletedAt: new Date() },
      });

      const res = await http()
        .get('/admin/users')
        .set(bearer(admin.token))
        .expect(200);
      const body = res.body as {
        data: Record<string, unknown>[];
        meta: { nextCursor: number | null; hasMore: boolean };
      };

      expect(body.data.map((u) => u.id)).toEqual([alice.id, admin.id]);
      expect(body.meta).toEqual({ nextCursor: null, hasMore: false });
      for (const u of body.data) {
        expect(Object.keys(u).sort()).toEqual(ADMIN_USER_KEYS);
      }
      expect(body.data[1]).toMatchObject({ email: admin.email, role: 'ADMIN' });
      expect(JSON.stringify(body)).not.toMatch(
        /passwordHash|resetVersion|deletedAt/,
      );
    });

    it('q lọc theo email hoặc tên; cursor/limit phân trang đúng', async () => {
      const admin = await createAdmin('Quản Trị');
      const users: AuthedUser[] = [];
      for (const name of ['Bếp Một', 'Bếp Hai', 'Bếp Ba']) {
        users.push(await createAuthedUser(t.app, { name }));
      }

      const byName = await http()
        .get('/admin/users')
        .query({ q: 'Bếp' })
        .set(bearer(admin.token))
        .expect(200);
      expect(
        (byName.body as { data: { id: number }[] }).data.map((u) => u.id),
      ).toEqual(users.map((u) => u.id).reverse());

      const byEmail = await http()
        .get('/admin/users')
        .query({ q: users[0].email })
        .set(bearer(admin.token))
        .expect(200);
      expect(
        (byEmail.body as { data: { id: number }[] }).data.map((u) => u.id),
      ).toEqual([users[0].id]);

      const page1 = await http()
        .get('/admin/users')
        .query({ q: 'Bếp', limit: 2 })
        .set(bearer(admin.token))
        .expect(200);
      const p1 = page1.body as {
        data: { id: number }[];
        meta: { nextCursor: number; hasMore: boolean };
      };
      expect(p1.data.map((u) => u.id)).toEqual([users[2].id, users[1].id]);
      expect(p1.meta).toEqual({ nextCursor: users[1].id, hasMore: true });

      const page2 = await http()
        .get('/admin/users')
        .query({ q: 'Bếp', limit: 2, cursor: p1.meta.nextCursor })
        .set(bearer(admin.token))
        .expect(200);
      expect(page2.body).toEqual({
        data: [expect.objectContaining({ id: users[0].id })],
        meta: { nextCursor: null, hasMore: false },
      });
    });

    it.each([
      ['limit = 0', { limit: 0 }, 'limit phải từ 1 trở lên'],
      ['limit = 51', { limit: 51 }, 'limit tối đa là 50'],
      ['cursor không phải số', { cursor: 'abc' }, 'cursor phải là số nguyên'],
    ])('400: %s', async (_name, query, message) => {
      const admin = await createAdmin();
      const res = await http()
        .get('/admin/users')
        .query(query)
        .set(bearer(admin.token));
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toContain(message);
    });
  });

  // ---------- PATCH /admin/users/:id/role ----------

  describe('PATCH /admin/users/:id/role', () => {
    it('200: nâng USER lên ADMIN; database đổi và token sẵn có của người đó dùng được trang quản trị', async () => {
      const admin = await createAdmin();
      const user = await createAuthedUser(t.app, { name: 'Được Nâng' });

      const res = await http()
        .patch(`/admin/users/${user.id}/role`)
        .set(bearer(admin.token))
        .send({ role: 'ADMIN' });

      expect(res.status).toBe(200);
      expect(Object.keys(res.body as object).sort()).toEqual(ADMIN_USER_KEYS);
      expect(res.body).toMatchObject({ id: user.id, role: 'ADMIN' });
      const row = await t.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(row.role).toBe('ADMIN');
      await http().get('/admin/users').set(bearer(user.token)).expect(200);
    });

    it('200: hạ một admin khác về USER; token cũ của người đó nhận 403', async () => {
      const admin = await createAdmin('Admin A');
      const other = await createAdmin('Admin B');
      await http().get('/admin/users').set(bearer(other.token)).expect(200);

      await http()
        .patch(`/admin/users/${other.id}/role`)
        .set(bearer(admin.token))
        .send({ role: 'USER' })
        .expect(200);

      const row = await t.prisma.user.findUniqueOrThrow({
        where: { id: other.id },
      });
      expect(row.role).toBe('USER');
      await http().get('/admin/users').set(bearer(other.token)).expect(403);
      // Người thực hiện vẫn giữ quyền.
      await http().get('/admin/users').set(bearer(admin.token)).expect(200);
    });

    it('400: không tự đổi vai trò của chính mình (kể cả gửi lại ADMIN)', async () => {
      const admin = await createAdmin();
      for (const role of ['USER', 'ADMIN']) {
        const res = await http()
          .patch(`/admin/users/${admin.id}/role`)
          .set(bearer(admin.token))
          .send({ role });
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({
          message: 'Không thể tự đổi vai trò của chính mình',
        });
      }
      const row = await t.prisma.user.findUniqueOrThrow({
        where: { id: admin.id },
      });
      expect(row.role).toBe('ADMIN');
    });

    it('404: user không tồn tại hoặc đã bị xoá mềm; database không đổi', async () => {
      const admin = await createAdmin();
      const deleted = await createAuthedUser(t.app);
      await t.prisma.user.update({
        where: { id: deleted.id },
        data: { deletedAt: new Date() },
      });

      for (const id of [deleted.id, deleted.id + 1000]) {
        const res = await http()
          .patch(`/admin/users/${id}/role`)
          .set(bearer(admin.token))
          .send({ role: 'ADMIN' });
        expect(res.status).toBe(404);
        expect(res.body).toMatchObject({
          message: 'Không tìm thấy người dùng',
        });
      }
      const row = await t.prisma.user.findUniqueOrThrow({
        where: { id: deleted.id },
      });
      expect(row.role).toBe('USER');
    });

    it.each([
      ['role không hợp lệ', '/admin/users/{id}/role', { role: 'SUPERADMIN' }],
      ['role viết thường', '/admin/users/{id}/role', { role: 'admin' }],
      ['thiếu role', '/admin/users/{id}/role', {}],
      ['id không phải số', '/admin/users/abc/role', { role: 'ADMIN' }],
    ])('400: %s; database không đổi', async (_name, path, body) => {
      const admin = await createAdmin();
      const user = await createAuthedUser(t.app);

      const res = await http()
        .patch(path.replace('{id}', String(user.id)))
        .set(bearer(admin.token))
        .send(body);

      expect(res.status).toBe(400);
      const row = await t.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(row.role).toBe('USER');
    });
  });

  // ---------- Reviews ----------

  describe('GET/DELETE /admin/reviews', () => {
    it('GET: đánh giá mới nhất trước, kèm tác giả; tác giả đã xoá mềm hiện tên "Người dùng"', async () => {
      const admin = await createAdmin();
      const alice = await createAuthedUser(t.app, { name: 'Alice' });
      const bob = await createAuthedUser(t.app, { name: 'Bob' });
      const recipe = await seedRecipe(alice.id);
      const r1 = await seedReview(alice.id, String(recipe.id), 4);
      const r2 = await seedReview(bob.id, String(recipe.id), 2);
      await t.prisma.user.update({
        where: { id: bob.id },
        data: { deletedAt: new Date() },
      });

      const res = await http()
        .get('/admin/reviews')
        .set(bearer(admin.token))
        .expect(200);
      const body = res.body as {
        data: Record<string, unknown>[];
        meta: unknown;
      };

      expect(body.meta).toEqual({ nextCursor: null, hasMore: false });
      expect(body.data.map((r) => r.id)).toEqual([r2.id, r1.id]);
      expect(body.data[0]).toMatchObject({
        recipeId: String(recipe.id),
        source: 'LOCAL',
        recipeTitle: 'Canh chua cá lóc',
        rating: 2,
        author: { id: bob.id, name: 'Người dùng', email: bob.email },
      });
      expect(body.data[1]).toMatchObject({
        rating: 4,
        author: { id: alice.id, name: 'Alice', email: alice.email },
      });
    });

    it('DELETE 204: xoá đúng đánh giá trong database, đánh giá khác giữ nguyên; xoá lần 2 → 404', async () => {
      const admin = await createAdmin();
      const alice = await createAuthedUser(t.app);
      const bob = await createAuthedUser(t.app);
      const recipe = await seedRecipe(alice.id);
      const target = await seedReview(alice.id, String(recipe.id), 1);
      const keep = await seedReview(bob.id, String(recipe.id), 5);

      const res = await http()
        .delete(`/admin/reviews/${target.id}`)
        .set(bearer(admin.token));
      expect(res.status).toBe(204);
      expect(res.text).toBe('');

      expect(
        await t.prisma.recipeReview.count({ where: { id: target.id } }),
      ).toBe(0);
      expect(
        await t.prisma.recipeReview.count({ where: { id: keep.id } }),
      ).toBe(1);
      // Xoá review không đụng tới công thức hay tác giả.
      expect(await t.prisma.recipe.count({ where: { id: recipe.id } })).toBe(1);
      expect(
        await t.prisma.user.count({ where: { id: alice.id, deletedAt: null } }),
      ).toBe(1);

      const again = await http()
        .delete(`/admin/reviews/${target.id}`)
        .set(bearer(admin.token));
      expect(again.status).toBe(404);
      expect(again.body).toMatchObject({ message: 'Không tìm thấy đánh giá' });
    });

    it('DELETE: id không tồn tại → 404, id không phải số → 400', async () => {
      const admin = await createAdmin();
      await http()
        .delete('/admin/reviews/999999')
        .set(bearer(admin.token))
        .expect(404);
      await http()
        .delete('/admin/reviews/abc')
        .set(bearer(admin.token))
        .expect(400);
    });
  });

  // ---------- Recipes ----------

  describe('DELETE /admin/recipes/:id', () => {
    it('204: xoá công thức của người khác; nguyên liệu của công thức bị xoá theo (cascade), danh mục Ingredient giữ nguyên', async () => {
      const admin = await createAdmin();
      const author = await createAuthedUser(t.app);
      const recipe = await seedRecipe(author.id);
      const other = await seedRecipe(author.id, 'Món khác');
      const ingredientId = recipe.ingredients[0].ingredientId!;

      const res = await http()
        .delete(`/admin/recipes/${recipe.id}`)
        .set(bearer(admin.token));
      expect(res.status).toBe(204);
      expect(res.text).toBe('');

      expect(await t.prisma.recipe.count({ where: { id: recipe.id } })).toBe(0);
      expect(
        await t.prisma.recipeIngredient.count({
          where: { recipeId: recipe.id },
        }),
      ).toBe(0);
      expect(
        await t.prisma.ingredient.count({ where: { id: ingredientId } }),
      ).toBe(1);
      // Công thức khác và tác giả không bị ảnh hưởng.
      expect(await t.prisma.recipe.count({ where: { id: other.id } })).toBe(1);
      expect(
        await t.prisma.recipeIngredient.count({
          where: { recipeId: other.id },
        }),
      ).toBe(2);
      expect(
        await t.prisma.user.count({
          where: { id: author.id, deletedAt: null },
        }),
      ).toBe(1);

      // Công thức không còn xem được.
      await http()
        .get(`/recipes/${recipe.id}`)
        .query({ source: 'LOCAL' })
        .set(bearer(author.token))
        .expect(404);
    });

    it('dữ liệu liên quan giữ lại theo snapshot: review, favorite, meal plan, shopping item không bị xoá', async () => {
      const admin = await createAdmin();
      const author = await createAuthedUser(t.app);
      const fan = await createAuthedUser(t.app);
      const recipe = await seedRecipe(author.id, 'Bún bò Huế');
      const recipeId = String(recipe.id);
      const snapshot = { recipeId, source: 'LOCAL' as const };

      await seedReview(fan.id, recipeId, 5, 'Bún bò Huế');
      await t.prisma.favorite.create({
        data: {
          userId: fan.id,
          ...snapshot,
          titleSnapshot: 'Bún bò Huế',
          imageSnapshot: 'https://fake-cloudinary.invalid/bun.jpg',
        },
      });
      await t.prisma.mealPlanEntry.create({
        data: {
          userId: fan.id,
          ...snapshot,
          date: new Date('2026-12-20'),
          mealSlot: 'LUNCH',
          titleSnapshot: 'Bún bò Huế',
        },
      });
      await t.prisma.shoppingItem.create({
        data: {
          userId: fan.id,
          name: 'Bún',
          sourceRecipeId: recipeId,
          source: 'LOCAL',
          recipeTitleSnapshot: 'Bún bò Huế',
        },
      });

      await http()
        .delete(`/admin/recipes/${recipe.id}`)
        .set(bearer(admin.token))
        .expect(204);

      expect(await t.prisma.recipeReview.count({ where: snapshot })).toBe(1);
      expect(await t.prisma.favorite.count({ where: snapshot })).toBe(1);
      expect(await t.prisma.mealPlanEntry.count({ where: snapshot })).toBe(1);
      expect(
        await t.prisma.shoppingItem.count({
          where: { sourceRecipeId: recipeId },
        }),
      ).toBe(1);

      // Danh sách yêu thích rơi về snapshot khi công thức đã xoá.
      const favs = await http()
        .get('/favorites')
        .set(bearer(fan.token))
        .expect(200);
      expect((favs.body as { data: unknown[] }).data).toEqual([
        expect.objectContaining({
          recipeId,
          source: 'LOCAL',
          title: 'Bún bò Huế',
          imageUrl: 'https://fake-cloudinary.invalid/bun.jpg',
        }),
      ]);

      // Trang kiểm duyệt vẫn thấy review với tên công thức từ snapshot.
      const reviews = await http()
        .get('/admin/reviews')
        .set(bearer(admin.token))
        .expect(200);
      expect((reviews.body as { data: unknown[] }).data).toEqual([
        expect.objectContaining({ recipeId, recipeTitle: 'Bún bò Huế' }),
      ]);
    });

    it('404: xoá lần 2, id không tồn tại, id không phải số/không phải LOCAL; database không đổi', async () => {
      const admin = await createAdmin();
      const author = await createAuthedUser(t.app);
      const recipe = await seedRecipe(author.id);
      const keep = await seedRecipe(author.id, 'Giữ lại');

      await http()
        .delete(`/admin/recipes/${recipe.id}`)
        .set(bearer(admin.token))
        .expect(204);

      for (const id of [String(recipe.id), '999999', 'abc', '716429x']) {
        const res = await http()
          .delete(`/admin/recipes/${id}`)
          .set(bearer(admin.token));
        expect({
          id,
          status: res.status,
          message: (res.body as { message?: string }).message,
        }).toEqual({ id, status: 404, message: 'Không tìm thấy công thức' });
      }
      expect(await t.prisma.recipe.count({ where: { id: keep.id } })).toBe(1);
    });
  });
});
