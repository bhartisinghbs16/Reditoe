import React from "react";
import { Linking, Pressable, ScrollView, View } from "react-native";
import { Alert } from "@/lib/alert";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaView } from "react-native-safe-area-context";
import { IndigoHeader } from "@/components/screen-header";
import { PaymentStatements } from "@/components/payment-statements";
import { AreaChart } from "@/components/chart";
import { SyncNote, usePullRefresh } from "@/components/sync";
import {
  ActionLink,
  Badge,
  Button,
  Card,
  Divider,
  Panel,
  PromoBanner,
  SelectButton,
  StatTile,
  Txt,
  colors,
} from "@/components/ui";
import { money } from "@/lib/format";
import { useStore, type Payments } from "@/lib/store";
import { api } from "@/lib/api";

/** The smallest payout the server will raise. */
const MIN_PAYOUT = 100;

/**
 * Payments — a copy of the reference earnings screen. Indigo header carrying
 * the wallet balance, a today's-earnings panel overlapping it, the four
 * balance tiles, the week chart beside its breakup, then the transactions
 * ledger.
 */

/** The ranges the payout list can be narrowed to. */
type PeriodKey = "7d" | "30d" | "90d" | "all";

const DAY = 24 * 60 * 60 * 1000;
const PERIODS: Record<PeriodKey, { label: string; since: () => number | null }> = {
  "7d": { label: "Last 7 days", since: () => Date.now() - 7 * DAY },
  "30d": { label: "Last 30 days", since: () => Date.now() - 30 * DAY },
  "90d": { label: "Last 90 days", since: () => Date.now() - 90 * DAY },
  all: { label: "All time", since: () => null },
};

/**
 * The statement PDF covers a bounded date range, and "All time" has no start,
 * so it is the longest the server will produce - the last 365 days. Dates are
 * India dates, which is what the server reads them as.
 */
const IST_OFFSET = 5.5 * 60 * 60 * 1000;
const indiaDate = (ms: number) => new Date(ms + IST_OFFSET).toISOString().slice(0, 10);
const statementRange = (key: PeriodKey) => {
  const now = Date.now();
  const since = PERIODS[key].since() ?? now - 365 * DAY;
  return { from: indiaDate(since), to: indiaDate(now) };
};

/**
 * Opens the earnings & payout statement PDF for a period. The server hands back
 * a link that works for ten minutes, which the phone's own PDF viewer opens -
 * the same way a customer opens an invoice.
 */
async function openStatementFor(period: PeriodKey) {
  try {
    const { from, to } = statementRange(period);
    const link = await api.get<{ url: string }>(`/vendor/statement-link?from=${from}&to=${to}`);
    await Linking.openURL(link.url);
  } catch (error) {
    Alert.alert(
      "Couldn't open the statement",
      error instanceof Error ? error.message : "Please try again."
    );
  }
}

type Tab = "transactions" | "history" | "requests";

const TABS: { id: Tab; label: string }[] = [
  { id: "transactions", label: "Transactions" },
  { id: "history", label: "Payout History" },
  { id: "requests", label: "Payout Requests" },
];

const STATUS_TONE = {
  Completed: "ok",
  Paid: "ok",
  Processing: "info",
  Pending: "warn",
  Rejected: "bad",
} as const;

/** The balance shown in the header. It was pressable with no handler. */
function WalletChip({ balance }: { balance: number }) {
  return (
    <View className="flex-row items-center gap-2">
      <Ionicons name="wallet-outline" size={22} color="#ffffff" />
      <View className="items-end">
        <Txt size="micro" className="text-white/75">
          Wallet Balance
        </Txt>
        <Txt size="sm" weight="bold" style={{ color: "#4ade80" }}>
          {money(balance)}
        </Txt>
      </View>
    </View>
  );
}

/**
 * Ask for the available balance to be paid out.
 *
 * The amount is the balance the server says is available - not a figure typed
 * here - and the server checks it again. Asked before it is sent: it moves
 * money, and one tap used to be enough.
 */
function useRequestPayout() {
  const { payments, refresh } = useStore();
  const [requesting, setRequesting] = React.useState(false);

  const send = async (amount: number) => {
    setRequesting(true);
    try {
      await api.post("/vendor/withdrawals", { amount });
      await refresh();
      Alert.alert("Payout requested", `A payout of ${money(amount)} has been requested.`);
    } catch (error) {
      Alert.alert(
        "Could not request the payout",
        error instanceof Error ? error.message : "Please try again."
      );
    } finally {
      setRequesting(false);
    }
  };

  const request = () => {
    if (requesting) return;
    const amount = Math.floor(payments.availableBalance || 0);
    if (amount < MIN_PAYOUT) {
      Alert.alert(
        "Not enough to pay out yet",
        `You can ask for a payout once ${money(MIN_PAYOUT)} or more is settled and available.`
      );
      return;
    }
    Alert.alert(
      "Request a payout?",
      payments.bank
        ? `${money(amount)} will be sent to ${payments.bank.name}, ${payments.bank.account}.`
        : `${money(amount)} will be sent to the bank account on file.`,
      [
        { text: "Not now", style: "cancel" },
        { text: "Request payout", onPress: () => void send(amount) },
      ]
    );
  };

  return { requesting, request };
}

type Payout = ReturnType<typeof useRequestPayout>;

function TodayCard({ payout }: { payout: Payout }) {
  const router = useRouter();
  const { payments } = useStore();

  return (
    <Card className="mx-4 -mt-8 p-4" raised>
      <Txt size="tiny" tone="muted">
        Delivered Today
      </Txt>
      <Txt size="3xl" weight="bold" className="mt-0.5">
        {money(payments.today.earnings)}
      </Txt>

      <View className="mt-1.5 flex-row items-center gap-2">
        <Ionicons name="bag-handle-outline" size={13} color={colors.ink.muted} />
        <Txt size="tiny" tone="muted">
          {payments.today.orders} Orders
        </Txt>
        <Txt size="tiny" tone="faint">
          •
        </Txt>
        <Ionicons name="cube-outline" size={13} color={colors.ink.muted} />
        <Txt size="tiny" tone="muted">
          {payments.today.items} Items
        </Txt>
      </View>

      {/*
        Both buttons did nothing. There has been a withdrawal API all along -
        the app simply never called it.
      */}
      {/*
        Only the one button. "Payouts" led nowhere and had nothing to lead to -
        the payout requests are a tab on this same screen, just below.
      */}
      <View className="mt-3">
        <Button
          label={payout.requesting ? "Requesting…" : "Request Payout"}
          icon="business-outline"
          accent="indigo"
          loading={payout.requesting}
          disabled={payout.requesting}
          onPress={payout.request}
        />
      </View>

      <Divider className="my-3" />

      <Pressable
        onPress={() => router.push("/bank-details")}
        accessibilityLabel="Payout account"
        className="flex-row items-center gap-2 active:opacity-70"
      >
        <Ionicons name="card-outline" size={16} color={colors.indigo[600]} />
        <View className="min-w-0 flex-1">
          <Txt size="tiny" tone="muted">
            Payouts go to
          </Txt>
          <Txt size="sm" weight="bold" tone="indigo" numberOfLines={1}>
            {payments.bank
              ? `${payments.bank.name} · ${payments.bank.account}`
              : "No bank account on file"}
          </Txt>
        </View>
        <Ionicons name="chevron-forward" size={16} color={colors.ink.faint} />
      </Pressable>
    </Card>
  );
}

function BalanceTiles({ payout }: { payout: Payout }) {
  const { payments } = useStore();

  return (
    <View className="mt-3 flex-row flex-wrap gap-2.5 px-4">
      <Pressable
        onPress={payout.request}
        accessibilityRole="button"
        accessibilityLabel="Withdraw the available balance"
        className="min-w-[46%] flex-1 active:opacity-70"
      >
        <StatTile
          icon="wallet-outline"
          tint="violet"
          label="Available Balance"
          value={money(payments.availableBalance)}
          footnote="Withdraw Now ›"
          footnoteTone="indigo"
          filled
          className="flex-1"
        />
      </Pressable>
      {/* Week and month come from the sales endpoint, so they are gross.
          Total is what the payout system recognises as the vendor's own,
          net of commission — labelling both "Earnings" would misread. */}
      <StatTile
        icon="albums-outline"
        tint="green"
        label="Last 7 Days Sales"
        value={money(payments.week.earnings)}
        footnote={`${payments.week.orders} Orders`}
        filled
        className="min-w-[46%] flex-1"
      />
      <StatTile
        icon="calendar-outline"
        tint="amber"
        label="This Month Sales"
        value={money(payments.month.earnings)}
        footnote={`${payments.month.orders} Orders`}
        filled
        className="min-w-[46%] flex-1"
      />
      <StatTile
        icon="stats-chart-outline"
        tint="blue"
        label="Your Earnings"
        value={money(payments.lifetime)}
        footnote="Net of commission"
        filled
        className="min-w-[46%] flex-1"
      />
    </View>
  );
}

function Breakup() {
  const { payments } = useStore();

  return (
    <Panel title="Settlement" subtitle="From the payout ledger" accent="indigo" className="mx-4 mt-3">
      <View className="px-4 pb-4">
        {payments.breakup.map((row) => (
          <View key={row.label} className="flex-row items-center justify-between py-1.5">
            <Txt size="sm" tone="soft" className="flex-1" numberOfLines={1}>
              {row.label}
            </Txt>
            <Txt size="sm" weight="medium" tone={row.value < 0 ? "bad" : "default"}>
              {row.value < 0 ? "- " : ""}
              {money(Math.abs(row.value))}
            </Txt>
          </View>
        ))}

        <View className="mt-2 flex-row items-center justify-between rounded-tile bg-ok-soft px-3 py-3">
          <Txt size="sm" weight="semibold" tone="ok">
            {payments.netLabel}
          </Txt>
          <Txt size="lg" weight="bold" tone="ok">
            {money(payments.net)}
          </Txt>
        </View>
      </View>
    </Panel>
  );
}

/** How many rows are drawn before asking for more. */
const PAGE = 20;

function LedgerRow({ entry }: { entry: Payments["transactions"][number] }) {
  const outgoing = entry.amount < 0;
  return (
    <View className="flex-row items-center gap-3 border-t border-line px-3.5 py-3">
      <View className="min-w-0 flex-1">
        <Txt size="sm" weight="bold" numberOfLines={1}>
          {entry.ref}
        </Txt>
        <Txt size="micro" tone="muted" numberOfLines={1}>
          {entry.type} • {entry.sub}
        </Txt>
        <Txt size="micro" tone="faint" numberOfLines={1}>
          {entry.at.replace("\n", ", ")}
        </Txt>
        {entry.detail && (
          <Txt size="micro" tone={entry.status === "Rejected" ? "bad" : "muted"}>
            {entry.detail}
          </Txt>
        )}
      </View>
      <View className="items-end gap-1">
        <Txt size="sm" weight="bold" tone={outgoing ? "bad" : "default"}>
          {outgoing ? "- " : ""}
          {money(Math.abs(entry.amount))}
        </Txt>
        <Badge label={entry.status} tone={STATUS_TONE[entry.status]} />
      </View>
    </View>
  );
}

function Ledger() {
  const { payments } = useStore();
  const [tab, setTab] = React.useState<Tab>("transactions");
  const [period, setPeriod] = React.useState<PeriodKey>("30d");
  const [kind, setKind] = React.useState<string>("all");
  const [pickerOpen, setPickerOpen] = React.useState<null | "period" | "kind">(null);
  const [opening, setOpening] = React.useState(false);
  const [limit, setLimit] = React.useState(PAGE);
  React.useEffect(() => setLimit(PAGE), [tab, period, kind]);

  const openStatement = async () => {
    setOpening(true);
    await openStatementFor(period);
    setOpening(false);
  };

  /** The types actually present, so the picker offers nothing that is absent. */
  const kinds = React.useMemo(
    () => ["all", ...Array.from(new Set(payments.transactions.map((entry) => entry.type)))],
    [payments.transactions]
  );

  const shown = React.useMemo(() => {
    const since = PERIODS[period].since();
    return payments.transactions.filter((entry) => {
      // History is what has been paid; Requests is what has been asked for.
      if (tab === "history" && (entry.type !== "Payout" || entry.status !== "Paid")) return false;
      if (tab === "requests" && (entry.type !== "Payout" || entry.status === "Paid")) return false;
      if (tab === "transactions" && kind !== "all" && entry.type !== kind) return false;
      return !since || entry.when >= since;
    });
  }, [payments.transactions, period, kind, tab]);

  return (
    <Card className="mx-4 mt-3 overflow-hidden">
      {/* Tabs */}
      <View className="flex-row border-b border-line">
        {TABS.map((entry) => {
          const active = entry.id === tab;
          return (
            <Pressable
              key={entry.id}
              onPress={() => setTab(entry.id)}
              style={{ borderBottomColor: active ? colors.indigo[600] : "transparent" }}
              className="flex-1 items-center border-b-2 px-2 pb-2.5 pt-3 active:opacity-70"
            >
              <Txt
                size="tiny"
                weight={active ? "semibold" : "medium"}
                tone={active ? "indigo" : "muted"}
                numberOfLines={1}
              >
                {entry.label}
              </Txt>
            </Pressable>
          );
        })}
      </View>

      {/*
        The date range read "13 May - 19 May 2024" whatever the date was, and
        neither it nor the type selector nor the Filter button did anything -
        the list was always everything the API returned. The Filter button is
        gone; these two are the filter, and they work.
      */}
      <View className="flex-row gap-2 p-3">
        <SelectButton
          label={PERIODS[period].label}
          icon="calendar-outline"
          className="flex-[1.4]"
          onPress={() => setPickerOpen((open) => (open === "period" ? null : "period"))}
        />
        {tab === "transactions" && (
          <SelectButton
            label={kind === "all" ? "All Types" : kind}
            className="flex-1"
            onPress={() => setPickerOpen((open) => (open === "kind" ? null : "kind"))}
          />
        )}
      </View>

      <Pressable
        onPress={openStatement}
        disabled={opening}
        className="mx-3 mb-3 flex-row items-center gap-2 rounded-card border border-line px-3 py-2.5 active:opacity-70"
      >
        <Ionicons name="document-text-outline" size={16} color={colors.indigo[600]} />
        <Txt size="tiny" weight="semibold" tone="indigo" className="flex-1">
          {opening ? "Preparing statement…" : `Download earnings statement · ${PERIODS[period].label}`}
        </Txt>
        <Ionicons name="download-outline" size={16} color={colors.indigo[600]} />
      </Pressable>

      {pickerOpen === "period" && (
        <View className="mx-3 mb-2 overflow-hidden rounded-card border border-line">
          {(Object.keys(PERIODS) as PeriodKey[]).map((key, index) => (
            <Pressable
              key={key}
              onPress={() => {
                setPeriod(key);
                setPickerOpen(null);
              }}
              className={`flex-row items-center justify-between px-3 py-2.5 active:opacity-70 ${
                index > 0 ? "border-t border-line" : ""
              }`}
            >
              <Txt size="sm" weight={period === key ? "bold" : "regular"}>
                {PERIODS[key].label}
              </Txt>
              {period === key && (
                <Ionicons name="checkmark" size={16} color={colors.brand[600]} />
              )}
            </Pressable>
          ))}
        </View>
      )}

      {pickerOpen === "kind" && tab === "transactions" && (
        <View className="mx-3 mb-2 overflow-hidden rounded-card border border-line">
          {kinds.map((option, index) => (
            <Pressable
              key={option}
              onPress={() => {
                setKind(option);
                setPickerOpen(null);
              }}
              className={`flex-row items-center justify-between px-3 py-2.5 active:opacity-70 ${
                index > 0 ? "border-t border-line" : ""
              }`}
            >
              <Txt size="sm" weight={kind === option ? "bold" : "regular"}>
                {option === "all" ? "All Types" : option}
              </Txt>
              {kind === option && (
                <Ionicons name="checkmark" size={16} color={colors.brand[600]} />
              )}
            </Pressable>
          ))}
        </View>
      )}

      {shown.length === 0 ? (
        <View className="items-center gap-1 border-t border-line px-6 py-10">
          <Ionicons name="time-outline" size={26} color={colors.ink.faint} />
          <Txt weight="semibold" className="mt-1">
            Nothing in this period
          </Txt>
          <Txt size="tiny" tone="muted" className="text-center">
            {tab === "history"
              ? "Payouts that have reached your bank are listed here."
              : tab === "requests"
                ? "Payouts you have asked for, and any that were refused, are listed here."
                : "Delivered orders and payouts are listed here."}
          </Txt>
        </View>
      ) : (
        shown.slice(0, limit).map((entry) => <LedgerRow key={entry.id} entry={entry} />)
      )}

      {shown.length > limit && (
        <Pressable
          onPress={() => setLimit((current) => current + PAGE)}
          accessibilityRole="button"
          className="items-center border-t border-line py-3 active:opacity-70"
        >
          <Txt size="sm" weight="semibold" tone="indigo">
            Show more ({shown.length - limit})
          </Txt>
        </Pressable>
      )}
    </Card>
  );
}

export default function VendorPayments() {
  const { payments } = useStore();
  const pull = usePullRefresh();
  const payout = useRequestPayout();

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-indigo-900">
      <StatusBar style="light" />
      <ScrollView
        className="flex-1 bg-surface-sunken"
        showsVerticalScrollIndicator={false}
        contentContainerClassName="pb-6"
        refreshControl={pull}
      >
        <IndigoHeader
          title="Payments"
          subtitle="Track earnings and manage payouts"
          leading="menu"
          right={<WalletChip balance={payments.walletBalance} />}
          overlap={26}
        />

        <TodayCard payout={payout} />
        <SyncNote />
        <BalanceTiles payout={payout} />
        <PaymentStatements />

        <Panel
          title="Earnings Overview"
          accent="indigo"
          right={<Badge label="Last 7 Days" tone="info" />}
          className="mx-4 mt-3"
        >
          <View className="px-4 pb-4">
            <Txt size="2xl" weight="bold">
              {money(payments.week.earnings)}
            </Txt>
            <View className="mt-3">
              <AreaChart data={payments.weekSeries} />
            </View>
            <View className="mt-3 items-center">
              <ActionLink
                label="Download 7-day report"
                accent="indigo"
                onPress={() => void openStatementFor("7d")}
              />
            </View>
          </View>
        </Panel>

        <Breakup />
        <Ledger />

        <PromoBanner
          title="Grow Your Earnings!"
          detail="Keep your menu updated and get more orders."
          action="Tips"
          onAction={() =>
            Alert.alert("Ways to earn more", [
              "Keep every dish's availability up to date.",
              "Accept orders quickly - slow acceptance loses customers.",
              "Add photos and descriptions to your best sellers.",
              "Run an offer on quiet days.",
            ].join("\n\n")
            )
          }
          accent="indigo"
          icon="trending-up"
          className="mx-4 mt-3"
        />
      </ScrollView>
    </SafeAreaView>
  );
}
