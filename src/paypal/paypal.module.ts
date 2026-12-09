import { Module } from '@nestjs/common';
import { PayoutsModule } from '../payouts/payouts.module';
import { OrdersModule } from '../orders/orders.module';
import { PaypalController } from './paypal.controller';

@Module({
  imports: [PayoutsModule, OrdersModule],
  controllers: [PaypalController],
})
export class PaypalModule {}
