import { BadRequestException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { RecipeSource } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { SpoonacularProvider } from '../recipes/providers/spoonacular.provider';
import { CreateShoppingItemDto } from './dto/create-shopping-item.dto';
import { FromRecipeQueryDto } from './dto/from-recipe-query.dto';
import { UpdateShoppingItemDto } from './dto/update-shopping-item.dto';
import { ShoppingItemsService } from './shopping-items.service';

const prismaMock = {
  shoppingItem: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    deleteMany: jest.fn(),
  },
  recipe: {
    findUnique: jest.fn(),
  },
  $transaction: jest.fn(),
};

// Mock Spoonacular: không bao giờ gọi API thật.
const spoonacularMock = {
  getById: jest.fn(),
};

const USER_ID = 9;

// Các cột service yêu cầu Prisma trả về (không có userId).
const EXPECTED_SELECT = {
  id: true,
  name: true,
  quantity: true,
  note: true,
  checked: true,
  sourceRecipeId: true,
  source: true,
  recipeTitleSnapshot: true,
  createdAt: true,
  updatedAt: true,
};

// ---------------------------------------------------------------- DTO

describe('Shopping items DTO', () => {
  describe('CreateShoppingItemDto', () => {
    function errorsFor(payload: Record<string, unknown>) {
      return validateSync(plainToInstance(CreateShoppingItemDto, payload));
    }

    it('chấp nhận chỉ có name', () => {
      expect(errorsFor({ name: 'Hành lá' })).toHaveLength(0);
    });

    it('trim name; quantity/note chỉ có khoảng trắng thì coi như không gửi', () => {
      // Arrange + Act
      const dto = plainToInstance(CreateShoppingItemDto, {
        name: '  Hành lá  ',
        quantity: '   ',
        note: '',
      });

      // Assert
      expect(validateSync(dto)).toHaveLength(0);
      expect(dto.name).toBe('Hành lá');
      expect(dto.quantity).toBeUndefined();
      expect(dto.note).toBeUndefined();
    });

    it.each([
      ['thiếu name', {}],
      ['name chỉ có khoảng trắng', { name: '   ' }],
      ['name không phải chuỗi', { name: 123 }],
    ])('từ chối khi %s', (_label, payload) => {
      expect(errorsFor(payload).map((e) => e.property)).toEqual(['name']);
    });

    it('name 255 ký tự hợp lệ, 256 ký tự bị từ chối', () => {
      expect(errorsFor({ name: 'a'.repeat(255) })).toHaveLength(0);
      expect(errorsFor({ name: 'a'.repeat(256) }).map((e) => e.property)).toEqual(['name']);
    });

    it('quantity quá 100 ký tự và note quá 500 ký tự bị từ chối', () => {
      const errors = errorsFor({
        name: 'Gạo',
        quantity: '1'.repeat(101),
        note: 'a'.repeat(501),
      });

      expect(errors.map((e) => e.property).sort()).toEqual(['note', 'quantity']);
    });
  });

  describe('UpdateShoppingItemDto', () => {
    function errorsFor(payload: Record<string, unknown>) {
      return validateSync(plainToInstance(UpdateShoppingItemDto, payload));
    }

    it('chấp nhận checked là boolean', () => {
      expect(errorsFor({ checked: true })).toHaveLength(0);
    });

    it('từ chối checked không phải boolean (vd chuỗi "true")', () => {
      expect(errorsFor({ checked: 'true' }).map((e) => e.property)).toEqual(['checked']);
    });

    it.each(['', '   '])('note = "%s" được đổi thành null (xoá ghi chú)', (note) => {
      // Arrange + Act
      const dto = plainToInstance(UpdateShoppingItemDto, { note });

      // Assert
      expect(validateSync(dto)).toHaveLength(0);
      expect(dto.note).toBeNull();
    });

    it('note = null hợp lệ (bỏ qua kiểm tra chuỗi)', () => {
      expect(errorsFor({ note: null })).toHaveLength(0);
    });

    it('note quá 500 ký tự bị từ chối', () => {
      expect(errorsFor({ note: 'a'.repeat(501) }).map((e) => e.property)).toEqual(['note']);
    });
  });

  describe('FromRecipeQueryDto', () => {
    it.each(['LOCAL', 'SPOONACULAR'])('chấp nhận source %s', (source) => {
      expect(validateSync(plainToInstance(FromRecipeQueryDto, { source }))).toHaveLength(0);
    });

    it.each(['local', 'MYSQL', undefined])('từ chối source "%s"', (source) => {
      const errors = validateSync(plainToInstance(FromRecipeQueryDto, { source }));

      expect(errors.map((e) => e.property)).toEqual(['source']);
    });
  });
});

// ---------------------------------------------------------------- Service

describe('ShoppingItemsService', () => {
  let service: ShoppingItemsService;

  beforeEach(async () => {
    jest.resetAllMocks();
    // create() trả về "lệnh" có đánh dấu data để kiểm tra; $transaction trả lại
    // đúng mảng lệnh nhận được (giống Prisma chạy xong và trả mảng kết quả).
    prismaMock.shoppingItem.create.mockImplementation((args: { data: unknown }) => ({
      created: args.data,
    }));
    prismaMock.$transaction.mockImplementation((ops: unknown[]) => Promise.resolve(ops));

    const moduleRef = await Test.createTestingModule({
      providers: [
        ShoppingItemsService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: SpoonacularProvider, useValue: spoonacularMock },
      ],
    }).compile();
    service = moduleRef.get(ShoppingItemsService);
  });

  describe('findAll', () => {
    it('chỉ lấy của user hiện tại, chưa mua lên trước rồi mới thêm lên trước', async () => {
      // Arrange
      const rows = [{ id: 2, name: 'Hành' }];
      prismaMock.shoppingItem.findMany.mockResolvedValue(rows);

      // Act
      const result = await service.findAll(USER_ID);

      // Assert
      expect(result).toBe(rows);
      expect(prismaMock.shoppingItem.findMany).toHaveBeenCalledWith({
        where: { userId: USER_ID },
        orderBy: [{ checked: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
        select: EXPECTED_SELECT,
      });
    });

    it('danh sách rỗng thì trả []', async () => {
      // Arrange
      prismaMock.shoppingItem.findMany.mockResolvedValue([]);

      // Act + Assert
      await expect(service.findAll(USER_ID)).resolves.toEqual([]);
    });
  });

  describe('create (UC-25)', () => {
    it('lưu đủ name, quantity, note của user hiện tại', async () => {
      // Arrange
      prismaMock.shoppingItem.create.mockResolvedValue({ id: 1, name: 'Gạo' });

      // Act
      const result = await service.create(USER_ID, {
        name: 'Gạo',
        quantity: '2 kg',
        note: 'gạo tám',
      });

      // Assert
      expect(result).toEqual({ id: 1, name: 'Gạo' });
      expect(prismaMock.shoppingItem.create).toHaveBeenCalledWith({
        data: { userId: USER_ID, name: 'Gạo', quantity: '2 kg', note: 'gạo tám' },
        select: EXPECTED_SELECT,
      });
    });

    it('không gửi quantity/note thì lưu null', async () => {
      // Arrange
      prismaMock.shoppingItem.create.mockResolvedValue({ id: 1 });

      // Act
      await service.create(USER_ID, { name: 'Gạo' });

      // Assert
      expect(prismaMock.shoppingItem.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { userId: USER_ID, name: 'Gạo', quantity: null, note: null },
        }),
      );
    });
  });

  describe('update (UC-27, UC-28)', () => {
    it('đánh dấu đã mua: kiểm tra quyền theo cả id + userId rồi cập nhật', async () => {
      // Arrange
      prismaMock.shoppingItem.findFirst.mockResolvedValue({ id: 3 });
      prismaMock.shoppingItem.update.mockResolvedValue({ id: 3, checked: true });

      // Act
      const result = await service.update(USER_ID, 3, { checked: true });

      // Assert
      expect(prismaMock.shoppingItem.findFirst).toHaveBeenCalledWith({
        where: { id: 3, userId: USER_ID },
        select: { id: true },
      });
      expect(prismaMock.shoppingItem.update).toHaveBeenCalledWith({
        where: { id: 3 },
        data: { checked: true, note: undefined },
        select: EXPECTED_SELECT,
      });
      expect(result).toEqual({ id: 3, checked: true });
    });

    it('sửa ghi chú', async () => {
      // Arrange
      prismaMock.shoppingItem.findFirst.mockResolvedValue({ id: 3 });
      prismaMock.shoppingItem.update.mockResolvedValue({ id: 3 });

      // Act
      await service.update(USER_ID, 3, { note: 'mua ở chợ' });

      // Assert
      expect(prismaMock.shoppingItem.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { checked: undefined, note: 'mua ở chợ' } }),
      );
    });

    it('note = null nghĩa là xoá ghi chú (vẫn hợp lệ, không phải body rỗng)', async () => {
      // Arrange
      prismaMock.shoppingItem.findFirst.mockResolvedValue({ id: 3 });
      prismaMock.shoppingItem.update.mockResolvedValue({ id: 3, note: null });

      // Act
      await service.update(USER_ID, 3, { note: null });

      // Assert
      expect(prismaMock.shoppingItem.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { checked: undefined, note: null } }),
      );
    });

    it('body rỗng thì 400 và không truy vấn DB', async () => {
      // Act + Assert
      await expect(service.update(USER_ID, 3, {})).rejects.toThrow(
        new BadRequestException('Không có thông tin để cập nhật'),
      );
      expect(prismaMock.shoppingItem.findFirst).not.toHaveBeenCalled();
      expect(prismaMock.shoppingItem.update).not.toHaveBeenCalled();
    });

    it('không tìm thấy (không tồn tại HOẶC của người khác) thì 404, không cập nhật', async () => {
      // Arrange: findFirst lọc theo cả userId nên dòng của người khác cũng trả null
      prismaMock.shoppingItem.findFirst.mockResolvedValue(null);

      // Act + Assert
      await expect(service.update(USER_ID, 3, { checked: true })).rejects.toThrow(
        new NotFoundException('Không tìm thấy mục mua sắm'),
      );
      expect(prismaMock.shoppingItem.update).not.toHaveBeenCalled();
    });
  });

  describe('remove (UC-29)', () => {
    it('xoá theo cả id + userId bằng deleteMany', async () => {
      // Arrange
      prismaMock.shoppingItem.deleteMany.mockResolvedValue({ count: 1 });

      // Act
      const result = await service.remove(USER_ID, 3);

      // Assert
      expect(result).toBeUndefined();
      expect(prismaMock.shoppingItem.deleteMany).toHaveBeenCalledWith({
        where: { id: 3, userId: USER_ID },
      });
    });

    it('không có dòng nào bị xoá (không tồn tại / của người khác) vẫn không ném lỗi', async () => {
      // Arrange
      prismaMock.shoppingItem.deleteMany.mockResolvedValue({ count: 0 });

      // Act + Assert
      await expect(service.remove(USER_ID, 999)).resolves.toBeUndefined();
    });
  });

  describe('addFromRecipe (UC-26) — LOCAL', () => {
    function recipeWith(ingredients: Array<Record<string, unknown>>) {
      return { id: 7, title: 'Phở bò', ingredients };
    }

    it('mỗi nguyên liệu thành 1 dòng mới trong cùng 1 transaction', async () => {
      // Arrange
      prismaMock.recipe.findUnique.mockResolvedValue(
        recipeWith([
          { nameVi: 'Thịt bò', quantity: 400, unit: 'g' },
          { nameVi: 'Hành lá', quantity: 2, unit: ' cây ' },
        ]),
      );

      // Act
      const result = await service.addFromRecipe(USER_ID, '7', RecipeSource.LOCAL);

      // Assert
      expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
      expect(prismaMock.shoppingItem.create).toHaveBeenCalledTimes(2);
      expect(result).toEqual([
        {
          created: {
            userId: USER_ID,
            name: 'Thịt bò',
            quantity: '400 g',
            sourceRecipeId: '7',
            source: RecipeSource.LOCAL,
            recipeTitleSnapshot: 'Phở bò',
          },
        },
        {
          created: expect.objectContaining({ name: 'Hành lá', quantity: '2 cây' }),
        },
      ]);
    });

    it('đọc công thức với nguyên liệu sắp theo sortOrder', async () => {
      // Arrange
      prismaMock.recipe.findUnique.mockResolvedValue(
        recipeWith([{ nameVi: 'Muối', quantity: null, unit: null }]),
      );

      // Act
      await service.addFromRecipe(USER_ID, '7', RecipeSource.LOCAL);

      // Assert
      expect(prismaMock.recipe.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 7 },
          select: expect.objectContaining({
            ingredients: expect.objectContaining({ orderBy: { sortOrder: 'asc' } }),
          }),
        }),
      );
    });

    it.each([
      [{ quantity: null, unit: null }, null],
      [{ quantity: null, unit: 'ít' }, 'ít'],
      [{ quantity: 1.5, unit: null }, '1.5'],
      [{ quantity: 3, unit: '   ' }, '3'],
    ])('ghép số lượng %j thành %j', async (ingredient, expected) => {
      // Arrange
      prismaMock.recipe.findUnique.mockResolvedValue(
        recipeWith([{ nameVi: 'Muối', ...ingredient }]),
      );

      // Act
      const [row] = (await service.addFromRecipe(USER_ID, '7', RecipeSource.LOCAL)) as unknown as Array<{
        created: { quantity: string | null };
      }>;

      // Assert
      expect(row.created.quantity).toBe(expected);
    });

    it.each(['abc', '0', '-1', '1.5', '99999999999999999999'])(
      'recipeId không hợp lệ "%s" thì 404 mà không tra DB',
      async (recipeId) => {
        // Act + Assert
        await expect(
          service.addFromRecipe(USER_ID, recipeId, RecipeSource.LOCAL),
        ).rejects.toThrow(new NotFoundException('Không tìm thấy công thức'));
        expect(prismaMock.recipe.findUnique).not.toHaveBeenCalled();
      },
    );

    it('công thức không tồn tại thì 404 và không ghi gì', async () => {
      // Arrange
      prismaMock.recipe.findUnique.mockResolvedValue(null);

      // Act + Assert
      await expect(
        service.addFromRecipe(USER_ID, '7', RecipeSource.LOCAL),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('công thức chưa có nguyên liệu thì 400 và không ghi gì', async () => {
      // Arrange
      prismaMock.recipe.findUnique.mockResolvedValue(recipeWith([]));

      // Act + Assert
      await expect(
        service.addFromRecipe(USER_ID, '7', RecipeSource.LOCAL),
      ).rejects.toThrow(new BadRequestException('Công thức này chưa có nguyên liệu để thêm'));
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('nhánh LOCAL không gọi Spoonacular', async () => {
      // Arrange
      prismaMock.recipe.findUnique.mockResolvedValue(
        recipeWith([{ nameVi: 'Muối', quantity: null, unit: null }]),
      );

      // Act
      await service.addFromRecipe(USER_ID, '7', RecipeSource.LOCAL);

      // Assert
      expect(spoonacularMock.getById).not.toHaveBeenCalled();
    });
  });

  describe('addFromRecipe (UC-26) — SPOONACULAR', () => {
    function detailWith(ingredients: Array<Record<string, unknown>>, title = 'Pasta') {
      return { id: '654321', title, ingredients };
    }

    it('lấy chi tiết qua provider, dùng nameEn làm tên và không đụng bảng recipes', async () => {
      // Arrange
      spoonacularMock.getById.mockResolvedValue(
        detailWith([
          { nameVi: '200 g spaghetti', nameEn: 'spaghetti', quantity: 200, unit: 'g' },
        ]),
      );

      // Act
      const result = await service.addFromRecipe(USER_ID, '654321', RecipeSource.SPOONACULAR);

      // Assert
      expect(spoonacularMock.getById).toHaveBeenCalledWith('654321');
      expect(prismaMock.recipe.findUnique).not.toHaveBeenCalled();
      expect(result).toEqual([
        {
          created: {
            userId: USER_ID,
            name: 'spaghetti',
            quantity: '200 g',
            sourceRecipeId: '654321',
            source: RecipeSource.SPOONACULAR,
            recipeTitleSnapshot: 'Pasta',
          },
        },
      ]);
    });

    it('thiếu nameEn thì dùng nameVi; tên và tiêu đề dài quá 255 ký tự bị cắt', async () => {
      // Arrange
      spoonacularMock.getById.mockResolvedValue(
        detailWith(
          [{ nameVi: 'x'.repeat(300), nameEn: null, quantity: null, unit: null }],
          't'.repeat(300),
        ),
      );

      // Act
      const [row] = (await service.addFromRecipe(
        USER_ID,
        '654321',
        RecipeSource.SPOONACULAR,
      )) as unknown as Array<{ created: { name: string; recipeTitleSnapshot: string } }>;

      // Assert
      expect(row.created.name).toBe('x'.repeat(255));
      expect(row.created.recipeTitleSnapshot).toBe('t'.repeat(255));
    });

    it('món không có nguyên liệu thì 400 và không ghi gì', async () => {
      // Arrange
      spoonacularMock.getById.mockResolvedValue(detailWith([]));

      // Act + Assert
      await expect(
        service.addFromRecipe(USER_ID, '654321', RecipeSource.SPOONACULAR),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it.each([
      new NotFoundException('Không tìm thấy công thức'),
      new ServiceUnavailableException('Spoonacular lỗi'),
    ])('lỗi từ provider (%p) được ném nguyên vẹn', async (error) => {
      // Arrange
      spoonacularMock.getById.mockRejectedValue(error);

      // Act + Assert
      await expect(
        service.addFromRecipe(USER_ID, '654321', RecipeSource.SPOONACULAR),
      ).rejects.toBe(error);
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });
  });
});
