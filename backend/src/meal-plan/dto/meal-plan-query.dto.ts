import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';
import { DATE_ONLY_REGEX } from '../meal-plan.utils';

// Query ?from=YYYY-MM-DD&to=YYYY-MM-DD (cả 2 đầu đều tính).
export class MealPlanQueryDto {
  @ApiProperty({
    type: String,
    format: 'date',
    description: 'Ngày bắt đầu, dạng YYYY-MM-DD. Phải trước hoặc bằng `to`.',
    example: '2026-12-14',
  })
  @Matches(DATE_ONLY_REGEX, { message: 'from phải có dạng YYYY-MM-DD' })
  from!: string;

  @ApiProperty({
    type: String,
    format: 'date',
    description: 'Ngày kết thúc (tính cả ngày này), dạng YYYY-MM-DD. Tối đa 31 ngày kể từ `from`.',
    example: '2026-12-20',
  })
  @Matches(DATE_ONLY_REGEX, { message: 'to phải có dạng YYYY-MM-DD' })
  to!: string;
}
