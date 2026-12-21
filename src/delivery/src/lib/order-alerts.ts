import { AppState, Platform } from "react-native";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { api } from "@/lib/api";

/**
 * The alert for an order request.
 *
 * With the app closed or behind another one, the server's message is drawn by
 * the notification library as a heads-up card with Accept and Reject on it.
 * With the app open the card is `OrderRequestPopup`, and this only makes the
 * sound for it.
 *
 * The ids match the server's services/riderPushService.js.
 */
const CHANNEL = "order_requests";
const CATEGORY = "order_request";
const TASK = "reditoe-order-requests";

export const ACCEPT = "ACCEPT";
export const REJECT = "REJECT";

export const requestTag = (orderId: string) => `order-request-${orderId}`;

export async function setUpOrderAlerts(): Promise<void> {
  if (Platform.OS === "web") return;
  try {
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync(CHANNEL, {
        name: "Order requests",
        description: "Rings when a new order is offered to you",
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 500, 250, 500, 250, 500],
        sound: "default",
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      });
    }
    await Notifications.setNotificationCategoryAsync(CATEGORY, [
      { identifier: ACCEPT, buttonTitle: "Accept", options: { opensAppToForeground: true } },
      {
        identifier: REJECT,
        buttonTitle: "Reject",
        options: { opensAppToForeground: false, isDestructive: true },
      },
    ]);
    await Notifications.registerTaskAsync(TASK);
  } catch {
    // The request still shows inside the app.
  }
}

/** The alert sound while the app is open; push.ts keeps it from drawing a banner. */
export async function ringForRequest(orderId: string, title: string, body: string) {
  if (Platform.OS === "web" || AppState.currentState !== "active") return;
  try {
    await Notifications.scheduleNotificationAsync({
      identifier: requestTag(orderId),
      content: { title, body, sound: "default", data: { type: "order_request", orderId } },
      trigger: Platform.OS === "android" ? { channelId: CHANNEL } : null,
    });
  } catch {
    // Notifications are switched off; the popup still shows and vibrates.
  }
}

export async function clearRequest(orderId: string) {
  if (Platform.OS === "web") return;
  await Notifications.dismissNotificationAsync(requestTag(orderId)).catch(() => {});
}

/** Reads our own payload out of whatever wrapper Android delivered it in. */
function payloadOf(data: any): { type?: string; orderId?: string } {
  const raw = data?.data ?? {};
  if (raw.type) return raw;
  for (const text of [raw.body, raw.dataString]) {
    if (typeof text !== "string") continue;
    try {
      const parsed = JSON.parse(text);
      if (parsed?.type) return parsed;
    } catch {
      // Not ours.
    }
  }
  return {};
}

/**
 * Runs without the app on screen: rejecting from the card, and taking the card
 * away once another partner has the order.
 */
if (Platform.OS !== "web") {
  TaskManager.defineTask(TASK, async ({ data }) => {
    const event = data as any;
    if (event?.actionIdentifier) {
      const orderId = event.notification?.request?.content?.data?.orderId;
      if (event.actionIdentifier === REJECT && orderId) {
        await api.rejectOrder(String(orderId)).catch(() => {});
        await clearRequest(String(orderId));
      }
      return;
    }
    const { type, orderId } = payloadOf(event);
    if (type === "order_request_closed" && orderId) await clearRequest(orderId);
  });
}
