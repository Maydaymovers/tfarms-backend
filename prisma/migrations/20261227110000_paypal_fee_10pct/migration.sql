-- PayPal Checkout costs 3.49% + 0.49, so the starting 2% / 0.50 fee lost money on each order.
-- Only replaces the untouched starting values. Change later with PUT /payouts/fee-schedule/paypal.
UPDATE "FeeSchedule"
SET "percentBps" = 1000, "minFee" = 2.00, "updatedAt" = CURRENT_TIMESTAMP
WHERE "rail" = 'paypal' AND "percentBps" = 200 AND "flatFee" = 0 AND "minFee" = 0.50;
