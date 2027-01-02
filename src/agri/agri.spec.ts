import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ApiKeyGuard } from '../auth/api-key.guard';
import { AgriAdminController } from './agri-admin.controller';
import { Prisma } from '@prisma/client';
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
