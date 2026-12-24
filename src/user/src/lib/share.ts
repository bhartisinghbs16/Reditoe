import { Platform, Share } from "react-native";
import { Alert } from "@/lib/alert";

/** The customer app on the web, which is where a shared link opens. */
export const APP_LINK = "https://admin.reditoe.com/app";

/**
 * Opens the phone's share sheet.
 *
 * Most desktop browsers have none, and asking for it there throws. The text is
 * copied instead and the customer told so, rather than the button doing
 * nothing.
 */
export async function shareText(message: string): Promise<void> {
  const browser = Platform.OS === "web" ? globalThis.navigator : undefined;
  if (browser && !browser.share) {
    try {
      await browser.clipboard.writeText(message);
      Alert.alert("Copied", "The message is copied. Paste it wherever you want to send it.");
    } catch {
      Alert.alert("Copy this message", message);
    }
    return;
  }
  try {
    await Share.share({ message });
  } catch (error) {
    // Closing the browser's sheet is reported as an error; it is not one.
    if (error instanceof Error && error.name === "AbortError") return;
    Alert.alert("Couldn't share", "Please try again.");
  }
}
