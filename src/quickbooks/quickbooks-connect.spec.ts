import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AuthModule } from '../auth/auth.module';
import { PrismaService } from '../prisma/prisma.service';
import { QuickbooksController } from './quickbooks.controller';
import { QuickbooksService } from './quickbooks.service';
import { decryptToken } from './token-crypto';

describe('QuickBooks connection (HTTP, Intuit faked)', () => {
  let app: INestApplication;
  let base: string;
  let row: any;
  let intuit: jest.Mock;
  const realFetch = global.fetch;
  const key = { 'x-api-key': 'k' };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const tokens = (n: number) => json(200, { access_token: `access-${n}`, refresh_token: `refresh-${n}`, expires_in: 3600 });
  const get = (path: string, headers: Record<string, string> = key, method = 'GET') =>
    realFetch(base + path, { method, headers, redirect: 'manual' });

  beforeEach(async () => {
    row = null;
    const prisma = {
      quickbooksAuth: {
        findUnique: jest.fn(async () => row && { ...row }),
        upsert: jest.fn(async ({ create }: any) => (row = { ...create })),
        updateMany: jest.fn(async ({ where, data }: any) => {
          if (row?.refreshToken !== where.refreshToken) return { count: 0 };
          Object.assign(row, data);
          return { count: 1 };
        }),
      },
      hotelMember: { findUnique: jest.fn(async () => ({ id: 'm', hotelId: 'h', role: 'OWNER' })) },
    };
    const mod = await Test.createTestingModule({
      imports: [AuthModule],
      controllers: [QuickbooksController],
      providers: [QuickbooksService],
    })
      .useMocker((token) => (token === PrismaService ? prisma : undefined))
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();
    app = mod.createNestApplication();
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    process.env.API_KEYS = 'k';
    process.env.QBO_ENV = 'production';
    process.env.QBO_CLIENT_ID = 'id';
    process.env.QBO_CLIENT_SECRET = 'secret';
    process.env.QBO_REDIRECT_URI = `${base}/quickbooks/callback`;
    delete process.env.QBO_REALM_ID;
    intuit = jest.fn(async () => tokens(1));
    global.fetch = intuit as any;
  });

  afterEach(async () => {
    global.fetch = realFetch;
    await app.close();
  });

  async function start() {
    const res = await get('/quickbooks/connect-url');
    const cookie = res.headers.get('set-cookie') ?? '';
    const { url } = await res.json();
    return { url: new URL(url), cookie: cookie.split(';')[0], raw: cookie };
  }
  const callback = (state: string, cookie: string, extra = 'code=c&realmId=123') =>
    get(`/quickbooks/callback?${extra}&state=${state}`, { cookie });

  it('requires an admin for every management route', async () => {
    for (const [path, method] of [['connect-url', 'GET'], ['status', 'GET'], ['test', 'POST']]) {
      expect((await get(`/quickbooks/${path}`, {}, method)).status).toBe(401);
      expect((await get(`/quickbooks/${path}`, { ...key, 'x-wix-member-id': 'x' }, method)).status).toBe(403);
    }
  });

  it('connects, stores encrypted tokens and never returns them', async () => {
    const { url, cookie, raw } = await start();
    expect(url.origin + url.pathname).toBe('https://appcenter.intuit.com/connect/oauth2');
    expect(url.search).not.toContain('secret');
    expect(raw).toMatch(/HttpOnly/);
    expect(raw).toMatch(/Secure/);
    expect(raw).toMatch(/SameSite=Lax/);
    const res = await callback(url.searchParams.get('state')!, cookie);
    expect(res.headers.get('location')).toBe('/admin');
    expect(row.refreshToken).not.toContain('refresh-1');
    expect(decryptToken(row.refreshToken)).toBe('refresh-1');
    const body = await (await get('/quickbooks/status')).text();
    expect(JSON.parse(body).connected).toBe(true);
    expect(body).not.toMatch(/refresh-1|access-1|secret/);
  });

  it('rejects a missing cookie, a forged state and a replay without calling Intuit again', async () => {
    const a = await start();
    const state = a.url.searchParams.get('state')!;
    expect((await callback(state, '')).headers.get('location')).toBe('/admin?qbo_error=state');
    expect((await callback('forged', 'qbo_oauth_state=forged')).headers.get('location')).toBe('/admin?qbo_error=state');
    expect(intuit).not.toHaveBeenCalled();
    await callback(state, a.cookie);
    expect((await callback(state, a.cookie)).headers.get('location')).toBe('/admin?qbo_error=state');
    expect(intuit).toHaveBeenCalledTimes(1);
  });

  it('rejects an expired state', async () => {
    const a = await start();
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60_000);
    const res = await callback(a.url.searchParams.get('state')!, a.cookie);
    now.mockRestore();
    expect(res.headers.get('location')).toBe('/admin?qbo_error=state');
  });

  it('reports a cancelled authorization and a rejected client', async () => {
    let a = await start();
    let res = await callback(a.url.searchParams.get('state')!, a.cookie, 'error=access_denied');
    expect(res.headers.get('location')).toBe('/admin?qbo_error=denied');
    intuit.mockResolvedValueOnce(json(401, { error: 'invalid_client' }));
    a = await start();
    res = await callback(a.url.searchParams.get('state')!, a.cookie);
    expect(res.headers.get('location')).toBe('/admin?qbo_error=client');
  });

  it('refuses to start from a host that cannot receive the cookie', async () => {
    process.env.QBO_REDIRECT_URI = 'https://other.example/quickbooks/callback';
    const res = await get('/quickbooks/connect-url');
    expect(res.status).toBe(400);
    expect((await res.json()).message).toContain('https://other.example/admin');
  });

  async function connect() {
    const a = await start();
    await callback(a.url.searchParams.get('state')!, a.cookie);
    intuit.mockClear();
  }

  it('tests with one read-only GET against production', async () => {
    await connect();
    intuit.mockResolvedValueOnce(json(200, { CompanyInfo: { CompanyName: 'TFarms' } }));
    const res = await get('/quickbooks/test', key, 'POST');
    expect(await res.json()).toEqual({ companyName: 'TFarms', realmId: '123' });
    expect(intuit).toHaveBeenCalledTimes(1);
    expect(intuit.mock.calls[0][0]).toBe('https://quickbooks.api.intuit.com/v3/company/123/companyinfo/123?minorversion=70');
    expect(intuit.mock.calls[0][1].method).toBe('GET');
  });

  it('refreshes an expired token once for parallel requests and keeps the rotated one', async () => {
    await connect();
    row.expiresAt = new Date(0);
    intuit.mockImplementation(async (url: string) =>
      url.includes('tokens/bearer') ? tokens(2) : json(200, { CompanyInfo: { CompanyName: 'T' } }),
    );
    await Promise.all([get('/quickbooks/test', key, 'POST'), get('/quickbooks/test', key, 'POST')]);
    expect(intuit.mock.calls.filter(([u]) => u.includes('tokens/bearer'))).toHaveLength(1);
    expect(decryptToken(row.refreshToken)).toBe('refresh-2');
  });

  it('shows the error and asks to reconnect when the refresh token is dead', async () => {
    await connect();
    row.expiresAt = new Date(0);
    intuit.mockResolvedValueOnce(json(400, { error: 'invalid_grant' }));
    const res = await get('/quickbooks/test', key, 'POST');
    expect(res.status).toBe(502);
    expect((await res.json()).message).toContain('invalid_grant');
    const status = await (await get('/quickbooks/status')).json();
    expect(status).toMatchObject({ connected: false, needsReconnect: true });
  });
});
