// Nhóm 4: Integration Test cho Recipes.
// AppModule thật + database recipe_it. Không mock AuthService, PrismaService,
// JwtAuthGuard hay JwtStrategy. Spoonacular là FakeSpoonacularProvider (Nhóm 0):
// mặc định search trả [], getById trả 404, parseIngredients trả null cho mọi dòng;
// từng test chỉ thay hành vi của fake bằng jest.spyOn rồi khôi phục ở afterEach.
//
// API Recipes thực tế (recipes.controller.ts, mọi route đều cần JWT):
//   POST   /recipes             tạo công thức LOCAL (tác giả = người đang đăng nhập)
//   GET    /recipes/search      LOCAL trước; LOCAL < 5 món ở trang đầu thì gộp Spoonacular
//   GET    /recipes/popular     món LOCAL nổi tiếng (Trang chủ)
//   GET    /recipes/mine        công thức của chính mình, cursor theo id giảm dần
//   GET    /recipes/:id?source= chi tiết LOCAL hoặc SPOONACULAR
//   PATCH  /recipes/:id         chỉ tác giả (403 với người khác, kể cả ADMIN)
//   DELETE /recipes/:id         chỉ tác giả, xoá cứng, recipe_ingredients CASCADE
//
// Luồng chính luôn đi qua HTTP. Prisma chỉ dùng để chuẩn bị fixture (danh mục
// ingredients, công thức cho phần tìm kiếm, review/favorite, ...) và xác minh DB.
import request from 'supertest';
import { createTestApp, TestApp } from './helpers/app';
import { createAuthedUser } from './helpers/auth';
import { resetDatabase } from './helpers/db';
import type {
  RankedRecipe,
  RecipeDetail,
} from '../../src/recipes/providers/recipe-provider.interface';

type IngredientBody = {
  id: number;
  nameVi: string;
  nameEn: string | null;
  quantity: number | null;
  unit: string | null;
  sortOrder: number;
};
type DetailBody = Omit<RecipeDetail, 'ingredients'> & {
  ingredients: IngredientBody[];
  rating: { average: number; count: number };
  favoriteId: number | null;
};
type SummaryBody = {
  id: string;
  source: 'LOCAL' | 'SPOONACULAR';
  title: string;
  matchedCount: number | null;
  totalIngredients: number | null;
  averageRating: number | null;
  reviewCount: number;
  isFavorite: boolean;
};
type SearchBody = {
  data: SummaryBody[];
  meta: {
    count: number;
    localCount: number;
    spoonacularCount: number;
    hasMore: boolean;
    nextCursor: number | null;
  };
};
type MineBody = {
  data: { id: number; title: string }[];
  meta: { nextCursor: number | null; hasMore: boolean };
};

const NOT_FOUND = 'Không tìm thấy công thức';
const NOT_OWNER = 'Bạn không có quyền với công thức này';
const MINE_KEYS = [
  'createdAt',
  'id',
  'imageUrl',
  'readyInMinutes',
  'servings',
  'title',
].sort();

describe('Recipes (integration, Nhóm 4)', () => {
  let t: TestApp;
  const http = () => request(t.app.getHttpServer());
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    t = await createTestApp();
  });

  // resetDatabase tự xác minh SELECT DATABASE() = recipe_it trước khi xoá.
  beforeEach(async () => {
    await resetDatabase(t.prisma);
    t.spoonacular.calls.length = 0;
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

  // ---------- fixture ----------

  // Danh mục nội bộ: trứng gà, 100 g = 155 kcal; 1 "quả" = 50 g.
  async function seedEggCatalog() {
    return t.prisma.ingredient.create({
      data: {
        nameVi: 'Trứng gà',
        nameEn: 'egg',
        commonUnit: 'quả',
        gramsPerCommonUnit: 50,
        nutrition: {
          create: {
            basisQuantity: 100,
            basisUnit: 'g',
            calories: 155,
            protein: 13,
            fat: 11,
            carbohydrates: 1.1,
          },
        },
      },
    });
  }

  async function seedTomatoCatalog() {
    return t.prisma.ingredient.create({
      data: { nameVi: 'Cà chua', nameEn: 'tomato' },
    });
  }

  // Công thức LOCAL ghi thẳng bằng Prisma, chỉ dùng làm dữ liệu nền cho tìm kiếm.
  async function seedRecipe(
    authorId: number,
    title: string,
    extra: {
      readyInMinutes?: number;
      diets?: string[];
      dishTypes?: string[];
      ingredients?: {
        nameVi: string;
        nameEn?: string;
        ingredientId?: number;
      }[];
    } = {},
  ) {
    const ingredients = extra.ingredients ?? [{ nameVi: 'Muối' }];
    return t.prisma.recipe.create({
      data: {
        authorId,
        title,
        servings: 2,
        steps: 'Bước 1',
        readyInMinutes: extra.readyInMinutes ?? null,
        diets: extra.diets,
        dishTypes: extra.dishTypes,
        ingredients: {
          create: ingredients.map((item, index) => ({
            nameVi: item.nameVi,
            nameEn: item.nameEn ?? null,
            ingredientId: item.ingredientId ?? null,
            sortOrder: index + 1,
          })),
        },
      },
    });
  }

  const validBody = () => ({
    title: 'Trứng chiên',
    servings: 2,
    steps: ['Đánh trứng'],
    ingredients: [{ nameVi: 'Muối' }],
  });

  async function createViaApi(
    token: string,
    body: Record<string, unknown> = validBody(),
  ): Promise<DetailBody> {
    const res = await http().post('/recipes').set(bearer(token)).send(body);
    expect(res.status).toBe(201);
    return res.body as DetailBody;
  }

  const spoonSummary = (
    id: string,
    extra: Partial<RankedRecipe> = {},
  ): RankedRecipe => ({
    id,
    source: 'SPOONACULAR',
    title: `Spoonacular ${id}`,
    imageUrl: `https://img.spoonacular.invalid/${id}.jpg`,
    readyInMinutes: 30,
    servings: 2,
    matchedCount: null,
    totalIngredients: null,
    averageRating: null,
    reviewCount: 0,
    ...extra,
  });

  // ---------- POST /recipes ----------

  describe('POST /recipes', () => {
    it('201: lưu đủ trường, nguyên liệu theo thứ tự, đối chiếu danh mục và tính dinh dưỡng', async () => {
      const egg = await seedEggCatalog();
      const user = await createAuthedUser(t.app, { name: 'Đầu bếp' });

      const res = await http()
        .post('/recipes')
        .set(bearer(user.token))
        .send({
          title: '  Trứng chiên hành  ',
          servings: 2,
          readyInMinutes: 15,
          diets: ['vegetarian'],
          dishTypes: ['main course'],
          steps: ['  Đánh trứng  ', '', '   ', 'Chiên vàng'],
          imageUrl: 'https://fake-cloudinary.invalid/trung.jpg',
          videoUrl: 'https://video.invalid/trung',
          ingredients: [
            { nameVi: 'Trứng gà', nameEn: 'Egg', quantity: 2, unit: 'quả' },
            { nameVi: 'Muối', quantity: 0.5, unit: 'thìa' },
          ],
        })
        .expect(201);

      const body = res.body as DetailBody;
      expect(body).toMatchObject({
        source: 'LOCAL',
        title: 'Trứng chiên hành',
        servings: 2,
        readyInMinutes: 15,
        diets: ['vegetarian'],
        dishTypes: ['main course'],
        steps: ['Đánh trứng', 'Chiên vàng'],
        imageUrl: 'https://fake-cloudinary.invalid/trung.jpg',
        videoUrl: 'https://video.invalid/trung',
        author: { id: user.id, name: 'Đầu bếp' },
        rating: { average: 0, count: 0 },
        favoriteId: null,
        // 2 quả x 50 g = 100 g trứng = 155 kcal, chia 2 khẩu phần.
        // "Muối" không có nameEn nên không quy đổi được -> PARTIAL.
        nutritionCoverage: 'PARTIAL',
        nutrition: {
          calories: 77.5,
          protein: 6.5,
          fat: 5.5,
          carbohydrates: 0.55,
        },
      });
      expect(
        body.ingredients.map((i) => [
          i.nameVi,
          i.quantity,
          i.unit,
          i.sortOrder,
        ]),
      ).toEqual([
        ['Trứng gà', 2, 'quả', 1],
        ['Muối', 0.5, 'thìa', 2],
      ]);

      // Database
      const row = await t.prisma.recipe.findUniqueOrThrow({
        where: { id: Number(body.id) },
        include: { ingredients: { orderBy: { sortOrder: 'asc' } } },
      });
      expect(row).toMatchObject({
        authorId: user.id,
        title: 'Trứng chiên hành',
        steps: 'Đánh trứng\nChiên vàng',
        diets: ['vegetarian'],
        dishTypes: ['main course'],
        nutritionCoverage: 'PARTIAL',
      });
      expect(row.nutritionUpdatedAt).not.toBeNull();
      expect(
        row.ingredients.map((i) => [
          i.nameVi,
          i.nameEn,
          Number(i.quantity),
          i.ingredientId,
        ]),
      ).toEqual([
        ['Trứng gà', 'Egg', 2, egg.id],
        ['Muối', null, 0.5, null],
      ]);
      // Không có dòng nào cần nguồn dự phòng nên không chạm Spoonacular.
      expect(t.spoonacular.calls).toEqual([]);

      // Chi tiết đọc lại trùng với response lúc tạo.
      const detail = await http()
        .get(`/recipes/${body.id}?source=LOCAL`)
        .set(bearer(user.token))
        .expect(200);
      expect(detail.body).toEqual(body);
    });

    it('201: payload tối thiểu; nguyên liệu lạ có nameEn thì hỏi nguồn dự phòng (fake), coverage NONE', async () => {
      const user = await createAuthedUser(t.app);

      const body = await createViaApi(user.token, {
        title: 'Thịt kho',
        servings: 4,
        steps: ['Kho thịt'],
        ingredients: [
          { nameVi: 'Ba chỉ', nameEn: 'pork belly', quantity: 200, unit: 'g' },
        ],
      });

      expect(body).toMatchObject({
        readyInMinutes: null,
        diets: null,
        dishTypes: null,
        imageUrl: null,
        videoUrl: null,
        nutrition: null,
        nutritionCoverage: 'NONE',
      });
      expect(t.spoonacular.calls).toEqual([
        { method: 'parseIngredients', args: [['200 g pork belly']] },
      ]);

      const row = await t.prisma.recipe.findUniqueOrThrow({
        where: { id: Number(body.id) },
      });
      expect(row).toMatchObject({
        readyInMinutes: null,
        diets: null,
        dishTypes: null,
        nutrition: null,
        nutritionCoverage: 'NONE',
      });
    });

    it('trường hệ thống client tự gửi (id, authorId, userId, nutrition, ...) bị bỏ qua', async () => {
      const victim = await createAuthedUser(t.app);
      const user = await createAuthedUser(t.app);

      const body = await createViaApi(user.token, {
        ...validBody(),
        id: 999999,
        authorId: victim.id,
        userId: victim.id,
        author: { id: victim.id },
        role: 'ADMIN',
        nutrition: { calories: 9999 },
        nutritionCoverage: 'FULL',
        ingredients: [
          {
            nameVi: 'Muối',
            id: 777,
            recipeId: 1,
            ingredientId: 4242,
            sortOrder: 99,
          },
        ],
      });

      expect(body.id).not.toBe('999999');
      expect(body.author?.id).toBe(user.id);
      const rows = await t.prisma.recipe.findMany({
        include: { ingredients: true },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        authorId: user.id,
        nutrition: null,
        nutritionCoverage: 'NONE',
      });
      expect(rows[0].ingredients[0]).toMatchObject({
        ingredientId: null,
        sortOrder: 1,
        recipeId: rows[0].id,
      });
      expect(rows[0].ingredients[0].id).not.toBe(777);
      const me = await t.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(me.role).toBe('USER');
    });

    it('401 khi không có token hoặc token sai; không ghi gì', async () => {
      await http().post('/recipes').send(validBody()).expect(401);
      await http()
        .post('/recipes')
        .set(bearer('not.a.jwt'))
        .send(validBody())
        .expect(401);
      expect(await t.prisma.recipe.count()).toBe(0);
    });

    it('400 với dữ liệu không hợp lệ; không ghi gì', async () => {
      const user = await createAuthedUser(t.app);
      const cases: [string, Record<string, unknown>, string][] = [
        ['thiếu title', { title: undefined }, 'Tên món là bắt buộc'],
        ['title chỉ có khoảng trắng', { title: '   ' }, 'Tên món là bắt buộc'],
        [
          'title quá 255 ký tự',
          { title: 'a'.repeat(256) },
          'Tên món tối đa 255 ký tự',
        ],
        [
          'thiếu servings',
          { servings: undefined },
          'Số khẩu phần phải là số nguyên',
        ],
        ['servings = 0', { servings: 0 }, 'Số khẩu phần phải từ 1 trở lên'],
        ['servings lẻ', { servings: 1.5 }, 'Số khẩu phần phải là số nguyên'],
        [
          'readyInMinutes = 0',
          { readyInMinutes: 0 },
          'Thời gian nấu phải từ 1 phút trở lên',
        ],
        [
          'diets không phải mảng',
          { diets: 'vegan' },
          'Chế độ ăn phải là danh sách',
        ],
        ['steps rỗng', { steps: [] }, 'Cần ít nhất 1 bước thực hiện'],
        [
          'steps chỉ có khoảng trắng',
          { steps: ['  '] },
          'Cần ít nhất 1 bước thực hiện',
        ],
        ['ingredients rỗng', { ingredients: [] }, 'Cần ít nhất 1 nguyên liệu'],
        [
          'nguyên liệu thiếu nameVi',
          { ingredients: [{ quantity: 1 }] },
          'Tên nguyên liệu tiếng Việt là bắt buộc',
        ],
        [
          'quantity âm',
          { ingredients: [{ nameVi: 'Muối', quantity: -1 }] },
          'Số lượng không được âm',
        ],
        [
          'imageUrl sai',
          { imageUrl: 'not-a-url' },
          'Ảnh món ăn phải là đường dẫn hợp lệ',
        ],
      ];

      for (const [label, patch, message] of cases) {
        const res = await http()
          .post('/recipes')
          .set(bearer(user.token))
          .send({ ...validBody(), ...patch });
        expect({ label, status: res.status }).toEqual({ label, status: 400 });
        // Lỗi của phần tử lồng nhau có tiền tố "ingredients.0.".
        const messages = (res.body as { message: string[] }).message;
        expect({
          label,
          ok: messages.some((m) => m.endsWith(message)),
        }).toEqual({ label, ok: true });
      }
      expect(await t.prisma.recipe.count()).toBe(0);
      expect(await t.prisma.recipeIngredient.count()).toBe(0);
    });
  });

  // ---------- GET /recipes/search ----------

  describe('GET /recipes/search', () => {
    it('400 khi thiếu tiêu chí hoặc tham số sai; không gọi Spoonacular', async () => {
      const user = await createAuthedUser(t.app);
      const tooMany = Array.from({ length: 21 }, (_, i) => `i${i}`).join(',');
      const queries = [
        '',
        'name=%20%20',
        'ingredients=%20,%20',
        'name=a&diet=keto',
        'name=a&maxReadyTime=20',
        'name=a&type=snack',
        'name=a&limit=0',
        'name=a&limit=21',
        'name=a&cursor=-1',
        'name=a&cursor=101',
        `ingredients=${tooMany}`,
        `name=${'a'.repeat(101)}`,
      ];
      for (const q of queries) {
        const res = await http()
          .get(`/recipes/search?${q}`)
          .set(bearer(user.token));
        expect({ q, status: res.status }).toEqual({ q, status: 400 });
      }
      expect(t.spoonacular.calls).toEqual([]);
      await http().get('/recipes/search?name=a').expect(401);
    });

    it('theo tên: không phân biệt hoa thường/dấu, "d" khớp "đ", xếp trùng-đầu trước chứa', async () => {
      const user = await createAuthedUser(t.app);
      const other = await createAuthedUser(t.app);
      const r1 = await seedRecipe(other.id, 'Canh trứng cà chua');
      const r2 = await seedRecipe(other.id, 'Trứng chiên hành');
      const tofu = await seedRecipe(other.id, 'Đậu hũ sốt cà');
      await seedRecipe(other.id, 'Phở bò');
      // Điểm đánh giá và yêu thích lấy từ bảng thật.
      await t.prisma.recipeReview.create({
        data: {
          userId: other.id,
          recipeId: String(r1.id),
          source: 'LOCAL',
          titleSnapshot: r1.title,
          rating: 4,
        },
      });
      await t.prisma.favorite.create({
        data: {
          userId: user.id,
          recipeId: String(r1.id),
          source: 'LOCAL',
          titleSnapshot: r1.title,
        },
      });
      await t.prisma.favorite.create({
        data: {
          userId: other.id,
          recipeId: String(r2.id),
          source: 'LOCAL',
          titleSnapshot: r2.title,
        },
      });

      const res = await http()
        .get('/recipes/search?name=TRUNG')
        .set(bearer(user.token))
        .expect(200);
      const body = res.body as SearchBody;
      expect(body.data.map((r) => [r.id, r.source])).toEqual([
        [String(r2.id), 'LOCAL'],
        [String(r1.id), 'LOCAL'],
      ]);
      expect(body.data[1]).toMatchObject({
        averageRating: 4,
        reviewCount: 1,
        isFavorite: true,
      });
      // Yêu thích của người khác không tính cho mình.
      expect(body.data[0]).toMatchObject({
        averageRating: null,
        reviewCount: 0,
        isFavorite: false,
      });
      expect(body.data[0].matchedCount).toBeNull();
      expect(body.meta).toEqual({
        count: 2,
        localCount: 2,
        spoonacularCount: 0,
        hasMore: false,
        nextCursor: null,
      });
      // LOCAL < 5 món nên có hỏi Spoonacular (fake, trả rỗng) với đúng tiêu chí.
      expect(t.spoonacular.calls).toHaveLength(1);
      expect(t.spoonacular.calls[0].args[0]).toMatchObject({
        name: 'TRUNG',
        limit: 10,
        ingredients: [],
      });

      const dau = await http()
        .get('/recipes/search?name=dau')
        .set(bearer(user.token))
        .expect(200);
      expect((dau.body as SearchBody).data.map((r) => r.id)).toEqual([
        String(tofu.id),
      ]);
    });

    it('theo nguyên liệu: khớp qua ingredient_id, name_en hoặc name_vi của danh mục; xếp theo số khớp', async () => {
      const user = await createAuthedUser(t.app);
      const egg = await seedEggCatalog();
      const tomato = await seedTomatoCatalog();
      // A: khớp cả 2 qua ingredient_id, tổng 2 nguyên liệu.
      const a = await seedRecipe(user.id, 'Món A', {
        ingredients: [
          { nameVi: 'Trứng', ingredientId: egg.id },
          { nameVi: 'Cà', ingredientId: tomato.id },
        ],
      });
      // B: khớp trứng qua name_vi của danh mục, thiếu 0.
      const b = await seedRecipe(user.id, 'Món B', {
        ingredients: [{ nameVi: 'Trứng gà' }],
      });
      // C: khớp cà chua qua name_en của dòng, thiếu 1.
      const c = await seedRecipe(user.id, 'Món C', {
        ingredients: [{ nameVi: 'Cà', nameEn: 'tomato' }, { nameVi: 'Muối' }],
      });
      await seedRecipe(user.id, 'Món D', { ingredients: [{ nameVi: 'Muối' }] });

      const res = await http()
        .get('/recipes/search?ingredients=%20Egg%20,TOMATO,egg')
        .set(bearer(user.token))
        .expect(200);
      const body = res.body as SearchBody;
      expect(
        body.data.map((r) => [r.id, r.matchedCount, r.totalIngredients]),
      ).toEqual([
        [String(a.id), 2, 2],
        [String(b.id), 1, 1],
        [String(c.id), 1, 2],
      ]);
      // Tham số được chuẩn hoá (trim, lowercase, bỏ trùng) trước khi tới provider.
      expect(t.spoonacular.calls[0].args[0]).toMatchObject({
        ingredients: ['egg', 'tomato'],
      });

      const none = await http()
        .get('/recipes/search?ingredients=durian')
        .set(bearer(user.token))
        .expect(200);
      expect(none.body).toEqual({
        data: [],
        meta: {
          count: 0,
          localCount: 0,
          spoonacularCount: 0,
          hasMore: false,
          nextCursor: null,
        },
      });
    });

    it('bộ lọc diet, type, maxReadyTime chạy trên cột JSON/INT thật của MySQL', async () => {
      const user = await createAuthedUser(t.app);
      const r1 = await seedRecipe(user.id, 'Món 1', {
        diets: ['vegetarian'],
        dishTypes: ['soup'],
        readyInMinutes: 20,
      });
      await seedRecipe(user.id, 'Món 2', {
        diets: ['vegan'],
        dishTypes: ['soup'],
        readyInMinutes: 20,
      });
      const r3 = await seedRecipe(user.id, 'Món 3', {
        diets: ['vegetarian', 'gluten-free'],
        dishTypes: ['main course'],
        readyInMinutes: 50,
      });
      await seedRecipe(user.id, 'Món 4');

      const ids = async (q: string) => {
        const res = await http()
          .get(`/recipes/search?name=mon&${q}`)
          .set(bearer(user.token))
          .expect(200);
        return (res.body as SearchBody).data.map((r) => r.id).sort();
      };
      expect(await ids('diet=vegetarian')).toEqual(
        [String(r1.id), String(r3.id)].sort(),
      );
      expect(await ids('diet=vegetarian&type=soup')).toEqual([String(r1.id)]);
      expect(await ids('diet=gluten-free&maxReadyTime=30')).toEqual([]);
      expect(await ids('type=main%20course&maxReadyTime=60')).toEqual([
        String(r3.id),
      ]);
      // Bộ lọc cũng được chuyển nguyên cho Spoonacular.
      expect(t.spoonacular.calls.at(-1)?.args[0]).toMatchObject({
        type: 'main course',
        maxReadyTime: 60,
      });
    });

    it('LOCAL >= 5 món: phân trang bằng cursor, không gọi Spoonacular', async () => {
      const user = await createAuthedUser(t.app);
      const all: string[] = [];
      for (let i = 1; i <= 7; i++) {
        all.push(String((await seedRecipe(user.id, `Bánh số ${i}`)).id));
      }

      const page = async (cursor?: number) => {
        const q = cursor === undefined ? '' : `&cursor=${cursor}`;
        const res = await http()
          .get(`/recipes/search?name=banh&limit=3${q}`)
          .set(bearer(user.token))
          .expect(200);
        return res.body as SearchBody;
      };
      const p1 = await page();
      expect(p1.meta).toMatchObject({ count: 3, hasMore: true, nextCursor: 3 });
      const p2 = await page(3);
      expect(p2.meta).toMatchObject({ count: 3, hasMore: true, nextCursor: 6 });
      const p3 = await page(6);
      expect(p3.meta).toMatchObject({
        count: 1,
        hasMore: false,
        nextCursor: null,
      });

      const seen = [...p1.data, ...p2.data, ...p3.data].map((r) => r.id);
      expect(new Set(seen).size).toBe(7);
      expect([...seen].sort()).toEqual([...all].sort());
      expect(t.spoonacular.calls).toEqual([]);

      const beyond = await page(50);
      expect(beyond.data).toEqual([]);
      expect(beyond.meta.hasMore).toBe(false);
    });

    it('LOCAL < 5 món: gộp kết quả fake Spoonacular, sắp theo độ phù hợp, không ghi gì vào recipes', async () => {
      const user = await createAuthedUser(t.app);
      const egg = await seedEggCatalog();
      const local = await seedRecipe(user.id, 'Trứng luộc', {
        ingredients: [
          { nameVi: 'Trứng', ingredientId: egg.id },
          { nameVi: 'Muối' },
          { nameVi: 'Tiêu' },
        ],
      });
      await t.prisma.favorite.create({
        data: {
          userId: user.id,
          recipeId: '654321',
          source: 'SPOONACULAR',
          titleSnapshot: 'Egg salad',
        },
      });
      const searchSpy = jest
        .spyOn(t.spoonacular, 'search')
        .mockResolvedValue([
          spoonSummary('654321', { matchedCount: 2, totalIngredients: 3 }),
          spoonSummary('111', { matchedCount: 1, totalIngredients: 1 }),
        ]);

      const res = await http()
        .get('/recipes/search?ingredients=egg,tomato&limit=1')
        .set(bearer(user.token))
        .expect(200);
      const body = res.body as SearchBody;

      expect(searchSpy).toHaveBeenCalledTimes(1);
      expect(body.data.map((r) => `${r.source}:${r.id}`)).toEqual([
        'SPOONACULAR:654321',
        'SPOONACULAR:111',
        `LOCAL:${local.id}`,
      ]);
      expect(body.data[0].isFavorite).toBe(true);
      expect(body.data[1].isFavorite).toBe(false);
      // Hành vi hiện tại: nhánh gộp không cắt theo limit (limit=1 vẫn trả 3 món).
      expect(body.meta).toEqual({
        count: 3,
        localCount: 1,
        spoonacularCount: 2,
        hasMore: false,
        nextCursor: null,
      });
      expect(await t.prisma.recipe.count()).toBe(1);
    });

    it('Spoonacular lỗi thì vẫn trả 200 với món LOCAL', async () => {
      const user = await createAuthedUser(t.app);
      const local = await seedRecipe(user.id, 'Gà luộc');
      jest
        .spyOn(t.spoonacular, 'search')
        .mockRejectedValue(new Error('fake Spoonacular hết quota'));

      const res = await http()
        .get('/recipes/search?name=ga')
        .set(bearer(user.token))
        .expect(200);
      const body = res.body as SearchBody;
      expect(body.data.map((r) => r.id)).toEqual([String(local.id)]);
      expect(body.meta).toMatchObject({ localCount: 1, spoonacularCount: 0 });
    });
  });

  // ---------- GET /recipes/popular ----------

  describe('GET /recipes/popular', () => {
    it('xếp theo lượt yêu thích rồi điểm đánh giá, thiếu thì bù món mới nhất; không gọi Spoonacular', async () => {
      const user = await createAuthedUser(t.app);
      const fan = await createAuthedUser(t.app);
      const old = await seedRecipe(user.id, 'Cũ');
      const rated = await seedRecipe(user.id, 'Được chấm điểm');
      const loved = await seedRecipe(user.id, 'Được yêu thích');
      const newest = await seedRecipe(user.id, 'Mới nhất');
      for (const u of [user, fan]) {
        await t.prisma.favorite.create({
          data: {
            userId: u.id,
            recipeId: String(loved.id),
            source: 'LOCAL',
            titleSnapshot: loved.title,
          },
        });
      }
      await t.prisma.recipeReview.create({
        data: {
          userId: fan.id,
          recipeId: String(rated.id),
          source: 'LOCAL',
          titleSnapshot: rated.title,
          rating: 5,
        },
      });

      const res = await http()
        .get('/recipes/popular?limit=3')
        .set(bearer(user.token))
        .expect(200);
      const body = res.body as SearchBody;
      expect(body.data.map((r) => r.id)).toEqual([
        String(loved.id),
        String(rated.id),
        String(newest.id),
      ]);
      expect(body.data[0].isFavorite).toBe(true);
      expect(body.data.map((r) => r.id)).not.toContain(String(old.id));
      expect(body.meta).toMatchObject({
        count: 3,
        hasMore: false,
        nextCursor: null,
      });
      expect(t.spoonacular.calls).toEqual([]);

      await http()
        .get('/recipes/popular?limit=21')
        .set(bearer(user.token))
        .expect(400);
      await http().get('/recipes/popular').expect(401);
    });
  });

  // ---------- GET /recipes/:id ----------

  describe('GET /recipes/:id', () => {
    it('LOCAL: rating bỏ qua người đánh giá đã xoá mềm, favoriteId của chính mình, "007" = "7"', async () => {
      const author = await createAuthedUser(t.app, { name: 'Tác giả' });
      const viewer = await createAuthedUser(t.app);
      const r1 = await createAuthedUser(t.app);
      const ghost = await createAuthedUser(t.app);
      const recipe = await createViaApi(author.token, {
        ...validBody(),
        ingredients: [
          { nameVi: 'Trứng' },
          { nameVi: 'Muối' },
          { nameVi: 'Dầu' },
        ],
      });
      for (const [u, rating] of [
        [r1, 4],
        [ghost, 1],
      ] as const) {
        await t.prisma.recipeReview.create({
          data: {
            userId: u.id,
            recipeId: recipe.id,
            source: 'LOCAL',
            titleSnapshot: recipe.title,
            rating,
          },
        });
      }
      await t.prisma.user.update({
        where: { id: ghost.id },
        data: { deletedAt: new Date() },
      });
      const fav = await t.prisma.favorite.create({
        data: {
          userId: viewer.id,
          recipeId: recipe.id,
          source: 'LOCAL',
          titleSnapshot: recipe.title,
        },
      });

      const res = await http()
        .get(`/recipes/00${recipe.id}?source=LOCAL`)
        .set(bearer(viewer.token))
        .expect(200);
      const body = res.body as DetailBody;
      expect(body).toMatchObject({
        id: recipe.id,
        source: 'LOCAL',
        author: { id: author.id, name: 'Tác giả' },
        rating: { average: 4, count: 1 },
        favoriteId: fav.id,
      });
      expect(body.ingredients.map((i) => [i.nameVi, i.sortOrder])).toEqual([
        ['Trứng', 1],
        ['Muối', 2],
        ['Dầu', 3],
      ]);

      // Tác giả xem: chưa lưu yêu thích.
      const own = await http()
        .get(`/recipes/${recipe.id}?source=LOCAL`)
        .set(bearer(author.token))
        .expect(200);
      expect((own.body as DetailBody).favoriteId).toBeNull();

      // Tác giả bị xoá mềm: công thức vẫn xem được, author = null.
      await t.prisma.user.update({
        where: { id: author.id },
        data: { deletedAt: new Date() },
      });
      const orphan = await http()
        .get(`/recipes/${recipe.id}?source=LOCAL`)
        .set(bearer(viewer.token))
        .expect(200);
      expect((orphan.body as DetailBody).author).toBeNull();
    });

    it('404 khi không tồn tại / id sai định dạng; 400 khi thiếu hoặc sai source; 401 khi không có token', async () => {
      const user = await createAuthedUser(t.app);
      const recipe = await createViaApi(user.token);

      for (const id of ['999999', 'abc', '1.5', '-1']) {
        const res = await http()
          .get(`/recipes/${id}?source=LOCAL`)
          .set(bearer(user.token));
        expect({ id, status: res.status }).toEqual({ id, status: 404 });
        expect((res.body as { message: string }).message).toBe(NOT_FOUND);
      }
      for (const q of ['', '?source=local', '?source=OTHER']) {
        const res = await http()
          .get(`/recipes/${recipe.id}${q}`)
          .set(bearer(user.token));
        expect({ q, status: res.status }).toEqual({ q, status: 400 });
      }
      await http().get(`/recipes/${recipe.id}?source=LOCAL`).expect(401);
    });

    it('SPOONACULAR: lấy từ fake, ghép rating/favorite từ DB, không tạo dòng recipes nào', async () => {
      const user = await createAuthedUser(t.app);
      const reviewer = await createAuthedUser(t.app);

      // Fake mặc định: 404.
      await http()
        .get('/recipes/654321?source=SPOONACULAR')
        .set(bearer(user.token))
        .expect(404);

      const detail: RecipeDetail = {
        id: '654321',
        source: 'SPOONACULAR',
        title: 'Egg salad',
        imageUrl: 'https://img.spoonacular.invalid/654321.jpg',
        servings: 2,
        readyInMinutes: 10,
        diets: ['vegetarian'],
        dishTypes: ['side dish'],
        steps: ['Mix'],
        videoUrl: null,
        ingredients: [
          {
            id: 1,
            nameVi: 'egg',
            nameEn: 'egg',
            quantity: 2,
            unit: null,
            sortOrder: 1,
          },
        ],
        nutrition: null,
        nutritionCoverage: null,
        author: null,
      };
      const getSpy = jest
        .spyOn(t.spoonacular, 'getById')
        .mockResolvedValue(detail);
      await t.prisma.recipeReview.create({
        data: {
          userId: reviewer.id,
          recipeId: '654321',
          source: 'SPOONACULAR',
          titleSnapshot: 'Egg salad',
          rating: 5,
        },
      });
      // Cùng id nhưng nguồn LOCAL: không được tính vào món Spoonacular.
      await t.prisma.recipeReview.create({
        data: {
          userId: user.id,
          recipeId: '654321',
          source: 'LOCAL',
          titleSnapshot: 'x',
          rating: 1,
        },
      });
      const fav = await t.prisma.favorite.create({
        data: {
          userId: user.id,
          recipeId: '654321',
          source: 'SPOONACULAR',
          titleSnapshot: 'Egg salad',
        },
      });

      const res = await http()
        .get('/recipes/654321?source=SPOONACULAR')
        .set(bearer(user.token))
        .expect(200);
      expect(getSpy).toHaveBeenCalledWith('654321');
      expect(res.body).toEqual({
        ...detail,
        rating: { average: 5, count: 1 },
        favoriteId: fav.id,
      });
      expect(await t.prisma.recipe.count()).toBe(0);
      expect(await t.prisma.recipeIngredient.count()).toBe(0);
      expect(await t.prisma.ingredient.count()).toBe(0);
    });
  });

  // ---------- Điểm đánh giá: bỏ qua review của người đã xoá mềm ----------
  // Regression: trước đây search/popular vẫn tính review của user đã xoá mềm,
  // trong khi GET /recipes/:id thì bỏ qua.

  describe('Điểm đánh giá nhất quán giữa chi tiết, tìm kiếm và popular', () => {
    async function review(userId: number, recipeId: number, rating: number) {
      await t.prisma.recipeReview.create({
        data: {
          userId,
          recipeId: String(recipeId),
          source: 'LOCAL',
          titleSnapshot: 'snapshot',
          rating,
        },
      });
    }
    const softDelete = (id: number) =>
      t.prisma.user.update({ where: { id }, data: { deletedAt: new Date() } });

    async function ratingsEverywhere(token: string, recipeId: number) {
      const detail = await http()
        .get(`/recipes/${recipeId}?source=LOCAL`)
        .set(bearer(token))
        .expect(200);
      const search = await http()
        .get('/recipes/search?name=bun')
        .set(bearer(token))
        .expect(200);
      const popular = await http()
        .get('/recipes/popular?limit=20')
        .set(bearer(token))
        .expect(200);
      const pick = (body: SearchBody) => {
        const item = body.data.find((r) => r.id === String(recipeId));
        return item && [item.averageRating, item.reviewCount];
      };
      return {
        detail: (detail.body as DetailBody).rating,
        search: pick(search.body as SearchBody),
        popular: pick(popular.body as SearchBody),
      };
    }

    it('4 sao (còn hoạt động) + 1 sao (đã xoá mềm): cả 3 API đều là 4 / 1', async () => {
      const viewer = await createAuthedUser(t.app);
      const active = await createAuthedUser(t.app);
      const ghost = await createAuthedUser(t.app);
      const recipe = await seedRecipe(viewer.id, 'Bún chả');
      await review(active.id, recipe.id, 4);
      await review(ghost.id, recipe.id, 1);
      await softDelete(ghost.id);

      expect(await ratingsEverywhere(viewer.token, recipe.id)).toEqual({
        detail: { average: 4, count: 1 },
        search: [4, 1],
        popular: [4, 1],
      });
      // Chỉ bỏ qua khi tính điểm, review trong DB vẫn còn nguyên.
      expect(await t.prisma.recipeReview.count()).toBe(2);
    });

    it('chỉ có review của người đã xoá mềm: coi như chưa có đánh giá', async () => {
      const viewer = await createAuthedUser(t.app);
      const ghost = await createAuthedUser(t.app);
      const recipe = await seedRecipe(viewer.id, 'Bún riêu');
      await review(ghost.id, recipe.id, 5);
      await softDelete(ghost.id);

      // Quy ước hiện tại: chi tiết { average: 0, count: 0 }; thẻ món
      // averageRating null, reviewCount 0.
      expect(await ratingsEverywhere(viewer.token, recipe.id)).toEqual({
        detail: { average: 0, count: 0 },
        search: [null, 0],
        popular: [null, 0],
      });
      expect(await t.prisma.recipeReview.count()).toBe(1);
    });

    it('review của người còn hoạt động vẫn được tính đủ (trung bình làm tròn 1 chữ số)', async () => {
      const viewer = await createAuthedUser(t.app);
      const a = await createAuthedUser(t.app);
      const b = await createAuthedUser(t.app);
      const c = await createAuthedUser(t.app);
      const recipe = await seedRecipe(viewer.id, 'Bún bò');
      await review(a.id, recipe.id, 5);
      await review(b.id, recipe.id, 4);
      await review(c.id, recipe.id, 4);

      expect(await ratingsEverywhere(viewer.token, recipe.id)).toEqual({
        detail: { average: 4.3, count: 3 },
        search: [4.3, 3],
        popular: [4.3, 3],
      });
    });

    it('thứ tự xếp hạng ở tìm kiếm và popular chỉ dựa trên review còn được tính', async () => {
      const viewer = await createAuthedUser(t.app);
      const active = await createAuthedUser(t.app);
      const ghosts = [
        await createAuthedUser(t.app),
        await createAuthedUser(t.app),
        await createAuthedUser(t.app),
      ];
      // X: 3 sao thật. Y: 2 sao thật + 3 lần 5 sao của user đã xoá (nếu tính
      // nhầm thì 4.25, vượt X). Z: chỉ có 5 sao của user đã xoá.
      const x = await seedRecipe(viewer.id, 'Bún X');
      const y = await seedRecipe(viewer.id, 'Bún Y');
      const z = await seedRecipe(viewer.id, 'Bún Z');
      await review(active.id, x.id, 3);
      await review(active.id, y.id, 2);
      for (const g of ghosts) await review(g.id, y.id, 5);
      await review(ghosts[0].id, z.id, 5);
      for (const g of ghosts) await softDelete(g.id);

      const search = await http()
        .get('/recipes/search?name=bun')
        .set(bearer(viewer.token))
        .expect(200);
      expect(
        (search.body as SearchBody).data.map((r) => [
          r.id,
          r.averageRating,
          r.reviewCount,
        ]),
      ).toEqual([
        [String(x.id), 3, 1],
        [String(y.id), 2, 1],
        [String(z.id), null, 0],
      ]);

      // Popular: X, Y có tín hiệu (đánh giá còn được tính); Z không còn tín hiệu
      // nên chỉ xuất hiện ở phần bù món mới nhất.
      const popular = await http()
        .get('/recipes/popular?limit=3')
        .set(bearer(viewer.token))
        .expect(200);
      expect(
        (popular.body as SearchBody).data.map((r) => [
          r.id,
          r.averageRating,
          r.reviewCount,
        ]),
      ).toEqual([
        [String(x.id), 3, 1],
        [String(y.id), 2, 1],
        [String(z.id), null, 0],
      ]);
      expect(await t.prisma.recipeReview.count()).toBe(6);
    });
  });

  // ---------- GET /recipes/mine ----------

  describe('GET /recipes/mine', () => {
    it('chỉ công thức của mình, id giảm dần, đúng 6 trường, phân trang cursor', async () => {
      const me = await createAuthedUser(t.app);
      const other = await createAuthedUser(t.app);
      const mine: number[] = [];
      for (let i = 1; i <= 3; i++) {
        mine.push(
          Number(
            (
              await createViaApi(me.token, {
                ...validBody(),
                title: `Của tôi ${i}`,
              })
            ).id,
          ),
        );
        await createViaApi(other.token, {
          ...validBody(),
          title: `Của người khác ${i}`,
        });
      }
      mine.reverse();

      const p1 = await http()
        .get('/recipes/mine?limit=2')
        .set(bearer(me.token))
        .expect(200);
      const b1 = p1.body as MineBody;
      expect(b1.data.map((r) => r.id)).toEqual(mine.slice(0, 2));
      expect(b1.meta).toEqual({ nextCursor: mine[1], hasMore: true });
      for (const item of b1.data) {
        expect(Object.keys(item).sort()).toEqual(MINE_KEYS);
      }

      const p2 = await http()
        .get(`/recipes/mine?limit=2&cursor=${b1.meta.nextCursor}`)
        .set(bearer(me.token))
        .expect(200);
      const b2 = p2.body as MineBody;
      expect(b2.data.map((r) => r.id)).toEqual(mine.slice(2));
      expect(b2.meta).toEqual({ nextCursor: null, hasMore: false });

      const all = await http()
        .get('/recipes/mine')
        .set(bearer(me.token))
        .expect(200);
      expect((all.body as MineBody).data.map((r) => r.title)).toEqual([
        'Của tôi 3',
        'Của tôi 2',
        'Của tôi 1',
      ]);
    });

    it('danh sách rỗng; 401 không có token; 400 tham số sai', async () => {
      const user = await createAuthedUser(t.app);
      const res = await http()
        .get('/recipes/mine')
        .set(bearer(user.token))
        .expect(200);
      expect(res.body).toEqual({
        data: [],
        meta: { nextCursor: null, hasMore: false },
      });

      await http().get('/recipes/mine').expect(401);
      for (const q of ['limit=0', 'limit=51', 'cursor=abc']) {
        const r = await http()
          .get(`/recipes/mine?${q}`)
          .set(bearer(user.token));
        expect({ q, status: r.status }).toEqual({ q, status: 400 });
      }
    });
  });

  // ---------- PATCH /recipes/:id ----------

  describe('PATCH /recipes/:id', () => {
    it('sửa một phần: chỉ đổi trường gửi lên, giữ nguyên dòng nguyên liệu và dinh dưỡng', async () => {
      await seedEggCatalog();
      const user = await createAuthedUser(t.app);
      const created = await createViaApi(user.token, {
        ...validBody(),
        readyInMinutes: 10,
        imageUrl: 'https://fake-cloudinary.invalid/a.jpg',
        ingredients: [
          { nameVi: 'Trứng', nameEn: 'egg', quantity: 2, unit: 'quả' },
        ],
      });
      const before = await t.prisma.recipe.findUniqueOrThrow({
        where: { id: Number(created.id) },
        include: { ingredients: true },
      });

      const res = await http()
        .patch(`/recipes/${created.id}`)
        .set(bearer(user.token))
        .send({
          title: ' Trứng ốp la ',
          steps: ['Đập trứng', 'Ốp la'],
          readyInMinutes: null,
        })
        .expect(200);
      const body = res.body as DetailBody;
      expect(body).toMatchObject({
        id: created.id,
        title: 'Trứng ốp la',
        steps: ['Đập trứng', 'Ốp la'],
        readyInMinutes: null,
        imageUrl: 'https://fake-cloudinary.invalid/a.jpg',
        servings: 2,
        nutritionCoverage: 'FULL',
      });

      const after = await t.prisma.recipe.findUniqueOrThrow({
        where: { id: Number(created.id) },
        include: { ingredients: true },
      });
      expect(after).toMatchObject({
        title: 'Trứng ốp la',
        steps: 'Đập trứng\nỐp la',
        readyInMinutes: null,
        imageUrl: before.imageUrl,
        servings: before.servings,
        authorId: user.id,
      });
      expect(after.nutritionUpdatedAt).toEqual(before.nutritionUpdatedAt);
      expect(after.ingredients).toEqual(before.ingredients);
    });

    it('gửi lại y nguyên nguyên liệu (2 so với DECIMAL 2.00) thì giữ dòng cũ, không tính lại', async () => {
      const egg = await seedEggCatalog();
      const user = await createAuthedUser(t.app);
      const ingredients = [
        { nameVi: 'Trứng', nameEn: 'egg', quantity: 2, unit: 'quả' },
      ];
      const created = await createViaApi(user.token, {
        ...validBody(),
        ingredients,
      });
      const before = await t.prisma.recipe.findUniqueOrThrow({
        where: { id: Number(created.id) },
        include: { ingredients: true },
      });
      expect(before.ingredients[0].ingredientId).toBe(egg.id);

      await http()
        .patch(`/recipes/${created.id}`)
        .set(bearer(user.token))
        .send({ ...validBody(), ingredients })
        .expect(200);

      const after = await t.prisma.recipe.findUniqueOrThrow({
        where: { id: Number(created.id) },
        include: { ingredients: true },
      });
      expect(after.ingredients).toEqual(before.ingredients);
      expect(after.nutritionUpdatedAt).toEqual(before.nutritionUpdatedAt);
    });

    it('đổi nguyên liệu và khẩu phần: tạo lại dòng theo thứ tự mới, đối chiếu danh mục, tính lại dinh dưỡng', async () => {
      const egg = await seedEggCatalog();
      const user = await createAuthedUser(t.app);
      const created = await createViaApi(user.token, {
        ...validBody(),
        servings: 2,
        ingredients: [{ nameVi: 'Muối' }, { nameVi: 'Tiêu' }],
      });
      expect(created.nutritionCoverage).toBe('NONE');
      const oldIds = created.ingredients.map((i) => i.id);

      const res = await http()
        .patch(`/recipes/${created.id}`)
        .set(bearer(user.token))
        .send({
          servings: 4,
          ingredients: [
            { nameVi: 'Trứng', nameEn: 'EGG', quantity: 200, unit: 'g' },
            { nameVi: 'Muối' },
          ],
        })
        .expect(200);
      const body = res.body as DetailBody;
      // 200 g trứng = 310 kcal, chia 4 khẩu phần.
      expect(body).toMatchObject({
        servings: 4,
        nutritionCoverage: 'PARTIAL',
        nutrition: {
          calories: 77.5,
          protein: 6.5,
          fat: 5.5,
          carbohydrates: 0.55,
        },
      });

      const rows = await t.prisma.recipeIngredient.findMany({
        where: { recipeId: Number(created.id) },
        orderBy: { sortOrder: 'asc' },
      });
      expect(rows.map((r) => [r.nameVi, r.sortOrder, r.ingredientId])).toEqual([
        ['Trứng', 1, egg.id],
        ['Muối', 2, null],
      ]);
      expect(rows.some((r) => oldIds.includes(r.id))).toBe(false);
      expect(await t.prisma.recipeIngredient.count()).toBe(2);
      const recipe = await t.prisma.recipe.findUniqueOrThrow({
        where: { id: Number(created.id) },
      });
      expect(recipe).toMatchObject({
        servings: 4,
        nutritionCoverage: 'PARTIAL',
      });
    });

    it('người khác (kể cả ADMIN) nhận 403; không token 401; không tồn tại 404; DB không đổi', async () => {
      const owner = await createAuthedUser(t.app);
      const stranger = await createAuthedUser(t.app);
      const admin = await createAuthedUser(t.app);
      await t.prisma.user.update({
        where: { id: admin.id },
        data: { role: 'ADMIN' },
      });
      const created = await createViaApi(owner.token);
      const before = await t.prisma.recipe.findUniqueOrThrow({
        where: { id: Number(created.id) },
        include: { ingredients: true },
      });

      for (const token of [stranger.token, admin.token]) {
        const res = await http()
          .patch(`/recipes/${created.id}`)
          .set(bearer(token))
          .send({ title: 'Chiếm quyền', authorId: stranger.id });
        expect(res.status).toBe(403);
        expect((res.body as { message: string }).message).toBe(NOT_OWNER);
      }
      await http()
        .patch(`/recipes/${created.id}`)
        .send({ title: 'X' })
        .expect(401);
      for (const id of ['999999', 'abc']) {
        const res = await http()
          .patch(`/recipes/${id}`)
          .set(bearer(owner.token))
          .send({ title: 'X' });
        expect({ id, status: res.status }).toEqual({ id, status: 404 });
      }

      const after = await t.prisma.recipe.findUniqueOrThrow({
        where: { id: Number(created.id) },
        include: { ingredients: true },
      });
      expect(after).toEqual(before);
    });

    it('400 khi dữ liệu sửa sai; authorId gửi kèm bị bỏ qua', async () => {
      const owner = await createAuthedUser(t.app);
      const other = await createAuthedUser(t.app);
      const created = await createViaApi(owner.token);
      const before = await t.prisma.recipe.findUniqueOrThrow({
        where: { id: Number(created.id) },
        include: { ingredients: true },
      });

      const invalid: Record<string, unknown>[] = [
        { title: '' },
        { servings: 0 },
        { servings: 'nhiều' },
        { steps: [] },
        { ingredients: [] },
        { ingredients: [{ nameVi: '' }] },
        { imageUrl: 'ftp//sai' },
        { dishTypes: [1, 2] },
      ];
      for (const body of invalid) {
        const res = await http()
          .patch(`/recipes/${created.id}`)
          .set(bearer(owner.token))
          .send(body);
        expect({ body, status: res.status }).toEqual({ body, status: 400 });
      }
      const unchanged = await t.prisma.recipe.findUniqueOrThrow({
        where: { id: Number(created.id) },
        include: { ingredients: true },
      });
      expect(unchanged).toEqual(before);

      await http()
        .patch(`/recipes/${created.id}`)
        .set(bearer(owner.token))
        .send({ title: 'Tên mới', authorId: other.id, id: 424242 })
        .expect(200);
      const after = await t.prisma.recipe.findUniqueOrThrow({
        where: { id: Number(created.id) },
      });
      expect(after).toMatchObject({ title: 'Tên mới', authorId: owner.id });
      expect(await t.prisma.recipe.count()).toBe(1);
    });
  });

  // ---------- DELETE /recipes/:id ----------

  describe('DELETE /recipes/:id', () => {
    it('chủ sở hữu xoá: 204, CASCADE nguyên liệu, giữ danh mục và dữ liệu có snapshot; xoá lại 404', async () => {
      const egg = await seedEggCatalog();
      const owner = await createAuthedUser(t.app);
      const fan = await createAuthedUser(t.app);
      const target = await createViaApi(owner.token, {
        ...validBody(),
        ingredients: [
          { nameVi: 'Trứng', nameEn: 'egg', quantity: 1, unit: 'quả' },
          { nameVi: 'Muối' },
        ],
      });
      const keep = await createViaApi(owner.token, {
        ...validBody(),
        title: 'Món giữ lại',
      });
      const snap = { recipeId: target.id, source: 'LOCAL' as const };
      await t.prisma.favorite.create({
        data: { userId: fan.id, ...snap, titleSnapshot: target.title },
      });
      await t.prisma.recipeReview.create({
        data: {
          userId: fan.id,
          ...snap,
          titleSnapshot: target.title,
          rating: 5,
        },
      });
      await t.prisma.mealPlanEntry.create({
        data: {
          userId: fan.id,
          ...snap,
          date: new Date('2026-12-20'),
          mealSlot: 'DINNER',
          titleSnapshot: target.title,
        },
      });
      await t.prisma.shoppingItem.create({
        data: {
          userId: fan.id,
          name: 'Trứng',
          sourceRecipeId: target.id,
          source: 'LOCAL',
          recipeTitleSnapshot: target.title,
        },
      });

      await http()
        .delete(`/recipes/${target.id}`)
        .set(bearer(owner.token))
        .expect(204);

      expect(
        await t.prisma.recipe.findUnique({ where: { id: Number(target.id) } }),
      ).toBeNull();
      expect(
        await t.prisma.recipeIngredient.count({
          where: { recipeId: Number(target.id) },
        }),
      ).toBe(0);
      expect(
        await t.prisma.recipeIngredient.count({
          where: { recipeId: Number(keep.id) },
        }),
      ).toBe(1);
      expect(
        await t.prisma.ingredient.findUnique({ where: { id: egg.id } }),
      ).not.toBeNull();
      expect(await t.prisma.ingredientNutrition.count()).toBe(1);
      expect(await t.prisma.favorite.count()).toBe(1);
      expect(await t.prisma.recipeReview.count()).toBe(1);
      expect(await t.prisma.mealPlanEntry.count()).toBe(1);
      expect(await t.prisma.shoppingItem.count()).toBe(1);

      await http()
        .get(`/recipes/${target.id}?source=LOCAL`)
        .set(bearer(fan.token))
        .expect(404);
      const mine = await http()
        .get('/recipes/mine')
        .set(bearer(owner.token))
        .expect(200);
      expect((mine.body as MineBody).data.map((r) => String(r.id))).toEqual([
        keep.id,
      ]);
      await http()
        .patch(`/recipes/${target.id}`)
        .set(bearer(owner.token))
        .send({ title: 'X' })
        .expect(404);
      await http()
        .delete(`/recipes/${target.id}`)
        .set(bearer(owner.token))
        .expect(404);
    });

    it('người khác (kể cả ADMIN qua route này) 403; không token 401; id sai 404; DB không đổi', async () => {
      const owner = await createAuthedUser(t.app);
      const stranger = await createAuthedUser(t.app);
      const admin = await createAuthedUser(t.app);
      await t.prisma.user.update({
        where: { id: admin.id },
        data: { role: 'ADMIN' },
      });
      const created = await createViaApi(owner.token);

      for (const token of [stranger.token, admin.token]) {
        const res = await http()
          .delete(`/recipes/${created.id}`)
          .set(bearer(token));
        expect(res.status).toBe(403);
        expect((res.body as { message: string }).message).toBe(NOT_OWNER);
      }
      await http().delete(`/recipes/${created.id}`).expect(401);
      for (const id of ['999999', 'abc', '1e3']) {
        const res = await http()
          .delete(`/recipes/${id}`)
          .set(bearer(owner.token));
        expect({ id, status: res.status }).toEqual({ id, status: 404 });
      }

      expect(await t.prisma.recipe.count()).toBe(1);
      expect(await t.prisma.recipeIngredient.count()).toBe(1);
    });
  });
});
