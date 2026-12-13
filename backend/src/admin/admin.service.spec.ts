import { Test } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RecipeSource, Role } from '../generated/prisma/enums';
import { AdminService } from './admin.service';

const NOW = new Date('2026-01-02T03:04:05.000Z');

const prismaMock = {
  user: {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    count: jest.fn(),
    update: jest.fn(),
  },
  recipeReview: {
    findMany: jest.fn(),
    deleteMany: jest.fn(),
  },
  recipe: {
    deleteMany: jest.fn(),
  },
  // Transaction chạy callback với chính mock này làm tx.
  $transaction: jest.fn(),
};
prismaMock.$transaction.mockImplementation(
  (fn: (tx: typeof prismaMock) => unknown) => fn(prismaMock),
);

describe('AdminService', () => {
  let service: AdminService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();
    service = moduleRef.get(AdminService);
  });

  describe('updateUserRole', () => {
    it('đổi vai trò thành công', async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        id: 2,
        role: Role.USER,
        deletedAt: null,
      });
      prismaMock.user.update.mockResolvedValue({ id: 2, role: Role.ADMIN });

      const result = await service.updateUserRole(1, 2, Role.ADMIN);

      expect(prismaMock.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 2 },
          data: { role: Role.ADMIN },
        }),
      );
      expect(result.role).toBe(Role.ADMIN);
    });

    it('chặn tự đổi vai trò của mình', async () => {
      await expect(service.updateUserRole(1, 1, Role.USER)).rejects.toThrow(
        BadRequestException,
      );
      expect(prismaMock.user.update).not.toHaveBeenCalled();
    });

    it('chặn hạ quyền admin cuối cùng', async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        id: 2,
        role: Role.ADMIN,
        deletedAt: null,
      });
      prismaMock.user.count.mockResolvedValue(0);

      await expect(service.updateUserRole(1, 2, Role.USER)).rejects.toThrow(
        BadRequestException,
      );
      expect(prismaMock.user.count).toHaveBeenCalledWith({
        where: { role: Role.ADMIN, deletedAt: null, id: { not: 2 } },
      });
      expect(prismaMock.user.update).not.toHaveBeenCalled();
    });

    it('còn admin khác thì hạ quyền được', async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        id: 2,
        role: Role.ADMIN,
        deletedAt: null,
      });
      prismaMock.user.count.mockResolvedValue(1);
      prismaMock.user.update.mockResolvedValue({ id: 2, role: Role.USER });

      await service.updateUserRole(1, 2, Role.USER);

      expect(prismaMock.user.update).toHaveBeenCalled();
    });

    it('người dùng không tồn tại hoặc đã xoá thì 404', async () => {
      prismaMock.user.findUnique.mockResolvedValueOnce(null);
      await expect(service.updateUserRole(1, 99, Role.ADMIN)).rejects.toThrow(
        NotFoundException,
      );

      prismaMock.user.findUnique.mockResolvedValueOnce({
        id: 7,
        role: Role.USER,
        deletedAt: NOW,
      });
      await expect(service.updateUserRole(1, 7, Role.ADMIN)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('listUsers', () => {
    it('bỏ tài khoản đã xoá, tìm theo tên hoặc email, phân trang cursor', async () => {
      prismaMock.user.findMany.mockResolvedValue([
        { id: 5 },
        { id: 4 },
        { id: 3 },
      ]);

      const result = await service.listUsers({ q: 'an', cursor: 6, limit: 2 });

      expect(prismaMock.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            deletedAt: null,
            OR: [{ email: { contains: 'an' } }, { name: { contains: 'an' } }],
          },
          take: 3,
          cursor: { id: 6 },
          skip: 1,
        }),
      );
      expect(result.meta).toEqual({ nextCursor: 4, hasMore: true });
    });
  });

  describe('listReviews', () => {
    it('trả tên tác giả, tác giả đã xoá hiện "Người dùng"', async () => {
      prismaMock.recipeReview.findMany.mockResolvedValue([
        {
          id: 3,
          recipeId: '7',
          source: RecipeSource.LOCAL,
          titleSnapshot: 'Phở bò',
          rating: 1,
          comment: 'Spam',
          createdAt: NOW,
          updatedAt: NOW,
          user: { id: 7, name: 'F', email: 'f@x.com', deletedAt: NOW },
        },
      ]);

      const result = await service.listReviews({});

      expect(result.data[0]).toMatchObject({
        id: 3,
        recipeTitle: 'Phở bò',
        author: { id: 7, name: 'Người dùng', email: 'f@x.com' },
      });
    });
  });

  describe('removeReview', () => {
    it('xoá đánh giá bất kỳ theo id', async () => {
      prismaMock.recipeReview.deleteMany.mockResolvedValue({ count: 1 });

      await service.removeReview(3);

      expect(prismaMock.recipeReview.deleteMany).toHaveBeenCalledWith({
        where: { id: 3 },
      });
    });

    it('không tồn tại thì 404', async () => {
      prismaMock.recipeReview.deleteMany.mockResolvedValue({ count: 0 });

      await expect(service.removeReview(3)).rejects.toThrow(NotFoundException);
    });
  });

  describe('removeRecipe', () => {
    it('xoá công thức của bất kỳ tác giả nào', async () => {
      prismaMock.recipe.deleteMany.mockResolvedValue({ count: 1 });

      await service.removeRecipe('007');

      expect(prismaMock.recipe.deleteMany).toHaveBeenCalledWith({
        where: { id: 7 },
      });
    });

    it('không tồn tại hoặc id sai định dạng thì 404', async () => {
      prismaMock.recipe.deleteMany.mockResolvedValue({ count: 0 });
      await expect(service.removeRecipe('7')).rejects.toThrow(
        NotFoundException,
      );

      await expect(service.removeRecipe('abc')).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
