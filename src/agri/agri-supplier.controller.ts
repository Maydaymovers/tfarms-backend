import { Controller, Get, Headers, Header, UseGuards } from '@nestjs/common';
import { AgriService } from './agri.service';
import { SupplierKeyGuard } from './supplier-key.guard';

/** A supplier's own records, read only, called by the Wix backend for a signed-in member. */
@Controller('api/agri/supplier')
@UseGuards(SupplierKeyGuard)
export class AgriSupplierController {
  constructor(private readonly agri: AgriService) {}

  @Get('me')
  @Header('cache-control', 'no-store')
  me(@Headers('x-wix-member-id') memberId?: string) {
    return this.agri.supplierProfile(memberId);
  }

  @Get('requests')
  @Header('cache-control', 'no-store')
  requests(@Headers('x-wix-member-id') memberId?: string) {
    return this.agri.supplierRequests(memberId);
  }
}
