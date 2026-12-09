import { Body, Controller, Headers, HttpCode, Post, UnauthorizedException } from '@nestjs/common';
import { PayoutsService } from '../payouts/payouts.service';
import { OrdersService } from '../orders/orders.service';
import { PaypalService } from './paypal.service';

interface PaypalEvent {
  event_type?: string;
  resource?: {
    id?: string;
    links?: { rel: string; href: string }[];
    custom_id?: string; payout_item?: { sender_item_id?: string }; payout_item_id?: string; payout_batch_id?: string; errors?: { message?: string } };
}

/** Public endpoint: authenticated by PayPal's signature, not the API key. */
@Controller('paypal')
export class PaypalController {
  constructor(
    private readonly paypal: PaypalService,
    private readonly payouts: PayoutsService,
    private readonly orders: OrdersService,
  ) {}

  @Post('webhook')
  @HttpCode(200)
  async webhook(@Headers() headers: Record<string, string | string[] | undefined>, @Body() event: PaypalEvent) {
    if (!(await this.paypal.verifyWebhook(headers, event))) {
      throw new UnauthorizedException('Invalid PayPal webhook signature');
    }
    const r = event.resource;
    switch (event.event_type) {
      case 'CHECKOUT.ORDER.APPROVED':
        if (r?.id) await this.orders.captureByPaypalOrder(r.id);
        return { handled: true };
      case 'PAYMENT.CAPTURE.COMPLETED':
        if (r?.custom_id && r.id) {
          const amt = (r as { amount?: { value?: string; currency_code?: string } }).amount;
          await this.orders.markPaid(r.custom_id, r.id, amt?.value, amt?.currency_code);
        }
        return { handled: true };
      case 'PAYMENT.CAPTURE.REFUNDED':
      case 'PAYMENT.CAPTURE.REVERSED':
      {
        // REFUNDED: resource is the refund and the capture is its 'up' link. REVERSED: resource is the capture.
        const up = r?.links?.find((l) => l.rel === 'up')?.href.match(/\/captures\/([^/?]+)/)?.[1];
        const captureId = event.event_type === 'PAYMENT.CAPTURE.REVERSED' ? r?.id : up;
        if (captureId || r?.custom_id) await this.orders.markRefunded(captureId, r?.custom_id);
        return { handled: true };
      }
    }
    const payoutId = event.resource?.payout_item?.sender_item_id;
    if (!event.event_type || !payoutId) return { handled: false };
    const reason = event.resource?.errors?.message ?? event.event_type;
    switch (event.event_type) {
      case 'PAYMENT.PAYOUTS-ITEM.SUCCEEDED':
        await this.payouts.applyProviderOutcome(payoutId, 'COMPLETED', reason);
        break;
      case 'PAYMENT.PAYOUTS-ITEM.FAILED':
      case 'PAYMENT.PAYOUTS-ITEM.DENIED':
      case 'PAYMENT.PAYOUTS-ITEM.BLOCKED':
      case 'PAYMENT.PAYOUTS-ITEM.CANCELED':
        await this.payouts.applyProviderOutcome(payoutId, 'FAILED', reason);
        break;
      case 'PAYMENT.PAYOUTS-ITEM.RETURNED':
      case 'PAYMENT.PAYOUTS-ITEM.REFUNDED':
        await this.payouts.applyProviderOutcome(payoutId, 'REVERSED', reason);
        break;
      default:
        return { handled: false };
    }
    return { handled: true };
  }
}
