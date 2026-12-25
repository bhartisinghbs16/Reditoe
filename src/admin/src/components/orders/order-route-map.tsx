"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

/**
 * The journey one order took.
 *
 * Answers a specific question - which kitchen did this come from, where did
 * it go, and what route did the rider follow - so it shows those things and
 * nothing else. No other orders, no other riders, no unrelated pins.
 *
 * Loads Google's script the same way the live fleet map does, and for the
 * same reason: a console that never opens either screen never fetches a map.
 */

declare global {
  interface Window {
    /** Called by Google Maps when it refuses the key. */
    gm_authFailure?: () => void;
  }
}

const SCRIPT_ID = "google-maps-js";

interface Point {
  latitude: number;
  longitude: number;
}

interface Tracking {
  orderNumber?: string;
  status?: string;
  restaurant?: { name?: string; location?: Point | null };
  delivery?: { location?: Point | null };
  rider?: { name?: string; location?: Point | null } | null;
  routeCoordinates?: Point[];
}

/** How often a moving order is asked about again. */
const REFRESH_MS = 10_000;

/** Nothing moves after these, so there is nothing to keep asking about. */
const FINISHED = ["Delivered", "Cancelled", "RiderRejected", "Refunded"];

const KEY_REFUSED =
  "Google Maps refused this console's key. In Google Cloud, check that the Maps JavaScript API is on, billing is active, and this website is allowed for the key.";

let loader: Promise<void> | null = null;

function loadMaps(apiKey: string): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.google?.maps) return Promise.resolve();

  if (!loader) {
    loader = new Promise<void>((resolve, reject) => {
      const existing = document.getElementById(SCRIPT_ID);
      if (existing) {
        existing.addEventListener("load", () => resolve());
        existing.addEventListener("error", () => reject(new Error("maps failed")));
        return;
      }
      const script = document.createElement("script");
      script.id = SCRIPT_ID;
      script.async = true;
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&v=weekly`;
      script.onload = () => resolve();
      script.onerror = () => {
        loader = null;
        reject(new Error("Could not load Google Maps."));
      };
      document.head.appendChild(script);
    });
  }
  return loader;
}

const usable = (p?: Point | null) =>
  !!p &&
  Number.isFinite(p.latitude) &&
  Number.isFinite(p.longitude) &&
  !(p.latitude === 0 && p.longitude === 0);

const toLatLng = (p: Point) => ({ lat: p.latitude, lng: p.longitude });

export function OrderRouteMap({ orderId, height = 380 }: { orderId: string; height?: number }) {
  const holder = React.useRef<HTMLDivElement | null>(null);
  const map = React.useRef<google.maps.Map | null>(null);
  const drawn = React.useRef<(google.maps.Marker | google.maps.Polyline)[]>([]);
  /** Which places the view was last fitted to, so a refresh never undoes a zoom. */
  const fitted = React.useRef("");

  const [ready, setReady] = React.useState(false);
  const [mapError, setMapError] = React.useState<string | null>(null);

  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "";

  const tracking = useQuery<Tracking>({
    queryKey: ["orders", "tracking", orderId],
    queryFn: () => api.get<Tracking>(`/admin/orders/${orderId}/tracking`),
    refetchInterval: (query) =>
      FINISHED.includes(query.state.data?.status ?? "") ? false : REFRESH_MS,
  });

  const data = tracking.data;
  const pickup = data?.restaurant?.location;
  const drop = data?.delivery?.location;
  const rider = data?.rider?.location;
  const hasPlace = [pickup, drop, rider].some(usable);

  // The map itself, made once. Refreshes only move what is drawn on it.
  React.useEffect(() => {
    if (!apiKey || !hasPlace || map.current) return;
    let cancelled = false;

    // Google reports a refused key by calling this, not by failing the script.
    window.gm_authFailure = () => setMapError(KEY_REFUSED);

    loadMaps(apiKey)
      .then(() => {
        if (cancelled || !holder.current || map.current || !window.google?.maps) return;
        map.current = new window.google.maps.Map(holder.current, {
          center: { lat: 20.5937, lng: 78.9629 },
          zoom: 14,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: true,
        });
        setReady(true);
      })
      .catch((reason: Error) => !cancelled && setMapError(reason.message));

    return () => {
      cancelled = true;
    };
  }, [apiKey, hasPlace]);

  React.useEffect(() => {
    if (!ready || !map.current || !window.google?.maps || !data) return;
    const maps = window.google.maps;
    const target = map.current;

    drawn.current.forEach((item) => item.setMap(null));
    drawn.current = [];

    const pin = (at: Point, title: string, colour: string, label?: string) =>
      drawn.current.push(
        new maps.Marker({
          map: target,
          position: toLatLng(at),
          title,
          ...(label ? { label: { text: label, color: "#ffffff", fontWeight: "600" } } : {}),
          icon: {
            path: maps.SymbolPath.CIRCLE,
            scale: label ? 12 : 9,
            fillColor: colour,
            fillOpacity: 1,
            strokeColor: "#ffffff",
            strokeWeight: 2,
          },
          zIndex: label ? 1 : 2,
        })
      );

    if (usable(pickup)) pin(pickup!, `Pickup: ${data.restaurant?.name ?? "restaurant"}`, "#f97316", "P");
    if (usable(drop)) pin(drop!, "Delivery address", "#2563eb", "D");
    if (usable(rider)) pin(rider!, `${data.rider?.name ?? "Rider"} is here now`, "#16a34a");

    /**
     * The recorded path where there is one, and the straight line between
     * the two ends where there is not - dashed, so it is not mistaken for
     * a route anybody actually rode.
     */
    const travelled = (data.routeCoordinates ?? []).filter(usable);
    if (travelled.length > 1) {
      drawn.current.push(
        new maps.Polyline({
          map: target,
          path: travelled.map(toLatLng),
          strokeColor: "#16a34a",
          strokeWeight: 4,
        })
      );
    } else if (usable(pickup) && usable(drop)) {
      drawn.current.push(
        new maps.Polyline({
          map: target,
          path: [toLatLng(pickup!), toLatLng(drop!)],
          strokeOpacity: 0,
          icons: [
            {
              icon: { path: "M 0,-1 0,1", strokeOpacity: 0.7, scale: 3 },
              offset: "0",
              repeat: "14px",
            },
          ],
          strokeColor: "#94a3b8",
        })
      );
    }

    // Fit whatever exists, rather than guessing a zoom that suits one city.
    // Again only when a place appears or goes, not each time the rider moves.
    const places = [pickup, drop, rider];
    const shape = places.map((p) => (usable(p) ? "1" : "0")).join("");
    if (fitted.current !== shape) {
      fitted.current = shape;
      const seen = [...(places.filter(usable) as Point[]), ...travelled];
      const bounds = new maps.LatLngBounds();
      seen.forEach((p) => bounds.extend(toLatLng(p)));
      const spread = seen.some(
        (p) => p.latitude !== seen[0].latitude || p.longitude !== seen[0].longitude
      );
      if (spread) target.fitBounds(bounds, 48);
      else target.setCenter(toLatLng(seen[0]));
    }
  }, [ready, data, pickup, drop, rider]);

  const problem = !apiKey
    ? "No Google Maps key is configured for this console."
    : (mapError ??
      (tracking.isError && !data
        ? "Could not load this order's route."
        : data && !hasPlace
          ? "This order has no locations recorded, so there is no route to draw."
          : null));

  if (problem) {
    return (
      <div
        className="flex items-center justify-center rounded-xl border border-dashed border-border bg-muted/30 p-6 text-center text-sm text-muted-foreground"
        style={{ height }}
      >
        {problem}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="overflow-hidden rounded-xl border border-border" style={{ height }}>
        <div ref={holder} className="h-full w-full" />
      </div>
      <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
        {usable(pickup) && (
          <span className="flex items-center gap-1.5">
            <span className="inline-block size-2.5 rounded-full bg-[#f97316]" /> Pickup:{" "}
            {data?.restaurant?.name ?? "restaurant"}
          </span>
        )}
        {usable(drop) && (
          <span className="flex items-center gap-1.5">
            <span className="inline-block size-2.5 rounded-full bg-[#2563eb]" /> Delivery address
          </span>
        )}
        {usable(rider) ? (
          <span className="flex items-center gap-1.5">
            <span className="inline-block size-2.5 rounded-full bg-[#16a34a]" />{" "}
            {data?.rider?.name ?? "Rider"} now
          </span>
        ) : (
          data &&
          !FINISHED.includes(data.status ?? "") && (
            <span>
              {data.rider ? "Waiting for the partner's location" : "No delivery partner yet"}
            </span>
          )
        )}
      </div>
    </div>
  );
}
