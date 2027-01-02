-- CreateEnum
CREATE TYPE "ContainerAvailability" AS ENUM ('AVAILABLE', 'LIMITED', 'UNAVAILABLE');

-- CreateEnum
CREATE TYPE "ContainerSupplierStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "ContainerRequestStatus" AS ENUM ('NEW', 'REVIEWING', 'QUOTED', 'APPROVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "ContainerQuoteStatus" AS ENUM ('DRAFT', 'SENT', 'APPROVED', 'DECLINED');

-- CreateEnum
CREATE TYPE "ContainerRentalStatus" AS ENUM ('PENDING_PAYMENT', 'ACTIVE', 'ENDED', 'CANCELLED');


-- CreateTable
CREATE TABLE "ContainerListing" (
    "id" TEXT NOT NULL,
    "wixItemId" TEXT,
    "name" TEXT NOT NULL,
    "containerType" TEXT NOT NULL,
    "lengthFt" INTEGER,
    "specifications" TEXT,
    "availability" "ContainerAvailability" NOT NULL DEFAULT 'AVAILABLE',
    "published" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContainerListing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContainerSupplier" (
    "id" TEXT NOT NULL,
    "businessName" TEXT NOT NULL,
    "contactName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "location" TEXT,
    "details" TEXT,
    "status" "ContainerSupplierStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContainerSupplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContainerRentalRequest" (
    "id" TEXT NOT NULL,
    "listingId" TEXT,
    "wixItemId" TEXT,
    "customerName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "location" TEXT NOT NULL,
    "startDate" DATE,
    "durationMonths" INTEGER,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "message" TEXT,
    "status" "ContainerRequestStatus" NOT NULL DEFAULT 'NEW',
    "supplierId" TEXT,
    "adminNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContainerRentalRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContainerQuote" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "monthlyRate" DECIMAL(12,2) NOT NULL,
    "deliveryFee" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "notes" TEXT,
    "status" "ContainerQuoteStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContainerQuote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContainerRental" (
    "id" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "status" "ContainerRentalStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "startDate" DATE,
    "endDate" DATE,
    "stripeReference" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContainerRental_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ContainerListing_wixItemId_key" ON "ContainerListing"("wixItemId");

-- CreateIndex
CREATE UNIQUE INDEX "ContainerSupplier_email_key" ON "ContainerSupplier"("email");

-- CreateIndex
CREATE INDEX "ContainerRentalRequest_status_createdAt_idx" ON "ContainerRentalRequest"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ContainerQuote_requestId_idx" ON "ContainerQuote"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "ContainerRental_quoteId_key" ON "ContainerRental"("quoteId");

-- AddForeignKey
ALTER TABLE "ContainerRentalRequest" ADD CONSTRAINT "ContainerRentalRequest_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "ContainerListing"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContainerRentalRequest" ADD CONSTRAINT "ContainerRentalRequest_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "ContainerSupplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContainerQuote" ADD CONSTRAINT "ContainerQuote_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "ContainerRentalRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContainerQuote" ADD CONSTRAINT "ContainerQuote_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "ContainerSupplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContainerRental" ADD CONSTRAINT "ContainerRental_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "ContainerQuote"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

