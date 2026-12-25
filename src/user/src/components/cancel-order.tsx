import React from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, Txt, colors } from "@/components/ui";
import { currencyExact } from "@/lib/format";
import { canStillCancel, isFinished } from "@/lib/order-cancel";
import { useStore, type PlacedOrder } from "@/lib/store";

const REASONS = [
  "Ordered by mistake",
  "Wrong delivery address",
  "Taking too long",
  "Changed my mind",
  "Other reason",
] as const;

/** What happens to the customer's money, in the words of this order's payment. */
function moneyNote(order: PlacedOrder, status: string) {
  const method = order.paymentMethod.trim().toLowerCase();
  const notes: string[] = [];
  const wallet = order.totals.walletUsed ?? 0;
  if (wallet > 0) {
    notes.push(`${currencyExact(wallet)} Reditoe Money goes back to your wallet right away.`);
  }
  const paidOnline = method !== "" && method !== "wallet" && method !== "cod";
  if (paidOnline && status !== "Payment Pending" && order.totals.toPay > 0) {
    notes.push(
      `A refund request for ${currencyExact(order.totals.toPay)} will be raised and reviewed by our team.`
    );
  }
  return notes.join(" ");
}

/**
 * Cancelling an order, the same way on every screen that offers it.
 *
 * The button shows while the restaurant has not accepted. After that the full
 * version says so in a line with a way to reach support, rather than the
 * option vanishing without a word; the compact one, on the order list, just
 * goes. The server applies the same rule again when the request arrives.
 */
export function CancelOrder({
  order,
  status = order.status,
  compact = false,
  className = "",
}: {
  order: PlacedOrder;
  /** A fresher status than the order list's, where the screen has one. */
  status?: string;
  compact?: boolean;
  className?: string;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { cancelOrder } = useStore();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(false);

  const allowed = canStillCancel(status, order.canCancel);
  const finished = isFinished(status);
  // Our own cancellation changes the status too; the sheet stays as it was
  // while that is sent and while it slides away.
  const asking = allowed || busy || done;

  const show = () => {
    setReason(null);
    setError(null);
    setDone(false);
    setOpen(true);
  };
  const close = () => {
    if (!busy) setOpen(false);
  };
  const support = () => {
    setOpen(false);
    router.push("/support");
  };

  const confirm = async () => {
    if (!reason || busy) return;
    setBusy(true);
    setError(null);
    try {
      await cancelOrder(order.id, reason);
      setDone(true);
      setOpen(false);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const money = moneyNote(order, status);

  return (
    <>
      {allowed ? (
        <Pressable
          onPress={show}
          accessibilityRole="button"
          accessibilityLabel={`Cancel order ${order.code}`}
          className={`flex-row items-center justify-center gap-1.5 rounded-tile border border-bad active:opacity-70 ${
            compact ? "h-10" : "h-12"
          } ${className}`}
        >
          <Ionicons
            name="close-circle-outline"
            size={compact ? 15 : 18}
            color={colors.bad.default}
          />
          <Txt size={compact ? "sm" : "base"} weight="bold" tone="bad">
            Cancel Order
          </Txt>
        </Pressable>
      ) : !compact && !finished ? (
        <View className={`flex-row items-center gap-2 ${className}`}>
          <Ionicons name="information-circle-outline" size={16} color={colors.ink.muted} />
          <Txt size="tiny" tone="muted" className="min-w-0 flex-1">
            The restaurant has accepted this order, so it can no longer be cancelled here.{" "}
            <Txt size="tiny" weight="bold" tone="brand" onPress={support}>
              Contact support
            </Txt>
          </Txt>
        </View>
      ) : null}

      <Modal visible={open} transparent animationType="slide" onRequestClose={close}>
        <Pressable
          onPress={close}
          style={{ backgroundColor: "rgba(0,0,0,0.35)" }}
          className="flex-1 justify-end"
        >
          <Pressable onPress={() => {}} className="max-h-[85%] rounded-t-[22px] bg-surface">
            <View className="flex-row items-center justify-between px-4 pb-1 pt-4">
              <Txt size="lg" weight="bold">
                {asking ? "Cancel this order?" : "Order not cancelled"}
              </Txt>
              <Pressable
                onPress={close}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Close"
              >
                <Ionicons name="close" size={22} color={colors.ink.muted} />
              </Pressable>
            </View>

            {asking ? (
              <>
                <ScrollView className="flex-shrink" contentContainerClassName="pb-2">
                  <Txt size="sm" tone="soft" className="px-4 pb-2">
                    {`${money ? `${money} ` : ""}This can't be undone.`}
                  </Txt>
                  <Txt size="sm" weight="bold" className="px-4 pt-2">
                    Why are you cancelling?
                  </Txt>
                  {REASONS.map((entry) => {
                    const chosen = reason === entry;
                    return (
                      <Pressable
                        key={entry}
                        onPress={() => setReason(entry)}
                        disabled={busy}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: chosen }}
                        accessibilityLabel={entry}
                        className="flex-row items-center gap-3 px-4 py-3 active:opacity-70"
                      >
                        <Ionicons
                          name={chosen ? "radio-button-on" : "radio-button-off"}
                          size={20}
                          color={chosen ? colors.brand[600] : colors.ink.faint}
                        />
                        <Txt weight={chosen ? "bold" : "medium"} className="flex-1">
                          {entry}
                        </Txt>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                {error && (
                  <Txt size="sm" tone="bad" className="px-4 pt-2">
                    {error}
                  </Txt>
                )}

                <View
                  className="flex-row gap-3 px-4 pt-3"
                  style={{ paddingBottom: Math.max(insets.bottom, 16) }}
                >
                  <Button
                    label="Keep order"
                    variant="secondary"
                    onPress={close}
                    disabled={busy}
                    className="flex-1"
                  />
                  <Button
                    label={busy ? "Cancelling…" : "Cancel order"}
                    onPress={confirm}
                    disabled={!reason}
                    loading={busy}
                    className="flex-1"
                  />
                </View>
              </>
            ) : (
              /* It moved on while this was open. */
              <View className="px-4" style={{ paddingBottom: Math.max(insets.bottom, 16) }}>
                <Txt size="sm" tone="soft">
                  {status === "Cancelled" || status === "Refunded"
                    ? "This order is already cancelled."
                    : finished
                      ? "This order has already been delivered."
                      : "The restaurant has just accepted this order, so it can no longer be cancelled here."}
                </Txt>
                <View className="flex-row gap-3 pt-4">
                  <Button label="Close" variant="secondary" onPress={close} className="flex-1" />
                  <Button label="Contact support" onPress={support} className="flex-1" />
                </View>
              </View>
            )}
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}
