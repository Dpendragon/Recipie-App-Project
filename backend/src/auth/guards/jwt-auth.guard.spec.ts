import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { JwtAuthGuard } from './jwt-auth.guard';

// JwtAuthGuard chỉ có một quyết định riêng: route gắn @Public() thì cho qua,
// còn lại giao cho AuthGuard('jwt') của passport. Việc giải mã token thật
// (401 khi thiếu/sai token) thuộc passport-jwt + JwtStrategy, không test ở đây.
// Lớp cha được spy để biết guard có chuyển tiếp hay không mà không cần passport.

const handler = function handler() {};
class FakeController {}

function makeContext(): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => FakeController,
  } as unknown as ExecutionContext;
}

// Prototype của lớp AuthGuard('jwt') mà JwtAuthGuard kế thừa.
const parentProto = Object.getPrototypeOf(JwtAuthGuard.prototype) as {
  canActivate: (context: ExecutionContext) => unknown;
};

describe('JwtAuthGuard', () => {
  let reflector: { getAllAndOverride: jest.Mock };
  let guard: JwtAuthGuard;
  let parentCanActivate: jest.SpyInstance;

  beforeEach(() => {
    reflector = { getAllAndOverride: jest.fn() };
    guard = new JwtAuthGuard(reflector as unknown as Reflector);
    parentCanActivate = jest.spyOn(parentProto, 'canActivate');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('đọc cờ @Public() theo IS_PUBLIC_KEY ở cả handler và class', () => {
    // Arrange
    reflector.getAllAndOverride.mockReturnValue(true);
    const context = makeContext();

    // Act
    void guard.canActivate(context);

    // Assert
    expect(reflector.getAllAndOverride).toHaveBeenCalledWith(IS_PUBLIC_KEY, [
      handler,
      FakeController,
    ]);
  });

  it('route gắn @Public() thì cho qua ngay, không gọi AuthGuard("jwt")', () => {
    // Arrange
    reflector.getAllAndOverride.mockReturnValue(true);

    // Act
    const result = guard.canActivate(makeContext());

    // Assert
    expect(result).toBe(true);
    expect(parentCanActivate).not.toHaveBeenCalled();
  });

  it.each([
    ['không có metadata', undefined],
    ['metadata là false', false],
  ])(
    'route không công khai (%s) thì chuyển cho AuthGuard("jwt") và trả đúng kết quả của nó',
    async (_label, isPublic) => {
      // Arrange
      reflector.getAllAndOverride.mockReturnValue(isPublic);
      parentCanActivate.mockResolvedValue(true);
      const context = makeContext();

      // Act
      const result = await guard.canActivate(context);

      // Assert
      expect(parentCanActivate).toHaveBeenCalledTimes(1);
      expect(parentCanActivate).toHaveBeenCalledWith(context);
      expect(result).toBe(true);
    },
  );

  it('AuthGuard("jwt") từ chối (ném lỗi) thì lỗi được ném ra nguyên vẹn', async () => {
    // Arrange
    reflector.getAllAndOverride.mockReturnValue(undefined);
    const error = new Error('Unauthorized');
    parentCanActivate.mockRejectedValue(error);

    // Act + Assert
    await expect(guard.canActivate(makeContext())).rejects.toBe(error);
  });
});
