"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import type { PhotoKey } from "@/lib/images";
import type { TintName } from "@/lib/theme";
import {
  announceNewOrders,
  prepareOrderAlerts,
  resetOrderAlerts,
} from "@/lib/order-alerts";
import {
  ApiError,
  api,
  loadToken,
  sendOtp as apiSendOtp,
  verifyOtp as apiVerifyOtp,
  logout as apiLogout,
  setToken,
  setUnauthorizedHandler,
  type SessionUser,
} from "@/lib/api";
import { registerForPush, unregisterForPush } from "@/lib/push";
import { Alert } from "@/lib/alert";
import {
  STATUS_BY_STAGE,
  fromMenuItemDraft,
  toMenuItem,
  toOffer,
  toOrder,
  toPayments,
  toVendorProfile,
  transitionPath,
} from "@/lib/adapters";
import { currencyCompact } from "@/lib/format";

/**
 * Vendor state.
 *
 * Every screen reads through this provider, so it is the only place that knows
 * the app talks to an API at all. It owns the session, everything the backend
 * serves (restaurant, orders, menu, coupons, payouts) and the writes that
 * change them.
 */

/* ── Types ──────────────────────────────────────────────────────────────── */

/** The lifecycle a vendor actually drives, in order. */
export type OrderStage = "new" | "preparing" | "ready" | "picked" | "delivered" | "cancelled";

export interface OrderLine {
  name: string;
  quantity: number;
  price: number;
  veg: boolean;
  /** Resolved URL — an uploaded photo, or a deterministic stand-in. */
  image: string;
  /** The size and extras chosen, and anything the customer asked for. */
  note?: string;
}

/** One step the server recorded against an order. */
export interface OrderEvent {
  status: string;
  at: string;
  message: string;
}

export interface VendorOrder {
  /** Database id, used for routing and writes. */
  id: string;
  /** The number the customer and the kitchen say out loud. */
  reference: string;
  customer: string;
  phone: string;
  address: string;
  placedAt: string;
  stage: OrderStage;
  /** The API's own status. Several map to one stage, and its transition
   *  rules are written in these, not in stages. */
  apiStatus: string;
  lines: OrderLine[];
  subtotal: number;
  /** GST on the food alone - what the restaurant's own bill carries. */
  foodGst: number;
  tax: number;
  deliveryFee: number;
  packaging: number;
  platformFee: number;
  tip: number;
  discount: number;
  couponCode: string;
  walletUsed: number;
  total: number;
  payment: "Online" | "COD" | "Wallet";
  paid: boolean;
  prepMinutes: number;
  rider?: { name: string; phone: string; vehicle: string };
  timeline: OrderEvent[];
  cancelReason?: string;
  notes?: string[];
}

/** The labels the item form offers. Stored as text, so an unknown one still shows. */
export type ItemTag = string;

/** Matches FoodItem.foodType on the API. */
export type FoodType = "veg" | "non-veg" | "egg";

export interface ItemAddon {
  name: string;
  price: number;
  /** On sale right now. An extra that has run out is switched off, not deleted. */
  available: boolean;
}

/** A choice group — "Size" with Half / Full / Family Pack. */
export interface ItemVariantGroup {
  name: string;
  required: boolean;
  /** The option the customer starts on, and the price the menu quotes. */
  options: { name: string; price: number; isDefault?: boolean }[];
}

export interface MenuItem {
  id: string;
  name: string;
  description: string;
  category: string;
  subCategory: string;
  price: number;
  veg: boolean;
  foodType: FoodType;
  available: boolean;
  inStock: boolean;
  image: string;
  /** False when `image` is only a stand-in for a dish with no photo yet. */
  hasPhoto: boolean;
  prepMinutes: number;
  /**
   * The daily window this dish can be ordered in, as "HH:mm" in the store's own
   * time. Both empty means all day, which is what most dishes are. A window
   * that ends before it starts crosses midnight — the API reads it that way.
   */
  availableFrom: string;
  /** Days of the week this item is sold on; empty means every day. */
  availableDays?: string[];
  availableTo: string;
  addons: ItemAddon[];
  variants: ItemVariantGroup[];
  createdAt?: string;
  updatedAt?: string;
  tags: ItemTag[];
  spiceLevel: string;
}

/** What the wizard sends when creating or editing an item. */
export interface MenuItemDraft {
  name: string;
  description: string;
  category: string;
  price: number;
  foodType: FoodType;
  prepMinutes: number;
  available: boolean;
  availableFrom: string;
  /** Days of the week this item is sold on; empty means every day. */
  availableDays?: string[];
  availableTo: string;
  /** Address of the uploaded dish photo; left out to keep whatever the item has, "" to remove it. */
  image?: string;
  tags: ItemTag[];
  spiceLevel: string;
  addons: ItemAddon[];
  variants: ItemVariantGroup[];
}

/** What the customer pays. The API owns these figures; nothing is derived. */
export function orderTotals(order: VendorOrder) {
  return {
    items: order.subtotal,
    delivery: order.deliveryFee,
    packaging: order.packaging,
    gst: order.tax,
    total: order.total,
  };
}

/** When the rider should be at the door: prep time plus a travel allowance. */
export function estimatedDelivery(order: VendorOrder) {
  return new Date(new Date(order.placedAt).getTime() + (order.prepMinutes + 15) * 60_000);
}

/** How it is being paid for, and whether the money is in. */
export function paymentLabel(order: VendorOrder) {
  if (order.payment === "COD") return order.paid ? "COD (paid)" : "COD";
  return order.paid ? "Prepaid" : `${order.payment} (unpaid)`;
}

/** Every dish on it, counting quantities. */
export const itemCount = (order: VendorOrder) =>
  order.lines.reduce((sum, line) => sum + line.quantity, 0);

/**
 * What the next button says, and what it does. One place decides.
 *
 * The kitchen's half of the order and no further. "Handed to Rider" and "Mark
 * Delivered" used to live here; both are the rider's to make now, and the API
 * refuses them from a vendor — the handover happens when the rider verifies
 * the pickup code, and the delivery when the customer verifies theirs. A
 * button that always errors is worse than no button, so the ready stage shows
 * the pickup code instead of trying to advance the order.
 */
export const NEXT_STAGE: Partial<Record<OrderStage, { to: OrderStage; label: string }>> = {
  new: { to: "preparing", label: "Accept Order" },
  preparing: { to: "ready", label: "Mark as Ready" },
};

export const STAGE_LABEL: Record<OrderStage, string> = {
  new: "New",
  preparing: "Preparing",
  ready: "Ready",
  picked: "Out for Delivery",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

export interface Offer {
  id: string;
  code: string;
  badge: string;
  badgeSub: string;
  description: string;
  validityLabel: "Valid till" | "Starts on";
  validity: string;
  minOrder: number;
  used: number;
  discountGiven: number;
  /** Inactive: switched off by the vendor, and can be switched back on. */
  status: "Active" | "Scheduled" | "Expired" | "Inactive";
  tint: TintName;
  startsIn?: { days: number; hours: number; mins: number };
  /** The switch on the card — a coupon can be paused without expiring. */
  active: boolean;
  /** False for one Reditoe set up: it can be seen here but not changed. */
  canManage: boolean;
  /** The terms as numbers and dates, for filling in the edit form. */
  terms: {
    percentage: boolean;
    value: number;
    maxDiscount: number | null;
    endDate: string | null;
    description: string;
    issued: boolean;
  };
}

/** What the offer form sends. */
export interface OfferDraft {
  code?: string;
  discountType: "percentage" | "flat";
  discountValue: number;
  /** YYYY-MM-DD; the offer runs to the end of that day. */
  expiryDate: string;
  description: string;
  minOrderAmount: number | null;
  maxDiscountAmount: number | null;
  assignedTo?: string[];
}

export interface Payments {
  walletBalance: number;
  today: { earnings: number; orders: number; items: number };
  availableBalance: number;
  week: { earnings: number; orders: number };
  month: { earnings: number; orders: number };
  lifetime: number;
  bank: { name: string; account: string; ifsc: string; holder: string } | null;
  weekSeries: { label: string; value: number }[];
  breakup: { label: string; value: number }[];
  /** The platform's own bottom line, not a figure this app computed. */
  netLabel: string;
  net: number;
  transactions: {
    id: string;
    at: string;
    ref: string;
    type: string;
    sub: string;
    amount: number;
    status: "Completed" | "Paid" | "Processing" | "Pending" | "Rejected";
    /** Why a payout was refused, or the bank's reference once it is paid. */
    detail?: string;
    /** When, as a number, for narrowing by date. */
    when: number;
  }[];
}

export interface PerformanceCell {
  label: string;
  value: string;
  icon: "bag-handle" | "cash" | "checkmark-circle" | "hourglass";
  tint: TintName;
}

const emptyPayments: Payments = {
  walletBalance: 0,
  today: { earnings: 0, orders: 0, items: 0 },
  availableBalance: 0,
  week: { earnings: 0, orders: 0 },
  month: { earnings: 0, orders: 0 },
  lifetime: 0,
  bank: null,
  weekSeries: [{ label: "—", value: 0 }],
  breakup: [],
  netLabel: "Available to withdraw",
  net: 0,
  transactions: [],
};

const emptyProfile = {
  name: "—",
  outletId: "—",
  id: "—",
  rating: 0,
  reviews: 0,
  eta: "—",
  cuisines: "—",
  address: "—",
  hours: "—",
  email: "—",
  phone: "",
  description: "",
  photo: "thali" as PhotoKey,
  image: undefined as string | undefined,
  verified: false,
  isOpen: true,

  /** The payout account, its number cut to the last four digits. */
  bank: null as { name: string; account: string; ifsc: string; holder: string } | null,

  /** Minutes the kitchen needs before a rider should arrive. */
  prepMinutes: null as number | null,
  /** Added to every order and shown to the customer separately. */
  packagingFee: null as number | null,

  /** When the kitchen is open, by day and slot. Empty until the vendor sets it. */
  workingHours: [] as {
    day: string;
    closed?: boolean;
    slots: { opensAt: string; closesAt: string; label?: string }[];
  }[],

  /** The delivery area: how far, and the point it is measured from. */
  deliveryRadiusKm: null as number | null,
  latitude: null as number | null,
  longitude: null as number | null,
};

/* ── Context ────────────────────────────────────────────────────────────── */

interface StoreValue {
  /** The initial session check has finished — render the app or the login. */
  authReady: boolean;
  /** Signed in, but the server could not be reached to say so. Try again, not log in again. */
  restoreError: string | null;
  retryRestore: () => void;
  /** Said on the sign-in screen when the session ended on its own. */
  sessionNotice: string | null;
  /** Signs in with the token sign-up has just been given. */
  adoptSession: () => Promise<boolean>;
  session: SessionUser | null;
  /** Asks the server to text a one-time code to a mobile number. */
  requestOtp: (phone: string) => Promise<{ devOtp?: string; resendAfterSeconds?: number }>;
  /**
   * Checks the code. A number with a vendor account is signed in ("signed-in");
   * one without comes back as "new", with the number held as verified until the
   * sign-up wizard has what it needs.
   */
  verifyOtp: (phone: string, otp: string) => Promise<"signed-in" | "new">;
  /**
   * The number that has just been verified and has no account yet, with the
   * proof the server issued for it. Held in memory only, like the sign-up form
   * it belongs to.
   */
  pendingSignup: {
    phone: string;
    phoneProof: string;
    /** Set when this number's account exists but has no restaurant yet. */
    resume?: { name: string; email: string } | null;
  } | null;
  /** Gives up on signing up, so the next attempt starts from the number again. */
  cancelSignUp: () => void;
  signOut: () => Promise<void>;

  loading: boolean;
  /** True once the restaurant's own record has arrived; forms fill from it. */
  loaded: boolean;
  /** Why the last refresh failed, until one succeeds. */
  error: string | null;
  refresh: () => Promise<void>;

  storeOpen: boolean;
  setStoreOpen: (open: boolean, prepMinutes?: number) => void;
  orders: VendorOrder[];
  advance: (id: string, stage: OrderStage, reason?: string) => void;
  /** Records that the rider has taken a ready order; resolves once the server agrees. */
  markPickedUp: (id: string) => Promise<void>;
  menu: MenuItem[];
  toggleAvailability: (id: string) => void;
  /** Resolves to the saved item's id so the caller can navigate to it. */
  saveItem: (draft: MenuItemDraft, id?: string) => Promise<string>;
  deleteItem: (id: string) => Promise<void>;
  vendor: typeof emptyProfile;

  payments: Payments;
  offers: Offer[];
  offerStats: { couponsUsed: number; discountGiven: number; revenueFromOffers: number };
  /** All three reject with the server's reason, so the screen can show it. */
  toggleOffer: (id: string) => Promise<void>;
  saveOffer: (draft: OfferDraft, id?: string) => Promise<void>;
  deleteOffer: (id: string) => Promise<void>;
  weekPerformance: PerformanceCell[];
  notifications: number;
  today: DayTotals & { yesterday: DayTotals };
}

/** One day's trade, counted from the orders placed on it. Cancelled ones aside. */
export interface DayTotals {
  orders: number;
  earnings: number;
  averageOrder: number;
  itemsSold: number;
  /** Per cent of the day's orders that were cancelled. */
  cancelRate: number;
}

const StoreContext = createContext<StoreValue | null>(null);

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error("useStore must be used inside <StoreProvider>");
  return ctx;
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [session, setSession] = useState<SessionUser | null>(null);

  const [orders, setOrders] = useState<VendorOrder[]>([]);
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [vendor, setVendor] = useState(emptyProfile);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [payments, setPayments] = useState<Payments>(emptyPayments);

  /** When the vendor last changed the open/closed switch (ms). */
  const statusChangedAt = useRef(0);
  /** When each order was last changed by the vendor here (ms), by order id. */
  const orderChangedAt = useRef(new Map<string, number>());

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  /* ── Session ──────────────────────────────────────────────────────── */

  const signOut = useCallback(async () => {
    // Before the token goes: this phone should stop receiving this vendor's
    // orders the moment they sign out of it.
    await unregisterForPush();
    await apiLogout();
    // Otherwise the next vendor to sign in on this device is told nothing
    // about orders this one had already been shown.
    resetOrderAlerts();
    setSession(null);
    setOrders([]);
    setMenu([]);
    setVendor(emptyProfile);
    setOffers([]);
    setPayments(emptyPayments);
    setLoaded(false);
    setError(null);
    setRestoreError(null);
    setSessionNotice(null);
  }, []);

  /**
   * `background` is a poll rather than something the vendor asked for, so it
   * does not raise the loading flag: a screen that shows a spinner while
   * loading would blink every fifteen seconds all day.
   */
  const load = useCallback(async (background = false) => {
    // Stamped before any request leaves: a store-status change made after this
    // moment is newer than whatever these requests come back with.
    const startedAt = Date.now();
    if (!background) setLoading(true);
    try {
      // One failure shouldn't blank the whole app, so each is settled
      // separately and the first real error is reported.
      const results = await Promise.allSettled([
        api.get<any>("/vendor/restaurant"),
        api.get<any>("/vendor/orders"),
        api.get<any>("/vendor/menu"),
        api.get<any>("/vendor/coupons"),
        api.get<any>("/vendor/withdrawals/summary"),
        api.get<any>("/vendor/withdrawals"),
      ]);

      const [
        restaurantResult,
        ordersResult,
        menuResult,
        couponsResult,
        summaryResult,
        withdrawalsResult,
      ] = results;

      // The kitchen's own prep time stands in for dishes that carry none.
      let prepMinutes = 20;
      let bank: Payments["bank"] = null;
      if (restaurantResult.status === "fulfilled") {
        const raw = restaurantResult.value?.restaurant ?? restaurantResult.value;
        const fresh = toVendorProfile(raw, session?.email ?? "—");
        prepMinutes = fresh.prepMinutes || prepMinutes;
        bank = fresh.bank;
        setLoaded(true);
        setVendor((current) =>
          // A poll that was already in flight when the vendor flipped the
          // switch carries the *old* status. Letting it land flipped the
          // switch straight back a few seconds later.
          statusChangedAt.current > startedAt ? { ...fresh, isOpen: current.isOpen } : fresh
        );
      }

      // Orders feed the payments ledger, so hold them rather than relying on
      // the state update having landed.
      let loadedOrders: VendorOrder[] = [];
      if (ordersResult.status === "fulfilled") {
        loadedOrders = (ordersResult.value?.orders ?? []).map((raw: any) =>
          toOrder(raw, prepMinutes)
        );
        // An order the vendor changed after this fetch began is newer than
        // what came back; keep the local copy so a tap on Accept or Reject
        // is not undone by a poll that was already in flight.
        const fresh = loadedOrders;
        setOrders((current) => {
          const merged = fresh.map((incoming) => {
            const changed = orderChangedAt.current.get(incoming.id) ?? 0;
            const local = changed > startedAt ? current.find((o) => o.id === incoming.id) : undefined;
            return local ?? incoming;
          });
          return merged;
        });
      }

      if (menuResult.status === "fulfilled") {
        const list: any[] = menuResult.value?.menu ?? menuResult.value?.items ?? [];
        setMenu(list.map(toMenuItem));
      }

      if (couponsResult.status === "fulfilled") {
        const list: any[] = couponsResult.value?.coupons ?? [];
        setOffers(list.map(toOffer));
      }

      // Built only from a complete answer: with one part missing the balance
      // would drop to zero on a bad connection and frighten somebody.
      if (
        ordersResult.status === "fulfilled" &&
        summaryResult.status === "fulfilled" &&
        withdrawalsResult.status === "fulfilled"
      ) {
        const fresh = toPayments(
          summaryResult.value,
          withdrawalsResult.value?.withdrawals ?? [],
          loadedOrders
        );
        setPayments((current) => ({
          ...fresh,
          bank: restaurantResult.status === "fulfilled" ? bank : current.bank,
        }));
      }

      const failure = results.find(
        (result): result is PromiseRejectedResult => result.status === "rejected"
      );

      if (failure) {
        const reason = failure.reason;
        if (reason instanceof ApiError && reason.unauthorized) {
          await signOut();
          return;
        }
        setError(reason?.message ?? "Something went wrong loading your data.");
      } else {
        setError(null);
      }
    } finally {
      setLoading(false);
    }
  }, [session?.email, signOut]);

  /**
   * Any call coming back unauthenticated ends the session.
   *
   * The refresh path already did this, but it only covered loading — pressing
   * Accept on an order whose token had died raised a raw API error instead of
   * signing the vendor out, and there was no way forward from that screen.
   */
  useEffect(() => {
    setUnauthorizedHandler(() => {
      // After, not before: signing out clears what was on screen, and this
      // message with it - so nobody ever learned why they were signed out.
      void signOut().then(() =>
        setSessionNotice("Your session has ended. Please sign in again.")
      );
    });
    return () => setUnauthorizedHandler(null);
  }, [signOut]);

  /** Turns the stored token into a session. False when there is none to have. */
  const adoptSession = useCallback(async () => {
    const token = await loadToken();
    if (!token) return false;
    const me = await api.get<any>("/auth/me");
    const user = me?.user ?? me;
    if (user?.role !== "vendor") {
      await setToken(null);
      return false;
    }
    setSession(user as SessionUser);
    return true;
  }, []);

  /**
   * Restore a saved session on boot.
   *
   * Only the server saying no ends it. Any failure used to, so opening the app
   * in a lift or with the server restarting signed the vendor out and asked
   * for a new code.
   */
  const restore = useCallback(async () => {
    setRestoreError(null);
    try {
      await adoptSession();
    } catch (reason) {
      const refused =
        reason instanceof ApiError && [401, 403, 404].includes(reason.status);
      if (refused) await setToken(null);
      else {
        setRestoreError(
          reason instanceof Error ? reason.message : "Couldn't reach the server."
        );
      }
    } finally {
      setAuthReady(true);
    }
  }, [adoptSession]);

  useEffect(() => {
    void restore();
  }, [restore]);

  const retryRestore = useCallback(() => {
    setAuthReady(false);
    void restore();
  }, [restore]);

  // Load data whenever a session appears.
  useEffect(() => {
    if (session) void load();
  }, [session, load]);

  /**
   * Keep looking for new orders while the vendor is signed in.
   *
   * Nothing polled before, so an order placed while the app was open stayed
   * invisible until the vendor closed and reopened it - which is no use to a
   * kitchen, and is how orders went unnoticed until the customer rang.
   *
   * Fifteen seconds is often enough that a vendor notices within a sensible
   * time, and rare enough not to hammer a tablet on a shop counter all day.
   */
  useEffect(() => {
    if (!session) return;
    void prepareOrderAlerts();

    const timer = setInterval(() => {
      // Only while the app is actually in front. A timer in the background is
      // throttled by the OS anyway, and answering it wakes the network for
      // nothing.
      if (AppState.currentState === "active") void load(true);
    }, 15_000);

    /*
     * Catch up the moment the app comes back.
     *
     * The interval is the only thing that looked for orders, and the OS stops
     * or slows it while the app is in the background - so a vendor who put
     * their phone down and picked it up again saw whatever was on screen when
     * they left, and orders that arrived in between only appeared after a
     * close and reopen. That is the "have to restart the app" complaint.
     */
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") void load(true);
    });

    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [session, load]);

  /**
   * Ring for orders that have just arrived.
   *
   * Watches what the poll produced rather than hooking into the request, so
   * an order that appears by any route - a refresh, a screen pull, the timer -
   * is announced exactly once.
   */
  useEffect(() => {
    if (!session) return;
    const waiting = orders.filter((order) => order.stage === "new");
    if (waiting.length === 0) return;
    void announceNewOrders(
      waiting.map((order) => ({
        id: order.id,
        reference: order.reference,
        total: order.total,
      }))
    );
  }, [orders, session]);

  const [pendingSignup, setPendingSignup] = useState<StoreValue["pendingSignup"]>(null);

  const requestOtp = useCallback((phone: string) => apiSendOtp(phone), []);

  const verifyOtp = useCallback(async (phone: string, otp: string) => {
    const result = await apiVerifyOtp(phone, otp);
    if (result.isNewUser) {
      setPendingSignup({
        phone: result.phone,
        phoneProof: result.phoneProof,
        resume: result.resume ?? null,
      });
      return "new" as const;
    }
    setPendingSignup(null);
    setSessionNotice(null);
    setSession(result.user);
    return "signed-in" as const;
  }, []);

  const cancelSignUp = useCallback(() => setPendingSignup(null), []);

  /*
   * Tell the server where to send this vendor's notifications.
   *
   * On the session rather than on each sign-in path, so a restored session
   * registers too — the token can change on its own (reinstall, restore,
   * Play Services refresh), and a stale one reaches nobody.
   */
  useEffect(() => {
    if (!session) return;
    void registerForPush();
  }, [session]);

  /* ── Writes ───────────────────────────────────────────────────────── */

  /**
   * Opens or closes the store.
   *
   * Coming online needs a preparation time. The server works the customer's
   * delivery estimate out from it, so it will not accept the change without
   * one - and this used to send only `isOpen`, so every attempt to go online
   * was refused, the optimistic flip was rolled back, and the switch appeared
   * to turn itself off again a moment after being turned on.
   *
   * Closing needs nothing; a shut kitchen has no estimate to give.
   */
  const setStoreOpen = useCallback(
    (open: boolean, prepMinutes?: number) => {
      statusChangedAt.current = Date.now();
      setVendor((current) => ({ ...current, isOpen: open }));
      api
        .patch<any>("/vendor/restaurant/availability", {
          isOpen: open,
          // The server takes 5 to 180.
          ...(open ? { prepMinutes: Math.min(180, Math.max(5, prepMinutes || 20)) } : {}),
        })
        .then((saved) => {
          // Take the server's word for where it ended up, and mark the moment
          // so a poll that started before this reply cannot undo it.
          statusChangedAt.current = Date.now();
          const confirmed = saved?.restaurant ?? saved?.data?.restaurant;
          if (typeof confirmed?.isOpen === "boolean") {
            setVendor((current) => ({
              ...current,
              isOpen: confirmed.isOpen,
              prepMinutes: Number(confirmed.currentPrepTimeMinutes) || current.prepMinutes,
              eta: confirmed.deliveryTime || current.eta,
            }));
          }
        })
        .catch((reason) => {
          statusChangedAt.current = Date.now();
          setVendor((current) => ({ ...current, isOpen: !open }));
          Alert.alert(
            "Couldn't change your store status",
            reason?.message ?? "Please try again."
          );
        });
    },
    []
  );

  const advance = useCallback(
    (id: string, stage: OrderStage, reason?: string) => {
      const order = orders.find((entry) => entry.id === id);
      if (!order) return;

      const target = STATUS_BY_STAGE[stage];
      const path = transitionPath(order.apiStatus, target);

      if (path === null) {
        Alert.alert("Couldn't update that order", "It has already moved on. Pull down to refresh.");
        return;
      }
      if (path.length === 0) return;

      // Optimistic: the kitchen taps this mid-service and can't wait for a
      // round trip. Roll back and say so if the API disagrees.
      const previous = { stage: order.stage, apiStatus: order.apiStatus };
      orderChangedAt.current.set(id, Date.now());
      setOrders((current) =>
        current.map((entry) =>
          entry.id === id ? { ...entry, stage, apiStatus: target } : entry
        )
      );

      // The API rejects any PATCH that skips a hop, so walk the path.
      (async () => {
        for (const status of path) {
          await api.patch(
            `/vendor/orders/${id}/status`,
            status === "Cancelled" && reason ? { status, reason } : { status }
          );
        }
        orderChangedAt.current.set(id, Date.now());
      })().catch((failure) => {
        setOrders((current) =>
          current.map((entry) => (entry.id === id ? { ...entry, ...previous } : entry))
        );
        orderChangedAt.current.set(id, Date.now());
        Alert.alert("Couldn't update that order", failure?.message ?? "Please try again.");
        // The order may have moved part-way; re-read rather than guess.
        void load();
      });
    },
    [orders, load]
  );

  const markPickedUp = useCallback(
    async (id: string) => {
      await api.post(`/vendor/orders/${id}/pickup-done`, {});
      orderChangedAt.current.set(id, Date.now());
      setOrders((current) =>
        current.map((entry) =>
          entry.id === id ? { ...entry, stage: "picked", apiStatus: "OnWay" } : entry
        )
      );
      void load(true);
    },
    [load]
  );

  const toggleAvailability = useCallback(
    (id: string) => {
      const item = menu.find((entry) => entry.id === id);
      if (!item) return;
      const next = !item.available;

      setMenu((current) =>
        current.map((entry) =>
          entry.id === id ? { ...entry, available: next, inStock: next } : entry
        )
      );

      api.patch(`/vendor/menu/${id}`, { isAvailable: next }).catch((reason) => {
        setMenu((current) =>
          current.map((entry) =>
            entry.id === id ? { ...entry, available: !next, inStock: !next } : entry
          )
        );
        Alert.alert(`Couldn't update ${item.name}`, reason?.message ?? "Please try again.");
      });
    },
    [menu]
  );

  /**
   * Create or update a menu item. Unlike the toggles this is not optimistic —
   * the wizard waits for the write so it can show a real failure and keep the
   * vendor's typing rather than throwing it away.
   */
  const saveItem = useCallback(
    async (draft: MenuItemDraft, id?: string) => {
      const body = fromMenuItemDraft(draft);
      const saved = id
        ? await api.patch<any>(`/vendor/menu/${id}`, body)
        : await api.post<any>("/vendor/menu", body);

      const raw = saved?.foodItem ?? saved?.item ?? saved?.menu ?? saved;
      const item = toMenuItem(raw?._id ? raw : { ...raw, _id: id });

      setMenu((current) => {
        const exists = current.some((entry) => entry.id === item.id);
        return exists
          ? current.map((entry) => (entry.id === item.id ? item : entry))
          : [item, ...current];
      });

      return item.id;
    },
    []
  );

  const deleteItem = useCallback(async (id: string) => {
    const removed = menu.find((entry) => entry.id === id);
    setMenu((current) => current.filter((entry) => entry.id !== id));
    try {
      await api.delete(`/vendor/menu/${id}`);
    } catch (reason: any) {
      if (removed) setMenu((current) => [removed, ...current]);
      Alert.alert("Couldn't delete that item", reason?.message ?? "Please try again.");
      throw reason;
    }
  }, [menu]);

  /** Puts the server's copy of one offer on screen, new ones at the top. */
  const placeOffer = useCallback((raw: any) => {
    if (!raw) return;
    setOffers((current) => {
      const at = current.findIndex((entry) => entry.id === String(raw._id));
      const fresh = toOffer(raw, at === -1 ? current.length : at);
      return at === -1
        ? [fresh, ...current]
        : current.map((entry, index) => (index === at ? { ...fresh, tint: entry.tint } : entry));
    });
  }, []);

  const toggleOffer = useCallback(
    async (id: string) => {
      const offer = offers.find((entry) => entry.id === id);
      if (!offer) return;
      const next = !offer.active;

      // Shown at once, and put back if the server says no.
      setOffers((current) =>
        current.map((entry) => (entry.id === id ? { ...entry, active: next } : entry))
      );

      try {
        const result = await api.patch<any>(`/vendor/coupons/${id}/toggle`);
        placeOffer(result?.coupon);
      } catch (reason) {
        setOffers((current) => current.map((entry) => (entry.id === id ? offer : entry)));
        throw reason;
      }
    },
    [offers, placeOffer]
  );

  const saveOffer = useCallback(
    async (draft: OfferDraft, id?: string) => {
      const result = id
        ? await api.put<any>(`/vendor/coupons/${id}`, draft)
        : await api.post<any>("/vendor/coupons", draft);
      placeOffer(result?.coupon);
    },
    [placeOffer]
  );

  const deleteOffer = useCallback(async (id: string) => {
    await api.delete(`/vendor/coupons/${id}`);
    setOffers((current) => current.filter((entry) => entry.id !== id));
  }, []);

  /* ── Derived ──────────────────────────────────────────────────────── */

  /**
   * This week's headline figures.
   *
   * Only what `/vendor/stats` and the loaded orders can actually support. An
   * earlier version showed new/repeat customer counts, which no vendor
   * endpoint provides — they were invented, and sat on the dashboard looking
   * as authoritative as the real numbers beside them.
   */
  const weekPerformance = useMemo<PerformanceCell[]>(() => {
    const from = new Date();
    from.setHours(0, 0, 0, 0);
    from.setDate(from.getDate() - 6);
    const live = orders.filter(
      (order) => order.stage !== "cancelled" && new Date(order.placedAt) >= from
    );
    const awaiting = orders.filter(
      (order) => order.stage === "new" || order.stage === "preparing"
    ).length;

    return [
      { label: "Orders", value: String(live.length), icon: "bag-handle", tint: "blue" },
      {
        label: "Sales",
        value: currencyCompact(payments.week.earnings),
        icon: "cash",
        tint: "green",
      },
      {
        label: "Completed",
        value: String(live.filter((order) => order.stage === "delivered").length),
        icon: "checkmark-circle",
        tint: "violet",
      },
      { label: "Awaiting action", value: String(awaiting), icon: "hourglass", tint: "amber" },
    ];
  }, [orders, payments.week.earnings]);

  /**
   * What each code has actually given away, from the orders it was used on.
   *
   * It was an estimate - redemptions times the cap, and for a "10% off" with no
   * cap, ten rupees a time - and the revenue beside it was every order ever
   * delivered, offer or no offer.
   */
  const offersWithTotals = useMemo(() => {
    const given = new Map<string, { used: number; discount: number }>();
    for (const order of orders) {
      if (!order.couponCode || order.stage === "cancelled") continue;
      const sofar = given.get(order.couponCode) ?? { used: 0, discount: 0 };
      given.set(order.couponCode, {
        used: sofar.used + 1,
        discount: sofar.discount + order.discount,
      });
    }
    // Counted here too: a Reditoe-wide code's own counter covers every
    // restaurant, and disagreed with the total at the top of the screen.
    return offers.map((offer) => ({
      ...offer,
      used: given.get(offer.code)?.used ?? 0,
      discountGiven: given.get(offer.code)?.discount ?? 0,
    }));
  }, [offers, orders]);

  const offerStats = useMemo(() => {
    const used = orders.filter((order) => order.couponCode && order.stage !== "cancelled");
    return {
      couponsUsed: used.length,
      discountGiven: used.reduce((sum, order) => sum + order.discount, 0),
      revenueFromOffers: used
        .filter((order) => order.stage === "delivered")
        .reduce((sum, order) => sum + order.total, 0),
    };
  }, [orders]);

  const today = useMemo(() => {
    const on = (daysAgo: number) => {
      const day = new Date();
      day.setDate(day.getDate() - daysAgo);
      const placed = orders.filter(
        (order) => new Date(order.placedAt).toDateString() === day.toDateString()
      );
      const billed = placed.filter((order) => order.stage !== "cancelled");
      const earnings = billed.reduce((sum, order) => sum + order.total, 0);
      return {
        orders: billed.length,
        earnings,
        averageOrder: billed.length > 0 ? Math.round(earnings / billed.length) : 0,
        itemsSold: billed.reduce((sum, order) => sum + itemCount(order), 0),
        cancelRate: placed.length
          ? ((placed.length - billed.length) / placed.length) * 100
          : 0,
      };
    };
    return { ...on(0), yesterday: on(1) };
  }, [orders]);

  const value = useMemo<StoreValue>(
    () => ({
      authReady,
      restoreError,
      retryRestore,
      sessionNotice,
      adoptSession,
      session,
      requestOtp,
      verifyOtp,
      pendingSignup,
      cancelSignUp,
      signOut,
      loading,
      loaded,
      error,
      refresh: () => load(),
      storeOpen: vendor.isOpen,
      setStoreOpen,
      orders,
      advance,
      markPickedUp,
      menu,
      toggleAvailability,
      saveItem,
      deleteItem,
      vendor,
      payments,
      offers: offersWithTotals,
      offerStats,
      toggleOffer,
      saveOffer,
      deleteOffer,
      weekPerformance,
      notifications: orders.filter((order) => order.stage === "new").length,
      today,
    }),
    [
      authReady,
      restoreError,
      retryRestore,
      sessionNotice,
      adoptSession,
      session,
      requestOtp,
      verifyOtp,
      pendingSignup,
      cancelSignUp,
      signOut,
      loading,
      loaded,
      error,
      load,
      vendor,
      setStoreOpen,
      orders,
      advance,
      markPickedUp,
      menu,
      toggleAvailability,
      saveItem,
      deleteItem,
      payments,
      offers,
      offerStats,
      toggleOffer,
      saveOffer,
      deleteOffer,
      weekPerformance,
      today,
    ]
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}
