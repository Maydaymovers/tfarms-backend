import {
  BadGatewayException, ConflictException, Injectable, Logger, NotFoundException,
  ServiceUnavailableException, UnauthorizedException, UnprocessableEntityException,
} from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';

const API = 'https://api.stripe.com/v1/checkout/sessions';

interface Session {
  id: string;
  status: 'open' | 'complete' | 'expired';
  url: string | null;
  payment_status?: string;
  metadata?: { rentalId?: string };
}

/** Only test keys are accepted: going live is a deliberate code change. */
export function testKey(): string {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) throw new ServiceUnavailableException('Stripe is not set up: STRIPE_SECRET_KEY is missing');
  if (!/^(sk|rk)_test_/.test(key)) {
    throw new ServiceUnavailableException('STRIPE_SECRET_KEY must be a test key (sk_test_...)');
  }
  return key;
}

/** Stripe-Signature check: HMAC-SHA256 of "timestamp.body", at most 5 minutes old. */
export function validSignature(raw: Buffer, header: string, secret: string, now = Date.now()): boolean {
  const parts = header.split(',').map((p) => p.split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  if (!t || !(Math.abs(now / 1000 - Number(t)) <= 300)) return false;
  const expected = createHmac('sha256', secret).update(`${t}.`).update(raw).digest();
  return parts.some(([k, v]) => {
    if (k !== 'v1' || !v) return false;
    const got = Buffer.from(v, 'hex');
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}

/**
 * Collects the first month's rent plus delivery for an approved quote, on a
 * Stripe Checkout page. It does not pay suppliers and does not bill later months.
 */
@Injectable()
export class AgriStripeService {
  private readonly log = new Logger(AgriStripeService.name);

  constructor(private readonly prisma: PrismaService) {}

  async paymentLink(quoteId: string): Promise<{ url: string }> {
    const key = testKey();
    const quote = await this.prisma.containerQuote.findUnique({
      where: { id: quoteId }, include: { request: true, rental: true },
    });
    if (!quote) throw new NotFoundException('Quote not found');
    if (quote.status !== 'APPROVED') throw new UnprocessableEntityException('Approve the quote first');

    const rental = quote.rental ?? await this.prisma.containerRental.upsert({
      where: { quoteId }, create: { quoteId }, update: {},
    });
    if (rental.status !== 'PENDING_PAYMENT') throw new ConflictException(`Rental is already ${rental.status}`);

    const previous = rental.stripeReference;
    if (previous && !previous.startsWith('failed:')) {
      const session = await this.call(key, `${API}/${previous}`);
      if (session.status === 'open' && session.url) return { url: session.url };
      if (session.status === 'complete') {
        throw new ConflictException('The customer already submitted payment; waiting for Stripe to confirm it');
      }
    }

    const domain = process.env.RAILWAY_PUBLIC_DOMAIN;
    const site = domain ? `https://${domain}` : 'http://localhost:3000';
    const body = new URLSearchParams({
      mode: 'payment',
      customer_email: quote.request.email,
      success_url: `${site}/api/agri/payment-complete`,
      cancel_url: `${site}/api/agri/payment-cancelled`,
      'metadata[rentalId]': rental.id,
    });
    const items = [
      ['Container rental, first month', quote.monthlyRate],
      ['Delivery', quote.deliveryFee],
    ] as const;
    items.filter(([, amount]) => amount.gt(0)).forEach(([name, amount], i) => {
      body.set(`line_items[${i}][quantity]`, '1');
      body.set(`line_items[${i}][price_data][currency]`, quote.currency.toLowerCase());
      body.set(`line_items[${i}][price_data][unit_amount]`, amount.mul(100).toFixed(0));
      body.set(`line_items[${i}][price_data][product_data][name]`, name);
    });
    // Same key for a double click, a new one once the previous session is dead.
    const session = await this.call(key, API, body, `agri-${rental.id}-${previous ?? 'first'}`);
    await this.prisma.containerRental.update({ where: { id: rental.id }, data: { stripeReference: session.id } });
    if (!session.url) throw new BadGatewayException('Stripe returned no payment page');
    return { url: session.url };
  }

  async webhook(raw: Buffer | undefined, signature: string | undefined): Promise<{ handled: boolean }> {
    const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
    if (!secret) throw new ServiceUnavailableException('STRIPE_WEBHOOK_SECRET is missing');
    if (!raw || !signature || !validSignature(raw, signature, secret)) {
      throw new UnauthorizedException('Invalid Stripe signature');
    }
    const event = JSON.parse(raw.toString('utf8')) as { type: string; data: { object: Session } };
    const session = event.data.object;
    const rentalId = session.metadata?.rentalId;
    // Other sales on the same Stripe account carry no rentalId.
    if (!rentalId) return { handled: false };
    const where = { id: rentalId, stripeReference: session.id, status: 'PENDING_PAYMENT' as const };

    // A bank payment completes checkout as "unpaid" and is confirmed days later.
    const paid =
      event.type === 'checkout.session.async_payment_succeeded' ||
      (event.type === 'checkout.session.completed' && session.payment_status === 'paid');
    if (paid) {
      await this.prisma.containerRental.updateMany({ where, data: { status: 'ACTIVE' } });
    } else if (event.type === 'checkout.session.async_payment_failed') {
      this.log.warn(`Rental ${rentalId}: bank payment failed`);
      await this.prisma.containerRental.updateMany({ where, data: { stripeReference: `failed:${session.id}` } });
    } else {
      return { handled: false };
    }
    return { handled: true };
  }

  private async call(key: string, url: string, body?: URLSearchParams, idempotencyKey?: string): Promise<Session> {
    const res = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: {
        authorization: `Bearer ${key}`,
        ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
      },
      body,
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json()) as Session & { error?: { message?: string } };
    if (!res.ok) throw new BadGatewayException(`Stripe: ${data.error?.message ?? res.status}`);
    return data;
  }
}
