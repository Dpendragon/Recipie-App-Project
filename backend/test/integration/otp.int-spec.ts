// Nhóm 2: Integration Test cho OTP và đặt lại mật khẩu.
// AppModule thật + database recipe_it. Không mock AuthService, PrismaService,
// JwtAuthGuard hay JwtStrategy. OTP lấy từ FakeMailerService (không gửi email thật).
//
// Lưu ý nghiệp vụ hiện tại (đọc từ auth.service.ts):
// - Giới hạn trong bộ nhớ theo email: lần thứ 4 trong 15 phút → 429 OTP_TOO_MANY_REQUESTS
//   (áp dụng cả với email không tồn tại). Map này sống theo AuthService của app, nên mỗi
//   test dùng email riêng để không ảnh hưởng nhau.
// - Giới hạn trong database: đã có 3 OTP trong 15 phút → trả phản hồi trung tính, không tạo mã.
// - Chỉ OTP mới nhất của user được xét; mọi lỗi "hết hạn/đã dùng/không có mã" dùng chung OTP_EXPIRED.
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
import { resetDatabase } from './helpers/db';

const NEUTRAL = { message: 'Nếu email tồn tại, mã xác nhận đã được gửi' };
const NEW_PASSWORD = 'NewPassw0rd456';
const OTP_EXPIRED = 'OTP_EXPIRED';
const SESSION_EXPIRED =
  'Phiên đặt lại mật khẩu đã hết hạn. Vui lòng thực hiện lại từ đầu';

describe('OTP và đặt lại mật khẩu (integration, Nhóm 2)', () => {
  let t: TestApp;
  const http = () => request(t.app.getHttpServer());

  beforeAll(async () => {
    t = await createTestApp();
  });

  // resetDatabase tự xác minh SELECT DATABASE() = recipe_it trước khi xoá.
  beforeEach(async () => {
    await resetDatabase(t.prisma);
  });

  afterAll(async () => {
    if (t) {
      await resetDatabase(t.prisma);
      await t.close();
    }
  });

  const mailsTo = (email: string) =>
    t.mailer.sent.filter((m) => m.to === email);

  async function requestOtp(email: string): Promise<string> {
    await http().post('/auth/forgot-password').send({ email }).expect(200);
    const otp = t.mailer.lastOtpFor(email);
    if (!otp) throw new Error(`fake Mailer không nhận OTP cho ${email}`);
    return otp;
  }

  function verify(email: string, otp: string) {
    return http().post('/auth/verify-reset-otp').send({ email, otp });
  }

  async function getResetToken(email: string): Promise<string> {
    const otp = await requestOtp(email);
    const res = await verify(email, otp).expect(200);
    return (res.body as { resetToken: string }).resetToken;
  }

  // Mã 6 chữ số chắc chắn khác OTP thật.
  const wrongOtp = (otp: string) =>
    String((Number(otp) + 1) % 1_000_000).padStart(6, '0');

  describe('POST /auth/forgot-password', () => {
    it('200 trung tính: gửi OTP 6 số qua fake Mailer, lưu bản băm trong database', async () => {
      const user = await registerUser(t.app);

      const res = await http()
        .post('/auth/forgot-password')
        .send({ email: user.email });

      expect(res.status).toBe(200);
      expect(res.body).toEqual(NEUTRAL);

      const mails = mailsTo(user.email);
      expect(mails).toHaveLength(1);
      expect(mails[0].otp).toMatch(/^\d{6}$/);
      expect(mails[0].expiresInMinutes).toBe(10);

      const rows = await t.prisma.passwordResetOtp.findMany({
        where: { userId: user.id },
      });
      expect(rows).toHaveLength(1);
      const row = rows[0];
      expect(row).toMatchObject({ attempts: 0, consumedAt: null });
      // OTP không lưu dạng rõ.
      expect(row.otpHash).not.toContain(mails[0].otp);
      await expect(compare(mails[0].otp, row.otpHash)).resolves.toBe(true);
      // Hết hạn sau ~10 phút.
      const ttlMs = row.expiresAt.getTime() - row.createdAt.getTime();
      expect(ttlMs).toBeGreaterThan(9 * 60_000);
      expect(ttlMs).toBeLessThanOrEqual(10 * 60_000 + 5_000);
    });

    it('200 trung tính: email viết hoa + khoảng trắng vẫn khớp tài khoản', async () => {
      const user = await registerUser(t.app);
      await http()
        .post('/auth/forgot-password')
        .send({ email: `  ${user.email.toUpperCase()} ` })
        .expect(200, NEUTRAL);
      expect(mailsTo(user.email)).toHaveLength(1);
    });

    it('200 trung tính: email không tồn tại → cùng phản hồi, không gửi mail, không ghi database', async () => {
      const email = uniqueEmail('ghost');
      const sentBefore = t.mailer.sent.length;

      const res = await http().post('/auth/forgot-password').send({ email });

      expect(res.status).toBe(200);
      expect(res.body).toEqual(NEUTRAL);
      expect(t.mailer.sent.length).toBe(sentBefore);
      expect(await t.prisma.passwordResetOtp.count()).toBe(0);
    });

    it('200 trung tính: tài khoản đã xoá mềm → không gửi mail, không tạo OTP', async () => {
      const user = await registerUser(t.app);
      await t.prisma.user.update({
        where: { id: user.id },
        data: { deletedAt: new Date() },
      });

      await http()
        .post('/auth/forgot-password')
        .send({ email: user.email })
        .expect(200, NEUTRAL);
      expect(mailsTo(user.email)).toHaveLength(0);
      expect(await t.prisma.passwordResetOtp.count()).toBe(0);
    });

    it('429 OTP_TOO_MANY_REQUESTS ở lần thứ 4; 3 lần đầu tạo 3 OTP', async () => {
      const user = await registerUser(t.app);

      for (let i = 0; i < 3; i++) {
        await http()
          .post('/auth/forgot-password')
          .send({ email: user.email })
          .expect(200, NEUTRAL);
      }
      // Viết hoa vẫn tính chung một email.
      const res = await http()
        .post('/auth/forgot-password')
        .send({ email: user.email.toUpperCase() });

      expect(res.status).toBe(429);
      expect(res.body).toMatchObject({ code: 'OTP_TOO_MANY_REQUESTS' });
      expect(mailsTo(user.email)).toHaveLength(3);
      expect(
        await t.prisma.passwordResetOtp.count({ where: { userId: user.id } }),
      ).toBe(3);
    });

    it('429 cũng áp dụng cho email không tồn tại (không phân biệt được tài khoản có hay không)', async () => {
      const email = uniqueEmail('ghost429');
      for (let i = 0; i < 3; i++) {
        await http().post('/auth/forgot-password').send({ email }).expect(200);
      }
      const res = await http().post('/auth/forgot-password').send({ email });
      expect(res.status).toBe(429);
      expect(res.body).toMatchObject({ code: 'OTP_TOO_MANY_REQUESTS' });
    });

    it('giới hạn trong database: đã có 3 OTP trong 15 phút → trung tính, không tạo mã mới', async () => {
      const user = await registerUser(t.app);
      // Mô phỏng 3 lần xin mã trước đó (vd. từ một instance khác, nơi Map trong bộ nhớ không thấy).
      const now = Date.now();
      await t.prisma.passwordResetOtp.createMany({
        data: [1, 2, 3].map((i) => ({
          userId: user.id,
          otpHash: 'seeded',
          createdAt: new Date(now - i * 60_000),
          expiresAt: new Date(now + 5 * 60_000),
        })),
      });

      await http()
        .post('/auth/forgot-password')
        .send({ email: user.email })
        .expect(200, NEUTRAL);

      expect(mailsTo(user.email)).toHaveLength(0);
      expect(
        await t.prisma.passwordResetOtp.count({ where: { userId: user.id } }),
      ).toBe(3);
    });

    it.each([
      ['thiếu email', {}],
      ['email sai định dạng', { email: 'not-an-email' }],
      ['email không phải chuỗi', { email: 12345 }],
    ])('400: %s, không ghi database', async (_name, body) => {
      const res = await http().post('/auth/forgot-password').send(body);
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toContain('Email không hợp lệ');
      expect(await t.prisma.passwordResetOtp.count()).toBe(0);
    });
  });

  describe('POST /auth/verify-reset-otp', () => {
    it('200: OTP đúng → chỉ trả resetToken; OTP được đánh dấu đã dùng', async () => {
      const user = await registerUser(t.app);
      const otp = await requestOtp(user.email);

      const res = await verify(user.email, otp);

      expect(res.status).toBe(200);
      expect(Object.keys(res.body as object)).toEqual(['resetToken']);
      const { resetToken } = res.body as { resetToken: string };
      expect(JSON.stringify(res.body)).not.toContain(otp);

      // Payload: mục đích reset, sống 10 phút, không chứa OTP hay mật khẩu.
      const payload = t.app
        .get(JwtService)
        .decode<Record<string, unknown>>(resetToken);
      expect(payload).toMatchObject({
        sub: user.id,
        purpose: 'password_reset',
        resetVersion: 0,
      });
      expect((payload.exp as number) - (payload.iat as number)).toBe(600);
      expect(JSON.stringify(payload)).not.toContain(otp);

      const row = await t.prisma.passwordResetOtp.findFirstOrThrow({
        where: { userId: user.id },
      });
      expect(row.consumedAt).not.toBeNull();
      expect(row.attempts).toBe(1);
    });

    it('400 OTP_WRONG: số lần thử còn lại giảm dần và attempts tăng trong database', async () => {
      const user = await registerUser(t.app);
      const otp = await requestOtp(user.email);
      const bad = wrongOtp(otp);

      for (const left of [4, 3]) {
        const res = await verify(user.email, bad);
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({
          code: 'OTP_WRONG',
          message: `Mã xác nhận không đúng. Bạn còn ${left} lần thử`,
        });
        expect(JSON.stringify(res.body)).not.toContain(otp);
      }
      const row = await t.prisma.passwordResetOtp.findFirstOrThrow({
        where: { userId: user.id },
      });
      expect(row).toMatchObject({ attempts: 2, consumedAt: null });

      // Còn lượt thì OTP đúng vẫn dùng được.
      await verify(user.email, otp).expect(200);
    });

    it('400 OTP_LOCKED: sai 5 lần → khoá, kể cả OTP đúng sau đó cũng bị từ chối', async () => {
      const user = await registerUser(t.app);
      const otp = await requestOtp(user.email);
      const bad = wrongOtp(otp);

      for (let i = 0; i < 4; i++) {
        await verify(user.email, bad).expect(400);
      }
      const fifth = await verify(user.email, bad);
      expect(fifth.status).toBe(400);
      expect(fifth.body).toMatchObject({ code: 'OTP_LOCKED' });

      const withCorrect = await verify(user.email, otp);
      expect(withCorrect.status).toBe(400);
      expect(withCorrect.body).toMatchObject({ code: 'OTP_LOCKED' });
      expect(withCorrect.body).not.toHaveProperty('resetToken');

      const row = await t.prisma.passwordResetOtp.findFirstOrThrow({
        where: { userId: user.id },
      });
      expect(row).toMatchObject({ attempts: 5, consumedAt: null });
    });

    it('400 OTP_EXPIRED: OTP hết hạn không được chấp nhận, attempts không tăng', async () => {
      const user = await registerUser(t.app);
      const otp = await requestOtp(user.email);
      await t.prisma.passwordResetOtp.updateMany({
        where: { userId: user.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });

      const res = await verify(user.email, otp);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ code: OTP_EXPIRED });
      const row = await t.prisma.passwordResetOtp.findFirstOrThrow({
        where: { userId: user.id },
      });
      expect(row).toMatchObject({ attempts: 0, consumedAt: null });
    });

    it('400 OTP_EXPIRED: OTP đã dùng không dùng lại được', async () => {
      const user = await registerUser(t.app);
      const otp = await requestOtp(user.email);
      await verify(user.email, otp).expect(200);

      const again = await verify(user.email, otp);
      expect(again.status).toBe(400);
      expect(again.body).toMatchObject({ code: OTP_EXPIRED });
    });

    it('chỉ OTP mới nhất có hiệu lực: OTP cũ bị coi là sai', async () => {
      const user = await registerUser(t.app);
      const first = await requestOtp(user.email);
      const second = await requestOtp(user.email);

      if (first !== second) {
        const res = await verify(user.email, first);
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({ code: 'OTP_WRONG' });
      }
      await verify(user.email, second).expect(200);
    });

    it('400 OTP_EXPIRED: chưa từng xin OTP, hoặc email không tồn tại (cùng phản hồi)', async () => {
      const user = await registerUser(t.app);
      const noOtp = await verify(user.email, '123456');
      const ghost = await verify(uniqueEmail('ghost'), '123456');

      expect(noOtp.status).toBe(400);
      expect(ghost.status).toBe(400);
      expect(noOtp.body).toMatchObject({ code: OTP_EXPIRED });
      expect(ghost.body).toEqual(noOtp.body);
    });

    it('400 OTP_EXPIRED: tài khoản bị xoá mềm sau khi xin OTP', async () => {
      const user = await registerUser(t.app);
      const otp = await requestOtp(user.email);
      await t.prisma.user.update({
        where: { id: user.id },
        data: { deletedAt: new Date() },
      });

      const res = await verify(user.email, otp);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ code: OTP_EXPIRED });
    });

    it.each([
      ['OTP 5 chữ số', { otp: '12345' }],
      ['OTP có chữ', { otp: '12a456' }],
      ['thiếu OTP', {}],
      ['OTP dạng số (không phải chuỗi)', { otp: 123456 }],
    ])('400 validation: %s, attempts không tăng', async (_name, extra) => {
      const user = await registerUser(t.app);
      await requestOtp(user.email);

      const res = await http()
        .post('/auth/verify-reset-otp')
        .send({ email: user.email, ...extra });
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toContain(
        'Mã xác thực gồm đúng 6 chữ số',
      );
      const row = await t.prisma.passwordResetOtp.findFirstOrThrow({
        where: { userId: user.id },
      });
      expect(row.attempts).toBe(0);
    });

    it('400 validation: email sai định dạng', async () => {
      const res = await verify('not-an-email', '123456');
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toContain('Email không hợp lệ');
    });
  });

  describe('POST /auth/reset-password', () => {
    it('200: đổi mật khẩu (bcrypt), resetVersion +1, mật khẩu cũ hỏng, mới đăng nhập được, token cũ bị từ chối', async () => {
      const user = await createAuthedUser(t.app);
      const before = await t.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      await http()
        .get('/auth/profile')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);

      const resetToken = await getResetToken(user.email);
      const res = await http()
        .post('/auth/reset-password')
        .send({ resetToken, newPassword: NEW_PASSWORD });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ message: 'Đặt lại mật khẩu thành công' });

      const after = await t.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(after.resetVersion).toBe(before.resetVersion + 1);
      expect(after.passwordHash).not.toBe(before.passwordHash);
      expect(after.passwordHash).toMatch(/^\$2[aby]\$10\$/);
      expect(after.passwordHash).not.toContain(NEW_PASSWORD);
      await expect(compare(NEW_PASSWORD, after.passwordHash)).resolves.toBe(
        true,
      );

      // Mật khẩu cũ không đăng nhập được.
      await http()
        .post('/auth/login')
        .send({ email: user.email, password: DEFAULT_PASSWORD })
        .expect(401);

      // Token đăng nhập cũ (rv = 0) bị từ chối.
      await http()
        .get('/auth/profile')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(401);

      // Mật khẩu mới đăng nhập được, token mới mang rv = 1 và dùng được.
      const login = await http()
        .post('/auth/login')
        .send({ email: user.email, password: NEW_PASSWORD })
        .expect(200);
      const newToken = (login.body as { accessToken: string }).accessToken;
      expect(t.app.get(JwtService).decode(newToken)).toMatchObject({ rv: 1 });
      await http()
        .get('/auth/profile')
        .set('Authorization', `Bearer ${newToken}`)
        .expect(200);
    });

    it('401: resetToken đã dùng không dùng lại được, mật khẩu giữ nguyên lần đổi đầu', async () => {
      const user = await registerUser(t.app);
      const resetToken = await getResetToken(user.email);
      await http()
        .post('/auth/reset-password')
        .send({ resetToken, newPassword: NEW_PASSWORD })
        .expect(200);

      const again = await http()
        .post('/auth/reset-password')
        .send({ resetToken, newPassword: 'ThirdPassw0rd789' });

      expect(again.status).toBe(401);
      // Hành vi hiện tại: resetVersion đã đổi nên báo "Tài khoản không tồn tại".
      expect(again.body).toMatchObject({ message: 'Tài khoản không tồn tại' });
      const row = await t.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(row.resetVersion).toBe(1);
      await expect(compare(NEW_PASSWORD, row.passwordHash)).resolves.toBe(true);
    });

    it('401: các dạng resetToken sai; database không đổi', async () => {
      const user = await createAuthedUser(t.app);
      const jwt = t.app.get(JwtService);
      const resetSecret = process.env.RESET_TOKEN_SECRET!;
      const now = Math.floor(Date.now() / 1000);
      const valid = {
        sub: user.id,
        purpose: 'password_reset',
        resetVersion: 0,
      };

      const cases: [string, string, string][] = [
        ['chuỗi rác', 'not.a.jwt', SESSION_EXPIRED],
        // Access token ký bằng JWT_SECRET, không phải RESET_TOKEN_SECRET.
        ['access token đăng nhập', user.token, SESSION_EXPIRED],
        [
          'ký bằng secret khác',
          jwt.sign(valid, { secret: 'attacker-secret', expiresIn: '10m' }),
          SESSION_EXPIRED,
        ],
        [
          'đã hết hạn',
          jwt.sign(
            { ...valid, iat: now - 1200 },
            { secret: resetSecret, expiresIn: '10m' },
          ),
          SESSION_EXPIRED,
        ],
        [
          'sai mục đích (purpose)',
          jwt.sign(
            { ...valid, purpose: 'login' },
            { secret: resetSecret, expiresIn: '10m' },
          ),
          'resetToken không hợp lệ',
        ],
        [
          'thiếu resetVersion',
          jwt.sign(
            { sub: user.id, purpose: 'password_reset' },
            { secret: resetSecret, expiresIn: '10m' },
          ),
          'resetToken không hợp lệ',
        ],
        [
          'resetVersion không khớp',
          jwt.sign(
            { ...valid, resetVersion: 7 },
            { secret: resetSecret, expiresIn: '10m' },
          ),
          'Tài khoản không tồn tại',
        ],
        [
          'user không tồn tại',
          jwt.sign(
            { ...valid, sub: user.id + 1000 },
            { secret: resetSecret, expiresIn: '10m' },
          ),
          'Tài khoản không tồn tại',
        ],
      ];

      for (const [name, resetToken, message] of cases) {
        const res = await http()
          .post('/auth/reset-password')
          .send({ resetToken, newPassword: NEW_PASSWORD });
        expect({
          name,
          status: res.status,
          message: (res.body as { message: string }).message,
        }).toEqual({ name, status: 401, message });
      }

      const row = await t.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(row.resetVersion).toBe(0);
      await expect(compare(DEFAULT_PASSWORD, row.passwordHash)).resolves.toBe(
        true,
      );
      // Token đăng nhập vẫn còn hiệu lực vì chưa reset.
      await http()
        .get('/auth/profile')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);
    });

    it('401: tài khoản bị xoá mềm sau khi lấy resetToken', async () => {
      const user = await registerUser(t.app);
      const resetToken = await getResetToken(user.email);
      await t.prisma.user.update({
        where: { id: user.id },
        data: { deletedAt: new Date() },
      });

      const res = await http()
        .post('/auth/reset-password')
        .send({ resetToken, newPassword: NEW_PASSWORD });
      expect(res.status).toBe(401);
      const row = await t.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(row.resetVersion).toBe(0);
    });

    it('400: mật khẩu mới trùng mật khẩu cũ; resetToken vẫn dùng được sau đó', async () => {
      const user = await registerUser(t.app);
      const resetToken = await getResetToken(user.email);

      const res = await http()
        .post('/auth/reset-password')
        .send({ resetToken, newPassword: DEFAULT_PASSWORD });
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        message: 'Mật khẩu mới không được trùng mật khẩu cũ',
      });
      const row = await t.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(row.resetVersion).toBe(0);

      await http()
        .post('/auth/reset-password')
        .send({ resetToken, newPassword: NEW_PASSWORD })
        .expect(200);
    });

    it.each([
      ['thiếu resetToken', { newPassword: NEW_PASSWORD }, 'Thiếu resetToken'],
      [
        'resetToken rỗng',
        { resetToken: '', newPassword: NEW_PASSWORD },
        'Thiếu resetToken',
      ],
      ['thiếu mật khẩu mới', { resetToken: 'x' }, 'Mật khẩu tối thiểu 8 ký tự'],
      [
        'mật khẩu ngắn',
        { resetToken: 'x', newPassword: 'Ab1' },
        'Mật khẩu tối thiểu 8 ký tự',
      ],
      [
        'mật khẩu thiếu chữ số',
        { resetToken: 'x', newPassword: 'abcdefgh' },
        'Mật khẩu phải gồm cả chữ cái và chữ số',
      ],
      [
        'mật khẩu quá 72 ký tự',
        { resetToken: 'x', newPassword: `a1${'b'.repeat(71)}` },
        'Mật khẩu tối đa 72 ký tự',
      ],
    ])('400 validation: %s', async (_name, body, message) => {
      const res = await http().post('/auth/reset-password').send(body);
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toContain(message);
    });
  });

  it('không có lời gọi ra ngoài: OTP đi qua fake Mailer, fetch thật bị chặn', async () => {
    const user = await registerUser(t.app);
    await requestOtp(user.email);
    expect(t.mailer.isFake).toBe(true);
    expect(mailsTo(user.email)).toHaveLength(1);
    await expect(fetch('https://api.brevo.com/v3/smtp/email')).rejects.toThrow(
      /fetch ra ngoài bị chặn/,
    );
  });
});
