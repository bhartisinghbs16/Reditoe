import React from "react";
import { Modal, View } from "react-native";
import { usePathname, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Button, NoteBar, Txt, colors } from "@/components/ui";
import { money } from "@/lib/format";
import { NEXT_STAGE, useStore, type Order } from "@/lib/store";

/**
 * The one thing to press next on an order, wherever the order is shown.
 *
 * Every step is saved on the server before the screen moves on, and a refusal
 * is shown above the button. A cash order asks about the cash first.
 */
export function StepButton({ order }: { order: Order }) {
  const router = useRouter();
  const pathname = usePathname();
  const { advance, reject } = useStore();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [askCash, setAskCash] = React.useState(false);

  const next = NEXT_STAGE[order.stage];
  const isOffer = order.stage === "offered";
  const cooking = order.stage === "accepted" && !order.ready;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "That did not work. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const go = () =>
    run(async () => {
      if (!next) return;
      setAskCash(false);
      await advance(order, next.to);
      const page = `/order/${order.id}`;
      if (isOffer && pathname !== page) router.push(page as never);
    });

  const press = () =>
    next?.to === "delivered" && order.payment === "COD" ? setAskCash(true) : void go();

  return (
    <View className="gap-2">
      {error && <NoteBar tone="red" icon="alert-circle" detail={error} />}
      {cooking && (
        <Txt size="tiny" tone="muted" className="text-center">
          Pickup Done opens when the restaurant marks this order ready.
        </Txt>
      )}

      {next && (
        <View className="flex-row gap-3">
          {isOffer && (
            <Button
              label="Reject"
              variant="outline"
              accent="brand"
              icon="close"
              size="lg"
              className="flex-1"
              disabled={busy}
              onPress={() => void run(() => reject(order))}
            />
          )}
          <Button
            label={next.label}
            icon="checkmark"
            size="lg"
            className={isOffer ? "flex-[1.35]" : "flex-1"}
            loading={busy}
            disabled={cooking}
            onPress={press}
          />
        </View>
      )}

      <Notice visible={askCash} onClose={() => setAskCash(false)}>
        <Ionicons name="cash" size={44} color={colors.green[600]} />
        <Txt size="lg" weight="bold" className="text-center">
          Collected {money(order.amount)} in cash?
        </Txt>
        <Txt size="sm" tone="muted" className="text-center">
          Take the cash from the customer before you confirm the delivery.
        </Txt>
        <View className="mt-2 w-full gap-2.5">
          <Button label="Yes, confirm delivery" size="lg" onPress={() => void go()} />
          <Button label="Not yet" variant="plain" size="lg" onPress={() => setAskCash(false)} />
        </View>
      </Notice>
    </View>
  );
}

/** Shown once the server has the delivery, over whichever screen it was confirmed on. */
export function DeliveredNotice() {
  const router = useRouter();
  const { delivered, clearDelivered } = useStore();
  if (!delivered) return null;

  const done = () => {
    clearDelivered();
    router.navigate("/orders");
  };
  return (
    <Notice visible onClose={done}>
      <Ionicons name="checkmark-circle" size={56} color={colors.green[600]} />
      <Txt size="xl" weight="bold">
        Order Delivered
      </Txt>
      <Txt size="sm" tone="muted" className="text-center">
        Order #{delivered.number} is complete. {money(delivered.payout)} has been added to your
        earnings.
      </Txt>
      <Button label="Done" size="lg" className="mt-2 w-full" onPress={done} />
    </Notice>
  );
}

function Notice({
  visible,
  onClose,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View className="flex-1 items-center justify-center bg-black/50 px-6">
        <View className="w-full max-w-[380px] items-center gap-3 rounded-card bg-white p-6">
          {children}
        </View>
      </View>
    </Modal>
  );
}
