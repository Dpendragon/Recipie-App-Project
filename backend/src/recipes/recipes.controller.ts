import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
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
  ApiQuery,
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
import { RecipesService } from './recipes.service';
import { RecipeAggregatorService } from './recipe-aggregator.service';
import { CreateRecipeDto } from './dto/create-recipe.dto';
import { UpdateRecipeDto } from './dto/update-recipe.dto';
import { RecipeDetailQueryDto } from './dto/recipe-detail-query.dto';
import { PopularRecipeDto } from './dto/popular-recipe.dto';
import { SearchRecipeDto } from './dto/search-recipe.dto';

// req.user do JwtStrategy.validate() gán (users trừ passwordHash).
type AuthUser = { id: number };

// Metadata Swagger dùng lại ở nhiều route.
const NOT_OWNER_CASE = {
  summary: 'Không phải tác giả',
  message: 'Bạn không có quyền với công thức này',
};

const RECIPE_ID_PARAM = ApiParam({
  name: 'id',
  description: 'id công thức LOCAL (số nguyên dương). Id sai định dạng trả 404.',
  example: '7',
});

@ApiTags('Recipes')
@ApiJwt()
@Controller('recipes')
export class RecipesController {
  constructor(
    private readonly recipesService: RecipesService,
    private readonly aggregator: RecipeAggregatorService,
  ) {}

  // Quy ước: route tĩnh (/recipes/search, /recipes/popular, /recipes/mine)
  // phải khai TRƯỚC @Get(':id').

  // POST /recipes — đăng công thức
  @ApiOperation({
    summary: 'Đăng công thức (nguồn LOCAL)',
    description:
      'Dinh dưỡng được tính tự động từ nguyên liệu. imageUrl lấy từ POST /media/images.',
  })
  @ApiBody({
    type: CreateRecipeDto,
    examples: {
      day_du: { summary: 'Công thức đầy đủ', value: {
        title: 'Trứng chiên cà chua',
        servings: 2,
        readyInMinutes: 15,
        diets: ['vegetarian'],
        dishTypes: ['main course'],
        steps: ['Đánh tan trứng với chút muối.', 'Xào cà chua rồi đổ trứng vào, đảo đều.'],
        imageUrl: 'https://res.cloudinary.com/demo/image/upload/trung.jpg',
        ingredients: [
          { nameVi: 'Trứng gà', nameEn: 'egg', quantity: 3, unit: 'quả' },
          { nameVi: 'Cà chua', nameEn: 'tomato', quantity: 2, unit: 'quả' },
          { nameVi: 'Muối' },
        ],
      } },
    },
  })
  @ApiCreatedResponse({
    description: 'Công thức vừa tạo (rating { 0, 0 }, favoriteId null).',
    schema: ref('RecipeDetail'),
  })
  @ApiErrorResponse(
    400,
    'Dữ liệu không hợp lệ.',
    validationCase('Tên món là bắt buộc', 'Cần ít nhất 1 nguyên liệu'),
  )
  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateRecipeDto) {
    return this.recipesService.create(user.id, dto);
  }

  // GET /recipes/search?name=&ingredients=&diet=&maxReadyTime=&type=&limit=&cursor=
  @ApiOperation({
    summary: 'Tìm công thức theo tên và/hoặc nguyên liệu',
    description:
      'Gộp món cộng đồng (LOCAL) và Spoonacular. Phải có `name` hoặc `ingredients`. ' +
      'Spoonacular lỗi thì chỉ trả kết quả LOCAL (không báo lỗi). ' +
      'Trang sau (có `cursor`) chỉ lấy thêm món LOCAL.',
  })
  // SearchRecipeDto.ingredients bị ẩn khỏi tài liệu (xem chú thích ở DTO).
  @ApiQuery({
    name: 'ingredients',
    required: false,
    type: String,
    description:
      'Nguyên liệu, phân tách bằng dấu phẩy. Tối đa 20 nguyên liệu, mỗi nguyên liệu tối đa 100 ký tự; ' +
      'được trim, chuyển chữ thường và bỏ trùng. Bắt buộc có `name` hoặc `ingredients`.',
    example: 'trứng,cà chua',
  })
  @ApiOkResponse({ schema: ref('RecipeSearchResponse') })
  @ApiErrorResponse(
    400,
    'Thiếu điều kiện tìm hoặc query không hợp lệ.',
    {
      summary: 'Không có name lẫn ingredients',
      message: 'Vui lòng nhập tên món hoặc chọn ít nhất 1 nguyên liệu',
    },
    validationCase('limit tối đa là 20'),
  )
  @Get('search')
  search(@CurrentUser() user: AuthUser, @Query() query: SearchRecipeDto) {
    if (!query.name && query.ingredients.length === 0) {
      throw new BadRequestException(
        'Vui lòng nhập tên món hoặc chọn ít nhất 1 nguyên liệu',
      );
    }
    return this.aggregator.search(query, user.id);
  }

  // GET /recipes/popular?limit=5
  @ApiOperation({
    summary: 'Công thức phổ biến',
    description: 'Không phân trang (meta.nextCursor luôn null).',
  })
  @ApiOkResponse({ schema: ref('RecipeSearchResponse') })
  @ApiErrorResponse(400, 'limit không hợp lệ.', validationCase('limit tối đa là 20'))
  @Get('popular')
  popular(@CurrentUser() user: AuthUser, @Query() query: PopularRecipeDto) {
    return this.aggregator.popular(query.limit, user.id);
  }

  // GET /recipes/mine?cursor=&limit= — công thức mình đã đăng
  @ApiOperation({ summary: 'Công thức mình đã đăng', description: 'Mới nhất trước.' })
  @ApiOkResponse({ schema: ref('MyRecipePage') })
  @ApiErrorResponse(400, 'cursor/limit không hợp lệ.', validationCase('limit tối đa là 50'))
  @Get('mine')
  listMine(@CurrentUser() user: AuthUser, @Query() query: PaginationQueryDto) {
    return this.recipesService.listMine(user.id, query);
  }

  // GET /recipes/:id?source= — chi tiết công thức
  @ApiOperation({ summary: 'Chi tiết công thức' })
  @ApiParam({
    name: 'id',
    description: 'id công thức: số của LOCAL hoặc id Spoonacular.',
    example: '7',
  })
  @ApiOkResponse({ schema: ref('RecipeDetail') })
  @ApiErrorResponse(400, 'source không hợp lệ.', SOURCE_INVALID_CASE)
  @ApiErrorResponse(404, 'Không có công thức với id/source này.', RECIPE_NOT_FOUND_CASE)
  @ApiErrorResponse(
    503,
    'Chỉ với source = SPOONACULAR: chưa cấu hình hoặc không gọi được Spoonacular.',
    {
      summary: 'Spoonacular không khả dụng',
      message: 'Nguồn công thức mở rộng tạm thời không khả dụng, vui lòng thử lại sau',
    },
  )
  @Get(':id')
  getById(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query() query: RecipeDetailQueryDto,
  ) {
    return this.recipesService.getById(id, query.source, user.id);
  }

  // PATCH /recipes/:id. Chỉ nguồn LOCAL mới sửa được nên không có ?source=.
  @ApiOperation({
    summary: 'Sửa công thức của mình',
    description:
      'Chỉ gửi trường cần đổi. `ingredients` (nếu gửi) là toàn bộ danh sách mới. ' +
      'Dinh dưỡng chỉ tính lại khi nguyên liệu hoặc servings thay đổi. ' +
      'Gửi null cho readyInMinutes, imageUrl, videoUrl là xoá giá trị; null ở title, servings, steps, diets, dishTypes bị bỏ qua.',
  })
  @RECIPE_ID_PARAM
  @ApiBody({
    type: UpdateRecipeDto,
    examples: {
      doi_ten: { summary: 'Đổi tên và thời gian nấu', value: { title: 'Trứng chiên cà chua hành lá', readyInMinutes: 20 } },
    },
  })
  @ApiOkResponse({ description: 'Công thức sau khi sửa.', schema: ref('RecipeDetail') })
  @ApiErrorResponse(400, 'Dữ liệu không hợp lệ.', validationCase('Số khẩu phần phải từ 1 trở lên'))
  @ApiErrorResponse(403, 'Không phải tác giả.', NOT_OWNER_CASE)
  @ApiErrorResponse(404, 'Công thức không tồn tại.', RECIPE_NOT_FOUND_CASE)
  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateRecipeDto,
  ) {
    return this.recipesService.update(user.id, id, dto);
  }

  // DELETE /recipes/:id — xoá công thức của mình
  @ApiOperation({ summary: 'Xoá công thức của mình' })
  @RECIPE_ID_PARAM
  @ApiNoContentResponse({ description: 'Đã xoá.' })
  @ApiErrorResponse(403, 'Không phải tác giả.', NOT_OWNER_CASE)
  @ApiErrorResponse(404, 'Công thức không tồn tại.', RECIPE_NOT_FOUND_CASE)
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.recipesService.remove(user.id, id);
  }
}
