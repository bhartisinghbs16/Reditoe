"use client";

import * as React from "react";
import Link from "next/link";
import { CircleCheck, Clock, Eye, IndianRupee, Wallet } from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { MiniMetricCard } from "@/components/dashboard/metric-card";
import { DataTable, TablePagination, type Column } from "@/components/common/data-table";
import { IdentityCell } from "@/components/common/cells";
import { StatusBadge, type Tone } from "@/components/common/status-badge";
import { FilterBar, FilterSelect, SearchField } from "@/components/common/filter-bar";
import { PayoutDrawer } from "@/components/partners/payout-drawer";
import { Button } from "@/components/ui/button";
import { ExportButton } from "@/components/common/export-button";
import { useRidersFinance, type PartnerFinance } from "@/lib/queries";
import { useListState } from "@/lib/use-list-state";
import {
  currency,
  currencyCompact,
  date as formatDate,
  number as formatNumber,
  phone as formatPhone,
  shortId,
} from "@/lib/format";

/**
 * What every delivery partner has earned, been paid and still holds.
 *
 * Read from the delivery and withdrawal records themselves, so the figures
 * here, on a partner's own page and in their app are the same ones.
 */

const STATUS_OPTIONS = [
  { value: "requested", label: "Asked for a payout" },
  { value: "balance", label: "Has a balance" },
  { value: "settled", label: "Nothing owed" },
  { value: "blocked", label: "Blocked" },
];

const PAYOUT_STATUS: Record<PartnerFinance["payoutStatus"], { label: string; tone: Tone }> = {
  requested: { label: "Asked for a payout", tone: "warning" },
  balance: { label: "Has a balance", tone: "info" },
  settled: { label: "Nothing owed", tone: "neutral" },
  blocked: { label: "Blocked", tone: "danger" },
};

const reference = (row: PartnerFinance) => row.riderId ?? shortId(row._id, "RDTP");

export default function PartnerPayoutsPage() {
  const list = useListState({ payoutStatus: "" }, 25);
  const finance = useRidersFinance(list.params);
  const [openId, setOpenId] = React.useState<string | null>(null);

  const rows = finance.data?.items ?? [];
  const totals = finance.data?.totals;
  const money = (value?: number) => (totals ? currencyCompact(value ?? 0) : "—");

  const amount = (value: number) => <span className="tabular-nums">{currency(value, true)}</span>;

  const columns: Column<PartnerFinance>[] = [
    {
      id: "partner",
      header: "Partner",
      cell: (row) => (
        <IdentityCell name={row.name} secondary={formatPhone(row.phone)} image={row.image ?? undefined} />
      ),
    },
    {
      id: "partnerId",
      header: "Partner ID",
      hideBelow: "xl",
      cell: (row) => <span className="text-[0.8125rem]">{reference(row)}</span>,
    },
    {
      id: "deliveries",
      header: "Deliveries",
      align: "right",
      hideBelow: "lg",
      cell: (row) => <span className="tabular-nums">{formatNumber(row.deliveries)}</span>,
    },
    {
      id: "fees",
      header: "Delivery fees",
      align: "right",
      hideBelow: "lg",
      cell: (row) => amount(row.deliveryFees),
    },
    {
      id: "incentives",
      header: "Incentives",
      align: "right",
      hideBelow: "xl",
      cell: (row) => amount(row.incentives),
    },
    {
      id: "penalties",
      header: "Penalties",
      align: "right",
      hideBelow: "xl",
      cell: (row) =>
        row.penalties > 0 ? (
          <span className="tabular-nums text-danger-foreground">−{currency(row.penalties, true)}</span>
        ) : (
          amount(0)
        ),
    },
    { id: "earned", header: "Earned", align: "right", cell: (row) => amount(row.earned) },
    { id: "paid", header: "Paid out", align: "right", hideBelow: "md", cell: (row) => amount(row.paidOut) },
    {
      id: "wallet",
      header: "In wallet",
      align: "right",
      cell: (row) => <span className="font-medium tabular-nums">{currency(row.inWallet, true)}</span>,
    },
    {
      id: "status",
      header: "Payout",
      cell: (row) => (
        <div>
          <StatusBadge {...PAYOUT_STATUS[row.payoutStatus]} />
          {row.awaiting > 0 && (
            <p className="mt-1 text-xs text-muted-foreground">{currency(row.awaiting)} waiting</p>
          )}
        </div>
      ),
    },
    {
      id: "date",
      header: "Last paid",
      hideBelow: "xl",
      cell: (row) => (row.lastPaidAt ? formatDate(row.lastPaidAt) : "—"),
    },
    {
      id: "actions",
      header: "Action",
      align: "right",
      cell: (row) => (
        <Button
          variant="outline"
          size="icon-sm"
          aria-label={`Payout details for ${row.name}`}
          onClick={(event) => {
            event.stopPropagation();
            setOpenId(row._id);
          }}
        >
          <Eye className="size-3.5" />
        </Button>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Partner earnings"
        description="What each delivery partner has earned, been paid and still holds."
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Delivery Partners", href: "/partners" },
          { label: "Earnings" },
        ]}
        actions={
          <>
            <Button asChild variant="outline" size="lg">
              <Link href="/partners/withdrawals">
                <Wallet className="size-4" />
                Withdrawal requests
              </Link>
            </Button>
            <ExportButton<PartnerFinance>
              path="/admin/riders/finance"
              listKey="partners"
              filename="reditoe-partner-earnings"
              query={list.params}
              columns={[
                { header: "Partner", value: (r) => r.name },
                { header: "Phone", value: (r) => r.phone },
                { header: "Partner ID", value: reference },
                { header: "City", value: (r) => r.city ?? "" },
                { header: "Deliveries", value: (r) => r.deliveries },
                { header: "Delivery fees", value: (r) => r.deliveryFees },
                { header: "Incentives", value: (r) => r.incentives },
                { header: "Penalties", value: (r) => r.penalties },
                { header: "Earned", value: (r) => r.earned },
                { header: "Paid out", value: (r) => r.paidOut },
                { header: "In wallet", value: (r) => r.inWallet },
                { header: "Waiting for approval", value: (r) => r.awaiting },
                { header: "Last paid", value: (r) => r.lastPaidAt ?? "" },
              ]}
            />
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MiniMetricCard
          label="Earned"
          value={money(totals?.earned)}
          hint={`By ${formatNumber(finance.data?.total)} partners`}
          icon={IndianRupee}
          tone="purple"
        />
        <MiniMetricCard
          label="Paid out"
          value={money(totals?.paidOut)}
          hint="Withdrawals already sent"
          icon={CircleCheck}
          tone="green"
        />
        <MiniMetricCard
          label="Asked for"
          value={money(totals?.awaiting)}
          hint="Withdrawals waiting on you"
          icon={Clock}
          tone="amber"
        />
        <MiniMetricCard
          label="In partner wallets"
          value={money(totals?.inWallet)}
          hint="Not asked for yet"
          icon={Wallet}
          tone="blue"
        />
      </div>

      <div className="mt-3">
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(row) => row._id}
          loading={finance.isPending}
          error={finance.error}
          onRetry={() => finance.refetch()}
          onRowClick={(row) => setOpenId(row._id)}
          emptyTitle="No partners match these filters"
          emptyDescription="Earnings appear here once deliveries are completed."
          toolbar={
            <FilterBar onReset={list.reset}>
              <SearchField
                value={list.search}
                onChange={list.setSearch}
                placeholder="Search by name, phone or partner ID…"
              />
              <FilterSelect
                value={list.filters.payoutStatus ?? ""}
                onChange={(value) => list.setFilter("payoutStatus", value)}
                options={STATUS_OPTIONS}
                placeholder="All payouts"
                allLabel="All payouts"
              />
            </FilterBar>
          }
        />

        <div className="surface mt-3">
          <TablePagination
            page={list.page}
            pageSize={list.limit}
            total={finance.data?.total ?? 0}
            onPageChange={list.setPage}
            onPageSizeChange={list.setLimit}
            className="border-t-0"
          />
        </div>
      </div>

      <PayoutDrawer
        partner={rows.find((row) => row._id === openId) ?? null}
        onClose={() => setOpenId(null)}
      />
    </>
  );
}
