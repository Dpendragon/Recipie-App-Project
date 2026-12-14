import { HttpStatus, NotFoundException } from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { RecipeSource } from '../generated/prisma/enums';
import { CreateMealPlanDto } from './dto/create-meal-plan.dto';
import { UpdateMealPlanDto } from './dto/update-meal-plan.dto';
import { MealPlanController } from './meal-plan.controller';
import { MealPlanService } from './meal-plan.service';

// Controller chỉ chuyển tiếp sang service, nên mock toàn bộ MealPlanService.
// (Guard JWT là guard toàn cục, khai báo ở AuthModule, nên không chạy trong unit test này.)
const mealPlanServiceMock = {
  findRange: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  remove: jest.fn(),
};

const user = { id: 9 };

describe('MealPlanController', () => {
  let controller: MealPlanController;

  beforeEach(async () => {
    jest.resetAllMocks();
    const moduleRef = await Test.createTestingModule({
      controllers: [MealPlanController],
      providers: [{ provide: MealPlanService, useValue: mealPlanServiceMock }],
    }).compile();
    controller = moduleRef.get(MealPlanController);
  });

  it('GET /meal-plan: truyền user.id, from, to sang service và trả nguyên kết quả', async () => {
    // Arrange
    const entries = [{ id: 1, date: '2026-12-14', mealSlot: 'lunch' }];
    mealPlanServiceMock.findRange.mockResolvedValue(entries);

    // Act
    const result = await controller.findRange(user, {
      from: '2026-12-14',
      to: '2026-12-20',
    });

    // Assert
    expect(mealPlanServiceMock.findRange).toHaveBeenCalledWith(9, '2026-12-14', '2026-12-20');
    expect(result).toBe(entries);
  });

  it('POST /meal-plan: truyền user.id và dto sang service', async () => {
    // Arrange
    const dto = {
      date: '2026-12-14',
      mealSlot: 'lunch',
      recipeId: '7',
      source: RecipeSource.LOCAL,
    } as CreateMealPlanDto;
    const created = { id: 1 };
    mealPlanServiceMock.create.mockResolvedValue(created);

    // Act
    const result = await controller.create(user, dto);

    // Assert
    expect(mealPlanServiceMock.create).toHaveBeenCalledWith(9, dto);
    expect(result).toBe(created);
  });

  it('PATCH /meal-plan/:id: truyền user.id, id và dto sang service', async () => {
    // Arrange
    const dto = { recipeId: '8', source: RecipeSource.LOCAL } as UpdateMealPlanDto;
    const updated = { id: 5 };
    mealPlanServiceMock.update.mockResolvedValue(updated);

    // Act
    const result = await controller.update(user, 5, dto);

    // Assert
    expect(mealPlanServiceMock.update).toHaveBeenCalledWith(9, 5, dto);
    expect(result).toBe(updated);
  });

  it('DELETE /meal-plan/:id: truyền user.id và id sang service', async () => {
    // Arrange
    mealPlanServiceMock.remove.mockResolvedValue(undefined);

    // Act
    const result = await controller.remove(user, 5);

    // Assert
    expect(mealPlanServiceMock.remove).toHaveBeenCalledWith(9, 5);
    expect(result).toBeUndefined();
  });

  it('DELETE /meal-plan/:id được khai báo trả 204 No Content', () => {
    // Act: đọc metadata do @HttpCode() gắn lên hàm remove
    const status = Reflect.getMetadata(HTTP_CODE_METADATA, MealPlanController.prototype.remove);

    // Assert
    expect(status).toBe(HttpStatus.NO_CONTENT);
  });

  it('lỗi từ service (vd 404) được ném nguyên vẹn ra ngoài', async () => {
    // Arrange
    mealPlanServiceMock.update.mockRejectedValue(
      new NotFoundException('Không tìm thấy món trong kế hoạch'),
    );

    // Act + Assert
    await expect(
      controller.update(user, 5, { recipeId: '8', source: RecipeSource.LOCAL } as UpdateMealPlanDto),
    ).rejects.toThrow(NotFoundException);
  });
});
