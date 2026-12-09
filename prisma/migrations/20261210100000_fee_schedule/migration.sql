ALTER TABLE "Payout" ADD COLUMN "feeAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;

CREATE TABLE "FeeSchedule" (
    "rail" "Rail" NOT NULL,
    "percentBps" INTEGER NOT NULL DEFAULT 200,
    "flatFee" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "minFee" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FeeSchedule_pkey" PRIMARY KEY ("rail")
);

-- Starting schedule: 2% with a 0.50 floor on every rail except MANUAL (no fee). Edit with PUT /payouts/fee-schedule/:rail.
INSERT INTO "FeeSchedule" ("rail", "percentBps", "flatFee", "minFee") VALUES
  ('paypal', 200, 0, 0.50),
  ('ach', 200, 0, 0.50),
  ('rtp', 200, 0, 0.50),
  ('wallet', 200, 0, 0.50),
  ('other', 200, 0, 0.50);
