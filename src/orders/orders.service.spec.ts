import { Prisma } from '@prisma/client';
import { OrdersService } from './orders.service';

const D = (v: string) => new Prisma.Decimal(v);

function setup(order: Record<string, unknown>, vendorOrders: Record<string, unknown>[] = []) {
  const state = { ...order } as Record<string, any>;
  const prisma = {
    order: {
      findUnique: jest.fn(async () => ({ ...state })),
      findFirst: jest.fn(async () => ({ ...state, payout: state.payout ?? null })),
      findMany: jest.fn(async () => vendorOrders),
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
  it('flips to PAID and creates NO payout', async () => {
    const { svc, payouts, state } = setup(base);
    await svc.markPaid('o1', 'cap1', '100.00', 'USD');
    await svc.markPaid('o1', 'cap1', '100.00', 'USD'); // webhook + return page
    expect(state.status).toBe('PAID');
    expect(state.paypalCaptureId).toBe('cap1');
    expect(payouts.create).not.toHaveBeenCalled();
  });

  it('puts a mismatched capture in REVIEW', async () => {
    const { svc, state } = setup(base);
    await svc.markPaid('o1', 'cap1', '90.00', 'USD');
    expect(state.status).toBe('REVIEW');
  });
});

describe('OrdersService.markCompleted', () => {
  const paid = { ...base, status: 'PAID', paypalCaptureId: 'cap1', paidAt: new Date() };

  it('creates one payout with the order-keyed idempotency key, and is safe to repeat', async () => {
    const { svc, payouts, state } = setup(paid, [paid]);
    await svc.markCompleted('o1');
    await svc.markCompleted('o1');
    expect(state.status).toBe('COMPLETED');
    expect(state.payoutId).toBe('po1');
    expect(payouts.create).toHaveBeenCalledTimes(1);
    expect(payouts.create).toHaveBeenCalledWith('v1', '100.00', 'PAYPAL', { hotelId: 'h1' }, 'order:o1');
  });

  it('refuses an order that is not PAID', async () => {
    for (const status of ['PENDING_PAYMENT', 'REVIEW', 'REFUNDED']) {
      const { svc, payouts } = setup({ ...paid, status }, [paid]);
      await expect(svc.markCompleted('o1')).rejects.toThrow('only a PAID order');
      expect(payouts.create).not.toHaveBeenCalled();
    }
  });

  it('refuses when there is no confirmed capture', async () => {
    const { svc, payouts } = setup({ ...paid, paypalCaptureId: null }, [paid]);
    await expect(svc.markCompleted('o1')).rejects.toThrow('no confirmed PayPal capture');
    expect(payouts.create).not.toHaveBeenCalled();
  });

  it('refuses when the vendor balance does not cover the order', async () => {
    // the vendor's only collected order is already covered by a live payout, so nothing is left
    const funded = { ...paid, id: 'o0', payout: { status: 'PENDING' } };
    const { svc, payouts, state } = setup(paid, [funded]);
    await expect(svc.markCompleted('o1')).rejects.toThrow('does not cover');
    expect(payouts.create).not.toHaveBeenCalled();
    expect(state.status).toBe('PAID');
  });

  it('retries a missing payout after a failed first attempt', async () => {
    const { svc, payouts, state } = setup(paid, [paid]);
    payouts.create.mockRejectedValueOnce(new Error('db down'));
    await expect(svc.markCompleted('o1')).rejects.toThrow('db down');
    expect(state.status).toBe('COMPLETED');
    await svc.markCompleted('o1');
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

describe('OrdersService.confirmReturn', () => {
  const svcFor = (order: Record<string, any> | null) => {
    const prisma = {
      order: {
        findFirst: jest.fn(async ({ where }: any) => (order && where.paypalOrderId === order.paypalOrderId ? { ...order } : null)),
        findUnique: jest.fn(async () => order && { ...order }),
        updateMany: jest.fn(async ({ data }: any) => Object.assign(order as object, data)),
      },
    };
    const paypal = { captureCheckoutOrder: jest.fn(async () => ({ status: 'COMPLETED', captureId: 'c1', amount: '100.00', currency: 'USD' })) };
    return { svc: new OrdersService(prisma as any, paypal as any, {} as any), paypal };
  };
  const pending = () => ({ ...base, paypalOrderId: 'PP1' });

  it('captures when the PayPal token matches', async () => {
    const { svc } = svcFor(pending());
    await expect(svc.confirmReturn('o1', 'PP1')).resolves.toBe('PAID');
  });

  it('does nothing when the token does not match', async () => {
    const { svc, paypal } = svcFor(pending());
    await expect(svc.confirmReturn('o1', 'other')).resolves.toBeNull();
    expect(paypal.captureCheckoutOrder).not.toHaveBeenCalled();
  });

  it('reports the stored status when capture fails', async () => {
    const { svc, paypal } = svcFor(pending());
    paypal.captureCheckoutOrder.mockRejectedValueOnce(new Error('not approved'));
    await expect(svc.confirmReturn('o1', 'PP1')).resolves.toBe('PENDING_PAYMENT');
  });
});
