// Môi trường và lớp chặn cho Integration Test.
//
// Dùng chung cho:
// - setup-env.ts (Jest setupFiles): chạy TRƯỚC khi file test import AppModule.
// - prisma.config.ts: Prisma CLI chạy `migrate deploy` trên recipe_it.
//
// Nguyên tắc:
// - KHÔNG bao giờ đọc backend/.env. Chỉ đọc test/integration/.env.integration
//   và backend/.env.example (để biết danh sách key, không lấy giá trị).
// - Mọi key của .env.example đều được đặt sẵn trong process.env, nên ConfigModule
//   (không ghi đè key đã có) không thể lấy giá trị nào từ một file .env khác.
// - Key dịch vụ ngoài (Spoonacular, Brevo, Cloudinary) luôn để rỗng.
// - Chỉ chấp nhận database recipe_it trên 127.0.0.1/localhost:3307, không SSL.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const INTEGRATION_DIR = resolve(__dirname);
export const BACKEND_DIR = resolve(__dirname, '..', '..');
export const INTEGRATION_ENV_FILE = join(INTEGRATION_DIR, '.env.integration');

export const EXPECTED_DATABASE = 'recipe_it';
export const ALLOWED_HOSTS = ['127.0.0.1', 'localhost'];
export const EXPECTED_PORT = '3307';

// Key dịch vụ ngoài: luôn rỗng, kể cả khi shell hoặc .env.integration có giá trị.
export const EXTERNAL_KEYS = [
  'SPOONACULAR_API_KEY',
  'BREVO_API_KEY',
  'MAIL_FROM_NAME',
  'MAIL_FROM_EMAIL',
  'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
];

// Giá trị cố định cho các key còn lại.
const FIXED_VALUES: Record<string, string> = {
  NODE_ENV: 'test',
  PORT: '0',
  DATABASE_SSL: 'false',
  DATABASE_SSL_CA: '',
  SWAGGER_ENABLED: 'false',
};

// Key bắt buộc phải có trong .env.integration.
const REQUIRED_KEYS = [
  'DATABASE_HOST',
  'DATABASE_PORT',
  'DATABASE_USER',
  'DATABASE_PASSWORD',
  'DATABASE_NAME',
  'DATABASE_URL',
  'JWT_SECRET',
  'JWT_EXPIRES_IN',
  'RESET_TOKEN_SECRET',
];

// Đọc file dạng KEY=VALUE (bỏ dòng trống và chú thích).
export function parseEnvFile(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  return out;
}

// Danh sách key trong backend/.env.example (chỉ lấy tên key).
export function exampleEnvKeys(): string[] {
  return Object.keys(parseEnvFile(join(BACKEND_DIR, '.env.example')));
}

export class UnsafeIntegrationEnvError extends Error {
  constructor(reason: string) {
    super(`[integration] Cấu hình database không an toàn, dừng: ${reason}`);
    this.name = 'UnsafeIntegrationEnvError';
  }
}

// Lớp chặn 1: kiểm tra cấu hình trước khi bất kỳ kết nối nào được tạo.
export function assertSafeDatabaseEnv(
  env: Record<string, string | undefined>,
): void {
  if (env.DATABASE_NAME !== EXPECTED_DATABASE) {
    throw new UnsafeIntegrationEnvError(
      `DATABASE_NAME phải là ${EXPECTED_DATABASE}`,
    );
  }
  if (!ALLOWED_HOSTS.includes(env.DATABASE_HOST ?? '')) {
    throw new UnsafeIntegrationEnvError(
      `DATABASE_HOST chỉ được là ${ALLOWED_HOSTS.join(' hoặc ')}`,
    );
  }
  if (env.DATABASE_PORT !== EXPECTED_PORT) {
    throw new UnsafeIntegrationEnvError(
      `DATABASE_PORT phải là ${EXPECTED_PORT} (container recipe-it-db)`,
    );
  }
  if ((env.DATABASE_SSL ?? '').toLowerCase() === 'true') {
    throw new UnsafeIntegrationEnvError('không cho phép DATABASE_SSL=true');
  }
  if (env.DATABASE_URL !== undefined && env.DATABASE_URL !== '') {
    let url: URL;
    try {
      url = new URL(env.DATABASE_URL);
    } catch {
      throw new UnsafeIntegrationEnvError('DATABASE_URL không hợp lệ');
    }
    const dbName = url.pathname.replace(/^\//, '');
    if (
      !ALLOWED_HOSTS.includes(url.hostname) ||
      url.port !== EXPECTED_PORT ||
      dbName !== EXPECTED_DATABASE
    ) {
      throw new UnsafeIntegrationEnvError(
        'DATABASE_URL phải trỏ tới recipe_it trên 127.0.0.1/localhost:3307',
      );
    }
  }
  for (const key of EXTERNAL_KEYS) {
    if (env[key]) {
      throw new UnsafeIntegrationEnvError(`${key} phải để trống`);
    }
  }
}

// Dựng bộ biến môi trường đầy đủ cho integration test (không ghi vào process.env).
export function buildIntegrationEnv(): Record<string, string> {
  if (!existsSync(INTEGRATION_ENV_FILE)) {
    throw new UnsafeIntegrationEnvError(
      `không tìm thấy ${INTEGRATION_ENV_FILE}`,
    );
  }
  const fromFile = parseEnvFile(INTEGRATION_ENV_FILE);
  for (const key of REQUIRED_KEYS) {
    if (!fromFile[key]) {
      throw new UnsafeIntegrationEnvError(`.env.integration thiếu ${key}`);
    }
  }

  const env: Record<string, string> = {};
  // Mọi key của .env.example đều có mặt (mặc định rỗng) để ConfigModule
  // không thể bổ sung giá trị từ file .env nào khác.
  for (const key of exampleEnvKeys()) env[key] = '';
  Object.assign(env, fromFile, FIXED_VALUES);
  for (const key of EXTERNAL_KEYS) env[key] = '';

  assertSafeDatabaseEnv(env);
  return env;
}

// Chỉ dùng trong Jest (setup-env.ts): ghi env, chuyển cwd, chặn fetch ra ngoài.
export function applyIntegrationEnv(): Record<string, string> {
  const env = buildIntegrationEnv();
  Object.assign(process.env, env);

  // ConfigModule tìm .env theo process.cwd() lúc AppModule được import.
  // Chuyển cwd sang thư mục không có .env để backend/.env không bao giờ được đọc.
  if (existsSync(join(INTEGRATION_DIR, '.env'))) {
    throw new UnsafeIntegrationEnvError(
      `không được có file .env trong ${INTEGRATION_DIR}`,
    );
  }
  process.chdir(INTEGRATION_DIR);

  // Lớp chặn 3: mọi lời gọi fetch (Brevo, Spoonacular, Cloudinary đều dùng fetch)
  // đều bị từ chối. Supertest và Prisma không dùng fetch nên không bị ảnh hưởng.
  globalThis.fetch = ((input: unknown) =>
    Promise.reject(
      new Error(
        `[integration] fetch ra ngoài bị chặn: ${String(
          input instanceof URL ? input.href : input,
        )}`,
      ),
    )) as typeof fetch;

  return env;
}
