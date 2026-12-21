import { Linking } from "react-native";

export interface Point {
  latitude: number;
  longitude: number;
}

/** A usable point, or null. 0,0 is what an unset position looks like. */
export function toPoint(value: any): Point | null {
  if (value?.latitude == null || value?.longitude == null) return null;
  const latitude = Number(value.latitude);
  const longitude = Number(value.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) < 0.0001 && Math.abs(longitude) < 0.0001) return null;
  return { latitude, longitude };
}

/**
 * The Google Maps link for a stop.
 *
 * By coordinates whenever there are any. Searching for the written address is
 * what sent riders to the wrong place: Maps goes to its best guess at the
 * words, which is often another street of the same name.
 */
export function directionsUrl(point: Point | null, address: string): string {
  const destination = point ? `${point.latitude},${point.longitude}` : address.trim();
  return (
    "https://www.google.com/maps/dir/?api=1&travelmode=driving&dir_action=navigate" +
    `&destination=${encodeURIComponent(destination)}`
  );
}

/** Opens turn-by-turn directions. False when no app or browser could take it. */
export async function openDirections(point: Point | null, address: string): Promise<boolean> {
  try {
    await Linking.openURL(directionsUrl(point, address));
    return true;
  } catch {
    return false;
  }
}

/** Straight-line kilometres between two points. */
export function kmBetween(a: Point, b: Point): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const h =
    Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(rad(a.latitude)) *
      Math.cos(rad(b.latitude)) *
      Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function kmLabel(km: number | null | undefined): string {
  if (km == null || !Number.isFinite(km)) return "—";
  if (km < 1) return `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m`;
  return `${km.toFixed(1)} km`;
}
