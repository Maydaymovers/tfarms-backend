import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiKeyGuard } from '../auth/api-key.guard';
import { HotelAccessGuard, ServiceOnly } from '../auth/hotel-access.guard';
import { AgriStripeService } from './agri-stripe.service';
import { AgriService } from './agri.service';
import {
  CreateListingDto, CreateQuoteDto, UpdateListingDto, UpdateQuoteDto, UpdateRequestDto, UpdateSupplierDto,
} from './dto/agri.dto';

/** TFarms staff only: API key, and never on behalf of a hotel member. */
@Controller('api/agri/admin')
@UseGuards(ApiKeyGuard, HotelAccessGuard)
@ServiceOnly()
export class AgriAdminController {
  constructor(
    private readonly agri: AgriService,
    private readonly stripe: AgriStripeService,
  ) {}

  /** Returns a Stripe checkout page to send to the customer. Test mode only. */
  @Post('quotes/:id/payment-link')
  paymentLink(@Param('id', ParseUUIDPipe) id: string) {
    return this.stripe.paymentLink(id);
  }

  @Get('containers')
  containers() {
    return this.agri.allListings();
  }

  @Post('containers')
  createContainer(@Body() body: CreateListingDto) {
    return this.agri.createListing(body);
  }

  @Patch('containers/:id')
  updateContainer(@Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateListingDto) {
    return this.agri.updateListing(id, body);
  }

  @Get('rental-requests')
  requests() {
    return this.agri.requests();
  }

  @Patch('rental-requests/:id')
  updateRequest(@Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateRequestDto) {
    return this.agri.updateRequest(id, body);
  }

  @Get('suppliers')
  suppliers() {
    return this.agri.suppliers();
  }

  @Patch('suppliers/:id')
  updateSupplier(@Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateSupplierDto) {
    return this.agri.updateSupplier(id, body);
  }

  @Post('quotes')
  createQuote(@Body() body: CreateQuoteDto) {
    return this.agri.createQuote(body);
  }

  @Patch('quotes/:id')
  updateQuote(@Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateQuoteDto) {
    return this.agri.updateQuote(id, body);
  }
}
