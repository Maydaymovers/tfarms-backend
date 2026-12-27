import { Injectable, ServiceUnavailableException } from '@nestjs/common';

export interface PaypalPayoutRequest {
  payoutId: string;
  amount: string;
  currency: string;
  /** Exactly one of receiverEmail (PayPal) or venmoHandle (Venmo). */
  receiverEmail?: string;
  venmoHandle?: string;
}

export class PaypalRejectedError extends Error {}

@Injectable()
export class PaypalService {
  private token: { value: string; expiresAt: number } | null = null;

  private get baseUrl(): string {
    return process.env.PAYPAL_ENV === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
  }

  /** Trimmed: a stray space or newline pasted into the variable makes PayPal answer invalid_client. */
  private get clientId(): string {
    return (process.env.PAYPAL_CLIENT_ID ?? '').trim();
  }

  private get clientSecret(): string {
    return (process.env.PAYPAL_CLIENT_SECRET ?? '').trim();
  }

  isConfigured(): boolean {
    return !!(this.clientId && this.clientSecret);
  }

  /** Non-secret facts about the configured pair, to spot swapped or padded values. */
  private credentialShape(): string {
    const f = (v: string | undefined) =>
      v === undefined ? 'unset' : `${v.length} chars, starts ${v.slice(0, 1) || '-'}, ${v !== v.trim() ? 'HAS leading/trailing whitespace' : 'no padding'}, ${/\s/.test(v.trim()) ? 'HAS inner whitespace' : 'no inner whitespace'}`;
    return `client id: ${f(process.env.PAYPAL_CLIENT_ID)}; secret: ${f(process.env.PAYPAL_CLIENT_SECRET)}`;
  }

  private async accessToken(): Promise<string> {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException('PayPal is not configured');
    }
    if (this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.value;
    const basic = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64');
    const res = await fetch(`${this.baseUrl}/v1/oauth2/token`, {
      method: 'POST',
      headers: { authorization: `Basic ${basic}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials',
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string; error_description?: string };
      throw new ServiceUnavailableException(
        `PayPal authentication failed (${res.status} ${err.error ?? ''} ${err.error_description ?? ''} on ${process.env.PAYPAL_ENV === 'live' ? 'live' : 'sandbox'}) - ${this.credentialShape()}`.replace(/\s+/g, ' '),
      );
    }
    const json = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 };
    return json.access_token;
  }


  /**
   * Creates a PayPal Checkout order (intent CAPTURE). Our order id is the PayPal-Request-Id, so a retry
   * returns the same PayPal order, and is stamped as custom_id so webhooks can find our order.
   */
  async createCheckoutOrder(req: {
    orderId: string;
    amount: string;
    currency: string;
    returnUrl: string;
    cancelUrl: string;
  }): Promise<{ paypalOrderId: string; approvalUrl: string }> {
    const token = await this.accessToken();
    const res = await fetch(`${this.baseUrl}/v2/checkout/orders`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'paypal-request-id': `order-create-${req.orderId}`,
      },
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [
          { reference_id: req.orderId, custom_id: req.orderId, amount: { currency_code: req.currency, value: req.amount } },
        ],
        payment_source: {
          paypal: { experience_context: { return_url: req.returnUrl, cancel_url: req.cancelUrl, user_action: 'PAY_NOW' } },
        },
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      id?: string;
      links?: { rel: string; href: string }[];
      message?: string;
    };
    const link = body.links?.find((l) => l.rel === 'payer-action' || l.rel === 'approve');
    if (!res.ok || !body.id || !link) {
      throw new ServiceUnavailableException(`PayPal could not create the checkout (${res.status} ${body.message ?? ''})`.trim());
    }
    return { paypalOrderId: body.id, approvalUrl: link.href };
  }

  /** Captures an approved checkout. Idempotent at PayPal: capturing twice returns the first capture. */
  async captureCheckoutOrder(paypalOrderId: string): Promise<{
    status: string;
    captureId?: string;
    amount?: string;
    currency?: string;
    customId?: string;
  }> {
    const token = await this.accessToken();
    const res = await fetch(`${this.baseUrl}/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}/capture`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'paypal-request-id': `order-capture-${paypalOrderId}`,
      },
      body: '{}',
    });
    const body = (await res.json().catch(() => ({}))) as {
      status?: string;
      message?: string;
      purchase_units?: {
        custom_id?: string;
        payments?: { captures?: { id: string; status: string; amount?: { value: string; currency_code: string } }[] };
      }[];
    };
    if (!res.ok) {
      throw new ServiceUnavailableException(`PayPal capture failed (${res.status} ${body.message ?? ''})`.trim());
    }
    const unit = body.purchase_units?.[0];
    const cap = unit?.payments?.captures?.[0];
    return {
      status: cap?.status ?? body.status ?? 'UNKNOWN',
      captureId: cap?.id,
      amount: cap?.amount?.value,
      currency: cap?.amount?.currency_code,
      customId: unit?.custom_id,
    };
  }

  /**
   * Sends one payout. sender_batch_id is the payout id, so PayPal rejects a
   * duplicate batch instead of paying twice if we retry. Returns the PayPal
   * payout_batch_id. Throws PaypalRejectedError when PayPal refuses the request
   * (nothing was sent); any other error means the outcome is unknown.
   */
  async sendPayout(req: PaypalPayoutRequest): Promise<string> {
    const token = await this.accessToken();
    const res = await fetch(`${this.baseUrl}/v1/payments/payouts`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        sender_batch_header: {
          sender_batch_id: req.payoutId,
          email_subject: 'You have a payment',
        },
        items: [
          {
            ...(req.venmoHandle
              ? { recipient_type: 'USER_HANDLE', receiver: req.venmoHandle, recipient_wallet: 'VENMO', note: 'TFarms payout' }
              : { recipient_type: 'EMAIL', receiver: req.receiverEmail }),
            amount: { value: req.amount, currency: req.currency },
            sender_item_id: req.payoutId,
          },
        ],
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      batch_header?: { payout_batch_id?: string };
      name?: string;
      message?: string;
    };
    if (res.status === 201 || res.status === 200) {
      const id = body.batch_header?.payout_batch_id;
      if (!id) throw new Error('PayPal response had no payout_batch_id');
      return id;
    }
    if (res.status >= 400 && res.status < 500 && res.status !== 429) {
      throw new PaypalRejectedError(`${body.name ?? res.status}: ${body.message ?? 'rejected'}`);
    }
    throw new Error(`PayPal error ${res.status}`);
  }

  /**
   * Reads a payout batch (GET /v1/payments/payouts/{id}) and returns each item's
   * sender_item_id (our payout id) with PayPal's transaction_status.
   */
  async getBatchItems(batchId: string): Promise<{ payoutId: string; status: string; reason?: string }[]> {
    const token = await this.accessToken();
    const res = await fetch(`${this.baseUrl}/v1/payments/payouts/${encodeURIComponent(batchId)}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error(`PayPal batch lookup failed: ${res.status}`);
    const body = (await res.json()) as {
      items?: { transaction_status?: string; payout_item?: { sender_item_id?: string }; errors?: { message?: string } }[];
    };
    return (body.items ?? [])
      .filter((i) => i.payout_item?.sender_item_id && i.transaction_status)
      .map((i) => ({ payoutId: i.payout_item!.sender_item_id!, status: i.transaction_status!, reason: i.errors?.message }));
  }

  /** Verifies a webhook with PayPal's verify-webhook-signature API. Fails closed. */
  async verifyWebhook(headers: Record<string, string | string[] | undefined>, event: unknown): Promise<boolean> {
    const webhookId = process.env.PAYPAL_WEBHOOK_ID?.trim();
    if (!webhookId || !this.isConfigured()) return false;
    const h = (name: string) => {
      const v = headers[name];
      return Array.isArray(v) ? v[0] : v;
    };
    try {
      const token = await this.accessToken();
      const res = await fetch(`${this.baseUrl}/v1/notifications/verify-webhook-signature`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          auth_algo: h('paypal-auth-algo'),
          cert_url: h('paypal-cert-url'),
          transmission_id: h('paypal-transmission-id'),
          transmission_sig: h('paypal-transmission-sig'),
          transmission_time: h('paypal-transmission-time'),
          webhook_id: webhookId,
          webhook_event: event,
        }),
      });
      if (!res.ok) return false;
      return ((await res.json()) as { verification_status?: string }).verification_status === 'SUCCESS';
    } catch {
      return false;
    }
  }
}
