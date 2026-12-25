import {
  Activity,
  BadgePercent,
  BarChart3,
  Bike,
  ClipboardList,
  CreditCard,
  FileSpreadsheet,
  Gauge,
  HandCoins,
  Headset,
  Image as ImageIcon,
  Landmark,
  LayoutDashboard,
  LifeBuoy,
  Megaphone,
  MessageSquareWarning,
  Percent,
  Receipt,
  FileText,
  MapPin,
  Scale,
  Send,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Star,
  Store,
  UserRound,
  UsersRound,
  UtensilsCrossed,
  Wallet,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

export interface NavItem {
  label: string;
  href: string;
  icon?: LucideIcon;
  children?: NavItem[];
  /** Rendered as a small chip on the right of the row. */
  badge?: "live";
  /**
   * The role resources that open this page (any one, with read access).
   * "*" means Super Admin only. Children without their own use the parent's.
   */
  access?: string[];
}

export interface NavSection {
  title: string;
  items: NavItem[];
}

export const navigation: NavSection[] = [
  {
    title: "Overview",
    items: [
      { label: "Dashboard", href: "/dashboard", icon: LayoutDashboard, access: ["dashboard"] },
      {
        label: "Orders",
        href: "/orders",
        access: ["orders"],
        icon: ShoppingBag,
        children: [
          { label: "All Orders", href: "/orders" },
          { label: "Live Tracking", href: "/orders/live", badge: "live" },
          { label: "Order Analytics", href: "/orders/analytics", access: ["orders"] },
          { label: "Returns & Refunds", href: "/orders/refunds", access: ["orders", "financial"] },
        ],
      },
      {
        label: "Customers",
        href: "/customers",
        access: ["users"],
        icon: UsersRound,
        children: [
          { label: "All Customers", href: "/customers" },
          { label: "Customer Groups", href: "/customers/groups" },
          { label: "Customer Analytics", href: "/customers/analytics" },
        ],
      },
      {
        label: "Restaurants",
        href: "/restaurants",
        access: ["restaurants", "vendors"],
        icon: Store,
        children: [
          { label: "All Restaurants", href: "/restaurants" },
          { label: "Add Restaurant", href: "/restaurants/new" },
          { label: "Categories", href: "/restaurants/categories" },
          { label: "Cuisines", href: "/restaurants/cuisines" },
          { label: "KYC & Documents", href: "/restaurants/kyc" },
          { label: "Performance", href: "/restaurants/performance" },
        ],
      },
      {
        label: "Serviceability",
        href: "/serviceability",
        access: ["settings", "restaurants"],
        icon: MapPin,
      },
      {
        label: "Delivery Partners",
        href: "/partners",
        access: ["riders"],
        icon: Bike,
        children: [
          { label: "All Partners", href: "/partners" },
          { label: "Live Map", href: "/partners/live" },
          { label: "Add Partner", href: "/partners/new" },
          { label: "Documents", href: "/partners/documents" },
          { label: "Performance", href: "/partners/performance" },
          { label: "Earnings", href: "/partners/earnings" },
          { label: "Withdrawals", href: "/partners/withdrawals", access: ["financial"] },
        ],
      },
      {
        label: "Menu Management",
        href: "/menu",
        access: ["restaurants", "vendors"],
        icon: UtensilsCrossed,
        children: [
          { label: "Menu Items", href: "/menu" },
          { label: "Categories", href: "/menu/categories" },
          { label: "Combos", href: "/menu/combos" },
        ],
      },
    ],
  },
  {
    title: "Finance",
    items: [
      { label: "Overview", href: "/finance", icon: Gauge, access: ["financial"] },
      { label: "Transactions", href: "/finance/transactions", icon: CreditCard, access: ["financial"] },
      { label: "Settlements", href: "/finance/settlements", icon: Scale, access: ["financial"] },
      { label: "Vendor Payouts", href: "/finance/payouts", icon: Wallet, access: ["financial"] },
      { label: "Vendor Withdrawals", href: "/finance/withdrawals", icon: HandCoins, access: ["financial"] },
      { label: "Commission & Fees", href: "/finance/commission", icon: Percent, access: ["financial"] },
      { label: "Invoices", href: "/finance/invoices", icon: Receipt, access: ["financial"] },
      { label: "GST Management", href: "/finance/gst", icon: FileText, access: ["financial"] },
      { label: "Wallets", href: "/finance/wallets", icon: Landmark, access: ["financial"] },
    ],
  },
  {
    title: "Marketing",
    items: [
      { label: "Offers & Coupons", href: "/marketing/offers", icon: BadgePercent, access: ["marketing"] },
      { label: "Campaigns", href: "/marketing/campaigns", icon: Megaphone, access: ["marketing"] },
      { label: "Push Notifications", href: "/marketing/notifications", icon: Send, access: ["notifications", "marketing"] },
      { label: "Banners", href: "/marketing/banners", icon: ImageIcon, access: ["marketing"] },
      { label: "Referrals", href: "/marketing/referrals", icon: UsersRound, access: ["marketing"] },
    ],
  },
  {
    title: "Insights",
    items: [
      { label: "Reports", href: "/reports", icon: FileSpreadsheet, access: ["reports"] },
      { label: "Analytics", href: "/analytics", icon: BarChart3, access: ["analytics"] },
      { label: "Reviews & Ratings", href: "/reviews", icon: Star, access: ["restaurants", "vendors"] },
    ],
  },
  {
    title: "Support",
    items: [
      { label: "Support Tickets", href: "/support", icon: Headset, access: ["users", "vendors"] },
      { label: "Disputes", href: "/support/disputes", icon: MessageSquareWarning, access: ["orders"] },
      { label: "Tasks", href: "/support/tasks", icon: ClipboardList, access: ["dashboard"] },
    ],
  },
  {
    title: "System",
    items: [
      { label: "Users & Roles", href: "/system/roles", icon: ShieldCheck, access: ["*"] },
      { label: "Settings", href: "/system/settings", icon: Settings, access: ["settings"] },
      { label: "Activity Logs", href: "/system/activity", icon: Activity, access: ["settings"] },
    ],
  },
];

/**
 * Whether an admin holding `permissions` may open a page needing `access`.
 * No `access` means any signed-in admin. "*" in the role is everything.
 */
export function canAccess(permissions: string[] | undefined, access: string[] | undefined) {
  if (!access || access.length === 0) return true;
  const held = permissions ?? [];
  if (held.includes("*")) return true;
  if (access.includes("*")) return false;
  return access.some((resource) =>
    held.some((perm) => perm === `${resource}:read` || perm === `${resource}:manage`)
  );
}

/** The sidebar as this admin should see it: only what their role opens. */
export function navigationFor(permissions: string[] | undefined): NavSection[] {
  return navigation
    .map((section) => ({
      ...section,
      items: section.items
        .filter((item) => canAccess(permissions, item.access))
        .map((item) => ({
          ...item,
          children: item.children?.filter((child) =>
            canAccess(permissions, child.access ?? item.access)
          ),
        })),
    }))
    .filter((section) => section.items.length > 0);
}

/** Flat index used by breadcrumbs, the command palette and page titles. */
export interface FlatNavEntry {
  label: string;
  href: string;
  section: string;
  parent?: string;
  icon?: LucideIcon;
  access?: string[];
}

export const flatNavigation: FlatNavEntry[] = navigation.flatMap((section) =>
  section.items.flatMap((item) => {
    const self: FlatNavEntry = {
      label: item.label,
      href: item.href,
      section: section.title,
      icon: item.icon,
      access: item.access,
    };
    const children = (item.children ?? [])
      // The first child usually duplicates the parent href.
      .filter((child) => child.href !== item.href)
      .map<FlatNavEntry>((child) => ({
        label: child.label,
        href: child.href,
        section: section.title,
        parent: item.label,
        icon: item.icon,
        access: child.access ?? item.access,
      }));
    return [self, ...children];
  })
);

/** Extra destinations that are reachable but not in the sidebar. */
export const auxiliaryRoutes: FlatNavEntry[] = [
  { label: "Your profile", href: "/system/profile", section: "System", icon: UserRound },
  { label: "Alerts inbox", href: "/notifications", section: "System", icon: LifeBuoy },
];

/**
 * What a console path needs, from the closest menu entry above it
 * (`/orders/abc123` needs what `/orders` needs). Unknown paths need nothing.
 */
export function accessForPath(pathname: string): string[] | undefined {
  let best: FlatNavEntry | undefined;
  for (const entry of flatNavigation) {
    if (pathname === entry.href || pathname.startsWith(`${entry.href}/`)) {
      if (!best || entry.href.length > best.href.length) best = entry;
    }
  }
  return best?.access;
}

/**
 * Longest-prefix match, so `/orders/RT-1024` still highlights "Orders".
 * `/` alone must never match everything.
 */
export function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
