"use client";
import { useEffect, useRef, useState, useCallback, Suspense } from "react";
import { ORDER_TODOS, isOrderTodo } from "@/lib/orderTodos";
import { useSearchParams, useRouter } from "next/navigation";
import {
  LuSearch, LuChevronLeft, LuChevronRight, LuEye, LuShoppingBag,
  LuClock, LuTruck, LuCircleCheck, LuWallet, LuUser, LuMapPin, LuPhone,
  LuMail, LuPackage, LuTriangleAlert, LuSave, LuReceipt, LuBan,
  LuExternalLink, LuBike, LuBuilding2, LuCopy, LuUndo2, LuMessageCircle, LuStore,
  LuPrinter, LuRotateCcw, LuFileText,
} from "react-icons/lu";
import AdminModal from "@/components/admin/AdminModal";
import { orderStatusLabel, paymentStatusLabel } from "@/components/admin/labels";
import ReturnModal from "@/components/pos/ReturnModal";
import PrintArea from "@/components/print/PrintArea";
import { SaleDocument } from "@/components/print/SaleDocument";
import { printArea } from "@/lib/print";
import { orderToInvoice, refundToCreditNote, methodLabels, type StoreInfo } from "@/lib/invoice";
import { DEFAULT_TAX_SETTINGS, type TaxSettings } from "@/lib/taxCalc";
import { formatVariantLabel } from "@/lib/utils";
import { productImageUrl } from "@/lib/productImage";

type ShippingAddress = {
  nameEn?: string;
  phone?: string;
  city?: string;
  area?: string;
  street?: string;
  buildingNo?: string;
  country?: string;
};

type ColorPart = { part: string; color: string; colorHex?: string | null };

type OrderItem = {
  id?: string;
  quantity: number;
  unitPrice: number;
  total?: number;
  productSnapshot?: {
    designNumber?: number | null;
    designImageUrl?: string | null;
    nameEn?: string;
    nameAr?: string;
    color?: string | null;
    colorParts?: ColorPart[] | null;
    size?: string | null;
    sku?: string | null;
  } | null;
  product?: { nameEn?: string; nameAr?: string; images?: { url: string }[] } | null;
  variant?: { color?: string | null; colorParts?: ColorPart[] | null; size?: string | null } | null;
};

type Payment = {
  method: string;
  status: string;
  amount?: number;
  transactionId?: string | null;
  createdAt?: string;
};

type WaselleeBranch = {
  id: string;
  cityEn: string;
  cityAr: string;
  phone: string;
};

type Order = {
  id: string;
  orderNumber: string;
  total: number;
  subtotal: number;
  discount: number;
  shippingCost: number;
  status: string;
  paymentStatus: string;
  couponCode?: string | null;
  notes?: string | null;
  guestName?: string | null;
  guestEmail?: string | null;
  createdAt: string;
  source?: "ONLINE" | "POS";
  cashier?: { nameEn?: string | null } | null;
  shippingAddress?: ShippingAddress | null;
  user?: { nameEn?: string | null; nameAr?: string | null; email?: string; phone?: string | null } | null;
  items: OrderItem[];
  payments: Payment[];
  shippingMethod?: string;
  waselleeDeliveryType?: string | null;
  waselleeBranch?: WaselleeBranch | null;
  whatsappNotifiedAt?: string | null;
  whatsappNotifyError?: string | null;
  waselleeManualWhatsAppLink?: string | null;
  // Delivery tracking
  shippedAt?: string | null;
  deliveredAt?: string | null;
  trackingNumber?: string | null;
  deliveryCost?: number | string | null;
  // VAT, promotions and returns
  invoiceNumber?: string | null;
  taxTotal?: number | string;
  pricesIncludeTax?: boolean;
  promotionDiscount?: number | string;
  appliedPromotions?: { id: string; nameEn: string; nameAr: string; discount: number }[] | null;
  refundedAmount?: number | string;
  refunds?: Refund[];
};

type Refund = {
  id: string;
  amount: number | string;
  taxAmount?: number | string;
  creditNoteNumber?: string | null;
  exchangeOrderId?: string | null;
  exchangeOrderNumber?: string | null;
  method: string;
  reason?: string | null;
  restocked?: boolean;
  items?: { orderItemId: string; quantity: number }[] | null;
  createdAt: string;
};

type DispatchChannel = {
  phone: string;
  link: string | null;
  text: string;
  sentAt: string | null;
};
type Dispatch = { driver: DispatchChannel; wasellee: DispatchChannel };

type Stats = {
  totalOrders: number;
  pending: number;
  processing: number;
  delivered: number;
  cancelled: number;
  revenue: number;
  today: number;
};

const statusColors: Record<string, string> = {
  PENDING: "badge-pending", CONFIRMED: "badge-confirmed", PROCESSING: "badge-processing",
  SHIPPED: "badge-shipped", DELIVERED: "badge-delivered", CANCELLED: "badge-cancelled", REFUNDED: "badge-refunded",
};
const payColors: Record<string, string> = {
  PAID: "badge-paid", UNPAID: "badge-unpaid", PARTIAL: "badge-partial", FAILED: "badge-failed", REFUNDED: "badge-refunded",
};

const statusLabel = orderStatusLabel;
const payLabel = paymentStatusLabel;

const ORDER_STATUSES = ["PENDING", "CONFIRMED", "PROCESSING", "SHIPPED", "DELIVERED", "CANCELLED", "REFUNDED"];
const PAYMENT_STATUSES = ["UNPAID", "PARTIAL", "PAID", "FAILED", "REFUNDED"];
const DESTRUCTIVE = ["CANCELLED", "REFUNDED"];

const omr = (v: number | string) => `${Number(v).toFixed(3)} OMR`;
const fmtDate = (d: string) =>
  new Date(d).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

const customerName = (o: Order) =>
  o.user?.nameEn || o.guestName || o.user?.email || o.guestEmail || "Guest";

function OrdersView() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [payFilter, setPayFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [loading, setLoading] = useState(true);

  const [selected, setSelected] = useState<Order | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [updating, setUpdating] = useState(false);
  // Delivery details form (tracking number, courier cost) for the open order.
  const [delivery, setDelivery] = useState({ tracking: "", cost: "" });
  const [deliverySaving, setDeliverySaving] = useState(false);
  const [deliveryMsg, setDeliveryMsg] = useState("");
  const [notesDraft, setNotesDraft] = useState("");
  const [savingNotes, setSavingNotes] = useState(false);
  const [confirmStatus, setConfirmStatus] = useState<string | null>(null);
  const [dispatch, setDispatch] = useState<Dispatch | null>(null);
  const [dispatchLoading, setDispatchLoading] = useState(false);
  const [marking, setMarking] = useState<"driver" | "wasellee" | null>(null);
  const [copied, setCopied] = useState<"driver" | "wasellee" | null>(null);
  // Printing & partial returns
  const [storeInfo, setStoreInfo] = useState<StoreInfo>({});
  const [taxSettings, setTaxSettings] = useState<TaxSettings>(DEFAULT_TAX_SETTINGS);
  const [returnOpen, setReturnOpen] = useState(false);
  const [creditNoteFor, setCreditNoteFor] = useState<Refund | null>(null);

  useEffect(() => {
    fetch("/api/settings?group=general").then((r) => r.json()).then((d) => d.success && setStoreInfo(d.data)).catch(() => {});
    fetch("/api/tax/settings").then((r) => r.json()).then((d) => d.success && setTaxSettings(d.data)).catch(() => {});
  }, []);

  const printCreditNote = (r: Refund) => {
    setCreditNoteFor(r);
    // Let the credit note render into its print area first.
    setTimeout(() => printArea("order-credit-note", { page: "a4", title: r.creditNoteNumber || "Credit note" }), 50);
  };

  const searchParams = useSearchParams();
  const router = useRouter();
  // Opened from the Dashboard ("Waiting for you"): ?todo=confirm|ship|transfer
  const todoParam = searchParams.get("todo");
  const todo = isOrderTodo(todoParam) ? todoParam : null;

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({
      page: String(page),
      ...(search && { search }),
      ...(statusFilter && { status: statusFilter }),
      ...(payFilter && { paymentStatus: payFilter }),
      ...(sourceFilter && { source: sourceFilter }),
      ...(todo && { todo }),
    });
    const res = await fetch(`/api/orders?${params}`);
    const data = await res.json();
    if (data.success) { setOrders(data.data); setTotal(data.meta.total); }
    setLoading(false);
  }, [page, search, statusFilter, payFilter, sourceFilter, todo]);

  const loadStats = useCallback(async () => {
    const res = await fetch("/api/orders/stats");
    const data = await res.json();
    if (data.success) setStats(data.data);
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadStats(); }, [loadStats]);

  const openDetailById = useCallback(async (id: string, base?: Order) => {
    if (base) {
      setSelected(base);
      setNotesDraft(base.notes || "");
    }
    setConfirmStatus(null);
    setDispatch(null);
    setDetailLoading(true);
    const res = await fetch(`/api/orders/${id}`);
    const data = await res.json();
    if (data.success) {
      setSelected(data.data);
      setNotesDraft(data.data.notes || "");
    }
    setDetailLoading(false);
    // Load the prepared WhatsApp dispatch links for this order.
    setDispatchLoading(true);
    const dres = await fetch(`/api/orders/${id}/whatsapp-dispatch`);
    const ddata = await dres.json();
    if (ddata.success) setDispatch(ddata.data);
    setDispatchLoading(false);
  }, []);

  const openDetail = (o: Order) => openDetailById(o.id, o);

  // Open a specific order when arriving via /admin/orders?view=<id> (e.g. from the dashboard).
  useEffect(() => {
    const viewId = searchParams.get("view");
    if (viewId) openDetailById(viewId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const closeDetail = () => {
    setSelected(null);
    setConfirmStatus(null);
    if (searchParams.get("view")) {
      router.replace("/admin/orders", { scroll: false });
    }
  };

  const patchOrder = async (id: string, payload: Record<string, unknown>) => {
    const res = await fetch(`/api/orders/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return res.json();
  };

  const applyStatus = async (status: string) => {
    if (!selected) return;
    setUpdating(true);
    const data = await patchOrder(selected.id, { status });
    if (data.success) {
      setSelected((prev) => prev ? {
        ...prev,
        status,
        ...(status === "DELIVERED" ? { paymentStatus: "PAID" } : {}),
        shippedAt: data.data?.shippedAt ?? null,
        deliveredAt: data.data?.deliveredAt ?? null,
      } : null);
      load();
      loadStats();
    }
    setUpdating(false);
    setConfirmStatus(null);
  };

  // Keep the form in step with the open order; the "Saved" note is only
  // cleared when a different order is opened.
  const deliveryFor = useRef<string | null>(null);
  useEffect(() => {
    setDelivery({
      tracking: selected?.trackingNumber ?? "",
      cost: selected?.deliveryCost == null ? "" : String(Number(selected.deliveryCost)),
    });
    if (deliveryFor.current !== (selected?.id ?? null)) {
      deliveryFor.current = selected?.id ?? null;
      setDeliveryMsg("");
    }
  }, [selected?.id, selected?.trackingNumber, selected?.deliveryCost]);

  const saveDelivery = async () => {
    if (!selected) return;
    const cost = delivery.cost.trim() === "" ? null : Number(delivery.cost);
    if (cost != null && (!Number.isFinite(cost) || cost < 0)) {
      setDeliveryMsg("Enter a valid cost (0 or more).");
      return;
    }
    setDeliverySaving(true);
    setDeliveryMsg("");
    const data = await patchOrder(selected.id, { trackingNumber: delivery.tracking.trim(), deliveryCost: cost });
    setDeliverySaving(false);
    if (data.success) {
      setSelected((prev) => (prev ? { ...prev, trackingNumber: delivery.tracking.trim() || null, deliveryCost: cost } : null));
      setDeliveryMsg("Saved");
    } else {
      setDeliveryMsg(data.error || "Could not save.");
    }
  };

  const handleStatusClick = (status: string) => {
    if (DESTRUCTIVE.includes(status)) {
      setConfirmStatus(status);
    } else {
      applyStatus(status);
    }
  };

  const applyPayment = async (paymentStatus: string) => {
    if (!selected) return;
    setUpdating(true);
    const data = await patchOrder(selected.id, { paymentStatus });
    if (data.success) {
      setSelected((prev) => prev ? { ...prev, paymentStatus } : null);
      load();
      loadStats();
    }
    setUpdating(false);
  };

  const markDispatch = async (channel: "driver" | "wasellee", sent: boolean) => {
    if (!selected) return;
    setMarking(channel);
    const res = await fetch(`/api/orders/${selected.id}/whatsapp-dispatch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channel, sent }),
    });
    const data = await res.json();
    if (data.success) setDispatch(data.data);
    setMarking(null);
  };

  // Open WhatsApp Web with the prepared message and record it as sent.
  const sendDispatch = (channel: "driver" | "wasellee", link: string | null) => {
    if (!link) return;
    window.open(link, "_blank", "noopener,noreferrer");
    markDispatch(channel, true);
  };

  const copyDispatch = async (channel: "driver" | "wasellee", text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(channel);
      setTimeout(() => setCopied((c) => (c === channel ? null : c)), 1500);
    } catch {
      /* clipboard unavailable — ignore */
    }
  };

  const saveNotes = async () => {
    if (!selected) return;
    setSavingNotes(true);
    const data = await patchOrder(selected.id, { notes: notesDraft });
    if (data.success) {
      setSelected((prev) => prev ? { ...prev, notes: notesDraft } : null);
    }
    setSavingNotes(false);
  };

  const totalPages = Math.ceil(total / 20);

  const statCards = [
    { label: "Total Orders", value: stats?.totalOrders ?? 0, icon: LuShoppingBag },
    { label: "Pending", value: stats?.pending ?? 0, icon: LuClock },
    { label: "In Progress", value: stats?.processing ?? 0, icon: LuTruck },
    { label: "Delivered", value: stats?.delivered ?? 0, icon: LuCircleCheck },
    { label: "Revenue", value: stats ? Number(stats.revenue).toFixed(3) : "-", unit: stats ? "OMR" : "", icon: LuWallet },
  ];

  return (
    <div className="space-y-5">
      {/* Stat cards */}
      <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3 sm:gap-4">
        {statCards.map((s) => (
          <div key={s.label} className="bg-white rounded-2xl border border-slate-200/70 p-4 flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-slate-100 flex items-center justify-center text-slate-600 flex-shrink-0">
              <s.icon size={20} />
            </div>
            <div className="min-w-0">
              {/* Never cut a number short (no truncate); the unit wraps if space is tight. */}
              <p className="text-lg font-bold text-slate-800 leading-tight tabular-nums">
                {s.value}
                {"unit" in s && s.unit && <span className="ml-1 text-xs font-medium text-slate-500">{s.unit}</span>}
              </p>
              <p className="text-xs sm:text-sm text-slate-500">{s.label}</p>
            </div>
          </div>
        ))}
      </div>

      {todo && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm">
          <span className="text-amber-900">
            Showing only: <strong>{ORDER_TODOS[todo].label}</strong>
          </span>
          <button
            onClick={() => { setPage(1); router.replace("/admin/orders", { scroll: false }); }}
            className="font-medium text-amber-900 underline"
          >
            Show all orders
          </button>
        </div>
      )}

      {/* Toolbar: single row */}
      <div className="flex items-center gap-2 sm:gap-3 rounded-2xl border border-slate-200/70 bg-white p-2 sm:p-2.5">
        <div className="relative min-w-0 flex-1">
          <LuSearch className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input
            className="admin-input !pl-10"
            placeholder="Search orders…"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          />
        </div>
        <div className="w-28 flex-shrink-0 sm:w-44">
          <select
            className="admin-input admin-select"
            style={{ width: "100%" }}
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
          >
            <option value="">All Statuses</option>
            {ORDER_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
          </select>
        </div>
        <div className="w-28 flex-shrink-0 sm:w-44">
          <select
            className="admin-input admin-select"
            style={{ width: "100%" }}
            value={payFilter}
            onChange={(e) => { setPayFilter(e.target.value); setPage(1); }}
          >
            <option value="">All Payments</option>
            {PAYMENT_STATUSES.map((s) => <option key={s} value={s}>{payLabel(s)}</option>)}
          </select>
        </div>
        <div className="w-24 flex-shrink-0 sm:w-36">
          <select
            className="admin-input admin-select"
            style={{ width: "100%" }}
            value={sourceFilter}
            onChange={(e) => { setSourceFilter(e.target.value); setPage(1); }}
          >
            <option value="">All Channels</option>
            <option value="ONLINE">Online</option>
            <option value="POS">POS</option>
          </select>
        </div>
      </div>

      {/* List */}
      <div className="admin-card">
        {loading ? (
          <div className="flex justify-center py-16"><div className="spinner" /></div>
        ) : orders.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-slate-400">
            <LuReceipt size={40} className="mb-3 text-slate-300" />
            <p className="text-sm">No orders found</p>
          </div>
        ) : (
          <>
            {/* Mobile cards */}
            <div className="md:hidden divide-y divide-slate-100">
              {orders.map((o) => (
                <button key={o.id} onClick={() => openDetail(o)} className="w-full text-left p-4 flex flex-col gap-2 active:bg-slate-50">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-indigo-600 text-sm flex items-center gap-1.5">
                      {o.orderNumber}
                      {o.source === "POS" && <span className="badge bg-slate-100 text-slate-600">POS</span>}
                    </span>
                    <span className="font-semibold text-slate-800 text-sm">{omr(o.total)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm text-slate-600 truncate">{customerName(o)}</span>
                    <span className="text-xs text-slate-400 flex-shrink-0">{fmtDate(o.createdAt)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`badge ${statusColors[o.status] || "badge-pending"}`}>{statusLabel(o.status)}</span>
                    <span className={`badge ${payColors[o.paymentStatus] || "badge-unpaid"}`}>{payLabel(o.paymentStatus)}</span>
                    <span className="text-xs text-slate-400 ml-auto">{o.items.length} items</span>
                  </div>
                </button>
              ))}
            </div>

            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Order #</th>
                    <th>Customer</th>
                    <th className="text-center">Items</th>
                    <th className="text-right">Total</th>
                    <th>Status</th>
                    <th>Payment</th>
                    <th>Date</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((o) => (
                    <tr key={o.id} className="cursor-pointer" onClick={() => openDetail(o)}>
                      <td className="font-mono font-medium text-indigo-600">
                        <span className="flex items-center gap-1.5">
                          {o.orderNumber}
                          {o.source === "POS" && <span className="badge bg-slate-100 text-slate-600">POS</span>}
                        </span>
                      </td>
                      <td>
                        <div className="font-medium text-slate-800 truncate max-w-[180px]">{customerName(o)}</div>
                        {o.user?.email && <div className="text-xs text-slate-400 truncate max-w-[180px]">{o.user.email}</div>}
                      </td>
                      <td className="text-center text-slate-500">{o.items.length}</td>
                      <td className="text-right font-medium">{omr(o.total)}</td>
                      <td><span className={`badge ${statusColors[o.status] || "badge-pending"}`}>{statusLabel(o.status)}</span></td>
                      <td><span className={`badge ${payColors[o.paymentStatus] || "badge-unpaid"}`}>{payLabel(o.paymentStatus)}</span></td>
                      <td className="text-slate-500 text-sm whitespace-nowrap">{fmtDate(o.createdAt)}</td>
                      <td>
                        <div className="flex justify-end">
                          <button onClick={(e) => { e.stopPropagation(); openDetail(o); }} className="admin-btn admin-btn-secondary text-xs py-1"><LuEye size={14} /> View</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-slate-100">
            <span className="text-sm text-slate-500">Total: {total}</span>
            <div className="flex items-center gap-2">
              <button disabled={page === 1} onClick={() => setPage((p) => p - 1)} className="admin-btn admin-btn-secondary text-xs disabled:opacity-40"><LuChevronLeft size={14} /> Previous</button>
              <span className="text-sm text-slate-600">Page {page} of {totalPages}</span>
              <button disabled={page === totalPages} onClick={() => setPage((p) => p + 1)} className="admin-btn admin-btn-secondary text-xs disabled:opacity-40">Next <LuChevronRight size={14} /></button>
            </div>
          </div>
        )}
      </div>

      {/* Order detail modal */}
      <AdminModal
        open={!!selected}
        onClose={closeDetail}
        className="!max-w-3xl"
        title={
          selected ? (
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono">{selected.orderNumber}</span>
                <span className={`badge ${statusColors[selected.status] || "badge-pending"}`}>{statusLabel(selected.status)}</span>
                <span className={`badge ${payColors[selected.paymentStatus] || "badge-unpaid"}`}>{payLabel(selected.paymentStatus)}</span>
              </div>
              <span className="text-xs font-normal text-slate-500">{fmtDate(selected.createdAt)}</span>
            </div>
          ) : null
        }
        footer={
          <div className="flex flex-wrap items-center justify-end gap-2 w-full">
            {selected && (
              <>
                <button
                  onClick={() => printArea("order-invoice-a4", { page: "a4", title: selected.invoiceNumber || selected.orderNumber })}
                  disabled={detailLoading}
                  className="admin-btn admin-btn-secondary"
                  title="Bilingual (English + Arabic) A4 tax invoice"
                >
                  <LuPrinter size={15} /> Invoice (A4)
                </button>
                <button
                  onClick={() => printArea("order-invoice-thermal", { page: "receipt", title: selected.invoiceNumber || selected.orderNumber })}
                  disabled={detailLoading}
                  className="admin-btn admin-btn-secondary"
                  title="Bilingual 80 mm receipt"
                >
                  <LuReceipt size={15} /> Receipt
                </button>
                {selected.paymentStatus === "PAID" && Number(selected.refundedAmount ?? 0) < Number(selected.total) - 0.0005 && (
                  <button onClick={() => setReturnOpen(true)} disabled={detailLoading} className="admin-btn admin-btn-danger" title="Return some or all items of this order">
                    <LuRotateCcw size={15} /> Return / exchange
                  </button>
                )}
              </>
            )}
            <button onClick={closeDetail} className="admin-btn admin-btn-secondary">Close</button>
          </div>
        }
      >
        {selected && (
          <div>
            <PrintArea id="order-invoice-a4">
              <SaleDocument data={orderToInvoice(selected as unknown as Record<string, unknown>)} store={storeInfo} tax={taxSettings} layout="a4" />
            </PrintArea>
            <PrintArea id="order-invoice-thermal">
              <SaleDocument data={orderToInvoice(selected as unknown as Record<string, unknown>)} store={storeInfo} tax={taxSettings} layout="thermal" />
            </PrintArea>
            {creditNoteFor && (
              <PrintArea id="order-credit-note">
                <SaleDocument
                  data={refundToCreditNote(selected as unknown as Record<string, unknown>, creditNoteFor as unknown as Record<string, unknown>)}
                  store={storeInfo}
                  tax={taxSettings}
                  layout="a4"
                />
              </PrintArea>
            )}
            {detailLoading && (
              <div className="flex justify-center py-6"><div className="spinner" /></div>
            )}

            {/* Customer + Shipping */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-5">
              <div className="bg-slate-50 rounded-xl p-4">
                <p className="text-xs font-semibold text-slate-500 uppercase mb-2 flex items-center gap-1.5"><LuUser size={13} /> Customer</p>
                <p className="font-medium text-slate-800">{customerName(selected)}</p>
                {(selected.user?.email || selected.guestEmail) && (
                  <p className="text-sm text-slate-600 flex items-center gap-1.5 mt-1"><LuMail size={13} className="text-slate-400" />{selected.user?.email || selected.guestEmail}</p>
                )}
                {(selected.user?.phone || selected.shippingAddress?.phone) && (
                  <p className="text-sm text-slate-600 flex items-center gap-1.5 mt-0.5"><LuPhone size={13} className="text-slate-400" />{selected.user?.phone || selected.shippingAddress?.phone}</p>
                )}
                {selected.source === "POS" && selected.cashier?.nameEn && (
                  <p className="text-sm text-slate-600 flex items-center gap-1.5 mt-0.5"><LuUser size={13} className="text-slate-400" />Rung up by {selected.cashier.nameEn}</p>
                )}
              </div>
              <div className="bg-slate-50 rounded-xl p-4">
                <p className="text-xs font-semibold text-slate-500 uppercase mb-2 flex items-center gap-1.5"><LuMapPin size={13} /> Shipping Address</p>
                {selected.shippingAddress ? (
                  <div className="text-sm text-slate-600 space-y-0.5">
                    {selected.shippingAddress.nameEn && <p className="font-medium text-slate-800">{selected.shippingAddress.nameEn}</p>}
                    <p>{[selected.shippingAddress.buildingNo, selected.shippingAddress.street, selected.shippingAddress.area].filter(Boolean).join(", ")}</p>
                    <p>{[selected.shippingAddress.city, selected.shippingAddress.country].filter(Boolean).join(", ")}</p>
                  </div>
                ) : (
                  <p className="text-sm text-slate-400">No address provided</p>
                )}
              </div>
            </div>

            {/* Wasellee branch (info only) */}
            {selected.shippingMethod === "WASELLEE" && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 mb-4 text-sm text-slate-700">
                <p className="text-xs font-semibold text-emerald-700 uppercase mb-1.5 flex items-center gap-1.5">
                  <LuTruck size={13} /> Wasellee (LO Express)
                </p>
                <div className="flex flex-wrap gap-x-6 gap-y-1">
                  <span>
                    <span className="text-slate-500">Delivery: </span>
                    <span className="font-medium">
                      {selected.waselleeDeliveryType === "OFFICE_PICKUP" ? "Office Pickup" : "Home Delivery"}
                    </span>
                  </span>
                  {selected.waselleeBranch && (
                    <span>
                      <span className="text-slate-500">Branch: </span>
                      <span className="font-medium">{selected.waselleeBranch.cityEn}</span>
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Store pickup (info only) */}
            {selected.shippingMethod === "STORE_PICKUP" && (
              <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3.5 mb-4 text-sm text-slate-700">
                <p className="text-xs font-semibold text-indigo-700 uppercase mb-1.5 flex items-center gap-1.5">
                  <LuStore size={13} /> Pickup from Hala Store
                </p>
                <p className="text-slate-600">Customer will collect this order in person. No delivery required.</p>
              </div>
            )}

            {/* Delivery: timeline (set from the status) and courier details */}
            <div className="rounded-xl border border-slate-200 mb-5 overflow-hidden">
              <div className="flex items-center gap-2 px-4 py-2.5 bg-slate-50 border-b border-slate-200">
                <LuTruck size={15} className="text-slate-500" />
                <p className="text-sm font-semibold text-slate-700">Delivery</p>
                <span className="text-xs text-slate-400 ml-auto">Dates are recorded when the status changes</span>
              </div>
              <div className="p-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                  <div>
                    <p className="text-xs text-slate-500">Placed</p>
                    <p className="font-medium text-slate-800">{fmtDate(selected.createdAt)}</p>
                  </div>
                  {selected.shippingMethod !== "STORE_PICKUP" && (
                    <div>
                      <p className="text-xs text-slate-500">Shipped</p>
                      <p className="font-medium text-slate-800">{selected.shippedAt ? fmtDate(selected.shippedAt) : "-"}</p>
                    </div>
                  )}
                  <div>
                    <p className="text-xs text-slate-500">{selected.shippingMethod === "STORE_PICKUP" ? "Collected" : "Delivered"}</p>
                    <p className="font-medium text-slate-800">{selected.deliveredAt ? fmtDate(selected.deliveredAt) : "-"}</p>
                  </div>
                </div>
                {selected.source !== "POS" && selected.shippingMethod !== "STORE_PICKUP" && (
                  <div className="grid grid-cols-1 sm:grid-cols-[1fr_180px_auto] gap-3 items-end">
                    <label className="block">
                      <span className="block text-xs font-medium text-slate-500 mb-1">Tracking number</span>
                      <input className="admin-input" value={delivery.tracking} maxLength={100} onChange={(e) => setDelivery((d) => ({ ...d, tracking: e.target.value }))} placeholder="Courier waybill or reference" dir="ltr" />
                    </label>
                    <label className="block">
                      <span className="block text-xs font-medium text-slate-500 mb-1">Courier cost (OMR)</span>
                      <input type="number" step="0.001" min="0" className="admin-input" value={delivery.cost} onChange={(e) => setDelivery((d) => ({ ...d, cost: e.target.value }))} placeholder="What you paid" />
                    </label>
                    <button type="button" onClick={saveDelivery} disabled={deliverySaving} className="admin-btn admin-btn-secondary">
                      {deliverySaving ? "Saving..." : "Save"}
                    </button>
                  </div>
                )}
                {deliveryMsg && <p className={`text-xs ${deliveryMsg === "Saved" ? "text-emerald-700" : "text-rose-600"}`}>{deliveryMsg}</p>}
              </div>
            </div>

            {/* WhatsApp dispatch — prepared messages sent manually via WhatsApp Web */}
            <div className="rounded-xl border border-slate-200 mb-5 overflow-hidden">
              <div className="flex items-center gap-2 px-4 py-2.5 bg-slate-50 border-b border-slate-200">
                <LuMessageCircle size={15} className="text-emerald-600" />
                <p className="text-sm font-semibold text-slate-700">WhatsApp Dispatch</p>
                <span className="text-xs text-slate-400 ml-auto">Sent manually via WhatsApp Web</span>
              </div>
              {dispatchLoading && !dispatch ? (
                <div className="flex justify-center py-6"><div className="spinner" /></div>
              ) : dispatch ? (
                <div className="divide-y divide-slate-100">
                  {([
                    { key: "driver" as const, title: "Driver", subtitle: "راننده / السائق", icon: LuBike, ch: dispatch.driver },
                    { key: "wasellee" as const, title: "Wasli", subtitle: "وصلی / وصلي", icon: LuBuilding2, ch: dispatch.wasellee },
                  ]).map(({ key, title, subtitle, icon: Icon, ch }) => (
                    <div key={key} className="p-4">
                      <div className="flex items-start gap-3">
                        <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center flex-shrink-0">
                          <Icon size={18} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-semibold text-slate-800">{title}</p>
                            <span className="text-xs text-slate-400">{subtitle}</span>
                            {ch.sentAt ? (
                              <span className="badge badge-delivered ml-auto"><LuCircleCheck size={12} /> Sent {fmtDate(ch.sentAt)}</span>
                            ) : (
                              <span className="badge badge-pending ml-auto"><LuClock size={12} /> Not sent</span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 font-mono mt-0.5">
                            {ch.phone ? `+${ch.phone.replace(/^(\+)?/, "")}` : "No number set: configure in Shipping settings"}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 mt-2.5">
                            <button
                              type="button"
                              disabled={!ch.link}
                              onClick={() => sendDispatch(key, ch.link)}
                              className="admin-btn text-xs py-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
                              style={{ background: "#22c55e", color: "#fff" }}
                            >
                              <LuMessageCircle size={14} /> {ch.sentAt ? "Resend" : "Send"} <LuExternalLink size={11} />
                            </button>
                            <button
                              type="button"
                              onClick={() => copyDispatch(key, ch.text)}
                              className="admin-btn admin-btn-secondary text-xs py-1.5"
                            >
                              {copied === key ? <><LuCircleCheck size={14} /> Copied</> : <><LuCopy size={14} /> Copy</>}
                            </button>
                            <button
                              type="button"
                              disabled={marking === key}
                              onClick={() => markDispatch(key, !ch.sentAt)}
                              className="admin-btn admin-btn-secondary text-xs py-1.5 disabled:opacity-40"
                            >
                              {marking === key ? (
                                <span className="spinner !w-3.5 !h-3.5 !border-2" />
                              ) : ch.sentAt ? (
                                <><LuUndo2 size={14} /> Mark unsent</>
                              ) : (
                                <><LuCircleCheck size={14} /> Mark sent</>
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-slate-400 px-4 py-5 text-center">Could not load dispatch links.</p>
              )}
            </div>

            {/* Items */}
            <div className="mb-5">
              <p className="text-sm font-semibold text-slate-700 mb-2 flex items-center gap-1.5"><LuPackage size={14} /> Items ({selected.items.length})</p>
              <div className="space-y-2">
                {selected.items.map((item, i) => {
                  const name = item.product?.nameEn || item.productSnapshot?.nameEn || "Product";
                  const img = item.productSnapshot?.designImageUrl || (item.product ? productImageUrl(item.product.images) : undefined);
                  const variantLabel = item.productSnapshot?.designNumber != null
                    ? formatVariantLabel(item.productSnapshot)
                    : formatVariantLabel({
                        color: item.variant?.color ?? item.productSnapshot?.color,
                        colorParts: item.variant?.colorParts ?? item.productSnapshot?.colorParts,
                        size: item.variant?.size ?? item.productSnapshot?.size,
                      });
                  return (
                    <div key={item.id || i} className="flex items-center gap-3 bg-slate-50 rounded-xl px-3 py-2">
                      <div className="w-11 h-11 rounded-lg bg-white border border-slate-200 overflow-hidden flex-shrink-0 flex items-center justify-center">
                        {img ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={img} alt={name} className="w-full h-full object-cover" />
                        ) : (
                          <LuPackage size={18} className="text-slate-300" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-slate-800 truncate">{name}</p>
                        <p className="text-xs text-slate-400">
                          {omr(item.unitPrice)} &times; {item.quantity}
                          {variantLabel && <span className="ml-1 font-medium text-slate-500">{variantLabel}</span>}
                        </p>
                      </div>
                      <span className="text-sm font-medium text-slate-700 flex-shrink-0">{omr(item.total ?? item.unitPrice * item.quantity)}</span>
                    </div>
                  );
                })}
              </div>

              {/* Totals */}
              <div className="border-t border-slate-200 mt-3 pt-3 space-y-1 text-sm">
                <div className="flex justify-between text-slate-600"><span>Subtotal</span><span>{omr(selected.subtotal)}</span></div>
                <div className="flex justify-between text-slate-600"><span>Shipping</span><span>{Number(selected.shippingCost) === 0 ? "Free" : omr(selected.shippingCost)}</span></div>
                {(selected.appliedPromotions ?? []).map((p) => (
                  <div key={p.id} className="flex justify-between text-emerald-600"><span>Offer · {p.nameEn}</span><span>- {omr(p.discount)}</span></div>
                ))}
                {Number(selected.discount) - Number(selected.promotionDiscount ?? 0) > 0.0005 && (
                  <div className="flex justify-between text-emerald-600"><span>Discount {selected.couponCode && `(${selected.couponCode})`}</span><span>- {omr(Number(selected.discount) - Number(selected.promotionDiscount ?? 0))}</span></div>
                )}
                {Number(selected.taxTotal ?? 0) > 0 && (
                  <div className="flex justify-between text-slate-500"><span>{selected.pricesIncludeTax === false ? "VAT" : "Includes VAT"}</span><span>{omr(selected.taxTotal ?? 0)}</span></div>
                )}
                <div className="flex justify-between font-semibold text-base text-slate-800 pt-1"><span>Total</span><span>{omr(selected.total)}</span></div>
                {Number(selected.refundedAmount ?? 0) > 0 && (
                  <div className="flex justify-between text-rose-600"><span>Refunded</span><span>- {omr(selected.refundedAmount ?? 0)}</span></div>
                )}
                {selected.invoiceNumber && (
                  <p className="text-xs text-slate-400 pt-1 flex items-center gap-1"><LuFileText size={12} /> Invoice {selected.invoiceNumber}</p>
                )}
              </div>
            </div>

            {/* Returns on this order (each one a credit note) */}
            {(selected.refunds?.length ?? 0) > 0 && (
              <div className="mb-5">
                <p className="text-sm font-semibold text-slate-700 mb-2 flex items-center gap-1.5"><LuUndo2 size={14} /> Returns ({selected.refunds!.length})</p>
                <div className="space-y-2">
                  {selected.refunds!.map((r) => {
                    const units = (r.items ?? []).reduce((s, it) => s + Number(it.quantity || 0), 0);
                    return (
                      <div key={r.id} className="flex items-center gap-3 bg-rose-50/60 rounded-xl px-3 py-2 text-sm">
                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-slate-800">
                            {omr(r.amount)} · {units} item{units === 1 ? "" : "s"} · {methodLabels(r.method).en}
                            {r.restocked === false && <span className="ml-1 text-xs text-amber-700">(damaged, not restocked)</span>}
                          </p>
                          <p className="text-xs text-slate-500 truncate">
                            {fmtDate(r.createdAt)}
                            {r.creditNoteNumber && ` · ${r.creditNoteNumber}`}
                            {r.exchangeOrderNumber && ` · exchanged for ${r.exchangeOrderNumber}`}
                            {r.reason && ` · ${r.reason}`}
                          </p>
                        </div>
                        <button onClick={() => printCreditNote(r)} className="admin-btn admin-btn-secondary !px-2.5 !py-1.5 text-xs" title="Print credit note">
                          <LuPrinter size={13} /> Credit note
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Payment details */}
            {selected.payments?.length > 0 && (
              <div className="bg-slate-50 rounded-xl p-4 mb-5">
                <p className="text-xs font-semibold text-slate-500 uppercase mb-2 flex items-center gap-1.5"><LuWallet size={13} /> Payment</p>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-600">{methodLabels(selected.payments[0].method).en}</span>
                  <span className={`badge ${payColors[selected.payments[0].status] || "badge-unpaid"}`}>{payLabel(selected.payments[0].status)}</span>
                </div>
                {selected.payments[0].transactionId && (
                  <p className="text-xs text-slate-400 mt-1">Transaction ID: <span className="font-mono">{selected.payments[0].transactionId}</span></p>
                )}
              </div>
            )}

            {/* Update order status */}
            <div className="mb-5">
              <p className="text-sm font-semibold text-slate-700 mb-2">Update Status</p>
              <div className="flex flex-wrap gap-2">
                {ORDER_STATUSES.map((s) => (
                  <button
                    key={s}
                    disabled={updating || selected.status === s}
                    onClick={() => handleStatusClick(s)}
                    className={`text-xs px-3 py-1.5 rounded-lg font-medium disabled:opacity-40 disabled:cursor-not-allowed ${
                      selected.status === s
                        ? "bg-indigo-600 text-white"
                        : DESTRUCTIVE.includes(s)
                        ? "bg-red-50 text-red-600 hover:bg-red-100"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {statusLabel(s)}
                  </button>
                ))}
              </div>
            </div>

            {/* Update payment status */}
            <div className="mb-5">
              <p className="text-sm font-semibold text-slate-700 mb-2">Payment Status</p>
              <div className="flex flex-wrap gap-2">
                {PAYMENT_STATUSES.map((s) => (
                  <button
                    key={s}
                    disabled={updating || selected.paymentStatus === s}
                    onClick={() => applyPayment(s)}
                    className={`text-xs px-3 py-1.5 rounded-lg font-medium disabled:opacity-40 disabled:cursor-not-allowed ${
                      selected.paymentStatus === s ? "bg-emerald-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {payLabel(s)}
                  </button>
                ))}
              </div>
            </div>

            {/* Notes */}
            <div>
              <p className="text-sm font-semibold text-slate-700 mb-2">Internal Notes</p>
              <textarea
                className="admin-input min-h-[72px] resize-y"
                placeholder="Add a note about this order..."
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
              />
              <div className="flex justify-end mt-2">
                <button
                  onClick={saveNotes}
                  disabled={savingNotes || notesDraft === (selected.notes || "")}
                  className="admin-btn admin-btn-primary text-xs disabled:opacity-40"
                >
                  {savingNotes ? <span className="spinner !w-4 !h-4 !border-2" /> : <LuSave size={14} />} Save Note
                </button>
              </div>
            </div>
          </div>
        )}
      </AdminModal>

      {/* Partial / full return of this order's items */}
      {selected && (
        <ReturnModal
          open={returnOpen}
          orderNumber={selected.orderNumber}
          onClose={() => setReturnOpen(false)}
          onDone={() => { openDetailById(selected.id); load(); loadStats(); }}
        />
      )}

      {/* Destructive status confirmation */}
      <AdminModal
        open={!!confirmStatus}
        onClose={() => setConfirmStatus(null)}
        className="!max-w-md"
        title={confirmStatus === "REFUNDED" ? "Refund this order?" : "Cancel this order?"}
        footer={
          <>
            <button onClick={() => setConfirmStatus(null)} className="admin-btn admin-btn-secondary">Keep Order</button>
            <button
              onClick={() => confirmStatus && applyStatus(confirmStatus)}
              disabled={updating}
              className="admin-btn admin-btn-danger disabled:opacity-40"
            >
              {updating ? <span className="spinner !w-4 !h-4 !border-2" /> : <LuBan size={15} />} Confirm: {confirmStatus ? statusLabel(confirmStatus) : ""}
            </button>
          </>
        }
      >
        <div className="text-center">
          <div className="w-12 h-12 rounded-full bg-red-100 flex items-center justify-center mx-auto mb-4">
            {confirmStatus === "REFUNDED" ? <LuBan size={24} className="text-red-600" /> : <LuTriangleAlert size={24} className="text-red-600" />}
          </div>
          <p className="text-sm text-slate-500">
            Order <span className="font-mono font-medium">{selected?.orderNumber}</span> will be marked as{" "}
            <span className="font-medium">{confirmStatus ? statusLabel(confirmStatus) : ""}</span>. This notifies the customer.
          </p>
          {confirmStatus === "REFUNDED" && selected?.paymentStatus === "PAID" && (
            <p className="text-sm text-slate-600 mt-3 bg-slate-50 rounded-xl p-3">
              Only some items coming back?{" "}
              <button
                onClick={() => { setConfirmStatus(null); setReturnOpen(true); }}
                className="font-medium text-indigo-600 hover:underline"
              >
                Return individual items instead
              </button>{" "}
             (e.g. 1 of 4) and keep the rest of the order.
            </p>
          )}
        </div>
      </AdminModal>
    </div>
  );
}

export default function OrdersPage() {
  return (
    <Suspense fallback={<div className="flex justify-center py-16"><div className="spinner" /></div>}>
      <OrdersView />
    </Suspense>
  );
}
