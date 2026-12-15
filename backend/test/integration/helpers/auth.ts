// Helper xác thực cho Integration Test: tạo user qua API thật (register/login).
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import { TEST_EMAIL_DOMAIN } from './db';

export const DEFAULT_PASSWORD = 'Passw0rd123';

let seq = 0;

// Email duy nhất, luôn dùng đuôi @it.example.test để resetDatabase chấp nhận dọn.
export function uniqueEmail(prefix = 'user'): string {
  seq += 1;
  return `${prefix}.${Date.now()}.${seq}${TEST_EMAIL_DOMAIN}`;
}

export interface RegisteredUser {
  id: number;
  email: string;
  password: string;
}

export async function registerUser(
  app: INestApplication<App>,
  overrides: { email?: string; password?: string; name?: string } = {},
): Promise<RegisteredUser> {
  const email = overrides.email ?? uniqueEmail();
  const password = overrides.password ?? DEFAULT_PASSWORD;
  const res = await request(app.getHttpServer())
    .post('/auth/register')
    .send({ email, password, name: overrides.name });
  if (res.status !== 201) {
    throw new Error(
      `registerUser: HTTP ${res.status} ${JSON.stringify(res.body)}`,
    );
  }
  return { id: (res.body as { id: number }).id, email, password };
}

export async function loginUser(
  app: INestApplication<App>,
  email: string,
  password: string,
): Promise<string> {
  const res = await request(app.getHttpServer())
    .post('/auth/login')
    .send({ email, password });
  if (res.status !== 200) {
    throw new Error(
      `loginUser: HTTP ${res.status} ${JSON.stringify(res.body)}`,
    );
  }
  return (res.body as { accessToken: string }).accessToken;
}

// Đăng ký rồi đăng nhập, trả user kèm access token.
export async function createAuthedUser(
  app: INestApplication<App>,
  overrides: { email?: string; password?: string; name?: string } = {},
): Promise<RegisteredUser & { token: string }> {
  const user = await registerUser(app, overrides);
  const token = await loginUser(app, user.email, user.password);
  return { ...user, token };
}
