import React from "react";
import { Platform } from "react-native";
import { useRouter } from "expo-router";
import * as Notifications from "expo-notifications";
import { useStore } from "@/lib/store";

/**
 * Opens the order a notification is about when it is pressed.
 *
 * Pressing "Your order is on the way" only opened the app wherever it was
 * last. Waits for the session, because until then the sign-in gate would take
 * the order screen away again.
 */
export function NotificationTaps() {
  const router = useRouter();
  const { authReady, signedIn } = useStore();
  const handled = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (Platform.OS === "web" || !authReady || !signedIn) return;

    const open = (response: Notifications.NotificationResponse) => {
      const { identifier, content } = response.notification.request;
      if (handled.current === identifier) return;
      handled.current = identifier;
      Notifications.clearLastNotificationResponse();
      const { orderId } = (content.data ?? {}) as { orderId?: string };
      if (orderId) router.push(`/order/${orderId}`);
    };

    try {
      // The press that opened the app, if one did.
      const last = Notifications.getLastNotificationResponse();
      if (last) open(last);
    } catch {
      // Not available on this platform.
    }
    const subscription = Notifications.addNotificationResponseReceivedListener(open);
    return () => subscription.remove();
  }, [authReady, signedIn, router]);

  return null;
}
