import React from "react";
import { ActivityIndicator, Modal, Pressable, View } from "react-native";
import MapView, { PROVIDER_GOOGLE } from "react-native-maps";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import { Txt, colors } from "@/components/ui";
import { regionFor, type Coordinate } from "@/components/live-map-common";
import type { PinPickerProps } from "@/components/pin-picker-common";

/**
 * Putting the pin on the customer's own door.
 *
 * The map moves under a pin that stays in the middle; wherever it ends up is
 * the exact point the rider is navigated to. react-native-maps has no web
 * build, so pin-picker.web.tsx stands in for it there.
 */
export const canPickOnMap = true;

const PIN = 44;

export function PinPicker({ start, onPick, onSkip, onClose }: PinPickerProps) {
  const [centre, setCentre] = React.useState<Coordinate>(start);
  const [moving, setMoving] = React.useState(false);

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView edges={["top", "bottom"]} className="flex-1 bg-surface">
        <View className="flex-row items-center gap-3 px-4 py-3">
          <Pressable
            onPress={onClose}
            accessibilityLabel="Back to the address"
            className="h-10 w-10 items-center justify-center rounded-full bg-surface-sunken"
          >
            <Ionicons name="arrow-back" size={22} color={colors.ink.default} />
          </Pressable>
          <View className="min-w-0 flex-1">
            <Txt size="lg" weight="bold">
              Set your exact location
            </Txt>
            <Txt size="tiny" tone="muted">
              Move the map until the pin is on your door
            </Txt>
          </View>
        </View>

        <View className="flex-1">
          <MapView
            provider={PROVIDER_GOOGLE}
            style={{ flex: 1 }}
            initialRegion={{ ...regionFor([start]), latitudeDelta: 0.004, longitudeDelta: 0.004 }}
            showsUserLocation={false}
            toolbarEnabled={false}
            rotateEnabled={false}
            pitchEnabled={false}
            onRegionChange={() => setMoving(true)}
            onRegionChangeComplete={({ latitude, longitude }) => {
              setCentre({ latitude, longitude });
              setMoving(false);
            }}
          />
          {/* The tip of the pin, not its middle, is on the centre of the map. */}
          <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
            <Ionicons
              name="location"
              size={PIN}
              color={colors.brand[600]}
              style={{ marginBottom: PIN }}
            />
          </View>
        </View>

        <View className="gap-2 border-t border-line px-4 pb-3 pt-3">
          <Pressable
            onPress={() => onPick(centre)}
            disabled={moving}
            className="items-center justify-center rounded-tile bg-brand-600 py-3.5 active:opacity-90"
          >
            {moving ? (
              <ActivityIndicator size="small" color="#ffffff" />
            ) : (
              <Txt weight="bold" tone="white">
                Confirm this location
              </Txt>
            )}
          </Pressable>
          {onSkip && (
            <Pressable onPress={onSkip} className="items-center py-2 active:opacity-70">
              <Txt size="sm" tone="muted">
                Save without a pin
              </Txt>
            </Pressable>
          )}
        </View>
      </SafeAreaView>
    </Modal>
  );
}
