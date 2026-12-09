-- Payout and LedgerEntry now reference Vendor; ledger rows can no longer be orphaned by deleting a payout.
-- The vendor foreign keys are NOT VALID: they are enforced for every new or changed row, but existing rows
-- (production has a test payout whose vendorId matches no Vendor) are not checked.
CREATE UNIQUE INDEX "Payout_externalTransactionId_key" ON "Payout"("externalTransactionId");

ALTER TABLE "LedgerEntry" DROP CONSTRAINT IF EXISTS "LedgerEntry_payoutId_fkey";
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "Payout"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "Payout" ADD CONSTRAINT "Payout_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
