import { Prisma } from '@prisma/client';
import { computeFee, netAmount } from './fees';

const D = (v: string) => new Prisma.Decimal(v);
const rule = { percentBps: 200, flatFee: '0', minFee: '0.50', active: true };

describe('computeFee', () => {
  it('charges 2% on a large payout', () => expect(computeFee(D('100.00'), rule).toFixed(2)).toBe('2.00'));
  it('applies the minimum on a small payout', () => expect(computeFee(D('10.00'), rule).toFixed(2)).toBe('0.50'));
  it('rounds half-up to cents', () => expect(computeFee(D('33.33'), { ...rule, minFee: '0' }).toFixed(2)).toBe('0.67'));
  it('adds the flat fee', () => expect(computeFee(D('100.00'), { ...rule, flatFee: '0.25' }).toFixed(2)).toBe('2.25'));
  it('is zero with no rule or an inactive rule', () => {
    expect(computeFee(D('100'), null).toFixed(2)).toBe('0.00');
    expect(computeFee(D('100'), { ...rule, active: false }).toFixed(2)).toBe('0.00');
  });
  it('netAmount subtracts the fee and tolerates legacy payouts', () => {
    expect(netAmount({ amount: D('100'), feeAmount: D('2') }).toFixed(2)).toBe('98.00');
    expect(netAmount({ amount: D('100') }).toFixed(2)).toBe('100.00');
  });
});
