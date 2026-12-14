import {
  ForbiddenException,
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
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { Test } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator';
import { ROLES_KEY } from '../common/decorators/roles.decorator';
import { Role } from '../generated/prisma/enums';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AdminUsersQueryDto, UpdateUserRoleDto } from './dto/admin-query.dto';

// Controller chỉ chuyển tiếp sang AdminService (đã có admin.service.spec.ts) nên
// service được mock toàn bộ. Việc chặn USER (403) do RolesGuard làm và đã có
// roles.guard.spec.ts; ở đây chỉ kiểm tra controller có gắn đúng metadata @Roles.
const adminServiceMock = {
  listUsers: jest.fn(),
  updateUserRole: jest.fn(),
  listReviews: jest.fn(),
  removeReview: jest.fn(),
  removeRecipe: jest.fn(),
};

const proto = AdminController.prototype;

type RouteArg = { index: number; data?: unknown; pipes: unknown[] };

// Lấy tham số @Param của một handler từ metadata Nest lưu lại.
function paramArg(method: keyof AdminController): RouteArg | undefined {
  const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, AdminController, method) as Record<
    string,
    RouteArg
  >;
  const key = Object.keys(args).find((k) => k.startsWith(`${RouteParamtypes.PARAM}:`));
  return key ? args[key] : undefined;
}

async function check<T extends object>(cls: new () => T, plain: Record<string, unknown>) {
  const dto = plainToInstance(cls, plain);
  const errors = await validate(dto, { whitelist: true });
  return { dto, invalid: errors.map((e) => e.property) };
}

describe('AdminController', () => {
  let controller: AdminController;

  beforeEach(async () => {
    jest.resetAllMocks();
    const moduleRef = await Test.createTestingModule({
      controllers: [AdminController],
      providers: [{ provide: AdminService, useValue: adminServiceMock }],
    }).compile();
    controller = moduleRef.get(AdminController);
  });

  describe('chuyển tiếp sang AdminService', () => {
    it('listUsers: truyền nguyên query (q, cursor, limit)', async () => {
      // Arrange
      const query = { q: 'an', cursor: 10, limit: 5 };
      const page = { items: [], nextCursor: null };
      adminServiceMock.listUsers.mockResolvedValue(page);

      // Act
      const result = await controller.listUsers(query);

      // Assert
      expect(adminServiceMock.listUsers).toHaveBeenCalledWith(query);
      expect(result).toBe(page);
    });

    it('updateUserRole: truyền id người thực hiện, id người bị đổi và role mới theo đúng thứ tự', async () => {
      // Arrange
      const updated = { id: 9, role: Role.ADMIN };
      adminServiceMock.updateUserRole.mockResolvedValue(updated);

      // Act
      const result = await controller.updateUserRole({ id: 1 }, 9, { role: Role.ADMIN });

      // Assert
      expect(adminServiceMock.updateUserRole).toHaveBeenCalledWith(1, 9, Role.ADMIN);
      expect(result).toBe(updated);
    });

    it('listReviews: truyền nguyên query phân trang', async () => {
      // Arrange
      const query = { limit: 20 };
      const page = { items: [], nextCursor: null };
      adminServiceMock.listReviews.mockResolvedValue(page);

      // Act
      const result = await controller.listReviews(query);

      // Assert
      expect(adminServiceMock.listReviews).toHaveBeenCalledWith(query);
      expect(result).toBe(page);
    });

    it('removeReview: truyền id dạng số', async () => {
      // Arrange
      adminServiceMock.removeReview.mockResolvedValue(undefined);

      // Act
      await controller.removeReview(15);

      // Assert
      expect(adminServiceMock.removeReview).toHaveBeenCalledWith(15);
    });

    it('removeRecipe: truyền id dạng chuỗi nguyên bản (service tự kiểm tra)', async () => {
      // Arrange
      adminServiceMock.removeRecipe.mockResolvedValue(undefined);

      // Act
      await controller.removeRecipe('abc');

      // Assert
      expect(adminServiceMock.removeRecipe).toHaveBeenCalledWith('abc');
    });

    it.each([
      ['updateUserRole', new ForbiddenException('Không thể tự hạ quyền'), () =>
        controller.updateUserRole({ id: 1 }, 1, { role: Role.USER })],
      ['removeReview', new NotFoundException('Không tìm thấy đánh giá'), () =>
        controller.removeReview(999)],
    ] as const)('%s: lỗi từ service được ném ra nguyên vẹn', async (method, error, call) => {
      // Arrange
      adminServiceMock[method].mockRejectedValue(error);

      // Act + Assert
      await expect(call()).rejects.toBe(error);
    });
  });

  describe('metadata route', () => {
    it('cả controller chỉ dành cho ADMIN (@Roles ở mức class) và không route nào công khai', () => {
      // Assert
      expect(Reflect.getMetadata(ROLES_KEY, AdminController)).toEqual([Role.ADMIN]);
      expect(Reflect.getMetadata(IS_PUBLIC_KEY, AdminController)).toBeUndefined();
      for (const method of [
        'listUsers',
        'updateUserRole',
        'listReviews',
        'removeReview',
        'removeRecipe',
      ] as const) {
        expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto[method])).toBeUndefined();
      }
    });

    it.each([
      ['listUsers', RequestMethod.GET, 'users'],
      ['updateUserRole', RequestMethod.PATCH, 'users/:id/role'],
      ['listReviews', RequestMethod.GET, 'reviews'],
      ['removeReview', RequestMethod.DELETE, 'reviews/:id'],
      ['removeRecipe', RequestMethod.DELETE, 'recipes/:id'],
    ] as const)('%s → method %s, path "admin/%s"', (method, httpMethod, path) => {
      // Assert
      expect(Reflect.getMetadata(PATH_METADATA, AdminController)).toBe('admin');
      expect(Reflect.getMetadata(METHOD_METADATA, proto[method])).toBe(httpMethod);
      expect(Reflect.getMetadata(PATH_METADATA, proto[method])).toBe(path);
    });

    it('hai route DELETE trả 204 No Content', () => {
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.removeReview)).toBe(
        HttpStatus.NO_CONTENT,
      );
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.removeRecipe)).toBe(
        HttpStatus.NO_CONTENT,
      );
    });

    it.each(['updateUserRole', 'removeReview'] as const)(
      '%s: :id đi qua ParseIntPipe (id không phải số → 400 trước khi vào service)',
      (method) => {
        // Act
        const arg = paramArg(method);

        // Assert
        expect(arg?.data).toBe('id');
        expect(arg?.pipes).toContain(ParseIntPipe);
      },
    );

    it('removeRecipe: :id KHÔNG qua ParseIntPipe (id công thức LOCAL là chuỗi)', () => {
      // Act
      const arg = paramArg('removeRecipe');

      // Assert
      expect(arg?.data).toBe('id');
      expect(arg?.pipes).toEqual([]);
    });
  });
});

describe('AdminUsersQueryDto', () => {
  it('q được trim hai đầu', async () => {
    // Act
    const { dto, invalid } = await check(AdminUsersQueryDto, { q: '  an@gmail  ' });

    // Assert
    expect(invalid).toEqual([]);
    expect(dto.q).toBe('an@gmail');
  });

  it('q chỉ có khoảng trắng thì thành undefined (không lọc)', async () => {
    // Act
    const { dto, invalid } = await check(AdminUsersQueryDto, { q: '   ' });

    // Assert
    expect(invalid).toEqual([]);
    expect(dto.q).toBeUndefined();
  });

  it.each([
    [255, true],
    [256, false],
  ])('q %i ký tự → hợp lệ = %s', async (length, ok) => {
    // Act
    const { invalid } = await check(AdminUsersQueryDto, { q: 'a'.repeat(length) });

    // Assert
    expect(invalid).toEqual(ok ? [] : ['q']);
  });

  it('kế thừa phân trang: không gửi limit thì mặc định 20, cursor/limit chuỗi được đổi sang số', async () => {
    // Act
    const defaults = await check(AdminUsersQueryDto, {});
    const parsed = await check(AdminUsersQueryDto, { cursor: '10', limit: '5' });

    // Assert
    expect(defaults.dto.limit).toBe(20);
    expect(parsed.invalid).toEqual([]);
    expect(parsed.dto.cursor).toBe(10);
    expect(parsed.dto.limit).toBe(5);
  });

  it('kế thừa phân trang: limit 51 thì lỗi (tối đa 50)', async () => {
    // Act
    const { invalid } = await check(AdminUsersQueryDto, { limit: '51' });

    // Assert
    expect(invalid).toEqual(['limit']);
  });
});

describe('UpdateUserRoleDto', () => {
  it.each([Role.USER, Role.ADMIN])('role "%s" hợp lệ', async (role) => {
    // Act
    const { invalid } = await check(UpdateUserRoleDto, { role });

    // Assert
    expect(invalid).toEqual([]);
  });

  it.each([
    ['chữ thường', 'admin'],
    ['không có trong enum', 'OWNER'],
    ['thiếu', undefined],
  ])('role %s thì lỗi với thông báo tiếng Việt', async (_label, role) => {
    // Arrange
    const dto = plainToInstance(UpdateUserRoleDto, { role });

    // Act
    const errors = await validate(dto);

    // Assert
    expect(errors).toHaveLength(1);
    expect(errors[0].constraints).toEqual({ isEnum: 'Vai trò phải là USER hoặc ADMIN' });
  });
});
