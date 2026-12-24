import { Alert as NativeAlert, Platform, type AlertButton, type AlertOptions } from "react-native";

/**
 * `Alert.alert` that also works in the web copy of the app.
 *
 * React Native's own does nothing at all in a browser, so there Log out,
 * Delete, Reject and Pickup Done appeared dead, "Saved" was never said, and
 * code waiting for an answer waited for ever. On the web the question is drawn
 * by <AlertHost>, which takes any number of buttons; a phone keeps its own box.
 */

export interface WebAlert {
  title: string;
  message?: string;
  buttons: AlertButton[];
  onDismiss?: () => void;
  /** Tapping outside only counts as an answer when there is a way to back out. */
  dismissable: boolean;
}

let show: ((alert: WebAlert) => void) | null = null;
/** Raised before the host was on screen; shown as soon as it is. */
const waiting: WebAlert[] = [];

export function setAlertHost(handler: ((alert: WebAlert) => void) | null) {
  show = handler;
  if (handler) waiting.splice(0).forEach(handler);
}

export const Alert = {
  alert(title: string, message?: string, buttons?: AlertButton[], options?: AlertOptions) {
    if (Platform.OS !== "web") {
      NativeAlert.alert(title, message, buttons, options);
      return;
    }
    const list = buttons?.length ? buttons : [{ text: "OK" }];
    const alert: WebAlert = {
      title,
      message,
      buttons: list,
      onDismiss: options?.onDismiss,
      dismissable: list.length === 1 || list.some((button) => button.style === "cancel"),
    };
    if (show) show(alert);
    else waiting.push(alert);
  },
};
