import { Transform } from 'class-transformer';
import { IsString, IsUrl, MaxLength, ValidateIf } from 'class-validator';

// PATCH /auth/profile. Không gửi field nào thì giữ nguyên; gửi null là xoá.
export class UpdateProfileDto {
  // Chuỗi rỗng (sau khi trim) coi như xoá tên.
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsString({ message: 'Họ tên không hợp lệ' })
  @MaxLength(100, { message: 'Họ tên tối đa 100 ký tự' })
  name?: string | null;

  // URL lấy từ POST /media/images.
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true },
    { message: 'Ảnh đại diện không hợp lệ' },
  )
  @MaxLength(500, { message: 'Đường dẫn ảnh tối đa 500 ký tự' })
  avatarUrl?: string | null;
}
