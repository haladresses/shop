import { z } from "zod";

export const productVariantColorPartSchema = z.object({
  part: z.string().min(1),
  color: z.string().min(1),
  colorHex: z.string().optional(),
});

export const productVariantSchema = z.object({
  // Existing variant id when editing — the variant is updated in place so its
  // stock ledger, order lines and purchase-order lines stay attached to it.
  id: z.string().min(1).optional(),
  designNumber: z.number().int().positive().max(2147483647).optional(),
  designImageUrl: z.string().min(1).optional(),
  color: z.string().optional(),
  colorHex: z.string().optional(),
  // Per-region breakdown for a variant that is itself multi-color, e.g.
  // [{ part: "Sleeves", color: "Yellow" }, { part: "Body", color: "Blue" }].
  colorParts: z.array(productVariantColorPartSchema).optional(),
  size: z.string().optional(),
  sku: z.string().optional(),
  // The item's own code, typed by the admin and rendered as a scannable
  // barcode — not auto-generated.
  barcode: z.string().optional(),
  priceAdjustment: z.number().default(0),
  isActive: z.boolean().default(true),
  stock: z.number().int().min(0).default(0),
  // The stock figure the form was loaded with. When editing, only the change
  // (stock − stockBase) is booked as a stock adjustment, so sales made while
  // the form was open aren't undone.
  stockBase: z.number().int().min(0).optional(),
});

export const productImageSchema = z.object({
  url: z.string().min(1),
  isPrimary: z.boolean().default(false),
  sortOrder: z.number().int().default(0),
  color: z.string().optional(),
});

/** A specification that only this product has (not defined on its category). */
export const productCustomSpecSchema = z.object({
  labelEn: z.string().trim().max(120).default(""),
  labelAr: z.string().trim().max(120).default(""),
  valueEn: z.string().trim().max(500).default(""),
  valueAr: z.string().trim().max(500).default(""),
});

// Field definitions WITHOUT defaults. Zod 4 still applies `.default()` inside
// `.partial()`, so deriving the update schema from the create schema made a
// one-field PATCH (e.g. the list page's Active toggle) also reset the other
// flags and wipe the product's specifications. The update schema is built from
// these plain fields; only the create schema adds defaults.
const productFields = {
  nameEn: z.string().min(2, "Name is required"),
  nameAr: z.string().min(2, "Arabic name is required"),
  descriptionEn: z.string().optional(),
  descriptionAr: z.string().optional(),
  categoryId: z.string().min(1, "Category is required"),
  basePrice: z.number().positive("Price must be positive"),
  salePrice: z.number().positive().optional().nullable(),
  // Purchase price per unit — used for profit & loss and stock valuation.
  costPrice: z.number().min(0).optional().nullable(),
  sku: z.string().optional(),
  barcode: z.string().optional(),
  // VAT rate override. Null = inherit from the category (then parents, then
  // the store default rate).
  taxRateId: z.string().min(1).nullable(),
  // Who the item is normally bought from. Null = not set.
  supplierId: z.string().min(1).nullable(),
  // Store department (Ladies, Girls, Boys, Baby, Gifts). Null = not set.
  department: z.enum(["LADIES", "GIRLS", "BOYS", "BABY", "GIFTS"]).nullable(),
  isActive: z.boolean(),
  isFeatured: z.boolean(),
  isNew: z.boolean(),
  isBestSeller: z.boolean(),
  attributes: z.record(z.string(), z.any()),
  customSpecs: z.array(productCustomSpecSchema).max(50, "Too many extra specifications"),
  variants: z.array(productVariantSchema).superRefine((variants, ctx) => {
    if (!variants.some((v) => v.designNumber !== undefined || v.designImageUrl)) return;
    const numbers = new Set<number>();
    for (const v of variants) {
      if (v.designNumber === undefined || v.color || v.colorHex || v.colorParts?.length) {
        ctx.addIssue({ code: "custom", message: "Choose either design numbers or color variants for this product." });
        return;
      }
      if (numbers.has(v.designNumber)) {
        ctx.addIssue({ code: "custom", message: "Each design number must be unique within this product." });
        return;
      }
      if (!v.designImageUrl) {
        ctx.addIssue({ code: "custom", message: `Choose a product image for design ${v.designNumber}.` });
        return;
      }
      numbers.add(v.designNumber);
    }
  }),
  images: z.array(productImageSchema),
};

export const productSchema = z.object({
  ...productFields,
  isActive: productFields.isActive.default(true),
  isFeatured: productFields.isFeatured.default(false),
  isNew: productFields.isNew.default(true),
  isBestSeller: productFields.isBestSeller.default(false),
  taxRateId: productFields.taxRateId.optional(),
  supplierId: productFields.supplierId.optional(),
  department: productFields.department.optional(),
  attributes: productFields.attributes.optional().default({}),
  customSpecs: productFields.customSpecs.optional().default([]),
  variants: productFields.variants.default([]),
  images: productFields.images.default([]),
});

export const productUpdateSchema = z.object(productFields).partial();

export type ProductCustomSpecInput = z.infer<typeof productCustomSpecSchema>;

/** Drop rows the admin left blank and fill a missing language from the other one. */
export function cleanCustomSpecs(specs: ProductCustomSpecInput[] | undefined) {
  return (specs ?? [])
    .map((s) => ({
      labelEn: s.labelEn || s.labelAr,
      labelAr: s.labelAr || s.labelEn,
      valueEn: s.valueEn || s.valueAr,
      valueAr: s.valueAr || s.valueEn,
    }))
    .filter((s) => s.labelEn && s.valueEn);
}

export type ProductInput = z.infer<typeof productSchema>;
export type ProductUpdateInput = z.infer<typeof productUpdateSchema>;
