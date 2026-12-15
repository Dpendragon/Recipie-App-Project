// Fake provider thay cho các dịch vụ gọi ra Internet (Brevo, Spoonacular, Cloudinary).
// Integration test không bao giờ gọi dịch vụ thật.
import { NotFoundException } from '@nestjs/common';
import type { MailerService } from '../../../src/mailer/mailer.service';
import type { MediaService } from '../../../src/media/media.service';
import type { SpoonacularProvider } from '../../../src/recipes/providers/spoonacular.provider';

export interface SentOtpMail {
  to: string;
  otp: string;
  expiresInMinutes: number;
}

// Giữ lại mã OTP để test luồng verify-reset-otp / reset-password.
export class FakeMailerService implements Pick<MailerService, 'sendOtpEmail'> {
  readonly isFake = true;
  readonly sent: SentOtpMail[] = [];

  sendOtpEmail(
    to: string,
    otp: string,
    expiresInMinutes: number,
  ): Promise<void> {
    this.sent.push({ to, otp, expiresInMinutes });
    return Promise.resolve();
  }

  lastOtpFor(email: string): string | undefined {
    return [...this.sent].reverse().find((m) => m.to === email)?.otp;
  }
}

type Spoonacular = Pick<
  SpoonacularProvider,
  'search' | 'getById' | 'parseIngredients'
>;

// Mặc định: không có kết quả từ Spoonacular. Test có thể gán lại hàm khi cần.
export class FakeSpoonacularProvider implements Spoonacular {
  readonly isFake = true;
  readonly calls: { method: keyof Spoonacular; args: unknown[] }[] = [];

  search(
    ...args: Parameters<Spoonacular['search']>
  ): ReturnType<Spoonacular['search']> {
    this.calls.push({ method: 'search', args });
    return Promise.resolve([]);
  }

  getById(
    ...args: Parameters<Spoonacular['getById']>
  ): ReturnType<Spoonacular['getById']> {
    this.calls.push({ method: 'getById', args });
    return Promise.reject(
      new NotFoundException('Không tìm thấy công thức (fake Spoonacular)'),
    );
  }

  parseIngredients(
    ...args: Parameters<Spoonacular['parseIngredients']>
  ): ReturnType<Spoonacular['parseIngredients']> {
    this.calls.push({ method: 'parseIngredients', args });
    return Promise.resolve(args[0].map(() => null));
  }
}

// Trả URL giả, không upload lên Cloudinary.
export class FakeMediaService implements Pick<MediaService, 'uploadImage'> {
  readonly isFake = true;
  readonly uploads: { originalname: string; mimetype: string; size: number }[] =
    [];

  uploadImage(
    ...args: Parameters<MediaService['uploadImage']>
  ): ReturnType<MediaService['uploadImage']> {
    const [file] = args;
    this.uploads.push({
      originalname: file.originalname,
      mimetype: file.mimetype,
      size: file.size,
    });
    return Promise.resolve({
      url: `https://fake-cloudinary.invalid/${this.uploads.length}/${file.originalname}`,
    });
  }
}
