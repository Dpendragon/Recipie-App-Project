import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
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
  SOURCE_INVALID_CASE,
} from '../common/swagger/api-error.decorators';
import { ref } from '../common/swagger/api-schemas';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
import { CreateFavoriteDto } from './dto/create-favorite.dto';
import { FavoritesService } from './favorites.service';

// req.user do JwtStrategy.validate() gán (users trừ passwordHash).
type AuthUser = { id: number };

@ApiTags('Favorites')
@ApiJwt()
@Controller('favorites')
export class FavoritesController {
  constructor(private readonly favoritesService: FavoritesService) {}

  // GET /favorites?cursor=&limit= — danh sách yêu thích
  @ApiOperation({ summary: 'Danh sách yêu thích', description: 'Mới lưu trước.' })
  @ApiOkResponse({ schema: ref('FavoritePage') })
  @ApiErrorResponse(400, 'cursor/limit không hợp lệ.', {
    summary: 'Dữ liệu không hợp lệ (ValidationPipe)',
    message: ['limit tối đa là 50'],
  })
  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: PaginationQueryDto) {
    return this.favoritesService.list(user.id, query);
  }

  // POST /favorites — lưu yêu thích
  @ApiOperation({
    summary: 'Lưu yêu thích',
    description:
      'Lưu lại món đã có trong danh sách không báo lỗi: trả 201 với mục cũ, giữ nguyên không đổi.',
  })
  @ApiBody({
    type: CreateFavoriteDto,
    examples: {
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
    },
  })
  @ApiCreatedResponse({ schema: ref('FavoriteItem') })
  @ApiErrorResponse(400, 'Dữ liệu không hợp lệ.', {
    summary: 'SPOONACULAR thiếu titleSnapshot',
    message: 'Thiếu tên công thức (titleSnapshot) cho nguồn SPOONACULAR',
  }, SOURCE_INVALID_CASE)
  @ApiErrorResponse(404, 'Món LOCAL không tồn tại.', RECIPE_NOT_FOUND_CASE)
  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateFavoriteDto) {
    return this.favoritesService.create(user.id, dto);
  }

  // DELETE /favorites/:id — bỏ lưu. :id là id của dòng favorites, không phải
  // recipe_id, nên ép kiểu số được ngay ở đây.
  @ApiOperation({
    summary: 'Bỏ lưu yêu thích',
    description:
      'id là `id` của mục yêu thích (FavoriteItem.id hoặc RecipeDetail.favoriteId), không phải recipeId. ' +
      'Luôn trả 204, kể cả khi id không tồn tại hoặc thuộc người khác (không xoá gì).',
  })
  @ApiParam({ name: 'id', type: 'integer', description: 'id của mục yêu thích.', example: 41 })
  @ApiNoContentResponse({ description: 'Đã xoá (hoặc không có gì để xoá).' })
  @ApiErrorResponse(400, 'id không phải số nguyên.', PARSE_INT_CASE)
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.favoritesService.remove(user.id, id);
  }
}
