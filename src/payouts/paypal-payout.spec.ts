import { PayoutStatus, Prisma, Rail, VendorStatus } from '@prisma/client';
import { PayoutsService } from './payouts.service';
import { PaypalRejectedError } from '../paypal/paypal.service';

function setup(payoutOver: Record<string, unknown> = {}, vendorOver: Record<string, unknown> = {}) {
  const payout: any = {
    id: 'p1', hotelId: 'h1', vendorId: 'v1', amount: { toFixed: () => '12.50' }, currency: 'USD',
    rail: Rail.PAYPAL, status: PayoutStatus.PENDING, ...payoutOver,
  };
  const vendor = { id: 'v1', status: VendorStatus.ACTIVE, paypalEmail: 'v@example.com', ...vendorOver };
  const ledger: any[] = [];
  const prisma: any = {
    payout: {
      findFirst: jest.fn(async () => payout),
      findUnique: jest.fn(async () => payout),
      findUniqueOrThrow: jest.fn(async () => payout),
      update: jest.fn(async ({ data }: any) => Object.assign(payout, data)),
      updateMany: jest.fn(async ({ data }: any) => { Object.assign(payout, data); return { count: 1 }; }),
    },
    payoutStatusEvent: { create: jest.fn() },
    vendor: { findUnique: jest.fn(async () => vendor) },
    ledgerEntry: {
      findFirst: jest.fn(async ({ where }: any) => ledger.find((l) => l.type === where.type && l.payoutId === where.payoutId) ?? null),
      create: jest.fn(async ({ data }: any) => { ledger.push(data); }),
    },
  };
  prisma.$queryRaw = jest.fn(async () => []);
  prisma.$transaction = async (fn: any) => fn(prisma);
  const paypal: any = { isConfigured: () => true, sendPayout: jest.fn(async () => 'BATCH1') };
  const quickbooks: any = { recordPayout: jest.fn(async () => null) };
  return { svc: new PayoutsService(prisma, paypal, quickbooks), payout, paypal, ledger, quickbooks };
}

describe('PayPal payouts', () => {
  it('sends a pending payout and records the batch id', async () => {
    const { svc, payout, paypal } = setup();
    await svc.sendViaPaypal('p1', 'platform_admin');
    expect(paypal.sendPayout).toHaveBeenCalledWith({ payoutId: 'p1', amount: '12.50', currency: 'USD', receiverEmail: 'v@example.com' });
    expect(payout.status).toBe(PayoutStatus.PROCESSING);
    expect(payout.externalTransactionId).toBe('BATCH1');
  });

  it('refuses non-PayPal rails, inactive vendors and missing email', async () => {
    await expect(setup({ rail: Rail.ACH }).svc.sendViaPaypal('p1', 'x')).rejects.toThrow();
    await expect(setup({}, { status: VendorStatus.SUSPENDED }).svc.sendViaPaypal('p1', 'x')).rejects.toThrow();
    const noEmail = setup({}, { paypalEmail: null });
    await expect(noEmail.svc.sendViaPaypal('p1', 'x')).rejects.toThrow();
    expect(noEmail.paypal.sendPayout).not.toHaveBeenCalled();
  });

  it('sends a VENMO payout to the Venmo handle, not the PayPal email', async () => {
    const { svc, paypal } = setup({ rail: Rail.VENMO }, { venmoHandle: '@test-vendor' });
    await svc.sendViaPaypal('p1', 'x');
    expect(paypal.sendPayout).toHaveBeenCalledWith({ payoutId: 'p1', amount: '12.50', currency: 'USD', venmoHandle: '@test-vendor' });
  });

  it('refuses a VENMO payout when the vendor has no handle', async () => {
    const { svc, paypal } = setup({ rail: Rail.VENMO });
    await expect(svc.sendViaPaypal('p1', 'x')).rejects.toThrow('Venmo handle');
    expect(paypal.sendPayout).not.toHaveBeenCalled();
  });

  it('marks the payout FAILED when PayPal rejects it', async () => {
    const { svc, payout, paypal } = setup();
    paypal.sendPayout.mockRejectedValue(new PaypalRejectedError('INSUFFICIENT_FUNDS'));
    await expect(svc.sendViaPaypal('p1', 'x')).rejects.toThrow('rejected');
    expect(payout.status).toBe(PayoutStatus.FAILED);
  });

  it('leaves the payout PROCESSING when the outcome is unknown', async () => {
    const { svc, payout, paypal } = setup();
    paypal.sendPayout.mockRejectedValue(new Error('timeout'));
    await expect(svc.sendViaPaypal('p1', 'x')).rejects.toThrow('unknown');
    expect(payout.status).toBe(PayoutStatus.PROCESSING);
  });

  it('webhook completion posts one ledger debit, even when repeated', async () => {
    const { svc, payout, ledger, quickbooks } = setup({ status: PayoutStatus.PROCESSING });
    await svc.applyProviderOutcome('p1', 'COMPLETED', 'ok');
    await svc.applyProviderOutcome('p1', 'COMPLETED', 'ok');
    expect(payout.status).toBe(PayoutStatus.COMPLETED);
    expect(ledger).toHaveLength(1);
    expect(ledger[0].type).toBe('PAYOUT_DEBIT');
    expect(quickbooks.recordPayout).toHaveBeenCalledWith('p1');
  });

  it('completion with a fee posts the debit for the net and the fee entry together', async () => {
    const D = (v: string) => new Prisma.Decimal(v);
    const { svc, ledger } = setup({ status: PayoutStatus.PROCESSING, amount: D('100.00'), feeAmount: D('2.00') });
    await svc.applyProviderOutcome('p1', 'COMPLETED', 'ok');
    expect(ledger.map((l) => [l.type, l.amount.toFixed(2)])).toEqual([['PAYOUT_DEBIT', '98.00'], ['PAYOUT_FEE', '2.00']]);
  });

  it('a failed ledger write rolls back the whole posting', async () => {
    const D = (v: string) => new Prisma.Decimal(v);
    const { svc, ledger } = setup({ status: PayoutStatus.PROCESSING, amount: D('100.00'), feeAmount: D('2.00') });
    // emulate a real transaction: discard writes if the callback throws
    const orig = (svc as any).prisma.$transaction;
    (svc as any).prisma.$transaction = async (fn: any) => {
      const before = ledger.length;
      try { return await orig(fn); } catch (e) { ledger.length = before; throw e; }
    };
    let n = 0;
    const create = (svc as any).prisma.ledgerEntry.create;
    (svc as any).prisma.ledgerEntry.create = jest.fn(async (a: any) => { if (++n === 2) throw new Error('db'); return create(a); });
    await expect(svc.applyProviderOutcome('p1', 'COMPLETED', 'ok')).rejects.toThrow('db');
    expect(ledger).toHaveLength(0);
  });

  it('webhook return reverses a completed payout; late failure is ignored', async () => {
    const done = setup({ status: PayoutStatus.COMPLETED });
    await done.svc.applyProviderOutcome('p1', 'FAILED', 'late');
    expect(done.payout.status).toBe(PayoutStatus.COMPLETED);
    await done.svc.applyProviderOutcome('p1', 'REVERSED', 'returned');
    expect(done.payout.status).toBe(PayoutStatus.REVERSED);
    expect(done.ledger[0].type).toBe('PAYOUT_REVERSAL');
  });
});
