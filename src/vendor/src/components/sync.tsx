import React from "react";
import { ActivityIndicator, Pressable, RefreshControl, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Txt, colors } from "@/components/ui";
import { useStore } from "@/lib/store";

/** Pull down to read everything again. Handed to a ScrollView's refreshControl. */
export function usePullRefresh() {
  const { refresh } = useStore();
  const [busy, setBusy] = React.useState(false);

  return (
    <RefreshControl
      refreshing={busy}
      tintColor={colors.brand[600]}
      colors={[colors.brand[600]]}
      onRefresh={async () => {
        setBusy(true);
        await refresh();
        setBusy(false);
      }}
    />
  );
}

/**
 * Says so when what is on screen could not be brought up to date.
 *
 * The failure was recorded and never shown, so a kitchen that had lost its
 * connection looked exactly like one with no orders.
 */
export function SyncNote() {
  const { error, refresh } = useStore();
  if (!error) return null;
  return (
    <Pressable
      onPress={() => void refresh()}
      accessibilityRole="button"
      accessibilityLabel="Try again"
      className="mx-4 mt-3 flex-row items-center gap-2 rounded-tile bg-bad-soft px-3 py-2.5 active:opacity-70"
    >
      <Ionicons name="cloud-offline-outline" size={16} color={colors.bad.default} />
      <Txt size="tiny" className="min-w-0 flex-1 text-bad-ink">
        {error}
      </Txt>
      <Txt size="tiny" weight="bold" tone="bad">
        Try again
      </Txt>
    </Pressable>
  );
}

/** A short list to choose one thing from, opened under the button that asked. */
export function OptionList<T extends string>({
  options,
  value,
  onChange,
  title,
  className = "",
}: {
  options: { id: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
  title?: string;
  className?: string;
}) {
  return (
    <View className={`overflow-hidden rounded-card border border-line bg-surface ${className}`}>
      {title && (
        <Txt size="micro" weight="bold" tone="muted" className="px-3 pb-1 pt-2.5">
          {title}
        </Txt>
      )}
      {options.map((option, index) => (
        <Pressable
          key={option.id}
          onPress={() => onChange(option.id)}
          accessibilityRole="radio"
          accessibilityState={{ selected: option.id === value }}
          className={`flex-row items-center justify-between px-3 py-2.5 active:opacity-70 ${
            index > 0 ? "border-t border-line" : ""
          }`}
        >
          <Txt size="sm" weight={option.id === value ? "bold" : "regular"}>
            {option.label}
          </Txt>
          {option.id === value && (
            <Ionicons name="checkmark" size={16} color={colors.brand[600]} />
          )}
        </Pressable>
      ))}
    </View>
  );
}

/**
 * Waits for the restaurant's own record before showing a form made from it.
 *
 * A form fills its fields once, so one opened before the record arrived - from
 * a notification, or straight after signing in - started blank and saved the
 * blanks over what was there.
 */
export function WhenLoaded({ children }: { children: () => React.ReactElement }) {
  const { loaded, error } = useStore();
  if (loaded) return children();
  if (error) return <SyncNote />;
  return <ActivityIndicator className="mt-16" color={colors.brand[600]} />;
}
