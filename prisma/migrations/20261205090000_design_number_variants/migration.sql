ALTER TABLE "product_variants"
  ADD COLUMN "designNumber" INTEGER,
  ADD COLUMN "designImageUrl" TEXT;

CREATE UNIQUE INDEX "product_variants_productId_designNumber_key"
  ON "product_variants" ("productId", "designNumber");
