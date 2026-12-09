import { Prisma } from '@prisma/client';
import { OrdersService } from './orders.service';

const D = (v: string) => new Prisma.Decimal(v);

function setup(order: Record<string, unknown>) {
  const state = { ...order } as Record<string, any>;
  const prisma = {
    order: {
      findUnique: jest.fn(async () => ({ ...state })),
      findFirst: jest.fn(async () => ({ ...state, payout: state.payout ?? null })),
      update: jest.fn(async ({ data }: any) => Object.assign(state, data)),
      updateMany: jest.fn(async ({ where, data }: any) => {
        if (where.status && state.status !== where.status) return { count: 0 };
        if ('payoutId' in where && where.payoutId === null && state.payoutId) return { count: 0 };
        Object.assign(state, data);
        return { count: 1 };
      }),
    },
  };
  const payouts = {
    create: jest.fn(async () => ({ id: 'po1' })),
    updateStatus: jest.fn(async () => ({})),
  };
  const svc = new OrdersService(prisma as any, {} as any, payouts as any);
  return { svc, prisma, payouts, state };
}

const base = { id: 'o1', hotelId: 'h1', vendorId: 'v1', amount: D('100.00'), currency: 'USD', status: 'PENDING_PAYMENT', payoutId: null };

describe('OrdersService.markPaid', () => {
  it('flips to PAID and creates exactly one payout with a stable idempotency key', async () => {
    const { svc, payouts, state } = setup(base);
    await svc.markPaid('o1', 'cap1', '100.00', 'USD');
    await svc.markPaid('o1', 'cap1', '100.00', 'USD'); // webhook + return page
    expect(state.status).toBe('PAID');
    expect(state.payoutId).toBe('po1');
    expect(payouts.create).toHaveBeenCalledTimes(1);
    expect(payouts.create).toHaveBeenCalledWith('v1', '100.00', 'PAYPAL', { hotelId: 'h1' }, 'order:o1');
  });

  it('puts a mismatched capture in REVIEW and creates no payout', async () => {
    const { svc, payouts, state } = setup(base);
    await svc.markPaid('o1', 'cap1', '90.00', 'USD');
    expect(state.status).toBe('REVIEW');
    expect(payouts.create).not.toHaveBeenCalled();
  });

  it('retries a missing payout on a later call', async () => {
    const { svc, payouts, state } = setup(base);
    payouts.create.mockRejectedValueOnce(new Error('db down'));
    await expect(svc.markPaid('o1', 'cap1', '100.00', 'USD')).rejects.toThrow('db down');
    expect(state.status).toBe('PAID');
    await svc.markPaid('o1', 'cap1', '100.00', 'USD');
    expect(state.payoutId).toBe('po1');
  });
});

describe('OrdersService.markRefunded', () => {
  it('cancels a payout that has not been sent', async () => {
    const { svc, payouts, state } = setup({ ...base, status: 'PAID', payout: { id: 'po1', status: 'PENDING' } });
    await svc.markRefunded('cap1');
    expect(state.status).toBe('REFUNDED');
    expect(payouts.updateStatus).toHaveBeenCalledWith('po1', 'FAILED', 'provider:paypal', expect.any(Object));
  });

  it('does not touch a payout already sent', async () => {
    const { svc, payouts } = setup({ ...base, status: 'PAID', payout: { id: 'po1', status: 'PROCESSING' } });
    await svc.markRefunded('cap1');
    expect(payouts.updateStatus).not.toHaveBeenCalled();
  });
});

describe('refund after the vendor was paid', () => {
  it('flags the order and keeps the payout untouched', async () => {
    const { svc, payouts, state } = setup({ ...base, status: 'PAID', payout: { id: 'po1', status: 'COMPLETED' } });
    await svc.markRefunded('cap1');
    expect(state.status).toBe('REFUNDED');
    expect(state.note).toContain('recover from the vendor');
    expect(payouts.updateStatus).not.toHaveBeenCalled();
  });
});
