import { BadRequestException, RequestMethod, Type, ValidationPipe } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { Test } from '@nestjs/testing';
import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator';
import { IngredientAutocompleteQueryDto } from './dto/ingredient-autocomplete-query.dto';
import { IngredientsController } from './ingredients.controller';
import { IngredientsService } from './ingredients.service';

// Controller chỉ chuyển tiếp q và limit nên IngredientsService được mock toàn bộ.
// Logic tìm kiếm (trim, chặn trần limit = 10) đã có trong ingredients.service.spec.ts.
// IngredientAutocompleteQueryDto chưa có test ở đâu khác nên được kiểm tra ở đây,
// dùng đúng cấu hình ValidationPipe toàn cục trong main.ts.
const ingredientsServiceMock = {
  autocomplete: jest.fn(),
};

const pipe = new ValidationPipe({ whitelist: true, transform: true });

function parse<T>(metatype: Type<T>, query: Record<string, unknown>): Promise<T> {
  return pipe.transform(query, { type: 'query', metatype }) as Promise<T>;
}

// Trả danh sách thông báo lỗi của response 400.
async function errorMessages(query: Record<string, unknown>): Promise<string[]> {
  try {
    await parse(IngredientAutocompleteQueryDto, query);
  } catch (error) {
    if (error instanceof BadRequestException) {
      return (error.getResponse() as { message: string[] }).message;
    }
    throw error;
  }
  throw new Error('Mong đợi lỗi 400 nhưng query lại hợp lệ');
}

describe('IngredientsController', () => {
  let controller: IngredientsController;

  beforeEach(async () => {
    jest.resetAllMocks();
    const moduleRef = await Test.createTestingModule({
      controllers: [IngredientsController],
      providers: [{ provide: IngredientsService, useValue: ingredientsServiceMock }],
    }).compile();
    controller = moduleRef.get(IngredientsController);
  });

  describe('GET /ingredients/autocomplete', () => {
    it('truyền q và limit cho service, trả nguyên kết quả', async () => {
      // Arrange
      const suggestions = [{ id: 1, nameVi: 'Hành tây', nameEn: 'Onion', commonUnit: 'củ' }];
      ingredientsServiceMock.autocomplete.mockResolvedValue(suggestions);

      // Act
      const result = await controller.autocomplete({ q: 'hanh', limit: 5 });

      // Assert
      expect(ingredientsServiceMock.autocomplete).toHaveBeenCalledTimes(1);
      expect(ingredientsServiceMock.autocomplete).toHaveBeenCalledWith('hanh', 5);
      expect(result).toBe(suggestions);
    });

    it('query rỗng: chuyển undefined cho cả q và limit, để service tự xử lý', async () => {
      // Arrange
      ingredientsServiceMock.autocomplete.mockResolvedValue([]);

      // Act
      const result = await controller.autocomplete({});

      // Assert
      expect(ingredientsServiceMock.autocomplete).toHaveBeenCalledWith(undefined, undefined);
      expect(result).toEqual([]);
    });

    it('limit lớn hơn 10 vẫn chuyển nguyên, việc chặn trần là của service', async () => {
      // Arrange
      ingredientsServiceMock.autocomplete.mockResolvedValue([]);

      // Act
      await controller.autocomplete({ q: 'ga', limit: 50 });

      // Assert
      expect(ingredientsServiceMock.autocomplete).toHaveBeenCalledWith('ga', 50);
    });

    it('lỗi từ service được ném tiếp ra ngoài, không bị nuốt', async () => {
      // Arrange
      ingredientsServiceMock.autocomplete.mockRejectedValue(new Error('DB lỗi'));

      // Act + Assert
      await expect(controller.autocomplete({ q: 'ga' })).rejects.toThrow('DB lỗi');
    });
  });

  describe('Khai báo route (metadata)', () => {
    const proto = IngredientsController.prototype as unknown as Record<string, object>;

    it('controller gắn với tiền tố /ingredients', () => {
      // Act
      const prefix = Reflect.getMetadata(PATH_METADATA, IngredientsController);

      // Assert
      expect(prefix).toBe('ingredients');
    });

    it('autocomplete gắn với GET /ingredients/autocomplete', () => {
      // Act
      const method = Reflect.getMetadata(METHOD_METADATA, proto.autocomplete);
      const path = Reflect.getMetadata(PATH_METADATA, proto.autocomplete);

      // Assert
      expect(method).toBe(RequestMethod.GET);
      expect(path).toBe('autocomplete');
    });

    it('route không gắn @Public: phải đăng nhập (JWT) mới gọi được', () => {
      // Act
      const onHandler = Reflect.getMetadata(IS_PUBLIC_KEY, proto.autocomplete);
      const onClass = Reflect.getMetadata(IS_PUBLIC_KEY, IngredientsController);

      // Assert
      expect(onHandler).toBeUndefined();
      expect(onClass).toBeUndefined();
    });

    it('tham số đầu tiên lấy toàn bộ query string (@Query())', () => {
      // Arrange: Nest lưu tham số route theo dạng { "<loại>:<index>": { index, data, pipes } }
      const args = Reflect.getMetadata(
        ROUTE_ARGS_METADATA,
        IngredientsController,
        'autocomplete',
      ) as Record<string, { index: number; data?: unknown }>;

      // Act
      const queryArg = args[`${RouteParamtypes.QUERY}:0`];

      // Assert
      expect(queryArg).toBeDefined();
      expect(queryArg.data).toBeUndefined(); // không chỉ lấy 1 key, mà cả object query
    });

    it('kiểu tham số là IngredientAutocompleteQueryDto (để ValidationPipe biết DTO nào)', () => {
      // Act
      const paramTypes = Reflect.getMetadata(
        'design:paramtypes',
        IngredientsController.prototype,
        'autocomplete',
      ) as unknown[];

      // Assert
      expect(paramTypes[0]).toBe(IngredientAutocompleteQueryDto);
    });
  });

  describe('IngredientAutocompleteQueryDto (ValidationPipe toàn cục)', () => {
    describe('dữ liệu hợp lệ', () => {
      it('query rỗng hợp lệ: q và limit đều undefined', async () => {
        // Act
        const dto = await parse(IngredientAutocompleteQueryDto, {});

        // Assert
        expect(dto).toBeInstanceOf(IngredientAutocompleteQueryDto);
        expect(dto.q).toBeUndefined();
        expect(dto.limit).toBeUndefined();
      });

      it('cắt khoảng trắng hai đầu của q', async () => {
        // Act
        const dto = await parse(IngredientAutocompleteQueryDto, { q: '  hành tây  ' });

        // Assert
        expect(dto.q).toBe('hành tây');
      });

      it('q chỉ toàn khoảng trắng thành chuỗi rỗng, vẫn hợp lệ (service trả [])', async () => {
        // Act
        const dto = await parse(IngredientAutocompleteQueryDto, { q: '   ' });

        // Assert
        expect(dto.q).toBe('');
      });

      it.each([
        ['1', 1],
        ['5', 5],
        [' 7 ', 7],
        ['50', 50], // DTO không chặn trần, service tự cắt về 10
      ])('limit "%s" được đổi thành số %d', async (raw, expected) => {
        // Act
        const dto = await parse(IngredientAutocompleteQueryDto, { q: 'ga', limit: raw });

        // Assert
        expect(dto.limit).toBe(expected);
      });

      it('trường lạ không khai báo trong DTO bị loại bỏ (whitelist)', async () => {
        // Act
        const dto = await parse(IngredientAutocompleteQueryDto, { q: 'ga', userId: '1' });

        // Assert
        expect(dto).not.toHaveProperty('userId');
      });
    });

    describe('dữ liệu không hợp lệ (trả 400)', () => {
      it('lỗi validate được trả dưới dạng BadRequestException (HTTP 400)', async () => {
        // Act + Assert
        await expect(
          parse(IngredientAutocompleteQueryDto, { limit: '0' }),
        ).rejects.toBeInstanceOf(BadRequestException);
      });

      it.each([
        ['limit = 0', { limit: '0' }, 'limit phải từ 1 trở lên'],
        ['limit âm', { limit: '-3' }, 'limit phải từ 1 trở lên'],
        ['limit = 1.5', { limit: '1.5' }, 'limit phải là số nguyên'],
        ['limit không phải số', { limit: 'abc' }, 'limit phải là số nguyên'],
        ['q gửi 2 lần (thành mảng)', { q: ['ga', 'bo'] }, 'Từ khoá tìm kiếm không hợp lệ'],
      ])('%s → báo lỗi 400', async (_label, query, message) => {
        // Act
        const messages = await errorMessages(query);

        // Assert
        expect(messages).toContain(message);
      });
    });
  });
});
