import { BadRequestException, HttpStatus } from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { RecipeSource } from '../generated/prisma/enums';
import { ShoppingItemsController } from './shopping-items.controller';
import { ShoppingItemsService } from './shopping-items.service';

// Controller chỉ chuyển tiếp sang service, nên mock toàn bộ ShoppingItemsService.
// (Guard JWT là guard toàn cục, khai báo ở AuthModule, nên không chạy trong unit test này.)
const shoppingItemsServiceMock = {
  findAll: jest.fn(),
  create: jest.fn(),
  addFromRecipe: jest.fn(),
  update: jest.fn(),
  remove: jest.fn(),
};

const user = { id: 9 };

describe('ShoppingItemsController', () => {
  let controller: ShoppingItemsController;

  beforeEach(async () => {
    jest.resetAllMocks();
    const moduleRef = await Test.createTestingModule({
      controllers: [ShoppingItemsController],
      providers: [{ provide: ShoppingItemsService, useValue: shoppingItemsServiceMock }],
    }).compile();
    controller = moduleRef.get(ShoppingItemsController);
  });

  it('GET /shopping-items: truyền user.id sang service và trả nguyên kết quả', async () => {
    // Arrange
    const items = [{ id: 1, name: 'Gạo' }];
    shoppingItemsServiceMock.findAll.mockResolvedValue(items);

    // Act
    const result = await controller.findAll(user);

    // Assert
    expect(shoppingItemsServiceMock.findAll).toHaveBeenCalledWith(9);
    expect(result).toBe(items);
  });

  it('POST /shopping-items: truyền user.id và dto sang service', async () => {
    // Arrange
    const dto = { name: 'Gạo', quantity: '2 kg' };
    const created = { id: 1, name: 'Gạo' };
    shoppingItemsServiceMock.create.mockResolvedValue(created);

    // Act
    const result = await controller.create(user, dto);

    // Assert
    expect(shoppingItemsServiceMock.create).toHaveBeenCalledWith(9, dto);
    expect(result).toBe(created);
  });

  it('POST /shopping-items/from-recipe/:id: truyền user.id, recipeId (chuỗi) và query.source', async () => {
    // Arrange
    const rows = [{ id: 1 }, { id: 2 }];
    shoppingItemsServiceMock.addFromRecipe.mockResolvedValue(rows);

    // Act
    const result = await controller.addFromRecipe(user, '654321', {
      source: RecipeSource.SPOONACULAR,
    });

    // Assert
    expect(shoppingItemsServiceMock.addFromRecipe).toHaveBeenCalledWith(
      9,
      '654321',
      RecipeSource.SPOONACULAR,
    );
    expect(result).toBe(rows);
  });

  it('PATCH /shopping-items/:id: truyền user.id, id và dto sang service', async () => {
    // Arrange
    const dto = { checked: true };
    const updated = { id: 3, checked: true };
    shoppingItemsServiceMock.update.mockResolvedValue(updated);

    // Act
    const result = await controller.update(user, 3, dto);

    // Assert
    expect(shoppingItemsServiceMock.update).toHaveBeenCalledWith(9, 3, dto);
    expect(result).toBe(updated);
  });

  it('DELETE /shopping-items/:id: truyền user.id và id sang service', async () => {
    // Arrange
    shoppingItemsServiceMock.remove.mockResolvedValue(undefined);

    // Act
    const result = await controller.remove(user, 3);

    // Assert
    expect(shoppingItemsServiceMock.remove).toHaveBeenCalledWith(9, 3);
    expect(result).toBeUndefined();
  });

  it('DELETE /shopping-items/:id được khai báo trả 204 No Content', () => {
    // Act: đọc metadata do @HttpCode() gắn lên hàm remove
    const status = Reflect.getMetadata(
      HTTP_CODE_METADATA,
      ShoppingItemsController.prototype.remove,
    );

    // Assert
    expect(status).toBe(HttpStatus.NO_CONTENT);
  });

  it('lỗi từ service (vd 400 body rỗng) được ném nguyên vẹn ra ngoài', async () => {
    // Arrange
    const error = new BadRequestException('Không có thông tin để cập nhật');
    shoppingItemsServiceMock.update.mockRejectedValue(error);

    // Act + Assert
    await expect(controller.update(user, 3, {})).rejects.toBe(error);
  });
});
