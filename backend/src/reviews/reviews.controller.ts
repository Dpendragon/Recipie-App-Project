import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBody,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import {
  ApiErrorResponse,
  ApiJwt,
  RECIPE_NOT_FOUND_CASE,
  SOURCE_INVALID_CASE,
  validationCase,
} from '../common/swagger/api-error.decorators';
import { ref } from '../common/swagger/api-schemas';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
import { CreateReviewDto } from './dto/create-review.dto';
import {
  ListReviewsQueryDto,
  ReviewSourceQueryDto,
} from './dto/review-query.dto';
import { ReviewsService } from './reviews.service';

// req.user do JwtStrategy.validate() gán (users trừ passwordHash).
type AuthUser = { id: number };

// Controller không đặt prefix vì phải phục vụ hai gốc đường dẫn khác nhau:
// /recipes/:id/reviews và /reviews/mine.
@ApiTags('Reviews')
@ApiJwt()
@Controller()
export class ReviewsController {
  constructor(private readonly reviewsService: ReviewsService) {}

  // Route tĩnh khai TRƯỚC mọi route động để không bị ':id' bắt nhầm 'mine'.
  // GET /reviews/mine?cursor=&limit= — đánh giá của mình
  @ApiOperation({ summary: 'Đánh giá của mình', description: 'Mới sửa gần nhất trước.' })
  @ApiOkResponse({ schema: ref('MyReviewPage') })
  @ApiErrorResponse(400, 'cursor/limit không hợp lệ.', validationCase('limit tối đa là 50'))
  @Get('reviews/mine')
  listMine(@CurrentUser() user: AuthUser, @Query() query: PaginationQueryDto) {
    return this.reviewsService.listMine(user.id, query);
  }

  // POST /recipes/:id/reviews?source= — tạo mới hoặc sửa
  @ApiOperation({
    summary: 'Tạo hoặc sửa đánh giá của mình',
    description:
      'Mỗi người một đánh giá cho mỗi công thức: gửi lại là sửa. Trả 200 cả khi tạo mới. ' +
      'Với SPOONACULAR phải gửi titleSnapshot.',
  })
  @ApiParam({
    name: 'id',
    description: 'id công thức: số của LOCAL hoặc id Spoonacular.',
    example: '7',
  })
  @ApiBody({
    type: CreateReviewDto,
    examples: {
      local: { summary: 'Món LOCAL (?source=LOCAL)', value: { rating: 5, comment: 'Dễ làm, ngon.' } },
      spoonacular: {
        summary: 'Món Spoonacular (?source=SPOONACULAR)',
        value: { rating: 4, titleSnapshot: 'Spaghetti Carbonara' },
      },
    },
  })
  @ApiOkResponse({
    description: 'Đánh giá sau khi lưu và điểm trung bình mới.',
    schema: ref('ReviewUpsertResponse'),
  })
  @ApiErrorResponse(
    400,
    'Dữ liệu không hợp lệ.',
    validationCase('Số sao phải từ 1 đến 5'),
    SOURCE_INVALID_CASE,
    {
      summary: 'SPOONACULAR thiếu titleSnapshot',
      message: 'Thiếu tên công thức (titleSnapshot) cho nguồn SPOONACULAR',
    },
  )
  @ApiErrorResponse(404, 'Món LOCAL không tồn tại.', RECIPE_NOT_FOUND_CASE)
  @Post('recipes/:id/reviews')
  @HttpCode(HttpStatus.OK)
  upsert(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query() query: ReviewSourceQueryDto,
    @Body() dto: CreateReviewDto,
  ) {
    return this.reviewsService.upsert(user.id, id, query.source, dto);
  }

  // GET /recipes/:id/reviews?source=&cursor=&limit= — đánh giá của một công thức
  @ApiOperation({
    summary: 'Đánh giá của một công thức',
    description:
      '`mine` là đánh giá của mình (null nếu chưa có); `data` là của người khác, mới sửa trước. ' +
      'Công thức không tồn tại vẫn trả 200 với danh sách rỗng.',
  })
  @ApiParam({
    name: 'id',
    description: 'id công thức: số của LOCAL hoặc id Spoonacular.',
    example: '7',
  })
  @ApiOkResponse({ schema: ref('RecipeReviewsResponse') })
  @ApiErrorResponse(400, 'source/cursor/limit không hợp lệ.', SOURCE_INVALID_CASE)
  @Get('recipes/:id/reviews')
  listByRecipe(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query() query: ListReviewsQueryDto,
  ) {
    return this.reviewsService.listByRecipe(user.id, id, query.source, query);
  }

  // DELETE /recipes/:id/reviews?source= — xoá đánh giá của mình
  @ApiOperation({ summary: 'Xoá đánh giá của mình' })
  @ApiParam({
    name: 'id',
    description: 'id công thức: số của LOCAL hoặc id Spoonacular.',
    example: '7',
  })
  @ApiNoContentResponse({ description: 'Đã xoá.' })
  @ApiErrorResponse(400, 'source không hợp lệ.', SOURCE_INVALID_CASE)
  @ApiErrorResponse(404, 'Mình chưa đánh giá công thức này.', {
    summary: 'Chưa có đánh giá',
    message: 'Không tìm thấy đánh giá',
  })
  @Delete('recipes/:id/reviews')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query() query: ReviewSourceQueryDto,
  ) {
    return this.reviewsService.remove(user.id, id, query.source);
  }
}
