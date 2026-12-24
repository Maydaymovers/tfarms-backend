import { Controller, Get, Header, Query } from '@nestjs/common';
import { OrderStatus } from '@prisma/client';
import { OrdersService } from './orders.service';

const page = (title: string, text: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>body{font:17px system-ui,sans-serif;margin:64px auto;max-width:420px;padding:0 20px;text-align:center;color:#111}h1{font-size:24px}</style>
</head><body><h1>${title}</h1><p>${text}</p></body></html>`;

/** Public pages a hotel lands on after PayPal. No API key; they show fixed text only. */
@Controller()
export class PaymentPagesController {
  constructor(private readonly orders: OrdersService) {}

  @Get('payment-complete')
  @Header('content-type', 'text/html; charset=utf-8')
  @Header('cache-control', 'no-store')
  @Header('referrer-policy', 'no-referrer')
  async complete(@Query('orderId') orderId?: unknown, @Query('token') token?: unknown): Promise<string> {
    const status =
      typeof orderId === 'string' && typeof token === 'string' && orderId && token
        ? await this.orders.confirmReturn(orderId, token)
        : null;
    if (status === OrderStatus.PAID || status === OrderStatus.COMPLETED) {
      return page('Payment received', 'Thank you. You can close this page.');
    }
    return page('Payment not confirmed yet', 'Please do not pay again. Contact TFarms and we will check it for you.');
  }

  @Get('payment-cancelled')
  @Header('content-type', 'text/html; charset=utf-8')
  cancelled(): string {
    return page('Payment cancelled', 'You have not been charged. Use your payment link to try again.');
  }
}
