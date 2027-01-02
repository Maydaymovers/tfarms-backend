import {
  ConflictException, HttpException, HttpStatus, Injectable, NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ContainerRequestStatus, ContainerSupplierStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RateLimiter } from '../signup/rate-limiter';
import {
  CreateListingDto, CreateQuoteDto, RentalRequestDto, SupplierApplyDto, UpdateListingDto,
  UpdateQuoteDto, UpdateRequestDto, UpdateSupplierDto,
} from './dto/agri.dto';

const publicListing = {
  id: true, wixItemId: true, name: true, containerType: true, lengthFt: true,
  specifications: true, availability: true,
} satisfies Prisma.ContainerListingSelect;

/**
 * TFarms' cut comes out of the monthly rent, so the customer pays the quoted rate.
 * The delivery fee passes to the supplier in full.
 */
export function quoteSplit(quote: { monthlyRate: Prisma.Decimal; takeRatePct: Prisma.Decimal }) {
  const tfarmsMonthly = quote.monthlyRate.mul(quote.takeRatePct).div(100).toDecimalPlaces(2);
  return {
    tfarmsMonthly: tfarmsMonthly.toFixed(2),
    supplierMonthly: quote.monthlyRate.minus(tfarmsMonthly).toFixed(2),
  };
}

@Injectable()
export class AgriService {
  // Wix backend code calls from Wix's own servers, so many customers can share
  // one address: the per-address limit is deliberately not tiny.
  private readonly perIp = new RateLimiter(30, 60 * 60 * 1000);
  private readonly global = new RateLimiter(200, 60 * 60 * 1000);

  constructor(private readonly prisma: PrismaService) {}

  private limit(ip: string): void {
    if (!this.perIp.allow(ip) || !this.global.allow('all')) {
      throw new HttpException('Too many submissions. Please try again later.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  publicListings() {
    return this.prisma.containerListing.findMany({
      where: { published: true }, select: publicListing, orderBy: { createdAt: 'asc' },
    });
  }

  async publicListing(id: string) {
    const listing = await this.prisma.containerListing.findFirst({
      where: { id, published: true }, select: publicListing,
    });
    if (!listing) throw new NotFoundException('Container not found');
    return listing;
  }

  async submitRequest(dto: RentalRequestDto, ip: string): Promise<{ ok: true; reference?: string }> {
    this.limit(ip);
    if (dto.website?.trim()) return { ok: true };
    const { website, listingId, startDate, ...data } = dto;

    // An unknown listing must not lose the inquiry: keep it without the link.
    const listing = listingId || data.wixItemId
      ? await this.prisma.containerListing.findFirst({
          where: listingId ? { id: listingId } : { wixItemId: data.wixItemId },
          select: { id: true },
        })
      : null;

    // A double-clicked form returns the first submission.
    const repeat = await this.prisma.containerRentalRequest.findFirst({
      where: {
        email: data.email,
        listingId: listing?.id ?? null,
        wixItemId: data.wixItemId ?? null,
        location: data.location,
        message: data.message ?? null,
        createdAt: { gt: new Date(Date.now() - 10 * 60 * 1000) },
      },
      select: { id: true },
    });
    if (repeat) return { ok: true, reference: repeat.id };

    const created = await this.prisma.containerRentalRequest.create({
      data: { ...data, listingId: listing?.id, startDate: startDate ? new Date(startDate.slice(0, 10)) : undefined },
      select: { id: true },
    });
    return { ok: true, reference: created.id };
  }

  /** Answers the same for a new and an existing email, and never edits an existing supplier. */
  async applySupplier(dto: SupplierApplyDto, ip: string): Promise<{ ok: true }> {
    this.limit(ip);
    if (dto.website?.trim()) return { ok: true };
    const { website, email, ...data } = dto;
    await this.prisma.containerSupplier.createMany({
      data: [{ ...data, email: email.toLowerCase() }], skipDuplicates: true,
    });
    return { ok: true };
  }

  allListings() {
    return this.prisma.containerListing.findMany({ orderBy: { createdAt: 'asc' } });
  }

  async createListing(dto: CreateListingDto) {
    return this.unique(() => this.prisma.containerListing.create({ data: dto }));
  }

  async updateListing(id: string, dto: UpdateListingDto) {
    await this.found(this.prisma.containerListing.findUnique({ where: { id } }), 'Container');
    return this.unique(() => this.prisma.containerListing.update({ where: { id }, data: dto }));
  }

  async requests() {
    const rows = await this.prisma.containerRentalRequest.findMany({
      orderBy: { createdAt: 'desc' },
      take: 500,
      include: {
        listing: { select: { name: true } },
        supplier: { select: { businessName: true } },
        quotes: { orderBy: { createdAt: 'asc' }, include: { rental: { select: { status: true } } } },
      },
    });
    return rows.map((r) => ({ ...r, quotes: r.quotes.map((q) => ({ ...q, ...quoteSplit(q) })) }));
  }

  suppliers() {
    return this.prisma.containerSupplier.findMany({ orderBy: { createdAt: 'desc' }, take: 500 });
  }

  async updateSupplier(id: string, dto: UpdateSupplierDto) {
    await this.found(this.prisma.containerSupplier.findUnique({ where: { id } }), 'Supplier');
    return this.unique(
      () => this.prisma.containerSupplier.update({
        where: { id },
        data: { status: dto.status, wixMemberId: dto.wixMemberId === '' ? null : dto.wixMemberId },
      }),
      'Another supplier already uses that Wix member ID',
    );
  }

  async supplierProfile(memberId: string | undefined) {
    const { businessName, status } = await this.supplierOf(memberId);
    return { businessName, status };
  }

  /**
   * Only requests currently assigned to this supplier, and only their own quotes.
   * Staff notes are never included.
   */
  async supplierRequests(memberId: string | undefined) {
    const supplier = await this.supplierOf(memberId);
    if (supplier.status !== ContainerSupplierStatus.VERIFIED) return [];
    const rows = await this.prisma.containerRentalRequest.findMany({
      where: { supplierId: supplier.id, status: { not: ContainerRequestStatus.CLOSED } },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: {
        id: true, status: true, customerName: true, email: true, phone: true, location: true,
        startDate: true, durationMonths: true, quantity: true, message: true, createdAt: true,
        listing: { select: { name: true } },
        quotes: {
          where: { supplierId: supplier.id },
          orderBy: { createdAt: 'asc' },
          select: {
            monthlyRate: true, deliveryFee: true, currency: true, takeRatePct: true,
            status: true, rental: { select: { status: true } },
          },
        },
      },
    });
    return rows.map((r) => ({ ...r, quotes: r.quotes.map((q) => ({ ...q, ...quoteSplit(q) })) }));
  }

  private async supplierOf(memberId: string | undefined) {
    const wixMemberId = memberId?.trim();
    // An empty value must never reach the query, where it could match loosely.
    const supplier = wixMemberId
      ? await this.prisma.containerSupplier.findUnique({ where: { wixMemberId } })
      : null;
    if (!supplier) throw new NotFoundException('No supplier is linked to this account');
    return supplier;
  }

  async updateRequest(id: string, dto: UpdateRequestDto) {
    await this.found(this.prisma.containerRentalRequest.findUnique({ where: { id } }), 'Rental request');
    if (dto.supplierId) await this.verifiedSupplier(dto.supplierId);
    return this.prisma.containerRentalRequest.update({
      where: { id },
      data: { status: dto.status, supplierId: dto.supplierId, adminNotes: dto.adminNotes },
    });
  }

  async createQuote(dto: CreateQuoteDto) {
    const request = await this.found(
      this.prisma.containerRentalRequest.findUnique({ where: { id: dto.requestId } }), 'Rental request',
    );
    if (request.status === ContainerRequestStatus.APPROVED || request.status === ContainerRequestStatus.CLOSED) {
      throw new UnprocessableEntityException(`Request is ${request.status}; it cannot be quoted`);
    }
    await this.verifiedSupplier(dto.supplierId);
    const [quote] = await this.prisma.$transaction([
      this.prisma.containerQuote.create({ data: dto }),
      this.prisma.containerRentalRequest.update({
        where: { id: dto.requestId },
        data: { status: ContainerRequestStatus.QUOTED, supplierId: dto.supplierId },
      }),
    ]);
    return { ...quote, ...quoteSplit(quote) };
  }

  /** Records the customer's answer. No charge and no rental is created here. */
  async updateQuote(id: string, dto: UpdateQuoteDto) {
    const quote = await this.found(
      this.prisma.containerQuote.findUnique({ where: { id }, include: { rental: true } }), 'Quote',
    );
    if (quote.rental) throw new ConflictException('A payment was started for this quote; it can no longer change');
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.containerQuote.update({ where: { id }, data: { status: dto.status } });
      if (dto.status === 'APPROVED') {
        await tx.containerRentalRequest.update({
          where: { id: quote.requestId },
          data: { status: ContainerRequestStatus.APPROVED, supplierId: quote.supplierId },
        });
      }
      return updated;
    });
  }

  private async found<T>(query: PromiseLike<T | null>, what: string): Promise<T> {
    const row = await query;
    if (!row) throw new NotFoundException(`${what} not found`);
    return row;
  }

  private async verifiedSupplier(id: string): Promise<void> {
    const supplier = await this.found(this.prisma.containerSupplier.findUnique({ where: { id } }), 'Supplier');
    if (supplier.status !== ContainerSupplierStatus.VERIFIED) {
      throw new UnprocessableEntityException('Supplier must be VERIFIED first');
    }
  }

  private async unique<T>(write: () => Promise<T>, taken = 'Another container already uses that Wix item ID'): Promise<T> {
    try {
      return await write();
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(taken);
      }
      throw err;
    }
  }
}
