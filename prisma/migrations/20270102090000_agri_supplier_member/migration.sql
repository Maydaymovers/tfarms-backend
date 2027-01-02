ALTER TABLE "ContainerSupplier" ADD COLUMN "wixMemberId" TEXT;

CREATE UNIQUE INDEX "ContainerSupplier_wixMemberId_key" ON "ContainerSupplier"("wixMemberId");
