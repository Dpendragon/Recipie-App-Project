import { ForbiddenException, HttpStatus, NotFoundException, RequestMethod } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator';
import { RecipeSource } from '../generated/prisma/enums';
import { ListReviewsQueryDto, ReviewSourceQueryDto } from './dto/review-query.dto';
import { ReviewsController } from './reviews.controller';
import { ReviewsService } from './reviews.service';

// Controller chỉ chuyển tiếp sang ReviewsService (logic đã có trong
// reviews.service.spec.ts) nên service được mock toàn bộ. Điểm dễ sai ở đây là
// THỨ TỰ tham số (userId, recipeId, source, ...) và mã HTTP của POST/DELETE.
// CreateReviewDto đã được test trong reviews.service.spec.ts nên không lặp lại.
const reviewsServiceMock = {
  listMine: jest.fn(),
  upsert: jest.fn(),
  listByRecipe: jest.fn(),
  remove: jest.fn(),
};

const proto = ReviewsController.prototype;
const user = { id: 7 };

async function check<T extends object>(cls: new () => T, plain: Record<string, unknown>) {
  const dto = plainToInstance(cls, plain);
  const errors = await validate(dto, { whitelist: true });
  return { dto, errors, invalid: errors.map((e) => e.property) };
}

describe('ReviewsController', () => {
  let controller: ReviewsController;

  beforeEach(async () => {
    jest.resetAllMocks();
    const moduleRef = await Test.createTestingModule({
      controllers: [ReviewsController],
      providers: [{ provide: ReviewsService, useValue: reviewsServiceMock }],
    }).compile();
    controller = moduleRef.get(ReviewsController);
  });

  describe('chuyển tiếp sang ReviewsService', () => {
    it('listMine: truyền id người đăng nhập và query phân trang', async () => {
      // Arrange
      const query = { cursor: 5, limit: 10 };
      const page = { items: [], nextCursor: null };
      reviewsServiceMock.listMine.mockResolvedValue(page);

      // Act
      const result = await controller.listMine(user, query);

      // Assert
      expect(reviewsServiceMock.listMine).toHaveBeenCalledWith(7, query);
      expect(result).toBe(page);
    });

    it('upsert: gọi (userId, recipeId, source, body) đúng thứ tự', async () => {
      // Arrange
      const dto = { rating: 5, comment: 'Ngon' };
      const saved = { id: 1, rating: 5 };
      reviewsServiceMock.upsert.mockResolvedValue(saved);

      // Act
      const result = await controller.upsert(user, '716429', { source: RecipeSource.SPOONACULAR }, dto);

      // Assert
      expect(reviewsServiceMock.upsert).toHaveBeenCalledWith(7, '716429', RecipeSource.SPOONACULAR, dto);
      expect(result).toBe(saved);
    });

    it('listByRecipe: tách source ra riêng và vẫn truyền cả query (cursor, limit)', async () => {
      // Arrange
      const query = { source: RecipeSource.LOCAL, cursor: 3, limit: 20 };
      const page = { items: [], nextCursor: null };
      reviewsServiceMock.listByRecipe.mockResolvedValue(page);

      // Act
      const result = await controller.listByRecipe(user, 'abc-uuid', query);

      // Assert
      expect(reviewsServiceMock.listByRecipe).toHaveBeenCalledWith(7, 'abc-uuid', RecipeSource.LOCAL, query);
      expect(result).toBe(page);
    });

    it('remove: gọi (userId, recipeId, source)', async () => {
      // Arrange
      reviewsServiceMock.remove.mockResolvedValue(undefined);

      // Act
      await controller.remove(user, 'abc-uuid', { source: RecipeSource.LOCAL });

      // Assert
      expect(reviewsServiceMock.remove).toHaveBeenCalledWith(7, 'abc-uuid', RecipeSource.LOCAL);
    });

    it.each([
      ['upsert', new ForbiddenException('Không thể đánh giá công thức của chính mình'), () =>
        controller.upsert(user, 'abc-uuid', { source: RecipeSource.LOCAL }, { rating: 4 })],
      ['remove', new NotFoundException('Chưa có đánh giá'), () =>
        controller.remove(user, 'abc-uuid', { source: RecipeSource.LOCAL })],
    ] as const)('%s: lỗi từ service được ném ra nguyên vẹn', async (method, error, call) => {
      // Arrange
      reviewsServiceMock[method].mockRejectedValue(error);

      // Act + Assert
      await expect(call()).rejects.toBe(error);
    });
  });

  describe('metadata route', () => {
    it('controller không đặt prefix (phục vụ cả /reviews/mine và /recipes/:id/reviews)', () => {
      expect(Reflect.getMetadata(PATH_METADATA, ReviewsController)).toBe('/');
    });

    it.each([
      ['listMine', RequestMethod.GET, 'reviews/mine'],
      ['upsert', RequestMethod.POST, 'recipes/:id/reviews'],
      ['listByRecipe', RequestMethod.GET, 'recipes/:id/reviews'],
      ['remove', RequestMethod.DELETE, 'recipes/:id/reviews'],
    ] as const)('%s → method %s, path "%s"', (method, httpMethod, path) => {
      expect(Reflect.getMetadata(METHOD_METADATA, proto[method])).toBe(httpMethod);
      expect(Reflect.getMetadata(PATH_METADATA, proto[method])).toBe(path);
    });

    it('POST trả 200 (vì vừa tạo vừa sửa), DELETE trả 204', () => {
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.upsert)).toBe(HttpStatus.OK);
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.remove)).toBe(HttpStatus.NO_CONTENT);
    });

    it('không route nào công khai (đều bắt buộc JWT)', () => {
      expect(Reflect.getMetadata(IS_PUBLIC_KEY, ReviewsController)).toBeUndefined();
      for (const method of ['listMine', 'upsert', 'listByRecipe', 'remove'] as const) {
        expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto[method])).toBeUndefined();
      }
    });
  });
});

describe.each([
  ['ReviewSourceQueryDto', ReviewSourceQueryDto],
  ['ListReviewsQueryDto', ListReviewsQueryDto],
] as Array<[string, new () => object]>)('%s.source', (_name, cls) => {
  it.each([RecipeSource.LOCAL, RecipeSource.SPOONACULAR])('"%s" hợp lệ', async (source) => {
    // Act
    const { invalid } = await check(cls, { source });

    // Assert
    expect(invalid).toEqual([]);
  });

  it.each([
    ['thiếu (bắt buộc vì recipe_id có thể trùng giữa 2 nguồn)', undefined],
    ['chữ thường', 'local'],
    ['không có trong enum', 'OTHER'],
  ])('source %s thì lỗi với thông báo tiếng Việt', async (_label, source) => {
    // Act
    const { errors } = await check(cls, { source });

    // Assert
    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('source');
    expect(errors[0].constraints).toEqual({
      isEnum: 'Nguồn công thức phải là LOCAL hoặc SPOONACULAR',
    });
  });
});

describe('ListReviewsQueryDto: phân trang kế thừa', () => {
  it('không gửi limit thì mặc định 20; cursor/limit chuỗi đổi sang số', async () => {
    // Act
    const defaults = await check(ListReviewsQueryDto, { source: 'LOCAL' });
    const parsed = await check(ListReviewsQueryDto, { source: 'LOCAL', cursor: '8', limit: '50' });

    // Assert
    expect(defaults.dto.limit).toBe(20);
    expect(parsed.invalid).toEqual([]);
    expect(parsed.dto.cursor).toBe(8);
    expect(parsed.dto.limit).toBe(50);
  });

  it('limit 51 thì lỗi (tối đa 50)', async () => {
    // Act
    const { invalid } = await check(ListReviewsQueryDto, { source: 'LOCAL', limit: '51' });

    // Assert
    expect(invalid).toEqual(['limit']);
  });
});
