import type { Coordinate } from "@/components/live-map-common";

export interface PinPickerProps {
  /** Where the map opens. */
  start: Coordinate;
  onPick: (point: Coordinate) => void;
  /** Offered while saving, for a customer who cannot place the pin. */
  onSkip?: () => void;
  onClose: () => void;
}
