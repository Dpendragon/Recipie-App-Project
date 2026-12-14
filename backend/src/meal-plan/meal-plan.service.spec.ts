import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { MealSlot, RecipeSource } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { CreateMealPlanDto } from './dto/create-meal-plan.dto';
import { MealPlanQueryDto } from './dto/meal-plan-query.dto';
import { UpdateMealPlanDto } from './dto/update-meal-plan.dto';
import { MealPlanService } from './meal-plan.service';

// Mock PrismaService: chỉ khai báo đúng các hàm service dùng tới.
const prismaMock = {
  mealPlanEntry: {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  },
  recipe: {
    findUnique: jest.fn(),
    findMany: jest.fn(),
  },
};

const NOW = new Date('2026-01-02T03:04:05.000Z');
const USER_ID = 9;
const OTHER_USER_ID = 10;

// Một dòng meal_plan_entries như Prisma trả về (đã select).
function entryRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    date: new Date('2026-12-14T00:00:00.000Z'),
    mealSlot: MealSlot.LUNCH,
    recipeId: '7',
    source: RecipeSource.LOCAL,
    titleSnapshot: 'Phở bò (snapshot)',
    imageSnapshot: 'old.jpg',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function createDto(overrides: Record<string, unknown> = {}): CreateMealPlanDto {
  return {
    date: '2026-12-14',
    mealSlot: 'lunch',
    recipeId: '7',
    source: RecipeSource.LOCAL,
    ...overrides,
  } as CreateMealPlanDto;
}

function updateDto(overrides: Record<string, unknown> = {}): UpdateMealPlanDto {
  return {
    recipeId: '8',
    source: RecipeSource.LOCAL,
    ...overrides,
  } as UpdateMealPlanDto;
}

// ---------------------------------------------------------------- DTO

describe('Meal plan DTO', () => {
  function errorsFor<T extends object>(
    cls: new () => T,
    payload: Record<string, unknown>,
  ) {
    return validateSync(plainToInstance(cls, payload));
  }

  describe('CreateMealPlanDto', () => {
    it('chấp nhận payload LOCAL tối thiểu', () => {
      expect(
        errorsFor(CreateMealPlanDto, {
          date: '2026-12-14',
          mealSlot: 'dinner',
          recipeId: '7',
          source: 'LOCAL',
        }),
      ).toHaveLength(0);
    });

    it.each(['2026-1-5', '14/12/2026', ''])(
      'từ chối date sai định dạng: "%s"',
      (date) => {
        const errors = errorsFor(CreateMealPlanDto, {
          date,
          mealSlot: 'lunch',
          recipeId: '7',
          source: 'LOCAL',
        });

        expect(errors.map((e) => e.property)).toEqual(['date']);
      },
    );

    it.each(['LUNCH', 'snack', ''])('từ chối mealSlot lạ: "%s"', (mealSlot) => {
      const errors = errorsFor(CreateMealPlanDto, {
        date: '2026-12-14',
        mealSlot,
        recipeId: '7',
        source: 'LOCAL',
      });

      expect(errors.map((e) => e.property)).toEqual(['mealSlot']);
    });

    it('kế thừa luật của UpdateMealPlanDto: source lạ bị từ chối', () => {
      const errors = errorsFor(CreateMealPlanDto, {
        date: '2026-12-14',
        mealSlot: 'lunch',
        recipeId: '7',
        source: 'MYSQL',
      });

      expect(errors.map((e) => e.property)).toEqual(['source']);
    });
  });

  describe('UpdateMealPlanDto', () => {
    it('recipeId chỉ có khoảng trắng thì bị từ chối (trim rồi thành rỗng)', () => {
      const errors = errorsFor(UpdateMealPlanDto, {
        recipeId: '   ',
        source: 'LOCAL',
      });

      expect(errors.map((e) => e.property)).toEqual(['recipeId']);
    });

    it('recipeId 50 ký tự hợp lệ, 51 ký tự bị từ chối (biên MaxLength)', () => {
      expect(
        errorsFor(UpdateMealPlanDto, { recipeId: '1'.repeat(50), source: 'LOCAL' }),
      ).toHaveLength(0);

      const errors = errorsFor(UpdateMealPlanDto, {
        recipeId: '1'.repeat(51),
        source: 'LOCAL',
      });
      expect(errors.map((e) => e.property)).toEqual(['recipeId']);
    });

    it('snapshot chỉ có khoảng trắng được coi như không gửi', () => {
      const dto = plainToInstance(UpdateMealPlanDto, {
        recipeId: ' 123 ',
        source: 'SPOONACULAR',
        titleSnapshot: '   ',
        imageSnapshot: '',
      });

      expect(validateSync(dto)).toHaveLength(0);
      expect(dto.recipeId).toBe('123');
      expect(dto.titleSnapshot).toBeUndefined();
      expect(dto.imageSnapshot).toBeUndefined();
    });

    it('titleSnapshot dài quá 255 ký tự bị từ chối', () => {
      const errors = errorsFor(UpdateMealPlanDto, {
        recipeId: '123',
        source: 'SPOONACULAR',
        titleSnapshot: 'a'.repeat(256),
      });

      expect(errors.map((e) => e.property)).toEqual(['titleSnapshot']);
    });
  });

  describe('MealPlanQueryDto', () => {
    it('chấp nhận from/to đúng dạng', () => {
      expect(
        errorsFor(MealPlanQueryDto, { from: '2026-12-14', to: '2026-12-20' }),
      ).toHaveLength(0);
    });

    it('thiếu cả from và to thì báo lỗi cả hai', () => {
      const errors = errorsFor(MealPlanQueryDto, {});

      expect(errors.map((e) => e.property).sort()).toEqual(['from', 'to']);
    });
  });
});

// ---------------------------------------------------------------- Service

describe('MealPlanService', () => {
  let service: MealPlanService;

  beforeEach(async () => {
    // Xoá lịch sử gọi + giá trị trả về của mock từ test trước (Independent).
    jest.resetAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        MealPlanService,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();
    service = moduleRef.get(MealPlanService);
  });

  describe('findRange (UC-22)', () => {
    it('trả món theo định dạng API; LOCAL dùng dữ liệu sống, SPOONACULAR dùng snapshot', async () => {
      // Arrange
      prismaMock.mealPlanEntry.findMany.mockResolvedValue([
        entryRow({ id: 1, recipeId: '7', source: RecipeSource.LOCAL }),
        entryRow({
          id: 2,
          mealSlot: MealSlot.DINNER,
          recipeId: '654321',
          source: RecipeSource.SPOONACULAR,
          titleSnapshot: 'Pasta',
          imageSnapshot: 'pasta.jpg',
        }),
      ]);
      prismaMock.recipe.findMany.mockResolvedValue([
        { id: 7, title: 'Phở bò (mới)', imageUrl: 'new.jpg' },
      ]);

      // Act
      const result = await service.findRange(USER_ID, '2026-12-14', '2026-12-20');

      // Assert
      expect(result).toEqual([
        {
          id: 1,
          date: '2026-12-14',
          mealSlot: 'lunch',
          recipeId: '7',
          source: RecipeSource.LOCAL,
          title: 'Phở bò (mới)',
          imageUrl: 'new.jpg',
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          id: 2,
          date: '2026-12-14',
          mealSlot: 'dinner',
          recipeId: '654321',
          source: RecipeSource.SPOONACULAR,
          title: 'Pasta',
          imageUrl: 'pasta.jpg',
          createdAt: NOW,
          updatedAt: NOW,
        },
      ]);
    });

    it('lọc theo userId và khoảng ngày (00:00 UTC), sắp xếp ngày -> buổi -> createdAt -> id', async () => {
      // Arrange
      prismaMock.mealPlanEntry.findMany.mockResolvedValue([]);

      // Act
      await service.findRange(USER_ID, '2026-12-14', '2026-12-20');

      // Assert
      expect(prismaMock.mealPlanEntry.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: USER_ID,
            date: {
              gte: new Date('2026-12-14T00:00:00.000Z'),
              lte: new Date('2026-12-20T00:00:00.000Z'),
            },
          },
          orderBy: [
            { date: 'asc' },
            { mealSlot: 'asc' },
            { createdAt: 'asc' },
            { id: 'asc' },
          ],
        }),
      );
    });

    it('công thức LOCAL đã bị xoá thì rơi về snapshot', async () => {
      // Arrange
      prismaMock.mealPlanEntry.findMany.mockResolvedValue([entryRow()]);
      prismaMock.recipe.findMany.mockResolvedValue([]); // không còn trong bảng recipes

      // Act
      const [item] = await service.findRange(USER_ID, '2026-12-14', '2026-12-14');

      // Assert
      expect(item.title).toBe('Phở bò (snapshot)');
      expect(item.imageUrl).toBe('old.jpg');
    });

    it('không có món nào thì trả [] và không truy vấn bảng recipes', async () => {
      // Arrange
      prismaMock.mealPlanEntry.findMany.mockResolvedValue([]);

      // Act
      const result = await service.findRange(USER_ID, '2026-12-14', '2026-12-20');

      // Assert
      expect(result).toEqual([]);
      expect(prismaMock.recipe.findMany).not.toHaveBeenCalled();
    });

    it('chỉ có món SPOONACULAR thì không truy vấn bảng recipes', async () => {
      // Arrange
      prismaMock.mealPlanEntry.findMany.mockResolvedValue([
        entryRow({ recipeId: '654321', source: RecipeSource.SPOONACULAR }),
      ]);

      // Act
      await service.findRange(USER_ID, '2026-12-14', '2026-12-20');

      // Assert
      expect(prismaMock.recipe.findMany).not.toHaveBeenCalled();
    });

    it('nhiều món cùng recipeId thì chỉ tra recipes 1 lần với danh sách id không trùng', async () => {
      // Arrange
      prismaMock.mealPlanEntry.findMany.mockResolvedValue([
        entryRow({ id: 1, recipeId: '7' }),
        entryRow({ id: 2, recipeId: '7' }),
        entryRow({ id: 3, recipeId: '8' }),
      ]);
      prismaMock.recipe.findMany.mockResolvedValue([]);

      // Act
      await service.findRange(USER_ID, '2026-12-14', '2026-12-20');

      // Assert
      expect(prismaMock.recipe.findMany).toHaveBeenCalledTimes(1);
      expect(prismaMock.recipe.findMany).toHaveBeenCalledWith({
        where: { id: { in: [7, 8] } },
        select: { id: true, title: true, imageUrl: true },
      });
    });

    it('from = to (1 ngày) là hợp lệ', async () => {
      // Arrange
      prismaMock.mealPlanEntry.findMany.mockResolvedValue([]);

      // Act + Assert
      await expect(
        service.findRange(USER_ID, '2026-12-14', '2026-12-14'),
      ).resolves.toEqual([]);
    });

    it('đúng 31 ngày (tính cả 2 đầu) là hợp lệ', async () => {
      // Arrange
      prismaMock.mealPlanEntry.findMany.mockResolvedValue([]);

      // Act + Assert
      await expect(
        service.findRange(USER_ID, '2026-01-01', '2026-01-31'),
      ).resolves.toEqual([]);
    });

    it('32 ngày thì 400 và không truy vấn DB', async () => {
      // Act + Assert
      await expect(
        service.findRange(USER_ID, '2026-01-01', '2026-02-01'),
      ).rejects.toThrow('Chỉ xem được tối đa 31 ngày mỗi lần');
      expect(prismaMock.mealPlanEntry.findMany).not.toHaveBeenCalled();
    });

    it('from sau to thì 400 và không truy vấn DB', async () => {
      // Act + Assert
      await expect(
        service.findRange(USER_ID, '2026-12-20', '2026-12-14'),
      ).rejects.toThrow(new BadRequestException('from phải trước hoặc bằng to'));
      expect(prismaMock.mealPlanEntry.findMany).not.toHaveBeenCalled();
    });

    it('from là ngày không có thật thì 400', async () => {
      // Act + Assert
      await expect(
        service.findRange(USER_ID, '2026-02-30', '2026-03-05'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('create (UC-21)', () => {
    it('LOCAL: lấy snapshot từ bảng recipes, bỏ qua snapshot client gửi', async () => {
      // Arrange
      prismaMock.recipe.findUnique.mockResolvedValue({
        title: 'Phở bò',
        imageUrl: 'pho.jpg',
      });
      prismaMock.mealPlanEntry.create.mockResolvedValue(
        entryRow({ titleSnapshot: 'Phở bò', imageSnapshot: 'pho.jpg' }),
      );

      // Act
      const result = await service.create(
        USER_ID,
        createDto({ titleSnapshot: 'Tên giả', imageSnapshot: 'gia.jpg' }),
      );

      // Assert
      expect(prismaMock.recipe.findUnique).toHaveBeenCalledWith({
        where: { id: 7 },
        select: { title: true, imageUrl: true },
      });
      expect(prismaMock.mealPlanEntry.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            userId: USER_ID,
            date: new Date('2026-12-14T00:00:00.000Z'),
            mealSlot: MealSlot.LUNCH,
            recipeId: '7',
            source: RecipeSource.LOCAL,
            titleSnapshot: 'Phở bò',
            imageSnapshot: 'pho.jpg',
          },
        }),
      );
      expect(result).toMatchObject({
        date: '2026-12-14',
        mealSlot: 'lunch',
        title: 'Phở bò',
        imageUrl: 'pho.jpg',
      });
    });

    it('SPOONACULAR: dùng snapshot client gửi, không tra bảng recipes', async () => {
      // Arrange
      prismaMock.mealPlanEntry.create.mockResolvedValue(
        entryRow({ source: RecipeSource.SPOONACULAR, recipeId: '654321' }),
      );

      // Act
      await service.create(
        USER_ID,
        createDto({
          recipeId: '654321',
          source: RecipeSource.SPOONACULAR,
          titleSnapshot: 'Pasta',
          imageSnapshot: 'pasta.jpg',
        }),
      );

      // Assert
      expect(prismaMock.recipe.findUnique).not.toHaveBeenCalled();
      expect(prismaMock.mealPlanEntry.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            titleSnapshot: 'Pasta',
            imageSnapshot: 'pasta.jpg',
          }),
        }),
      );
    });

    it('SPOONACULAR không gửi ảnh thì imageSnapshot lưu null', async () => {
      // Arrange
      prismaMock.mealPlanEntry.create.mockResolvedValue(entryRow());

      // Act
      await service.create(
        USER_ID,
        createDto({
          recipeId: '654321',
          source: RecipeSource.SPOONACULAR,
          titleSnapshot: 'Pasta',
        }),
      );

      // Assert
      expect(prismaMock.mealPlanEntry.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ imageSnapshot: null }),
        }),
      );
    });

    it('SPOONACULAR thiếu titleSnapshot thì 400 và không tạo dòng', async () => {
      // Act + Assert
      await expect(
        service.create(
          USER_ID,
          createDto({ recipeId: '654321', source: RecipeSource.SPOONACULAR }),
        ),
      ).rejects.toThrow(
        new BadRequestException('Vui lòng gửi titleSnapshot cho công thức Spoonacular'),
      );
      expect(prismaMock.mealPlanEntry.create).not.toHaveBeenCalled();
    });

    it('LOCAL không tồn tại thì 404 và không tạo dòng', async () => {
      // Arrange
      prismaMock.recipe.findUnique.mockResolvedValue(null);

      // Act + Assert
      await expect(service.create(USER_ID, createDto())).rejects.toThrow(
        new NotFoundException('Không tìm thấy công thức'),
      );
      expect(prismaMock.mealPlanEntry.create).not.toHaveBeenCalled();
    });

    it.each(['abc', '0', '-1', '1.5', '99999999999999999999'])(
      'LOCAL với recipeId không hợp lệ "%s" thì 404 mà không tra DB',
      async (recipeId) => {
        // Act + Assert
        await expect(
          service.create(USER_ID, createDto({ recipeId })),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(prismaMock.recipe.findUnique).not.toHaveBeenCalled();
        expect(prismaMock.mealPlanEntry.create).not.toHaveBeenCalled();
      },
    );

    it('ngày không có thật thì 400 và không tạo dòng', async () => {
      // Act + Assert
      await expect(
        service.create(USER_ID, createDto({ date: '2026-02-30' })),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prismaMock.mealPlanEntry.create).not.toHaveBeenCalled();
    });
  });

  describe('update (UC-23)', () => {
    it('chủ sở hữu đổi món: chỉ cập nhật đúng dòng id với snapshot mới', async () => {
      // Arrange
      prismaMock.mealPlanEntry.findUnique.mockResolvedValue({ userId: USER_ID });
      prismaMock.recipe.findUnique.mockResolvedValue({
        title: 'Bún chả',
        imageUrl: 'bun.jpg',
      });
      prismaMock.mealPlanEntry.update.mockResolvedValue(
        entryRow({ id: 5, recipeId: '8', titleSnapshot: 'Bún chả', imageSnapshot: 'bun.jpg' }),
      );

      // Act
      const result = await service.update(USER_ID, 5, updateDto());

      // Assert
      expect(prismaMock.mealPlanEntry.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 5 },
          data: {
            recipeId: '8',
            source: RecipeSource.LOCAL,
            titleSnapshot: 'Bún chả',
            imageSnapshot: 'bun.jpg',
          },
        }),
      );
      expect(result).toMatchObject({ id: 5, recipeId: '8', title: 'Bún chả' });
    });

    it('món không tồn tại thì 404 và không cập nhật', async () => {
      // Arrange
      prismaMock.mealPlanEntry.findUnique.mockResolvedValue(null);

      // Act + Assert
      await expect(service.update(USER_ID, 5, updateDto())).rejects.toThrow(
        new NotFoundException('Không tìm thấy món trong kế hoạch'),
      );
      expect(prismaMock.mealPlanEntry.update).not.toHaveBeenCalled();
    });

    it('món của người khác thì 403 và không cập nhật', async () => {
      // Arrange
      prismaMock.mealPlanEntry.findUnique.mockResolvedValue({ userId: OTHER_USER_ID });

      // Act + Assert
      await expect(service.update(USER_ID, 5, updateDto())).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(prismaMock.recipe.findUnique).not.toHaveBeenCalled();
      expect(prismaMock.mealPlanEntry.update).not.toHaveBeenCalled();
    });

    it('chủ sở hữu nhưng công thức mới không tồn tại thì 404', async () => {
      // Arrange
      prismaMock.mealPlanEntry.findUnique.mockResolvedValue({ userId: USER_ID });
      prismaMock.recipe.findUnique.mockResolvedValue(null);

      // Act + Assert
      await expect(service.update(USER_ID, 5, updateDto())).rejects.toThrow(
        new NotFoundException('Không tìm thấy công thức'),
      );
      expect(prismaMock.mealPlanEntry.update).not.toHaveBeenCalled();
    });
  });

  describe('remove (UC-24)', () => {
    it('chủ sở hữu xoá: gọi delete đúng id', async () => {
      // Arrange
      prismaMock.mealPlanEntry.findUnique.mockResolvedValue({ userId: USER_ID });
      prismaMock.mealPlanEntry.delete.mockResolvedValue(entryRow({ id: 5 }));

      // Act
      const result = await service.remove(USER_ID, 5);

      // Assert
      expect(result).toBeUndefined();
      expect(prismaMock.mealPlanEntry.delete).toHaveBeenCalledTimes(1);
      expect(prismaMock.mealPlanEntry.delete).toHaveBeenCalledWith({ where: { id: 5 } });
    });

    it('món không tồn tại thì 404 và không xoá', async () => {
      // Arrange
      prismaMock.mealPlanEntry.findUnique.mockResolvedValue(null);

      // Act + Assert
      await expect(service.remove(USER_ID, 5)).rejects.toBeInstanceOf(NotFoundException);
      expect(prismaMock.mealPlanEntry.delete).not.toHaveBeenCalled();
    });

    it('món của người khác thì 403 và không xoá', async () => {
      // Arrange
      prismaMock.mealPlanEntry.findUnique.mockResolvedValue({ userId: OTHER_USER_ID });

      // Act + Assert
      await expect(service.remove(USER_ID, 5)).rejects.toThrow(
        new ForbiddenException('Bạn không có quyền thay đổi kế hoạch của người khác'),
      );
      expect(prismaMock.mealPlanEntry.delete).not.toHaveBeenCalled();
    });
  });
});
