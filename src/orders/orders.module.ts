import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PayoutsModule } from '../payouts/payouts.module';
import { PrismaModule } from '../prisma/prisma.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { PaymentPagesController } from './payment-pages.controller';

@Module({
  imports: [PrismaModule, AuthModule, PayoutsModule],
  controllers: [OrdersController, PaymentPagesController],
  providers: [OrdersService],
  exports: [OrdersService],
})
export class OrdersModule {}
