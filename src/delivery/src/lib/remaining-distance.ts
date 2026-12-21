import React from "react";
import * as Location from "expo-location";
import { kmBetween, type Point } from "@/lib/directions";

/**
 * How far the rider still is from the customer, kept up to date as they ride.
 * Null until there is a position, or if location is not allowed.
 */
export function useRemainingKm(drop: Point | null, active: boolean): number | null {
  const [here, setHere] = React.useState<Point | null>(null);

  React.useEffect(() => {
    if (!active || !drop) return;
    let stopped = false;
    let watch: Location.LocationSubscription | null = null;

    const use = (fix: Location.LocationObject | null) => {
      if (fix && !stopped)
        setHere({ latitude: fix.coords.latitude, longitude: fix.coords.longitude });
    };

    (async () => {
      try {
        const { status } = await Location.getForegroundPermissionsAsync();
        if (status !== "granted") return;
        use(await Location.getLastKnownPositionAsync({ maxAge: 60_000 }));
        const started = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.High, timeInterval: 5_000, distanceInterval: 20 },
          use
        );
        if (stopped) started.remove();
        else watch = started;
      } catch {
        // No position: the screen shows the trip distance instead.
      }
    })();

    return () => {
      stopped = true;
      watch?.remove();
    };
  }, [active, drop?.latitude, drop?.longitude]);

  return active && drop && here ? kmBetween(here, drop) : null;
}
