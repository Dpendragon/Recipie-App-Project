import { BadRequestException, Type, ValidationPipe } from '@nestjs/common';
import { RecipeSource } from '../../generated/prisma/enums';
import { PopularRecipeDto } from './popular-recipe.dto';
import { RecipeDetailQueryDto } from './recipe-detail-query.dto';
import { SearchRecipeDto } from './search-recipe.dto';

// Dùng đúng cấu hình ValidationPipe toàn cục trong main.ts, để test giống
// một request thật: mọi giá trị query đều đi vào dưới dạng chuỗi.
const pipe = new ValidationPipe({ whitelist: true, transform: true });

function parse<T>(metatype: Type<T>, query: Record<string, unknown>): Promise<T> {
  return pipe.transform(query, { type: 'query', metatype }) as Promise<T>;
}

// Trả danh sách thông báo lỗi của response 400.
async function errorMessages<T>(
  metatype: Type<T>,
  query: Record<string, unknown>,
): Promise<string[]> {
  try {
    await parse(metatype, query);
  } catch (error) {
    if (error instanceof BadRequestException) {
      return (error.getResponse() as { message: string[] }).message;
    }
    throw error;
  }
  throw new Error('Mong đợi lỗi 400 nhưng query lại hợp lệ');
}

// Chuỗi "a1,a2,...,an" gồm n nguyên liệu khác nhau.
function ingredientList(n: number): string {
  return Array.from({ length: n }, (_, i) => `a${i + 1}`).join(',');
}

// ---------------------------------------------------------------- SearchRecipeDto
describe('SearchRecipeDto (GET /recipes/search)', () => {
  describe('dữ liệu hợp lệ', () => {
    it('chỉ có name: cắt khoảng trắng, ingredients mặc định [], limit mặc định 10', async () => {
      // Act
      const dto = await parse(SearchRecipeDto, { name: '  Phở bò  ' });

      // Assert
      expect(dto).toBeInstanceOf(SearchRecipeDto);
      expect(dto.name).toBe('Phở bò');
      expect(dto.ingredients).toEqual([]);
      expect(dto.limit).toBe(10);
      expect(dto.cursor).toBeUndefined();
    });

    it('ingredients dạng "a,b": cắt khoảng trắng, chữ thường, bỏ rỗng và bỏ trùng', async () => {
      // Act
      const dto = await parse(SearchRecipeDto, { ingredients: ' Beef, egg ,, BEEF ,' });

      // Assert
      expect(dto.ingredients).toEqual(['beef', 'egg']);
    });

    it.each(['', ' , , '])('ingredients = "%s" thành danh sách rỗng', async (ingredients) => {
      // Act
      const dto = await parse(SearchRecipeDto, { name: 'pho', ingredients });

      // Assert
      expect(dto.ingredients).toEqual([]);
    });

    it('name chỉ có khoảng trắng thì coi như không gửi (controller sẽ tự kiểm tra)', async () => {
      // Act
      const dto = await parse(SearchRecipeDto, { name: '   ', ingredients: 'beef' });

      // Assert
      expect(dto.name).toBeUndefined();
    });

    it('các số trong query (chuỗi) được đổi thành number', async () => {
      // Act
      const dto = await parse(SearchRecipeDto, {
        name: 'pho',
        maxReadyTime: '30',
        limit: '20',
        cursor: '0',
      });

      // Assert
      expect(dto.maxReadyTime).toBe(30);
      expect(dto.limit).toBe(20);
      expect(dto.cursor).toBe(0);
    });

    it.each([
      ['diet', 'vegetarian'],
      ['diet', 'vegan'],
      ['diet', 'gluten-free'],
      ['type', 'main course'],
      ['type', 'side dish'],
      ['type', 'soup'],
      ['type', 'dessert'],
      ['maxReadyTime', '15'],
      ['maxReadyTime', '60'],
    ])('chấp nhận %s = "%s"', async (field, value) => {
      // Act + Assert
      await expect(parse(SearchRecipeDto, { name: 'pho', [field]: value })).resolves.toBeDefined();
    });

    it('giá trị biên hợp lệ: name 100 ký tự, 20 nguyên liệu, nguyên liệu 100 ký tự, limit 1, cursor 100', async () => {
      // Act + Assert
      await expect(parse(SearchRecipeDto, { name: 'a'.repeat(100) })).resolves.toBeDefined();
      await expect(
        parse(SearchRecipeDto, { ingredients: ingredientList(20) }),
      ).resolves.toBeDefined();
      await expect(
        parse(SearchRecipeDto, { ingredients: 'b'.repeat(100) }),
      ).resolves.toBeDefined();
      await expect(
        parse(SearchRecipeDto, { name: 'pho', limit: '1', cursor: '100' }),
      ).resolves.toBeDefined();
    });

    it('21 nguyên liệu nhưng có 1 cái trùng thì còn 20, vẫn hợp lệ (bỏ trùng trước khi đếm)', async () => {
      // Act
      const dto = await parse(SearchRecipeDto, { ingredients: `${ingredientList(20)},A1` });

      // Assert
      expect(dto.ingredients).toHaveLength(20);
    });

    it('trường lạ không khai báo trong DTO bị loại bỏ (whitelist)', async () => {
      // Act
      const dto = await parse(SearchRecipeDto, { name: 'pho', userId: '1' });

      // Assert
      expect(dto).not.toHaveProperty('userId');
    });
  });

  describe('dữ liệu không hợp lệ (trả 400)', () => {
    it('lỗi validate được trả dưới dạng BadRequestException (HTTP 400)', async () => {
      // Act + Assert
      await expect(parse(SearchRecipeDto, { limit: '0' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it.each([
      ['name 101 ký tự', { name: 'a'.repeat(101) }, 'Tên món tối đa 100 ký tự'],
      ['21 nguyên liệu khác nhau', { ingredients: ingredientList(21) }, 'Tối đa 20 nguyên liệu'],
      [
        'nguyên liệu 101 ký tự',
        { ingredients: 'b'.repeat(101) },
        'Tên nguyên liệu tối đa 100 ký tự',
      ],
      ['diet ngoài danh sách', { diet: 'keto' }, 'Chế độ ăn không hợp lệ'],
      ['diet sai chữ hoa/thường', { diet: 'Vegan' }, 'Chế độ ăn không hợp lệ'],
      ['type ngoài danh sách', { type: 'breakfast' }, 'Loại món không hợp lệ'],
      ['maxReadyTime = 45', { maxReadyTime: '45' }, 'Thời gian nấu chỉ nhận 15, 30 hoặc 60 phút'],
      ['maxReadyTime không phải số', { maxReadyTime: 'abc' }, 'Thời gian nấu chỉ nhận 15, 30 hoặc 60 phút'],
      ['limit = 0', { limit: '0' }, 'limit tối thiểu là 1'],
      ['limit = 21', { limit: '21' }, 'limit tối đa là 20'],
      ['limit = 1.5', { limit: '1.5' }, 'limit phải là số nguyên'],
      ['limit không phải số', { limit: 'abc' }, 'limit phải là số nguyên'],
      ['cursor = -1', { cursor: '-1' }, 'cursor không được âm'],
      ['cursor = 101', { cursor: '101' }, 'cursor tối đa 100'],
      ['cursor = 2.5', { cursor: '2.5' }, 'cursor phải là số nguyên'],
    ])('%s', async (_label, query, message) => {
      // Act
      const messages = await errorMessages(SearchRecipeDto, { name: 'pho', ...query });

      // Assert
      expect(messages).toContain(message);
    });

    it('báo đủ mọi lỗi cùng lúc', async () => {
      // Act
      const messages = await errorMessages(SearchRecipeDto, {
        name: 'pho',
        diet: 'keto',
        limit: '50',
      });

      // Assert
      expect(messages).toEqual(
        expect.arrayContaining(['Chế độ ăn không hợp lệ', 'limit tối đa là 20']),
      );
    });
  });
});

// ---------------------------------------------------------------- PopularRecipeDto
describe('PopularRecipeDto (GET /recipes/popular)', () => {
  it('không gửi limit thì mặc định 5', async () => {
    // Act
    const dto = await parse(PopularRecipeDto, {});

    // Assert
    expect(dto.limit).toBe(5);
  });

  it.each([
    ['1', 1],
    ['20', 20],
  ])('limit = "%s" (biên) hợp lệ và được đổi thành số %d', async (limit, expected) => {
    // Act
    const dto = await parse(PopularRecipeDto, { limit });

    // Assert
    expect(dto.limit).toBe(expected);
  });

  it.each([
    ['0', 'limit tối thiểu là 1'],
    ['21', 'limit tối đa là 20'],
    ['2.5', 'limit phải là số nguyên'],
    ['abc', 'limit phải là số nguyên'],
  ])('limit = "%s" bị từ chối: %s', async (limit, message) => {
    // Act
    const messages = await errorMessages(PopularRecipeDto, { limit });

    // Assert
    expect(messages).toContain(message);
  });
});

// ---------------------------------------------------------------- RecipeDetailQueryDto
describe('RecipeDetailQueryDto (GET /recipes/:id?source=)', () => {
  it.each([RecipeSource.LOCAL, RecipeSource.SPOONACULAR])('chấp nhận source = %s', async (source) => {
    // Act
    const dto = await parse(RecipeDetailQueryDto, { source });

    // Assert
    expect(dto.source).toBe(source);
  });

  it.each([
    ['thiếu source', {}],
    ['viết thường "local"', { source: 'local' }],
    ['nguồn lạ "MYSQL"', { source: 'MYSQL' }],
  ])('từ chối khi %s', async (_label, query) => {
    // Act
    const messages = await errorMessages(RecipeDetailQueryDto, query);

    // Assert
    expect(messages).toEqual(['Nguồn công thức phải là LOCAL hoặc SPOONACULAR']);
  });
});
