import {
  BadRequestException,
  HttpStatus,
  NotFoundException,
  ParseIntPipe,
  RequestMethod,
} from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { RecipeSource } from '../generated/prisma/enums';
import { CreateFavoriteDto } from './dto/create-favorite.dto';
import { FavoritesController } from './favorites.controller';
import { FavoritesService } from './favorites.service';

// Controller chỉ chuyển tiếp nên FavoritesService được mock toàn bộ.
// Guard JWT và ValidationPipe là toàn cục nên không chạy trong unit test controller.
// Phần validate CreateFavoriteDto đã có trong favorites.service.spec.ts, không lặp lại.
const favoritesServiceMock = {
  list: jest.fn(),
  create: jest.fn(),
  remove: jest.fn(),
};

const user = { id: 9 };

describe('FavoritesController', () => {
  let controller: FavoritesController;

  beforeEach(async () => {
    jest.resetAllMocks();
    const moduleRef = await Test.createTestingModule({
      controllers: [FavoritesController],
      providers: [{ provide: FavoritesService, useValue: favoritesServiceMock }],
    }).compile();
    controller = moduleRef.get(FavoritesController);
  });

  describe('GET /favorites', () => {
    it('truyền user.id và query phân trang, trả nguyên kết quả của service', async () => {
      // Arrange
      const query = { cursor: 15, limit: 20 };
      const page = { data: [{ id: 14 }], meta: { nextCursor: null } };
      favoritesServiceMock.list.mockResolvedValue(page);

      // Act
      const result = await controller.list(user, query);

      // Assert
      expect(favoritesServiceMock.list).toHaveBeenCalledWith(9, query);
      expect(result).toBe(page);
    });

    it('query rỗng (trang đầu) vẫn được chuyển tiếp nguyên vẹn', async () => {
      // Arrange
      const page = { data: [], meta: { nextCursor: null } };
      favoritesServiceMock.list.mockResolvedValue(page);

      // Act
      const result = await controller.list(user, {});

      // Assert
      expect(favoritesServiceMock.list).toHaveBeenCalledWith(9, {});
      expect(result).toEqual({ data: [], meta: { nextCursor: null } });
    });
  });

  describe('POST /favorites', () => {
    it.each([
      [
        'món LOCAL (không cần snapshot)',
        { recipeId: '3', source: RecipeSource.LOCAL },
      ],
      [
        'món SPOONACULAR (kèm snapshot)',
        {
          recipeId: '716429',
          source: RecipeSource.SPOONACULAR,
          titleSnapshot: 'Pasta',
          imageSnapshot: 'https://img/716429.jpg',
        },
      ],
    ])('%s: truyền user.id và dto', async (_label, body) => {
      // Arrange
      const dto = Object.assign(new CreateFavoriteDto(), body);
      const created = { id: 21, ...body };
      favoritesServiceMock.create.mockResolvedValue(created);

      // Act
      const result = await controller.create(user, dto);

      // Assert
      expect(favoritesServiceMock.create).toHaveBeenCalledTimes(1);
      expect(favoritesServiceMock.create).toHaveBeenCalledWith(9, dto);
      expect(result).toBe(created);
    });

    it.each([
      [
        '400 thiếu titleSnapshot cho SPOONACULAR',
        new BadRequestException('Thiếu tên công thức (titleSnapshot) cho nguồn SPOONACULAR'),
        { recipeId: '716429', source: RecipeSource.SPOONACULAR },
      ],
      [
        '404 món LOCAL không tồn tại',
        new NotFoundException('Không tìm thấy công thức'),
        { recipeId: '999', source: RecipeSource.LOCAL },
      ],
    ])('lỗi từ service (%s) được ném nguyên vẹn', async (_label, error, body) => {
      // Arrange
      favoritesServiceMock.create.mockRejectedValue(error);
      const dto = Object.assign(new CreateFavoriteDto(), body);

      // Act + Assert
      await expect(controller.create(user, dto)).rejects.toBe(error);
    });
  });

  describe('DELETE /favorites/:id', () => {
    it('truyền user.id và id (số), không trả body', async () => {
      // Arrange
      favoritesServiceMock.remove.mockResolvedValue(undefined);

      // Act
      const result = await controller.remove(user, 14);

      // Assert
      expect(favoritesServiceMock.remove).toHaveBeenCalledWith(9, 14);
      expect(result).toBeUndefined();
    });

    it('id không có / không phải của user: service không báo lỗi, controller vẫn trả rỗng (204)', async () => {
      // Arrange: service dùng deleteMany theo (id, userId) nên luôn kết thúc bình thường
      favoritesServiceMock.remove.mockResolvedValue(undefined);

      // Act
      const result = await controller.remove(user, 999);

      // Assert
      expect(favoritesServiceMock.remove).toHaveBeenCalledWith(9, 999);
      expect(result).toBeUndefined();
    });

    it('lỗi bất ngờ từ service (vd mất kết nối DB) được ném nguyên vẹn', async () => {
      // Arrange
      const error = new Error('db down');
      favoritesServiceMock.remove.mockRejectedValue(error);

      // Act + Assert
      await expect(controller.remove(user, 999)).rejects.toBe(error);
    });
  });

  describe('Khai báo route (metadata)', () => {
    const proto = FavoritesController.prototype as unknown as Record<string, object>;

    it('controller gắn với tiền tố /favorites', () => {
      // Act
      const prefix = Reflect.getMetadata(PATH_METADATA, FavoritesController);

      // Assert
      expect(prefix).toBe('favorites');
    });

    it.each([
      ['list', RequestMethod.GET, '/'],
      ['create', RequestMethod.POST, '/'],
      ['remove', RequestMethod.DELETE, ':id'],
    ])('%s gắn với %s /favorites/%s', (handler, method, path) => {
      // Act
      const actualMethod = Reflect.getMetadata(METHOD_METADATA, proto[handler]);
      const actualPath = Reflect.getMetadata(PATH_METADATA, proto[handler]);

      // Assert
      expect(actualMethod).toBe(method);
      expect(actualPath).toBe(path);
    });

    it('DELETE /favorites/:id trả 204 No Content', () => {
      // Act
      const status = Reflect.getMetadata(HTTP_CODE_METADATA, proto.remove);

      // Assert
      expect(status).toBe(HttpStatus.NO_CONTENT);
    });
  });

  describe('Tham số :id đi qua ParseIntPipe', () => {
    it('tham số "id" của remove được khai báo kèm ParseIntPipe', () => {
      // Arrange: Nest lưu thông tin tham số route theo dạng { key: { index, data, pipes } }
      const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, FavoritesController, 'remove') as Record<
        string,
        { index: number; data?: unknown; pipes: unknown[] }
      >;

      // Act
      const idArg = Object.values(args).find((arg) => arg.data === 'id');

      // Assert
      expect(idArg).toBeDefined();
      expect(idArg?.index).toBe(1); // tham số thứ 2: remove(user, id)
      expect(idArg?.pipes).toContain(ParseIntPipe);
    });

    it.each([
      ['14', 14],
      ['1', 1],
    ])('ParseIntPipe đổi "%s" thành số %d', async (raw, expected) => {
      // Arrange
      const pipe = new ParseIntPipe();

      // Act
      const value = await pipe.transform(raw, { type: 'param', data: 'id' });

      // Assert
      expect(value).toBe(expected);
    });

    it.each(['abc', '1.5', '', '12a'])(
      'ParseIntPipe từ chối id "%s" bằng lỗi 400 (service không bao giờ được gọi)',
      async (raw) => {
        // Arrange
        const pipe = new ParseIntPipe();

        // Act + Assert
        await expect(pipe.transform(raw, { type: 'param', data: 'id' })).rejects.toBeInstanceOf(
          BadRequestException,
        );
      },
    );
  });
});
