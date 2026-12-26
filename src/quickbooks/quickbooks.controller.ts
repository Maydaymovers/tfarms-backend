import { BadRequestException, Controller, Get, HttpCode, Logger, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiKeyGuard } from '../auth/api-key.guard';
import { HotelAccessGuard, ServiceOnly } from '../auth/hotel-access.guard';
import { QuickbooksConnectError, QuickbooksService, STATE_TTL_MS } from './quickbooks.service';

const STATE_COOKIE = 'qbo_oauth_state';
const COOKIE_OPTIONS = { httpOnly: true, secure: true, sameSite: 'lax' as const, path: '/quickbooks/callback' };

interface CallbackRequest {
  headers: Record<string, string | undefined>;
}
interface CallbackResponse {
  cookie(name: string, value: string, options: object): void;
  clearCookie(name: string, options: object): void;
  setHeader(name: string, value: string): void;
  redirect(status: number, url: string): void;
}

function readCookie(header: string | undefined, name: string): string | undefined {
  return header
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

/** Connection management is for platform admins: API key, and no hotel member header. */
@Controller('quickbooks')
export class QuickbooksController {
  private readonly log = new Logger(QuickbooksController.name);

  constructor(private readonly qbo: QuickbooksService) {}

  /** Returns the Intuit authorization URL and binds its state to this browser with a cookie. */
  @Get('connect-url')
  @UseGuards(ApiKeyGuard, HotelAccessGuard)
  @ServiceOnly()
  connectUrl(@Req() req: CallbackRequest, @Res({ passthrough: true }) res: CallbackResponse) {
    const { url, state } = this.qbo.authorize();
    // The cookie only reaches the callback when both use the same host.
    if (req.headers.host !== this.qbo.redirectHost) {
      throw new BadRequestException(`Open https://${this.qbo.redirectHost}/admin to connect QuickBooks`);
    }
    res.cookie(STATE_COOKIE, state, { ...COOKIE_OPTIONS, maxAge: STATE_TTL_MS });
    return { url };
  }

  @Get('status')
  @UseGuards(ApiKeyGuard, HotelAccessGuard)
  @ServiceOnly()
  status() {
    return this.qbo.status();
  }

  /** Read-only request to QuickBooks. */
  @Post('test')
  @HttpCode(200)
  @UseGuards(ApiKeyGuard, HotelAccessGuard)
  @ServiceOnly()
  test() {
    return this.qbo.testConnection();
  }

  /** Public redirect target from Intuit, protected by the single-use state and its cookie. */
  @Get('callback')
  async callback(
    @Query('code') code: unknown,
    @Query('realmId') realmId: unknown,
    @Query('state') state: unknown,
    @Query('error') error: unknown,
    @Req() req: CallbackRequest,
    @Res() res: CallbackResponse,
  ): Promise<void> {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('referrer-policy', 'no-referrer');
    let target = '/admin';
    try {
      this.qbo.consumeState(state, readCookie(req.headers.cookie, STATE_COOKIE));
      if (error) throw new QuickbooksConnectError('denied');
      if (typeof code !== 'string' || typeof realmId !== 'string' || !code || !realmId) {
        throw new QuickbooksConnectError('params');
      }
      await this.qbo.exchangeCode(code, realmId);
    } catch (err) {
      const reason = err instanceof QuickbooksConnectError ? err.code : 'server';
      this.log.warn(`QuickBooks callback failed: ${reason === 'server' ? (err as Error).message : reason}`);
      target = `/admin?qbo_error=${reason}`;
    }
    res.clearCookie(STATE_COOKIE, COOKIE_OPTIONS);
    res.redirect(302, target);
  }
}
