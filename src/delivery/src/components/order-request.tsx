import React from "react";
import { AppState, Modal, Text, Vibration, View } from "react-native";
import { useRouter } from "expo-router";
import * as Notifications from "expo-notifications";
import { Ionicons } from "@expo/vector-icons";
import { Button, NoteBar, Txt, colors } from "@/components/ui";
import { money } from "@/lib/format";
import { kmLabel } from "@/lib/directions";
import { ACCEPT, REJECT, clearRequest, ringForRequest } from "@/lib/order-alerts";
import { useStore, type Order } from "@/lib/store";

/** Seconds left on an offer; null when it has no clock (assigned by Reditoe). */
export function useSecondsLeft(expiresAt: number | null): number | null {
  const left = () =>
    expiresAt === null ? null : Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
  const [seconds, setSeconds] = React.useState(left);

  React.useEffect(() => {
    setSeconds(left());
    if (expiresAt === null) return;
    const timer = setInterval(() => setSeconds(left()), 500);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expiresAt]);

  return seconds;
}

/** An order offered again in a later round is a new request. */
const keyOf = (order: Order) => `${order.id}:${order.round}`;

/**
 * The order request that floats over whatever screen the rider is on: what it
 * pays, where to collect it, and how long is left to answer.
 */
export function OrderRequestPopup() {
  const { orders } = useStore();
  const [hidden, setHidden] = React.useState<string[]>([]);
  const hide = React.useCallback(
    (key: string) => setHidden((keys) => [...keys.slice(-20), key]),
    []
  );

  const offer = orders.find(
    (order) => order.stage === "offered" && !hidden.includes(keyOf(order))
  );

  // The tray copy goes when the offer does, however it ended.
  const live = orders.filter((order) => order.stage === "offered").map((order) => order.id);
  const before = React.useRef<string[]>([]);
  const liveKey = live.join();
  React.useEffect(() => {
    before.current.filter((id) => !live.includes(id)).forEach((id) => void clearRequest(id));
    before.current = live;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveKey]);

  return (
    <>
      <NotificationActions />
      {offer && <Card key={keyOf(offer)} order={offer} onHide={() => hide(keyOf(offer))} />}
    </>
  );
}

function Card({ order, onHide }: { order: Order; onHide: () => void }) {
  const router = useRouter();
  const { advance, reject } = useStore();
  const seconds = useSecondsLeft(order.expiresAt);
  const [busy, setBusy] = React.useState<"accept" | "reject" | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    void ringForRequest(order.id, `${money(order.payout)} delivery`, order.restaurant.name);
    Vibration.vibrate([0, 500, 700], true);
    const quiet = setTimeout(() => Vibration.cancel(), 15_000);
    return () => {
      clearTimeout(quiet);
      Vibration.cancel();
    };
    // Once per request, not on every refresh of the same one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => {
    if (seconds === 0 && !busy) onHide();
  }, [seconds, busy, onHide]);

  const answer = async (choice: "accept" | "reject") => {
    if (busy) return;
    Vibration.cancel();
    setBusy(choice);
    setError(null);
    try {
      if (choice === "accept") {
        await advance(order, "accepted");
        onHide();
        router.push(`/order/${order.id}` as never);
      } else {
        await reject(order);
        onHide();
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "That did not work. Please try again.");
      setBusy(null);
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onHide}>
      <View className="flex-1 items-center justify-center bg-black/60 px-5">
        <View className="w-full max-w-[400px] rounded-card bg-white p-6">
          <Txt size="sm" weight="semibold" tone="brand" className="text-center">
            {order.assigned ? "Assigned to you by Reditoe" : "New Order Request"}
          </Txt>

          <Text
            className="mt-3 text-center font-bold"
            style={{ fontSize: 52, lineHeight: 64, color: colors.green[700] }}
            adjustsFontSizeToFit
            numberOfLines={1}
          >
            {money(order.payout).replace(/\.00$/, "")}
          </Text>
          <Txt size="sm" tone="muted" className="text-center">
            Delivery earning
          </Txt>

          <View className="mt-5 flex-row items-center gap-3 rounded-tile bg-surface-sunken p-4">
            <Ionicons name="storefront" size={22} color={colors.green[600]} />
            <View className="min-w-0 flex-1">
              <Txt size="tiny" tone="muted">
                Pickup from
              </Txt>
              <Txt size="lg" weight="bold" numberOfLines={2}>
                {order.restaurant.name}
              </Txt>
              <Txt size="tiny" tone="muted" numberOfLines={1}>
                {[
                  order.pickupKm != null ? `${kmLabel(order.pickupKm)} from you` : null,
                  order.distanceKm ? `${kmLabel(order.distanceKm)} delivery` : null,
                ]
                  .filter(Boolean)
                  .join(" • ") || order.restaurant.address}
              </Txt>
            </View>
          </View>

          {seconds !== null && (
            <View className="mt-4 flex-row items-center justify-center gap-2">
              <Ionicons name="time" size={20} color={colors.brand[500]} />
              <Txt size="xl" weight="bold" tone="brand">
                {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
              </Txt>
            </View>
          )}

          {error && (
            <View className="mt-4">
              <NoteBar tone="red" icon="alert-circle" detail={error} />
            </View>
          )}

          <View className="mt-5 flex-row gap-3">
            <Button
              label="Reject"
              variant="outline"
              accent="brand"
              size="lg"
              className="flex-1"
              loading={busy === "reject"}
              disabled={busy !== null}
              onPress={() => void answer("reject")}
            />
            <Button
              label="Accept"
              size="lg"
              className="flex-[1.35]"
              loading={busy === "accept"}
              disabled={busy !== null}
              onPress={() => void answer("accept")}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

/**
 * Acts on a notification the rider pressed: Accept takes the order and opens
 * it, anything else opens the order it is about.
 */
function NotificationActions() {
  const router = useRouter();
  const { advance, reject, refresh } = useStore();
  const [problem, setProblem] = React.useState<string | null>(null);
  const handled = React.useRef<string | null>(null);

  const act = React.useRef<(response: Notifications.NotificationResponse) => void>(() => {});
  act.current = (response) => {
    const { identifier, content } = response.notification.request;
    const once = `${identifier}:${response.notification.date}:${response.actionIdentifier}`;
    if (handled.current === once) return;
    handled.current = once;

    const data = (content.data ?? {}) as { type?: string; orderId?: string };
    const orderId = data.orderId;
    Notifications.clearLastNotificationResponse();
    if (data.type === "payment_statement") router.push("/earnings");
    if (!orderId) return;

    if (response.actionIdentifier === ACCEPT) {
      void (async () => {
        await clearRequest(orderId);
        try {
          await advance({ id: orderId }, "accepted");
          router.push(`/order/${orderId}` as never);
        } catch (reason) {
          setProblem(
            reason instanceof Error ? reason.message : "This order could not be accepted."
          );
        }
      })();
    } else if (response.actionIdentifier === REJECT) {
      // Out of the app the background task has already sent it.
      if (AppState.currentState === "active") void reject({ id: orderId }).catch(() => {});
    } else if (data.type === "order_request" || data.type === "order_request_closed") {
      void refresh(); // the popup shows it if it is still on offer
    } else {
      void refresh().then(() => router.push(`/order/${orderId}` as never));
    }
  };

  React.useEffect(() => {
    let last: Notifications.NotificationResponse | null = null;
    try {
      last = Notifications.getLastNotificationResponse();
    } catch {
      // Not available on this platform.
    }
    if (last && last.actionIdentifier !== REJECT) act.current(last);
    const subscription = Notifications.addNotificationResponseReceivedListener((response) =>
      act.current(response)
    );
    return () => subscription.remove();
  }, []);

  return (
    <Modal
      visible={problem !== null}
      transparent
      animationType="fade"
      onRequestClose={() => setProblem(null)}
    >
      <View className="flex-1 items-center justify-center bg-black/50 px-6">
        <View className="w-full max-w-[380px] items-center gap-3 rounded-card bg-white p-6">
          <Ionicons name="alert-circle" size={44} color={colors.brand[500]} />
          <Txt weight="semibold" className="text-center">
            {problem}
          </Txt>
          <Button label="OK" size="lg" className="mt-1 w-full" onPress={() => setProblem(null)} />
        </View>
      </View>
    </Modal>
  );
}
