import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import {
  ApiErrorResponse,
  ApiJwt,
  PARSE_INT_CASE,
  RECIPE_NOT_FOUND_CASE,
  validationCase,
} from '../common/swagger/api-error.decorators';
import { ref } from '../common/swagger/api-schemas';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { CreateMealPlanDto } from './dto/create-meal-plan.dto';
import { MealPlanQueryDto } from './dto/meal-plan-query.dto';
import { UpdateMealPlanDto } from './dto/update-meal-plan.dto';
import { MealPlanService } from './meal-plan.service';

// Kiểu tối thiểu của req.user (do JwtStrategy.validate() trả về).
type AuthUser = { id: number };

// Tất cả route ở đây đều cần JWT (JwtAuthGuard là guard toàn cục).
// Metadata Swagger dùng lại ở nhiều route.
const ENTRY_ID_PARAM = ApiParam({
  name: 'id',
  type: 'integer',
  description: 'id của món trong kế hoạch (MealPlanEntry.id).',
  example: 33,
});
const NOT_OWNER_CASE = {
  summary: 'Món thuộc kế hoạch của người khác',
  message: 'Bạn không có quyền thay đổi kế hoạch của người khác',
};
const ENTRY_NOT_FOUND_CASE = {
  summary: 'Không có món với id này',
  message: 'Không tìm thấy món trong kế hoạch',
};
const SPOONACULAR_TITLE_CASE = {
  summary: 'SPOONACULAR thiếu titleSnapshot',
  message: 'Vui lòng gửi titleSnapshot cho công thức Spoonacular',
};
const MEAL_PLAN_BODY_EXAMPLES = {
  local: { summary: 'Món cộng đồng (LOCAL)', value: { recipeId: '7', source: 'LOCAL' } },
  spoonacular: {
    summary: 'Món Spoonacular (bắt buộc titleSnapshot)',
    value: {
      recipeId: '715538',
      source: 'SPOONACULAR',
      titleSnapshot: 'Spaghetti Carbonara',
      imageSnapshot: 'https://img.spoonacular.com/recipes/715538-312x231.jpg',
    },
  },
};

@ApiTags('Meal Plans')
@ApiJwt()
@Controller('meal-plan')
export class MealPlanController {
  constructor(private readonly mealPlanService: MealPlanService) {}

  // GET /meal-plan?from=YYYY-MM-DD&to=YYYY-MM-DD — xem kế hoạch theo tuần
  @ApiOperation({
    summary: 'Xem kế hoạch trong một khoảng ngày',
    description:
      'Tính cả from và to, tối đa 31 ngày. Trả mảng (không phân trang), ' +
      'sắp theo ngày rồi buổi (breakfast, lunch, dinner).',
  })
  @ApiOkResponse({ schema: { type: 'array', items: ref('MealPlanEntry') } })
  @ApiErrorResponse(
    400,
    'Ngày sai định dạng, không tồn tại, hoặc khoảng ngày không hợp lệ.',
    validationCase('from phải có dạng YYYY-MM-DD'),
    { summary: 'Ngày không tồn tại', message: 'from không hợp lệ (ngày không tồn tại)' },
    { summary: 'from sau to', message: 'from phải trước hoặc bằng to' },
    { summary: 'Quá 31 ngày', message: 'Chỉ xem được tối đa 31 ngày mỗi lần' },
  )
  @Get()
  findRange(@CurrentUser() user: AuthUser, @Query() query: MealPlanQueryDto) {
    return this.mealPlanService.findRange(user.id, query.from, query.to);
  }

  // POST /meal-plan — thêm món vào một buổi
  @ApiOperation({
    summary: 'Thêm món vào một buổi',
    description: 'Một buổi có thể có nhiều món.',
  })
  @ApiBody({
    type: CreateMealPlanDto,
    examples: {
      local: {
        summary: 'Món cộng đồng (LOCAL)',
        value: { date: '2026-12-14', mealSlot: 'lunch', recipeId: '7', source: 'LOCAL' },
      },
      spoonacular: {
        summary: 'Món Spoonacular (bắt buộc titleSnapshot)',
        value: {
          date: '2026-12-15',
          mealSlot: 'dinner',
          ...MEAL_PLAN_BODY_EXAMPLES.spoonacular.value,
        },
      },
    },
  })
  @ApiCreatedResponse({ schema: ref('MealPlanEntry') })
  @ApiErrorResponse(
    400,
    'Dữ liệu không hợp lệ.',
    validationCase('Ngày phải có dạng YYYY-MM-DD', 'Buổi ăn phải là breakfast, lunch hoặc dinner'),
    { summary: 'Ngày không tồn tại', message: 'Ngày không hợp lệ (ngày không tồn tại)' },
    SPOONACULAR_TITLE_CASE,
  )
  @ApiErrorResponse(404, 'Món LOCAL không tồn tại.', RECIPE_NOT_FOUND_CASE)
  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateMealPlanDto) {
    return this.mealPlanService.create(user.id, dto);
  }

  // PATCH /meal-plan/:id — đổi món
  @ApiOperation({
    summary: 'Đổi món',
    description: 'Chỉ thay công thức; ngày và buổi giữ nguyên (gửi date/mealSlot sẽ bị bỏ qua).',
  })
  @ENTRY_ID_PARAM
  @ApiBody({ type: UpdateMealPlanDto, examples: MEAL_PLAN_BODY_EXAMPLES })
  @ApiOkResponse({ description: 'Món sau khi đổi.', schema: ref('MealPlanEntry') })
  @ApiErrorResponse(
    400,
    'id không phải số nguyên hoặc body không hợp lệ.',
    PARSE_INT_CASE,
    validationCase('Vui lòng chọn công thức'),
    SPOONACULAR_TITLE_CASE,
  )
  @ApiErrorResponse(403, 'Không phải kế hoạch của mình.', NOT_OWNER_CASE)
  @ApiErrorResponse(
    404,
    'Không có món trong kế hoạch, hoặc công thức LOCAL mới không tồn tại.',
    ENTRY_NOT_FOUND_CASE,
    RECIPE_NOT_FOUND_CASE,
  )
  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateMealPlanDto,
  ) {
    return this.mealPlanService.update(user.id, id, dto);
  }

  // DELETE /meal-plan/:id — 204 khi xoá thành công
  @ApiOperation({ summary: 'Xoá món khỏi kế hoạch' })
  @ENTRY_ID_PARAM
  @ApiNoContentResponse({ description: 'Đã xoá.' })
  @ApiErrorResponse(400, 'id không phải số nguyên.', PARSE_INT_CASE)
  @ApiErrorResponse(403, 'Không phải kế hoạch của mình.', NOT_OWNER_CASE)
  @ApiErrorResponse(404, 'Không có món với id này.', ENTRY_NOT_FOUND_CASE)
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.mealPlanService.remove(user.id, id);
  }
}
