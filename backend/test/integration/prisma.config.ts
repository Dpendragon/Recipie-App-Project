// Cấu hình Prisma CLI CHỈ dùng cho database Integration Test (recipe_it).
// Không import "dotenv/config" nên backend/.env không được đọc.
// Cách dùng (chạy từ thư mục backend):
//   npx prisma migrate deploy --config test/integration/prisma.config.ts
import { defineConfig } from 'prisma/config';
import { buildIntegrationEnv } from './env';

// Ném lỗi nếu cấu hình không trỏ tới recipe_it trên 127.0.0.1/localhost:3307.
const env = buildIntegrationEnv();

export default defineConfig({
  schema: '../../prisma/schema.prisma',
  migrations: {
    path: '../../prisma/migrations',
  },
  datasource: {
    url: env.DATABASE_URL,
  },
});
