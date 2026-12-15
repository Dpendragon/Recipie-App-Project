import { ConflictException, HttpStatus, RequestMethod } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

// Controller chỉ chuyển tiếp sang AuthService nên service được mock toàn bộ.
// Logic nghiệp vụ đã có trong auth.service.spec.ts, DTO trong dto/auth.dto.spec.ts.
// Phần còn lại cần kiểm tra là metadata: route nào công khai, mã HTTP trả về.
const authServiceMock = {
  register: jest.fn(),
  login: jest.fn(),
  forgotPassword: jest.fn(),
  verifyResetOtp: jest.fn(),
  resetPassword: jest.fn(),
  updateProfile: jest.fn(),
};

const proto = AuthController.prototype;

describe('AuthController', () => {
  let controller: AuthController;

  beforeEach(async () => {
    jest.resetAllMocks();
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: authServiceMock }],
    }).compile();
    controller = moduleRef.get(AuthController);
  });

  describe('chuyển tiếp sang AuthService', () => {
    it.each([
      ['register', { email: 'an@gmail.com', password: 'Matkhau123' }],
      ['login', { email: 'an@gmail.com', password: 'Matkhau123' }],
      ['forgotPassword', { email: 'an@gmail.com' }],
      ['verifyResetOtp', { email: 'an@gmail.com', otp: '123456' }],
      ['resetPassword', { resetToken: 'token', newPassword: 'Matkhau456' }],
    ] as const)('%s: truyền nguyên body và trả nguyên kết quả', async (method, dto) => {
      // Arrange
      const expected = { ok: method };
      authServiceMock[method].mockResolvedValue(expected);

      // Act
      const result = await (controller[method] as (body: unknown) => Promise<unknown>)(dto);

      // Assert
      expect(authServiceMock[method]).toHaveBeenCalledTimes(1);
      expect(authServiceMock[method]).toHaveBeenCalledWith(dto);
      expect(result).toBe(expected);
    });

    it('updateProfile: truyền id lấy từ user đã đăng nhập, không lấy từ body', async () => {
      // Arrange
      const dto = { name: 'Bình' };
      const updated = { id: 7, name: 'Bình' };
      authServiceMock.updateProfile.mockResolvedValue(updated);

      // Act
      const result = await controller.updateProfile({ id: 7 }, dto);

      // Assert
      expect(authServiceMock.updateProfile).toHaveBeenCalledWith(7, dto);
      expect(result).toBe(updated);
    });

    it('getProfile: trả đúng user do JwtStrategy gán vào request, không gọi service', () => {
      // Arrange
      const user = { id: 7, email: 'an@gmail.com', role: 'USER' };

      // Act
      const result = controller.getProfile(user);

      // Assert
      expect(result).toBe(user);
      Object.values(authServiceMock).forEach((fn) => expect(fn).not.toHaveBeenCalled());
    });

    it('lỗi từ service được ném ra nguyên vẹn (vd 409 email đã dùng)', async () => {
      // Arrange
      const error = new ConflictException('Email đã được sử dụng');
      authServiceMock.register.mockRejectedValue(error);

      // Act + Assert
      await expect(
        controller.register({ email: 'an@gmail.com', password: 'Matkhau123' }),
      ).rejects.toBe(error);
    });
  });

  describe('metadata route', () => {
    it('controller có prefix "auth"', () => {
      expect(Reflect.getMetadata(PATH_METADATA, AuthController)).toBe('auth');
    });

    it.each([
      ['register', RequestMethod.POST, 'register'],
      ['login', RequestMethod.POST, 'login'],
      ['forgotPassword', RequestMethod.POST, 'forgot-password'],
      ['verifyResetOtp', RequestMethod.POST, 'verify-reset-otp'],
      ['resetPassword', RequestMethod.POST, 'reset-password'],
      ['getProfile', RequestMethod.GET, 'profile'],
      ['updateProfile', RequestMethod.PATCH, 'profile'],
    ] as const)('%s → method %s, path "%s"', (method, httpMethod, path) => {
      // Act + Assert
      expect(Reflect.getMetadata(METHOD_METADATA, proto[method])).toBe(httpMethod);
      expect(Reflect.getMetadata(PATH_METADATA, proto[method])).toBe(path);
    });

    it('5 route đăng ký / đăng nhập / quên mật khẩu được gắn @Public (không cần JWT)', () => {
      for (const method of [
        'register',
        'login',
        'forgotPassword',
        'verifyResetOtp',
        'resetPassword',
      ] as const) {
        expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto[method])).toBe(true);
      }
    });

    it('2 route profile KHÔNG công khai (bắt buộc JWT), class cũng không gắn @Public', () => {
      expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto.getProfile)).toBeUndefined();
      expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto.updateProfile)).toBeUndefined();
      expect(Reflect.getMetadata(IS_PUBLIC_KEY, AuthController)).toBeUndefined();
    });

    it('login, forgot-password, verify-reset-otp, reset-password trả 200 thay vì 201 mặc định của POST', () => {
      for (const method of ['login', 'forgotPassword', 'verifyResetOtp', 'resetPassword'] as const) {
        expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto[method])).toBe(HttpStatus.OK);
      }
    });

    it('register không gắn @HttpCode nên giữ 201 Created mặc định', () => {
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.register)).toBeUndefined();
    });
  });
});
