import React from "react";
import { Pressable, ScrollView, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import { PageBar } from "@/components/screen-header";
import { OrderCard } from "@/components/order-card";
import { OptionList, SyncNote, usePullRefresh } from "@/components/sync";
import {
  EmptyState,
  IconPlate,
  SearchField,
  ToolButton,
  Txt,
  UnderlineTabs,
} from "@/components/ui";
import { currency, money } from "@/lib/format";
import { tints, type TintName } from "@/lib/theme";
import { useStore, type OrderStage, type VendorOrder } from "@/lib/store";

/**
 * Orders Management — a copy of the reference orders screen: the four status
 * counters, the search / filter / sort row, the stage tabs, the rail-marked
 * order cards, and the day's totals along the foot.
 */

type Tab = OrderStage | "all";

type PayFilter = "any" | "cod" | "online";
const PAY_FILTERS: { id: PayFilter; label: string }[] = [
  { id: "any", label: "Any payment" },
  { id: "cod", label: "Cash on delivery" },
  { id: "online", label: "Paid online" },
];

type DateFilter = "any" | "today" | "week";
const DATE_FILTERS: { id: DateFilter; label: string }[] = [
  { id: "any", label: "Any date" },
  { id: "today", label: "Today" },
  { id: "week", label: "Last 7 days" },
];

type SortKey = "newest" | "oldest" | "highest" | "lowest";
const SORTS: { id: SortKey; label: string }[] = [
  { id: "newest", label: "Newest first" },
  { id: "oldest", label: "Oldest first" },
  { id: "highest", label: "Amount, high to low" },
  { id: "lowest", label: "Amount, low to high" },
];
const placed = (order: VendorOrder) => new Date(order.placedAt).getTime();
const COMPARE: Record<SortKey, (a: VendorOrder, b: VendorOrder) => number> = {
  newest: (a, b) => placed(b) - placed(a),
  oldest: (a, b) => placed(a) - placed(b),
  highest: (a, b) => b.total - a.total,
  lowest: (a, b) => a.total - b.total,
};

/* ── Status counters ────────────────────────────────────────────────────── */

/**
 * One of the four counts across the top of Orders.
 *
 * They wrapped two by two, because each was told to take at least 46% of the
 * width. The client wants the four side by side, so the card stacks its icon
 * above its figure instead of beside it - four of the old shape at a quarter
 * of a phone's width would truncate every label.
 */
function StatusCard({
  icon,
  tint,
  count,
  label,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  tint: TintName;
  count: number;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Show ${label}, ${count}`}
      style={{ backgroundColor: tints[tint].bg }}
      className="flex-1 items-center rounded-card px-1.5 py-2.5 active:opacity-70"
    >
      <View className="items-center gap-1">
        <IconPlate icon={icon} tint={tint} size={30} background="#ffffff" />
        <View className="min-w-0 items-center">
          <Txt size="xl" weight="bold">
            {count}
          </Txt>
          <Txt size="micro" tone="soft" numberOfLines={2} className="text-center">
            {label}
          </Txt>
        </View>
      </View>
    </Pressable>
  );
}

/* ── Day totals ─────────────────────────────────────────────────────────── */

function MiniStat({
  label,
  value,
  yesterday,
  icon,
  tint,
}: {
  label: string;
  value: string;
  /** The same figure for yesterday, so today has something to be read against. */
  yesterday: string;
  icon: keyof typeof Ionicons.glyphMap;
  tint: TintName;
}) {
  return (
    <View
      style={{ backgroundColor: tints[tint].bg }}
      className="min-w-[46%] flex-1 rounded-card p-3"
    >
      <View className="flex-row items-center justify-between gap-2">
        <Txt size="tiny" tone="muted" numberOfLines={1} className="flex-1">
          {label}
        </Txt>
        <Ionicons name={icon} size={14} color={tints[tint].fg} />
      </View>
      <Txt size="xl" weight="bold" className="mt-1" numberOfLines={1}>
        {value}
      </Txt>
      <Txt size="micro" tone="muted" className="mt-0.5" numberOfLines={1}>
        Yesterday {yesterday}
      </Txt>
    </View>
  );
}

/* ── Screen ─────────────────────────────────────────────────────────────── */

export default function VendorOrders() {
  const { orders, notifications, today } = useStore();
  const [tab, setTab] = React.useState<Tab>("all");
  const [query, setQuery] = React.useState("");
  const [pay, setPay] = React.useState<PayFilter>("any");
  const [when, setWhen] = React.useState<DateFilter>("any");
  const [sort, setSort] = React.useState<SortKey>("newest");
  const [open, setOpen] = React.useState<"filter" | "sort" | null>(null);
  const pull = usePullRefresh();

  const filters = Number(pay !== "any") + Number(when !== "any");
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  if (when === "week") from.setDate(from.getDate() - 6);

  const countFor = (id: Tab) =>
    id === "all" ? orders.length : orders.filter((o) => o.stage === id).length;

  const term = query.trim().toLowerCase();
  const visible = orders
    .filter((o) => (tab === "all" ? true : o.stage === tab))
    .filter((o) =>
      term
        ? o.reference.toLowerCase().includes(term) ||
          o.customer.toLowerCase().includes(term) ||
          o.lines.some((line) => line.name.toLowerCase().includes(term))
        : true
    )
    .filter((o) => pay === "any" || (pay === "cod") === (o.payment === "COD"))
    .filter((o) => when === "any" || placed(o) >= from.getTime())
    .sort(COMPARE[sort]);

  const cancelled = countFor("cancelled");

  const tabs: { id: Tab; label: string }[] = [
    { id: "all", label: `All Orders (${countFor("all")})` },
    { id: "new", label: `New (${countFor("new")})` },
    { id: "preparing", label: `Preparing (${countFor("preparing")})` },
    { id: "ready", label: `Ready (${countFor("ready")})` },
    { id: "picked", label: `Out for Delivery (${countFor("picked")})` },
    // Delivered was missing, so a completed order fell out of every tab but
    // "All" and the vendor had no list of what they had finished.
    { id: "delivered", label: `Delivered (${countFor("delivered")})` },
    { id: "cancelled", label: `Cancelled (${cancelled})` },
  ];

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-surface-sunken">
      {/* The reference fits the title, the bell and "New Order" on one line on
          its wide canvas. At phone width that truncates the title, so the
          action drops to its own row — the same shape the Menu screen uses. */}
      <View className="border-b border-line bg-surface">
        <PageBar
          title="Orders Management"
          subtitle="Manage and track all restaurant orders"
          notifications={notifications}
        />
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerClassName="pb-6"
        refreshControl={pull}
      >
        <SyncNote />
        <View className="flex-row gap-2 px-4 pt-3">
          <StatusCard
            icon="bag-handle-outline"
            tint="green"
            count={countFor("new")}
            label="New Orders"
            onPress={() => setTab("new")}
          />
          <StatusCard
            icon="flame-outline"
            tint="amber"
            count={countFor("preparing")}
            label="Preparing"
            onPress={() => setTab("preparing")}
          />
          <StatusCard
            icon="checkmark-circle-outline"
            tint="blue"
            count={countFor("ready")}
            label="Ready"
            onPress={() => setTab("ready")}
          />
          <StatusCard
            icon="bicycle-outline"
            tint="violet"
            count={countFor("picked")}
            label="Out for Delivery"
            onPress={() => setTab("picked")}
          />
        </View>

        <View className="flex-row gap-2.5 px-4 pt-3">
          <SearchField
            placeholder="Search orders"
            value={query}
            onChangeText={setQuery}
            className="flex-1"
          />
          <ToolButton
            label={filters ? `Filter (${filters})` : "Filter"}
            icon="options-outline"
            onPress={() => setOpen((current) => (current === "filter" ? null : "filter"))}
          />
          <ToolButton
            label="Sort"
            icon="swap-vertical-outline"
            onPress={() => setOpen((current) => (current === "sort" ? null : "sort"))}
          />
        </View>

        {open === "filter" && (
          <View className="mx-4 mt-2 gap-2">
            <OptionList title="PAYMENT" options={PAY_FILTERS} value={pay} onChange={setPay} />
            <OptionList title="DATE" options={DATE_FILTERS} value={when} onChange={setWhen} />
          </View>
        )}
        {open === "sort" && (
          <OptionList
            options={SORTS}
            value={sort}
            onChange={(next) => {
              setSort(next);
              setOpen(null);
            }}
            className="mx-4 mt-2"
          />
        )}

        <UnderlineTabs tabs={tabs} value={tab} onChange={setTab} className="mt-3 bg-surface" />

        <View className="gap-3 px-4 pt-3">
          {visible.length === 0 ? (
            <EmptyState
              icon="receipt-outline"
              title="Nothing here"
              detail={
                filters
                  ? "No orders match these filters."
                  : "No orders match this stage or search right now."
              }
              action={filters ? "Clear filters" : undefined}
              onAction={() => {
                setPay("any");
                setWhen("any");
              }}
            />
          ) : (
            visible.map((order) => <OrderCard key={order.id} order={order} />)
          )}
        </View>

        <View className="flex-row flex-wrap gap-2.5 px-4 pt-4">
          <MiniStat
            label="Today's Sales"
            value={money(today.earnings)}
            yesterday={money(today.yesterday.earnings)}
            icon="cash-outline"
            tint="green"
          />
          <MiniStat
            label="Average Order Value"
            value={currency(today.averageOrder)}
            yesterday={currency(today.yesterday.averageOrder)}
            icon="stats-chart-outline"
            tint="blue"
          />
          <MiniStat
            label="Today's Orders"
            value={String(today.orders)}
            yesterday={String(today.yesterday.orders)}
            icon="bag-handle-outline"
            tint="violet"
          />
          <MiniStat
            label="Cancelled Today"
            value={`${today.cancelRate.toFixed(0)}%`}
            yesterday={`${today.yesterday.cancelRate.toFixed(0)}%`}
            icon="close-circle-outline"
            tint="red"
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
