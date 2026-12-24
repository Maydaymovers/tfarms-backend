import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { OrderStatus, PayoutStatus, Prisma, Rail, VendorStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { HotelScope } from '../auth/hotel-context';
import { PaypalService } from '../paypal/paypal.service';
import { PayoutsService } from '../payouts/payouts.service';
import { computeFee, netAmount } from '../payouts/fees';

@Injectable()
export class OrdersService {
  private readonly log = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly paypal: PaypalService,
    private readonly payouts: PayoutsService,
  ) {}

  /** Where PayPal sends the hotel back. Without a configured frontend, this service's own pages. */
  private get siteUrl() {
    const own = process.env.RAILWAY_PUBLIC_DOMAIN;
    return process.env.FRONTEND_ORIGIN || (own ? `https://${own}` : 'http://localhost:3000');
  }
  private get returnUrl() {
    return process.env.ORDER_RETURN_URL?.trim() || `${this.siteUrl}/payment-complete`;
  }
  private get cancelUrl() {
    return process.env.ORDER_CANCEL_URL?.trim() || `${this.siteUrl}/payment-cancelled`;
  }

  /** Creates the order and its PayPal checkout. The hotel is sent to approvalUrl to pay. */
  async create(
    dto: { vendorId: string; amount: string; hotelId?: string; note?: string },
    scope: HotelScope,
  ): Promise<{ order: Prisma.OrderGetPayload<object>; approvalUrl: string }> {
    const vendor = await this.prisma.vendor.findUnique({ where: { id: dto.vendorId } });
    const hotelId = scope.hotelId ?? vendor?.hotelId ?? dto.hotelId;
    if (!vendor || !hotelId) throw new NotFoundException(`Vendor ${dto.vendorId} not found`);
    if (vendor.hotelId !== hotelId) {
      throw new NotFoundException(`Vendor ${dto.vendorId} not found`);
    }
    if (vendor.status !== VendorStatus.ACTIVE) {
      throw new UnprocessableEntityException('Vendor must be ACTIVE to be paid');
    }
    if (!vendor.paypalEmail) {
      throw new UnprocessableEntityException('Vendor has no PayPal email on file');
    }
    const amount = new Prisma.Decimal(dto.amount);
    // Refuse up front an order whose payout could not be created after the hotel has paid.
    const rule = await this.prisma.feeSchedule.findUnique({ where: { rail: Rail.PAYPAL } });
    const fee = computeFee(amount, rule);
    if (fee.gte(amount)) {
      throw new BadRequestException(`Amount must be greater than the ${fee.toFixed(2)} fee`);
    }

    const order = await this.prisma.order.create({
      data: { hotelId, vendorId: vendor.id, amount, note: dto.note?.trim() || null },
    });
    const { paypalOrderId, approvalUrl } = await this.paypal.createCheckoutOrder({
      orderId: order.id,
      amount: amount.toFixed(2),
      currency: order.currency,
      returnUrl: `${this.returnUrl}?orderId=${order.id}`,
      cancelUrl: `${this.cancelUrl}?orderId=${order.id}`,
    });
    const updated = await this.prisma.order.update({ where: { id: order.id }, data: { paypalOrderId } });
    return { order: updated, approvalUrl };
  }

  /** Captures the approved checkout (called by the return page) and, once paid, creates the vendor payout. */
  async capture(id: string, scope: HotelScope) {
    const order = await this.findById(id, scope);
    if (!order.paypalOrderId) throw new ConflictException('Order has no PayPal checkout');
    if (order.status === OrderStatus.PAID || order.status === OrderStatus.COMPLETED) return order;
    const cap = await this.paypal.captureCheckoutOrder(order.paypalOrderId);
    if (cap.status === 'COMPLETED' && cap.captureId) {
      await this.markPaid(order.id, cap.captureId, cap.amount, cap.currency);
    } else {
      this.log.log(`Order ${id}: capture status ${cap.status}, not paid yet`);
    }
    return this.findById(id, scope);
  }

  /** Webhook CHECKOUT.ORDER.APPROVED: capture even if the hotel closed the browser before the return page. */
  async captureByPaypalOrder(paypalOrderId: string) {
    const order = await this.prisma.order.findUnique({ where: { paypalOrderId } });
    if (!order || order.status === OrderStatus.PAID || order.status === OrderStatus.COMPLETED) return;
    const cap = await this.paypal.captureCheckoutOrder(paypalOrderId);
    if (cap.status === 'COMPLETED' && cap.captureId) {
      await this.markPaid(order.id, cap.captureId, cap.amount, cap.currency);
    }
  }

  /**
   * The public return page. PayPal appends ?token=<its order id>; it must match this order, so knowing our
   * order id alone does nothing. Captures if still unpaid. The webhook may capture at the same moment, so a
   * failed capture is not an error: the stored status decides.
   */
  async confirmReturn(orderId: string, paypalOrderId: string): Promise<OrderStatus | null> {
    const find = () => this.prisma.order.findFirst({ where: { id: orderId, paypalOrderId } });
    const order = await find();
    if (!order) return null;
    if (order.status !== OrderStatus.PENDING_PAYMENT) return order.status;
    try {
      await this.captureByPaypalOrder(paypalOrderId);
    } catch (err) {
      this.log.warn(`Order ${orderId}: capture on return failed: ${(err as Error).message}`);
    }
    return (await find())?.status ?? null;
  }

  /**
   * Idempotent. Flips PENDING_PAYMENT to PAID (compare-and-set) and records the capture. No payout is created
   * here: the money is held until the order is marked COMPLETED. A captured amount that differs from the order
   * puts it in REVIEW.
   */
  async markPaid(orderId: string, captureId: string, amount?: string, currency?: string): Promise<void> {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) return;
    if (order.status === OrderStatus.REFUNDED || order.status === OrderStatus.REVIEW) return;
    if (amount !== undefined && (!new Prisma.Decimal(amount).eq(order.amount) || (currency && currency !== order.currency))) {
      await this.prisma.order.update({
        where: { id: orderId },
        data: { status: OrderStatus.REVIEW, paypalCaptureId: captureId, note: `Captured ${amount} ${currency ?? ''} does not match order` },
      });
      this.log.error(`Order ${orderId}: captured amount ${amount} differs from ${order.amount}`);
      return;
    }
    await this.prisma.order.updateMany({
      where: { id: orderId, status: OrderStatus.PENDING_PAYMENT },
      data: { status: OrderStatus.PAID, paypalCaptureId: captureId, paidAt: new Date() },
    });
  }

  /**
   * Marks a PAID order COMPLETED and creates the vendor payout. Idempotent: the payout key is order:<id>, and a
   * repeat call on a COMPLETED order without a payout (a failed first attempt) creates it. Before creating the
   * payout it checks that this order's money was really collected and that the vendor's order-funded balance
   * (collected minus payouts already committed) covers it.
   */
  async markCompleted(orderId: string, scope: HotelScope = {}) {
    const order = await this.findById(orderId, scope);
    if (order.status !== OrderStatus.PAID && order.status !== OrderStatus.COMPLETED) {
      throw new ConflictException(`Order is ${order.status}; only a PAID order can be completed`);
    }
    if (order.payoutId) {
      if (order.status === OrderStatus.PAID) {
        await this.prisma.order.updateMany({ where: { id: order.id, status: OrderStatus.PAID }, data: { status: OrderStatus.COMPLETED } });
      }
      return this.findById(orderId, scope);
    }
    if (!order.paypalCaptureId || !order.paidAt) {
      throw new UnprocessableEntityException('Order has no confirmed PayPal capture');
    }
    const balance = await this.vendorBalance(order.vendorId, order.hotelId);
    if (balance.lt(order.amount)) {
      throw new UnprocessableEntityException(
        `Vendor balance ${balance.toFixed(2)} does not cover this order (${order.amount.toFixed(2)})`,
      );
    }
    await this.prisma.order.updateMany({ where: { id: order.id, status: OrderStatus.PAID }, data: { status: OrderStatus.COMPLETED } });
    const payout = await this.payouts.create(
      order.vendorId,
      order.amount.toFixed(2),
      'PAYPAL',
      { hotelId: order.hotelId },
      `order:${order.id}`,
    );
    await this.prisma.order.updateMany({ where: { id: order.id, payoutId: null }, data: { payoutId: payout.id } });
    return this.findById(orderId, scope);
  }

  /** Money collected for a vendor's PAID/COMPLETED orders, minus payouts already created for those orders. */
  private async vendorBalance(vendorId: string, hotelId: string): Promise<Prisma.Decimal> {
    const orders = await this.prisma.order.findMany({
      where: { vendorId, hotelId, status: { in: [OrderStatus.PAID, OrderStatus.COMPLETED] } },
      include: { payout: true },
    });
    let balance = new Prisma.Decimal(0);
    for (const o of orders) {
      const live = o.payout && o.payout.status !== PayoutStatus.FAILED && o.payout.status !== PayoutStatus.REVERSED;
      if (!live) balance = balance.add(o.amount);
    }
    return balance;
  }

  /** Webhook PAYMENT.CAPTURE.REFUNDED / REVERSED: the hotel got its money back, so a payout not yet sent is cancelled. */
  async markRefunded(captureId?: string, orderId?: string): Promise<void> {
    const order = await this.prisma.order.findFirst({
      where: { OR: [...(captureId ? [{ paypalCaptureId: captureId }] : []), ...(orderId ? [{ id: orderId }] : [])] },
      include: { payout: true },
    });
    if (!order || order.status === OrderStatus.REFUNDED) return;
    await this.prisma.order.update({ where: { id: order.id }, data: { status: OrderStatus.REFUNDED } });
    if (order.payout?.status === PayoutStatus.PENDING) {
      await this.payouts.updateStatus(order.payout.id, 'FAILED', 'provider:paypal', {
        failureReason: 'Hotel payment was refunded',
        reason: 'Hotel payment was refunded',
      });
    } else if (order.payout && order.payout.status !== PayoutStatus.FAILED && order.payout.status !== PayoutStatus.REVERSED) {
      // The vendor may already have the money. Flag it so it shows in the summary instead of only in a log line.
      const note = `Hotel refunded after payout ${order.payout.id} was ${order.payout.status}: recover from the vendor`;
      await this.prisma.order.update({ where: { id: order.id }, data: { note } });
      this.log.error(`Order ${order.id}: ${note}`);
    }
  }

  findAll(scope: HotelScope) {
    return this.prisma.order.findMany({ where: { ...scope }, orderBy: { createdAt: 'desc' } });
  }

  async findById(id: string, scope: HotelScope) {
    const order = await this.prisma.order.findFirst({ where: { id, ...scope } });
    if (!order) throw new NotFoundException(`Order ${id} not found`);
    return order;
  }

  /** Money in, fees earned, and what vendors are still owed. */
  async summary(scope: HotelScope) {
    const orders = await this.prisma.order.findMany({ where: { ...scope }, include: { payout: true } });
    const z = () => new Prisma.Decimal(0);
    let collected = z(), fees = z(), owed = z(), paidOut = z();
    let pending = 0, review = 0, missingPayout = 0, awaitingCompletion = 0, refundsNeedingAction = 0;
    for (const o of orders) {
      if (o.status === OrderStatus.PENDING_PAYMENT) pending++;
      if (o.status === OrderStatus.REVIEW) review++;
      if (
        o.status === OrderStatus.REFUNDED &&
        o.payout &&
        (o.payout.status === PayoutStatus.PROCESSING || o.payout.status === PayoutStatus.COMPLETED)
      ) {
        refundsNeedingAction++;
      }
      if (o.status !== OrderStatus.PAID && o.status !== OrderStatus.COMPLETED) continue;
      collected = collected.add(o.amount);
      if (!o.payout) {
        if (o.status === OrderStatus.PAID) awaitingCompletion++;
        else missingPayout++;
        continue;
      }
      if (o.payout.status === PayoutStatus.FAILED || o.payout.status === PayoutStatus.REVERSED) continue;
      fees = fees.add(o.payout.feeAmount);
      if (o.payout.status === PayoutStatus.COMPLETED) paidOut = paidOut.add(netAmount(o.payout));
      else owed = owed.add(netAmount(o.payout));
    }
    return {
      collected: collected.toFixed(2),
      feesEarned: fees.toFixed(2),
      owedToVendors: owed.toFixed(2),
      paidToVendors: paidOut.toFixed(2),
      ordersAwaitingPayment: pending,
      ordersNeedingReview: review,
      ordersAwaitingCompletion: awaitingCompletion,
      completedOrdersMissingPayout: missingPayout,
      refundsNeedingAction,
    };
  }
}
