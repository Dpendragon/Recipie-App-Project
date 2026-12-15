import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { RecipeSource } from '../../generated/prisma/enums';

export class RecipeDetailQueryDto {
  @ApiProperty({
    enum: RecipeSource,
    description: 'Nguồn của công thức: LOCAL (món cộng đồng) hoặc SPOONACULAR.',
    example: RecipeSource.LOCAL,
  })
  @IsEnum(RecipeSource, {
    message: 'Nguồn công thức phải là LOCAL hoặc SPOONACULAR',
  })
  source!: RecipeSource;
}
