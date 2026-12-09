import { Prisma } from '@prisma/client';

export interface FeeRule {
  percentBps: number;
  flatFee: Prisma.Decimal | string | number;
  minFee: Prisma.Decimal | string | number;
  active: boolean;
}

/** fee = max(amount * percentBps / 10000 + flatFee, minFee), rounded half-up to cents. No rule or an inactive rule: 0. */
export function computeFee(amount: Prisma.Decimal, rule: FeeRule | null | undefined): Prisma.Decimal {
  if (!rule || !rule.active) return new Prisma.Decimal(0);
  const pct = amount.mul(rule.percentBps).div(10000).add(rule.flatFee);
  const min = new Prisma.Decimal(rule.minFee);
  return (pct.gt(min) ? pct : min).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

/** What the vendor actually receives. */
export function netAmount(p: { amount: Prisma.Decimal; feeAmount?: Prisma.Decimal | null }): Prisma.Decimal {
  return p.feeAmount ? p.amount.sub(p.feeAmount) : p.amount;
}
