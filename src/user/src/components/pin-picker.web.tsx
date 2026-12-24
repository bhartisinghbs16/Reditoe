import type { PinPickerProps } from "@/components/pin-picker-common";

/** react-native-maps has no web build: the web keeps "Use my current location" only. */
export const canPickOnMap = false;

export function PinPicker(_props: PinPickerProps) {
  return null;
}
