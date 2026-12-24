import { Alert as NativeAlert, Platform, type AlertButton, type AlertOptions } from "react-native";

/**
 * `Alert.alert` that also works in the web copy of the app.
 *
 * React Native's own does nothing at all in a browser, so there a "Delete?"
 * question never appeared, "Saved" was never said, and code waiting for an
 * answer waited for ever.
 */
export const Alert = {
  alert(title: string, message?: string, buttons?: AlertButton[], options?: AlertOptions) {
    if (Platform.OS !== "web") {
      NativeAlert.alert(title, message, buttons, options);
      return;
    }
    const text = [title, message].filter(Boolean).join("\n\n");
    const cancel = buttons?.find((button) => button.style === "cancel");
    const action = buttons?.find((button) => button.style !== "cancel");
    if (!cancel) {
      window.alert(text);
      action?.onPress?.();
    } else if (window.confirm(text)) {
      action?.onPress?.();
    } else {
      cancel.onPress?.();
    }
  },
};
