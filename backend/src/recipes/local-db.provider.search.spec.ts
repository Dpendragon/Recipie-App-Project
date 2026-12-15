import { Test } from '@nestjs/testing';
import { RecipeSource } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { LocalDbProvider } from './providers/local-db.provider';
import { SearchParams } from './providers/recipe-provider.interface';

// File này chỉ kiểm tra search() và popular().
// getById()/splitSteps() đã có test trong local-db.provider.spec.ts nên không lặp lại.
const prismaMock = {
  recipe: { findMany: jest.fn() },
  ingredient: { findMany: jest.fn() },
  recipeIngredient: { groupBy: jest.fn() },
  recipeReview: { groupBy: jest.fn() },
  favorite: { groupBy: jest.fn() },
};

// Các cột provider yêu cầu cho một thẻ món.
const RECIPE_SELECT = {
  id: true,
  title: true,
  imageUrl: true,
  readyInMinutes: true,
  servings: true,
  _count: { select: { ingredients: true } },
};

// Một dòng recipes như Prisma trả về (đã select).
function row(id: number, title = `Món ${id}`, ingredientCount = 3) {
  return {
    id,
    title,
    imageUrl: null,
    readyInMinutes: 30,
    servings: 2,
    _count: { ingredients: ingredientCount },
  };
}

// Một dòng groupBy của recipe_reviews
function ratingRow(recipeId: string, avg: number | null, count: number) {
  return { recipeId, _avg: { rating: avg }, _count: { _all: count } };
}

function params(overrides: Partial<SearchParams> = {}): SearchParams {
  return { ingredients: [], limit: 10, ...overrides };
}

describe('LocalDbProvider — search & popular', () => {
  let provider: LocalDbProvider;

  beforeEach(async () => {
    jest.resetAllMocks();
    // Mặc định: chưa có đánh giá nào.
    prismaMock.recipeReview.groupBy.mockResolvedValue([]);

    const moduleRef = await Test.createTestingModule({
      providers: [LocalDbProvider, { provide: PrismaService, useValue: prismaMock }],
    }).compile();
    provider = moduleRef.get(LocalDbProvider);
  });

  describe('search — chỉ theo tên / bộ lọc', () => {
    it('tìm theo tên: thử cả chữ gốc và bản đổi d -> đ, mới nhất trước, tối đa 100 ứng viên', async () => {
      // Arrange
      prismaMock.recipe.findMany.mockResolvedValue([]);

      // Act
      await provider.search(params({ name: 'Dau do' }));

      // Assert
      expect(prismaMock.recipe.findMany).toHaveBeenCalledWith({
        where: {
          OR: [{ title: { contains: 'Dau do' } }, { title: { contains: 'đau đo' } }],
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: RECIPE_SELECT,
      });
      // Không tìm theo nguyên liệu thì không đụng tới 2 bảng nguyên liệu
      expect(prismaMock.ingredient.findMany).not.toHaveBeenCalled();
      expect(prismaMock.recipeIngredient.groupBy).not.toHaveBeenCalled();
    });

    it('bộ lọc thời gian nấu, chế độ ăn, loại món được đưa vào điều kiện', async () => {
      // Arrange
      prismaMock.recipe.findMany.mockResolvedValue([]);

      // Act
      await provider.search(
        params({ name: 'pho', maxReadyTime: 30, diet: 'vegan', type: 'soup' }),
      );

      // Assert
      expect(prismaMock.recipe.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            OR: [{ title: { contains: 'pho' } }, { title: { contains: 'pho' } }],
            readyInMinutes: { lte: 30 },
            diets: { array_contains: 'vegan' },
            dishTypes: { array_contains: 'soup' },
          },
        }),
      );
    });

    it('không tìm theo nguyên liệu thì matchedCount / totalIngredients là null', async () => {
      // Arrange
      prismaMock.recipe.findMany.mockResolvedValue([row(1, 'Phở bò', 6)]);

      // Act
      const [item] = await provider.search(params({ name: 'pho' }));

      // Assert
      expect(item).toEqual({
        id: '1',
        source: 'LOCAL',
        title: 'Phở bò',
        imageUrl: null,
        readyInMinutes: 30,
        servings: 2,
        averageRating: null,
        reviewCount: 0,
        matchedCount: null,
        totalIngredients: null,
        nameTier: expect.any(Number),
      });
    });

    it('không có món nào thì trả []', async () => {
      // Arrange
      prismaMock.recipe.findMany.mockResolvedValue([]);

      // Act
      const result = await provider.search(params({ name: 'khong co' }));

      // Assert
      expect(result).toEqual([]);
    });
  });

  describe('search — mức khớp tên (so sánh bỏ dấu)', () => {
    it('trùng hẳn (0) > bắt đầu bằng (1) > có chứa (2), và được sắp đúng thứ tự', async () => {
      // Arrange: DB trả theo thứ tự "mới nhất trước", chưa đúng thứ tự phù hợp
      prismaMock.recipe.findMany.mockResolvedValue([
        row(1, 'Bún phở bò'),
        row(2, 'Phở bò Hà Nội'),
        row(3, 'PHỞ BÒ'),
      ]);

      // Act
      const result = await provider.search(params({ name: 'pho bo' }));

      // Assert
      expect(result.map((r) => [r.title, r.nameTier])).toEqual([
        ['PHỞ BÒ', 0],
        ['Phở bò Hà Nội', 1],
        ['Bún phở bò', 2],
      ]);
    });

    it('chữ đ trong tên món được coi như d', async () => {
      // Arrange
      prismaMock.recipe.findMany.mockResolvedValue([row(1, 'Đậu đỏ')]);

      // Act
      const [item] = await provider.search(params({ name: 'dau do' }));

      // Assert
      expect(item.nameTier).toBe(0);
    });

    it('không tìm theo tên thì không có nameTier', async () => {
      // Arrange
      prismaMock.ingredient.findMany.mockResolvedValue([]);
      prismaMock.recipeIngredient.groupBy.mockResolvedValue([
        { recipeId: 1, _count: { _all: 1 } },
      ]);
      prismaMock.recipe.findMany.mockResolvedValue([row(1)]);

      // Act
      const [item] = await provider.search(params({ ingredients: ['beef'] }));

      // Assert
      expect(item.nameTier).toBeUndefined();
    });
  });

  describe('search — theo nguyên liệu', () => {
    it('đếm nguyên liệu khớp theo id danh mục, nameEn hoặc nameVi', async () => {
      // Arrange
      prismaMock.ingredient.findMany.mockResolvedValue([
        { id: 11, nameVi: 'Thịt bò' },
        { id: 12, nameVi: 'Hành lá' },
      ]);
      prismaMock.recipeIngredient.groupBy.mockResolvedValue([]);
      prismaMock.recipe.findMany.mockResolvedValue([]);

      // Act
      await provider.search(params({ ingredients: ['beef', 'scallion'], maxReadyTime: 15 }));

      // Assert
      expect(prismaMock.ingredient.findMany).toHaveBeenCalledWith({
        where: { nameEn: { in: ['beef', 'scallion'] } },
        select: { id: true, nameVi: true },
      });
      expect(prismaMock.recipeIngredient.groupBy).toHaveBeenCalledWith({
        by: ['recipeId'],
        where: {
          recipe: { readyInMinutes: { lte: 15 } }, // bộ lọc áp lên công thức cha
          OR: [
            { ingredientId: { in: [11, 12] } },
            { nameEn: { in: ['beef', 'scallion'] } },
            { nameVi: { in: ['Thịt bò', 'Hành lá'] } },
          ],
        },
        _count: { _all: true },
        orderBy: [{ _count: { recipeId: 'desc' } }, { recipeId: 'desc' }],
        take: 100,
      });
    });

    it('chỉ đọc các công thức có nguyên liệu khớp, gắn matchedCount và totalIngredients', async () => {
      // Arrange
      prismaMock.ingredient.findMany.mockResolvedValue([]);
      prismaMock.recipeIngredient.groupBy.mockResolvedValue([
        { recipeId: 5, _count: { _all: 1 } },
        { recipeId: 8, _count: { _all: 2 } },
      ]);
      prismaMock.recipe.findMany.mockResolvedValue([row(5, 'A', 2), row(8, 'B', 4)]);

      // Act
      const result = await provider.search(params({ ingredients: ['beef', 'egg'] }));

      // Assert
      expect(prismaMock.recipe.findMany).toHaveBeenCalledWith({
        where: { id: { in: [5, 8] } },
        select: RECIPE_SELECT,
      });
      // Món 8 khớp 2 nguyên liệu nên đứng trước món 5 khớp 1
      expect(result.map((r) => [r.id, r.matchedCount, r.totalIngredients])).toEqual([
        ['8', 2, 4],
        ['5', 1, 2],
      ]);
    });

    it('cùng số khớp thì món thiếu ít nguyên liệu hơn đứng trước', async () => {
      // Arrange
      prismaMock.ingredient.findMany.mockResolvedValue([]);
      prismaMock.recipeIngredient.groupBy.mockResolvedValue([
        { recipeId: 5, _count: { _all: 2 } },
        { recipeId: 8, _count: { _all: 2 } },
      ]);
      prismaMock.recipe.findMany.mockResolvedValue([row(5, 'A', 10), row(8, 'B', 3)]);

      // Act
      const result = await provider.search(params({ ingredients: ['beef', 'egg'] }));

      // Assert
      expect(result.map((r) => r.id)).toEqual(['8', '5']);
    });

    it('không món nào có nguyên liệu khớp thì trả []', async () => {
      // Arrange
      prismaMock.ingredient.findMany.mockResolvedValue([]);
      prismaMock.recipeIngredient.groupBy.mockResolvedValue([]);
      prismaMock.recipe.findMany.mockResolvedValue([]);

      // Act
      const result = await provider.search(params({ ingredients: ['unicorn'] }));

      // Assert
      expect(result).toEqual([]);
      expect(prismaMock.recipe.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: { in: [] } } }),
      );
    });
  });

  describe('search — điểm đánh giá', () => {
    it('chỉ lấy đánh giá LOCAL của các món tìm được; trung bình làm tròn 1 chữ số', async () => {
      // Arrange
      prismaMock.recipe.findMany.mockResolvedValue([row(1, 'Phở'), row(2, 'Phở gà')]);
      prismaMock.recipeReview.groupBy.mockResolvedValue([ratingRow('1', 4.666, 3)]);

      // Act
      const result = await provider.search(params({ name: 'pho' }));

      // Assert
      expect(prismaMock.recipeReview.groupBy).toHaveBeenCalledWith({
        by: ['recipeId'],
        where: {
          source: RecipeSource.LOCAL,
          recipeId: { in: ['1', '2'] },
          user: { deletedAt: null },
        },
        _avg: { rating: true },
        _count: { _all: true },
      });
      expect(result.map((r) => [r.id, r.averageRating, r.reviewCount])).toEqual([
        ['1', 4.7, 3],
        ['2', null, 0], // chưa có đánh giá
      ]);
    });

    it('trung bình null (không tính được) thì averageRating là null', async () => {
      // Arrange
      prismaMock.recipe.findMany.mockResolvedValue([row(1, 'Phở')]);
      prismaMock.recipeReview.groupBy.mockResolvedValue([ratingRow('1', null, 0)]);

      // Act
      const [item] = await provider.search(params({ name: 'pho' }));

      // Assert
      expect(item.averageRating).toBeNull();
    });

    it('hoà mức khớp tên thì món điểm cao hơn đứng trước', async () => {
      // Arrange
      prismaMock.recipe.findMany.mockResolvedValue([row(1, 'Phở gà'), row(2, 'Phở bò')]);
      prismaMock.recipeReview.groupBy.mockResolvedValue([
        ratingRow('1', 3, 1),
        ratingRow('2', 5, 1),
      ]);

      // Act
      const result = await provider.search(params({ name: 'pho' }));

      // Assert: cả 2 đều "bắt đầu bằng" (tier 1), món 2 điểm 5 đứng trước
      expect(result.map((r) => r.id)).toEqual(['2', '1']);
    });
  });

  describe('popular (Trang chủ)', () => {
    it('xếp theo lượt yêu thích, rồi điểm TB, rồi số đánh giá, rồi id lớn hơn', async () => {
      // Arrange
      prismaMock.favorite.groupBy.mockResolvedValue([
        { recipeId: '1', _count: { _all: 5 } },
        { recipeId: '2', _count: { _all: 5 } },
        { recipeId: '3', _count: { _all: 5 } },
        { recipeId: '4', _count: { _all: 5 } },
        { recipeId: '5', _count: { _all: 9 } },
      ]);
      prismaMock.recipeReview.groupBy.mockResolvedValue([
        ratingRow('1', 4, 2),
        ratingRow('2', 4.5, 1),
        ratingRow('3', 4, 7),
        ratingRow('4', 4, 2),
      ]);
      prismaMock.recipe.findMany.mockResolvedValue([row(1), row(2), row(3), row(4), row(5)]);

      // Act
      const result = await provider.popular(5);

      // Assert
      // 5: nhiều yêu thích nhất; 2: điểm cao nhất; 3: nhiều đánh giá nhất;
      // 4 và 1 hoà hết -> id lớn hơn đứng trước
      expect(result.map((r) => r.id)).toEqual(['5', '2', '3', '4', '1']);
      // Đủ món nên không cần bù
      expect(prismaMock.recipe.findMany).toHaveBeenCalledTimes(1);
    });

    it('chỉ đếm yêu thích LOCAL; lấy đánh giá của mọi món LOCAL', async () => {
      // Arrange
      prismaMock.favorite.groupBy.mockResolvedValue([]);
      prismaMock.recipe.findMany.mockResolvedValue([]);

      // Act
      await provider.popular(3);

      // Assert
      expect(prismaMock.favorite.groupBy).toHaveBeenCalledWith({
        by: ['recipeId'],
        where: { source: RecipeSource.LOCAL },
        _count: { _all: true },
      });
      expect(prismaMock.recipeReview.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { source: RecipeSource.LOCAL, user: { deletedAt: null } },
        }),
      );
    });

    it('ghép id từ yêu thích và đánh giá, bỏ id không phải số nguyên', async () => {
      // Arrange
      prismaMock.favorite.groupBy.mockResolvedValue([
        { recipeId: '1', _count: { _all: 1 } },
        { recipeId: 'abc', _count: { _all: 1 } },
      ]);
      prismaMock.recipeReview.groupBy.mockResolvedValue([
        ratingRow('1', 5, 1), // trùng với yêu thích -> chỉ lấy 1 lần
        ratingRow('2', 4, 1),
      ]);
      prismaMock.recipe.findMany.mockResolvedValue([row(1), row(2)]);

      // Act
      await provider.popular(2);

      // Assert
      expect(prismaMock.recipe.findMany).toHaveBeenNthCalledWith(1, {
        where: { id: { in: [1, 2] } },
        select: RECIPE_SELECT,
      });
    });

    it('nhiều món hơn limit thì chỉ lấy limit món đầu', async () => {
      // Arrange
      prismaMock.favorite.groupBy.mockResolvedValue([
        { recipeId: '1', _count: { _all: 3 } },
        { recipeId: '2', _count: { _all: 2 } },
        { recipeId: '3', _count: { _all: 1 } },
      ]);
      prismaMock.recipe.findMany.mockResolvedValue([row(1), row(2), row(3)]);

      // Act
      const result = await provider.popular(2);

      // Assert
      expect(result.map((r) => r.id)).toEqual(['1', '2']);
      expect(prismaMock.recipe.findMany).toHaveBeenCalledTimes(1);
    });

    it('chưa đủ món thì bù bằng món mới nhất chưa có trong danh sách', async () => {
      // Arrange
      prismaMock.favorite.groupBy.mockResolvedValue([{ recipeId: '3', _count: { _all: 1 } }]);
      prismaMock.recipe.findMany
        .mockResolvedValueOnce([row(3)]) // món có tín hiệu
        .mockResolvedValueOnce([row(9), row(8)]); // món bù

      // Act
      const result = await provider.popular(3);

      // Assert
      expect(prismaMock.recipe.findMany).toHaveBeenNthCalledWith(2, {
        where: { id: { notIn: [3] } },
        orderBy: { id: 'desc' },
        take: 2,
        select: RECIPE_SELECT,
      });
      expect(result.map((r) => r.id)).toEqual(['3', '9', '8']);
    });

    it('chưa có yêu thích / đánh giá nào thì toàn bộ là món mới nhất', async () => {
      // Arrange
      prismaMock.favorite.groupBy.mockResolvedValue([]);
      prismaMock.recipe.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([row(7), row(6)]);

      // Act
      const result = await provider.popular(5);

      // Assert
      expect(prismaMock.recipe.findMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ where: { id: { notIn: [] } }, take: 5 }),
      );
      expect(result.map((r) => r.id)).toEqual(['7', '6']);
    });

    it('DB trống thì trả []', async () => {
      // Arrange
      prismaMock.favorite.groupBy.mockResolvedValue([]);
      prismaMock.recipe.findMany.mockResolvedValue([]);

      // Act
      const result = await provider.popular(5);

      // Assert
      expect(result).toEqual([]);
    });

    it('món trả về có điểm đánh giá, không có số khớp nguyên liệu và nameTier', async () => {
      // Arrange
      prismaMock.favorite.groupBy.mockResolvedValue([{ recipeId: '1', _count: { _all: 1 } }]);
      prismaMock.recipeReview.groupBy.mockResolvedValue([ratingRow('1', 4.25, 4)]);
      prismaMock.recipe.findMany.mockResolvedValue([row(1, 'Phở bò')]);

      // Act
      const [item] = await provider.popular(1);

      // Assert
      expect(item).toEqual({
        id: '1',
        source: 'LOCAL',
        title: 'Phở bò',
        imageUrl: null,
        readyInMinutes: 30,
        servings: 2,
        averageRating: 4.3,
        reviewCount: 4,
        matchedCount: null,
        totalIngredients: null,
      });
    });
  });
});
