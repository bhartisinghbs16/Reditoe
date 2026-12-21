import * as Location from "expo-location";

/**
 * Where the phone is: something at once, something exact a moment later.
 *
 * A single `getCurrentPositionAsync` gives nothing until the phone is
 * satisfied with its fix, which indoors can take half a minute, and then
 * settles for one that may be a hundred metres out. This asks three ways at
 * the same time - the phone's own recent position, a quick network fix, and
 * GPS - and reports each better answer as it arrives, so the screen can carry
 * on with the first while the pin is still being sharpened.
 */

export interface Fix {
  latitude: number;
  longitude: number;
  /** Metres the phone thinks it could be out by, when it says. */
  accuracy: number | null;
}

/** Close enough to stop looking: the right building. */
const GOOD_ENOUGH_METRES = 20;
/** How long to keep sharpening once there is something to show. */
const SHARPEN_MS = 7000;
/** How long to wait when nothing at all has come back. */
const GIVE_UP_MS = 20000;
/** An older position than this may be somewhere else entirely. */
const RECENT_MS = 60000;

export class LocationOff extends Error {
  constructor() {
    super("Location is switched off on this phone.");
    this.name = "LocationOff";
  }
}

/** The point from an expo reading. */
const toFix = (position: Location.LocationObject): Fix => ({
  latitude: position.coords.latitude,
  longitude: position.coords.longitude,
  accuracy: position.coords.accuracy ?? null,
});

const metres = (fix: Fix) => fix.accuracy ?? 1000;

export async function locate(onFix?: (fix: Fix) => void): Promise<Fix> {
  if (!(await Location.hasServicesEnabledAsync().catch(() => true))) {
    // Android can offer to switch it on without leaving the app.
    await Location.enableNetworkProviderAsync().catch(() => {});
    if (!(await Location.hasServicesEnabledAsync().catch(() => true))) throw new LocationOff();
  }

  return new Promise<Fix>((resolve, reject) => {
    let best: Fix | null = null;
    /** A remembered position is a stand-in; any real reading replaces it. */
    let remembered = false;
    let done = false;
    let watcher: Location.LocationSubscription | null = null;

    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(sharpen);
      clearTimeout(giveUp);
      watcher?.remove();
      if (best) resolve(best);
      else reject(new Error("The phone could not find its position."));
    };

    const offer = (fix: Fix, fromMemory = false) => {
      if (done) return;
      if (best && fromMemory) return;
      if (best && !remembered && metres(fix) >= metres(best)) return;
      best = fix;
      remembered = fromMemory;
      onFix?.(fix);
      if (!fromMemory && metres(fix) <= GOOD_ENOUGH_METRES) finish();
    };

    const sharpen = setTimeout(() => best && finish(), SHARPEN_MS);
    const giveUp = setTimeout(finish, GIVE_UP_MS);

    /** After the sharpening time, the first real reading is taken as it is. */
    const startedAt = Date.now();
    const take = (position: Location.LocationObject) => {
      offer(toFix(position));
      if (Date.now() - startedAt > SHARPEN_MS) finish();
    };

    Location.getLastKnownPositionAsync({ maxAge: RECENT_MS, requiredAccuracy: 200 })
      .then((position) => position && offer(toFix(position), true))
      .catch(() => {});

    Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })
      .then(take)
      .catch(() => {});

    Location.watchPositionAsync(
      { accuracy: Location.Accuracy.Highest, timeInterval: 500, distanceInterval: 0 },
      take
    )
      .then((subscription) => {
        if (done) subscription.remove();
        else watcher = subscription;
      })
      .catch(() => {});
  });
}
