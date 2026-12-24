/**
 * Backend payloads → the shapes the screens render.
 *
 * These are pure functions kept apart from the store so the mapping can be read
 * (and corrected) without wading through provider plumbing. Every one is
 * defensive: the API returns empty collections for a fresh account, and a
 * missing field must produce an empty screen rather than a crash.
 */

import { colors, type TintName } from "@/lib/theme";

/* ── Earnings ───────────────────────────────────────────────────────────── */

export interface EarningsTotals {
  total: number;
  /** From deliveries, after commission and any penalty. */
  orders: number;
  incentives: number;
  penalties: number;
}

export function toEarningsTotals(summary: any): EarningsTotals {
  const incentives = Number(summary?.totalIncentives) || 0;
  const total = Number(summary?.totalEarnings) || 0;
  return {
    total,
    // Not the delivery fees: those are before commission, so the parts came
    // to more than the total printed above them.
    orders: Math.max(0, total - incentives),
    incentives,
    penalties: Number(summary?.totalPenalties) || 0,
  };
}

export type PeriodName = "month" | "lastMonth" | "week" | "today";

export interface PeriodFigures {
  total: number;
  incentives: number;
  orders: number;
}

/** When each period starts and ends, on the phone's clock. Weeks begin on Monday. */
function periodRange(name: PeriodName, now = new Date()): [Date, Date | null] {
  const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
  if (name === "today") return [new Date(y, m, d), null];
  if (name === "week") return [new Date(y, m, d - ((now.getDay() + 6) % 7)), null];
  if (name === "month") return [new Date(y, m, 1), null];
  return [new Date(y, m - 1, 1), new Date(y, m, 1)];
}

/**
 * Earnings for each period. A server that does not send them yet leaves the
 * delivered orders on the phone to count from.
 */
export function toPeriods(
  periods: any,
  history: { payout: number; placedAt: string; deliveredAt?: string }[]
): Record<PeriodName, PeriodFigures> {
  const figures = (name: PeriodName): PeriodFigures => {
    const sent = periods?.[name];
    if (sent) {
      return {
        total: Number(sent.total) || 0,
        incentives: Number(sent.incentives) || 0,
        orders: Number(sent.orders) || 0,
      };
    }
    const [from, to] = periodRange(name);
    const rows = history.filter((order) => {
      const at = new Date(order.deliveredAt ?? order.placedAt);
      return at >= from && (!to || at < to);
    });
    return {
      total: rows.reduce((sum, order) => sum + order.payout, 0),
      incentives: 0,
      orders: rows.length,
    };
  };
  return {
    month: figures("month"),
    lastMonth: figures("lastMonth"),
    week: figures("week"),
    today: figures("today"),
  };
}

export function toEarningsBreakup({ total, incentives }: PeriodFigures) {
  const slices = [
    { label: "Order Earnings", amount: Math.max(0, total - incentives), color: colors.green[600] },
    { label: "Incentives", amount: incentives, color: colors.info.default },
  ].filter((slice) => slice.amount > 0);

  const sum = slices.reduce((n, s) => n + s.amount, 0) || 1;
  return slices.map((slice) => ({ ...slice, share: (slice.amount / sum) * 100 }));
}

/** `/rider/analytics` returns one point per weekday; the chart labels alternate. */
export function toEarningsSeries(daily: any[]): { label: string; value: number }[] {
  if (!Array.isArray(daily) || daily.length === 0) return [];
  return daily.map((point, index) => ({
    // Label every other point so the ticks do not collide at phone width.
    label: index % 2 === 0 ? String(point?.label ?? "") : "",
    value: Number(point?.value) || 0,
  }));
}

const dateTime = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}, ${d
    .toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true })
    .toUpperCase()}`;
};

export const formatDateTime = dateTime;

/** "24 Dec 2026", or a dash. */
const dateOnly = (iso: string | null | undefined) => {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

/** Earnings rows and payouts share the statement list on the Earnings screen. */
export function toTransactions(earnings: any[], withdrawals: any[]) {
  const credits = (earnings ?? []).map((row) => ({
    id: String(row?.id ?? row?.orderId ?? ""),
    title: row?.orderNumber ? `Order #${row.orderNumber}` : "Incentive",
    kind: row?.orderNumber ? "Order Earnings" : "Incentive",
    at: dateTime(row?.orderDate),
    amount: Number(row?.totalEarning) || 0,
    status: "Credited",
    icon: "bag-handle" as const,
    tint: "green" as TintName,
    sortAt: new Date(row?.orderDate ?? 0).getTime(),
  }));

  const debits = (withdrawals ?? []).map((row) => ({
    id: String(row?.id ?? ""),
    title: "Payout to Bank",
    kind: "Payout",
    at: dateTime(row?.createdAt),
    amount: -(Number(row?.amount) || 0),
    status: PAYOUT_STATUS[String(row?.status)] === "Success" ? "Debited" : (PAYOUT_STATUS[String(row?.status)] ?? "Processing"),
    icon: "card" as const,
    tint: "blue" as TintName,
    sortAt: new Date(row?.createdAt ?? 0).getTime(),
  }));

  return [...credits, ...debits].sort((a, b) => b.sortAt - a.sortAt).slice(0, 8);
}

/* ── Payouts ────────────────────────────────────────────────────────────── */

/** The app's four-stop tracker reads these; the API's enum is wider. */
const PAYOUT_STATUS: Record<string, "Processing" | "Success" | "Failed"> = {
  pending: "Processing",
  processing: "Processing",
  approved: "Processing",
  processed: "Success",
  rejected: "Failed",
  cancelled: "Failed",
};

export interface Payout {
  id: string;
  amount: number;
  /** When it was asked for. */
  at: string;
  day: string;
  status: "Processing" | "Success" | "Failed";
  /** How far along the tracker it is: requested, processing, paid. */
  step: 0 | 1 | 2;
  /** The bank's reference, once there is one. */
  reference: string;
  /** When it was paid or turned down. */
  processedAt: string;
  /** Why it did not go through. */
  reason: string;
  /** The account it went to, which may not be the one on file now. */
  bank: { name: string; accountMasked: string; ifsc: string; holder: string };
}

export function toPayouts(withdrawals: any[]): Payout[] {
  return (withdrawals ?? []).map((row) => {
    const status = PAYOUT_STATUS[String(row?.status)] ?? "Processing";
    const last4 = String(row?.bankDetails?.accountNumber ?? "").slice(-4);
    return {
      id: String(row?.withdrawalId ?? row?.id ?? "—"),
      amount: Number(row?.amount) || 0,
      at: dateTime(row?.createdAt),
      day: dateOnly(row?.createdAt),
      status,
      step: status === "Success" ? 2 : row?.status === "pending" ? 0 : 1,
      reference: String(row?.transactionReference || "—"),
      processedAt: dateTime(row?.processedAt),
      reason: String(row?.rejectionReason ?? ""),
      bank: {
        name: row?.bankDetails?.bankName ?? "",
        accountMasked: last4 ? `••••• ${last4}` : "",
        ifsc: row?.bankDetails?.ifsc ?? row?.bankDetails?.ifscCode ?? "",
        holder: row?.bankDetails?.accountHolderName ?? "",
      },
    };
  });
}

export function toPayoutTotals(withdrawals: any[], wallet: any) {
  const sum = (predicate: (row: any) => boolean) =>
    (withdrawals ?? []).filter(predicate).reduce((n, row) => n + (Number(row?.amount) || 0), 0);

  return {
    total: sum(() => true) || Number(wallet?.totalWithdrawals) || 0,
    success: sum((r) => r?.status === "processed"),
    processing: sum((r) => ["pending", "processing", "approved"].includes(String(r?.status))),
    failed: sum((r) => ["rejected", "cancelled"].includes(String(r?.status))),
  };
}

/* ── Documents ──────────────────────────────────────────────────────────── */

export interface RiderDocument {
  id: string;
  title: string;
  purpose: string;
  status: "Verified" | "Pending" | "Rejected" | "Expired";
  expiry: string;
  number: string;
  uploadedOn: string;
  /** A dash until it has been verified. */
  verifiedOn: string;
  /** What was wrong with it, when it was turned down. */
  note: string;
  /** Where the file is; empty when the app cannot open it. */
  url: string;
  icon: string;
  tint: string;
}

/** The API keys documents by name; the screen renders an ordered list. */
const DOCUMENT_META: Record<string, { title: string; purpose: string; icon: string; tint: TintName }> = {
  aadhaar: { title: "Aadhaar Card", purpose: "Government ID Proof", icon: "id-card", tint: "violet" },
  aadhaarFront: { title: "Aadhaar (Front)", purpose: "Government ID Proof", icon: "id-card", tint: "violet" },
  aadhaarBack: { title: "Aadhaar (Back)", purpose: "Government ID Proof", icon: "id-card", tint: "violet" },
  pan: { title: "PAN Card", purpose: "Permanent Account Number", icon: "person", tint: "blue" },
  drivingLicense: { title: "Driving License", purpose: "Driving License (Two Wheeler)", icon: "car-sport", tint: "amber" },
  vehicleRC: { title: "Vehicle Registration (RC)", purpose: "Registration Certificate", icon: "bicycle", tint: "red" },
  vehicleInsurance: { title: "Vehicle Insurance", purpose: "Insurance Certificate", icon: "shield-checkmark", tint: "orange" },
  vehiclePhoto: { title: "Vehicle Photo", purpose: "The vehicle you ride", icon: "camera", tint: "red" },
  pucCertificate: { title: "Pollution Certificate (PUC)", purpose: "PUC Certificate", icon: "leaf", tint: "teal" },
  passbookCancelledCheque: { title: "Passbook / Cancelled Cheque", purpose: "Bank Account Proof", icon: "business", tint: "slate" },
  photo: { title: "Your Photo", purpose: "Profile Photo", icon: "person-circle", tint: "violet" },
  selfie: { title: "Your Photo", purpose: "Profile Photo", icon: "person-circle", tint: "violet" },
  gst: { title: "GST Certificate", purpose: "Tax Registration", icon: "document-text", tint: "teal" },
  fssaiLicense: { title: "FSSAI Licence", purpose: "Food Safety Licence", icon: "document-text", tint: "teal" },
};

const DOCUMENT_STATUS: Record<string, RiderDocument["status"]> = {
  verified: "Verified",
  pending: "Pending",
  rejected: "Rejected",
};

export function toDocuments(documents: any, kycStatus: string): RiderDocument[] {
  if (!documents || typeof documents !== "object") return [];

  return Object.entries(documents)
    .filter(([, value]) => value && typeof value === "object")
    .map(([key, value]: [string, any]) => {
      const meta = DOCUMENT_META[key] ?? {
        title: key,
        purpose: "Document",
        icon: "document-text",
        tint: "slate" as TintName,
      };
      const url = typeof value?.url === "string" ? value.url : "";
      const expired = value?.expiryDate && new Date(value.expiryDate).getTime() < Date.now();
      // A server without per-document answers says only "uploaded".
      const status =
        DOCUMENT_STATUS[String(value?.status)] ??
        (kycStatus === "approved" && url ? "Verified" : "Pending");

      return {
        id: key,
        title: meta.title,
        purpose: meta.purpose,
        status: expired && status === "Verified" ? "Expired" : status,
        expiry: dateOnly(value?.expiryDate),
        number: value?.number ? String(value.number) : "Not recorded",
        uploadedOn: dateOnly(value?.uploadedAt),
        verifiedOn: status === "Verified" ? dateOnly(value?.verifiedAt) : "—",
        note: String(value?.note ?? ""),
        url: /^https?:/.test(url) ? url : "",
        icon: meta.icon,
        tint: meta.tint,
      } as RiderDocument;
    });
}
