import React from "react";
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Location from "expo-location";
import { LocationOff, locate, type Fix } from "@/lib/locate";
import { Card, Txt, colors } from "@/components/ui";
import { ScreenHeader, useGoBack } from "@/components/screen-header";
import { Alert } from "@/lib/alert";
import { PinPicker, canPickOnMap } from "@/components/pin-picker";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { requestLocationWithDisclosure } from "@/lib/location-permission";
import { KeyboardScroll } from "@/components/keyboard";
import { cleanPincode, cleanPlace, firstError, pincodeError, placeError } from "@/lib/validation";

/**
 * Adding a delivery address.
 *
 * The address screen had an "Add New Address" panel that was not connected to
 * anything - a dashed box with a chevron and no handler - so a customer whose
 * address was not one of the two seeded ones had no way to enter their own.
 *
 * The coordinates matter as much as the words. Without them the rider's route
 * has no destination and the tracking map cannot draw the last leg, so this
 * offers to take the current position rather than leaving it to be typed.
 */

const LABELS = ["Home", "Office", "Other"] as const;

/** Where the map opens when nothing better is known. */
const TIRUPATI = { latitude: 13.6288, longitude: 79.4192 };

function Field({
  label,
  value,
  onChange,
  placeholder,
  keyboardType,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  keyboardType?: "default" | "number-pad";
}) {
  const [focused, setFocused] = React.useState(false);
  return (
    <View className="mt-3">
      <Txt size="tiny" tone="muted" className="mb-1.5">
        {label}
      </Txt>
      <View
        className={`h-12 justify-center rounded-tile border px-3 ${
          focused ? "border-brand-500" : "border-line"
        }`}
      >
        <TextInput
          value={value}
          onChangeText={onChange}
          placeholder={placeholder}
          placeholderTextColor={colors.ink.faint}
          keyboardType={keyboardType ?? "default"}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          className="p-0 text-[15px] text-ink"
        />
      </View>
    </View>
  );
}

export default function NewAddressScreen() {
  /*
   * The same screen adds and edits. It already knows how to locate an address
   * and validate one, and a second half-featured editor beside it would only
   * disagree with this one.
   */
  const { id } = useLocalSearchParams<{ id?: string }>();
  const editingId = typeof id === "string" && id ? id : null;
  const goBack = useGoBack();
  const { reloadAuthedData, savedAddresses, here } = useStore();
  const editing = savedAddresses.find((entry) => entry.id === editingId);

  const [label, setLabel] = React.useState<(typeof LABELS)[number]>("Home");
  const [street, setStreet] = React.useState("");
  const [city, setCity] = React.useState("");
  const [state, setState] = React.useState("");
  const [zip, setZip] = React.useState("");

  /* Filled from the address being corrected, once it has loaded - and only
     once, or a refresh in the background undoes what has been typed. */
  const loaded = React.useRef(false);
  React.useEffect(() => {
    if (!editingId || loaded.current) return;
    const existing = savedAddresses.find((entry) => entry.id === editingId);
    if (!existing) return;
    loaded.current = true;
    setLabel(
      (LABELS as readonly string[]).includes(existing.label)
        ? (existing.label as (typeof LABELS)[number])
        : "Home"
    );
    setStreet(existing.street ?? "");
    setCity(existing.city ?? "");
    setState(existing.state ?? "");
    setZip(existing.zipCode ?? "");
    if (existing.latitude != null && existing.longitude != null) {
      setPoint({ latitude: existing.latitude, longitude: existing.longitude });
    }
  }, [editingId, savedAddresses]);
  const [point, setPoint] = React.useState<{ latitude: number; longitude: number } | null>(null);
  /**
   * "finding" until there is any position at all; "sharpening" while a first
   * one is on screen and GPS is still closing in on the door.
   */
  const [locating, setLocating] = React.useState<"idle" | "finding" | "sharpening">("idle");
  const [accuracy, setAccuracy] = React.useState<number | null>(null);
  /** The point was read from this phone, or put on the map, on this visit. */
  const [captured, setCaptured] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  /** The open map: where it starts, and whether Save opened it. */
  const [picking, setPicking] = React.useState<{
    start: { latitude: number; longitude: number };
    saving: boolean;
  } | null>(null);

  /** What was filled in from the map, so a better reading may replace it. */
  const filled = React.useRef({ street: "", city: "", state: "", zip: "" });
  const lastPoint = React.useRef<Fix | null>(null);
  const alive = React.useRef(true);
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /**
   * Fills the address in from where the phone is.
   *
   * Reverse geocoding is best-effort: it gives a street and a city on a good
   * day and nothing useful on a bad one, so whatever comes back is offered
   * as a starting point: only into a box that is empty, or that still holds
   * what this put there. The coordinates are kept either way, because those
   * are what the rider actually navigates to.
   */
  const describe = async (fix: Fix) => {
    const [place] = await Location.reverseGeocodeAsync(fix).catch(() => []);
    // A later, better position may have been read while this one was looked up.
    if (!place || !alive.current || lastPoint.current !== fix) return;
    const suggest = (
      key: keyof typeof filled.current,
      next: string,
      set: React.Dispatch<React.SetStateAction<string>>
    ) => {
      if (!next) return;
      const before = filled.current[key];
      filled.current[key] = next;
      set((current) => (!current.trim() || current === before ? next : current));
    };
    const line = [place.name, place.street, place.district]
      .filter((part, index, all) => part && all.indexOf(part) === index)
      .join(", ");
    suggest("street", line, setStreet);
    suggest("city", cleanPlace(place.city ?? place.subregion ?? ""), setCity);
    suggest("state", cleanPlace(place.region ?? ""), setState);
    suggest("zip", place.postalCode ?? "", setZip);
  };

  const useCurrentLocation = async () => {
    setLocating("finding");
    try {
      const status = (await requestLocationWithDisclosure()) ? "granted" : "denied";
      if (status !== "granted") {
        Alert.alert(
          "Location permission needed",
          "Allow location access to fill your address automatically, or type it in below."
        );
        return;
      }

      const show = (fix: Fix) => {
        if (!alive.current) return;
        lastPoint.current = fix;
        setPoint({ latitude: fix.latitude, longitude: fix.longitude });
        setAccuracy(fix.accuracy);
        setCaptured(true);
      };
      let first = true;
      const best = await locate((fix) => {
        show(fix);
        if (first && alive.current) {
          first = false;
          setLocating("sharpening");
          void describe(fix);
        }
      });
      show(best);
      void describe(best);
    } catch (error) {
      if (!alive.current) return;
      Alert.alert(
        error instanceof LocationOff ? "Location is switched off" : "Could not read your location",
        error instanceof LocationOff
          ? "Turn on location in your phone's settings and try again, or type your address in below."
          : "Please try again near a window, or type your address in below."
      );
    } finally {
      if (alive.current) setLocating("idle");
    }
  };

  const problem = firstError(
    street.trim().length > 2 ? null : "Enter your flat, house number and street.",
    placeError(city, "city"),
    placeError(state, "state"),
    pincodeError(zip)
  );
  const ready = !problem;

  /**
   * Opens the map near the address: at the point there is, else where the
   * written lines lead, else where the phone is.
   */
  const openMap = async (whileSaving: boolean) => {
    let start = captured ? point : null;
    const line = [street, city, state, zip].map((part) => part.trim()).filter(Boolean).join(", ");
    if (!start && line) {
      const [found] = await Location.geocodeAsync(line).catch(() => []);
      if (found) start = { latitude: found.latitude, longitude: found.longitude };
    }
    start ??= point ?? (here ? { latitude: here.latitude, longitude: here.longitude } : TIRUPATI);
    if (alive.current) setPicking({ start, saving: whileSaving });
  };

  const save = async () => {
    // Says what is wrong rather than leaving a grey button that does nothing.
    if (problem) {
      Alert.alert("Check the address", problem);
      return;
    }
    /*
     * Looked up from the text, an address lands on the street or the middle
     * of the town, and that is where the rider was sent. So a new address, or
     * one whose lines changed, gets its pin from the customer.
     */
    const moved =
      !editing ||
      street.trim() !== (editing.street ?? "") ||
      city.trim() !== (editing.city ?? "") ||
      state.trim() !== (editing.state ?? "") ||
      zip.trim() !== (editing.zipCode ?? "");
    if (canPickOnMap && !captured && (moved || !point || editing?.approximate)) {
      await openMap(true);
      return;
    }
    await store(captured ? point : null);
  };

  const store = async (exact: { latitude: number; longitude: number } | null) => {
    setSaving(true);
    try {
      const payload = {
        label,
        street: street.trim(),
        city: city.trim(),
        state: state.trim(),
        zipCode: zip.trim(),
        /*
         * Only a point taken here. An address being edited used to send its
         * old point back with the new street, so the server kept the old
         * place and the rider was sent there. Left out, the server looks the
         * new street up, and keeps the point when only the label changed.
         */
        ...(exact ? { coordinates: { latitude: exact.latitude, longitude: exact.longitude } } : {}),
      };

      if (editingId) {
        await api.updateAddress(editingId, payload);
      } else {
        await api.addAddress(payload);
      }
      // The list on the previous screen is loaded with the rest of the
      // signed-in data, so it has to be told this happened.
      await reloadAuthedData();
      goBack();
    } catch (error) {
      Alert.alert(
        "Could not save the address",
        error instanceof Error ? error.message : "Please try again."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-surface">
      <ScreenHeader title={editingId ? "Edit Address" : "Add New Address"} />

      <KeyboardScroll
        showsVerticalScrollIndicator={false}
        contentContainerClassName="pb-32"
        keyboardShouldPersistTaps="handled"
      >
        <Card className="mx-4 mt-2 p-3">
          <Pressable
            onPress={useCurrentLocation}
            disabled={locating !== "idle"}
            className="flex-row items-center gap-3 active:opacity-70"
          >
            <View className="h-10 w-10 items-center justify-center rounded-full bg-brand-50">
              {locating !== "idle" ? (
                <ActivityIndicator size="small" color={colors.brand[600]} />
              ) : (
                <Ionicons name="locate" size={19} color={colors.brand[600]} />
              )}
            </View>
            <View className="min-w-0 flex-1">
              <Txt weight="bold" tone="brand">
                {locating === "finding"
                  ? "Finding you…"
                  : locating === "sharpening"
                    ? "Found you. Getting your exact spot…"
                    : captured
                      ? "Update to my current location"
                      : "Use my current location"}
              </Txt>
              <Txt size="tiny" tone="muted">
                {captured
                  ? accuracy != null
                    ? `Location captured, accurate to about ${Math.max(1, Math.round(accuracy))} m`
                    : "Location captured"
                  : point
                    ? "This address already has a location"
                    : "Fills the address and helps your rider find you"}
              </Txt>
            </View>
            {!!point && locating === "idle" && (
              <Ionicons name="checkmark-circle" size={20} color={colors.leaf[600]} />
            )}
          </Pressable>
        </Card>

        {canPickOnMap && (
          <Card className="mx-4 mt-2 p-3">
            <Pressable
              onPress={() => void openMap(false)}
              className="flex-row items-center gap-3 active:opacity-70"
            >
              <View className="h-10 w-10 items-center justify-center rounded-full bg-brand-50">
                <Ionicons name="map-outline" size={19} color={colors.brand[600]} />
              </View>
              <View className="min-w-0 flex-1">
                <Txt weight="bold" tone="brand">
                  {captured ? "Adjust the pin on the map" : "Set the exact location on the map"}
                </Txt>
                <Txt size="tiny" tone="muted">
                  Your rider is navigated to exactly this point
                </Txt>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.ink.faint} />
            </Pressable>
          </Card>
        )}

        <View className="mx-4 mt-4 flex-row gap-2">
          {LABELS.map((option) => (
            <Pressable
              key={option}
              onPress={() => setLabel(option)}
              className={`flex-1 items-center rounded-tile border py-2.5 active:opacity-70 ${
                label === option ? "border-brand-500 bg-brand-50" : "border-line"
              }`}
            >
              <Txt
                size="sm"
                weight={label === option ? "bold" : "regular"}
                tone={label === option ? "brand" : "default"}
              >
                {option}
              </Txt>
            </Pressable>
          ))}
        </View>

        <View className="mx-4">
          <Field
            label="Flat, house no., building, street"
            value={street}
            onChange={setStreet}
            placeholder="2nd Cross, Srinivas Nagar"
          />
          <Field
            label="City"
            value={city}
            onChange={(next) => setCity(cleanPlace(next))}
            placeholder="Tirupati"
          />
          <Field
            label="State"
            value={state}
            onChange={(next) => setState(cleanPlace(next))}
            placeholder="Andhra Pradesh"
          />
          <Field
            label="PIN code"
            value={zip}
            onChange={(next) => setZip(cleanPincode(next))}
            placeholder="517501"
            keyboardType="number-pad"
          />
        </View>

        {!point && (
          <View className="mx-4 mt-4 flex-row items-start gap-2 rounded-tile bg-surface-sunken px-3 py-2.5">
            <Ionicons name="information-circle" size={15} color={colors.ink.muted} />
            <Txt size="tiny" tone="muted" className="flex-1">
              Without your location the rider only has the written address to go
              on. {canPickOnMap ? "Setting it on the map" : "Tapping the button above"} helps them find
              your door.
            </Txt>
          </View>
        )}
      </KeyboardScroll>

      {picking && (
        <PinPicker
          start={picking.start}
          onClose={() => setPicking(null)}
          onPick={(spot) => {
            setPicking(null);
            setPoint(spot);
            setAccuracy(null);
            setCaptured(true);
            if (picking.saving) void store(spot);
          }}
          onSkip={
            picking.saving
              ? () => {
                  setPicking(null);
                  void store(null);
                }
              : undefined
          }
        />
      )}

      <View className="absolute inset-x-0 bottom-0 border-t border-line bg-surface px-4 pb-6 pt-3">
        <Pressable
          onPress={save}
          disabled={saving}
          className={`h-13 items-center justify-center rounded-tile py-3.5 ${
            ready && !saving ? "bg-brand-600 active:opacity-90" : "bg-line-strong"
          }`}
        >
          <Txt weight="bold" tone="white">
            {saving ? "Saving…" : "Save address"}
          </Txt>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}
