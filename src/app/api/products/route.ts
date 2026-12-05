import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import { canViewCost, withoutCost } from "@/lib/productCost";
import { getAuthFromRequest, userHasAnyPermission, userHasPermission } from "@/lib/auth";
import { ok, error, unauthorized, forbidden, serverError } from "@/lib/api/response";
import { slugify } from "@/lib/utils";
import { cleanCustomSpecs, productSchema } from "@/lib/validations/product";
import { Prisma } from "@prisma/client";
import { assignDesignBarcodes, assignProductBarcodes, checkDesignBarcodes, DesignBarcodeConflict } from "@/lib/barcodes";

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const page = Math.max(1, parseInt(sp.get("page") || "1"));
    const pageSize = Math.min(50, parseInt(sp.get("pageSize") || "20"));
    const skip = (page - 1) * pageSize;
    const search = sp.get("search") || "";
    const categoryId = sp.get("categoryId") || "";
    const categorySlug = sp.get("category") || "";
    const isActive = sp.get("isActive");
    const sellerId = sp.get("sellerId") || "";
    const supplierId = sp.get("supplierId") || "";
    // Storefront listings put items that have real photos before the ones
    // still showing the default picture.
    const photosFirst = sp.get("photosFirst") === "true";
    const isFeatured = sp.get("isFeatured");
    const isNew = sp.get("isNew");
    const isBestSeller = sp.get("isBestSeller");
    const minPrice = sp.get("minPrice");
    const maxPrice = sp.get("maxPrice");
    const sizes = (sp.get("sizes") || "").split(",").map((s) => s.trim()).filter(Boolean);
    const colors = (sp.get("colors") || "").split(",").map((s) => s.trim()).filter(Boolean);
    const SORTS: Record<string, Prisma.ProductOrderByWithRelationInput[]> = {
      latest: [{ createdAt: "desc" }],
      oldest: [{ createdAt: "asc" }],
      "price-asc": [{ basePrice: "asc" }, { createdAt: "desc" }],
      "price-desc": [{ basePrice: "desc" }, { createdAt: "desc" }],
      bestseller: [{ isBestSeller: "desc" }, { orderItems: { _count: "desc" } }, { createdAt: "desc" }],
      name: [{ nameEn: "asc" }],
    };
    // A stable tiebreaker keeps infinite-scroll pages from overlapping.
    const orderBy = [...(SORTS[sp.get("sort") || "latest"] ?? SORTS.latest), { id: "asc" as const }];

    // Filters shared by the product query and the facet/price-bounds aggregates.
    const baseWhere: Prisma.ProductWhereInput = {
      ...(search && {
        OR: [
          { nameEn: { contains: search, mode: "insensitive" as const } },
          { nameAr: { contains: search } },
          { sku: { contains: search, mode: "insensitive" as const } },
          { barcode: { contains: search, mode: "insensitive" as const } },
          { variants: { some: { barcode: { contains: search, mode: "insensitive" as const } } } },
        ],
      }),
      ...(categoryId && { categoryId }),
      ...(categorySlug && { category: { slug: categorySlug } }),
      ...(isActive !== null && isActive !== "" && { isActive: isActive === "true" }),
      ...(sellerId && { sellerId }),
      ...(supplierId && { supplierId }),
      ...(isFeatured !== null && isFeatured !== "" && { isFeatured: isFeatured === "true" }),
      ...(isNew !== null && isNew !== "" && { isNew: isNew === "true" }),
      ...(isBestSeller !== null && isBestSeller !== "" && { isBestSeller: isBestSeller === "true" }),
    };

    const priceFilter: Prisma.ProductWhereInput =
      minPrice || maxPrice
        ? {
            basePrice: {
              ...(minPrice ? { gte: Number(minPrice) } : {}),
              ...(maxPrice ? { lte: Number(maxPrice) } : {}),
            },
          }
        : {};

    // Size/color live on variants; a product matches if it has an active variant for each.
    const variantConds: Prisma.ProductWhereInput[] = [];
    if (sizes.length) variantConds.push({ variants: { some: { isActive: true, size: { in: sizes } } } });
    if (colors.length) variantConds.push({ variants: { some: { isActive: true, color: { in: colors } } } });

    const where: Prisma.ProductWhereInput = {
      ...baseWhere,
      ...priceFilter,
      ...(variantConds.length ? { AND: variantConds } : {}),
    };

    const include = {
      category: { select: { nameEn: true, nameAr: true, slug: true } },
      // Primary + one alternate photo (hover swap on product cards).
      images: { orderBy: [{ isPrimary: "desc" as const }, { sortOrder: "asc" as const }], take: 2 },
      // Active options so cards can show swatches/stock and quick-add a size.
      variants: {
        where: { isActive: true },
        select: {
          id: true,
          color: true,
          colorHex: true,
          designNumber: true,
          designImageUrl: true,
          size: true,
          priceAdjustment: true,
          inventory: { select: { quantity: true } },
        },
      },
      _count: { select: { variants: true, reviews: true } },
    } satisfies Prisma.ProductInclude;

    // One page of results. With `photosFirst`, every product that has a photo
    // comes before the ones still showing the default picture; each group
    // keeps the chosen sort order, and paging runs across both groups.
    const findPage = async () => {
      if (!photosFirst) return prisma.product.findMany({ where, skip, take: pageSize, orderBy, include });
      const withPhotos: Prisma.ProductWhereInput = { AND: [where, { images: { some: {} } }] };
      const withoutPhotos: Prisma.ProductWhereInput = { AND: [where, { images: { none: {} } }] };
      const photoCount = await prisma.product.count({ where: withPhotos });
      const first = skip < photoCount
        ? await prisma.product.findMany({ where: withPhotos, skip, take: pageSize, orderBy, include })
        : [];
      const remaining = pageSize - first.length;
      if (remaining <= 0) return first;
      const rest = await prisma.product.findMany({
        where: withoutPhotos,
        skip: Math.max(0, skip - photoCount),
        take: remaining,
        orderBy,
        include,
      });
      return [...first, ...rest];
    };

    const [products, total, bounds, facetVariants] = await Promise.all([
      findPage(),
      prisma.product.count({ where }),
      // Price range across the category/search (ignores the current price/size/color selection).
      prisma.product.aggregate({ where: baseWhere, _min: { basePrice: true }, _max: { basePrice: true } }),
      // Available sizes/colors for the current category/search — DISTINCT so
      // this stays small however many products/variants the catalogue has.
      Promise.all([
        prisma.productVariant.findMany({
          where: { isActive: true, size: { not: null }, product: baseWhere },
          select: { size: true },
          distinct: ["size"],
        }),
        prisma.productVariant.findMany({
          where: { isActive: true, color: { not: null }, product: baseWhere },
          select: { color: true, colorHex: true },
          distinct: ["color"],
        }),
      ]).then(([sizes, cols]) => [...sizes.map((v) => ({ size: v.size, color: null, colorHex: null })), ...cols.map((v) => ({ size: null, ...v }))]),
    ]);

    const priceMin = bounds._min.basePrice != null ? Number(bounds._min.basePrice) : null;
    const priceMax = bounds._max.basePrice != null ? Number(bounds._max.basePrice) : null;

    const SIZE_RANK: Record<string, number> = { XS: 1, S: 2, M: 3, L: 4, XL: 5, XXL: 6 };
    const facetSizes = Array.from(new Set(facetVariants.map((v) => v.size).filter((s): s is string => !!s))).sort(
      (a, b) => {
        const ra = SIZE_RANK[a] ?? 50;
        const rb = SIZE_RANK[b] ?? 50;
        return ra !== rb ? ra - rb : a.localeCompare(b);
      },
    );
    const colorMap = new Map<string, string | null>();
    for (const v of facetVariants) {
      if (v.color && !colorMap.has(v.color)) colorMap.set(v.color, v.colorHex ?? null);
    }
    const facetColors = Array.from(colorMap.entries()).map(([value, hex]) => ({ value, hex }));

    const showCost = await canViewCost(req);

    return NextResponse.json({
      success: true,
      data: showCost ? products : products.map(withoutCost),
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
        priceMin,
        priceMax,
        sizes: facetSizes,
        colors: facetColors,
      },
    });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getAuthFromRequest(req);
    if (!user) return unauthorized();
    if (!(await userHasAnyPermission(user, ["admin.products.manage", "seller.products.manage"]))) {
      return forbidden();
    }
    const canAssignSeller = await userHasPermission(user, "admin.products.manage");

    const body = await req.json();
    const parsed = productSchema.safeParse(body);
    if (!parsed.success) return error(parsed.error.issues[0].message);

    const { variants, images, attributes, customSpecs, taxRateId, ...productData } = parsed.data;
    const extraSpecs = cleanCustomSpecs(customSpecs);

    // Only admins choose a product's VAT rate; sellers' products follow their category.
    const canSetTax = canAssignSeller || (await userHasPermission(user, "admin.tax.manage"));
    if (canSetTax && taxRateId) {
      const rate = await prisma.taxRate.findUnique({ where: { id: taxRateId }, select: { isActive: true } });
      if (!rate?.isActive) return error("The selected VAT rate doesn't exist or is inactive.");
    }

    if (productData.supplierId) {
      const supplier = await prisma.supplier.findUnique({ where: { id: productData.supplierId }, select: { id: true } });
      if (!supplier) return error("The selected supplier doesn't exist.");
    }

    let slug = slugify(productData.nameEn);
    const existing = await prisma.product.findUnique({ where: { slug } });
    if (existing) slug = `${slug}-${Date.now()}`;

    const product = await prisma.$transaction(async (tx) => {
      const created = await tx.product.create({
        data: {
          ...productData,
          barcode: productData.barcode || null,
          taxRateId: canSetTax ? taxRateId ?? null : null,
          slug,
          attributes: attributes && Object.keys(attributes).length
            ? (attributes as Prisma.InputJsonValue)
            : Prisma.JsonNull,
          customSpecs: extraSpecs.length ? (extraSpecs as Prisma.InputJsonValue) : Prisma.JsonNull,
          sellerId: canAssignSeller ? (body.sellerId || null) : user.id,
          images: {
            create: images.map((img, i) => ({
              url: img.url,
              isPrimary: img.isPrimary || i === 0,
              sortOrder: img.sortOrder ?? i,
              color: img.color || null,
            })),
          },
          variants: {
            create: variants.map((v) => ({
              designNumber: v.designNumber,
              designImageUrl: v.designImageUrl,
              color: v.color,
              colorHex: v.colorHex,
              colorParts: v.colorParts && v.colorParts.length
                ? (v.colorParts as Prisma.InputJsonValue)
                : Prisma.JsonNull,
              size: v.size,
              sku: v.sku,
              barcode: v.barcode || null,
              priceAdjustment: v.priceAdjustment,
              isActive: v.isActive,
              inventory: {
                create: { quantity: v.stock, lowStockAlert: 5 },
              },
            })),
          },
        },
        select: { id: true, barcode: true },
      });
      await checkDesignBarcodes(tx, created.barcode, variants);
      if (!created.barcode) await assignProductBarcodes(tx, [created.id]);
      if (variants.some((v) => v.designNumber != null)) await assignDesignBarcodes(tx, created.id);
      return tx.product.findUniqueOrThrow({
        where: { id: created.id },
        include: { variants: { include: { inventory: true } }, images: true },
      });
    }, { timeout: 30000 });

    return ok(product, 201);
  } catch (e) {
    if (e instanceof DesignBarcodeConflict) return error(e.message);
    return serverError(e);
  }
}
