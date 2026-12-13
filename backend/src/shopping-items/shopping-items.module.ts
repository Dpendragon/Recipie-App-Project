import { Module } from '@nestjs/common';
import { RecipesModule } from '../recipes/recipes.module';
import { ShoppingItemsController } from './shopping-items.controller';
import { ShoppingItemsService } from './shopping-items.service';

// PrismaModule là @Global và JwtAuthGuard đã đăng ký toàn cục ở AuthModule.
// RecipesModule cung cấp SpoonacularProvider để lấy nguyên liệu món SPOONACULAR.
@Module({
  imports: [RecipesModule],
  controllers: [ShoppingItemsController],
  providers: [ShoppingItemsService],
})
export class ShoppingItemsModule {}
