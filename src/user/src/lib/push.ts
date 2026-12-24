import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { api } from "@/lib/api";

/**
 * Registering this device for push.
 *
 * The server has been able to send notifications all along — Firebase is
 * configured and the SDK initialises — but nothing ever told it where to send
 * them. No app asked Android for a token or handed one over, so `fcmTokens`
 * was empty for every account and every send had nowhere to go.
 *
 * The token is the device's, not the account's, so it is registered after
 * sign-in and withdrawn on sign-out; otherwise the next person to sign in on
 * a shared phone would keep receiving the last one's order updates.
 */

/** The customer's own switch for this phone, on the Notifications screen. */
const SWITCH_KEY = "reditoe.notifications.enabled";

export const pushSwitchedOn = async () =>
  (await AsyncStorage.getItem(SWITCH_KEY).catch(() => null)) !== "off";

export const rememberPushSwitch = (on: boolean) =>
  AsyncStorage.setItem(SWITCH_KEY, on ? "on" : "off");

/** Remembered so sign-out can withdraw exactly what was registered. */
let registered: string | null = null;

/** A heads-up banner while the app is open, not just in the tray. */
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

async function deviceToken(): Promise<string | null> {
  // Android delivers through FCM, which needs google-services.json compiled
  // into the build; without it this throws rather than returning nothing.
  try {
    const existing = await Notifications.getPermissionsAsync();
    const granted =
      existing.granted ||
      (existing.canAskAgain && (await Notifications.requestPermissionsAsync()).granted);
    if (!granted) return null;

    if (Platform.OS === "android") {
      // Delivery updates, so they are worth a sound but not an alarm.
      await Notifications.setNotificationChannelAsync("order-updates", {
        name: "Order updates",
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
        sound: "default",
      });
    }

    const { data } = await Notifications.getDevicePushTokenAsync();
    return typeof data === "string" ? data : null;
  } catch {
    // No Firebase config in this build, or no Play Services on the device.
    return null;
  }
}

/**
 * Called once the customer is signed in, and when they switch notifications
 * on. False when this phone will not get them: permission refused, no Google
 * services, or the server could not be told.
 */
export async function registerForPush(): Promise<boolean> {
  const token = await deviceToken();
  if (!token) return false;
  if (token === registered) return true;
  try {
    await api.registerPushToken(token, { platform: Platform.OS, app: "customer" });
    registered = token;
    return true;
  } catch {
    // The next sign-in, or the next launch, tries again.
    return false;
  }
}

/** Called on sign-out, so this phone stops receiving that account's orders. */
export async function unregisterForPush(): Promise<void> {
  // Not registered in this run of the app does not mean not registered: the
  // server keeps the token from the last one, so the phone is asked for it.
  let token = registered;
  registered = null;
  if (!token) {
    try {
      const { granted } = await Notifications.getPermissionsAsync();
      const { data } = granted ? await Notifications.getDevicePushTokenAsync() : { data: null };
      token = typeof data === "string" ? data : null;
    } catch {
      token = null;
    }
  }
  if (!token) return;
  try {
    await api.forgetPushToken(token);
  } catch {
    // The server drops unknown tokens on the first failed send anyway.
  }
}
