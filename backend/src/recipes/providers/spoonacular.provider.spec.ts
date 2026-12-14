import { Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { NutritionCoverage, RecipeSource } from '../../generated/prisma/enums';
import { SearchParams } from './recipe-provider.interface';
import { SpoonacularProvider } from './spoonacular.provider';

// Không gọi Spoonacular thật: fetch toàn cục bị thay bằng jest.spyOn,
// API key là chuỗi giả (không đọc .env).
const FAKE_KEY = 'test-key';
const configMock = { get: jest.fn() };

const UNAVAILABLE_MESSAGE =
  'Nguồn công thức mở rộng tạm thời không khả dụng, vui lòng thử lại sau';

// Response giả giống thật (Response có sẵn trong Node 18+).
function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function params(overrides: Partial<SearchParams> = {}): SearchParams {
  return { ingredients: [], limit: 10, ...overrides };
}

// Mảng nutrients đủ 4 chỉ số chính theo định dạng Spoonacular.
function mainNutrients() {
  return [
    { name: 'Calories', amount: 500 },
    { name: 'Protein', amount: 20 },
    { name: 'Fat', amount: 15 },
    { name: 'Carbohydrates', amount: 60 },
  ];
}

describe('SpoonacularProvider', () => {
  let provider: SpoonacularProvider;
  let fetchSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;

  // Lấy URL và tuỳ chọn của lần gọi fetch thứ n (mặc định lần đầu).
  function fetchCall(n = 0): { url: URL; init: RequestInit } {
    const [input, init] = fetchSpy.mock.calls[n] as [string | URL, RequestInit];
    return { url: new URL(String(input)), init };
  }

  beforeEach(async () => {
    jest.resetAllMocks();
    configMock.get.mockReturnValue(FAKE_KEY);
    fetchSpy = jest.spyOn(global, 'fetch');
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    const moduleRef = await Test.createTestingModule({
      providers: [SpoonacularProvider, { provide: ConfigService, useValue: configMock }],
    }).compile();
    provider = moduleRef.get(SpoonacularProvider);
  });

  afterEach(() => {
    fetchSpy.mockRestore();
    warnSpy.mockRestore();
  });

  // ------------------------------------------------------------ search
  describe('search', () => {
    it('thiếu API key thì trả [] và ghi cảnh báo, không gọi mạng', async () => {
      // Arrange
      configMock.get.mockReturnValue(undefined);

      // Act
      const result = await provider.search(params({ name: 'pasta' }));

      // Assert
      expect(result).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith('Thiếu SPOONACULAR_API_KEY, bỏ qua nguồn Spoonacular');
    });

    it('tìm theo tên: gửi đúng endpoint, tham số, header API key và có timeout', async () => {
      // Arrange
      fetchSpy.mockResolvedValue(jsonResponse({ results: [] }));

      // Act
      await provider.search(params({ name: 'pasta' }));

      // Assert
      expect(configMock.get).toHaveBeenCalledWith('SPOONACULAR_API_KEY');
      const { url, init } = fetchCall();
      expect(`${url.origin}${url.pathname}`).toBe(
        'https://api.spoonacular.com/recipes/complexSearch',
      );
      expect(Object.fromEntries(url.searchParams)).toEqual({
        number: '5',
        addRecipeInformation: 'true',
        fillIngredients: 'true',
        query: 'pasta',
      });
      expect(init.headers).toEqual({ 'x-api-key': FAKE_KEY });
      expect(init.signal).toBeInstanceOf(AbortSignal);
    });

    it('tìm theo nguyên liệu + bộ lọc: thêm includeIngredients, sort và các bộ lọc', async () => {
      // Arrange
      fetchSpy.mockResolvedValue(jsonResponse({ results: [] }));

      // Act
      await provider.search(
        params({
          ingredients: ['beef', 'egg'],
          diet: 'vegan',
          type: 'soup',
          maxReadyTime: 30,
        }),
      );

      // Assert
      expect(Object.fromEntries(fetchCall().url.searchParams)).toEqual({
        number: '5',
        addRecipeInformation: 'true',
        fillIngredients: 'true',
        includeIngredients: 'beef,egg',
        sort: 'max-used-ingredients',
        diet: 'vegan',
        type: 'soup',
        maxReadyTime: '30',
      });
    });

    it('có nguyên liệu: matchedCount = số dùng được, totalIngredients = dùng + thiếu', async () => {
      // Arrange
      fetchSpy.mockResolvedValue(
        jsonResponse({
          results: [
            {
              id: 654321,
              title: 'Pasta',
              image: 'https://img/pasta.jpg',
              readyInMinutes: 25,
              servings: 2,
              usedIngredients: [{}, {}],
              missedIngredients: [{}, {}, {}],
            },
          ],
        }),
      );

      // Act
      const result = await provider.search(params({ ingredients: ['beef', 'egg'] }));

      // Assert
      expect(result).toEqual([
        {
          id: '654321', // id chuyển thành chuỗi
          source: 'SPOONACULAR',
          title: 'Pasta',
          imageUrl: 'https://img/pasta.jpg',
          readyInMinutes: 25,
          servings: 2,
          matchedCount: 2,
          totalIngredients: 5,
          averageRating: null, // món Spoonacular không có đánh giá nội bộ
          reviewCount: 0,
        },
      ]);
    });

    it('có nguyên liệu nhưng thiếu used/missed thì coi như 0', async () => {
      // Arrange
      fetchSpy.mockResolvedValue(jsonResponse({ results: [{ id: 1, title: 'A' }] }));

      // Act
      const [item] = await provider.search(params({ ingredients: ['beef'] }));

      // Assert
      expect(item.matchedCount).toBe(0);
      expect(item.totalIngredients).toBe(0);
    });

    it('không có nguyên liệu: matchedCount/totalIngredients là null; trường thiếu thành null', async () => {
      // Arrange
      fetchSpy.mockResolvedValue(
        jsonResponse({ results: [{ id: 1, title: 'A', usedIngredients: [{}] }] }),
      );

      // Act
      const [item] = await provider.search(params({ name: 'a' }));

      // Assert
      expect(item).toMatchObject({
        imageUrl: null,
        readyInMinutes: null,
        servings: null,
        matchedCount: null,
        totalIngredients: null,
      });
    });

    it.each([
      ['results rỗng', { results: [] }],
      ['thiếu results', {}],
    ])('%s thì trả []', async (_label, body) => {
      // Arrange
      fetchSpy.mockResolvedValue(jsonResponse(body));

      // Act + Assert
      await expect(provider.search(params({ name: 'a' }))).resolves.toEqual([]);
    });

    it('HTTP lỗi (vd 402 hết quota) thì ném lỗi để tầng gộp xử lý', async () => {
      // Arrange
      fetchSpy.mockResolvedValue(jsonResponse({ message: 'quota' }, 402));

      // Act + Assert
      await expect(provider.search(params({ name: 'a' }))).rejects.toThrow(
        'Spoonacular trả về HTTP 402',
      );
    });

    it('lỗi mạng / timeout được ném nguyên vẹn', async () => {
      // Arrange
      const error = new Error('network down');
      fetchSpy.mockRejectedValue(error);

      // Act + Assert
      await expect(provider.search(params({ name: 'a' }))).rejects.toBe(error);
    });
  });

  // ------------------------------------------------------------ getById
  describe('getById', () => {
    it.each(['abc', '', '12a', '-1', '1.5'])(
      'id không phải chuỗi số "%s" thì 404, không gọi mạng',
      async (id) => {
        // Act + Assert
        await expect(provider.getById(id)).rejects.toThrow(
          new NotFoundException('Không tìm thấy công thức'),
        );
        expect(fetchSpy).not.toHaveBeenCalled();
      },
    );

    it('thiếu API key thì 503 và ghi cảnh báo, không gọi mạng', async () => {
      // Arrange
      configMock.get.mockReturnValue(undefined);

      // Act + Assert
      await expect(provider.getById('716429')).rejects.toThrow(
        new ServiceUnavailableException(UNAVAILABLE_MESSAGE),
      );
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalled();
    });

    it('gọi đúng endpoint chi tiết, kèm includeNutrition và header API key', async () => {
      // Arrange
      fetchSpy.mockResolvedValue(jsonResponse({ id: 716429, title: 'Pasta' }));

      // Act
      await provider.getById('716429');

      // Assert
      const { url, init } = fetchCall();
      expect(url.href).toBe(
        'https://api.spoonacular.com/recipes/716429/information?includeNutrition=true',
      );
      expect(init.headers).toEqual({ 'x-api-key': FAKE_KEY });
      expect(init.signal).toBeInstanceOf(AbortSignal);
    });

    it('chuyển dữ liệu đầy đủ sang cùng định dạng với món nội bộ', async () => {
      // Arrange
      fetchSpy.mockResolvedValue(
        jsonResponse({
          id: 716429,
          title: '  Pasta  ',
          image: 'https://img/716429.jpg',
          servings: 4,
          readyInMinutes: 45,
          diets: ['vegetarian', 123, 'dairy free'], // phần tử không phải chuỗi bị bỏ
          dishTypes: ['main course'],
          analyzedInstructions: [
            { steps: [{ step: '  Boil water. ' }, { step: '' }, { step: 42 }] },
            { steps: [{ step: 'Add pasta.' }] },
          ],
          extendedIngredients: [
            {
              id: 20420,
              name: 'pasta',
              nameClean: 'spaghetti',
              original: '200 g spaghetti',
              amount: 200.456,
              unit: ' g ',
            },
          ],
          nutrition: {
            nutrients: [
              ...mainNutrients(),
              { name: 'Fiber', amount: 5 },
              { name: 'Sugar', amount: 3 },
              { name: 'Sodium', amount: 400 },
            ],
          },
        }),
      );

      // Act
      const result = await provider.getById('716429');

      // Assert
      expect(result).toEqual({
        id: '716429',
        source: RecipeSource.SPOONACULAR,
        title: 'Pasta',
        imageUrl: 'https://img/716429.jpg',
        servings: 4,
        readyInMinutes: 45,
        diets: ['vegetarian', 'dairy free'],
        dishTypes: ['main course'],
        steps: ['Boil water.', 'Add pasta.'],
        videoUrl: null,
        ingredients: [
          {
            id: 20420,
            nameVi: '200 g spaghetti', // dòng gốc cho dễ đọc
            nameEn: 'spaghetti',
            quantity: 200.46, // làm tròn 2 chữ số
            unit: 'g',
            sortOrder: 0,
          },
        ],
        nutrition: {
          calories: 500,
          protein: 20,
          fat: 15,
          carbohydrates: 60,
          fiber: 5,
          sugar: 3,
          sodium: 400,
        },
        nutritionCoverage: NutritionCoverage.FULL,
        author: null,
      });
    });

    it('thiếu dữ liệu thì dùng giá trị mặc định an toàn', async () => {
      // Arrange
      fetchSpy.mockResolvedValue(
        jsonResponse({ id: 1, title: '   ', servings: 0, diets: [], dishTypes: 'soup' }),
      );

      // Act
      const result = await provider.getById('1');

      // Assert
      expect(result).toMatchObject({
        title: 'Món không tên',
        imageUrl: null,
        servings: 1, // servings <= 0 thì coi như 1 khẩu phần
        readyInMinutes: null,
        diets: [], // mảng rỗng giữ nguyên là mảng rỗng
        dishTypes: [], // không phải mảng -> mảng rỗng
        steps: [],
        ingredients: [],
        nutrition: null,
        nutritionCoverage: NutritionCoverage.NONE,
      });
    });

    it.each([
      ['<ol><li>Boil water</li><li>Add pasta</li></ol>', ['Boil water', 'Add pasta']],
      ['<p>Step A</p><p>Step B</p>', ['Step A', 'Step B']],
      ['Step A<br/>Step B<BR>Step C', ['Step A', 'Step B', 'Step C']],
      ['Step A\r\n\r\n  Step B  ', ['Step A', 'Step B']],
    ])('không có bước tách sẵn thì tách đoạn hướng dẫn %j', async (instructions, expected) => {
      // Arrange
      fetchSpy.mockResolvedValue(
        jsonResponse({ id: 1, title: 'A', instructions, analyzedInstructions: [] }),
      );

      // Act
      const result = await provider.getById('1');

      // Assert
      expect(result.steps).toEqual(expected);
    });

    it('nguyên liệu thiếu thông tin thì dùng giá trị thay thế theo thứ tự', async () => {
      // Arrange
      fetchSpy.mockResolvedValue(
        jsonResponse({
          id: 1,
          title: 'A',
          extendedIngredients: [
            {}, // thiếu hết
            { name: ' salt ', nameClean: null, amount: 'a pinch', unit: '' },
          ],
        }),
      );

      // Act
      const { ingredients } = await provider.getById('1');

      // Assert
      expect(ingredients).toEqual([
        {
          id: 1,
          nameVi: 'Nguyên liệu 1',
          nameEn: 'Nguyên liệu 1',
          quantity: null,
          unit: null,
          sortOrder: 0,
        },
        { id: 2, nameVi: 'salt', nameEn: 'salt', quantity: null, unit: null, sortOrder: 1 },
      ]);
    });

    it('thiếu một chỉ số chính (vd fat) thì coi như không có dinh dưỡng', async () => {
      // Arrange
      fetchSpy.mockResolvedValue(
        jsonResponse({
          id: 1,
          title: 'A',
          nutrition: {
            nutrients: mainNutrients().filter((n) => n.name !== 'Fat'),
          },
        }),
      );

      // Act
      const result = await provider.getById('1');

      // Assert
      expect(result.nutrition).toBeNull();
      expect(result.nutritionCoverage).toBe(NutritionCoverage.NONE);
    });

    it('chỉ số phụ không có thì bỏ hẳn khỏi khối dinh dưỡng; amount không phải số bị bỏ qua', async () => {
      // Arrange
      fetchSpy.mockResolvedValue(
        jsonResponse({
          id: 1,
          title: 'A',
          nutrition: {
            nutrients: [...mainNutrients(), { name: 'Fiber', amount: '5' }],
          },
        }),
      );

      // Act
      const result = await provider.getById('1');

      // Assert
      expect(result.nutrition).toEqual({
        calories: 500,
        protein: 20,
        fat: 15,
        carbohydrates: 60,
      });
      expect(result.nutritionCoverage).toBe(NutritionCoverage.FULL);
    });

    it('Spoonacular trả 404 thì báo 404 (không đổi thành 503), không ghi cảnh báo', async () => {
      // Arrange
      fetchSpy.mockResolvedValue(jsonResponse({}, 404));

      // Act + Assert
      await expect(provider.getById('999999')).rejects.toThrow(
        new NotFoundException('Không tìm thấy công thức'),
      );
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it.each([
      ['HTTP 500', () => fetchSpy.mockResolvedValue(jsonResponse({}, 500))],
      ['HTTP 402 (hết quota)', () => fetchSpy.mockResolvedValue(jsonResponse({}, 402))],
      ['lỗi mạng / timeout', () => fetchSpy.mockRejectedValue(new Error('timeout'))],
      [
        'body không phải JSON',
        () => fetchSpy.mockResolvedValue(new Response('<html>', { status: 200 })),
      ],
    ])('%s thì đổi thành 503 và ghi cảnh báo', async (_label, arrange) => {
      // Arrange
      arrange();

      // Act + Assert
      await expect(provider.getById('716429')).rejects.toThrow(
        new ServiceUnavailableException(UNAVAILABLE_MESSAGE),
      );
      expect(warnSpy).toHaveBeenCalledWith(
        'Không lấy được chi tiết món Spoonacular 716429',
        expect.anything(),
      );
    });
  });

  // ------------------------------------------------------------ parseIngredients
  describe('parseIngredients (nguồn dinh dưỡng dự phòng)', () => {
    it('danh sách rỗng thì trả [] ngay, không đọc key, không gọi mạng', async () => {
      // Act
      const result = await provider.parseIngredients([]);

      // Assert
      expect(result).toEqual([]);
      expect(configMock.get).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('thiếu API key thì trả [] và ghi cảnh báo, không ném lỗi', async () => {
      // Arrange
      configMock.get.mockReturnValue(undefined);

      // Act
      const result = await provider.parseIngredients(['200 g rice']);

      // Assert
      expect(result).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalled();
    });

    it('gửi 1 request POST cho cả công thức: mỗi dòng 1 nguyên liệu, servings = 1', async () => {
      // Arrange
      configMock.get.mockReturnValue('a b&c'); // key có ký tự đặc biệt
      fetchSpy.mockResolvedValue(jsonResponse([]));

      // Act
      await provider.parseIngredients(['200 g rice', '2 eggs']);

      // Assert
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const { url, init } = fetchCall();
      expect(`${url.origin}${url.pathname}`).toBe(
        'https://api.spoonacular.com/recipes/parseIngredients',
      );
      expect(url.searchParams.get('apiKey')).toBe('a b&c'); // đã được mã hoá đúng
      expect(init.method).toBe('POST');
      expect(init.headers).toEqual({ 'Content-Type': 'application/x-www-form-urlencoded' });
      expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({
        ingredientList: '200 g rice\n2 eggs',
        servings: '1',
        includeNutrition: 'true',
      });
    });

    it('trả dinh dưỡng theo đúng thứ tự dòng; dòng không ước tính được là null', async () => {
      // Arrange
      fetchSpy.mockResolvedValue(
        jsonResponse([
          { nutrition: { nutrients: [...mainNutrients(), { name: 'Sodium', amount: 10 }] } },
          { name: 'unknown thing' }, // không có nutrition
          // dòng thứ 3 không có trong kết quả
        ]),
      );

      // Act
      const result = await provider.parseIngredients(['200 g rice', 'xyz', '1 egg']);

      // Assert
      expect(result).toEqual([
        {
          calories: 500,
          protein: 20,
          fat: 15,
          carbohydrates: 60,
          fiber: null, // ở đây giữ null (khác getById bỏ hẳn key)
          sugar: null,
          sodium: 10,
        },
        null,
        null,
      ]);
    });

    it('HTTP lỗi thì trả [] và ghi cảnh báo kèm mã lỗi + nội dung', async () => {
      // Arrange
      fetchSpy.mockResolvedValue(new Response('quota exceeded', { status: 402 }));

      // Act
      const result = await provider.parseIngredients(['200 g rice']);

      // Assert
      expect(result).toEqual([]);
      expect(warnSpy).toHaveBeenCalledWith(
        'Spoonacular parseIngredients trả 402: quota exceeded',
      );
    });

    it('body không phải mảng thì trả [] và ghi cảnh báo', async () => {
      // Arrange
      fetchSpy.mockResolvedValue(jsonResponse({ results: [] }));

      // Act
      const result = await provider.parseIngredients(['200 g rice']);

      // Assert
      expect(result).toEqual([]);
      expect(warnSpy).toHaveBeenCalledWith(
        'Spoonacular parseIngredients trả body không phải mảng',
      );
    });

    it('lỗi mạng / timeout thì trả [], không ném lỗi', async () => {
      // Arrange
      fetchSpy.mockRejectedValue(new Error('timeout'));

      // Act + Assert
      await expect(provider.parseIngredients(['200 g rice'])).resolves.toEqual([]);
      expect(warnSpy).toHaveBeenCalled();
    });
  });
});
