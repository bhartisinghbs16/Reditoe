import React from "react";
import { Linking, Pressable, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  Badge,
  Button,
  DetailRow,
  Divider,
  EmptyState,
  IconPlate,
  NoteBar,
  Panel,
  Screen,
  Txt,
  colors,
} from "@/components/ui";
import { ScreenHeader } from "@/components/screen-header";
import { OrderCard } from "@/components/order-card";
import { OrderProgress } from "@/components/order-progress";
import { money, time } from "@/lib/format";
import { stageStyle } from "@/lib/theme";
import { legFor, useStore, type Order } from "@/lib/store";
import { kmBetween, kmLabel, openDirections } from "@/lib/directions";
import { useRemainingKm } from "@/lib/remaining-distance";

/**
 * A single order.
 *
 * The reference reaches this screen from the chevron on every order row but
 * does not draw it, so it is assembled from the reference's own parts: the
 * order card, the progress track from the Dashboard, the contact rows, and the
 * payment panel from the payout screens.
 */

/** One end of the trip — who to reach, where, and how far. */
function ContactRow({
  icon,
  tint,
  kind,
  name,
  address,
  phone,
  active,
  onMessage,
  onNavigate,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  tint: "green" | "red";
  kind: string;
  name: string;
  address: string;
  phone?: string;
  active: boolean;
  /** Only the customer can be messaged; the restaurant has no app to read it. */
  onMessage?: () => void;
  onNavigate: () => void;
}) {
  return (
    <View className="flex-row items-start gap-3 px-4 py-3.5">
      <IconPlate icon={icon} tint={tint} size={42} shape="circle" />

      <View className="min-w-0 flex-1">
        <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
          <Txt size="tiny" tone="muted" numberOfLines={1}>
            {kind}
          </Txt>
          {active && <Badge label="Current stop" tone="info" dot />}
        </View>
        <Txt weight="bold" numberOfLines={1}>
          {name}
        </Txt>
        <Txt size="tiny" tone="muted" numberOfLines={2}>
          {address}
        </Txt>
      </View>

      <View className="flex-row gap-2">
          {phone ? (
            <Pressable
              onPress={() => Linking.openURL(`tel:${phone.replace(/\s/g, "")}`)}
              className="h-10 w-10 items-center justify-center rounded-full bg-green-50 active:opacity-70"
              accessibilityLabel={`Call ${name}`}
            >
              <Ionicons name="call" size={17} color={colors.green[600]} />
            </Pressable>
          ) : null}
          {onMessage ? (
            <Pressable
              onPress={onMessage}
              className="h-10 w-10 items-center justify-center rounded-full bg-brand-50 active:opacity-70"
              accessibilityLabel={`Message ${name}`}
            >
              <Ionicons name="chatbubble-ellipses" size={17} color={colors.brand[600]} />
            </Pressable>
          ) : null}
          <Pressable
            onPress={onNavigate}
            className="h-10 w-10 items-center justify-center rounded-full bg-info-soft active:opacity-70"
            accessibilityLabel={`Navigate to ${name}`}
          >
            <Ionicons name="navigate" size={17} color={colors.info.default} />
          </Pressable>
        </View>
    </View>
  );
}

export default function OrderDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { orders, history, cancelled, ready } = useStore();
  const [mapNote, setMapNote] = React.useState<string | null>(null);
  const order: Order | undefined =
    [...orders, ...history, ...cancelled].find((o) => o.id === id);
  const remainingKm = useRemainingKm(order?.customer.at ?? null, order?.stage === "at_customer");

  if (!order) {
    return (
      <Screen>
        <ScreenHeader title="Order" trailing="none" />
        <EmptyState
          icon="bag-handle-outline"
          title={ready ? "Order not found" : "Opening order"}
          detail={
            ready
              ? "It may have been taken by another partner or reassigned."
              : "Getting the latest details."
          }
          action="Go to Orders"
          onAction={() => router.replace("/orders")}
        />
      </Screen>
    );
  }

  // Older orders carry no trip distance; the two stops still give one.
  const tripKm =
    order.distanceKm ||
    (order.restaurant.at && order.customer.at
      ? kmBetween(order.restaurant.at, order.customer.at)
      : null);

  const stage = stageStyle[order.stage];
  const leg = legFor(order.stage);

  const navigateTo = async (to: Order["restaurant"]) => {
    setMapNote(
      to.at ? null : `${to.name} has no map location saved, so Maps is searching for the address.`
    );
    if (!(await openDirections(to.at, to.address))) {
      setMapNote("No map application could be opened on this phone.");
    }
  };

  return (
    <Screen>
      <ScreenHeader title={`#${order.number}`} trailing="none" />

      <View className="gap-3.5 px-4 pt-3.5">
        <OrderCard order={order} showId={false} />

        {order.stage === "at_customer" && (
          <View className="flex-row items-center gap-3 rounded-card border border-line bg-white p-4">
            <IconPlate icon="navigate" tint="blue" size={42} />
            <View className="flex-1">
              <Txt size="tiny" tone="muted">
                Remaining to customer
              </Txt>
              <Txt size="2xl" weight="bold">
                {kmLabel(remainingKm ?? tripKm)}
              </Txt>
              <Txt size="micro" tone="muted">
                {remainingKm === null
                  ? "Full trip distance. Turn on location to see what is left."
                  : "Straight-line distance from where you are now"}
              </Txt>
            </View>
          </View>
        )}

        <Panel title="Order Progress" bodyClassName="px-3 pb-4">
          <OrderProgress order={order} />
        </Panel>

        <Panel title="Pickup & Drop" bodyClassName="pb-2">
          <ContactRow
            icon="storefront"
            tint="green"
            kind="Pick up from"
            name={order.restaurant.name}
            address={order.restaurant.address}
            phone={order.restaurant.phone || undefined}
            active={leg === "pickup"}
            onNavigate={() => void navigateTo(order.restaurant)}
          />
          <Divider className="ml-[70px]" />
          <ContactRow
            icon="location"
            tint="red"
            kind="Deliver to"
            name={order.customer.name}
            address={order.customer.address}
            phone={order.customer.phone || undefined}
            active={leg === "drop"}
            onNavigate={() => void navigateTo(order.customer)}
            onMessage={() => router.push(`/chat/${order.id}` as never)}
          />
        </Panel>

        {leg !== "done" && (
          <Button
            label={leg === "pickup" ? "Navigate to Restaurant" : "Navigate to Customer"}
            icon="navigate"
            accent="brand"
            size="lg"
            onPress={() => void navigateTo(leg === "pickup" ? order.restaurant : order.customer)}
          />
        )}
        {mapNote && <NoteBar tone="amber" icon="location" detail={mapNote} />}

        <Panel title="Payment" bodyClassName="pb-2">
          <DetailRow label="Order Amount" value={money(order.amount)} />
          <Divider />
          <DetailRow
            label="Payment Method"
            value={order.payment === "COD" ? "Cash on Delivery" : "Online Paid"}
          />
          <Divider />
          <DetailRow
            label="Cash to Collect"
            value={order.payment === "COD" && order.codAllowed ? money(order.amount) : "—"}
          />
          <Divider />
          <DetailRow
            label="Your Earning"
            valueNode={
              <Txt weight="bold" tone="green">
                {order.stage === "cancelled" ? "—" : money(order.payout)}
              </Txt>
            }
          />
          <Divider />
          <DetailRow label="Distance" value={kmLabel(tripKm)} />
        </Panel>

        {order.stage === "cancelled" && (
          <NoteBar
            tone="red"
            icon="close-circle"
            title="Cancelled"
            detail="This order was cancelled. There is nothing more to do for it."
          />
        )}

        {order.stage === "delivered" && (
          <NoteBar
            tone="green"
            icon="checkmark-circle"
            title="Delivered"
            detail={`Handed over at ${time(order.deliveredAt)} • ${money(order.payout)} credited to your wallet.`}
          />
        )}

        <Txt size="tiny" tone="faint" className="text-center">
          {stage.label} • Order placed {time(order.placedAt)}
        </Txt>
      </View>
    </Screen>
  );
}
