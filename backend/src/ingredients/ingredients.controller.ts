import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ApiJwt } from '../common/swagger/api-error.decorators';
import { IngredientsService } from './ingredients.service';
import { IngredientAutocompleteQueryDto } from './dto/ingredient-autocomplete-query.dto';

@ApiTags('Ingredients')
@ApiJwt()
@Controller('ingredients')
export class IngredientsController {
  constructor(private readonly ingredientsService: IngredientsService) {}

  @Get('autocomplete')
  autocomplete(@Query() query: IngredientAutocompleteQueryDto) {
    return this.ingredientsService.autocomplete(query.q, query.limit);
  }
}
