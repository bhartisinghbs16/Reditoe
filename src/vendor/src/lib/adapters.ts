import { img, type PhotoKey } from "@/lib/images";
import { mediaUrl } from "@/lib/api";
import type {
  FoodType,
  MenuItem,
  MenuItemDraft,
  Offer,
  OrderStage,
  VendorOrder,
} from "@/lib/store";

/**
 * Backend shapes → the app's domain types.
 *
 * The API and the screens disagree in small ways — the API spells statuses
 * "Waiting for Confirmation" and lowercases payment methods, and its documents
 * carry fields the screens don't use. Translating in one place keeps that
 * disagreement out of the components, and means a backend rename is a change
 * here rather than across eleven screens.
 */

/* ── Photography ────────────────────────────────────────────────────────── */

const PHOTO_KEYS: PhotoKey[] = [
  "biryani",
  "curryBread",
  "buns",
  "meatTomato",
  "samosa",
  "thali",
  "noodles",
  "idli",
];

/**
 * The seeded catalogue has no photographs yet. Rather than leave grey holes,
 * fall back to a stand-in chosen by the item's name — deterministic, so an
 * item keeps the same picture between renders and screens.
 */
function fallbackPhoto(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return img(PHOTO_KEYS[hash % PHOTO_KEYS.length], 400);
}

/**
 * A real uploaded image wins; otherwise the stand-in.
 *
 * The upload is resolved first. It arrives relative ("/uploads/…"), and the
 * test used to be for an absolute URL alone — so every genuine photograph
 * failed it and was replaced by a stand-in chosen from the item's name. That
 * is the "a different image appears" fault: the upload had worked, and the
 * screen was throwing it away.
 */
export function photoFor(name: string, image?: string | null) {
  return mediaUrl(image) ?? fallbackPhoto(name);
}

/* ── Orders ─────────────────────────────────────────────────────────────── */

/** API status → the five stages a vendor actually drives. */
const STAGE_BY_STATUS: Record<string, OrderStage> = {
  Pending: "new",
  "Waiting for Confirmation": "new",
  "Order Confirmed": "preparing",
  "In Progress": "preparing",
  Processing: "preparing",
  Preparing: "preparing",
  Ready: "ready",
  OnWay: "picked",
  Delivered: "delivered",
  Cancelled: "cancelled",
  RiderRejected: "cancelled",
};

/** The stage the vendor is moving to → the status the API settles on. */
export const STATUS_BY_STAGE: Record<OrderStage, string> = {
  new: "Waiting for Confirmation",
  preparing: "Processing",
  ready: "Ready",
  picked: "OnWay",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

/**
 * The order lifecycle the API enforces, mirrored from the state machine in
 * `controllers/vendorController.js`. It rejects any PATCH that skips a hop —
 * a new order cannot go straight to Processing, it has to be confirmed first.
 */
const TRANSITIONS: Record<string, string[]> = {
  "Waiting for Confirmation": ["Order Confirmed", "Cancelled"],
  Pending: ["Order Confirmed", "Processing", "Cancelled"],
  "Order Confirmed": ["Processing", "Cancelled"],
  Processing: ["Ready", "Cancelled"],
  Preparing: ["Ready", "Cancelled"],
  // The handover has its own endpoint (Pickup Done); a PATCH may only cancel.
  Ready: ["Cancelled"],
  OnWay: [],
  Delivered: [],
  Cancelled: [],
};

/**
 * The statuses to walk through to get from `current` to `target`.
 *
 * One vendor tap ("Accept Order") can be two API hops, so this returns the
 * whole path and the caller PATCHes it in order. Empty when already there;
 * null when the API offers no route at all, which is how a terminal order
 * refuses to move.
 */
export function transitionPath(current: string, target: string): string[] | null {
  if (current === target) return [];

  const queue: string[][] = [[current]];
  const seen = new Set([current]);

  while (queue.length) {
    const path = queue.shift()!;
    const last = path[path.length - 1];

    for (const next of TRANSITIONS[last] ?? []) {
      if (seen.has(next)) continue;
      const extended = [...path, next];
      if (next === target) return extended.slice(1);
      seen.add(next);
      queue.push(extended);
    }
  }

  return null;
}

export function toStage(status: string | undefined): OrderStage {
  return (status && STAGE_BY_STATUS[status]) || "new";
}

/**
 * Addresses arrive in three shapes: a plain string, an order's delivery
 * address (`address`/`city`/`pincode`), and a restaurant's nested document
 * (`street`/`city`/`state`/`zipCode`). Flatten all three.
 */
function joinAddress(address: any, fallback = "No address set"): string {
  if (!address) return fallback;
  if (typeof address === "string") return address.trim() || fallback;

  const parts = [
    address.address ?? address.street,
    address.landmark,
    address.city,
    address.state,
    address.pincode ?? address.zipCode,
  ]
    .filter(Boolean)
    .map(String);

  return parts.length ? parts.join(", ") : fallback;
}

/** The size and extras chosen for one line, as the kitchen needs to read them. */
function lineChoices(line: any): string | undefined {
  const groups: any[] = Array.isArray(line?.selectedModifiers) ? line.selectedModifiers : [];
  const addons: any[] = Array.isArray(line?.selectedAddons) ? line.selectedAddons : [];
  const names = [
    ...groups.flatMap((group) => (group?.options ?? []).map((option: any) => option?.name)),
    ...addons.map((addon) => addon?.name),
  ]
    .filter(Boolean)
    .map(String);
  // Add-ons can be recorded both ways on one line.
  return names.length ? [...new Set(names)].join(", ") : undefined;
}

export function toOrder(raw: any, kitchenPrep = 20): VendorOrder {
  const items: any[] = Array.isArray(raw?.items) ? raw.items : [];
  const customer = raw?.userId ?? {};
  const rider = raw?.rider;

  const subtotal = Number(raw?.subtotal ?? 0);
  /**
   * `gstAndPackaging` is the whole tax charge on the order - GST on the food,
   * GST on the delivery and platform fees, and packaging. `tax` is only the
   * food's share of it, so it is the fallback rather than the first choice.
   * This used to read the full figure as the packaging charge while showing
   * `tax` beside it, which billed the food's GST twice over.
   */
  const tax = Number(raw?.gstAndPackaging ?? raw?.tax ?? 0);
  const deliveryFee = Number(raw?.deliveryFee ?? 0);
  const packaging = Number(raw?.packagingFee ?? 0);

  return {
    // The routable id and the human one are different things on this API.
    id: String(raw?.id ?? raw?._id ?? ""),
    reference: String(raw?.orderNumber ?? raw?.id ?? raw?._id ?? ""),
    customer: customer?.name ?? "Customer",
    phone: customer?.phone ?? "—",
    address: joinAddress(raw?.deliveryAddress, "No address on the order"),
    placedAt: raw?.createdAt ?? new Date().toISOString(),
    stage: toStage(raw?.status),
    // Kept raw because the API's transition rules are expressed in its own
    // statuses, and several of them collapse into one vendor stage.
    apiStatus: String(raw?.status ?? "Waiting for Confirmation"),
    lines: items.map((line) => {
      const food = line?.foodItemId ?? {};
      const name = line?.name ?? food?.name ?? "Item";
      return {
        name,
        quantity: Number(line?.quantity ?? 1),
        price: Number(line?.price ?? food?.price ?? 0),
        veg: (food?.foodType ?? "veg") === "veg",
        image: photoFor(name, food?.image),
        note: lineChoices(line),
      };
    }),
    subtotal,
    foodGst: Number(raw?.tax ?? 0),
    tax,
    deliveryFee,
    packaging,
    platformFee: Number(raw?.platformFee ?? 0),
    tip: Number(raw?.tip ?? 0),
    discount: Number(raw?.discount ?? 0),
    couponCode: String(raw?.couponCode ?? ""),
    walletUsed: Number(raw?.walletUsed ?? 0),
    total: Number(raw?.total ?? subtotal + tax + deliveryFee + packaging),
    payment:
      raw?.paymentMethod === "cod" ? "COD" : raw?.paymentMethod === "wallet" ? "Wallet" : "Online",
    paid: raw?.paymentStatus === "paid",
    // An order is as slow as its slowest dish.
    prepMinutes:
      Math.max(0, ...items.map((line) => Number(line?.foodItemId?.preparationTime) || 0)) ||
      kitchenPrep,
    rider: rider?.name
      ? { name: rider.name, phone: rider.phone || "", vehicle: rider.vehicle || "" }
      : undefined,
    timeline: (Array.isArray(raw?.timeline) ? raw.timeline : [])
      .filter((entry: any) => entry?.status && entry?.timestamp)
      .map((entry: any) => ({
        status: String(entry.status),
        at: String(entry.timestamp),
        message: String(entry.message ?? ""),
      })),
    cancelReason: raw?.cancellationReason || undefined,
    notes: raw?.notes ? [String(raw.notes)] : undefined,
  };
}

/* ── Menu ───────────────────────────────────────────────────────────────── */

const FOOD_TYPE_LABEL: Record<FoodType, string> = {
  veg: "Veg",
  "non-veg": "Non-Veg",
  egg: "Eggetarian",
};

export function toMenuItem(raw: any): MenuItem {
  const name = raw?.name ?? "Item";
  const available = raw?.isAvailable !== false;

  const foodType: FoodType =
    raw?.foodType === "non-veg" || raw?.foodType === "egg" ? raw.foodType : "veg";

  return {
    id: String(raw?._id ?? raw?.id ?? ""),
    name,
    description: String(raw?.description ?? ""),
    category: raw?.category || "Uncategorised",
    subCategory: FOOD_TYPE_LABEL[foodType],
    price: Number(raw?.price ?? 0),
    veg: foodType === "veg",
    foodType,
    available,
    // The API has one availability flag, not separate visibility and stock.
    inStock: available,
    image: photoFor(name, raw?.image),
    hasPhoto: Boolean(mediaUrl(raw?.image)),
    prepMinutes: Number(raw?.preparationTime ?? 0),
    availableFrom: String(raw?.availableFrom ?? ""),
    availableTo: String(raw?.availableTo ?? ""),
    availableDays: Array.isArray(raw?.availableDays) ? raw.availableDays.map(String) : [],
    addons: (Array.isArray(raw?.addons) ? raw.addons : []).map((addon: any) => ({
      name: String(addon?.name ?? ""),
      price: Number(addon?.price ?? 0),
      // Read as "not false" so add-ons stored before the field existed stay
      // on sale rather than all switching off at once.
      available: addon?.isAvailable !== false,
    })),
    // Variants live in the API's modifierGroups.
    variants: (Array.isArray(raw?.modifierGroups) ? raw.modifierGroups : [])
      // The menu endpoint synthesises a group out of an item's add-ons when it
      // has no real variants. Reading that back would turn every add-on into a
      // variant on the next save, and leave the item carrying both.
      .filter((group: any) => String(group?._id ?? "") !== "legacy-addons")
      .map((group: any) => ({
        name: String(group?.name ?? ""),
        required: Boolean(group?.required),
        options: (Array.isArray(group?.options) ? group.options : []).map((option: any) => ({
          name: String(option?.name ?? ""),
          price: Number(option?.price ?? 0),
          isDefault: Boolean(option?.isDefault),
        })),
      })),
    createdAt: raw?.createdAt ?? undefined,
    updatedAt: raw?.updatedAt ?? undefined,
    tags: Array.isArray(raw?.tags) ? raw.tags.map(String) : [],
    spiceLevel: String(raw?.spiceLevel ?? ""),
  };
}

/** The app's draft → the body `POST/PATCH /vendor/menu` expects. */
export function fromMenuItemDraft(draft: MenuItemDraft) {
  return {
    name: draft.name.trim(),
    price: draft.price,
    description: draft.description.trim(),
    category: draft.category.trim() || "Uncategorised",
    foodType: draft.foodType,
    preparationTime: draft.prepMinutes,
    isAvailable: draft.available,
    // Sent even when blank: clearing a window has to reach the API as "no
    // window" rather than being dropped and leaving yesterday's hours in place.
    availableFrom: draft.availableFrom.trim(),
    availableTo: draft.availableTo.trim(),
    // Sent even when empty, for the same reason as the window: clearing
    // "Specific Days" has to reach the API rather than leaving last week's
    // days in place.
    availableDays: draft.availableDays ?? [],
    tags: draft.tags,
    spiceLevel: draft.spiceLevel,
    // Only when the photo was changed, so saving other edits never blanks it.
    ...(draft.image !== undefined ? { image: draft.image } : {}),
    addons: draft.addons
      .filter((addon) => addon.name.trim())
      .map((addon) => ({
        name: addon.name.trim(),
        price: addon.price,
        isAvailable: addon.available,
      })),
    modifierGroups: draft.variants
      .filter((group) => group.name.trim() && group.options.length > 0)
      .map((group) => {
        const options = group.options.filter((option) => option.name.trim());
        // Exactly one default. The API enforces this too, but sending a group
        // with none would let it pick, and the vendor would see a different
        // answer than the one they left on screen.
        const chosen = options.findIndex((option) => option.isDefault);
        const defaultIndex = chosen === -1 ? 0 : chosen;
        return {
          name: group.name.trim(),
          required: group.required,
          minSelect: group.required ? 1 : 0,
          maxSelect: 1,
          // The wizard prices variants the way a menu does — "Half ₹120, Full
          // ₹220" is what each size costs, not what it adds. Without this the
          // API added the size's price to the dish's and billed both.
          priceMode: "absolute" as const,
          options: options.map((option, index) => ({
            name: option.name.trim(),
            price: option.price,
            isAvailable: true,
            isDefault: index === defaultIndex,
          })),
        };
      }),
  };
}

/* ── Coupons ────────────────────────────────────────────────────────────── */

const OFFER_TINTS = ["violet", "green", "amber", "red", "blue", "teal"] as const;

function shortDate(value: string | Date | undefined) {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  // Two-digit year: the offer card gives this a third of a phone's width,
  // and a four-digit year pushed the date into an ellipsis.
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "2-digit" });
}

/**
 * A coupon carries dates, not a status, so the three tabs the Offers screen
 * shows are derived here: expired after it ends, inactive while switched off,
 * scheduled before it starts, active in between.
 */
export function toOffer(raw: any, index: number): Offer {
  const start = raw?.startDate ? new Date(raw.startDate) : null;
  const end = raw?.endDate ?? raw?.expiryDate ? new Date(raw.endDate ?? raw.expiryDate) : null;
  const now = Date.now();

  const scheduled = !!start && start.getTime() > now;
  const expired = !!end && end.getTime() < now;
  const status: Offer["status"] = expired
    ? "Expired"
    : raw?.isActive === false
      ? "Inactive"
      : scheduled
        ? "Scheduled"
        : "Active";

  const percentage = (raw?.discountType ?? raw?.type) === "percentage";
  const value = Number(raw?.discountValue ?? 0);
  const used = Number(raw?.usedCount ?? 0);

  let startsIn: Offer["startsIn"];
  if (scheduled && start) {
    const minutes = Math.max(0, Math.round((start.getTime() - now) / 60_000));
    startsIn = {
      days: Math.floor(minutes / 1440),
      hours: Math.floor((minutes % 1440) / 60),
      mins: minutes % 60,
    };
  }

  return {
    id: String(raw?._id ?? raw?.id ?? raw?.code ?? index),
    code: String(raw?.code ?? "—"),
    badge: percentage ? `${value}%` : `₹${value}`,
    badgeSub: "OFF",
    description: raw?.description || raw?.name || "",
    validityLabel: scheduled ? "Starts on" : "Valid till",
    validity: shortDate(scheduled ? (start ?? undefined) : (end ?? undefined)),
    minOrder: Number(raw?.minOrderAmount ?? raw?.minOrderValue ?? 0),
    used,
    // Filled in by the store from the orders the code was used on.
    discountGiven: 0,
    status,
    tint: OFFER_TINTS[index % OFFER_TINTS.length],
    startsIn,
    active: raw?.isActive !== false,
    // An older server does not say; it refuses what is not the vendor's.
    canManage: raw?.canManage !== false,
    terms: {
      percentage,
      value,
      maxDiscount: Number(raw?.maxDiscountAmount ?? raw?.maxDiscount) || null,
      endDate: end ? end.toISOString() : null,
      description: raw?.description ?? "",
      issued: (raw?.assignedUsers?.length ?? 0) > 0,
    },
  };
}

/* ── Payments ───────────────────────────────────────────────────────────── */

function dayLabel(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value);
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function clockLabel(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value);
  return date.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true });
}

/** What each withdrawal status means to the person waiting for the money. */
const PAYOUT_STATUS: Record<string, "Paid" | "Processing" | "Pending" | "Rejected"> = {
  pending: "Pending",
  approved: "Processing",
  processed: "Paid",
  rejected: "Rejected",
};

/** Midnight at the start of the day `daysAgo` days back, on this phone's clock. */
function dayStart(daysAgo = 0) {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - daysAgo);
  return date.getTime();
}

const sold = (list: VendorOrder[]) => list.reduce((sum, order) => sum + order.total, 0);

/**
 * The Payments screen: balances from `/vendor/withdrawals/summary`, and sales
 * counted from the orders already loaded.
 *
 * Sales used to come from `/vendor/stats`, whose total is everything ever sold
 * - so "Today's Sales" was the lifetime figure - and whose days are cut at
 * midnight in London, which is half past five in the morning here.
 */
export function toPayments(summary: any, withdrawals: any[], orders: VendorOrder[]) {
  const settled = orders.filter((order) => order.stage === "delivered");
  const since = (from: number) =>
    settled.filter((order) => new Date(order.placedAt).getTime() >= from);

  const today = since(dayStart());
  const week = since(dayStart(6));
  const monthStart = new Date(dayStart());
  monthStart.setDate(1);
  const month = since(monthStart.getTime());

  const weekSeries = Array.from({ length: 7 }, (_, index) => {
    const from = dayStart(6 - index);
    const to = dayStart(5 - index);
    return {
      label: new Date(from).toLocaleDateString("en-IN", { weekday: "short" }),
      value: sold(
        week.filter((order) => {
          const at = new Date(order.placedAt).getTime();
          return at >= from && at < to;
        })
      ),
    };
  });

  const withdrawable = Number(summary?.withdrawable ?? 0);
  const unsettled = Number(summary?.unsettledEarnings ?? 0);
  const withdrawn = Number(summary?.alreadyWithdrawn ?? 0);
  const confirmed = Number(summary?.confirmedEarnings ?? 0);
  const pending = Number(summary?.pendingWithdrawals ?? 0);

  const orderRows = settled.map((order) => ({
    id: `order-${order.id}`,
    at: `${dayLabel(order.placedAt)}\n${clockLabel(order.placedAt)}`,
    ref: `#${order.reference}`,
    type: "Order",
    sub: (() => {
      const items = order.lines.reduce((sum, line) => sum + line.quantity, 0);
      return `${items} item${items === 1 ? "" : "s"}`;
    })(),
    amount: order.total,
    status: "Completed" as const,
    detail: undefined as string | undefined,
    when: new Date(order.placedAt).getTime(),
  }));

  const payoutRows = withdrawals.map((entry: any, index: number) => {
    const raised = entry?.requestedAt ?? entry?.createdAt ?? Date.now();
    const account = String(entry?.bankDetailsSnapshot?.accountNumber ?? "").slice(-4);
    return {
      id: `payout-${entry?._id ?? entry?.id ?? index}`,
      at: `${dayLabel(raised)}\n${clockLabel(raised)}`,
      ref: String(entry?.withdrawalId ?? entry?._id ?? "Payout"),
      type: "Payout",
      sub: account ? `To account ending ${account}` : "To bank",
      amount: -Math.abs(Number(entry?.amount ?? 0)),
      status: PAYOUT_STATUS[entry?.status] ?? ("Pending" as const),
      detail: entry?.rejectionReason
        ? `Reason: ${entry.rejectionReason}`
        : entry?.transactionReference
          ? `Reference: ${entry.transactionReference}`
          : undefined,
      when: new Date(raised).getTime(),
    };
  });

  return {
    walletBalance: withdrawable,
    today: {
      earnings: sold(today),
      orders: today.length,
      items: today.reduce(
        (sum, order) => sum + order.lines.reduce((lines, line) => lines + line.quantity, 0),
        0
      ),
    },
    availableBalance: withdrawable,
    week: { earnings: sold(week), orders: week.length },
    month: { earnings: sold(month), orders: month.length },
    lifetime: Number(summary?.lifetimeEarnings ?? confirmed + unsettled),
    weekSeries,
    // Settlement fields exactly as the API names them, so the total below is
    // the platform's own figure rather than one this app worked out.
    breakup: [
      { label: "Gross sales (all delivered orders)", value: sold(settled) },
      { label: "Not yet settled", value: unsettled },
      { label: "Confirmed earnings", value: confirmed },
      { label: "Already withdrawn", value: withdrawn },
      { label: "Withdrawals pending", value: pending },
    ],
    /** What the payout system says is actually withdrawable right now. */
    netLabel: "Available to withdraw",
    net: withdrawable,
    transactions: [...orderRows, ...payoutRows].sort((a, b) => b.when - a.when),
  };
}

/* ── Restaurant ─────────────────────────────────────────────────────────── */

const WEEK = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** "09:00" → "9:00 AM", which is how hours are said. */
export function clock12(value: string) {
  const [hours, minutes] = value.split(":").map(Number);
  if (!Number.isFinite(hours)) return value;
  const suffix = hours < 12 ? "AM" : "PM";
  return `${hours % 12 === 0 ? 12 : hours % 12}:${String(minutes || 0).padStart(2, "0")} ${suffix}`;
}

/** Today's opening hours in words, from the week the vendor set. */
function todaysHours(raw: any): string {
  const week: any[] = Array.isArray(raw?.workingHours) ? raw.workingHours : [];
  const today = week.find((entry) => entry?.day === WEEK[new Date().getDay()]);
  if (today?.closed) return "Closed today";
  const slots: any[] = today?.slots ?? [];
  if (slots.length) {
    return slots.map((slot) => `${clock12(slot.opensAt)} – ${clock12(slot.closesAt)}`).join(", ");
  }
  return raw?.openingHours || "Not set";
}

export function toVendorProfile(raw: any, fallbackEmail: string) {
  const address = raw?.address;
  const cuisines: string[] = (
    Array.isArray(raw?.cuisine) ? raw.cuisine : [raw?.cuisine]
  ).filter(Boolean);
  const bank = raw?.bankDetails;

  return {
    name: raw?.name ?? "Your restaurant",
    /*
     * The reference the server holds, not one derived here.
     *
     * This took the last twelve characters of the Mongo id while the admin
     * console took the last eight with a prefix, so the same outlet was
     * called two different things depending on which screen you were on.
     */
    outletId: String(
      raw?.outletId ?? `RES-${String(raw?._id ?? raw?.id ?? "").slice(-8).toUpperCase()}`
    ),
    id: String(raw?._id ?? raw?.id ?? "—"),
    rating: Number(raw?.rating ?? 0),
    reviews: Number(raw?.reviewCount ?? 0),
    eta: raw?.deliveryTime ?? `${raw?.estimatedDeliveryMinutes ?? 30} min`,
    cuisines: cuisines.length ? cuisines.join(", ") : "Not set",
    address: joinAddress(address),
    hours: todaysHours(raw),
    email: raw?.email || fallbackEmail,
    phone: String(raw?.phone ?? ""),
    description: String(raw?.description ?? ""),
    photo: "thali" as PhotoKey,
    image: mediaUrl(raw?.image),
    workingHours: Array.isArray(raw?.workingHours) ? raw.workingHours : [],
    // Null is "never set", which Number() would have read as zero minutes.
    prepMinutes: Number(raw?.currentPrepTimeMinutes) || null,
    packagingFee: Number.isFinite(Number(raw?.dailyPackagingFee))
      ? Number(raw.dailyPackagingFee)
      : null,
    verified: raw?.status === "approved" || raw?.isApproved === true,
    isOpen: raw?.isOpen !== false,
    bank: bank?.accountNumber
      ? {
          name: String(bank.bankName || "Your bank"),
          account: `XXXX XXXX ${String(bank.accountNumber).slice(-4)}`,
          ifsc: String(bank.ifsc || "—"),
          holder: String(bank.accountHolderName || ""),
        }
      : null,

    /**
     * The delivery area, which decides who may order here at all.
     *
     * The coordinates are the centre it is measured from; without them the
     * restaurant is not serviceable to anybody, however small the radius.
     */
    deliveryRadiusKm: Number(raw?.deliveryRadius ?? 0) || null,
    latitude: Number(address?.coordinates?.latitude) || null,
    longitude: Number(address?.coordinates?.longitude) || null,
  };
}
