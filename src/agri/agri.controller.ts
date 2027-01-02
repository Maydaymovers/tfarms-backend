import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { clientIp } from '../signup/signup.controller';
import { AgriService } from './agri.service';
import { RentalRequestDto, SupplierApplyDto } from './dto/agri.dto';

/** Public routes: no API key. Validated, rate limited, and they return no personal data. */
@Controller('api/agri')
export class AgriController {
  constructor(private readonly agri: AgriService) {}

  @Get('containers')
  containers() {
    return this.agri.publicListings();
  }

  @Get('containers/:id')
  container(@Param('id', ParseUUIDPipe) id: string) {
    return this.agri.publicListing(id);
  }

  @Post('rental-requests')
  rentalRequest(@Body() body: RentalRequestDto, @Req() req: Request) {
    return this.agri.submitRequest(body, clientIp(req));
  }

  @Post('suppliers/apply')
  apply(@Body() body: SupplierApplyDto, @Req() req: Request) {
    return this.agri.applySupplier(body, clientIp(req));
  }
}
