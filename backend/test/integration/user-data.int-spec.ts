// Nhóm 5: Integration Test cho dữ liệu người dùng.
// AppModule thật + database recipe_it. Không mock AuthService, PrismaService,
// JwtAuthGuard hay JwtStrategy. Spoonacular là FakeSpoonacularProvider (Nhóm 0),
// chỉ đổi hành vi bằng jest.spyOn trong từng test và khôi phục ở afterEach.
//
// API thực tế (mọi route đều cần JWT):
//   Favorites       GET /favorites, POST /favorites, DELETE /favorites/:id
//   Reviews         POST|GET|DELETE /recipes/:id/reviews?source=, GET /reviews/mine
//   Meal Plans      GET /meal-plan?from=&to=, POST /meal-plan,
//                   PATCH|DELETE /meal-plan/:id
//   Shopping Items  GET|POST /shopping-items,
//                   POST /shopping-items/from-recipe/:id?source=,
//                   PATCH|DELETE /shopping-items/:id
//
// Khi U2 đụng tới dữ liệu của U1, mỗi module trả một mã khác nhau theo đúng
// thiết kế hiện có trong service. Test ghi nhận mã thực tế đó và luôn kiểm tra
// thêm bằng DB rằng dữ liệu của U1 không bị đổi:
//   Favorites DELETE        204 (deleteMany lọc userId, không lộ sự tồn tại)
//   Reviews DELETE          404 (chỉ xoá review của chính mình)
//   Meal Plans PATCH/DELETE 403 (có bản ghi nhưng của người khác)
//   Shopping PATCH 404, DELETE 204 (lọc userId, coi như không tồn tại)
//
// Luồng chính luôn đi qua HTTP. Prisma chỉ dùng để chuẩn bị công thức và xác minh DB.
import request from 'supertest';
import type { Response } from 'supertest';
import { createTestApp, TestApp } from './helpers/app';
import { createAuthedUser } from './helpers/auth';
import { resetDatabase } from './helpers/db';
import type { RecipeDetail } from '../../src/recipes/providers/recipe-provider.interface';

type Authed = Awaited<ReturnType<typeof createAuthedUser>>;

type FavoriteBody = {
  id: number;
  recipeId: string;
  source: 'LOCAL' | 'SPOONACULAR';
  title: string;
  imageUrl: string | null;
  createdAt: string;
};
type PageMeta = { nextCursor: number | null; hasMore: boolean };
type ReviewBody = {
  id: number;
  rating: number;
  comment: string | null;
  createdAt: string;
  updatedAt: string;
  author: { name: string };
};
type Summary = { average: number; count: number };
type MealBody = {
  id: number;
  date: string;
  mealSlot: 'breakfast' | 'lunch' | 'dinner';
  recipeId: string;
  source: 'LOCAL' | 'SPOONACULAR';
  title: string | null;
  imageUrl: string | null;
};
type ShoppingBody = {
  id: number;
  name: string;
  quantity: string | null;
  note: string | null;
  checked: boolean;
  sourceRecipeId: string | null;
  source: 'LOCAL' | 'SPOONACULAR' | null;
  recipeTitleSnapshot: string | null;
};

const RECIPE_NOT_FOUND = 'Không tìm thấy công thức';
const FAVORITE_KEYS = [
  'createdAt',
  'id',
  'imageUrl',
  'recipeId',
  'source',
  'title',
].sort();

// message của lỗi validation là mảng, của lỗi service là chuỗi.
function messagesOf(res: Response): string[] {
  const { message } = res.body as { message: string | string[] };
  return Array.isArray(message) ? message : [message];
}

describe('Dữ liệu người dùng (integration, Nhóm 5)', () => {
  let t: TestApp;
  let u1: Authed;
  let u2: Authed;
  let recipeA: { id: number; title: string; imageUrl: string | null };
  let recipeB: { id: number; title: string; imageUrl: string | null };

  const http = () => request(t.app.getHttpServer());
  const bearer = (user: Authed) => ({ Authorization: `Bearer ${user.token}` });

  beforeAll(async () => {
    t = await createTestApp();
  });

  // resetDatabase tự xác minh SELECT DATABASE() = recipe_it trước khi xoá.
  // Mỗi test có U1, U2 và hai công thức LOCAL mới (khoá ngoại author_id).
  beforeEach(async () => {
    await resetDatabase(t.prisma);
    t.spoonacular.calls.length = 0;
    u1 = await createAuthedUser(t.app, { name: 'Người Một' });
    u2 = await createAuthedUser(t.app, { name: 'Người Hai' });
    recipeA = await t.prisma.recipe.create({
      data: {
        authorId: u1.id,
        title: 'Canh cà chua trứng',
        imageUrl: 'https://img.it.example.test/a.jpg',
        servings: 2,
        steps: 'Bước 1',
        ingredients: {
          create: [
            { nameVi: 'Trứng gà', quantity: 2, unit: 'quả', sortOrder: 1 },
            { nameVi: 'Cà chua', quantity: 400, unit: 'g', sortOrder: 2 },
            { nameVi: 'Muối', sortOrder: 3 },
          ],
        },
      },
      select: { id: true, title: true, imageUrl: true },
    });
    recipeB = await t.prisma.recipe.create({
      data: {
        authorId: u2.id,
        title: 'Bún bò',
        servings: 4,
        steps: 'Bước 1',
        ingredients: { create: [{ nameVi: 'Bún', sortOrder: 1 }] },
      },
      select: { id: true, title: true, imageUrl: true },
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    if (t) {
      await resetDatabase(t.prisma);
      await t.close();
    }
  });

  // ---------- Xác thực ----------

  it.each([
    ['get', '/favorites'],
    ['post', '/favorites'],
    ['delete', '/favorites/1'],
    ['get', '/reviews/mine'],
    ['post', '/recipes/1/reviews?source=LOCAL'],
    ['get', '/recipes/1/reviews?source=LOCAL'],
    ['delete', '/recipes/1/reviews?source=LOCAL'],
    ['get', '/meal-plan?from=2026-01-01&to=2026-01-02'],
    ['post', '/meal-plan'],
    ['patch', '/meal-plan/1'],
    ['delete', '/meal-plan/1'],
    ['get', '/shopping-items'],
    ['post', '/shopping-items'],
    ['post', '/shopping-items/from-recipe/1?source=LOCAL'],
    ['patch', '/shopping-items/1'],
    ['delete', '/shopping-items/1'],
  ] as const)('%s %s không có token → 401', async (method, path) => {
    const res = await http()[method](path).send({});
    expect(res.status).toBe(401);
  });

  // ---------- Favorites ----------

  describe('Favorites', () => {
    const save = (user: Authed, body: Record<string, unknown>) =>
      http().post('/favorites').set(bearer(user)).send(body);

    it('lưu món LOCAL: 201, snapshot lấy từ DB và bỏ qua snapshot client gửi', async () => {
      const res = await save(u1, {
        recipeId: String(recipeA.id),
        source: 'LOCAL',
        titleSnapshot: 'Tên giả mạo',
        imageSnapshot: 'https://evil.invalid/x.jpg',
      });

      expect(res.status).toBe(201);
      const body = res.body as FavoriteBody;
      expect(Object.keys(body).sort()).toEqual(FAVORITE_KEYS);
      expect(body).toMatchObject({
        recipeId: String(recipeA.id),
        source: 'LOCAL',
        title: recipeA.title,
        imageUrl: recipeA.imageUrl,
      });

      const row = await t.prisma.favorite.findUniqueOrThrow({
        where: { id: body.id },
      });
      expect(row).toMatchObject({
        userId: u1.id,
        recipeId: String(recipeA.id),
        titleSnapshot: recipeA.title,
        imageSnapshot: recipeA.imageUrl,
      });
    });

    it('lưu trùng (kể cả id "007" dạng có số 0 đầu) giữ nguyên bản ghi cũ, không tạo dòng mới', async () => {
      const first = await save(u1, {
        recipeId: String(recipeA.id),
        source: 'LOCAL',
      });
      const again = await save(u1, {
        recipeId: String(recipeA.id),
        source: 'LOCAL',
      });
      const padded = await save(u1, {
        recipeId: `00${recipeA.id}`,
        source: 'LOCAL',
      });

      expect(first.status).toBe(201);
      expect(again.status).toBe(201);
      expect(padded.status).toBe(201);
      const id = (first.body as FavoriteBody).id;
      expect((again.body as FavoriteBody).id).toBe(id);
      expect((padded.body as FavoriteBody).id).toBe(id);
      expect(await t.prisma.favorite.count({ where: { userId: u1.id } })).toBe(
        1,
      );
    });

    it('SPOONACULAR: thiếu titleSnapshot → 400; có titleSnapshot → 201 và không gọi Spoonacular', async () => {
      const missing = await save(u1, {
        recipeId: '715538',
        source: 'SPOONACULAR',
      });
      expect(missing.status).toBe(400);
      expect(messagesOf(missing)).toContain(
        'Thiếu tên công thức (titleSnapshot) cho nguồn SPOONACULAR',
      );

      const ok = await save(u1, {
        recipeId: '715538',
        source: 'SPOONACULAR',
        titleSnapshot: 'Pasta',
        imageSnapshot: 'https://img.spoonacular.invalid/715538.jpg',
      });
      expect(ok.status).toBe(201);
      expect(ok.body).toMatchObject({
        recipeId: '715538',
        source: 'SPOONACULAR',
        title: 'Pasta',
        imageUrl: 'https://img.spoonacular.invalid/715538.jpg',
      });
      expect(t.spoonacular.calls).toHaveLength(0);
      expect(await t.prisma.favorite.count()).toBe(1);
    });

    it('công thức LOCAL không tồn tại hoặc sai định dạng → 404; body sai → 400; không ghi gì', async () => {
      for (const recipeId of ['999999', 'abc']) {
        const res = await save(u1, { recipeId, source: 'LOCAL' });
        expect(res.status).toBe(404);
        expect(messagesOf(res)).toEqual([RECIPE_NOT_FOUND]);
      }

      const bad = await save(u1, { recipeId: '', source: 'OTHER' });
      expect(bad.status).toBe(400);
      expect(messagesOf(bad)).toEqual(
        expect.arrayContaining([
          'Thiếu mã công thức',
          'Nguồn công thức phải là LOCAL hoặc SPOONACULAR',
        ]),
      );
      expect(await t.prisma.favorite.count()).toBe(0);
    });

    it('danh sách: mới nhất trước, phân trang theo cursor, ưu tiên dữ liệu sống của công thức', async () => {
      await save(u1, { recipeId: String(recipeA.id), source: 'LOCAL' });
      await save(u1, { recipeId: String(recipeB.id), source: 'LOCAL' });
      await save(u1, {
        recipeId: '1',
        source: 'SPOONACULAR',
        titleSnapshot: 'S1',
      });
      await t.prisma.recipe.update({
        where: { id: recipeA.id },
        data: { title: 'Canh cà chua trứng (mới)' },
      });

      const page1 = await http().get('/favorites?limit=2').set(bearer(u1));
      expect(page1.status).toBe(200);
      const p1 = page1.body as { data: FavoriteBody[]; meta: PageMeta };
      expect(p1.data.map((f) => f.title)).toEqual(['S1', 'Bún bò']);
      expect(p1.meta).toEqual({ nextCursor: p1.data[1].id, hasMore: true });

      const page2 = await http()
        .get(`/favorites?limit=2&cursor=${p1.meta.nextCursor}`)
        .set(bearer(u1));
      const p2 = page2.body as { data: FavoriteBody[]; meta: PageMeta };
      expect(page2.status).toBe(200);
      expect(p2.data.map((f) => f.title)).toEqual(['Canh cà chua trứng (mới)']);
      expect(p2.meta).toEqual({ nextCursor: null, hasMore: false });
    });

    it('bỏ lưu: 204, gọi lại vẫn 204; GET /recipes/:id trả favoriteId theo đúng trạng thái', async () => {
      const saved = (
        await save(u1, { recipeId: String(recipeA.id), source: 'LOCAL' })
      ).body as FavoriteBody;

      const detail = await http()
        .get(`/recipes/${recipeA.id}?source=LOCAL`)
        .set(bearer(u1));
      expect((detail.body as { favoriteId: number | null }).favoriteId).toBe(
        saved.id,
      );

      const del = await http().delete(`/favorites/${saved.id}`).set(bearer(u1));
      expect(del.status).toBe(204);
      expect(await t.prisma.favorite.count()).toBe(0);

      const again = await http()
        .delete(`/favorites/${saved.id}`)
        .set(bearer(u1));
      expect(again.status).toBe(204);

      const after = await http()
        .get(`/recipes/${recipeA.id}?source=LOCAL`)
        .set(bearer(u1));
      expect(
        (after.body as { favoriteId: number | null }).favoriteId,
      ).toBeNull();
    });

    it('id không phải số → 400', async () => {
      const res = await http().delete('/favorites/abc').set(bearer(u1));
      expect(res.status).toBe(400);
    });

    it('U2 không thấy và không xoá được favorite của U1 (204 nhưng DB không đổi)', async () => {
      const saved = (
        await save(u1, { recipeId: String(recipeA.id), source: 'LOCAL' })
      ).body as FavoriteBody;

      const list = await http().get('/favorites').set(bearer(u2));
      expect(list.status).toBe(200);
      expect(list.body).toEqual({
        data: [],
        meta: { nextCursor: null, hasMore: false },
      });

      const del = await http().delete(`/favorites/${saved.id}`).set(bearer(u2));
      expect(del.status).toBe(204);
      expect(
        await t.prisma.favorite.findUnique({ where: { id: saved.id } }),
      ).toMatchObject({ userId: u1.id });

      const own = await http().get('/favorites').set(bearer(u1));
      expect((own.body as { data: FavoriteBody[] }).data).toHaveLength(1);
    });
  });

  // ---------- Reviews ----------

  describe('Reviews', () => {
    const reviewPath = (id: string | number, source = 'LOCAL') =>
      `/recipes/${id}/reviews?source=${source}`;
    const post = (
      user: Authed,
      body: Record<string, unknown>,
      id: string | number = recipeA.id,
      source = 'LOCAL',
    ) => http().post(reviewPath(id, source)).set(bearer(user)).send(body);

    it('tạo mới: 200 kèm review và summary; snapshot LOCAL lấy từ DB', async () => {
      const res = await post(u1, {
        rating: 4,
        comment: '  Ngon  ',
        titleSnapshot: 'Tên giả mạo',
      });

      expect(res.status).toBe(200);
      const body = res.body as { review: ReviewBody; summary: Summary };
      expect(body.review).toMatchObject({
        rating: 4,
        comment: 'Ngon',
        author: { name: 'Người Một' },
      });
      expect(body.summary).toEqual({ average: 4, count: 1 });

      const row = await t.prisma.recipeReview.findUniqueOrThrow({
        where: { id: body.review.id },
      });
      expect(row).toMatchObject({
        userId: u1.id,
        recipeId: String(recipeA.id),
        source: 'LOCAL',
        titleSnapshot: recipeA.title,
        imageSnapshot: recipeA.imageUrl,
      });
    });

    it('gửi lại là cập nhật (upsert): cùng id, đổi số sao, xoá nhận xét khi không gửi', async () => {
      const first = (await post(u1, { rating: 2, comment: 'Tạm' })).body as {
        review: ReviewBody;
      };
      const second = await post(u1, { rating: 5 });

      expect(second.status).toBe(200);
      const body = second.body as { review: ReviewBody; summary: Summary };
      expect(body.review.id).toBe(first.review.id);
      expect(body.review).toMatchObject({ rating: 5, comment: null });
      expect(body.summary).toEqual({ average: 5, count: 1 });
      expect(await t.prisma.recipeReview.count()).toBe(1);
    });

    it('GET theo công thức: summary gồm mọi người, mine tách riêng, data chỉ có người khác', async () => {
      await post(u1, { rating: 5 });
      await post(u2, { rating: 2, comment: 'Mặn' });

      const res = await http().get(reviewPath(recipeA.id)).set(bearer(u1));
      expect(res.status).toBe(200);
      const body = res.body as {
        summary: Summary;
        mine: ReviewBody | null;
        data: ReviewBody[];
        meta: PageMeta;
      };
      expect(body.summary).toEqual({ average: 3.5, count: 2 });
      expect(body.mine).toMatchObject({
        rating: 5,
        author: { name: 'Người Một' },
      });
      expect(body.data).toHaveLength(1);
      expect(body.data[0]).toMatchObject({
        rating: 2,
        comment: 'Mặn',
        author: { name: 'Người Hai' },
      });
      expect(body.meta).toEqual({ nextCursor: null, hasMore: false });

      // Người chưa đánh giá: mine null, data có cả hai.
      const u3 = await createAuthedUser(t.app);
      const other = await http().get(reviewPath(recipeA.id)).set(bearer(u3));
      expect((other.body as { mine: unknown }).mine).toBeNull();
      expect((other.body as { data: unknown[] }).data).toHaveLength(2);
    });

    it('SPOONACULAR: thiếu titleSnapshot → 400; có → 200 và không gọi Spoonacular', async () => {
      const missing = await post(u1, { rating: 4 }, '715538', 'SPOONACULAR');
      expect(missing.status).toBe(400);

      const ok = await post(
        u1,
        { rating: 4, titleSnapshot: 'Pasta' },
        '715538',
        'SPOONACULAR',
      );
      expect(ok.status).toBe(200);
      expect((ok.body as { summary: Summary }).summary).toEqual({
        average: 4,
        count: 1,
      });
      expect(t.spoonacular.calls).toHaveLength(0);
      expect(
        await t.prisma.recipeReview.findFirst({ where: { userId: u1.id } }),
      ).toMatchObject({
        recipeId: '715538',
        source: 'SPOONACULAR',
        titleSnapshot: 'Pasta',
      });
    });

    it('dữ liệu không hợp lệ → 400 (số sao, thiếu source); công thức không có → 404; không ghi gì', async () => {
      for (const rating of [0, 6, 3.5, '4']) {
        const res = await post(u1, { rating });
        expect(res.status).toBe(400);
      }
      const outOfRange = await post(u1, { rating: 6 });
      expect(messagesOf(outOfRange)).toContain('Số sao phải từ 1 đến 5');

      const noSource = await http()
        .post(`/recipes/${recipeA.id}/reviews`)
        .set(bearer(u1))
        .send({ rating: 4 });
      expect(noSource.status).toBe(400);

      const missing = await post(u1, { rating: 4 }, 999999);
      expect(missing.status).toBe(404);
      expect(messagesOf(missing)).toEqual([RECIPE_NOT_FOUND]);

      expect(await t.prisma.recipeReview.count()).toBe(0);
    });

    it('/reviews/mine chỉ trả review của chính mình, mới cập nhật trước, dùng tên sống của công thức', async () => {
      await post(u1, { rating: 3 }, recipeA.id);
      await post(u1, { rating: 4 }, recipeB.id);
      await post(u2, { rating: 1 }, recipeA.id);
      await t.prisma.recipe.update({
        where: { id: recipeB.id },
        data: { title: 'Bún bò Huế' },
      });

      const res = await http().get('/reviews/mine').set(bearer(u1));
      expect(res.status).toBe(200);
      const body = res.body as {
        data: { recipeId: string; title: string; rating: number }[];
        meta: PageMeta;
      };
      expect(body.data.map((r) => [r.recipeId, r.title, r.rating])).toEqual([
        [String(recipeB.id), 'Bún bò Huế', 4],
        [String(recipeA.id), recipeA.title, 3],
      ]);
      expect(body.meta).toEqual({ nextCursor: null, hasMore: false });
    });

    it('xoá: 204, xoá lần hai → 404; summary về 0', async () => {
      await post(u1, { rating: 4 });

      const del = await http().delete(reviewPath(recipeA.id)).set(bearer(u1));
      expect(del.status).toBe(204);
      expect(await t.prisma.recipeReview.count()).toBe(0);

      const again = await http().delete(reviewPath(recipeA.id)).set(bearer(u1));
      expect(again.status).toBe(404);
      expect(messagesOf(again)).toEqual(['Không tìm thấy đánh giá']);

      const list = await http().get(reviewPath(recipeA.id)).set(bearer(u1));
      expect((list.body as { summary: Summary }).summary).toEqual({
        average: 0,
        count: 0,
      });
    });

    it('U2 không sửa, không xoá được review của U1 (DELETE → 404, POST chỉ tạo review riêng của U2)', async () => {
      const mine = (await post(u1, { rating: 5, comment: 'Của U1' })).body as {
        review: ReviewBody;
      };

      const del = await http().delete(reviewPath(recipeA.id)).set(bearer(u2));
      expect(del.status).toBe(404);

      const overwrite = await post(u2, { rating: 1, comment: 'Của U2' });
      expect(overwrite.status).toBe(200);
      expect((overwrite.body as { review: ReviewBody }).review.id).not.toBe(
        mine.review.id,
      );

      expect(
        await t.prisma.recipeReview.findUniqueOrThrow({
          where: { id: mine.review.id },
        }),
      ).toMatchObject({ userId: u1.id, rating: 5, comment: 'Của U1' });
      expect(await t.prisma.recipeReview.count()).toBe(2);

      const u2Mine = await http().get('/reviews/mine').set(bearer(u2));
      expect(
        (u2Mine.body as { data: { rating: number }[] }).data.map(
          (r) => r.rating,
        ),
      ).toEqual([1]);
    });
  });

  // ---------- Meal Plans ----------

  describe('Meal Plans', () => {
    const add = (user: Authed, body: Record<string, unknown>) =>
      http().post('/meal-plan').set(bearer(user)).send(body);
    const range = (user: Authed, from: string, to: string) =>
      http().get(`/meal-plan?from=${from}&to=${to}`).set(bearer(user));
    const local = (id: number) => ({ recipeId: String(id), source: 'LOCAL' });

    it('thêm món LOCAL: 201, ngày dạng YYYY-MM-DD, buổi chữ thường, tên/ảnh lấy từ DB', async () => {
      const res = await add(u1, {
        ...local(recipeA.id),
        date: '2026-03-10',
        mealSlot: 'lunch',
        titleSnapshot: 'Tên giả mạo',
      });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        date: '2026-03-10',
        mealSlot: 'lunch',
        recipeId: String(recipeA.id),
        source: 'LOCAL',
        title: recipeA.title,
        imageUrl: recipeA.imageUrl,
      });
      expect(res.body).not.toHaveProperty('userId');

      const row = await t.prisma.mealPlanEntry.findUniqueOrThrow({
        where: { id: (res.body as MealBody).id },
      });
      expect(row).toMatchObject({
        userId: u1.id,
        mealSlot: 'LUNCH',
        titleSnapshot: recipeA.title,
      });
      expect(row.date.toISOString()).toBe('2026-03-10T00:00:00.000Z');
    });

    it('một buổi có nhiều món; SPOONACULAR cần titleSnapshot', async () => {
      const base = { date: '2026-03-10', mealSlot: 'dinner' };
      expect((await add(u1, { ...base, ...local(recipeA.id) })).status).toBe(
        201,
      );
      expect((await add(u1, { ...base, ...local(recipeA.id) })).status).toBe(
        201,
      );

      const missing = await add(u1, {
        ...base,
        recipeId: '715538',
        source: 'SPOONACULAR',
      });
      expect(missing.status).toBe(400);
      expect(messagesOf(missing)).toEqual([
        'Vui lòng gửi titleSnapshot cho công thức Spoonacular',
      ]);

      const spoon = await add(u1, {
        ...base,
        recipeId: '715538',
        source: 'SPOONACULAR',
        titleSnapshot: 'Pasta',
      });
      expect(spoon.status).toBe(201);
      expect(spoon.body).toMatchObject({ title: 'Pasta', imageUrl: null });
      expect(t.spoonacular.calls).toHaveLength(0);
      expect(await t.prisma.mealPlanEntry.count()).toBe(3);
    });

    it('dữ liệu không hợp lệ → 400; công thức không có → 404; không ghi gì', async () => {
      const cases: [Record<string, unknown>, string][] = [
        [
          { date: '2026-02-30', mealSlot: 'lunch' },
          'Ngày không hợp lệ (ngày không tồn tại)',
        ],
        [
          { date: '10/03/2026', mealSlot: 'lunch' },
          'Ngày phải có dạng YYYY-MM-DD',
        ],
        [
          { date: '2026-03-10', mealSlot: 'snack' },
          'Buổi ăn phải là breakfast, lunch hoặc dinner',
        ],
      ];
      for (const [body, message] of cases) {
        const res = await add(u1, { ...local(recipeA.id), ...body });
        expect(res.status).toBe(400);
        expect(messagesOf(res)).toContain(message);
      }

      const missing = await add(u1, {
        ...local(999999),
        date: '2026-03-10',
        mealSlot: 'lunch',
      });
      expect(missing.status).toBe(404);
      expect(messagesOf(missing)).toEqual([RECIPE_NOT_FOUND]);
      expect(await t.prisma.mealPlanEntry.count()).toBe(0);
    });

    it('GET lọc theo khoảng ngày (tính cả hai đầu), sắp theo ngày rồi sáng → trưa → tối', async () => {
      const plan: [string, string][] = [
        ['2026-03-09', 'lunch'],
        ['2026-03-10', 'dinner'],
        ['2026-03-10', 'breakfast'],
        ['2026-03-11', 'lunch'],
        ['2026-03-10', 'lunch'],
        ['2026-03-12', 'breakfast'],
      ];
      for (const [date, mealSlot] of plan) {
        expect(
          (await add(u1, { ...local(recipeA.id), date, mealSlot })).status,
        ).toBe(201);
      }

      const res = await range(u1, '2026-03-10', '2026-03-11');
      expect(res.status).toBe(200);
      expect(
        (res.body as MealBody[]).map((e) => `${e.date} ${e.mealSlot}`),
      ).toEqual([
        '2026-03-10 breakfast',
        '2026-03-10 lunch',
        '2026-03-10 dinner',
        '2026-03-11 lunch',
      ]);
    });

    it('khoảng ngày: đúng 31 ngày được, 32 ngày → 400, from > to → 400, ngày sai → 400', async () => {
      expect((await range(u1, '2026-01-01', '2026-01-31')).status).toBe(200);

      const tooLong = await range(u1, '2026-01-01', '2026-02-01');
      expect(tooLong.status).toBe(400);
      expect(messagesOf(tooLong)).toEqual([
        'Chỉ xem được tối đa 31 ngày mỗi lần',
      ]);

      const reversed = await range(u1, '2026-01-02', '2026-01-01');
      expect(reversed.status).toBe(400);
      expect(messagesOf(reversed)).toEqual(['from phải trước hoặc bằng to']);

      expect((await range(u1, '2026-1-1', '2026-01-02')).status).toBe(400);
      expect((await http().get('/meal-plan').set(bearer(u1))).status).toBe(400);
    });

    it('PATCH chỉ đổi món; ngày và buổi giữ nguyên dù client gửi kèm', async () => {
      const created = (
        await add(u1, {
          ...local(recipeA.id),
          date: '2026-03-10',
          mealSlot: 'lunch',
        })
      ).body as MealBody;

      const res = await http()
        .patch(`/meal-plan/${created.id}`)
        .set(bearer(u1))
        .send({ ...local(recipeB.id), date: '2030-01-01', mealSlot: 'dinner' });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id: created.id,
        date: '2026-03-10',
        mealSlot: 'lunch',
        recipeId: String(recipeB.id),
        title: recipeB.title,
      });
      expect(
        await t.prisma.mealPlanEntry.findUniqueOrThrow({
          where: { id: created.id },
        }),
      ).toMatchObject({
        recipeId: String(recipeB.id),
        mealSlot: 'LUNCH',
        titleSnapshot: recipeB.title,
      });
    });

    it('GET dùng dữ liệu sống của công thức LOCAL; công thức đã xoá thì dùng snapshot', async () => {
      await add(u1, {
        ...local(recipeA.id),
        date: '2026-03-10',
        mealSlot: 'lunch',
      });
      await add(u1, {
        ...local(recipeB.id),
        date: '2026-03-10',
        mealSlot: 'dinner',
      });
      await t.prisma.recipe.update({
        where: { id: recipeA.id },
        data: { title: 'Tên mới' },
      });
      await t.prisma.recipe.delete({ where: { id: recipeB.id } });

      const res = await range(u1, '2026-03-10', '2026-03-10');
      expect((res.body as MealBody[]).map((e) => e.title)).toEqual([
        'Tên mới',
        'Bún bò',
      ]);
    });

    it('xoá: 204; id không có → 404 cho cả PATCH và DELETE; id không phải số → 400', async () => {
      const created = (
        await add(u1, {
          ...local(recipeA.id),
          date: '2026-03-10',
          mealSlot: 'lunch',
        })
      ).body as MealBody;

      const del = await http()
        .delete(`/meal-plan/${created.id}`)
        .set(bearer(u1));
      expect(del.status).toBe(204);
      expect(await t.prisma.mealPlanEntry.count()).toBe(0);

      const again = await http()
        .delete(`/meal-plan/${created.id}`)
        .set(bearer(u1));
      expect(again.status).toBe(404);
      expect(messagesOf(again)).toEqual(['Không tìm thấy món trong kế hoạch']);

      const patch = await http()
        .patch(`/meal-plan/${created.id}`)
        .set(bearer(u1))
        .send(local(recipeB.id));
      expect(patch.status).toBe(404);

      expect(
        (await http().delete('/meal-plan/abc').set(bearer(u1))).status,
      ).toBe(400);
    });

    it('U2 không thấy, không sửa, không xoá được món của U1 (PATCH/DELETE → 403, DB không đổi)', async () => {
      const created = (
        await add(u1, {
          ...local(recipeA.id),
          date: '2026-03-10',
          mealSlot: 'lunch',
        })
      ).body as MealBody;

      const list = await range(u2, '2026-03-01', '2026-03-31');
      expect(list.status).toBe(200);
      expect(list.body).toEqual([]);

      const patch = await http()
        .patch(`/meal-plan/${created.id}`)
        .set(bearer(u2))
        .send(local(recipeB.id));
      expect(patch.status).toBe(403);
      expect(messagesOf(patch)).toEqual([
        'Bạn không có quyền thay đổi kế hoạch của người khác',
      ]);

      const del = await http()
        .delete(`/meal-plan/${created.id}`)
        .set(bearer(u2));
      expect(del.status).toBe(403);

      expect(
        await t.prisma.mealPlanEntry.findUniqueOrThrow({
          where: { id: created.id },
        }),
      ).toMatchObject({ userId: u1.id, recipeId: String(recipeA.id) });
    });
  });

  // ---------- Shopping Items ----------

  describe('Shopping Items', () => {
    const add = (user: Authed, body: Record<string, unknown>) =>
      http().post('/shopping-items').set(bearer(user)).send(body);
    const fromRecipe = (user: Authed, id: string | number, source = 'LOCAL') =>
      http()
        .post(`/shopping-items/from-recipe/${id}?source=${source}`)
        .set(bearer(user));

    it('thêm thủ công: 201, trim, chuỗi rỗng coi như không gửi; tên trùng không gộp', async () => {
      const res = await add(u1, {
        name: '  Hành lá  ',
        quantity: '   ',
        note: '1 bó',
      });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        name: 'Hành lá',
        quantity: null,
        note: '1 bó',
        checked: false,
        sourceRecipeId: null,
        source: null,
        recipeTitleSnapshot: null,
      });
      expect(res.body).not.toHaveProperty('userId');

      expect((await add(u1, { name: 'Hành lá' })).status).toBe(201);
      expect(
        await t.prisma.shoppingItem.count({ where: { userId: u1.id } }),
      ).toBe(2);
    });

    it('tên trống hoặc quá dài → 400, không ghi gì', async () => {
      const blank = await add(u1, { name: '   ' });
      expect(blank.status).toBe(400);
      expect(messagesOf(blank)).toContain('Vui lòng nhập tên nguyên liệu');

      const long = await add(u1, { name: 'x'.repeat(256) });
      expect(long.status).toBe(400);
      expect(await t.prisma.shoppingItem.count()).toBe(0);
    });

    it('from-recipe LOCAL: mỗi nguyên liệu một dòng theo thứ tự, ghép số lượng + đơn vị, không gộp với dòng có sẵn', async () => {
      await add(u1, { name: 'Trứng gà' });

      const res = await fromRecipe(u1, recipeA.id);
      expect(res.status).toBe(201);
      const body = res.body as ShoppingBody[];
      expect(body.map((i) => [i.name, i.quantity])).toEqual([
        ['Trứng gà', '2 quả'],
        ['Cà chua', '400 g'],
        ['Muối', null],
      ]);
      for (const item of body) {
        expect(item).toMatchObject({
          checked: false,
          sourceRecipeId: String(recipeA.id),
          source: 'LOCAL',
          recipeTitleSnapshot: recipeA.title,
        });
      }
      expect(
        await t.prisma.shoppingItem.count({ where: { userId: u1.id } }),
      ).toBe(4);
    });

    it('from-recipe LOCAL: không có → 404, không có nguyên liệu → 400, thiếu source → 400; không ghi gì', async () => {
      for (const id of ['999999', 'abc']) {
        const res = await fromRecipe(u1, id);
        expect(res.status).toBe(404);
        expect(messagesOf(res)).toEqual([RECIPE_NOT_FOUND]);
      }

      const empty = await t.prisma.recipe.create({
        data: { authorId: u1.id, title: 'Rỗng', servings: 1, steps: 'Bước 1' },
      });
      const noIngredients = await fromRecipe(u1, empty.id);
      expect(noIngredients.status).toBe(400);
      expect(messagesOf(noIngredients)).toEqual([
        'Công thức này chưa có nguyên liệu để thêm',
      ]);

      const noSource = await http()
        .post(`/shopping-items/from-recipe/${recipeA.id}`)
        .set(bearer(u1));
      expect(noSource.status).toBe(400);

      expect(await t.prisma.shoppingItem.count()).toBe(0);
    });

    it('from-recipe SPOONACULAR: lấy nguyên liệu qua provider (fake), dùng tên tiếng Anh', async () => {
      const detail: RecipeDetail = {
        id: '715538',
        source: 'SPOONACULAR',
        title: 'Pasta',
        imageUrl: null,
        servings: 2,
        readyInMinutes: 20,
        diets: null,
        dishTypes: null,
        steps: [],
        videoUrl: null,
        ingredients: [
          {
            id: 1,
            nameVi: '200 g spaghetti',
            nameEn: 'spaghetti',
            quantity: 200,
            unit: 'g',
            sortOrder: 1,
          },
          {
            id: 2,
            nameVi: 'salt to taste',
            nameEn: null,
            quantity: null,
            unit: null,
            sortOrder: 2,
          },
        ],
        nutrition: null,
        nutritionCoverage: null,
        author: null,
      };
      const getById = jest
        .spyOn(t.spoonacular, 'getById')
        .mockResolvedValue(detail);

      const res = await fromRecipe(u1, '715538', 'SPOONACULAR');

      expect(res.status).toBe(201);
      expect(getById).toHaveBeenCalledWith('715538');
      expect(
        (res.body as ShoppingBody[]).map((i) => [
          i.name,
          i.quantity,
          i.source,
          i.sourceRecipeId,
          i.recipeTitleSnapshot,
        ]),
      ).toEqual([
        ['spaghetti', '200 g', 'SPOONACULAR', '715538', 'Pasta'],
        ['salt to taste', null, 'SPOONACULAR', '715538', 'Pasta'],
      ]);
    });

    it('from-recipe SPOONACULAR: provider báo 404 → 404, không ghi gì', async () => {
      const res = await fromRecipe(u1, '715538', 'SPOONACULAR');
      expect(res.status).toBe(404);
      expect(t.spoonacular.calls.map((c) => c.method)).toEqual(['getById']);
      expect(await t.prisma.shoppingItem.count()).toBe(0);
    });

    it('danh sách: chưa mua trước, trong mỗi nhóm mới thêm trước', async () => {
      const ids: Record<string, number> = {};
      for (const name of ['A', 'B', 'C', 'D']) {
        ids[name] = ((await add(u1, { name })).body as ShoppingBody).id;
      }
      for (const name of ['A', 'C']) {
        await http()
          .patch(`/shopping-items/${ids[name]}`)
          .set(bearer(u1))
          .send({ checked: true });
      }

      const res = await http().get('/shopping-items').set(bearer(u1));
      expect(res.status).toBe(200);
      expect(
        (res.body as ShoppingBody[]).map((i) => `${i.name}:${i.checked}`),
      ).toEqual(['D:false', 'B:false', 'C:true', 'A:true']);
    });

    it('PATCH: đánh dấu đã mua, sửa ghi chú, chuỗi rỗng xoá ghi chú; tên không đổi được', async () => {
      const item = (await add(u1, { name: 'Sữa', note: 'loại ít đường' }))
        .body as ShoppingBody;
      const patch = (body: Record<string, unknown>) =>
        http().patch(`/shopping-items/${item.id}`).set(bearer(u1)).send(body);

      const checked = await patch({ checked: true, name: 'Bia' });
      expect(checked.status).toBe(200);
      expect(checked.body).toMatchObject({
        name: 'Sữa',
        checked: true,
        note: 'loại ít đường',
      });

      const cleared = await patch({ note: '   ' });
      expect(cleared.status).toBe(200);
      expect(cleared.body).toMatchObject({ checked: true, note: null });

      expect(
        await t.prisma.shoppingItem.findUniqueOrThrow({
          where: { id: item.id },
        }),
      ).toMatchObject({ name: 'Sữa', checked: true, note: null });
    });

    it('PATCH rỗng hoặc sai kiểu → 400; id không có → 404; xoá 204 và xoá lại vẫn 204', async () => {
      const item = (await add(u1, { name: 'Sữa' })).body as ShoppingBody;

      const empty = await http()
        .patch(`/shopping-items/${item.id}`)
        .set(bearer(u1))
        .send({});
      expect(empty.status).toBe(400);
      expect(messagesOf(empty)).toEqual(['Không có thông tin để cập nhật']);

      const badType = await http()
        .patch(`/shopping-items/${item.id}`)
        .set(bearer(u1))
        .send({ checked: 'yes' });
      expect(badType.status).toBe(400);

      const missing = await http()
        .patch('/shopping-items/999999')
        .set(bearer(u1))
        .send({ checked: true });
      expect(missing.status).toBe(404);
      expect(messagesOf(missing)).toEqual(['Không tìm thấy mục mua sắm']);

      const del = await http()
        .delete(`/shopping-items/${item.id}`)
        .set(bearer(u1));
      expect(del.status).toBe(204);
      expect(await t.prisma.shoppingItem.count()).toBe(0);

      const again = await http()
        .delete(`/shopping-items/${item.id}`)
        .set(bearer(u1));
      expect(again.status).toBe(204);
    });

    it('U2 không thấy, không sửa (404), không xoá được (204 nhưng DB không đổi) mục của U1', async () => {
      const item = (await add(u1, { name: 'Sữa', note: 'của U1' }))
        .body as ShoppingBody;

      const list = await http().get('/shopping-items').set(bearer(u2));
      expect(list.status).toBe(200);
      expect(list.body).toEqual([]);

      const patch = await http()
        .patch(`/shopping-items/${item.id}`)
        .set(bearer(u2))
        .send({ checked: true, note: 'bị sửa' });
      expect(patch.status).toBe(404);

      const del = await http()
        .delete(`/shopping-items/${item.id}`)
        .set(bearer(u2));
      expect(del.status).toBe(204);

      expect(
        await t.prisma.shoppingItem.findUniqueOrThrow({
          where: { id: item.id },
        }),
      ).toMatchObject({ userId: u1.id, checked: false, note: 'của U1' });
    });
  });
});
