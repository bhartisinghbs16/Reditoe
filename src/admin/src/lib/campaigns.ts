import type { Campaign } from "@/lib/types";
import { titleCase } from "@/lib/format";

/**
 * A campaign flattened for display: its figures out of `metrics`, its status
 * in lower case, and its targeting rules as words.
 */
export interface CampaignView {
  _id: string;
  name?: string;
  description?: string;
  /** Delivery channel, as stored: PUSH_NOTIFICATION, EMAIL, MULTI_CHANNEL, BANNER. */
  type?: string;
  status: string;
  title?: string;
  message?: string;
  /** Who it is for, in words. */
  audience: string;
  /** When it went out, or will. */
  sendAt?: string;
  finishedAt?: string;
  /** People it was for, people it reached, people it could not reach, people who opened it. */
  people: number;
  reached: number;
  missed: number;
  opened: number;
  createdAt?: string;
}

export const CHANNEL_LABELS: Record<string, string> = {
  PUSH_NOTIFICATION: "Push notification",
  EMAIL: "Email",
  MULTI_CHANNEL: "Push and email",
  BANNER: "Banner",
};

export const channelLabel = (type?: string) =>
  CHANNEL_LABELS[type ?? ""] ?? titleCase(type ?? "");

/** "New customers in Delhi · Never ordered", or "All customers". */
export function audienceInWords(targeting: Campaign["targeting"]) {
  const { cities, userTypes, orderHistory, excludeCouponCode, excludeInactiveDays } =
    targeting ?? {};
  const names: Record<string, string> = {
    new: "New customers",
    existing: "Existing customers",
    inactive: "Customers away for 90 days",
  };
  const who = userTypes?.map((type) => names[type]).filter(Boolean).join(", ");
  const parts = [
    `${who || "All customers"}${cities?.length ? ` in ${cities.join(", ")}` : ""}`,
    orderHistory?.maxOrders === 0 && "Never ordered",
    orderHistory?.minOrders &&
      `At least ${orderHistory.minOrders} ${orderHistory.minOrders === 1 ? "order" : "orders"}`,
    orderHistory?.lastOrderDays && `Ordered in the last ${orderHistory.lastOrderDays} days`,
    excludeCouponCode && `Not used ${excludeCouponCode}`,
    excludeInactiveDays && `Opened the app in the last ${excludeInactiveDays} days`,
  ];
  return parts.filter(Boolean).join(" · ");
}

export function campaignView(campaign: Campaign): CampaignView {
  const metrics = campaign.metrics ?? {};
  return {
    _id: campaign._id,
    name: campaign.name,
    description: campaign.description,
    type: campaign.type ?? campaign.campaignType,
    status: String(campaign.status ?? "draft").toLowerCase(),
    title: campaign.content?.title,
    message: campaign.content?.message,
    audience: audienceInWords(campaign.targeting),
    sendAt: campaign.activatedAt ?? campaign.schedule?.scheduledAt,
    finishedAt: campaign.completedAt,
    people: metrics.targetCount ?? 0,
    reached: metrics.sentCount ?? 0,
    missed: metrics.failedCount ?? 0,
    opened: metrics.openCount ?? 0,
    createdAt: campaign.createdAt,
  };
}

/** Share of the people reached who opened it, or null before anyone was. */
export const openRate = (campaign: CampaignView) =>
  campaign.reached > 0 ? Math.min((campaign.opened / campaign.reached) * 100, 100) : null;
