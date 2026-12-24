import React from "react";
import {
  ActivityIndicator,
  AppState,
  Modal,
  Pressable,
  Text,
  Vibration,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import * as Notifications from "expo-notifications";
import { Ionicons } from "@expo/vector-icons";
import { Button, NoteBar, Txt, colors } from "@/components/ui";
import { money } from "@/lib/format";
import { kmBetween } from "@/lib/directions";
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

/** Always in kilometres here, so the two legs and their total read alike. */
const inKm = (km: number) => `${km.toFixed(1)} km`;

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

  const dropKm =
    order.distanceKm ||
    (order.restaurant.at && order.customer.at
      ? kmBetween(order.restaurant.at, order.customer.at)
      : null);
  const totalKm = dropKm === null ? null : dropKm + (order.pickupKm ?? 0);

  return (
    <Modal
      visible
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="fade"
      onRequestClose={onHide}
    >
      {/* A light wash only: the screen the rider was on stays readable behind. */}
      <View className="flex-1 items-center justify-center bg-black/30 px-8">
        <View className="w-full max-w-[320px]" style={{ paddingTop: RING / 2 }}>
          <View
            className="rounded-[20px] bg-white px-4 pb-4"
            style={{ paddingTop: RING / 2 + 10, elevation: 16, ...CARD_SHADOW }}
          >
            <Txt size="xl" weight="bold" className="text-center">
              {order.assigned ? "Order assigned to you" : "New order request"}
            </Txt>

            <Stop
              icon="storefront"
              color={colors.green[600]}
              label="PICKUP"
              km={order.pickupKm}
              title={order.restaurant.name}
              address={order.restaurant.address}
            />
            <View className="h-px bg-line" />
            <Stop
              icon="location"
              color={colors.orange.default}
              label="DROP"
              km={dropKm}
              address={order.customer.address}
            />

            {totalKm !== null && (
              <View className="border-t border-line pt-3">
                <Txt className="text-center">
                  Total distance <Txt weight="bold">{inKm(totalKm)}</Txt>
                </Txt>
              </View>
            )}

            {error && (
              <View className="mt-3">
                <NoteBar tone="red" icon="alert-circle" detail={error} />
              </View>
            )}

            <View className="mt-3 gap-2">
              <Choice
                label="Accept order"
                color={colors.green[800]}
                loading={busy === "accept"}
                disabled={busy !== null}
                onPress={() => void answer("accept")}
              />
              <Choice
                label="Reject"
                color={colors.brand[700]}
                loading={busy === "reject"}
                disabled={busy !== null}
                onPress={() => void answer("reject")}
              />
            </View>
          </View>

          <View className="absolute inset-x-0 top-0 items-center" pointerEvents="none">
            <EarningRing payout={order.payout} seconds={seconds} />
          </View>

          <Pressable
            onPress={onHide}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Close"
            style={{ top: RING / 2 - 14 }}
            className="absolute right-1 h-9 w-9 items-center justify-center rounded-full bg-ink active:opacity-70"
          >
            <Ionicons name="close" size={20} color="#ffffff" />
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const RING = 132;
const RING_WIDTH = 6;
/** How long one round lasts on the server. */
const ROUND_SECONDS = 60;
const CARD_SHADOW = {
  shadowColor: "#000000",
  shadowOpacity: 0.25,
  shadowRadius: 18,
  shadowOffset: { width: 0, height: 8 },
};

/**
 * What the trip pays, inside a ring that empties as the time runs out.
 *
 * The ring is two half circles, each turned out of sight behind its own
 * window. The app has no drawing library, and adding one needs a new build.
 */
function EarningRing({ payout, seconds }: { payout: number; seconds: number | null }) {
  // The usual dispatch gives longer than a minute; the ring stays full until the last one.
  const left = seconds === null ? 1 : Math.min(1, seconds / ROUND_SECONDS);
  const urgent = seconds !== null && seconds <= 10;
  const color = urgent ? colors.brand[500] : colors.green[600];
  const right = Math.min(180, left * 360);
  const rest = Math.max(0, left * 360 - 180);

  const half = (side: "left" | "right", degrees: number) => (
    <View
      style={{
        position: "absolute",
        top: 0,
        [side]: 0,
        width: RING / 2,
        height: RING,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          position: "absolute",
          top: 0,
          [side]: 0,
          width: RING,
          height: RING,
          borderRadius: RING / 2,
          borderWidth: RING_WIDTH,
          borderColor: "transparent",
          // Two neighbouring borders make the half circle on the far side; the
          // turn brings the wanted part of it into the window.
          borderTopColor: color,
          borderLeftColor: color,
          transform: [{ rotate: `${(side === "right" ? -45 : 135) + degrees}deg` }],
        }}
      />
    </View>
  );

  return (
    <View
      style={{ width: RING, height: RING, borderRadius: RING / 2, elevation: 18, ...CARD_SHADOW }}
      className="items-center justify-center bg-white"
      accessibilityLabel={`Rider earnings ${money(payout)}`}
    >
      <View
        style={{
          position: "absolute",
          width: RING,
          height: RING,
          borderRadius: RING / 2,
          borderWidth: RING_WIDTH,
          borderColor: colors.green[100],
        }}
      />
      {half("right", right)}
      {half("left", rest)}

      <Txt size="micro" weight="bold" className="text-center">
        {"RIDER\nEARNINGS"}
      </Txt>
      <Text
        className="px-3 text-center font-bold"
        style={{ fontSize: 28, lineHeight: 34, color: colors.green[700], maxWidth: RING - 14 }}
        adjustsFontSizeToFit
        numberOfLines={1}
      >
        {money(payout).replace(/\.00$/, "")}
      </Text>
      {seconds !== null && (
        <Txt weight="bold" tone={urgent ? "brand" : undefined}>
          {String(Math.floor(seconds / 60)).padStart(2, "0")}:{String(seconds % 60).padStart(2, "0")}
        </Txt>
      )}
    </View>
  );
}

/** One end of the trip: how far, and where. */
function Stop({
  icon,
  color,
  label,
  km,
  title,
  address,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  label: string;
  km: number | null;
  title?: string;
  address: string;
}) {
  return (
    <View className="flex-row items-center gap-3 py-3">
      <View
        style={{ backgroundColor: color }}
        className="h-11 w-11 items-center justify-center rounded-tile"
      >
        <Ionicons name={icon} size={22} color="#ffffff" />
      </View>
      <View className="min-w-0 flex-1">
        <Text style={{ color }} className="text-[14px] font-bold">
          {km === null ? label : `${label} • ${inKm(km)}`}
        </Text>
        {title && (
          <Txt weight="bold" numberOfLines={1}>
            {title}
          </Txt>
        )}
        <Txt size="sm" tone="soft" numberOfLines={2}>
          {address}
        </Txt>
      </View>
    </View>
  );
}

function Choice({
  label,
  color,
  loading,
  disabled,
  onPress,
}: {
  label: string;
  color: string;
  loading: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={{ backgroundColor: color }}
      className={`h-[50px] items-center justify-center rounded-tile ${
        disabled && !loading ? "opacity-50" : "active:opacity-80"
      }`}
    >
      {loading ? (
        <ActivityIndicator color="#ffffff" />
      ) : (
        <Text className="text-[17px] font-bold text-white">{label}</Text>
      )}
    </Pressable>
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
