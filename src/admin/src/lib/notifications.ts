import type { NotificationRecord } from "@/lib/types";

/** The audiences and types the server accepts for a broadcast. */
export const NOTIFICATION_AUDIENCES = [
  { value: "ALL", label: "Everyone" },
  { value: "CUSTOMERS", label: "Customers" },
  { value: "NEW_CUSTOMERS", label: "New customers (joined in the last 30 days)" },
  { value: "EXISTING_CUSTOMERS", label: "Existing customers (joined earlier)" },
  { value: "RIDERS", label: "Delivery partners" },
  { value: "VENDORS", label: "Restaurants" },
];

export const NOTIFICATION_TYPES = [
  { value: "PROMOTIONAL", label: "Promotional" },
  { value: "ORDER_STATUS", label: "Order update" },
  { value: "SYSTEM", label: "System" },
  { value: "ALERT", label: "Alert" },
];

/** What actually happened, in the numbers the server counted. */
export function sentSummary(notification?: NotificationRecord) {
  if (notification?.status !== "sent") {
    return "Sending. The list shows how many phones it reached.";
  }
  const people = notification.targetCount ?? 0;
  const phones = notification.sentCount ?? 0;
  return `Sent to ${people} ${people === 1 ? "person" : "people"}. It reached ${phones} ${phones === 1 ? "phone" : "phones"}.`;
}
