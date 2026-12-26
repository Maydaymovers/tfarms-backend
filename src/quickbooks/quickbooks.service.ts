import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { Injectable, Logger, ServiceUnavailableException, BadGatewayException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { decryptToken, encryptToken } from './token-crypto';

const TOKEN_URL = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';
export const STATE_TTL_MS = 10 * 60_000;

/** Fixed set of failure reasons shown on the admin page. Nothing from Intuit is echoed to the browser. */
export type ConnectError = 'denied' | 'state' | 'params' | 'company' | 'client' | 'exchange' | 'server';

export class QuickbooksConnectError extends Error {
  constructor(readonly code: ConnectError) {
    super(`QuickBooks connection failed: ${code}`);
  }
}

const hash = (v: string): Buffer => createHash('sha256').update(v).digest();

@Injectable()
export class QuickbooksService {
  private readonly log = new Logger(QuickbooksService.name);

  /** Unused OAuth states and their expiry. In memory: the service runs one replica. */
  private readonly states = new Map<string, number>();
  private refreshing?: Promise<{ token: string; realmId: string }>;
  private needsReconnect = false;

  constructor(private readonly prisma: PrismaService) {}

  isConfigured(): boolean {
    return !!(process.env.QBO_CLIENT_ID && process.env.QBO_CLIENT_SECRET && process.env.QBO_BANK_ACCOUNT_ID);
  }

  private get apiBase(): string {
    return process.env.QBO_ENV === 'production'
      ? 'https://quickbooks.api.intuit.com'
      : 'https://sandbox-quickbooks.api.intuit.com';
  }

  private get redirectUri(): string {
    return process.env.QBO_REDIRECT_URI ?? '';
  }

  private basic(): string {
    return Buffer.from(`${process.env.QBO_CLIENT_ID}:${process.env.QBO_CLIENT_SECRET}`).toString('base64');
  }

  get redirectHost(): string {
    try {
      return new URL(this.redirectUri).host;
    } catch {
      return '';
    }
  }

  private missingVariables(): string[] {
    return ['QBO_CLIENT_ID', 'QBO_CLIENT_SECRET', 'QBO_REDIRECT_URI'].filter((n) => !process.env[n]);
  }

  /** URL that starts authorization. The state is random, single use and expires in 10 minutes. */
  authorize(): { url: string; state: string } {
    const missing = this.missingVariables();
    if (missing.length) throw new ServiceUnavailableException(`Not set on the server: ${missing.join(', ')}`);
    const now = Date.now();
    for (const [s, expires] of this.states) if (expires <= now) this.states.delete(s);
    const state = randomBytes(32).toString('hex');
    this.states.set(state, now + STATE_TTL_MS);
    const q = new URLSearchParams({
      client_id: process.env.QBO_CLIENT_ID as string,
      response_type: 'code',
      scope: 'com.intuit.quickbooks.accounting',
      redirect_uri: this.redirectUri,
      state,
    });
    return { url: `https://appcenter.intuit.com/connect/oauth2?${q}`, state };
  }

  /** The state must match the cookie of the browser that started the flow, and works once. */
  consumeState(state: unknown, cookieState: unknown): void {
    if (typeof state !== 'string' || typeof cookieState !== 'string' || !state) {
      throw new QuickbooksConnectError('state');
    }
    if (!timingSafeEqual(hash(state), hash(cookieState))) throw new QuickbooksConnectError('state');
    const expires = this.states.get(state);
    this.states.delete(state);
    if (!expires || expires <= Date.now()) throw new QuickbooksConnectError('state');
  }

  private tokenRequest(params: Record<string, string>): Promise<Response> {
    return fetch(TOKEN_URL, {
      method: 'POST',
      headers: { authorization: `Basic ${this.basic()}`, 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(params),
    });
  }

  /** The caller must have validated the state with consumeState first. */
  async exchangeCode(code: string, realmId: string): Promise<void> {
    if (!/^\d+$/.test(realmId)) throw new QuickbooksConnectError('params');
    if (process.env.QBO_REALM_ID && realmId !== process.env.QBO_REALM_ID) {
      throw new QuickbooksConnectError('company');
    }
    const res = await this.tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: this.redirectUri });
    if (!res.ok) {
      const error = await oauthError(res);
      this.log.error(`QuickBooks code exchange failed (${res.status} ${error})`);
      throw new QuickbooksConnectError(error === 'invalid_client' ? 'client' : 'exchange');
    }
    await this.storeTokens(realmId, (await res.json()) as TokenResponse);
    this.needsReconnect = false;
  }

  private tokenData(t: TokenResponse) {
    return {
      refreshToken: encryptToken(t.refresh_token),
      accessToken: encryptToken(t.access_token),
      expiresAt: new Date(Date.now() + t.expires_in * 1000),
    };
  }

  private async storeTokens(realmId: string, t: TokenResponse): Promise<void> {
    const data = { realmId, ...this.tokenData(t) };
    await this.prisma.quickbooksAuth.upsert({ where: { id: 'default' }, create: { id: 'default', ...data }, update: data });
  }

  /** Connection state for the admin page. Never includes tokens or the client secret. */
  async status() {
    const row = await this.prisma.quickbooksAuth.findUnique({ where: { id: 'default' } });
    return {
      connected: !!row && !this.needsReconnect,
      needsReconnect: !!row && this.needsReconnect,
      realmId: row?.realmId ?? null,
      environment: process.env.QBO_ENV === 'production' ? 'production' : 'sandbox',
      redirectUri: this.redirectUri || null,
      missing: this.missingVariables(),
    };
  }

  /** Read-only: fetches the connected company's profile. */
  async testConnection(): Promise<{ companyName: string; realmId: string }> {
    try {
      const { realmId } = await this.accessToken();
      const info = await this.api('GET', `/companyinfo/${realmId}`);
      return { companyName: info.CompanyInfo?.CompanyName ?? '(unnamed)', realmId };
    } catch (err) {
      const message = (err as Error).message;
      this.log.error(`QuickBooks connection test failed: ${message}`);
      throw new BadGatewayException(message);
    }
  }

  private async accessToken(force = false): Promise<{ token: string; realmId: string }> {
    const row = await this.prisma.quickbooksAuth.findUnique({ where: { id: 'default' } });
    if (!row) throw new Error('QuickBooks is not connected');
    if (!force && row.accessToken && row.expiresAt && row.expiresAt.getTime() > Date.now() + 60_000) {
      return { token: readToken(row.accessToken), realmId: row.realmId };
    }
    // One refresh at a time: Intuit rotates the refresh token, so parallel refreshes would race.
    this.refreshing ??= this.refresh(row.realmId, row.refreshToken).finally(() => (this.refreshing = undefined));
    return this.refreshing;
  }

  private async refresh(realmId: string, stored: string): Promise<{ token: string; realmId: string }> {
    const res = await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: readToken(stored) });
    if (!res.ok) {
      const error = await oauthError(res);
      if (error === 'invalid_grant') this.needsReconnect = true;
      const hint = error === 'invalid_client' ? 'check the client ID and secret on the server' : 'reconnect QuickBooks';
      throw new Error(`QuickBooks token refresh failed (${res.status} ${error}); ${hint}`);
    }
    const t = (await res.json()) as TokenResponse;
    // Only replace the token this refresh used, so a reconnect made meanwhile is not overwritten.
    await this.prisma.quickbooksAuth.updateMany({ where: { id: 'default', refreshToken: stored }, data: this.tokenData(t) });
    this.needsReconnect = false;
    return { token: t.access_token, realmId };
  }

  private async api(method: string, path: string, body?: unknown): Promise<any> {
    const send = async (force: boolean) => {
      const { token, realmId } = await this.accessToken(force);
      const sep = path.includes('?') ? '&' : '?';
      return fetch(`${this.apiBase}/v3/company/${realmId}${path}${sep}minorversion=70`, {
        method,
        headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'content-type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
    };
    let res = await send(false);
    // A 401 means the request was not processed, so one retry with a fresh token is safe.
    if (res.status === 401) res = await send(true);
    if (!res.ok) {
      const tid = res.headers?.get('intuit_tid');
      throw new Error(
        `QuickBooks ${method} ${path} failed (${res.status}${tid ? `, intuit_tid ${tid}` : ''}): ${(await res.text()).slice(0, 300)}`,
      );
    }
    return res.json();
  }

  /**
   * Records a completed payout as a BillPayment against the oldest open Bill of
   * the same vendor whose balance equals the payout amount. Never creates a Bill.
   * Best effort: returns null (and logs) when there is nothing safe to post, so
   * the payout itself is never affected. Idempotent per payout.
   */
  async recordPayout(payoutId: string): Promise<string | null> {
    try {
      if (!this.isConfigured()) return null;
      const payout = await this.prisma.payout.findUnique({ where: { id: payoutId } });
      if (!payout || payout.qboBillPaymentId) return payout?.qboBillPaymentId ?? null;
      const vendor = await this.prisma.vendor.findUnique({ where: { id: payout.vendorId } });
      if (!vendor?.qboVendorId) {
        this.log.warn(`Payout ${payoutId}: vendor has no qboVendorId, not recorded in QuickBooks`);
        return null;
      }
      const amount = payout.amount.toFixed(2);
      const q = encodeURIComponent(
        `select Id, Balance, TotalAmt from Bill where VendorRef = '${vendor.qboVendorId.replace(/[^0-9A-Za-z]/g, '')}' and Balance > '0' orderby TxnDate`,
      );
      const bills: { Id: string; Balance: number }[] = (await this.api('GET', `/query?query=${q}`)).QueryResponse?.Bill ?? [];
      const bill = bills.find((b) => b.Balance.toFixed(2) === amount);
      if (!bill) {
        this.log.warn(`Payout ${payoutId}: no open QuickBooks Bill of ${amount} for the vendor, not recorded`);
        return null;
      }
      const created = await this.api('POST', `/billpayment?requestid=${payout.id}`, {
        VendorRef: { value: vendor.qboVendorId },
        PayType: 'Check',
        CheckPayment: { BankAccountRef: { value: process.env.QBO_BANK_ACCOUNT_ID } },
        TotalAmt: Number(amount),
        PrivateNote: `PayPal payout ${payout.id}`,
        Line: [{ Amount: Number(amount), LinkedTxn: [{ TxnId: bill.Id, TxnType: 'Bill' }] }],
      });
      const id: string = created.BillPayment.Id;
      await this.prisma.payout.update({ where: { id: payoutId }, data: { qboBillPaymentId: id } });
      return id;
    } catch (err) {
      this.log.error(`Payout ${payoutId}: QuickBooks recording failed: ${(err as Error).message}`);
      return null;
    }
  }
}

function readToken(stored: string): string {
  try {
    return decryptToken(stored);
  } catch {
    throw new Error('Stored QuickBooks tokens cannot be read (was the client secret changed?); reconnect QuickBooks');
  }
}

async function oauthError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: unknown };
  return typeof body.error === 'string' ? body.error.slice(0, 60) : 'unknown_error';
}

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}
