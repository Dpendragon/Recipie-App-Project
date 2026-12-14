import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { LocalDbProvider } from './providers/local-db.provider';
import { RankedRecipe, SearchParams } from './providers/recipe-provider.interface';
import { SpoonacularProvider } from './providers/spoonacular.provider';
import { RecipeAggregatorService } from './recipe-aggregator.service';

// 3 phụ thuộc đều được mock: không DB thật, không gọi Spoonacular thật.
const localMock = {
  search: jest.fn(),
  popular: jest.fn(),
};
const spoonacularMock = {
  search: jest.fn(),
};
const prismaMock = {
  favorite: {
    findMany: jest.fn(),
  },
};

const USER_ID = 9;

function ranked(id: string, overrides: Partial<RankedRecipe> = {}): RankedRecipe {
  return {
    id,
    source: 'LOCAL',
    title: `Món ${id}`,
    imageUrl: null,
    readyInMinutes: null,
    servings: null,
    matchedCount: null,
    totalIngredients: null,
    averageRating: null,
    reviewCount: 0,
    ...overrides,
  };
}

// n món LOCAL có id '1'..'n'
function locals(n: number): RankedRecipe[] {
  return Array.from({ length: n }, (_, i) => ranked(String(i + 1)));
}

function params(overrides: Partial<SearchParams> = {}): SearchParams {
  return { name: 'phở', ingredients: [], limit: 10, ...overrides };
}

describe('RecipeAggregatorService', () => {
  let service: RecipeAggregatorService;
  let warnSpy: jest.SpyInstance;

  beforeEach(async () => {
    jest.resetAllMocks();
    prismaMock.favorite.findMany.mockResolvedValue([]);
    // Tắt log cảnh báo cho gọn, đồng thời theo dõi được nó có được gọi không.
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    const moduleRef = await Test.createTestingModule({
      providers: [
        RecipeAggregatorService,
        { provide: LocalDbProvider, useValue: localMock },
        { provide: SpoonacularProvider, useValue: spoonacularMock },
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();
    service = moduleRef.get(RecipeAggregatorService);
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  describe('search — trang đầu, nguồn nội bộ đủ (>= 5 món)', () => {
    it('đúng 5 món LOCAL (biên) thì không gọi Spoonacular', async () => {
      // Arrange
      localMock.search.mockResolvedValue(locals(5));

      // Act
      const result = await service.search(params(), USER_ID);

      // Assert
      expect(spoonacularMock.search).not.toHaveBeenCalled();
      expect(result.data.map((r) => r.id)).toEqual(['1', '2', '3', '4', '5']);
      expect(result.meta).toEqual({
        count: 5,
        localCount: 5,
        spoonacularCount: 0,
        hasMore: false,
        nextCursor: null,
      });
    });

    it('nhiều hơn limit thì cắt đúng limit món đầu và trả nextCursor = limit', async () => {
      // Arrange
      localMock.search.mockResolvedValue(locals(7));

      // Act
      const result = await service.search(params({ limit: 5 }), USER_ID);

      // Assert
      expect(result.data.map((r) => r.id)).toEqual(['1', '2', '3', '4', '5']);
      expect(result.meta.hasMore).toBe(true);
      expect(result.meta.nextCursor).toBe(5);
    });

    it('số món đúng bằng limit thì hết trang (nextCursor null)', async () => {
      // Arrange
      localMock.search.mockResolvedValue(locals(6));

      // Act
      const result = await service.search(params({ limit: 6 }), USER_ID);

      // Assert
      expect(result.meta.count).toBe(6);
      expect(result.meta.nextCursor).toBeNull();
      expect(result.meta.hasMore).toBe(false);
    });

    it('cursor = 0 được xử lý như trang đầu', async () => {
      // Arrange
      localMock.search.mockResolvedValue(locals(7));

      // Act
      const result = await service.search(params({ limit: 5, cursor: 0 }), USER_ID);

      // Assert
      expect(result.data[0].id).toBe('1');
      expect(result.meta.nextCursor).toBe(5);
    });
  });

  describe('search — trang đầu, nguồn nội bộ thiếu (< 5 món)', () => {
    it('4 món LOCAL (biên) thì gọi Spoonacular với cùng tiêu chí', async () => {
      // Arrange
      const p = params({ ingredients: ['beef'] });
      localMock.search.mockResolvedValue(locals(4));
      spoonacularMock.search.mockResolvedValue([]);

      // Act
      await service.search(p, USER_ID);

      // Assert
      expect(localMock.search).toHaveBeenCalledWith(p);
      expect(spoonacularMock.search).toHaveBeenCalledTimes(1);
      expect(spoonacularMock.search).toHaveBeenCalledWith(p);
    });

    it('gộp 2 nguồn rồi sắp theo độ phù hợp; không có trang sau', async () => {
      // Arrange
      localMock.search.mockResolvedValue([
        ranked('1', { matchedCount: 1, totalIngredients: 3 }),
      ]);
      spoonacularMock.search.mockResolvedValue([
        ranked('654321', { source: 'SPOONACULAR', matchedCount: 2, totalIngredients: 3 }),
      ]);

      // Act
      const result = await service.search(params(), USER_ID);

      // Assert: món Spoonacular khớp 2 nguyên liệu nên đứng trước món LOCAL khớp 1
      expect(result.data.map((r) => `${r.source}:${r.id}`)).toEqual([
        'SPOONACULAR:654321',
        'LOCAL:1',
      ]);
      expect(result.meta).toEqual({
        count: 2,
        localCount: 1,
        spoonacularCount: 1,
        hasMore: false,
        nextCursor: null,
      });
    });

    it('Spoonacular lỗi thì vẫn trả món LOCAL, ghi log cảnh báo, không ném lỗi', async () => {
      // Arrange
      localMock.search.mockResolvedValue(locals(2));
      spoonacularMock.search.mockRejectedValue(new Error('quota exceeded'));

      // Act
      const result = await service.search(params(), USER_ID);

      // Assert
      expect(result.data.map((r) => r.id)).toEqual(['1', '2']);
      expect(result.meta.spoonacularCount).toBe(0);
      expect(warnSpy).toHaveBeenCalledWith('Bỏ qua Spoonacular: quota exceeded');
    });

    it('cả 2 nguồn đều rỗng thì trả danh sách rỗng và không truy vấn favorites', async () => {
      // Arrange
      localMock.search.mockResolvedValue([]);
      spoonacularMock.search.mockResolvedValue([]);

      // Act
      const result = await service.search(params(), USER_ID);

      // Assert
      expect(result).toEqual({
        data: [],
        meta: { count: 0, localCount: 0, spoonacularCount: 0, hasMore: false, nextCursor: null },
      });
      expect(prismaMock.favorite.findMany).not.toHaveBeenCalled();
    });
  });

  describe('search — trang sau (cursor > 0)', () => {
    it('chỉ cắt tiếp danh sách LOCAL, không gọi Spoonacular', async () => {
      // Arrange
      localMock.search.mockResolvedValue(locals(12));

      // Act
      const result = await service.search(params({ limit: 5, cursor: 5 }), USER_ID);

      // Assert
      expect(spoonacularMock.search).not.toHaveBeenCalled();
      expect(result.data.map((r) => r.id)).toEqual(['6', '7', '8', '9', '10']);
      expect(result.meta.nextCursor).toBe(10);
      expect(result.meta.hasMore).toBe(true);
    });

    it('trang cuối thì nextCursor null', async () => {
      // Arrange
      localMock.search.mockResolvedValue(locals(12));

      // Act
      const result = await service.search(params({ limit: 5, cursor: 10 }), USER_ID);

      // Assert
      expect(result.data.map((r) => r.id)).toEqual(['11', '12']);
      expect(result.meta.nextCursor).toBeNull();
      expect(result.meta.hasMore).toBe(false);
    });

    it('dù nguồn nội bộ ít món cũng không gọi Spoonacular ở trang sau', async () => {
      // Arrange
      localMock.search.mockResolvedValue(locals(3));

      // Act
      await service.search(params({ cursor: 1 }), USER_ID);

      // Assert
      expect(spoonacularMock.search).not.toHaveBeenCalled();
    });

    it('cursor vượt quá số món thì trả rỗng, nextCursor null, không truy vấn favorites', async () => {
      // Arrange
      localMock.search.mockResolvedValue(locals(3));

      // Act
      const result = await service.search(params({ cursor: 50 }), USER_ID);

      // Assert
      expect(result.data).toEqual([]);
      expect(result.meta.nextCursor).toBeNull();
      expect(prismaMock.favorite.findMany).not.toHaveBeenCalled();
    });
  });

  describe('isFavorite', () => {
    it('đánh dấu yêu thích theo cặp (source, id) của chính user', async () => {
      // Arrange: id '1' có ở cả 2 nguồn, user chỉ thích bản LOCAL
      localMock.search.mockResolvedValue([ranked('1')]);
      spoonacularMock.search.mockResolvedValue([ranked('1', { source: 'SPOONACULAR' })]);
      prismaMock.favorite.findMany.mockResolvedValue([{ recipeId: '1', source: 'LOCAL' }]);

      // Act
      const result = await service.search(params(), USER_ID);

      // Assert
      expect(prismaMock.favorite.findMany).toHaveBeenCalledWith({
        where: {
          userId: USER_ID,
          OR: [
            { recipeId: '1', source: 'LOCAL' },
            { recipeId: '1', source: 'SPOONACULAR' },
          ],
        },
        select: { recipeId: true, source: true },
      });
      expect(result.data.map((r) => [r.source, r.isFavorite])).toEqual([
        ['LOCAL', true],
        ['SPOONACULAR', false],
      ]);
    });

    it('chỉ hỏi favorites cho các món nằm trong trang trả về', async () => {
      // Arrange
      localMock.search.mockResolvedValue(locals(7));

      // Act
      await service.search(params({ limit: 2 }), USER_ID);

      // Assert
      const where = prismaMock.favorite.findMany.mock.calls[0][0].where;
      expect(where.OR).toEqual([
        { recipeId: '1', source: 'LOCAL' },
        { recipeId: '2', source: 'LOCAL' },
      ]);
    });

    it('kết quả trả về chỉ có các trường của RecipeSummary (không lộ nameTier)', async () => {
      // Arrange
      localMock.search.mockResolvedValue([
        ranked('1', { nameTier: 0 }),
        ...locals(4).map((r) => ({ ...r, id: `x${r.id}` })),
      ]);

      // Act
      const result = await service.search(params(), USER_ID);

      // Assert
      expect(result.data[0]).toEqual({
        id: '1',
        source: 'LOCAL',
        title: 'Món 1',
        imageUrl: null,
        readyInMinutes: null,
        servings: null,
        matchedCount: null,
        totalIngredients: null,
        averageRating: null,
        reviewCount: 0,
        isFavorite: false,
      });
    });
  });

  describe('popular (Trang chủ)', () => {
    it('lấy từ nguồn nội bộ, không gọi Spoonacular, không có trang sau', async () => {
      // Arrange
      localMock.popular.mockResolvedValue(locals(3));
      prismaMock.favorite.findMany.mockResolvedValue([{ recipeId: '2', source: 'LOCAL' }]);

      // Act
      const result = await service.popular(5, USER_ID);

      // Assert
      expect(localMock.popular).toHaveBeenCalledWith(5);
      expect(spoonacularMock.search).not.toHaveBeenCalled();
      expect(result.data.map((r) => r.isFavorite)).toEqual([false, true, false]);
      expect(result.meta).toEqual({
        count: 3,
        localCount: 3,
        spoonacularCount: 0,
        hasMore: false,
        nextCursor: null,
      });
    });

    it('chưa có món nào thì trả rỗng', async () => {
      // Arrange
      localMock.popular.mockResolvedValue([]);

      // Act
      const result = await service.popular(5, USER_ID);

      // Assert
      expect(result.data).toEqual([]);
      expect(result.meta.count).toBe(0);
      expect(prismaMock.favorite.findMany).not.toHaveBeenCalled();
    });
  });
});
