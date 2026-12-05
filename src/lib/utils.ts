export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function generateOrderNumber(): string {
  const date = new Date();
  const yy = date.getFullYear().toString().slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  // 6 digits: a 4-digit suffix collides (unique violation) far too often
  // once a busy day has a few hundred orders.
  const random = Math.floor(Math.random() * 900000) + 100000;
  return `HD-${yy}${mm}${dd}-${random}`;
}

export function formatOMR(amount: number | string): string {
  return Number(amount).toFixed(3);
}

export function designOrColor(option: { designNumber?: number | null; color?: string | null }, isArabic = false) {
  return option.designNumber != null ? `${isArabic ? "تصميم" : "Design"} ${option.designNumber}` : option.color || "";
}

/**
 * Renders a cart/order line's variant as "Sleeves: Yellow, Body: Blue / M".
 * Prefers the per-area color breakdown (a single item that mixes colors by
 * region) over the flat color name when both are present.
 */
export function formatVariantLabel(opts: {
  designNumber?: number | null;
  color?: string | null;
  colorParts?: { part: string; color: string }[] | null;
  size?: string | null;
}, isArabic = false): string {
  const colorLabel =
    opts.colorParts && opts.colorParts.length > 0
      ? opts.colorParts.map((p) => `${p.part}: ${p.color}`).join(", ")
      : designOrColor(opts, isArabic);
  return [colorLabel, opts.size].filter(Boolean).join(" / ");
}

export function getPaginationParams(searchParams: URLSearchParams) {
  const page = Math.max(1, parseInt(searchParams.get("page") || "1"));
  const pageSize = Math.min(100, Math.max(1, parseInt(searchParams.get("pageSize") || "20")));
  const skip = (page - 1) * pageSize;
  return { page, pageSize, skip };
}
