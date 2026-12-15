import type { ReferenceObject, SchemaObject } from '@nestjs/swagger';

// Schema OpenAPI cho response, CHỈ dùng làm tài liệu Swagger.
// Service trả về type/interface của TypeScript nên plugin không tự sinh được;
// mỗi schema dưới đây chép đúng các trường mà service đang trả ra (xem chú thích
// "Nguồn:" ở từng schema). Đổi response ở service thì nhớ sửa ở đây.
// setupSwagger() gộp các schema này vào components.schemas của tài liệu.

const nullable = (schema: SchemaObject): SchemaObject => ({
  ...schema,
  nullable: true,
});

// Tham chiếu tới một schema trong API_SCHEMAS. Bên trong file nhận string để
// tránh kiểu tự tham chiếu; bên ngoài dùng ref() có kiểm tra tên.
const schemaRef = (name: string): ReferenceObject => ({
  $ref: `#/components/schemas/${name}`,
});

const nullableRef = (name: string): SchemaObject => ({
  allOf: [schemaRef(name)],
  nullable: true,
});

const DATE_TIME: SchemaObject = {
  type: 'string',
  format: 'date-time',
  example: '2026-12-01T08:30:00.000Z',
};

const SOURCE: SchemaObject = {
  type: 'string',
  enum: ['LOCAL', 'SPOONACULAR'],
  example: 'LOCAL',
};

const pageOf = (item: string): SchemaObject => ({
  type: 'object',
  required: ['data', 'meta'],
  properties: {
    data: { type: 'array', items: schemaRef(item) },
    meta: schemaRef('PageMeta'),
  },
});

export const API_SCHEMAS = {
  // ---------- Lỗi ----------

  // Body mặc định của HttpException trong NestJS.
  HttpError: {
    type: 'object',
    description:
      'Body lỗi mặc định của NestJS. `message` là mảng khi lỗi đến từ ValidationPipe. ' +
      'Riêng 401 do JwtAuthGuard trả ra chỉ có `{ message: "Unauthorized", statusCode: 401 }` (không có `error`).',
    required: ['statusCode', 'message'],
    properties: {
      statusCode: { type: 'integer', example: 400 },
      message: {
        oneOf: [
          { type: 'string' },
          { type: 'array', items: { type: 'string' } },
        ],
        example: 'Thông báo lỗi',
      },
      error: { type: 'string', example: 'Bad Request' },
    },
  },

  // Nguồn: AuthService (verifyResetOtp, enforcePublicOtpRequestLimit).
  // Ném HttpException với object nên NestJS trả nguyên object: KHÔNG có statusCode.
  OtpError: {
    type: 'object',
    description:
      'Lỗi của luồng OTP. Body chỉ gồm `message` và `code` (không có `statusCode`, `error`). ' +
      'Mobile phân nhánh theo `code`.',
    required: ['message', 'code'],
    properties: {
      message: { type: 'string' },
      code: {
        type: 'string',
        enum: ['OTP_EXPIRED', 'OTP_WRONG', 'OTP_LOCKED', 'OTP_TOO_MANY_REQUESTS'],
      },
    },
  },

  // ---------- Dùng chung ----------

  MessageResponse: {
    type: 'object',
    required: ['message'],
    properties: { message: { type: 'string' } },
  },

  // Nguồn: common/dto/pagination.dto.ts, takePage() trong các service.
  PageMeta: {
    type: 'object',
    description: 'Phân trang theo cursor. Gửi `nextCursor` làm `cursor` để lấy trang sau.',
    required: ['nextCursor', 'hasMore'],
    properties: {
      nextCursor: nullable({ type: 'integer', example: 41 }),
      hasMore: { type: 'boolean', example: true },
    },
  },

  // ---------- Auth ----------

  // Nguồn: PUBLIC_USER_SELECT (auth.service.ts) và JwtStrategy.validate().
  PublicUser: {
    type: 'object',
    required: ['id', 'email', 'name', 'avatarUrl', 'role', 'createdAt'],
    properties: {
      id: { type: 'integer', example: 12 },
      email: { type: 'string', format: 'email', example: 'an.nguyen@example.com' },
      name: nullable({ type: 'string', example: 'Nguyễn An' }),
      avatarUrl: nullable({
        type: 'string',
        format: 'uri',
        example: 'https://res.cloudinary.com/demo/image/upload/avatar.jpg',
      }),
      role: { type: 'string', enum: ['USER', 'ADMIN'], example: 'USER' },
      createdAt: DATE_TIME,
    },
  },

  // Nguồn: AuthService.login(). user KHÔNG có createdAt.
  LoginResponse: {
    type: 'object',
    required: ['accessToken', 'user'],
    properties: {
      accessToken: {
        type: 'string',
        description: 'JWT, dán vào nút Authorize (không cần gõ "Bearer").',
        example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOjEyLCJydiI6MH0.chu-ky',
      },
      user: {
        type: 'object',
        required: ['id', 'email', 'name', 'avatarUrl', 'role'],
        properties: {
          id: { type: 'integer', example: 12 },
          email: { type: 'string', format: 'email', example: 'an.nguyen@example.com' },
          name: nullable({ type: 'string', example: 'Nguyễn An' }),
          avatarUrl: nullable({ type: 'string', format: 'uri', example: null }),
          role: { type: 'string', enum: ['USER', 'ADMIN'], example: 'USER' },
        },
      },
    },
  },

  // Nguồn: AuthService.verifyResetOtp().
  ResetTokenResponse: {
    type: 'object',
    required: ['resetToken'],
    properties: {
      resetToken: {
        type: 'string',
        description: 'JWT sống 10 phút, chỉ dùng cho POST /auth/reset-password.',
        example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJwdXJwb3NlIjoicGFzc3dvcmRfcmVzZXQifQ.chu-ky',
      },
    },
  },

  // ---------- Recipes ----------

  // Nguồn: RecipeSummary (recipe-provider.interface.ts).
  RecipeSummary: {
    type: 'object',
    required: [
      'id', 'source', 'title', 'imageUrl', 'readyInMinutes', 'servings',
      'matchedCount', 'totalIngredients', 'averageRating', 'reviewCount', 'isFavorite',
    ],
    properties: {
      id: { type: 'string', description: 'Luôn là chuỗi (dùng chung cho LOCAL và SPOONACULAR).', example: '7' },
      source: SOURCE,
      title: { type: 'string', example: 'Trứng chiên cà chua' },
      imageUrl: nullable({ type: 'string', example: 'https://res.cloudinary.com/demo/image/upload/trung.jpg' }),
      readyInMinutes: nullable({ type: 'integer', example: 15 }),
      servings: nullable({ type: 'integer', example: 2 }),
      matchedCount: nullable({ type: 'integer', description: 'Số nguyên liệu khớp; null khi không tìm theo nguyên liệu.', example: 2 }),
      totalIngredients: nullable({ type: 'integer', example: 4 }),
      averageRating: nullable({ type: 'number', example: 4.5 }),
      reviewCount: { type: 'integer', example: 3 },
      isFavorite: { type: 'boolean', example: false },
    },
  },

  // Nguồn: SearchResponse (recipe-aggregator.service.ts).
  RecipeSearchResponse: {
    type: 'object',
    required: ['data', 'meta'],
    properties: {
      data: { type: 'array', items: schemaRef('RecipeSummary') },
      meta: {
        type: 'object',
        required: ['count', 'localCount', 'spoonacularCount', 'hasMore', 'nextCursor'],
        properties: {
          count: { type: 'integer', example: 1 },
          localCount: { type: 'integer', example: 1 },
          spoonacularCount: { type: 'integer', example: 0 },
          hasMore: { type: 'boolean', example: false },
          nextCursor: nullable({
            type: 'integer',
            description: 'Vị trí (offset) trong danh sách món cộng đồng, gửi lại làm `cursor`.',
            example: null,
          }),
        },
      },
    },
  },

  // Nguồn: RecipeIngredientDetail.
  RecipeIngredient: {
    type: 'object',
    required: ['id', 'nameVi', 'nameEn', 'quantity', 'unit', 'sortOrder'],
    properties: {
      id: { type: 'integer', example: 101 },
      nameVi: { type: 'string', example: 'Trứng gà' },
      nameEn: nullable({ type: 'string', example: 'egg' }),
      quantity: nullable({ type: 'number', example: 3 }),
      unit: nullable({ type: 'string', example: 'quả' }),
      sortOrder: { type: 'integer', example: 1 },
    },
  },

  // Nguồn: RecipeNutrition (nutrition.service.ts). Một khẩu phần.
  RecipeNutrition: {
    type: 'object',
    description:
      'Dinh dưỡng cho MỘT khẩu phần. 4 chỉ số chính luôn có; fiber, sugar, sodium chỉ có khi có số liệu.',
    required: ['calories', 'protein', 'fat', 'carbohydrates'],
    properties: {
      calories: { type: 'number', example: 245.5 },
      protein: { type: 'number', example: 14.2 },
      fat: { type: 'number', example: 17.8 },
      carbohydrates: { type: 'number', example: 6.1 },
      fiber: { type: 'number', example: 1.3 },
      sugar: { type: 'number', example: 3.9 },
      sodium: { type: 'number', example: 310 },
    },
  },

  // Nguồn: RatingSummary (reviews.service.ts).
  RatingSummary: {
    type: 'object',
    description: 'average làm tròn 1 chữ số thập phân; chưa có đánh giá thì { average: 0, count: 0 }.',
    required: ['average', 'count'],
    properties: {
      average: { type: 'number', example: 4.5 },
      count: { type: 'integer', example: 2 },
    },
  },

  // Nguồn: RecipeDetailResponse (recipe-provider.interface.ts).
  RecipeDetail: {
    type: 'object',
    required: [
      'id', 'source', 'title', 'imageUrl', 'servings', 'readyInMinutes', 'diets',
      'dishTypes', 'steps', 'videoUrl', 'ingredients', 'nutrition',
      'nutritionCoverage', 'author', 'rating', 'favoriteId',
    ],
    properties: {
      id: { type: 'string', example: '7' },
      source: SOURCE,
      title: { type: 'string', example: 'Trứng chiên cà chua' },
      imageUrl: nullable({ type: 'string', example: 'https://res.cloudinary.com/demo/image/upload/trung.jpg' }),
      servings: { type: 'integer', example: 2 },
      readyInMinutes: nullable({ type: 'integer', example: 15 }),
      diets: nullable({ type: 'array', items: { type: 'string' }, example: ['vegetarian'] }),
      dishTypes: nullable({ type: 'array', items: { type: 'string' }, example: ['main course'] }),
      steps: {
        type: 'array',
        items: { type: 'string' },
        example: ['Đánh tan trứng.', 'Xào cà chua rồi đổ trứng vào.'],
      },
      videoUrl: nullable({ type: 'string', example: null }),
      ingredients: { type: 'array', items: schemaRef('RecipeIngredient') },
      nutrition: nullableRef('RecipeNutrition'),
      nutritionCoverage: nullable({
        type: 'string',
        enum: ['FULL', 'PARTIAL', 'NONE'],
        description: 'Mức đầy đủ của số liệu dinh dưỡng.',
        example: 'FULL',
      }),
      author: nullable({
        type: 'object',
        description: 'null với món SPOONACULAR hoặc khi tác giả đã bị xoá.',
        required: ['id', 'name'],
        properties: {
          id: { type: 'integer', example: 12 },
          name: { type: 'string', example: 'Nguyễn An' },
        },
      }),
      rating: schemaRef('RatingSummary'),
      favoriteId: nullable({
        type: 'integer',
        description: 'id dòng favorites của người đang đăng nhập; null khi chưa lưu.',
        example: null,
      }),
    },
  },

  // Nguồn: MyRecipeItem (recipes.service.ts).
  MyRecipeItem: {
    type: 'object',
    required: ['id', 'title', 'imageUrl', 'readyInMinutes', 'servings', 'createdAt'],
    properties: {
      id: { type: 'integer', example: 7 },
      title: { type: 'string', example: 'Trứng chiên cà chua' },
      imageUrl: nullable({ type: 'string', example: null }),
      readyInMinutes: nullable({ type: 'integer', example: 15 }),
      servings: { type: 'integer', example: 2 },
      createdAt: DATE_TIME,
    },
  },

  MyRecipePage: pageOf('MyRecipeItem'),

  // ---------- Favorites ----------

  // Nguồn: FavoriteItem (favorites.service.ts).
  FavoriteItem: {
    type: 'object',
    required: ['id', 'recipeId', 'source', 'title', 'imageUrl', 'createdAt'],
    properties: {
      id: { type: 'integer', description: 'id dòng favorites, dùng cho DELETE /favorites/{id}.', example: 41 },
      recipeId: { type: 'string', example: '7' },
      source: SOURCE,
      title: { type: 'string', example: 'Trứng chiên cà chua' },
      imageUrl: nullable({ type: 'string', example: null }),
      createdAt: DATE_TIME,
    },
  },

  FavoritePage: pageOf('FavoriteItem'),

  // ---------- Reviews ----------

  // Nguồn: ReviewItem (reviews.service.ts).
  ReviewItem: {
    type: 'object',
    required: ['id', 'rating', 'comment', 'createdAt', 'updatedAt', 'author'],
    properties: {
      id: { type: 'integer', example: 15 },
      rating: { type: 'integer', minimum: 1, maximum: 5, example: 5 },
      comment: nullable({ type: 'string', example: 'Dễ làm, ngon.' }),
      createdAt: DATE_TIME,
      updatedAt: DATE_TIME,
      author: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', description: '"Người dùng" khi chưa đặt tên hoặc đã bị xoá.', example: 'Nguyễn An' },
        },
      },
    },
  },

  // Nguồn: ReviewsService.upsert().
  ReviewUpsertResponse: {
    type: 'object',
    required: ['review', 'summary'],
    properties: {
      review: schemaRef('ReviewItem'),
      summary: schemaRef('RatingSummary'),
    },
  },

  // Nguồn: ReviewsService.listByRecipe().
  RecipeReviewsResponse: {
    type: 'object',
    required: ['summary', 'mine', 'data', 'meta'],
    properties: {
      summary: schemaRef('RatingSummary'),
      mine: nullableRef('ReviewItem'),
      data: {
        type: 'array',
        description: 'Đánh giá của người khác (không gồm đánh giá của mình).',
        items: schemaRef('ReviewItem'),
      },
      meta: schemaRef('PageMeta'),
    },
  },

  // Nguồn: MyReviewItem (reviews.service.ts).
  MyReviewItem: {
    type: 'object',
    required: [
      'id', 'recipeId', 'source', 'title', 'imageUrl', 'rating', 'comment', 'createdAt', 'updatedAt',
    ],
    properties: {
      id: { type: 'integer', example: 15 },
      recipeId: { type: 'string', example: '7' },
      source: SOURCE,
      title: { type: 'string', example: 'Trứng chiên cà chua' },
      imageUrl: nullable({ type: 'string', example: null }),
      rating: { type: 'integer', minimum: 1, maximum: 5, example: 5 },
      comment: nullable({ type: 'string', example: 'Dễ làm, ngon.' }),
      createdAt: DATE_TIME,
      updatedAt: DATE_TIME,
    },
  },

  MyReviewPage: pageOf('MyReviewItem'),

  // ---------- Meal Plans ----------

  // Nguồn: toResponse() (meal-plan.service.ts).
  MealPlanEntry: {
    type: 'object',
    required: [
      'id', 'date', 'mealSlot', 'recipeId', 'source', 'title', 'imageUrl', 'createdAt', 'updatedAt',
    ],
    properties: {
      id: { type: 'integer', example: 33 },
      date: { type: 'string', format: 'date', description: 'YYYY-MM-DD', example: '2026-12-14' },
      mealSlot: { type: 'string', enum: ['breakfast', 'lunch', 'dinner'], example: 'lunch' },
      recipeId: { type: 'string', example: '7' },
      source: SOURCE,
      title: nullable({ type: 'string', example: 'Trứng chiên cà chua' }),
      imageUrl: nullable({ type: 'string', example: null }),
      createdAt: DATE_TIME,
      updatedAt: DATE_TIME,
    },
  },
} satisfies Record<string, SchemaObject>;

export type ApiSchemaName = keyof typeof API_SCHEMAS;

export const ref = (name: ApiSchemaName): ReferenceObject => schemaRef(name);
