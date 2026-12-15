// Khởi tạo NestJS app với AppModule thật cho Integration Test.
// Yêu cầu setup-env.ts đã chạy (Jest setupFiles) trước khi file này được import.
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { App } from 'supertest/types';
import { AppModule } from '../../../src/app.module';
import { MailerService } from '../../../src/mailer/mailer.service';
import { MediaService } from '../../../src/media/media.service';
import { PrismaService } from '../../../src/prisma/prisma.service';
import { SpoonacularProvider } from '../../../src/recipes/providers/spoonacular.provider';
import { assertSafeDatabaseEnv } from '../env';
import { verifyDatabase } from './db';
import {
  FakeMailerService,
  FakeMediaService,
  FakeSpoonacularProvider,
} from './fakes';

export interface TestApp {
  app: INestApplication<App>;
  moduleRef: TestingModule;
  prisma: PrismaService;
  mailer: FakeMailerService;
  spoonacular: FakeSpoonacularProvider;
  media: FakeMediaService;
  close: () => Promise<void>;
}

// Giữ ĐỒNG BỘ với main.ts (main.ts gắn pipe ở bootstrap, không nằm trong module).
// test hạ tầng kiểm tra main.ts vẫn dùng đúng các tuỳ chọn này.
export const VALIDATION_PIPE_OPTIONS = { whitelist: true, transform: true };

export interface CreateTestAppOptions {
  // Chạy trước app.init() (vd gắn Swagger như main.ts): route thêm sau init()
  // nằm sau handler 404 của NestJS nên không bao giờ được gọi tới.
  beforeInit?: (app: INestApplication<App>) => void;
}

export async function createTestApp(
  options: CreateTestAppOptions = {},
): Promise<TestApp> {
  // Kiểm tra lại lần nữa ngay trước khi PrismaService được khởi tạo.
  assertSafeDatabaseEnv(process.env);

  const mailer = new FakeMailerService();
  const spoonacular = new FakeSpoonacularProvider();
  const media = new FakeMediaService();

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MailerService)
    .useValue(mailer)
    .overrideProvider(SpoonacularProvider)
    .useValue(spoonacular)
    .overrideProvider(MediaService)
    .useValue(media)
    .compile();

  const app = moduleRef.createNestApplication<INestApplication<App>>({
    logger: ['error', 'warn'],
  });
  app.useGlobalPipes(new ValidationPipe(VALIDATION_PIPE_OPTIONS));
  options.beforeInit?.(app);
  await app.init();

  const prisma = app.get(PrismaService);
  try {
    await verifyDatabase(prisma);
  } catch (error) {
    await app.close();
    throw error;
  }

  return {
    app,
    moduleRef,
    prisma,
    mailer,
    spoonacular,
    media,
    close: () => app.close(),
  };
}
