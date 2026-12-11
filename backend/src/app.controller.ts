import { Controller, Get } from '@nestjs/common';
import { AppService } from './app.service';
import { Public } from './common/decorators/public.decorator';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  // Public để Render (và docker compose) dùng làm health check mà không cần JWT.
  @Public()
  @Get()
  getHello(): string {
    return this.appService.getHello();
  }
}
