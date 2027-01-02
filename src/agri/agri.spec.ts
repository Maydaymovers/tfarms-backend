import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ExecutionContext } from '@nestjs/common';
import { SupplierKeyGuard } from './supplier-key.guard';
import { IntakeKeyGuard } from './intake-key.guard';
import { ApiKeyGuard } from '../auth/api-key.guard';
import { AgriAdminController } from './agri-admin.controller';
import { Prisma } from '@prisma/client';
import { createHmac } from 'crypto';
import { testKey, validSignature } from './agri-stripe.service';
import { AgriService, quoteSplit } from './agri.service';
import { RentalRequestDto } from './dto/agri.dto';

const valid = { customerName: 'Test', email: 't@example.com', location: 'Boise, ID' };

describe('AgriInfrastructure', () => {
  it('guards every admin route with the API key', () => {
    expect(Reflect.getMetadata('__guards__', AgriAdminController)).toContain(ApiKeyGuard);
    expect(Reflect.getMetadata('hotel:service-only', AgriAdminController)).toBe(true);
  });

  it('validates a rental request', async () => {
    expect(await validate(plainToInstance(RentalRequestDto, { ...valid, phone: '', startDate: '' }))).toHaveLength(0);
    const bad = await validate(plainToInstance(RentalRequestDto, { ...valid, email: 'no', quantity: 0 }));
    expect(bad.map((e) => e.property).sort()).toEqual(['email', 'quantity']);
  });

  it('takes 10% of the monthly rate out of the supplier share', () => {
    const split = quoteSplit({ monthlyRate: new Prisma.Decimal('450'), takeRatePct: new Prisma.Decimal(10) });
    expect(split).toEqual({ tfarmsMonthly: '45.00', supplierMonthly: '405.00' });
  });

  it('refuses a live Stripe key', () => {
    process.env.STRIPE_SECRET_KEY = 'sk_live_x';
    expect(() => testKey()).toThrow('test key');
    delete process.env.STRIPE_SECRET_KEY;
    expect(() => testKey()).toThrow('missing');
  });

  it('accepts only a fresh, correctly signed Stripe webhook', () => {
    const raw = Buffer.from('{"a":1}');
    const now = 1_800_000_000_000;
    const t = now / 1000;
    const sig = createHmac('sha256', 'whsec').update(`${t}.{"a":1}`).digest('hex');
    expect(validSignature(raw, `t=${t},v1=${sig}`, 'whsec', now)).toBe(true);
    expect(validSignature(raw, `t=${t},v1=${sig}`, 'other', now)).toBe(false);
    expect(validSignature(raw, `t=${t},v1=${sig}`, 'whsec', now + 600_000)).toBe(false);
  });

  it('requires the intake key once it is configured', () => {
    const ctx = (headers: object) =>
      ({ switchToHttp: () => ({ getRequest: () => ({ headers }) }) }) as unknown as ExecutionContext;
    const guard = new IntakeKeyGuard();
    delete process.env.AGRI_INTAKE_KEY;
    expect(guard.canActivate(ctx({}))).toBe(true);
    process.env.AGRI_INTAKE_KEY = 'secret';
    expect(() => guard.canActivate(ctx({}))).toThrow('Invalid intake key');
    expect(() => guard.canActivate(ctx({ 'x-agri-intake-key': 'no' }))).toThrow('Invalid intake key');
    expect(guard.canActivate(ctx({ 'x-agri-intake-key': 'secret' }))).toBe(true);
    delete process.env.AGRI_INTAKE_KEY;
  });

  it('keeps supplier routes off without a key, and checks it', () => {
    const ctx = (headers: object) =>
      ({ switchToHttp: () => ({ getRequest: () => ({ headers }) }) }) as unknown as ExecutionContext;
    const guard = new SupplierKeyGuard();
    delete process.env.AGRI_SUPPLIER_KEY;
    expect(() => guard.canActivate(ctx({}))).toThrow('not set up');
    process.env.AGRI_SUPPLIER_KEY = 'secret';
    expect(() => guard.canActivate(ctx({ 'x-agri-supplier-key': 'no' }))).toThrow('Invalid supplier key');
    expect(guard.canActivate(ctx({ 'x-agri-supplier-key': 'secret' }))).toBe(true);
    delete process.env.AGRI_SUPPLIER_KEY;
  });

  it('stores nothing when the honeypot is filled', async () => {
    const service = new AgriService({} as never);
    await expect(service.submitRequest({ ...valid, website: 'spam' }, 'ip')).resolves.toEqual({ ok: true });
  });

  it('rate limits one address', async () => {
    const service = new AgriService({} as never);
    for (let i = 0; i < 30; i++) await service.applySupplier({ website: 'x' } as never, 'ip');
    await expect(service.applySupplier({ website: 'x' } as never, 'ip')).rejects.toMatchObject({ status: 429 });
  });
});
