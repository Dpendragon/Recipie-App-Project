import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ForgotPasswordDto } from './forgot-password.dto';
import { LoginDto } from './login.dto';
import { RegisterDto } from './register.dto';
import { ResetPasswordDto } from './reset-password.dto';
import { UpdateProfileDto } from './update-profile.dto';
import { VerifyResetOtpDto } from './verify-reset-otp.dto';

// Kiểm tra 6 DTO của module auth giống cách ValidationPipe toàn cục làm
// (main.ts: whitelist + transform): plainToInstance chạy @Transform, rồi validate.

type DtoClass = new () => object;

async function check<T extends object>(cls: new () => T, body: Record<string, unknown>) {
  const dto = plainToInstance(cls, body);
  const errors = await validate(dto, { whitelist: true });
  return { dto, invalid: errors.map((e) => e.property) };
}

const VALID_PASSWORD = 'Matkhau123';

// Body hợp lệ tối thiểu của từng DTO có trường email.
const emailDtos: Array<[string, DtoClass, Record<string, unknown>]> = [
  ['RegisterDto', RegisterDto, { password: VALID_PASSWORD }],
  ['LoginDto', LoginDto, { password: 'bat-ky' }],
  ['ForgotPasswordDto', ForgotPasswordDto, {}],
  ['VerifyResetOtpDto', VerifyResetOtpDto, { otp: '123456' }],
];

describe('Auth DTOs', () => {
  describe('trường email (dùng chung cho 4 DTO)', () => {
    it.each(emailDtos)('%s: trim và chuyển chữ thường trước khi kiểm tra', async (_name, cls, rest) => {
      // Act
      const { dto, invalid } = await check(cls, { ...rest, email: '  An.Nguyen@Gmail.COM ' });

      // Assert
      expect(invalid).toEqual([]);
      expect((dto as { email: string }).email).toBe('an.nguyen@gmail.com');
    });

    it.each(emailDtos)('%s: email sai định dạng hoặc thiếu thì lỗi', async (_name, cls, rest) => {
      // Act
      const wrongFormat = await check(cls, { ...rest, email: 'an.gmail.com' });
      const missing = await check(cls, rest);

      // Assert
      expect(wrongFormat.invalid).toEqual(['email']);
      expect(missing.invalid).toEqual(['email']);
    });

    it('giá trị không phải chuỗi thì giữ nguyên (không trim) và báo lỗi', async () => {
      // Act
      const { dto, invalid } = await check(ForgotPasswordDto, { email: 12345 });

      // Assert
      expect(dto.email).toBe(12345);
      expect(invalid).toEqual(['email']);
    });

    it('RegisterDto: email dài 256 ký tự thì lỗi (giới hạn cột 255)', async () => {
      // Arrange: 244 + '@example.com' (12) = 256 ký tự
      const email = `${'a'.repeat(244)}@example.com`;

      // Act
      const { invalid } = await check(RegisterDto, { email, password: VALID_PASSWORD });

      // Assert
      expect(email).toHaveLength(256);
      expect(invalid).toContain('email');
    });
  });

  // RegisterDto.password và ResetPasswordDto.newPassword có cùng quy tắc.
  describe.each([
    ['RegisterDto.password', RegisterDto, 'password', { email: 'an@gmail.com' }],
    ['ResetPasswordDto.newPassword', ResetPasswordDto, 'newPassword', { resetToken: 'token' }],
  ] as Array<[string, DtoClass, string, Record<string, unknown>]>)(
    'quy tắc mật khẩu: %s',
    (_name, cls, field, rest) => {
      it.each([
        ['7 ký tự (dưới tối thiểu)', 'Abcde12', false],
        ['8 ký tự (đúng tối thiểu)', 'Abcdef12', true],
        ['72 ký tự (đúng tối đa của bcrypt)', `a1${'x'.repeat(70)}`, true],
        ['73 ký tự (vượt tối đa)', `a1${'x'.repeat(71)}`, false],
        ['chỉ có chữ', 'Abcdefgh', false],
        ['chỉ có số', '12345678', false],
      ])('%s → hợp lệ = %s', async (_label, password, ok) => {
        // Act
        const { invalid } = await check(cls, { ...rest, [field]: password });

        // Assert
        expect(invalid).toEqual(ok ? [] : [field]);
      });
    },
  );

  describe('RegisterDto.name', () => {
    const base = { email: 'an@gmail.com', password: VALID_PASSWORD };

    it('trim khoảng trắng hai đầu', async () => {
      // Act
      const { dto, invalid } = await check(RegisterDto, { ...base, name: '  Nguyễn An  ' });

      // Assert
      expect(invalid).toEqual([]);
      expect(dto.name).toBe('Nguyễn An');
    });

    it('chỉ có khoảng trắng thì thành undefined (coi như không gửi) và hợp lệ', async () => {
      // Act
      const { dto, invalid } = await check(RegisterDto, { ...base, name: '    ' });

      // Assert
      expect(invalid).toEqual([]);
      expect(dto.name).toBeUndefined();
    });

    it.each([
      [100, true],
      [101, false],
    ])('tên %i ký tự → hợp lệ = %s', async (length, ok) => {
      // Act
      const { invalid } = await check(RegisterDto, { ...base, name: 'a'.repeat(length) });

      // Assert
      expect(invalid).toEqual(ok ? [] : ['name']);
    });
  });

  describe('LoginDto.password', () => {
    it.each([
      ['rỗng', ''],
      ['không phải chuỗi', 12345678],
    ])('mật khẩu %s thì lỗi', async (_label, password) => {
      // Act
      const { invalid } = await check(LoginDto, { email: 'an@gmail.com', password });

      // Assert
      expect(invalid).toEqual(['password']);
    });

    it('không áp quy tắc độ mạnh khi đăng nhập (tài khoản cũ vẫn đăng nhập được)', async () => {
      // Act
      const { invalid } = await check(LoginDto, { email: 'an@gmail.com', password: 'abc' });

      // Assert
      expect(invalid).toEqual([]);
    });
  });

  describe('VerifyResetOtpDto.otp', () => {
    it.each([
      ['123456', true],
      ['000000', true],
      ['12345', false],
      ['1234567', false],
      ['12a456', false],
      [' 123456', false],
    ])('otp "%s" → hợp lệ = %s', async (otp, ok) => {
      // Act
      const { invalid } = await check(VerifyResetOtpDto, { email: 'an@gmail.com', otp });

      // Assert
      expect(invalid).toEqual(ok ? [] : ['otp']);
    });

    it('otp dạng số (không phải chuỗi) thì lỗi', async () => {
      // Act
      const { invalid } = await check(VerifyResetOtpDto, { email: 'an@gmail.com', otp: 123456 });

      // Assert
      expect(invalid).toEqual(['otp']);
    });
  });

  describe('ResetPasswordDto.resetToken', () => {
    it.each([
      ['thiếu', undefined],
      ['rỗng', ''],
    ])('resetToken %s thì lỗi', async (_label, resetToken) => {
      // Act
      const { invalid } = await check(ResetPasswordDto, { resetToken, newPassword: VALID_PASSWORD });

      // Assert
      expect(invalid).toEqual(['resetToken']);
    });
  });

  describe('UpdateProfileDto', () => {
    it('body rỗng hợp lệ ở tầng DTO (service mới chặn 400 "Không có thông tin")', async () => {
      // Act
      const { invalid } = await check(UpdateProfileDto, {});

      // Assert
      expect(invalid).toEqual([]);
    });

    it('name chỉ có khoảng trắng thì thành null (xoá tên) và hợp lệ', async () => {
      // Act
      const { dto, invalid } = await check(UpdateProfileDto, { name: '   ' });

      // Assert
      expect(invalid).toEqual([]);
      expect(dto.name).toBeNull();
    });

    it('name và avatarUrl là null thì hợp lệ (xoá thông tin)', async () => {
      // Act
      const { dto, invalid } = await check(UpdateProfileDto, { name: null, avatarUrl: null });

      // Assert
      expect(invalid).toEqual([]);
      expect(dto.avatarUrl).toBeNull();
    });

    it.each([
      [100, true],
      [101, false],
    ])('name %i ký tự → hợp lệ = %s', async (length, ok) => {
      // Act
      const { invalid } = await check(UpdateProfileDto, { name: 'a'.repeat(length) });

      // Assert
      expect(invalid).toEqual(ok ? [] : ['name']);
    });

    it('name không phải chuỗi thì lỗi', async () => {
      // Act
      const { invalid } = await check(UpdateProfileDto, { name: 123 });

      // Assert
      expect(invalid).toEqual(['name']);
    });

    it.each([
      ['https://cdn.example.com/a.png', true],
      ['http://cdn.example.com/a.png', true],
      ['ftp://cdn.example.com/a.png', false],
      ['cdn.example.com/a.png', false],
      ['khong-phai-url', false],
    ])('avatarUrl "%s" → hợp lệ = %s', async (avatarUrl, ok) => {
      // Act
      const { invalid } = await check(UpdateProfileDto, { avatarUrl });

      // Assert
      expect(invalid).toEqual(ok ? [] : ['avatarUrl']);
    });

    it.each([
      [500, true],
      [501, false],
    ])('avatarUrl dài %i ký tự → hợp lệ = %s', async (length, ok) => {
      // Arrange
      const prefix = 'https://cdn.example.com/';
      const avatarUrl = prefix + 'a'.repeat(length - prefix.length);

      // Act
      const { invalid } = await check(UpdateProfileDto, { avatarUrl });

      // Assert
      expect(avatarUrl).toHaveLength(length);
      expect(invalid).toEqual(ok ? [] : ['avatarUrl']);
    });
  });
});
