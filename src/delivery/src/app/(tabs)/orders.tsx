import React from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  Card,
  EmptyState,
  FilterChip,
  SearchField,
  SectionTitle,
  Txt,
  colors,
} from "@/components/ui";
import { AppBar } from "@/components/screen-header";
import { PartnerCard } from "@/components/partner-card";
import { OrderCard, OrderRow } from "@/components/order-card";
import { useStore, type Order } from "@/lib/store";
import { money } from "@/lib/format";

/**
 * Orders, reproduced from the reference: the filter card with its counted
 * chips, search and date scope, then the day's book grouped into New Orders,
 * In Progress and Completed Today — each group headed by a coloured bullet and
 * a "View All" link.
 */

type Filter = "all" | "new" | "progress" | "completed" | "cancelled";

function Group({
  title,
  count,
  dot,
  onViewAll,
  children,
}: {
  title: string;
  count: number;
  dot: string;
  /** Left out once the list is already filtered to this group. */
  onViewAll?: () => void;
  children: React.ReactNode;
}) {
  if (count === 0) return null;
  return (
    <View className="mt-5">
      <SectionTitle
        title={`${title} (${count})`}
        dot={dot}
        action={onViewAll ? "View All" : undefined}
        onAction={onViewAll}
        className="px-4"
      />
      <View className="mt-3 px-4">{children}</View>
    </View>
  );
}

/** Midnight of the day `value` falls on, on the phone's clock. */
const dayStart = (value: string | number | Date) => {
  const d = new Date(value);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/** "Today", "Yesterday", then "Mon, 21 Dec 2026". */
function dayLabel(start: number) {
  const today = dayStart(Date.now());
  if (start === today) return "Today";
  if (start === today - 86_400_000 || Math.round((today - start) / 86_400_000) === 1) return "Yesterday";
  return new Date(start).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** Delivered orders by the day they were delivered, newest day first. */
function byDay(orders: Order[]) {
  const days = new Map<number, Order[]>();
  for (const order of orders) {
    const at = order.deliveredAt ?? order.placedAt;
    const key = dayStart(at);
    if (!days.has(key)) days.set(key, []);
    days.get(key)!.push(order);
  }
  return [...days.entries()]
    .sort(([a], [b]) => b - a)
    .map(([start, list]) => ({
      start,
      label: dayLabel(start),
      orders: list.sort(
        (a, b) =>
          new Date(b.deliveredAt ?? b.placedAt).getTime() -
          new Date(a.deliveredAt ?? a.placedAt).getTime()
      ),
    }));
}

/**
 * Delivery history as folders, one per day. Only the newest day starts open;
 * the others show their count and earnings until tapped.
 */
function HistoryByDay({ orders, onOpen }: { orders: Order[]; onOpen: (order: Order) => void }) {
  const days = React.useMemo(() => byDay(orders), [orders]);
  const [open, setOpen] = React.useState<Set<number> | null>(null);
  // Until the rider taps a folder, the newest day is the open one.
  const isOpen = (start: number) => (open ? open.has(start) : start === days[0]?.start);

  const toggle = (start: number) =>
    setOpen((current) => {
      const next = new Set(current ?? (days[0] ? [days[0].start] : []));
      if (next.has(start)) next.delete(start);
      else next.add(start);
      return next;
    });

  if (!days.length) return null;
  return (
    <View className="mt-5 px-4">
      <SectionTitle title={`Delivery History (${orders.length})`} dot={colors.green[600]} />
      <View className="mt-3 gap-2.5">
        {days.map((day) => {
          const expanded = isOpen(day.start);
          const earned = day.orders.reduce((sum, order) => sum + order.payout, 0);
          return (
            <Card key={day.start} className="overflow-hidden">
              <Pressable
                onPress={() => toggle(day.start)}
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                accessibilityLabel={`${day.label}, ${day.orders.length} deliveries`}
                className="flex-row items-center gap-3 px-4 py-3.5 active:opacity-70"
              >
                <Ionicons
                  name={expanded ? "folder-open-outline" : "folder-outline"}
                  size={20}
                  color={colors.green[600]}
                />
                <View className="min-w-0 flex-1">
                  <Txt weight="bold">{day.label}</Txt>
                  <Txt size="tiny" tone="muted" className="mt-0.5">
                    {day.orders.length} {day.orders.length === 1 ? "delivery" : "deliveries"}
                    {earned > 0 ? ` · ${money(earned)} earned` : ""}
                  </Txt>
                </View>
                <Ionicons
                  name={expanded ? "chevron-up" : "chevron-down"}
                  size={18}
                  color={colors.ink.faint}
                />
              </Pressable>
              {expanded &&
                day.orders.map((order) => (
                  <OrderRow key={order.id} order={order} divided onPress={() => onOpen(order)} />
                ))}
            </Card>
          );
        })}
      </View>
    </View>
  );
}

export default function Orders() {
  const router = useRouter();
  const { orders, history, cancelled, counts, unread, run } = useStore();
  const [filter, setFilter] = React.useState<Filter>("all");
  const [query, setQuery] = React.useState("");

  const open = (order: Order) => router.push(`/order/${order.id}` as never);

  const matches = (order: Order) => {
    if (!query.trim()) return true;
    const needle = query.trim().toLowerCase();
    return (
      order.number.toLowerCase().includes(needle) ||
      order.restaurant.name.toLowerCase().includes(needle) ||
      order.customer.name.toLowerCase().includes(needle)
    );
  };

  const fresh = orders.filter((o) => o.stage === "offered").filter(matches);
  const active = orders.filter((o) => o.stage !== "offered").filter(matches);
  const done = history.filter(matches);
  const dropped = cancelled.filter(matches);

  const show = {
    new: filter === "all" || filter === "new",
    progress: filter === "all" || filter === "progress",
    completed: filter === "all" || filter === "completed",
    cancelled: filter === "all" || filter === "cancelled",
  };

  const nothing =
    (!show.new || fresh.length === 0) &&
    (!show.progress || active.length === 0) &&
    (!show.completed || done.length === 0) &&
    (!show.cancelled || dropped.length === 0);

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-surface-sunken">
      <ScrollView showsVerticalScrollIndicator={false} contentContainerClassName="pb-8">
        <AppBar title="Orders" trailing="bell"
          notifications={unread}
          onTrailing={() => router.push("/notifications")}
        />

        <View className="bg-surface pb-3">
          <PartnerCard card={false} />
        </View>

        {/*
          The order the deliveries are to be made in.
          Shown only when there is more than one to sequence - a single
          delivery needs no running order, and each customer has been told
          where they sit in this list, so it is not the rider's to reshuffle.
        */}
        {run && run.totalStops > 1 && (
          <View className="px-4 pt-3.5">
            <Card className="p-4">
              <View className="flex-row items-center gap-2">
                <Ionicons name="git-commit-outline" size={15} color={colors.ok.default} />
                <Txt weight="bold">Your run — {run.totalStops} deliveries</Txt>
              </View>

              <View className="mt-2.5 gap-1.5">
                {run.stops.map((stop) => (
                  <Pressable
                    key={stop.orderId}
                    onPress={() => router.push(`/order/${stop.orderId}` as never)}
                    className="flex-row items-center gap-2.5 rounded-tile bg-surface-sunken px-2.5 py-2 active:opacity-70"
                  >
                    <View
                      className={`h-5 w-5 items-center justify-center rounded-full ${
                        stop.position === 1 ? "bg-ok" : "bg-line-strong"
                      }`}
                    >
                      <Txt size="micro" weight="bold" tone="white">
                        {stop.position}
                      </Txt>
                    </View>
                    <Txt size="tiny" weight="semibold" className="flex-1">
                      {stop.orderNumber}
                    </Txt>
                    <Txt size="micro" tone={stop.position === 1 ? "ok" : "muted"}>
                      {stop.position === 1 ? "Deliver first" : `Stop ${stop.position}`}
                    </Txt>
                  </Pressable>
                ))}
              </View>
            </Card>
          </View>
        )}

        <View className="px-4 pt-3.5">
          <Card className="p-4">
            <Txt size="lg" weight="bold">
              My Orders
            </Txt>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerClassName="gap-2 pt-3"
            >
              <FilterChip
                label="All Orders"
                count={counts.all}
                active={filter === "all"}
                onPress={() => setFilter("all")}
              />
              <FilterChip
                label="New Orders"
                count={counts.New}
                tone="warn"
                active={filter === "new"}
                onPress={() => setFilter("new")}
              />
              <FilterChip
                label="In Progress"
                count={counts.progress}
                tone="info"
                active={filter === "progress"}
                onPress={() => setFilter("progress")}
              />
              <FilterChip
                label="Completed"
                count={counts.completed}
                tone="ok"
                active={filter === "completed"}
                onPress={() => setFilter("completed")}
              />
              <FilterChip
                label="Cancelled"
                count={counts.cancelled}
                tone="bad"
                active={filter === "cancelled"}
                onPress={() => setFilter("cancelled")}
              />
            </ScrollView>

            <View className="mt-3 flex-row gap-2">
              <SearchField
                placeholder="Search by Order ID, Restaurant or Customer"
                value={query}
                onChangeText={setQuery}
                className="flex-1"
              />
            </View>
          </Card>
        </View>

        {show.new && (
          <Group
            title="New Orders"
            count={fresh.length}
            dot={colors.orange.default}
            onViewAll={filter === "all" ? () => setFilter("new") : undefined}
          >
            <View className="gap-3">
              {fresh.map((order) => (
                <OrderCard key={order.id} order={order} onPress={() => open(order)} />
              ))}
            </View>
          </Group>
        )}

        {show.progress && (
          <Group
            title="In Progress"
            count={active.length}
            dot={colors.info.default}
            onViewAll={filter === "all" ? () => setFilter("progress") : undefined}
          >
            <Card className="overflow-hidden">
              {active.map((order, index) => (
                <OrderRow
                  key={order.id}
                  order={order}
                  divided={index > 0}
                  onPress={() => open(order)}
                />
              ))}
            </Card>
          </Group>
        )}

        {show.completed && <HistoryByDay orders={done} onOpen={open} />}

        {show.cancelled && (
          <Group
            title="Cancelled"
            count={dropped.length}
            dot={colors.bad.default}
            onViewAll={filter === "all" ? () => setFilter("cancelled") : undefined}
          >
            <Card className="overflow-hidden">
              {dropped.map((order, index) => (
                <OrderRow
                  key={order.id}
                  order={order}
                  divided={index > 0}
                  onPress={() => open(order)}
                />
              ))}
            </Card>
          </Group>
        )}

        {nothing && (
          <EmptyState
            icon="bag-handle-outline"
            title={filter === "cancelled" ? "No cancelled orders" : "Nothing here yet"}
            detail={
              filter === "cancelled"
                ? "Orders cancelled after you accepted them will appear here."
                : "Orders matching this filter will appear here."
            }
          />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
