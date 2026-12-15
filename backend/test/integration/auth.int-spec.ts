// Nhóm 1: Integration Test cho Auth/Authentication.
// AppModule thật + database recipe_it. Không mock AuthService, PrismaService,
// JwtAuthGuard hay JwtStrategy; chỉ dịch vụ ngoài là fake (hạ tầng Nhóm 0).
import { JwtService } from '@nestjs/jwt';
import { compare } from 'bcryptjs';
import request from 'supertest';
import { createTestApp, TestApp } from './helpers/app';
import {
  createAuthedUser,
  DEFAULT_PASSWORD,
  registerUser,
  uniqueEmail,
} from './helpers/auth';
import { resetDatabase, TEST_EMAIL_DOMAIN } from './helpers/db';

const PUBLIC_USER_KEYS = [
  'avatarUrl',
  'createdAt',
  'email',
  'id',
  'name',
  'role',
].sort();
const LOGIN_USER_KEYS = ['avatarUrl', 'email', 'id', 'name', 'role'].sort();
const SECRET_KEYS = ['passwordHash', 'resetVersion', 'deletedAt'];

describe('Auth (integration, Nhóm 1)', () => {
  let t: TestApp;
  const http = () => request(t.app.getHttpServer());

  beforeAll(async () => {
    t = await createTestApp();
  });

  // Mỗi test bắt đầu từ database rỗng (resetDatabase tự xác minh recipe_it trước khi xoá).
  beforeEach(async () => {
    await resetDatabase(t.prisma);
  });

  afterAll(async () => {
    if (t) {
      await resetDatabase(t.prisma);
      await t.close();
    }
  });

  describe('POST /auth/register', () => {
    it('201: tạo tài khoản, chỉ trả trường công khai, lưu đúng vào database', async () => {
      const email = uniqueEmail('reg');
      const res = await http()
        .post('/auth/register')
        .send({ email, password: DEFAULT_PASSWORD, name: 'Nguyễn Văn An' });

      expect(res.status).toBe(201);
      expect(Object.keys(res.body as object).sort()).toEqual(PUBLIC_USER_KEYS);
      expect(res.body).toMatchObject({
        email,
        name: 'Nguyễn Văn An',
        avatarUrl: null,
        role: 'USER',
      });
      for (const key of SECRET_KEYS) expect(res.body).not.toHaveProperty(key);

      const row = await t.prisma.user.findUniqueOrThrow({
        where: { id: (res.body as { id: number }).id },
      });
      expect(row).toMatchObject({
        email,
        name: 'Nguyễn Văn An',
        avatarUrl: null,
        role: 'USER',
        resetVersion: 0,
        deletedAt: null,
      });
      // Mật khẩu được băm, không lưu dạng rõ.
      expect(row.passwordHash).not.toBe(DEFAULT_PASSWORD);
      await expect(compare(DEFAULT_PASSWORD, row.passwordHash)).resolves.toBe(
        true,
      );
    });

    it('201: email được trim + chuyển chữ thường, name bỏ trống lưu null', async () => {
      const email = uniqueEmail('case');
      const res = await http()
        .post('/auth/register')
        .send({
          email: `  ${email.toUpperCase()}  `,
          password: DEFAULT_PASSWORD,
        });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ email, name: null });
      expect(await t.prisma.user.count({ where: { email } })).toBe(1);
    });

    it('201: trường lạ (role, passwordHash) bị ValidationPipe loại bỏ, không leo quyền', async () => {
      const email = uniqueEmail('mass');
      const res = await http().post('/auth/register').send({
        email,
        password: DEFAULT_PASSWORD,
        role: 'ADMIN',
        passwordHash: 'x',
        resetVersion: 99,
      });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ role: 'USER' });
      const row = await t.prisma.user.findUniqueOrThrow({ where: { email } });
      expect(row.role).toBe('USER');
      expect(row.resetVersion).toBe(0);
      await expect(compare(DEFAULT_PASSWORD, row.passwordHash)).resolves.toBe(
        true,
      );
    });

    it('409: email đã tồn tại (kể cả khác hoa/thường), không tạo bản ghi thứ hai', async () => {
      const { email } = await registerUser(t.app);

      for (const dup of [email, email.toUpperCase()]) {
        const res = await http()
          .post('/auth/register')
          .send({ email: dup, password: 'Another123' });
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ message: 'Email đã được sử dụng' });
      }
      expect(await t.prisma.user.count()).toBe(1);
    });

    it.each([
      [
        'email sai định dạng',
        { email: 'not-an-email', password: DEFAULT_PASSWORD },
        'Email không hợp lệ',
      ],
      [
        'mật khẩu ngắn',
        { email: 'a@it.example.test', password: 'Ab1' },
        'Mật khẩu tối thiểu 8 ký tự',
      ],
      [
        'mật khẩu thiếu chữ số',
        { email: 'a@it.example.test', password: 'abcdefgh' },
        'Mật khẩu phải gồm cả chữ cái và chữ số',
      ],
      [
        'thiếu mật khẩu',
        { email: 'a@it.example.test' },
        'Mật khẩu không hợp lệ',
      ],
    ])('400: %s, không ghi database', async (_name, body, message) => {
      const res = await http().post('/auth/register').send(body);
      expect(res.status).toBe(400);
      expect((res.body as { message: string[] }).message).toContain(message);
      expect(await t.prisma.user.count()).toBe(0);
    });
  });

  describe('POST /auth/login', () => {
    it('200: trả accessToken và user công khai; token dùng được cho API được bảo vệ', async () => {
      const user = await registerUser(t.app, { name: 'Login User' });

      const res = await http()
        .post('/auth/login')
        .send({ email: user.email, password: user.password });

      expect(res.status).toBe(200);
      const body = res.body as {
        accessToken: string;
        user: Record<string, unknown>;
      };
      expect(Object.keys(body).sort()).toEqual(['accessToken', 'user']);
      expect(body.accessToken).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
      expect(Object.keys(body.user).sort()).toEqual(LOGIN_USER_KEYS);
      expect(body.user).toMatchObject({
        id: user.id,
        email: user.email,
        name: 'Login User',
        role: 'USER',
      });

      // Payload JWT: sub = id, rv = resetVersion; không chứa role hay email.
      const payload = t.app
        .get(JwtService)
        .decode<Record<string, unknown>>(body.accessToken);
      expect(payload).toMatchObject({ sub: user.id, rv: 0 });
      expect(payload).not.toHaveProperty('role');
      expect(payload).not.toHaveProperty('email');

      const profile = await http()
        .get('/auth/profile')
        .set('Authorization', `Bearer ${body.accessToken}`);
      expect(profile.status).toBe(200);
      expect(profile.body).toMatchObject({ id: user.id, email: user.email });
    });

    it('200: email đăng nhập không phân biệt hoa/thường và khoảng trắng', async () => {
      const user = await registerUser(t.app);
      const res = await http()
        .post('/auth/login')
        .send({
          email: `  ${user.email.toUpperCase()} `,
          password: user.password,
        });
      expect(res.status).toBe(200);
    });

    it('401: sai mật khẩu', async () => {
      const user = await registerUser(t.app);
      const res = await http()
        .post('/auth/login')
        .send({ email: user.email, password: 'WrongPass999' });
      expect(res.status).toBe(401);
      expect(res.body).toMatchObject({
        message: 'Email hoặc mật khẩu không đúng',
      });
      expect(res.body).not.toHaveProperty('accessToken');
    });

    it('401: tài khoản không tồn tại, cùng thông báo với sai mật khẩu', async () => {
      const res = await http()
        .post('/auth/login')
        .send({ email: uniqueEmail('ghost'), password: DEFAULT_PASSWORD });
      expect(res.status).toBe(401);
      expect(res.body).toMatchObject({
        message: 'Email hoặc mật khẩu không đúng',
      });
    });

    it.each([
      ['thiếu mật khẩu', { email: `x${TEST_EMAIL_DOMAIN}` }],
      ['mật khẩu rỗng', { email: `x${TEST_EMAIL_DOMAIN}`, password: '' }],
      ['email sai định dạng', { email: 'x', password: DEFAULT_PASSWORD }],
    ])('400: %s', async (_name, body) => {
      const res = await http().post('/auth/login').send(body);
      expect(res.status).toBe(400);
    });
  });

  describe('GET/PATCH /auth/profile', () => {
    it('GET 200: trả đúng thông tin công khai của user trong token', async () => {
      const user = await createAuthedUser(t.app, { name: 'Profile User' });

      const res = await http()
        .get('/auth/profile')
        .set('Authorization', `Bearer ${user.token}`);

      expect(res.status).toBe(200);
      expect(Object.keys(res.body as object).sort()).toEqual(PUBLIC_USER_KEYS);
      const row = await t.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(res.body).toEqual({
        id: row.id,
        email: row.email,
        name: 'Profile User',
        avatarUrl: null,
        role: 'USER',
        createdAt: row.createdAt.toISOString(),
      });
    });

    it('PATCH 200: cập nhật name và avatarUrl, lưu vào database; GET sau đó thấy giá trị mới', async () => {
      const user = await createAuthedUser(t.app);
      const avatarUrl = 'https://fake-cloudinary.invalid/avatar.jpg';

      const res = await http()
        .patch('/auth/profile')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ name: '  Tên Mới  ', avatarUrl });

      expect(res.status).toBe(200);
      expect(Object.keys(res.body as object).sort()).toEqual(PUBLIC_USER_KEYS);
      expect(res.body).toMatchObject({
        id: user.id,
        name: 'Tên Mới',
        avatarUrl,
      });

      const row = await t.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(row).toMatchObject({ name: 'Tên Mới', avatarUrl });

      const profile = await http()
        .get('/auth/profile')
        .set('Authorization', `Bearer ${user.token}`);
      expect(profile.body).toMatchObject({ name: 'Tên Mới', avatarUrl });
    });

    it('PATCH 200: chỉ gửi một trường thì trường kia giữ nguyên; null là xoá', async () => {
      const user = await createAuthedUser(t.app, { name: 'Giữ Tên' });
      const auth = { Authorization: `Bearer ${user.token}` };
      const avatarUrl = 'https://fake-cloudinary.invalid/a.png';

      await http()
        .patch('/auth/profile')
        .set(auth)
        .send({ avatarUrl })
        .expect(200);
      let row = await t.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(row).toMatchObject({ name: 'Giữ Tên', avatarUrl });

      await http()
        .patch('/auth/profile')
        .set(auth)
        .send({ avatarUrl: null })
        .expect(200);
      row = await t.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(row).toMatchObject({ name: 'Giữ Tên', avatarUrl: null });
    });

    it('PATCH: không đổi được email/role/password qua profile (trường lạ bị loại → 400 body rỗng)', async () => {
      const user = await createAuthedUser(t.app);

      const res = await http()
        .patch('/auth/profile')
        .set('Authorization', `Bearer ${user.token}`)
        .send({
          role: 'ADMIN',
          email: uniqueEmail('hijack'),
          passwordHash: 'x',
        });

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        message: 'Không có thông tin để cập nhật',
      });
      const row = await t.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(row).toMatchObject({ role: 'USER', email: user.email });
    });

    it.each([
      ['body rỗng', {}, 'Không có thông tin để cập nhật'],
      [
        'avatarUrl không phải URL',
        { avatarUrl: 'not-a-url' },
        'Ảnh đại diện không hợp lệ',
      ],
      [
        'avatarUrl giao thức lạ',
        { avatarUrl: 'ftp://x.invalid/a.png' },
        'Ảnh đại diện không hợp lệ',
      ],
      [
        'name quá 100 ký tự',
        { name: 'a'.repeat(101) },
        'Họ tên tối đa 100 ký tự',
      ],
    ])('PATCH 400: %s, database không đổi', async (_name, body, message) => {
      const user = await createAuthedUser(t.app, { name: 'Không Đổi' });

      const res = await http()
        .patch('/auth/profile')
        .set('Authorization', `Bearer ${user.token}`)
        .send(body);

      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toContain(message);
      const row = await t.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(row).toMatchObject({ name: 'Không Đổi', avatarUrl: null });
    });
  });

  describe('JwtAuthGuard + JwtStrategy: token không hợp lệ', () => {
    it('401: không có token (GET và PATCH), PATCH không ghi database', async () => {
      const user = await registerUser(t.app, { name: 'Không Token' });

      await http().get('/auth/profile').expect(401);
      await http().patch('/auth/profile').send({ name: 'Bị Đổi' }).expect(401);

      const row = await t.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(row.name).toBe('Không Token');
    });

    it('401: các dạng token sai', async () => {
      const user = await createAuthedUser(t.app);
      const jwt = t.app.get(JwtService);
      const now = Math.floor(Date.now() / 1000);
      const [header, payload, signature] = user.token.split('.');
      const tamperedPayload = Buffer.from(
        JSON.stringify({
          sub: user.id + 1000,
          rv: 0,
          iat: now,
          exp: now + 3600,
        }),
      ).toString('base64url');

      const badHeaders: [string, string][] = [
        ['chuỗi rác', 'Bearer not.a.jwt'],
        ['sai scheme (Basic)', `Basic ${user.token}`],
        ['thiếu chữ Bearer', user.token],
        ['Bearer rỗng', 'Bearer '],
        [
          'chữ ký bị sửa',
          `Bearer ${header}.${payload}.${signature.slice(0, -4)}AAAA`,
        ],
        [
          'payload bị sửa, giữ chữ ký cũ',
          `Bearer ${header}.${tamperedPayload}.${signature}`,
        ],
        [
          'ký bằng secret khác',
          `Bearer ${jwt.sign({ sub: user.id, rv: 0 }, { secret: 'attacker-secret' })}`,
        ],
        [
          'đã hết hạn',
          // iat lùi 2 giờ, expiresIn mặc định 1h → exp đã qua.
          `Bearer ${jwt.sign({ sub: user.id, rv: 0, iat: now - 7200 })}`,
        ],
        [
          'chữ ký hợp lệ nhưng user không tồn tại',
          `Bearer ${jwt.sign({ sub: user.id + 1000, rv: 0 })}`,
        ],
      ];

      for (const [name, value] of badHeaders) {
        const res = await http()
          .get('/auth/profile')
          .set('Authorization', value);
        expect({ name, status: res.status }).toEqual({ name, status: 401 });
      }

      // Token thật vẫn dùng được: các lần thử trên không ảnh hưởng tài khoản.
      await http()
        .get('/auth/profile')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);
    });

    it('401: token cấp trước khi resetVersion tăng bị từ chối (rv trong JWT không khớp)', async () => {
      const user = await createAuthedUser(t.app);
      await t.prisma.user.update({
        where: { id: user.id },
        data: { resetVersion: { increment: 1 } },
      });

      await http()
        .get('/auth/profile')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(401);
    });
  });

  describe('Tài khoản bị xoá mềm (deletedAt)', () => {
    // Xoá mềm qua API là chức năng Admin (nhóm khác); ở đây đặt deletedAt trực tiếp
    // trong database để kiểm tra phía xác thực.
    async function softDelete(id: number) {
      await t.prisma.user.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
    }

    it('401: token cũ (còn hạn, chữ ký đúng) bị từ chối ở GET và PATCH; database không đổi', async () => {
      const user = await createAuthedUser(t.app, { name: 'Sẽ Bị Xoá' });
      const auth = { Authorization: `Bearer ${user.token}` };
      await http().get('/auth/profile').set(auth).expect(200);

      await softDelete(user.id);

      await http().get('/auth/profile').set(auth).expect(401);
      await http()
        .patch('/auth/profile')
        .set(auth)
        .send({ name: 'Hồi Sinh' })
        .expect(401);

      const row = await t.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(row.name).toBe('Sẽ Bị Xoá');
      expect(row.deletedAt).not.toBeNull();
    });

    it('401: không đăng nhập lại được, kể cả đúng mật khẩu (cùng thông báo chung)', async () => {
      const user = await registerUser(t.app);
      await softDelete(user.id);

      const res = await http()
        .post('/auth/login')
        .send({ email: user.email, password: user.password });

      expect(res.status).toBe(401);
      expect(res.body).toMatchObject({
        message: 'Email hoặc mật khẩu không đúng',
      });
      expect(res.body).not.toHaveProperty('accessToken');
    });

    it('409: email của tài khoản đã xoá mềm vẫn bị giữ, không đăng ký lại được (hành vi hiện tại)', async () => {
      const user = await registerUser(t.app);
      await softDelete(user.id);

      const res = await http()
        .post('/auth/register')
        .send({ email: user.email, password: DEFAULT_PASSWORD });

      expect(res.status).toBe(409);
      expect(await t.prisma.user.count({ where: { email: user.email } })).toBe(
        1,
      );
    });

    it('xoá mềm một user không ảnh hưởng token của user khác', async () => {
      const victim = await createAuthedUser(t.app);
      const other = await createAuthedUser(t.app);
      await softDelete(victim.id);

      await http()
        .get('/auth/profile')
        .set('Authorization', `Bearer ${other.token}`)
        .expect(200);
    });
  });
});
