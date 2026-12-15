import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

// Dùng chung cho các danh sách một nguồn (favorites, reviews/mine, recipes/mine):
// phân trang theo cursor, không dùng offset.
export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_PAGE_LIMIT = 50;

export class PaginationQueryDto {
  // cursor = id của dòng cuối cùng ở trang trước (number | null khi trả về).
  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    description: 'Lấy từ meta.nextCursor của trang trước. Bỏ trống ở trang đầu.',
    example: 41,
  })
  @Type(() => Number)
  @IsOptional()
  @IsInt({ message: 'cursor phải là số nguyên' })
  @Min(1, { message: 'cursor phải từ 1 trở lên' })
  cursor?: number;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    maximum: MAX_PAGE_LIMIT,
    default: DEFAULT_PAGE_LIMIT,
    description: 'Số mục mỗi trang.',
  })
  @Type(() => Number)
  @IsOptional()
  @IsInt({ message: 'limit phải là số nguyên' })
  @Min(1, { message: 'limit phải từ 1 trở lên' })
  @Max(MAX_PAGE_LIMIT, { message: `limit tối đa là ${MAX_PAGE_LIMIT}` })
  limit?: number = DEFAULT_PAGE_LIMIT;
}

// Service có thể được gọi trực tiếp (unit test) nên không dựa hoàn toàn vào
// giá trị mặc định của DTO.
export function resolveLimit(limit?: number): number {
  if (limit === undefined) return DEFAULT_PAGE_LIMIT;
  return Math.min(Math.max(limit, 1), MAX_PAGE_LIMIT);
}
