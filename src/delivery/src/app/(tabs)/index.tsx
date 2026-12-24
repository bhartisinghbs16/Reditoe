import React from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import {
  ActionLink,
  Card,
  IconPlate,
  NoteBar,
  Panel,
  ProgressBar,
  SectionTitle,
  StatCell,
  Txt,
  colors,
} from "@/components/ui";
import { AppBar } from "@/components/screen-header";
import { PartnerCard } from "@/components/partner-card";
import { OrderCard } from "@/components/order-card";
import { OrderProgress } from "@/components/order-progress";
import { LinearGradient } from "@/components/photo";
import { minutesAgo, money } from "@/lib/format";
import { api } from "@/lib/api";
import { greenHeader, tints, type TintName } from "@/lib/theme";
import { useStore } from "@/lib/store";

/**
 * The rider Dashboard, reproduced from the client's reference screen: the
 * partner strip, the green wallet banner, the duty banner, the bonus meter,
 * the current order with its progress track, today's figures, quick actions,
 * performance and the safety and encouragement notes that close the page.
 */



const QUICK_ACTIONS: {
  icon: keyof typeof Ionicons.glyphMap;
  tint: TintName;
  label: string;
  href: string;
}[] = [
  { icon: "clipboard-outline", tint: "blue", label: "Order History", href: "/orders" },
  { icon: "wallet-outline", tint: "violet", label: "Earnings", href: "/earnings" },
  // Support opened the profile screen, which is not support.
  { icon: "headset-outline", tint: "red", label: "Support", href: "/support" },
  { icon: "person-outline", tint: "teal", label: "Profile", href: "/profile" },
];

function QuickActions() {
  const router = useRouter();

  /*
   * "View All" had nothing behind it, and there is nothing more to show -
   * every quick action is already on the row. The label is gone rather than
   * left looking tappable.
   */
  return (
    <Panel title="Quick Actions" bodyClassName="flex-row px-3 pb-4">
      {QUICK_ACTIONS.map((action) => (
        <Pressable
          key={action.label}
          onPress={() => router.push(action.href as never)}
          className="flex-1 items-center gap-2 px-0.5 active:opacity-70"
        >
          <IconPlate icon={action.icon} tint={action.tint} size={48} />
          <Txt size="micro" weight="medium" className="text-center" numberOfLines={2}>
            {action.label}
          </Txt>
        </Pressable>
      ))}
    </Panel>
  );
}

/** Orders, earnings, distance and fuel for the day. */
function TodayProgress() {
  const router = useRouter();
  const { wallet } = useStore();
  /*
   * What a rider is measured on. Fuel spent was here and is gone: the app
   * never knew what anyone spent on fuel, so the figure was invented.
   */
  const accepted = wallet.acceptanceRatio;
  const cells = [
    { icon: "bag-handle" as const, tint: "green" as const, value: String(wallet.today.orders), label: "Orders Completed" },
    { icon: "cash" as const, tint: "blue" as const, value: money(wallet.today.amount), label: "Today's Earnings" },
    { icon: "bicycle" as const, tint: "orange" as const, value: String(wallet.totalTrips), label: "Total Trips" },
    {
      icon: "checkmark-circle" as const,
      tint: "blue" as const,
      value: accepted === null ? "—" : `${accepted}%`,
      label: "Acceptance Ratio",
    },
  ];

  return (
    <Panel
      title="Today's Progress"
      action="View Details"
      onAction={() => router.push("/earnings")}
      bodyClassName="px-4 pb-4"
    >
      <View className="flex-row rounded-tile border border-line py-3">
        {cells.map((cell, index) => (
          <StatCell
            key={cell.label}
            {...cell}
            valueSize="sm"
            order="value-first"
            divided={index > 0}
          />
        ))}
      </View>
    </Panel>
  );
}

function MyPerformance() {
  const router = useRouter();
  const { performance } = useStore();
  return (
    <Panel
      title="My Performance"
      action="View Details"
      onAction={() => router.push("/earnings")}
      bodyClassName="flex-row px-2 pb-4"
    >
      {performance.map((row, index) => (
        <StatCell
          key={row.label}
          icon={row.icon}
          tint={row.tint}
          value={row.value}
          label={row.label}
          note={row.note}
          noteTone="green"
          order="value-first"
          divided={index > 0}
        />
      ))}
    </Panel>
  );
}

function greeting(hour = new Date().getHours()) {
  if (hour < 5 || hour >= 21) return "Good Night! 🌙";
  if (hour < 12) return "Good Morning! 👋";
  if (hour < 17) return "Good Afternoon! ☀️";
  return "Good Evening! 👋";
}

/** The newest thing Reditoe told this partner; nothing when there is none. */
function LatestNotification() {
  const router = useRouter();
  const { unread } = useStore();
  const [latest, setLatest] = React.useState<{ title: string; body: string; time: string } | null>(
    null
  );

  React.useEffect(() => {
    let left = false;
    api
      .notifications()
      .then((answer) => {
        if (!left) setLatest(answer.notifications?.[0] ?? null);
      })
      .catch(() => {
        // The bell still opens the full list.
      });
    return () => {
      left = true;
    };
  }, [unread]);

  if (!latest) return null;
  return (
    <Pressable
      onPress={() => router.push("/notifications")}
      accessibilityRole="button"
      className="active:opacity-70"
    >
      <Card className="flex-row items-center gap-3 p-4">
        <IconPlate icon="notifications" tint="violet" size={42} />
        <View className="min-w-0 flex-1">
          <Txt weight="bold" numberOfLines={1}>
            {latest.title}
          </Txt>
          <Txt size="tiny" tone="muted" numberOfLines={2}>
            {latest.body}
          </Txt>
        </View>
        <Txt size="tiny" tone="muted">
          {minutesAgo(latest.time)}
        </Txt>
        <Ionicons name="chevron-forward" size={17} color={colors.ink.faint} />
      </Card>
    </Pressable>
  );
}

export default function Dashboard() {
  const router = useRouter();
  const { orders, unread, wallet } = useStore();

  /*
   * Everything waiting on the rider, offers first.
   *
   * The screen showed one - the first offer, or failing that whatever
   * happened to be at the top of the list - so a rider with two offers in
   * front of them could see only one, and the other timed out unseen.
   */
  const actionable = orders.filter(
    (order) => order.stage !== "delivered" && order.stage !== "cancelled"
  );
  const queue = [
    ...actionable.filter((order) => order.stage === "offered"),
    ...actionable.filter((order) => order.stage !== "offered"),
  ];
  const current = queue[0];

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-surface-sunken">
      <ScrollView showsVerticalScrollIndicator={false} contentContainerClassName="pb-8">
        {/* The logo goes in the bar itself, as it does in the vendor app. */}
        <AppBar brand trailing="bell"
          notifications={unread}
          onTrailing={() => router.push("/notifications")}
        />

        <PartnerCard greeting={greeting()} card={false} className="bg-surface pb-2" />

        {/*
          The home screen shows the day, not the account.
          
          A wallet balance, three earnings periods and a bonus meter sat here;
          the client asked for today's earnings and nothing else, and the
          balance belongs on Earnings where it can be acted on. The duty
          banner went with them - the switch is already on the card above, and
          two controls for one thing is how a rider ends up unsure which
          state they are in.
        */}

        {queue.length > 0 && (
          <View className="mt-5">
            <SectionTitle
              title={queue.length > 1 ? "Current Orders" : "Current Order"}
              action="View All Orders"
              onAction={() => router.push("/orders")}
              className="px-4"
            />
            <View className="mt-3 gap-3 px-4">
              {queue.map((order) => (
                <OrderCard
                  key={order.id}
                  order={order}
                  onPress={() => router.push(`/order/${order.id}` as never)}
                />
              ))}
            </View>
          </View>
        )}

        <View className="mt-3.5 gap-3.5 px-4">
          {current && (
            <Panel title="Order Progress" bodyClassName="px-3 pb-4">
              <OrderProgress order={current} />
            </Panel>
          )}

          <TodayProgress />
          <QuickActions />
          <MyPerformance />

          <NoteBar
            tone="blue"
            icon="shield-checkmark"
            title="Safety First"
            detail="Follow safety guidelines and wear your helmet. Your safety is our priority."
            right={
              <ActionLink
                label="Safety Guidelines"
                accent="info"
                onPress={() => router.push("/safety" as never)}
              />
            }
          />

          <LatestNotification />

          {wallet.today.orders > 0 && (
          <View
            style={{ backgroundColor: tints.amber.bg, borderColor: "#fbe3b8" }}
            className="flex-row items-center gap-3 rounded-card border p-4"
          >
            <View className="h-11 w-11 items-center justify-center rounded-full bg-white">
              <Ionicons name="trophy" size={22} color={colors.warn.default} />
            </View>
            <View className="min-w-0 flex-1">
              <Txt weight="bold">Great Job! You&apos;re doing awesome! 🎉</Txt>
              <Txt size="tiny" tone="muted" className="mt-0.5">
                {wallet.today.orders} {wallet.today.orders === 1 ? "delivery" : "deliveries"} done today. Keep it up!
              </Txt>
            </View>
          </View>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
