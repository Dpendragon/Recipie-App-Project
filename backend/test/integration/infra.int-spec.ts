// Nhóm 0: test hạ tầng Integration Test.
// Xác minh: đúng database recipe_it, không đọc backend/.env, AppModule thật chạy được,
// dịch vụ ngoài đã thay bằng fake, và các lớp chặn hoạt động.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { MailerService } from '../../src/mailer/mailer.service';
import { MediaService } from '../../src/media/media.service';
import { NutritionService } from '../../src/nutrition/nutrition.service';
import { SpoonacularProvider } from '../../src/recipes/providers/spoonacular.provider';
import {
  BACKEND_DIR,
  EXTERNAL_KEYS,
  INTEGRATION_DIR,
  UnsafeIntegrationEnvError,
  assertSafeDatabaseEnv,
  exampleEnvKeys,
} from './env';
import { createTestApp, TestApp, VALIDATION_PIPE_OPTIONS } from './helpers/app';
import { resetDatabase, verifyDatabase, TEST_EMAIL_DOMAIN } from './helpers/db';
import {
  FakeMailerService,
  FakeMediaService,
  FakeSpoonacularProvider,
} from './helpers/fakes';

describe('Integration infra (Nhóm 0)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
  });

  afterAll(async () => {
    await t?.close();
  });

  describe('Lớp chặn 1: môi trường', () => {
    it('đã đặt NODE_ENV=test, database recipe_it trên 127.0.0.1:3307, không SSL', () => {
      expect(process.env.NODE_ENV).toBe('test');
      expect(process.env.DATABASE_NAME).toBe('recipe_it');
      expect(['127.0.0.1', 'localhost']).toContain(process.env.DATABASE_HOST);
      expect(process.env.DATABASE_PORT).toBe('3307');
      expect(process.env.DATABASE_SSL).toBe('false');
    });

    it('cwd đã chuyển sang test/integration, nơi không có .env', () => {
      expect(process.cwd()).toBe(INTEGRATION_DIR);
      expect(existsSync(join(INTEGRATION_DIR, '.env'))).toBe(false);
    });

    it('ConfigModule chỉ tìm .env trong test/integration, không phải backend/.env', () => {
      const config = t.app.get(ConfigService);
      const envFilePaths = (config as unknown as { envFilePaths?: string[] })
        .envFilePaths;
      expect(envFilePaths).toEqual([join(INTEGRATION_DIR, '.env')]);
      expect(envFilePaths).not.toContain(join(BACKEND_DIR, '.env'));
    });

    it('mọi key của .env.example đều được đặt sẵn, key dịch vụ ngoài để trống', () => {
      const config = t.app.get(ConfigService);
      for (const key of exampleEnvKeys()) {
        expect(process.env).toHaveProperty(key);
      }
      for (const key of EXTERNAL_KEYS) {
        expect(config.get<string>(key)).toBe('');
      }
    });

    it.each([
      ['DATABASE_NAME khác', { DATABASE_NAME: 'recipe_test' }],
      ['host lạ', { DATABASE_HOST: 'db.example.com' }],
      ['host container recipe_test', { DATABASE_HOST: 'recipe-test-db' }],
      ['cổng MySQL phát triển', { DATABASE_PORT: '3306' }],
      ['bật SSL', { DATABASE_SSL: 'true' }],
      [
        'DATABASE_URL trỏ database khác',
        { DATABASE_URL: 'mysql://u:p@127.0.0.1:3307/recipe_test' },
      ],
      [
        'DATABASE_URL trỏ host khác',
        { DATABASE_URL: 'mysql://u:p@db.example.com:3307/recipe_it' },
      ],
      ['có key dịch vụ ngoài', { BREVO_API_KEY: 'x' }],
    ])('từ chối cấu hình nguy hiểm: %s', (_name, patch) => {
      expect(() => assertSafeDatabaseEnv({ ...process.env, ...patch })).toThrow(
        UnsafeIntegrationEnvError,
      );
    });
  });

  describe('Lớp chặn 2: database thực tế', () => {
    it('SELECT DATABASE() trả recipe_it, user recipe_it', async () => {
      const id = await verifyDatabase(t.prisma);
      expect(id.database).toBe('recipe_it');
      expect(id.user).toMatch(/^recipe_it@/);
      expect(id.version).toMatch(/^8\.4\./);
    });

    it('resetDatabase từ chối dọn khi có user không thuộc @it.example.test', async () => {
      const outsider = await t.prisma.user.create({
        data: {
          email: 'outsider@example.com',
          name: 'Outsider',
          passwordHash: 'x',
        },
      });
      try {
        await expect(resetDatabase(t.prisma)).rejects.toThrow(
          UnsafeIntegrationEnvError,
        );
        // Không xoá gì: user test vẫn còn.
        expect(await t.prisma.user.count({ where: { id: outsider.id } })).toBe(
          1,
        );
      } finally {
        await t.prisma.user.delete({ where: { id: outsider.id } });
      }
    });

    it('resetDatabase dọn sạch dữ liệu của test', async () => {
      await t.prisma.user.create({
        data: {
          email: `infra${TEST_EMAIL_DOMAIN}`,
          name: 'Infra',
          passwordHash: 'x',
        },
      });
      await resetDatabase(t.prisma);
      expect(await t.prisma.user.count()).toBe(0);
    });
  });

  describe('AppModule thật', () => {
    it('GET / (Public) trả 200 "Hello World!"', async () => {
      const res = await request(t.app.getHttpServer()).get('/');
      expect(res.status).toBe(200);
      expect(res.text).toBe('Hello World!');
    });

    it('route cần JWT trả 401 khi không có token (guard toàn cục đã gắn)', async () => {
      const res = await request(t.app.getHttpServer()).get('/auth/profile');
      expect(res.status).toBe(401);
    });

    it('ValidationPipe giống main.ts', () => {
      const main = readFileSync(join(BACKEND_DIR, 'src', 'main.ts'), 'utf8');
      expect(main).toMatch(
        /new ValidationPipe\(\{\s*whitelist: true,\s*transform: true,?\s*\}\)/,
      );
      expect(VALIDATION_PIPE_OPTIONS).toEqual({
        whitelist: true,
        transform: true,
      });
    });
  });

  describe('Lớp chặn 3: dịch vụ ngoài', () => {
    it('MailerService, SpoonacularProvider, MediaService đã được thay bằng fake', () => {
      expect(t.app.get(MailerService)).toBe(t.mailer);
      expect(t.app.get(SpoonacularProvider, { strict: false })).toBe(
        t.spoonacular,
      );
      expect(t.app.get(MediaService)).toBe(t.media);
      expect(t.mailer).toBeInstanceOf(FakeMailerService);
      expect(t.spoonacular).toBeInstanceOf(FakeSpoonacularProvider);
      expect(t.media).toBeInstanceOf(FakeMediaService);
    });

    it('NutritionModule (khai báo SpoonacularProvider riêng) cũng nhận fake', () => {
      const nutrition = t.app.get(NutritionService);
      expect(
        (nutrition as unknown as { spoonacular: unknown }).spoonacular,
      ).toBe(t.spoonacular);
    });

    it('fetch ra ngoài bị chặn', async () => {
      await expect(
        fetch('https://api.brevo.com/v3/smtp/email'),
      ).rejects.toThrow(/fetch ra ngoài bị chặn/);
    });
  });
});
