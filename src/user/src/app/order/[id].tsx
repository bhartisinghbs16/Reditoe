import React from "react";
import { ActivityIndicator, Linking, Pressable, ScrollView, TextInput, View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  Card,
  DashedRule,
  Divider,
  EmptyState,
  IconTile,
  StageTrack,
  Thumb,
  Txt,
  VegMark,
  colors,
} from "@/components/ui";
import { ScreenHeader, HeaderAction, useGoBack } from "@/components/screen-header";
import { Photo } from "@/components/photo";
import { photoUri } from "@/lib/images";
import { accents, categoryTint } from "@/lib/theme";
import { currency, currencyExact, date, time } from "@/lib/format";
import { BillLines } from "@/components/bill";
import { addressTypeStyle } from "@/lib/data";
import { LiveMap, type Coordinate } from "@/components/live-map";
import { api } from "@/lib/api";
import { useStore, type PlacedOrder } from "@/lib/store";
import { Alert } from "@/lib/alert";
import { isCash, paymentName } from "@/lib/payment-name";
import { useReorder } from "@/lib/reorder";
import { shareText } from "@/lib/share";
import { KeyboardScroll } from "@/components/keyboard";

/**
 * "Order Details", copied from the reference: the status card with its
 * four-stop tracker, the restaurant and rider blocks, the delivery address,
 * items, bill, payment, the invoice actions, the quick-support chips and the
 * savings and rating strips.
 */

const STAGES = [
  { key: "Order Confirmed", label: "Placed", icon: "bag-check-outline" as const },
  { key: "Processing", label: "Preparing", icon: "restaurant-outline" as const },
  { key: "OnWay", label: "On the way", icon: "bicycle-outline" as const },
  { key: "Delivered", label: "Delivered", icon: "checkmark-circle-outline" as const },
];

const SUPPORT_TOPICS = [
  // `reason` is the matching one on the refund screen, where there is one.
  { icon: "bag-remove-outline" as const, label: "Wrong item", accent: "red" as const, reason: "rr4" },
  { icon: "alert-circle-outline" as const, label: "Missing item", accent: "amber" as const, reason: "rr3" },
  { icon: "time-outline" as const, label: "Late delivery", accent: "blue" as const, reason: null },
  { icon: "help-circle-outline" as const, label: "Other issue", accent: "green" as const, reason: null },
];

export default function OrderDetailScreen() {
  const { id, placed } = useLocalSearchParams<{ id: string; placed?: string }>();
  const router = useRouter();
  const { orders, ordersLoaded, reloadAuthedData } = useStore();

  // The server's copy: the status now, and - for an order placed a moment ago
  // - the restaurant's address and number, which the app's own copy lacks.
  useFocusEffect(
    React.useCallback(() => {
      void reloadAuthedData();
    }, [reloadAuthedData])
  );

  const order = orders.find((o) => o.id === id);

  if (!order) {
    return (
      <SafeAreaView edges={["top"]} className="flex-1 bg-surface">
        <ScreenHeader title="Order Details" />
        <EmptyState
          icon="receipt-outline"
          title={ordersLoaded ? "Order not found" : "Loading your order…"}
          action="Back to orders"
          onAction={() => router.replace("/orders")}
        />
      </SafeAreaView>
    );
  }

  return <OrderDetail key={order.id} order={order} justPlaced={placed === "1"} />;
}

/**
 * The page itself. Apart from the lookup above so that opening an order before
 * the list has loaded (from a notification, say) does not change how many
 * hooks run between one render and the next, which crashed the screen.
 */
function OrderDetail({ order, justPlaced }: { order: PlacedOrder; justPlaced: boolean }) {
  const router = useRouter();
  const { addresses, cancelOrder, restaurantById } = useStore();
  const goBack = useGoBack();
  const orderAgain = useReorder();
  const reorder = () => orderAgain(order);

  /**
   * The live picture, on this screen rather than one tap away.
   *
   * The order screen drew a stand-in map and named a delivery partner before
   * anyone had been assigned - so a customer saw a route that was not theirs
   * and a rider who was not carrying their food. It is the same feed the
   * tracking screen reads; there is no reason for this one to show something
   * older.
   */
  const [track, setTrack] = React.useState<{
    rider?: Coordinate | null;
    restaurant?: Coordinate | null;
    destination?: Coordinate | null;
    route: Coordinate[];
    riderInfo?: { name?: string; phone?: string; vehicleNumber?: string } | null;
  }>({ route: [] });
  const [trackLoading, setTrackLoading] = React.useState(true);

  const finished = ["Delivered", "Cancelled", "Refunded"].includes(order.status);

  React.useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setInterval> | undefined;

    const pull = async () => {
      try {
        const res = await api.orderTracking(order.id);
        if (stopped) return;
        const d = res.data;
        setTrack({
          rider: d.riderLocation ?? null,
          restaurant: d.restaurantLocation ?? null,
          destination: d.deliveryLocation ?? null,
          route: d.routeCoordinates ?? [],
          riderInfo: d.riderInfo ?? null,
        });
        // A finished order still needs its map and its rider's name, but only
        // once: nothing about it will move again.
        if (finished) clearInterval(timer);
      } catch {
        // The last known positions stay on screen; the next poll is soon.
      } finally {
        if (!stopped) setTrackLoading(false);
      }
    };

    timer = setInterval(pull, 8000);
    pull();
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [order.id, finished]);

  /** Nobody is named until somebody has actually accepted the job. */
  const assignedRider = track.riderInfo?.name ? track.riderInfo : null;

  const restaurant = restaurantById(order.restaurantId);
  // What the order itself recorded, for when the catalogue does not list this
  // kitchen (closed, paused, or outside the browse area).
  const restaurantName = restaurant?.name || order.restaurantInfo?.name || "Restaurant";
  const restaurantAddress = order.restaurantInfo?.address || "";
  const restaurantPhone = order.restaurantInfo?.phone || "";
  // The address this order went to: the saved one it was placed against, or
  // what the order itself recorded. Never "the first address in the book".
  const savedAddress = addresses.find((a) => a.id === order.addressId);
  const address = savedAddress
    ? savedAddress
    : order.deliveryTo
      ? { label: "Delivery address", type: "Other" as const, line: order.deliveryTo.line, city: order.deliveryTo.city, phone: "" }
      : null;
  const addressStyle = address ? addressTypeStyle[address.type] : null;

  const delivered = order.status === "Delivered";

  // The invoice exists once the order has been delivered; the link is signed
  // and short-lived so the system viewer can open it without a login header.
  const openInvoice = async () => {
    if (!delivered) {
      Alert.alert("Invoice not ready", "Your invoice is generated once the order has been delivered.");
      return;
    }
    try {
      await Linking.openURL(await api.invoiceLink(order.id));
    } catch (error) {
      Alert.alert("Couldn't open the invoice", error instanceof Error ? error.message : "Please try again.");
    }
  };

  const shareInvoice = async () => {
    if (!delivered) {
      Alert.alert("Invoice not ready", "Your invoice is generated once the order has been delivered.");
      return;
    }
    try {
      const link = await api.invoiceLink(order.id);
      await shareText(`Invoice for Reditoe order ${order.code}: ${link}`);
    } catch (error) {
      Alert.alert("Couldn't share the invoice", error instanceof Error ? error.message : "Please try again.");
    }
  };

  /** A refund where the order can have one; otherwise a message to support. */
  const report = (label: string, reason: string | null) =>
    order.canRequestRefund && reason
      ? router.push({ pathname: "/refunds", params: { orderId: order.id, reason } })
      : router.push({ pathname: "/support", params: { subject: `${label} - order ${order.code}` } });

  /* The customer's rating of this order, and sending it. */
  const [rating, setRating] = React.useState(0);
  const [comment, setComment] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [reviewed, setReviewed] = React.useState(false);

  const sendReview = async () => {
    if (!comment.trim()) {
      Alert.alert("Add a note", "Please write a line about your experience.");
      return;
    }
    setSending(true);
    try {
      await api.submitReview({
        orderId: order.id,
        restaurantId: order.restaurantId,
        rating,
        comment,
      });
      setReviewed(true);
    } catch (error) {
      // Reviewed on an earlier visit; one review per order is the rule.
      if (error instanceof Error && /already reviewed/i.test(error.message)) setReviewed(true);
      Alert.alert(
        "Couldn't send",
        error instanceof Error ? error.message : "Please try again."
      );
    } finally {
      setSending(false);
    }
  };
  const cancelled = order.status === "Cancelled" || order.status === "Refunded";
  const live = !delivered && !cancelled;

  /* Cancelling: only while the kitchen has not accepted. The server decides
     (`canCancel`) and enforces it again when the request arrives. */
  const [cancelling, setCancelling] = React.useState(false);
  const canCancelNow =
    order.canCancel ??
    ["Waiting for Confirmation", "Payment Pending"].includes(order.status);
  const paidByWallet = order.paymentMethod.toLowerCase() === "wallet";
  const paidOnline = order.paymentMethod !== "" && !isCash(order.paymentMethod) && !paidByWallet;

  const confirmCancel = () =>
    Alert.alert(
      "Cancel this order?",
      paidOnline
        ? "The restaurant hasn't accepted it yet. A refund will be raised for what you paid."
        : paidByWallet
          ? "The restaurant hasn't accepted it yet. Your Reditoe Money will be returned to your wallet."
        : "The restaurant hasn't accepted it yet. This can't be undone.",
      [
        { text: "Keep order", style: "cancel" },
        {
          text: "Cancel order",
          style: "destructive",
          onPress: async () => {
            setCancelling(true);
            try {
              await cancelOrder(order.id, "Cancelled by customer");
            } catch (error) {
              Alert.alert(
                "Couldn't cancel",
                error instanceof Error ? error.message : "Please try again."
              );
            } finally {
              setCancelling(false);
            }
          },
        },
      ]
    );

  const stageIndex = delivered
    ? STAGES.length - 1
    : order.status === "Ready"
      ? 1
      : Math.max(0, STAGES.findIndex((s) => s.key === order.status));

  // The times the server recorded. These were made up, nine minutes apart
  // from the moment of ordering; a stop with no record now shows none.
  const stages = STAGES.map((stage, index) => {
    const at = index === 0 ? (order.reachedAt?.[stage.key] ?? order.placedAt) : order.reachedAt?.[stage.key];
    return {
      label: stage.label,
      icon: stage.icon,
      time: index <= stageIndex && at ? time(at) : undefined,
    };
  });

  const itemCount = order.lines.reduce((sum, l) => sum + l.quantity, 0);

  const closedAt = order.reachedAt?.[order.status];
  const waiting = ["Waiting for Confirmation", "Payment Pending"].includes(order.status);

  const statusCopy = delivered
    ? {
        tone: "ok" as const,
        title: "Delivered",
        detail: "Your order has been delivered successfully",
        stamp: order.deliveredAt
          ? `Delivered on ${date(order.deliveredAt)}, ${time(order.deliveredAt)}`
          : undefined,
      }
    : cancelled
      ? {
          tone: "bad" as const,
          title: order.status,
          detail:
            order.status === "Refunded"
              ? "Your refund has been processed"
              : "This order was cancelled",
          stamp: closedAt
            ? `${order.status} on ${date(closedAt)}, ${time(closedAt)}`
            : `Ordered on ${date(order.placedAt)}`,
        }
      : {
          tone: "info" as const,
          title: waiting
            ? "Order placed"
            : order.status === "OnWay"
              ? "On its way"
              : order.status === "Ready"
                ? "Ready for pickup"
                : "Being prepared",
          detail: waiting
            ? `Waiting for ${restaurantName} to accept it`
            : order.status === "OnWay"
              ? "Your delivery partner is bringing it to you"
              : order.status === "Ready"
                ? "Your food is ready and waiting for the delivery partner"
                : `${restaurantName} is getting your order ready`,
          stamp: `Arriving by ${time(order.etaAt)}`,
        };

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-surface">
      <ScreenHeader
        title="Order Details"
        onBack={() => (justPlaced ? router.replace("/orders") : goBack())}
        right={
          <HeaderAction
            icon="headset-outline"
            label="Help"
            boxed
            onPress={() => router.push("/support")}
          />
        }
      />

      <KeyboardScroll showsVerticalScrollIndicator={false} contentContainerClassName="pb-10">
        {/* The order's number, big enough to read out at the door. The last
            six characters are what people actually compare. */}
        {!!order.code && (
          <View className="mx-4 mb-3 mt-1" accessible accessibilityLabel={`Order ID ${order.code}`}>
            <Txt size="sm" tone="muted">
              Order ID
            </Txt>
            <Txt size="xl" weight="bold" selectable>
              {order.code.slice(0, -6)}
              <Txt size="3xl" weight="bold" tone="brand">
                {order.code.slice(-6)}
              </Txt>
            </Txt>
          </View>
        )}

        {/* Status */}
        <Card className="mx-4 mt-1 p-4">
          <View className="flex-row items-start gap-3">
            <View
              className={`h-10 w-10 items-center justify-center rounded-full ${
                delivered ? "bg-leaf-600" : cancelled ? "bg-bad" : "bg-info"
              }`}
            >
              <Ionicons
                name={
                  delivered
                    ? "checkmark"
                    : cancelled
                      ? "close"
                      : order.status === "OnWay"
                        ? "bicycle"
                        : "restaurant"
                }
                size={21}
                color="#ffffff"
              />
            </View>

            <View className="min-w-0 flex-1">
              <Txt size="lg" weight="bold" tone={statusCopy.tone}>
                {statusCopy.title}
              </Txt>
              <Txt size="tiny" tone="soft" className="mt-0.5">
                {statusCopy.detail}
              </Txt>
              {statusCopy.stamp && (
                <Txt size="tiny" tone="muted" className="mt-0.5">
                  {statusCopy.stamp}
                </Txt>
              )}
            </View>

            {!cancelled && (
              <Pressable
                onPress={live ? () => router.push(`/track/${order.id}`) : reorder}
                className="h-10 flex-row items-center gap-1.5 rounded-tile border border-brand-500 px-3 active:opacity-70"
              >
                <Ionicons
                  name={live ? "navigate-outline" : "refresh"}
                  size={15}
                  color={colors.brand[600]}
                />
                <Txt size="sm" weight="bold" tone="brand">
                  {live ? "Track" : "Reorder"}
                </Txt>
              </Pressable>
            )}
          </View>

          {!cancelled && (
            <View className="mt-4">
              <StageTrack stages={stages} currentIndex={stageIndex} />
            </View>
          )}
        </Card>

        {canCancelNow && !cancelled && (
          <Pressable
            onPress={confirmCancel}
            disabled={cancelling}
            className="mx-4 mt-3 h-12 flex-row items-center justify-center gap-2 rounded-tile border border-bad active:opacity-70"
          >
            {cancelling ? (
              <ActivityIndicator size="small" color={colors.bad.default} />
            ) : (
              <Ionicons name="close-circle-outline" size={18} color={colors.bad.default} />
            )}
            <Txt weight="bold" tone="bad">
              {cancelling ? "Cancelling…" : "Cancel Order"}
            </Txt>
          </Pressable>
        )}

        {/* Restaurant: who is cooking it, where, and a way to ring them. */}
        <Card className="mx-4 mt-4 flex-row items-center gap-3 p-3">
          <Photo
            uri={photoUri(restaurant, 220)}
            width={64}
            height={64}
            radius={10}
            tint={categoryTint(1)}
          />
          <View className="min-w-0 flex-1">
            <Txt weight="bold" numberOfLines={2}>
              {restaurantName}
            </Txt>
            <Txt size="tiny" tone="soft" className="mt-0.5">
              {restaurantAddress || "Address not available"}
            </Txt>
          </View>
          {!!restaurantPhone && (
            <Pressable
              onPress={() => Linking.openURL(`tel:${restaurantPhone}`)}
              accessibilityRole="button"
              accessibilityLabel={`Call ${restaurantName}`}
              className="h-11 w-11 items-center justify-center rounded-full border border-brand-500 active:opacity-70"
            >
              <Ionicons name="call" size={18} color={colors.brand[600]} />
            </Pressable>
          )}
        </Card>

        {/* Rider. A delivered order is never still looking for one. */}
        {!cancelled && (assignedRider || !delivered) && (
          <Card className="mx-4 mt-4 flex-row items-center gap-3 p-3">
            {assignedRider ? (
              <>
                <Thumb label={assignedRider.name!} tint={accents.green} size={50} radius={25} />
                <View className="min-w-0 flex-1">
                  <Txt size="tiny" tone="muted">
                    {delivered ? "Delivered by" : "Your Delivery Partner"}
                  </Txt>
                  <Txt weight="bold" numberOfLines={1}>
                    {assignedRider.name}
                  </Txt>
                  {!!assignedRider.vehicleNumber && (
                    <Txt size="tiny" tone="muted">
                      {assignedRider.vehicleNumber}
                    </Txt>
                  )}
                </View>

                {/* Neither is offered once the order is finished: the chat is
                    closed then, and the rider is on somebody else's order. */}
                {(delivered
                  ? []
                  : [
                      ...(assignedRider.phone
                        ? [
                            {
                              icon: "call" as const,
                              label: "Call",
                              onPress: () => void Linking.openURL(`tel:${assignedRider.phone}`),
                            },
                          ]
                        : []),
                      {
                        icon: "chatbubble-ellipses" as const,
                        label: "Chat",
                        onPress: () => router.push(`/chat/${order.id}`),
                      },
                    ]
                ).map((action) => (
                  <View key={action.label} className="items-center gap-1">
                    <Pressable
                      onPress={action.onPress}
                      accessibilityLabel={`${action.label} your delivery partner`}
                      className="h-10 w-10 items-center justify-center rounded-full border border-line active:opacity-70"
                    >
                      <Ionicons name={action.icon} size={17} color={colors.ink.default} />
                    </Pressable>
                    <Txt size="micro" tone="soft">
                      {action.label}
                    </Txt>
                  </View>
                ))}
              </>
            ) : (
              /*
                Nobody is named before somebody has accepted. Naming a rider
                who has not taken the job gives the customer a person to ring
                who knows nothing about their order.
              */
              <>
                <View className="h-[50px] w-[50px] items-center justify-center rounded-full bg-surface-sunken">
                  <ActivityIndicator size="small" color={colors.brand[600]} />
                </View>
                <View className="min-w-0 flex-1">
                  <Txt weight="bold">Assigning Delivery Partner…</Txt>
                  <Txt size="tiny" tone="muted">
                    We are finding a delivery partner near the restaurant.
                  </Txt>
                </View>
              </>
            )}
          </Card>
        )}

        {/* Route */}
        {!cancelled && (
          <Card className="mx-4 mt-4 p-3">
            <LiveMap
              height={170}
              rider={track.rider}
              restaurant={track.restaurant}
              destination={track.destination}
              route={track.route}
              restaurantLabel={restaurantName}
              destinationLabel="Your Location"
              loading={trackLoading}
              finished={finished}
            />
            <Pressable
              onPress={() => router.push(`/track/${order.id}`)}
              className="mt-3 h-11 flex-row items-center justify-center gap-2 rounded-tile border border-brand-500 active:opacity-70"
            >
              <Ionicons name="locate" size={16} color={colors.brand[600]} />
              <Txt size="sm" weight="bold" tone="brand">
                {finished ? "View Route" : "Live Tracking"}
              </Txt>
            </Pressable>
          </Card>
        )}

        {/* Address */}
        {address && addressStyle && (
          <Card className="mx-4 mt-4 p-3">
            <Txt weight="bold" className="mb-2">
              Delivery Address
            </Txt>
            <View className="flex-row items-start gap-3">
              <IconTile icon={addressStyle.icon} tint={accents[addressStyle.accent]} size={44} />
              <View className="min-w-0 flex-1">
                <View className="flex-row items-center gap-2">
                  {/* "Change" was here: it opened the address book, which
                      never moved an order already placed. */}
                  <Txt weight="bold">{address.label}</Txt>
                </View>
                <Txt size="tiny" tone="soft" className="mt-0.5">
                  {address.line},
                </Txt>
                <Txt size="tiny" tone="soft">
                  {address.city}
                </Txt>
                {address.phone ? (
                  <Txt size="tiny" tone="muted" className="mt-0.5">
                    {address.phone}
                  </Txt>
                ) : null}
              </View>
            </View>
          </Card>
        )}

        {/* Items */}
        <Card className="mx-4 mt-4 p-3">
          <View className="flex-row items-center justify-between">
            {/* "View Receipt" used to sit here with no handler. The receipt
                is this card — the items, every charge and the total are all
                printed below — so the link led to what it was already on. */}
            <Txt weight="bold">Order Items ({itemCount})</Txt>
          </View>

          <View className="mt-2">
            {order.lines.map((line) => (
              <View key={line.key} className="flex-row items-start gap-2.5 py-2">
                <View className="mt-0.5">
                  <VegMark veg={line.veg} size={13} />
                </View>
                <View className="min-w-0 flex-1">
                  <Txt size="sm" weight="semibold" numberOfLines={2}>
                    {line.quantity} x {line.name}
                  </Txt>
                  {(line.portionName || line.extras.length > 0) && (
                    <Txt size="tiny" tone="muted" numberOfLines={2}>
                      {[line.portionName, ...line.extras.map((e) => e.name)]
                        .filter(Boolean)
                        .join(" · ")}
                    </Txt>
                  )}
                </View>
                <Txt size="sm" weight="medium">
                  {currency(line.unitPrice * line.quantity)}
                </Txt>
              </View>
            ))}
          </View>

          <DashedRule className="my-3" />

          {/* The same rows as the cart and payment screens - packaging, the
              coupon discount and Reditoe Money included - so what was charged
              is what adds up here. Whether it is paid or still due is said in
              Payment Details below. */}
          <BillLines totals={order.totals} totalLabel="Net Payable" />

          {order.totals.saved > 0 && (
            <View className="mt-2 flex-row items-center gap-1.5">
              <Ionicons name="pricetag" size={14} color={colors.ok.default} />
              <Txt size="tiny" weight="semibold" tone="ok">
                You saved {currencyExact(order.totals.saved)} on this order
              </Txt>
            </View>
          )}
        </Card>

        {/* Payment */}
        <Card className="mx-4 mt-4 flex-row items-center gap-3 p-3">
          <IconTile icon="card-outline" tint={accents.blue} size={44} />
          <View className="min-w-0 flex-1">
            <Txt weight="bold">Payment Details</Txt>
            <Txt size="tiny" tone="muted" numberOfLines={1}>
              {isCash(order.paymentMethod) ? "" : "Paid using "}
              {paymentName(order.paymentDetail || order.paymentMethod)}
            </Txt>
          </View>
          <View className="items-end">
            <Txt weight="bold">{currencyExact(order.totals.toPay)}</Txt>
            <Txt size="tiny" weight="semibold" tone={cancelled ? "info" : "ok"}>
              {order.status === "Refunded"
                ? "Refunded"
                : isCash(order.paymentMethod)
                  ? delivered
                    ? "Paid in cash"
                    : cancelled
                      ? "Nothing to pay"
                      : "Pay on delivery"
                  : "Paid"}
            </Txt>
          </View>
        </Card>

        {/* Invoice actions */}
        <View className="mx-4 mt-4 flex-row gap-2.5">
          {[
            { icon: "download-outline" as const, label: "Download Invoice" },
            { icon: "share-social-outline" as const, label: "Share Invoice" },
            { icon: "warning-outline" as const, label: "Report an Issue" },
          ].map((action) => (
            <Pressable
              key={action.label}
              onPress={() => {
                if (action.label === "Report an Issue") report("Issue", "rr5");
                else if (action.label === "Share Invoice") void shareInvoice();
                else void openInvoice();
              }}
              className="h-14 flex-1 items-center justify-center gap-1 rounded-card border border-brand-500 px-1 active:opacity-70"
            >
              <Ionicons name={action.icon} size={17} color={colors.brand[600]} />
              <Txt size="micro" weight="bold" tone="brand" numberOfLines={1}>
                {action.label}
              </Txt>
            </Pressable>
          ))}
        </View>

        {/* Quick support */}
        <Card className="mx-4 mt-4 p-3">
          <Txt weight="bold">Need help with this order?</Txt>
          <Txt size="tiny" tone="muted" className="mt-0.5">
            Choose an option to get quick support
          </Txt>
          {/* Four across a phone cuts every label to "Wrong…"; two rows of two
              keeps them readable. */}
          <View className="mt-3 flex-row flex-wrap gap-2">
            {SUPPORT_TOPICS.map((topic) => (
              <Pressable
                key={topic.label}
                onPress={() => report(topic.label, topic.reason)}
                className="h-11 w-[48%] flex-row items-center justify-center gap-1.5 rounded-tile border border-line px-2 active:opacity-70"
              >
                <Ionicons
                  name={topic.icon}
                  size={15}
                  color={accents[topic.accent].fg}
                />
                <Txt size="tiny" weight="semibold" numberOfLines={1}>
                  {topic.label}
                </Txt>
              </Pressable>
            ))}
          </View>
        </Card>

        {/* Savings */}
        {order.totals.saved > 0 && (
          <Pressable
            onPress={() => router.push("/offers")}
            className="mx-4 mt-4 flex-row items-center gap-3 rounded-card bg-sun-50 px-3 py-3 active:opacity-80"
          >
            <IconTile icon="ribbon" tint={{ bg: colors.sun[500], fg: "#ffffff" }} size={40} />
            <View className="min-w-0 flex-1">
              <Txt size="sm" weight="bold" numberOfLines={2}>
                You saved {currencyExact(order.totals.saved)} with Reditoe Offers
              </Txt>
              <Txt size="tiny" tone="muted">
                Keep ordering & save more!
              </Txt>
            </View>
            <View className="flex-row items-center gap-0.5 rounded-tile border border-brand-500 px-3 py-2">
              <Txt size="tiny" weight="bold" tone="brand">
                View Offers
              </Txt>
              <Ionicons name="chevron-forward" size={12} color={colors.brand[600]} />
            </View>
          </Pressable>
        )}

        {/* Rate */}
        {/*
          Rating a delivered order.

          The five stars were drawn with no handler, so the question could be
          read but not answered. Choosing one now opens a line for a comment —
          which the server requires — and sends the review.
        */}
        {delivered && (
          <View className="mx-4 mt-4 rounded-card bg-sun-50 px-3 py-3">
            <View className="flex-row items-center gap-3">
              <View className="min-w-0 flex-1">
                <Txt size="sm" weight="bold">
                  {reviewed ? "🙏 Thanks for the feedback!" : "👏 Thanks for ordering with Reditoe!"}
                </Txt>
                <Txt size="tiny" tone="muted">
                  {reviewed ? "Your review has been sent." : "How was your overall experience?"}
                </Txt>
              </View>
              <View className="flex-row gap-1">
                {[1, 2, 3, 4, 5].map((star) => (
                  <Pressable
                    key={star}
                    hitSlop={4}
                    disabled={reviewed}
                    onPress={() => setRating(star)}
                    accessibilityLabel={`Rate ${star} out of 5`}
                  >
                    <Ionicons
                      name={star <= rating ? "star" : "star-outline"}
                      size={22}
                      color={colors.sun[500]}
                    />
                  </Pressable>
                ))}
              </View>
            </View>

            {rating > 0 && !reviewed ? (
              <View className="mt-3">
                <TextInput
                  value={comment}
                  onChangeText={setComment}
                  placeholder="Tell us a little about it"
                  placeholderTextColor={colors.ink.faint}
                  multiline
                  accessibilityLabel="Your review"
                  className="min-h-[64px] rounded-tile border border-line bg-surface px-3 py-2 text-ink-default"
                />
                <Pressable
                  onPress={sendReview}
                  disabled={sending}
                  accessibilityLabel="Send review"
                  className={`mt-2 h-11 items-center justify-center rounded-tile bg-brand-600 active:opacity-90 ${
                    sending ? "opacity-60" : ""
                  }`}
                >
                  <Txt weight="bold" tone="white">
                    {sending ? "Sending…" : "Send review"}
                  </Txt>
                </Pressable>
              </View>
            ) : null}
          </View>
        )}

        <Divider className="mx-4 mt-6" />
      </KeyboardScroll>
    </SafeAreaView>
  );
}
