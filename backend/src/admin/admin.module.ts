import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

// PrismaModule là @Global nên không cần import ở đây.
@Module({
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
