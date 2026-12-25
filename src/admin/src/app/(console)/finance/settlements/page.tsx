"use client";

import * as React from "react";
import { CircleCheck, Clock, Plus, Scale } from "lucide-react";
import { toast } from "sonner";
import { ResourceListPage } from "@/components/common/resource-page";
import { StatCard, StatGrid } from "@/components/common/stat-card";
import { IdentityCell, StackedCell } from "@/components/common/cells";
import { StatusBadge } from "@/components/common/status-badge";
import { FilterSelect, SearchField } from "@/components/common/filter-bar";
import type { Column } from "@/components/common/data-table";
import { Button } from "@/components/ui/button";
import { ExportButton } from "@/components/common/export-button";
import { ConfirmDialog, type ConfirmRequest } from "@/components/common/confirm-dialog";
import { CreateDialog } from "@/components/common/create-dialog";
import { useAdminAction, useRestaurants, useSettlements } from "@/lib/queries";
import { useListState } from "@/lib/use-list-state";
import { currency, date as formatDate, number as formatNumber } from "@/lib/format";
import { refDoc } from "@/lib/types";
import type { Payout, Restaurant } from "@/lib/types";

const STATUS_OPTIONS = [
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved, not paid yet" },
  { value: "paid", label: "Paid" },
  { value: "failed", label: "Rejected" },
];

/** The API stores a paid-out settlement as "paid". */
const isSettled = (status?: string) => ["paid", "settled"].includes((status ?? "").toLowerCase());

export default function SettlementsPage() {
  const list = useListState({ status: "" });
  const settlements = useSettlements(list.params);
  const restaurants = useRestaurants({ page: 1, limit: 100 });
  const act = useAdminAction(["settlements", "payouts", "vendor-withdrawals"]);
  const [creating, setCreating] = React.useState(false);
  const [confirming, setConfirming] = React.useState<ConfirmRequest | null>(null);
  const [rejecting, setRejecting] = React.useState<Payout | null>(null);
  const [paying, setPaying] = React.useState<Payout | null>(null);
  const nameOf = (row?: Payout | null) => refDoc<Restaurant>(row?.restaurantId)?.name ?? "this restaurant";

  const columns: Column<Payout>[] = [
    {
      id: "vendor",
      header: "Vendor",
      cell: (settlement) => {
        const restaurant = refDoc<Restaurant>(settlement.restaurantId);
        return (
          <IdentityCell
            square
            name={restaurant?.name ?? "—"}
            secondary={restaurant?.address?.city}
            image={restaurant?.image}
          />
        );
      },
    },
    {
      id: "cycle",
      header: "Cycle",
      hideBelow: "md",
      cell: (settlement) => (
        <StackedCell
          primary={formatDate(settlement.periodStart)}
          secondary={`to ${formatDate(settlement.periodEnd)}`}
        />
      ),
    },
    {
      id: "reference",
      header: "Reference",
      hideBelow: "xl",
      cell: (settlement) =>
        settlement.reference ?? settlement._id.slice(-10).toUpperCase(),
    },
    {
      id: "gross",
      header: "Gross",
      align: "right",
      hideBelow: "lg",
      cell: (settlement) => (
        <span className="tabular-nums">{currency(settlement.amount)}</span>
      ),
    },
    {
      id: "net",
      header: "Net payable",
      align: "right",
      cell: (settlement) => (
        <span className="font-medium tabular-nums">
          {currency(settlement.netAmount ?? settlement.amount)}
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (settlement) => (
        <div>
          <StatusBadge
            status={settlement.status}
            label={settlement.status === "failed" ? "Rejected" : undefined}
          />
          {settlement.status === "failed" && settlement.failureReason && (
            <p className="mt-1 max-w-52 text-xs text-muted-foreground">{settlement.failureReason}</p>
          )}
        </div>
      ),
    },
    {
      id: "actions",
      header: "Action",
      align: "right",
      cell: (settlement) => {
        if (settlement.status === "pending") {
          return (
            <div className="flex justify-end gap-2">
              <Button
                size="sm"
                onClick={() =>
                  setConfirming({
                    title: `Approve ${currency(settlement.netAmount)} for ${nameOf(settlement)}?`,
                    description:
                      "The restaurant can then withdraw this money in its app, or you can send it yourself and mark it paid.",
                    confirmLabel: "Approve",
                    run: async () => {
                      await act.mutateAsync({
                        path: `/admin/vendor-settlements/${settlement._id}/approve`,
                      });
                      toast.success("Settlement approved");
                    },
                  })
                }
              >
                Approve
              </Button>
              <Button variant="outline" size="sm" onClick={() => setRejecting(settlement)}>
                Reject
              </Button>
            </div>
          );
        }
        if (settlement.status === "approved") {
          return (
            <Button size="sm" onClick={() => setPaying(settlement)}>
              Mark paid
            </Button>
          );
        }
        return <span className="text-muted-foreground">—</span>;
      },
    },
  ];

  const rows = settlements.data?.items ?? [];
  const sumBy = (predicate: (settlement: Payout) => boolean) =>
    currency(
      rows
        .filter(predicate)
        .reduce((sum, item) => sum + (item.netAmount ?? item.amount ?? 0), 0)
    );

  return (
    <>
    <ResourceListPage
      title="Settlements"
      description="Vendor settlement cycles: what was earned, what was deducted, what is payable."
      breadcrumbs={[
        { label: "Dashboard", href: "/dashboard" },
        { label: "Finance", href: "/finance" },
        { label: "Settlements" },
      ]}
      actions={
        <>
        <Button size="lg" onClick={() => setCreating(true)}>
          <Plus className="size-4" />
          New settlement
        </Button>
        <ExportButton<Payout>
          path="/admin/vendor-settlements"
          listKey="settlements"
          filename="reditoe-settlements"
          query={list.params}
          columns={[
              { header: "Settlement", value: (r) => r.reference ?? r._id },
              { header: "Period", value: (r) => [r.periodStart, r.periodEnd].filter(Boolean).join(" to ") },
              { header: "Restaurant", value: (r) => refDoc<Restaurant>(r.restaurantId)?.name ?? "" },
              { header: "Amount", value: (r) => r.amount },
              { header: "Net", value: (r) => r.netAmount },
              { header: "Status", value: (r) => r.status },
            ]}
        />
        </>
      }
      stats={
        <StatGrid columns={4}>
          <StatCard
            label="Settlement runs"
            value={formatNumber(settlements.data?.total)}
            icon={Scale}
            tone="indigo"
            loading={settlements.isPending}
          />
          <StatCard
            label="Settled (page)"
            value={sumBy((item) => isSettled(item.status))}
            icon={CircleCheck}
            tone="emerald"
            loading={settlements.isPending}
          />
          <StatCard
            label="Pending (page)"
            value={sumBy((item) => (item.status ?? "").toLowerCase() === "pending")}
            icon={Clock}
            tone="amber"
            loading={settlements.isPending}
          />
          <StatCard
            label="Total payable (page)"
            value={sumBy(() => true)}
            icon={Scale}
            tone="violet"
            loading={settlements.isPending}
          />
        </StatGrid>
      }
      filters={
        <>
          <SearchField
            value={list.search}
            onChange={list.setSearch}
            placeholder="Search vendor or reference…"
          />
          <FilterSelect
            value={list.filters.status ?? ""}
            onChange={(value) => list.setFilter("status", value)}
            options={STATUS_OPTIONS}
            placeholder="All statuses"
            allLabel="All statuses"
          />
        </>
      }
      columns={columns}
      query={settlements}
      list={list}
      rowKey={(settlement) => settlement._id}
      emptyTitle="No settlements match these filters"
    />

    <ConfirmDialog request={confirming} onClose={() => setConfirming(null)} />

    <CreateDialog
      open={creating}
      onOpenChange={setCreating}
      title="New settlement"
      description="Adds up a restaurant's delivered orders for these dates, takes off its agreed charges, and leaves out orders already settled."
      submitLabel="Create settlement"
      fields={[
        {
          name: "restaurantId",
          label: "Restaurant",
          type: "select",
          required: true,
          options: (restaurants.data?.items ?? []).map((restaurant) => ({
            value: restaurant._id,
            label: restaurant.name ?? "Unnamed",
          })),
        },
        { name: "startDate", label: "From", type: "date", required: true },
        { name: "endDate", label: "To", type: "date", required: true },
      ]}
      onSubmit={async (values) => {
        await act.mutateAsync({
          path: "/admin/vendor-settlements/generate",
          method: "post",
          body: values,
        });
        toast.success("Settlement created. Check it, then approve it.");
      }}
    />

    <CreateDialog
      open={rejecting !== null}
      onOpenChange={(open) => !open && setRejecting(null)}
      title={`Reject the settlement for ${nameOf(rejecting)}`}
      description="Its orders go back to being unsettled, so you can settle them again."
      submitLabel="Reject"
      fields={[{ name: "reason", label: "Reason", type: "textarea", required: true }]}
      onSubmit={async (values) => {
        await act.mutateAsync({
          path: `/admin/vendor-settlements/${rejecting!._id}/reject`,
          body: { failureReason: values.reason.trim() },
        });
        toast.success("Settlement rejected");
      }}
    />

    <CreateDialog
      open={paying !== null}
      onOpenChange={(open) => !open && setPaying(null)}
      title="Mark as paid"
      description={
        paying && !/\d/.test(paying.bankDetails?.accountNumber ?? "")
          ? `${nameOf(paying)} has not added a bank account, so ask them where to send ${currency(paying.netAmount)}. Then enter the payment reference.`
          : paying
          ? `Send ${currency(paying.netAmount)} to ${paying.bankDetails?.accountHolderName ?? nameOf(paying)}, ${
              paying.bankDetails?.bankName ?? "bank"
            }, account ${paying.bankDetails?.accountNumber ?? "—"}, IFSC ${
              paying.bankDetails?.ifsc ?? "—"
            }. Then enter the bank's reference.`
          : undefined
      }
      submitLabel="Mark paid"
      fields={[{ name: "utr", label: "Bank reference (UTR)", required: true }]}
      onSubmit={async (values) => {
        const utr = values.utr.trim();
        await act.mutateAsync({
          path: `/admin/vendor-settlements/${paying!._id}/process`,
          body: { transactionId: utr, utrNumber: utr, paymentMethod: "bank_transfer" },
        });
        toast.success("Marked as paid");
      }}
    />
    </>
  );
}
