import { BadRequestException, HttpStatus, NotFoundException, RequestMethod } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { RecipeSource } from '../generated/prisma/enums';
import { PopularRecipeDto } from './dto/popular-recipe.dto';
import { SearchRecipeDto } from './dto/search-recipe.dto';
import { RecipeAggregatorService } from './recipe-aggregator.service';
import { RecipesController } from './recipes.controller';
import { RecipesService } from './recipes.service';

// Controller chỉ chuyển tiếp: mock cả 2 service.
// (Guard JWT là guard toàn cục ở AuthModule, ValidationPipe cũng toàn cục,
// nên cả hai không chạy trong unit test controller.)
const recipesServiceMock = {
  create: jest.fn(),
  listMine: jest.fn(),
  getById: jest.fn(),
  update: jest.fn(),
  remove: jest.fn(),
};
const aggregatorMock = {
  search: jest.fn(),
  popular: jest.fn(),
};

const user = { id: 9 };

// Tạo query tìm kiếm như sau khi ValidationPipe chạy xong (có giá trị mặc định).
function searchQuery(overrides: Partial<SearchRecipeDto> = {}): SearchRecipeDto {
  return Object.assign(new SearchRecipeDto(), overrides);
}

describe('RecipesController', () => {
  let controller: RecipesController;

  beforeEach(async () => {
    jest.resetAllMocks();
    const moduleRef = await Test.createTestingModule({
      controllers: [RecipesController],
      providers: [
        { provide: RecipesService, useValue: recipesServiceMock },
        { provide: RecipeAggregatorService, useValue: aggregatorMock },
      ],
    }).compile();
    controller = moduleRef.get(RecipesController);
  });

  describe('GET /recipes/search', () => {
    it('chỉ có tên món: gọi aggregator với nguyên query và user.id', async () => {
      // Arrange
      const query = searchQuery({ name: 'phở' });
      const page = { data: [], meta: { count: 0 } };
      aggregatorMock.search.mockResolvedValue(page);

      // Act
      const result = await controller.search(user, query);

      // Assert
      expect(aggregatorMock.search).toHaveBeenCalledWith(query, 9);
      expect(result).toBe(page);
    });

    it('chỉ có nguyên liệu (không có tên) vẫn hợp lệ', async () => {
      // Arrange
      const query = searchQuery({ ingredients: ['beef'] });
      aggregatorMock.search.mockResolvedValue({ data: [] });

      // Act
      await controller.search(user, query);

      // Assert
      expect(aggregatorMock.search).toHaveBeenCalledWith(query, 9);
    });

    it('có cả tên và nguyên liệu thì chuyển tiếp cả hai', async () => {
      // Arrange
      const query = searchQuery({ name: 'phở', ingredients: ['beef', 'onion'], limit: 5 });
      aggregatorMock.search.mockResolvedValue({ data: [] });

      // Act
      await controller.search(user, query);

      // Assert
      expect(aggregatorMock.search).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'phở', ingredients: ['beef', 'onion'], limit: 5 }),
        9,
      );
    });

    it.each([
      ['không có tên, danh sách nguyên liệu rỗng', {}],
      ['tên rỗng ""', { name: '' }],
      ['chỉ có bộ lọc, thiếu tên và nguyên liệu', { diet: 'vegan', maxReadyTime: 30 }],
    ])('%s thì 400 và không gọi aggregator', (_label, overrides) => {
      // Arrange
      const query = searchQuery(overrides);

      // Act + Assert (ném lỗi đồng bộ, trước khi gọi service)
      expect(() => controller.search(user, query)).toThrow(
        new BadRequestException('Vui lòng nhập tên món hoặc chọn ít nhất 1 nguyên liệu'),
      );
      expect(aggregatorMock.search).not.toHaveBeenCalled();
    });

    it('lỗi từ aggregator được ném nguyên vẹn', async () => {
      // Arrange
      const error = new Error('db down');
      aggregatorMock.search.mockRejectedValue(error);

      // Act + Assert
      await expect(controller.search(user, searchQuery({ name: 'phở' }))).rejects.toBe(error);
    });
  });

  describe('GET /recipes/popular', () => {
    it('truyền limit của query và user.id sang aggregator', async () => {
      // Arrange
      const page = { data: [], meta: { count: 0 } };
      aggregatorMock.popular.mockResolvedValue(page);

      // Act
      const result = await controller.popular(user, Object.assign(new PopularRecipeDto(), { limit: 8 }));

      // Assert
      expect(aggregatorMock.popular).toHaveBeenCalledWith(8, 9);
      expect(result).toBe(page);
    });

    it('không gửi limit thì dùng mặc định 5 của DTO', async () => {
      // Arrange
      aggregatorMock.popular.mockResolvedValue({ data: [] });

      // Act
      await controller.popular(user, new PopularRecipeDto());

      // Assert
      expect(aggregatorMock.popular).toHaveBeenCalledWith(5, 9);
    });
  });

  describe('Các route còn lại: chuyển tiếp sang RecipesService', () => {
    it('POST /recipes: truyền user.id và dto', async () => {
      // Arrange
      const dto = { title: 'Phở bò' } as never;
      const created = { id: '1', title: 'Phở bò' };
      recipesServiceMock.create.mockResolvedValue(created);

      // Act
      const result = await controller.create(user, dto);

      // Assert
      expect(recipesServiceMock.create).toHaveBeenCalledWith(9, dto);
      expect(result).toBe(created);
    });

    it('GET /recipes/mine: truyền user.id và query phân trang', async () => {
      // Arrange
      const query = { cursor: 12, limit: 20 };
      const page = { data: [], meta: { nextCursor: null } };
      recipesServiceMock.listMine.mockResolvedValue(page);

      // Act
      const result = await controller.listMine(user, query);

      // Assert
      expect(recipesServiceMock.listMine).toHaveBeenCalledWith(9, query);
      expect(result).toBe(page);
    });

    it('GET /recipes/:id: truyền id (chuỗi), source và user.id theo đúng thứ tự', async () => {
      // Arrange
      const detail = { id: '716429', source: RecipeSource.SPOONACULAR };
      recipesServiceMock.getById.mockResolvedValue(detail);

      // Act
      const result = await controller.getById(user, '716429', {
        source: RecipeSource.SPOONACULAR,
      });

      // Assert
      expect(recipesServiceMock.getById).toHaveBeenCalledWith(
        '716429',
        RecipeSource.SPOONACULAR,
        9,
      );
      expect(result).toBe(detail);
    });

    it('PATCH /recipes/:id: truyền user.id, id và dto', async () => {
      // Arrange
      const dto = { title: 'Phở gà' };
      recipesServiceMock.update.mockResolvedValue({ id: '3' });

      // Act
      await controller.update(user, '3', dto);

      // Assert
      expect(recipesServiceMock.update).toHaveBeenCalledWith(9, '3', dto);
    });

    it('DELETE /recipes/:id: truyền user.id và id, không trả body', async () => {
      // Arrange
      recipesServiceMock.remove.mockResolvedValue(undefined);

      // Act
      const result = await controller.remove(user, '3');

      // Assert
      expect(recipesServiceMock.remove).toHaveBeenCalledWith(9, '3');
      expect(result).toBeUndefined();
    });

    it('lỗi từ service (vd 404 không tìm thấy) được ném nguyên vẹn', async () => {
      // Arrange
      const error = new NotFoundException('Không tìm thấy công thức');
      recipesServiceMock.getById.mockRejectedValue(error);

      // Act + Assert
      await expect(
        controller.getById(user, '999', { source: RecipeSource.LOCAL }),
      ).rejects.toBe(error);
    });
  });

  describe('Khai báo route (metadata)', () => {
    const proto = RecipesController.prototype as unknown as Record<string, object>;

    it.each([
      ['create', RequestMethod.POST, '/'],
      ['search', RequestMethod.GET, 'search'],
      ['popular', RequestMethod.GET, 'popular'],
      ['listMine', RequestMethod.GET, 'mine'],
      ['getById', RequestMethod.GET, ':id'],
      ['update', RequestMethod.PATCH, ':id'],
      ['remove', RequestMethod.DELETE, ':id'],
    ])('%s gắn với %s /recipes/%s', (handler, method, path) => {
      // Act
      const actualMethod = Reflect.getMetadata(METHOD_METADATA, proto[handler]);
      const actualPath = Reflect.getMetadata(PATH_METADATA, proto[handler]);

      // Assert
      expect(actualMethod).toBe(method);
      expect(actualPath).toBe(path);
    });

    it('route tĩnh search/popular/mine khai báo TRƯỚC :id để không bị route động bắt nhầm', () => {
      // Arrange: Nest đăng ký route theo thứ tự khai báo phương thức trong class
      const getPaths = Object.getOwnPropertyNames(proto)
        .filter((name) => name !== 'constructor')
        .filter((name) => Reflect.getMetadata(METHOD_METADATA, proto[name]) === RequestMethod.GET)
        .map((name) => Reflect.getMetadata(PATH_METADATA, proto[name]));

      // Assert
      expect(getPaths).toEqual(['search', 'popular', 'mine', ':id']);
    });

    it('DELETE /recipes/:id trả 204 No Content', () => {
      // Act
      const status = Reflect.getMetadata(HTTP_CODE_METADATA, proto.remove);

      // Assert
      expect(status).toBe(HttpStatus.NO_CONTENT);
    });
  });
});
