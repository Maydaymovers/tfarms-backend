import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, RawBodyRequest, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { clientIp } from '../signup/signup.controller';
import { AgriStripeService } from './agri-stripe.service';
import { AgriService } from './agri.service';
import { IntakeKeyGuard } from './intake-key.guard';
import { RentalRequestDto, SupplierApplyDto } from './dto/agri.dto';

/** Public routes: no API key (rental requests can require a shared secret). Validated, rate limited, and they return no personal data. */
@Controller('api/agri')
export class AgriController {
  constructor(
    private readonly agri: AgriService,
    private readonly stripe: AgriStripeService,
  ) {}

  /** Public: authenticated by Stripe's signature. */
  @Post('stripe/webhook')
  @HttpCode(200)
  stripeWebhook(@Req() req: RawBodyRequest<Request>, @Headers('stripe-signature') signature?: string) {
    return this.stripe.webhook(req.rawBody, signature);
  }

  @Get('payment-complete')
  paymentComplete() {
    return 'Thank you. Your payment was submitted. Bank payments can take a few business days to confirm.';
  }

  @Get('payment-cancelled')
  paymentCancelled() {
    return 'Payment cancelled. Nothing was charged.';
  }

  @Get('containers')
  containers() {
    return this.agri.publicListings();
  }

  @Get('containers/:id')
  container(@Param('id', ParseUUIDPipe) id: string) {
    return this.agri.publicListing(id);
  }

  @Post('rental-requests')
  @UseGuards(IntakeKeyGuard)
  rentalRequest(@Body() body: RentalRequestDto, @Req() req: Request) {
    return this.agri.submitRequest(body, clientIp(req));
  }

  @Post('suppliers/apply')
  apply(@Body() body: SupplierApplyDto, @Req() req: Request) {
    return this.agri.applySupplier(body, clientIp(req));
  }
}
