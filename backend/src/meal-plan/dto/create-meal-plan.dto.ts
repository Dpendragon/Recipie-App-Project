import { ApiProperty } from '@nestjs/swagger';
import { IsIn, Matches } from 'class-validator';
import {
  DATE_ONLY_REGEX,
  MEAL_SLOT_VALUES,
  type MealSlotValue,
} from '../meal-plan.utils';
import { UpdateMealPlanDto } from './update-meal-plan.dto';

// Thêm món = thông tin công thức (giống đổi món) + ngày + buổi ăn.
export class CreateMealPlanDto extends UpdateMealPlanDto {
  // Kiểm tra ngày có thật (vd 2026-02-30) được làm ở service.
  @ApiProperty({
    type: String,
    format: 'date',
    description: 'Ngày ăn, dạng YYYY-MM-DD. Ngày không tồn tại (vd 2026-02-30) bị từ chối.',
    example: '2026-12-14',
  })
  @Matches(DATE_ONLY_REGEX, { message: 'Ngày phải có dạng YYYY-MM-DD' })
  date!: string;

  @IsIn(MEAL_SLOT_VALUES, {
    message: 'Buổi ăn phải là breakfast, lunch hoặc dinner',
  })
  mealSlot!: MealSlotValue;
}
