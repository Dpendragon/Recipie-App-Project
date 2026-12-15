import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MailerService } from './mailer.service';

// fetch toàn cục được mock nên không có email thật nào được gửi tới Brevo.
// API key và địa chỉ gửi đều là chuỗi giả, không đọc .env.
const FAKE_KEY = 'fake-brevo-key';
const SENDER = 'no-reply@example.com';

function makeService(env: Record<string, string | undefined>) {
  const config = { get: jest.fn((key: string) => env[key]) };
  return new MailerService(config as unknown as ConfigService);
}

function okResponse() {
  return { ok: true, status: 201, text: jest.fn() } as unknown as Response;
}

describe('MailerService', () => {
  let fetchSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, 'fetch');
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('chưa cấu hình Brevo (môi trường dev)', () => {
    it.each([
      ['thiếu BREVO_API_KEY', { MAIL_FROM_EMAIL: SENDER }],
      ['thiếu MAIL_FROM_EMAIL', { BREVO_API_KEY: FAKE_KEY }],
      ['thiếu cả hai', {}],
    ])('%s thì chỉ ghi cảnh báo (kèm mã OTP để dev test), không gọi fetch', async (_label, env) => {
      // Arrange
      const service = makeService(env);

      // Act
      await expect(service.sendOtpEmail('an@gmail.com', '123456', 10)).resolves.toBeUndefined();

      // Assert
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toContain('an@gmail.com');
      expect(warnSpy.mock.calls[0][0]).toContain('123456');
    });
  });

  describe('chưa cấu hình Brevo trên production (NODE_ENV=production)', () => {
    it.each([
      ['thiếu BREVO_API_KEY', { MAIL_FROM_EMAIL: SENDER }],
      ['thiếu MAIL_FROM_EMAIL', { BREVO_API_KEY: FAKE_KEY }],
      ['thiếu cả hai', {}],
    ])('%s thì ném lỗi, không ghi log và không gọi fetch', async (_label, env) => {
      // Arrange
      const service = makeService({ ...env, NODE_ENV: 'production' });

      // Act + Assert
      await expect(service.sendOtpEmail('an@gmail.com', '123456', 10)).rejects.toThrow(
        'Chưa cấu hình Brevo',
      );
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('thông báo lỗi không chứa mã OTP lẫn email người nhận', async () => {
      // Arrange
      const service = makeService({ NODE_ENV: 'production' });

      // Act
      const error = (await service.sendOtpEmail('an@gmail.com', '123456', 10).catch(
        (e: unknown) => e,
      )) as Error;

      // Assert
      expect(error).toBeInstanceOf(Error);
      expect(error.message).not.toContain('123456');
      expect(error.message).not.toContain('an@gmail.com');
    });

    it('NODE_ENV khác production (vd. test) vẫn ghi mã OTP ra log như môi trường dev', async () => {
      // Arrange
      const service = makeService({ NODE_ENV: 'test' });

      // Act
      await expect(service.sendOtpEmail('an@gmail.com', '123456', 10)).resolves.toBeUndefined();

      // Assert
      expect(warnSpy.mock.calls[0][0]).toContain('123456');
    });
  });

  describe('đã cấu hình Brevo', () => {
    it('gọi API Brevo đúng URL, method, header và timeout 10 giây', async () => {
      // Arrange
      const service = makeService({ BREVO_API_KEY: FAKE_KEY, MAIL_FROM_EMAIL: SENDER });
      fetchSpy.mockResolvedValue(okResponse());
      const timeoutSpy = jest.spyOn(AbortSignal, 'timeout');

      // Act
      await service.sendOtpEmail('an@gmail.com', '123456', 10);

      // Assert
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://api.brevo.com/v3/smtp/email');
      expect(init.method).toBe('POST');
      expect(init.headers).toEqual({
        'api-key': FAKE_KEY,
        'content-type': 'application/json',
        accept: 'application/json',
      });
      expect(timeoutSpy).toHaveBeenCalledWith(10_000);
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('body gửi đúng người nhận, mã OTP và số phút hiệu lực ở cả bản HTML lẫn bản text', async () => {
      // Arrange
      const service = makeService({ BREVO_API_KEY: FAKE_KEY, MAIL_FROM_EMAIL: SENDER });
      fetchSpy.mockResolvedValue(okResponse());

      // Act
      await service.sendOtpEmail('an@gmail.com', '048213', 10);

      // Assert
      const body = JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string) as {
        to: Array<{ email: string }>;
        subject: string;
        htmlContent: string;
        textContent: string;
      };
      expect(body.to).toEqual([{ email: 'an@gmail.com' }]);
      expect(body.subject).toContain('đặt lại mật khẩu');
      for (const content of [body.htmlContent, body.textContent]) {
        expect(content).toContain('048213');
        expect(content).toContain('10 phút');
      }
    });

    it.each([
      ['không cấu hình MAIL_FROM_NAME thì dùng tên mặc định', undefined, 'Recipe Finder'],
      ['có MAIL_FROM_NAME thì dùng tên đó', 'Bếp Nhà Mình', 'Bếp Nhà Mình'],
    ])('%s', async (_label, fromName, expectedName) => {
      // Arrange
      const service = makeService({
        BREVO_API_KEY: FAKE_KEY,
        MAIL_FROM_EMAIL: SENDER,
        MAIL_FROM_NAME: fromName,
      });
      fetchSpy.mockResolvedValue(okResponse());

      // Act
      await service.sendOtpEmail('an@gmail.com', '123456', 10);

      // Assert
      const body = JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string) as {
        sender: unknown;
      };
      expect(body.sender).toEqual({ name: expectedName, email: SENDER });
    });

    it('Brevo trả lỗi (response.ok = false) thì ném Error kèm mã trạng thái và chi tiết', async () => {
      // Arrange
      const service = makeService({ BREVO_API_KEY: FAKE_KEY, MAIL_FROM_EMAIL: SENDER });
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 401,
        text: jest.fn().mockResolvedValue('{"code":"unauthorized"}'),
      } as unknown as Response);

      // Act + Assert
      await expect(service.sendOtpEmail('an@gmail.com', '123456', 10)).rejects.toThrow(
        'Brevo trả lỗi 401: {"code":"unauthorized"}',
      );
    });


    it('fetch lỗi mạng hoặc quá thời gian thì lỗi được ném ra cho nơi gọi xử lý', async () => {
      // Arrange
      const service = makeService({ BREVO_API_KEY: FAKE_KEY, MAIL_FROM_EMAIL: SENDER });
      const networkError = new TypeError('fetch failed');
      fetchSpy.mockRejectedValue(networkError);

      // Act + Assert
      await expect(service.sendOtpEmail('an@gmail.com', '123456', 10)).rejects.toBe(networkError);
    });
  });
});
