import React from "react";
import { ActivityIndicator, ScrollView, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import { PageBar } from "@/components/screen-header";
import { PickupDoneButton, confirmReject } from "@/components/pickup-done";
import { Photo } from "@/components/photo";
import {
  Badge,
  Button,
  Card,
  Divider,
  EmptyState,
  IconPlate,
  Panel,
  Txt,
  colors,
} from "@/components/ui";
import { ago, friendlyDateTime, money, time } from "@/lib/format";
import { useSafeBack } from "@/lib/navigation";
import { categoryTint, stageStyle } from "@/lib/theme";
import {
  NEXT_STAGE,
  estimatedDelivery,
  itemCount,
  orderTotals,
  paymentLabel,
  useStore,
  type OrderStage,
  type VendorOrder,
} from "@/lib/store";
import { callNumber } from "@/lib/call";

/**
 * Order Details — a copy of the reference detail screen: the three-part
 * summary, the lifecycle timeline, the itemised bill, the three context cards
 * and the action bar.
 *
 * The reference runs its timeline and its context cards horizontally on a wide
 * canvas. Both are laid out vertically here; five timeline nodes with
 * timestamps cannot be read side by side at phone width.
 */

const STEPS: {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  /** The server statuses that mean this step was reached. */
  statuses: string[];
}[] = [
  { label: "Order Placed", icon: "bag-check-outline", statuses: [] },
  { label: "Accepted", icon: "checkmark", statuses: ["Order Confirmed"] },
  { label: "Preparing", icon: "restaurant-outline", statuses: ["Processing", "Preparing"] },
  { label: "Ready for Pickup", icon: "bag-handle-outline", statuses: ["Ready"] },
  { label: "Out for Delivery", icon: "bicycle-outline", statuses: ["OnWay"] },
  { label: "Delivered", icon: "home-outline", statuses: ["Delivered"] },
];

/** How far down the steps a given stage has reached. */
const REACHED: Record<OrderStage, number> = {
  new: 1,
  preparing: 3,
  ready: 4,
  picked: 5,
  delivered: 6,
  cancelled: 1,
};

const FINISHED: OrderStage[] = ["delivered", "cancelled"];

function Timeline({ order }: { order: VendorOrder }) {
  /** When the server recorded it. Nothing is made up for a step it did not. */
  const happened = (statuses: string[]) =>
    order.timeline.findLast((event) => statuses.includes(event.status))?.at;
  const cancelled = order.stage === "cancelled";

  const rows = STEPS.map((step, index) => {
    const at = index === 0 ? order.placedAt : happened(step.statuses);
    return { ...step, at, done: cancelled ? Boolean(at) : index < REACHED[order.stage], bad: false };
  }).filter((row) => !cancelled || row.done);
  if (cancelled) {
    rows.push({
      label: "Cancelled",
      icon: "close",
      statuses: [],
      at: happened(["Cancelled"]),
      done: true,
      bad: true,
    });
  }

  return (
    <View className="px-4 pb-1">
      {rows.map((step, index) => {
        const { done } = step;
        const last = index === rows.length - 1;
        const fill = step.bad ? colors.bad.default : colors.ok.default;

        return (
          <View key={step.label} className="flex-row gap-3">
            <View className="items-center">
              <View
                style={{ backgroundColor: done ? fill : "#eef1f6" }}
                className="h-8 w-8 items-center justify-center rounded-full"
              >
                <Ionicons
                  name={step.icon}
                  size={16}
                  color={done ? "#ffffff" : colors.ink.faint}
                />
              </View>
              {!last && (
                <View
                  style={{ backgroundColor: rows[index + 1].done ? colors.ok.default : colors.line.default }}
                  className="w-0.5 flex-1"
                />
              )}
            </View>

            <View className={`min-w-0 flex-1 ${last ? "pb-1" : "pb-4"}`}>
              <Txt
                size="sm"
                weight="semibold"
                tone={step.bad ? "bad" : done ? "ok" : "muted"}
                numberOfLines={1}
              >
                {step.label}
              </Txt>
              <Txt size="micro" tone="faint">
                {!done ? "Pending" : step.at ? friendlyDateTime(step.at) : "Done"}
              </Txt>
            </View>
          </View>
        );
      })}
    </View>
  );
}

function SummaryCard({ order }: { order: VendorOrder }) {
  const stage = stageStyle[order.stage];
  const totals = orderTotals(order);
  const eta = estimatedDelivery(order);
  const minutesLeft = Math.round((eta.getTime() - Date.now()) / 60_000);
  const cod = order.payment === "COD";
  const finished = FINISHED.includes(order.stage);
  const deliveredAt = order.timeline.findLast((event) => event.status === "Delivered")?.at;

  return (
    <Card className="mx-4 mt-3 p-4">
      <Badge label={stage.short} tone={badgeTone(order.stage)} />

      <Txt size="tiny" tone="muted" className="mt-2.5">
        Order ID
      </Txt>
      <Txt size="2xl" weight="bold">
        #{order.reference}
      </Txt>
      <Txt size="tiny" tone="muted" className="mt-0.5">
        {friendlyDateTime(order.placedAt)}
      </Txt>
      <View className="mt-1.5 self-start rounded-chip bg-surface-sunken px-2 py-1">
        <Txt size="micro" tone="soft">
          Placed {ago(order.placedAt)}
        </Txt>
      </View>

      <Divider className="my-3.5" />

      <View className="flex-row gap-3">
        <View className="flex-1 items-center">
          <Txt size="tiny" tone="muted">
            {order.stage === "delivered"
              ? "Delivered"
              : order.stage === "cancelled"
                ? "Items"
                : "Estimated Delivery"}
          </Txt>
          <Txt size="xl" weight="bold" tone="indigo" className="mt-0.5">
            {order.stage === "delivered"
              ? deliveredAt
                ? time(deliveredAt)
                : "Done"
              : order.stage === "cancelled"
                ? String(itemCount(order))
                : time(eta)}
          </Txt>
          {!finished && (
            <Txt size="micro" tone="muted">
              {minutesLeft > 0 ? `(${minutesLeft} mins left)` : "(due now)"}
            </Txt>
          )}
        </View>

        <View className="w-px bg-line" />

        <View className="flex-1 items-center">
          <Txt size="tiny" tone="muted">
            Total Amount
          </Txt>
          <Txt size="xl" weight="bold" className="mt-0.5">
            {money(totals.total)}
          </Txt>
          <View className="mt-1 flex-row items-center gap-1">
            <Ionicons
              name={cod ? "cash-outline" : "card-outline"}
              size={13}
              color={cod ? colors.info.default : colors.ok.default}
            />
            <Txt size="micro" weight="semibold" tone={cod ? "info" : "ok"}>
              {paymentLabel(order)}
            </Txt>
          </View>
        </View>
      </View>

      {/* "Track Order" stood here with no handler. There is no tracking
          screen in the vendor app to send it to — where the order has got to
          is the timeline above, which updates as the rider moves it on. */}

      {order.stage === "cancelled" && (
        <View className="mt-2.5 rounded-tile bg-bad-soft px-3 py-2">
          <Txt size="tiny" weight="medium" className="text-bad-ink">
            {order.cancelReason ? `Cancelled: ${order.cancelReason}` : "This order was cancelled."}
          </Txt>
        </View>
      )}

      {cod && !order.paid && !finished && (
        <View className="mt-2.5 rounded-tile bg-info-soft px-3 py-2">
          <Txt size="tiny" tone="info" weight="medium">
            The delivery partner collects the payment from the customer
          </Txt>
        </View>
      )}
    </Card>
  );
}

function Bill({ order }: { order: VendorOrder }) {
  const totals = orderTotals(order);
  const rows = [
    { label: "Item Total", value: totals.items, always: true },
    { label: "Delivery Fee", value: totals.delivery, always: true },
    { label: "Packaging Fee", value: totals.packaging, always: true },
    { label: "Platform Fee", value: order.platformFee },
    // Food, delivery and platform fee are taxed at different rates, so the
    // line is their sum and carries no single percentage.
    { label: "GST", value: totals.gst, always: true },
    { label: "Tip for the delivery partner", value: order.tip },
    {
      label: order.couponCode ? `Discount (${order.couponCode})` : "Discount",
      value: -order.discount,
      tone: "ok" as const,
    },
    { label: "Paid from wallet", value: -order.walletUsed, tone: "ok" as const },
  ].filter((row) => row.always || row.value !== 0);

  /*
   * No "View Invoice" button: it had no handler and there is no separate
   * invoice screen to open. The breakdown below is the invoice - items,
   * delivery, packaging and GST as its own line, which is where the tax
   * belongs rather than inside each item's price.
   */
  return (
    <Panel
      title={`Order Items (${itemCount(order)})`}
      className="mx-4 mt-3"
    >
      <View className="border-t border-line px-4 pb-4 pt-1">
        {order.lines.map((line, index) => (
          <View key={index} className="flex-row items-center gap-3 py-2.5">
            <Photo
              uri={line.image}
              width={48}
              height={48}
              radius={9}
              tint={categoryTint(index)}
            />
            <View className="min-w-0 flex-1">
              <Txt size="sm" weight="semibold" numberOfLines={2}>
                {line.name}
              </Txt>
              {line.note && (
                <Txt size="micro" tone="warn">
                  {line.note}
                </Txt>
              )}
            </View>
            <Txt size="tiny" tone="muted">
              x{line.quantity}
            </Txt>
            <Txt size="sm" weight="semibold" className="w-[74px] text-right">
              {money(line.price * line.quantity)}
            </Txt>
          </View>
        ))}

        <Divider className="mb-1 mt-2" />

        {rows.map((row) => (
          <View key={row.label} className="flex-row justify-between py-1">
            <Txt size="sm" tone="soft">
              {row.label}
            </Txt>
            <Txt size="sm" weight="medium" tone={row.tone ?? "default"}>
              {row.value < 0 ? "- " : ""}
              {money(Math.abs(row.value))}
            </Txt>
          </View>
        ))}

        <View
          style={{ borderTopWidth: 1, borderStyle: "dashed", borderColor: colors.line.strong }}
          className="mt-2 flex-row justify-between pt-2.5"
        >
          <Txt weight="bold">Total Amount</Txt>
          <Txt size="lg" weight="bold">
            {money(totals.total)}
          </Txt>
        </View>
        <View className="mt-2 flex-row justify-between">
          <Txt size="sm" tone="soft">
            Payment Method
          </Txt>
          <Txt size="sm" weight="bold" tone={order.payment === "COD" ? "info" : "ok"}>
            {paymentLabel(order)}
          </Txt>
        </View>
      </View>
    </Panel>
  );
}

function ContextCards({ order }: { order: VendorOrder }) {
  return (
    <View className="mx-4 mt-3 gap-3">
      <Card className="p-4">
        <View className="flex-row items-center gap-2">
          <IconPlate icon="person-outline" tint="violet" size={30} shape="square" />
          <Txt weight="bold">Customer Details</Txt>
        </View>
        <View className="mt-3 gap-2">
          <Detail icon="person-outline" text={order.customer} />
          <Detail icon="call-outline" text={order.phone} />
          <Detail icon="location-outline" text={order.address} lines={4} />
        </View>
        <Button
          label="Call Customer"
          icon="call-outline"
          variant="outline"
          accent="indigo"
          size="sm"
          className="mt-3"
          onPress={() => callNumber(order.phone)}
        />
      </Card>

      <Card className="p-4">
        <View className="flex-row items-center gap-2">
          <IconPlate icon="bicycle-outline" tint="green" size={30} shape="square" />
          <Txt weight="bold">Delivery Details</Txt>
        </View>
        {order.rider ? (
          <>
            <View className="mt-3 gap-2">
              <Detail icon="person-outline" text={order.rider.name} />
              <Detail icon="call-outline" text={order.rider.phone || "No number"} />
              {!!order.rider.vehicle && (
                <Detail icon="bicycle-outline" text={order.rider.vehicle} />
              )}
            </View>
            <Button
              label="Call Rider"
              icon="call-outline"
              variant="outline"
              accent="indigo"
              size="sm"
              className="mt-3"
              onPress={() => callNumber(order.rider?.phone)}
            />
          </>
        ) : (
          <Txt size="tiny" tone="muted" className="mt-2">
            {order.stage === "cancelled"
              ? "No delivery partner was assigned."
              : "The delivery partner's details appear here once one accepts the order."}
          </Txt>
        )}
      </Card>

      {/* "picked" as well as "ready", so the vendor gets the confirmation that
          the handover went through rather than the card simply vanishing. */}
      {(order.stage === "ready" || order.stage === "picked") && <PickupStatus order={order} />}

      <Card className="p-4">
        <View className="flex-row items-center gap-2">
          <IconPlate icon="reader-outline" tint="amber" size={30} shape="square" />
          <Txt weight="bold">Order Notes</Txt>
        </View>
        {order.notes?.length ? (
          <View className="mt-3 gap-2">
            {order.notes.map((note, index) => (
              <View key={`${index}-${note}`} className="flex-row items-start gap-2">
                <Ionicons
                  name={index === 0 ? "chatbox-outline" : "restaurant-outline"}
                  size={14}
                  color={index === 0 ? colors.ink.muted : colors.warn.default}
                />
                <Txt
                  size="tiny"
                  tone={index === 0 ? "soft" : "warn"}
                  className="flex-1"
                >
                  {note}
                </Txt>
              </View>
            ))}
          </View>
        ) : (
          <Txt size="tiny" tone="muted" className="mt-2">
            No notes from the customer.
          </Txt>
        )}
      </Card>
    </View>
  );
}

function Detail({
  icon,
  text,
  lines = 1,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  text: string;
  lines?: number;
}) {
  return (
    <View className="flex-row items-start gap-2">
      <Ionicons name={icon} size={14} color={colors.ink.muted} />
      <Txt size="tiny" tone="soft" className="flex-1" numberOfLines={lines}>
        {text}
      </Txt>
    </View>
  );
}

/**
 * Pickup, on the order it belongs to: a ready order gets one "Pickup Done"
 * button, and once collected it shows the confirmation instead.
 */
function PickupStatus({ order }: { order: VendorOrder }) {
  if (order.stage === "picked") {
    return (
      <Card className="p-4">
        <View className="flex-row items-center gap-2">
          <IconPlate icon="checkmark-circle-outline" tint="green" size={30} shape="square" />
          <Txt weight="bold">Picked up</Txt>
        </View>
        <Txt size="tiny" tone="muted" className="mt-2">
          {order.rider?.name ?? "The delivery partner"} has collected this order.
        </Txt>
      </Card>
    );
  }
  return (
    <Card className="p-4">
      <View className="flex-row items-center gap-2">
        <IconPlate icon="bag-check-outline" tint="violet" size={30} shape="square" />
        <View className="min-w-0 flex-1">
          <Txt weight="bold">Hand over to rider</Txt>
          <Txt size="tiny" tone="muted">
            Tap once the delivery partner has taken the order
          </Txt>
        </View>
      </View>
      <PickupDoneButton orderId={order.id} className="mt-3" />
    </Card>
  );
}

function badgeTone(stage: OrderStage) {
  return (
    {
      new: "ok",
      preparing: "warn",
      ready: "info",
      picked: "indigo",
      delivered: "ok",
      cancelled: "bad",
    } as const
  )[stage];
}

export default function OrderDetails() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const back = useSafeBack("/orders");
  const { orders, advance, loaded, error } = useStore();
  const order = orders.find((entry) => entry.id === id);

  // Opened from a notification, this is on screen before the orders are.
  if (!order && !loaded && !error) {
    return (
      <SafeAreaView edges={["top"]} className="flex-1 bg-surface-sunken">
        <View className="border-b border-line bg-surface">
          <PageBar title="Order Details" leading="back" />
        </View>
        <ActivityIndicator className="mt-16" color={colors.brand[600]} />
      </SafeAreaView>
    );
  }

  if (!order) {
    return (
      <SafeAreaView edges={["top"]} className="flex-1 bg-surface-sunken">
        <View className="border-b border-line bg-surface">
          <PageBar title="Order Details" leading="back" />
        </View>
        <EmptyState
          icon="receipt-outline"
          title="Order not found"
          detail={error ?? "It may belong to another account."}
          action="Back to orders"
          onAction={back}
        />
      </SafeAreaView>
    );
  }

  const next = NEXT_STAGE[order.stage];

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-surface-sunken">
      <View className="border-b border-line bg-surface">
        <PageBar
          title="Order Details"
          subtitle="Orders › Order Details"
          leading="back"
        />
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerClassName="pb-6">
        <SummaryCard order={order} />

        <Panel
          title="Order Status"
          className="mx-4 mt-3"
        >
          <View className="border-t border-line pt-3.5">
            <Timeline order={order} />
          </View>

          {order.rider && !FINISHED.includes(order.stage) && (
            <View className="mx-4 mb-4 mt-1 flex-row items-center gap-2.5 rounded-tile bg-info-soft px-3 py-2.5">
              <IconPlate icon="bicycle" tint="blue" size={30} background="#ffffff" />
              <Txt size="tiny" tone="soft" className="flex-1">
                {order.stage === "picked"
                  ? `${order.rider.name} is taking it to the customer`
                  : `${order.rider.name} is coming to collect it`}
              </Txt>
              <Button
                label="Call"
                icon="call-outline"
                variant="outline"
                accent="indigo"
                size="sm"
                onPress={() => callNumber(order.rider?.phone)}
              />
            </View>
          )}
        </Panel>

        <Bill order={order} />
        <ContextCards order={order} />

        <View className="mx-4 mt-4 gap-2.5">
          {next && (
            <Button
              label={next.label}
              icon="checkmark-circle-outline"
              accent="indigo"
              onPress={() => advance(order.id, next.to)}
            />
          )}
          <View className="flex-row gap-2.5">
            {(order.stage === "new" || order.stage === "preparing" || order.stage === "ready") && (
            <Button
              label={order.stage === "new" ? "Reject Order" : "Cancel Order"}
              icon="close-circle-outline"
              variant="outline"
              accent="brand"
              className="flex-1"
              onPress={() => confirmReject(advance, order.id, order.stage !== "new")}
            />
            )}
            <Button
              label="Need Help?"
              icon="headset-outline"
              variant="outline"
              accent="indigo"
              className="flex-1"
              onPress={() => router.push("/support")}
            />
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
