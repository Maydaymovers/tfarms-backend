import { Controller, Get, Header } from '@nestjs/common';
import { AGRI_ADMIN_HTML } from './agri-admin.html';

/** Static page with no data: it asks for an API key and calls the guarded routes. */
@Controller('agri-admin')
export class AgriPageController {
  @Get()
  @Header('content-type', 'text/html; charset=utf-8')
  @Header('cache-control', 'no-store')
  @Header('x-frame-options', 'DENY')
  @Header('content-security-policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'")
  page(): string {
    return AGRI_ADMIN_HTML;
  }
}
