import React from "react";
import { ActivityIndicator, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Txt, colors } from "@/components/ui";

/**
 * What stands where the map goes when there is no map to show.
 *
 * This file used to draw a made-up street plan with a made-up route on it,
 * which customers took for their own delivery. It says so plainly instead.
 */
export function MapPlaceholder({ height = 200, loading }: { height?: number; loading?: boolean }) {
  return (
    <View
      style={{ height, borderRadius: 14 }}
      className="items-center justify-center gap-2 bg-surface-sunken px-6"
    >
      {loading ? (
        <ActivityIndicator size="small" color={colors.brand[600]} />
      ) : (
        <Ionicons name="map-outline" size={26} color={colors.ink.muted} />
      )}
      <Txt size="tiny" tone="muted" className="text-center">
        {loading ? "Loading map…" : "The map isn't available for this order right now."}
      </Txt>
    </View>
  );
}
