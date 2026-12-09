import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { HotelRole } from '@prisma/client';
import { ApiKeyGuard } from '../auth/api-key.guard';
import { CurrentHotel, HotelAccessGuard, Roles } from '../auth/hotel-access.guard';
import { HotelContext, scopeOf } from '../auth/hotel-context';
import { CreateOrderDto } from './dto/create-order.dto';
import { OrdersService } from './orders.service';

@Controller('orders')
@UseGuards(ApiKeyGuard, HotelAccessGuard)
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  findAll(@CurrentHotel() hotel: HotelContext | null) {
    return this.orders.findAll(scopeOf(hotel));
  }

  @Get('summary')
  summary(@CurrentHotel() hotel: HotelContext | null) {
    return this.orders.summary(scopeOf(hotel));
  }

  @Get(':id')
  findById(@Param('id') id: string, @CurrentHotel() hotel: HotelContext | null) {
    return this.orders.findById(id, scopeOf(hotel));
  }

  /** Returns { order, approvalUrl }: send the hotel to approvalUrl to pay. */
  @Post()
  @Roles(HotelRole.OWNER, HotelRole.MANAGER)
  create(@Body() body: CreateOrderDto, @CurrentHotel() hotel: HotelContext | null) {
    return this.orders.create({ ...body, hotelId: hotel ? undefined : body.hotelId }, scopeOf(hotel));
  }

  /** Call from the return page after PayPal redirects back. Safe to repeat. */
  @Post(':id/capture')
  @Roles(HotelRole.OWNER, HotelRole.MANAGER)
  capture(@Param('id') id: string, @CurrentHotel() hotel: HotelContext | null) {
    return this.orders.capture(id, scopeOf(hotel));
  }

  /** Releases the vendor payout: the order must be PAID. Creates a PENDING payout; sending it stays a separate step. */
  @Post(':id/complete')
  @Roles(HotelRole.OWNER, HotelRole.MANAGER)
  complete(@Param('id') id: string, @CurrentHotel() hotel: HotelContext | null) {
    return this.orders.markCompleted(id, scopeOf(hotel));
  }
}
