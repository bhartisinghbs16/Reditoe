import React from "react";
import { ActivityIndicator, Alert, AppState, Linking, Pressable, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Panel, Txt, colors } from "@/components/ui";
import { money } from "@/lib/format";
import { api, type PaymentStatement } from "@/lib/api";

/** "2026-12-14" → "14 Dec 2026". */
const day = (value: string) =>
  new Date(`${value}T00:00:00+05:30`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });

/**
 * The invoices and payment statements Reditoe has issued to this partner.
 *
 * They appear as soon as the admin processes a payment, so the list is read
 * again each time the screen is opened or the app comes back to it. A document
 * opens in the phone's own PDF viewer, which is also where it is saved.
 */
export function PaymentStatements() {
  const [statements, setStatements] = React.useState<PaymentStatement[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [opening, setOpening] = React.useState<string | null>(null);
  const [showAll, setShowAll] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      setStatements(await api.paymentStatements());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useFocusEffect(
    React.useCallback(() => {
      void load();
      const back = AppState.addEventListener("change", (state) => {
        if (state === "active") void load();
      });
      return () => back.remove();
    }, [load])
  );

  const open = async (statement: PaymentStatement, entry: PaymentStatement["documents"][number]) => {
    const key = `${statement.id}:${entry.type}:${entry.part}`;
    setOpening(key);
    try {
      await Linking.openURL(await api.paymentDocumentLink(statement.id, entry.type, entry.part));
    } catch (error) {
      Alert.alert(
        "Couldn't open the document",
        error instanceof Error ? error.message : "Please try again."
      );
    } finally {
      setOpening(null);
    }
  };

  const shown = showAll ? statements : statements?.slice(0, 3);

  return (
    <Panel
      title="Invoices & Statements"
      subtitle="Issued to you by Reditoe"
      accent="green"
      action={(statements?.length ?? 0) > 3 ? (showAll ? "Show less" : "View all") : undefined}
      onAction={() => setShowAll((all) => !all)}
    >
      {!statements && !failed && (
        <View className="py-6">
          <ActivityIndicator color={colors.green[600]} />
        </View>
      )}

      {!statements && failed && (
        <Pressable onPress={() => void load()} className="px-4 pb-5 active:opacity-70">
          <Txt size="sm" tone="muted">
            The documents could not be loaded. Tap to try again.
          </Txt>
        </Pressable>
      )}

      {statements?.length === 0 && (
        <Txt size="sm" tone="muted" className="px-4 pb-5">
          Your invoices and payment statements will appear here once Reditoe processes a payment.
        </Txt>
      )}

      {shown?.map((statement) => (
        <View key={statement.id} className="border-t border-line px-4 py-3">
          <View className="flex-row items-center justify-between gap-3">
            <View className="min-w-0 flex-1">
              <Txt size="sm" weight="bold">
                {day(statement.from)} to {day(statement.to)}
              </Txt>
              <Txt size="micro" tone="muted">
                {statement.orders} {statement.orders === 1 ? "delivery" : "deliveries"}
              </Txt>
            </View>
            <View className="items-end">
              <Txt weight="bold">{money(statement.net)}</Txt>
              <Txt size="micro" tone="muted">
                Net payable
              </Txt>
            </View>
          </View>

          {statement.documents.map((entry) => {
            const key = `${statement.id}:${entry.type}:${entry.part}`;
            return (
              <Pressable
                key={key}
                onPress={() => void open(statement, entry)}
                disabled={opening !== null}
                accessibilityRole="button"
                accessibilityLabel={`Open ${entry.title}`}
                className="mt-2 min-h-[44px] flex-row items-center gap-2.5 rounded-tile border border-line px-3 py-2 active:opacity-70"
              >
                <Ionicons name="document-text-outline" size={18} color={colors.green[600]} />
                <View className="min-w-0 flex-1">
                  <Txt size="sm" weight="semibold" numberOfLines={1}>
                    {entry.title}
                  </Txt>
                  <Txt size="micro" tone="muted" numberOfLines={1}>
                    {entry.detail}
                  </Txt>
                </View>
                {opening === key ? (
                  <ActivityIndicator size="small" color={colors.green[600]} />
                ) : (
                  <Ionicons name="download-outline" size={18} color={colors.green[600]} />
                )}
              </Pressable>
            );
          })}
        </View>
      ))}
    </Panel>
  );
}
