import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AgriAdminController } from './agri-admin.controller';
import { AgriPageController } from './agri-page.controller';
import { AgriController } from './agri.controller';
import { AgriService } from './agri.service';

@Module({
  imports: [AuthModule],
  controllers: [AgriController, AgriAdminController, AgriPageController],
  providers: [AgriService],
})
export class AgriModule {}
