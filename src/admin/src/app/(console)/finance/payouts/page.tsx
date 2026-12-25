"use client";

import * as React from "react";
import { CircleCheck, Clock, Wallet } from "lucide-react";
import { toast } from "sonner";
import { ResourceListPage } from "@/components/common/resource-page";
import { StatCard, StatGrid } from "@/components/common/stat-card";
import { IdentityCell, StackedCell } from "@/components/common/cells";
import { StatusBadge } from "@/components/common/status-badge";
import { FilterSelect, SearchField } from "@/components/common/filter-bar";
import type { Column } from "@/components/common/data-table";
import { Button } from "@/components/ui/button";
import { ExportButton } from "@/components/common/export-button";
import { CreateDialog } from "@/components/common/create-dialog";
import { useAdminAction, usePayouts } from "@/lib/queries";
import { useListState } from "@/lib/use-list-state";
import { currency, date as formatDate, number as formatNumber } from "@/lib/format";
import { refDoc } from "@/lib/types";
import type { Payout, Restaurant } from "@/lib/types";

const STATUS_OPTIONS = [
  { value: "pending", label: "Pending" },
  { value: "completed", label: "Paid" },
  { value: "failed", label: "Failed" },
];

/** The API stores a released payout as "completed"; older rows may say "paid". */
const isPaid = (status?: string) => ["completed", "paid"].includes((status ?? "").toLowerCase());

export default function PayoutsPage() {
  const list = useListState({ status: "" });
  const payouts = usePayouts(list.params);
  const act = useAdminAction(["payouts"]);
  const [deciding, setDeciding] = React.useState<{
    payout: Payout;
    status: "completed" | "failed";
  } | null>(null);
  const nameOf = (payout?: Payout) => refDoc<Restaurant>(payout?.restaurantId)?.name ?? "—";

  const columns: Column<Payout>[] = [
    {
      id: "payee",
      header: "Restaurant",
      cell: (payout) => {
        const restaurant = refDoc<Restaurant>(payout.restaurantId);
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
      id: "reference",
      header: "Reference",
      hideBelow: "md",
      cell: (payout) => (
        <StackedCell
          primary={payout.reference ?? payout._id.slice(-10).toUpperCase()}
          secondary={payout.notes}
        />
      ),
    },
    {
      id: "method",
      header: "Method",
      hideBelow: "xl",
      cell: (payout) => (payout.method === "bank" ? "Bank transfer" : "By hand"),
    },
    {
      id: "amount",
      header: "Net amount",
      align: "right",
      cell: (payout) => (
        <StackedCell
          numeric
          className="text-right"
          primary={currency(payout.netAmount ?? payout.amount)}
          secondary={
            payout.netAmount !== undefined && payout.amount !== undefined
              ? `Gross ${currency(payout.amount)}`
              : undefined
          }
        />
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (payout) => (
        <StatusBadge
          status={payout.status}
          label={isPaid(payout.status) ? "Paid" : undefined}
        />
      ),
    },
    {
      id: "created",
      header: "Created",
      hideBelow: "xl",
      cell: (payout) => formatDate(payout.createdAt),
    },
    {
      id: "actions",
      header: "Action",
      align: "right",
      cell: (payout) =>
        isPaid(payout.status) ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <div className="flex justify-end gap-2">
            <Button size="sm" onClick={() => setDeciding({ payout, status: "completed" })}>
              Mark paid
            </Button>
            {payout.status !== "failed" && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setDeciding({ payout, status: "failed" })}
              >
                Failed
              </Button>
            )}
          </div>
        ),
    },
  ];

  const rows = payouts.data?.items ?? [];
  const sumBy = (predicate: (payout: Payout) => boolean) =>
    currency(
      rows
        .filter(predicate)
        .reduce((sum, payout) => sum + (payout.netAmount ?? payout.amount ?? 0), 0)
    );

  return (
    <>
    <ResourceListPage
      title="Vendor payouts"
      description="Money sent to restaurants. A settlement appears here once it is marked paid."
      breadcrumbs={[
        { label: "Dashboard", href: "/dashboard" },
        { label: "Finance", href: "/finance" },
        { label: "Payouts" },
      ]}
      actions={
        <ExportButton<Payout>
          path="/admin/payouts"
          listKey="payouts"
          filename="reditoe-vendor-payouts"
          query={list.params}
          columns={[
              { header: "Payout", value: (r) => r.payoutId ?? r._id },
              { header: "Raised", value: (r) => r.createdAt },
              { header: "Restaurant", value: (r) => refDoc<Restaurant>(r.restaurantId)?.name ?? "" },
              { header: "Amount", value: (r) => r.amount },
              { header: "Net", value: (r) => r.netAmount },
              { header: "Status", value: (r) => r.status },
              { header: "Reference", value: (r) => r.reference ?? r.payoutId ?? "" },
            ]}
        />
      }
      stats={
        <StatGrid columns={4}>
          <StatCard
            label="Payouts"
            value={formatNumber(payouts.data?.total)}
            icon={Wallet}
            tone="indigo"
            loading={payouts.isPending}
          />
          <StatCard
            label="Paid (page)"
            value={sumBy((payout) => isPaid(payout.status))}
            icon={CircleCheck}
            tone="emerald"
            loading={payouts.isPending}
          />
          <StatCard
            label="Pending (page)"
            value={sumBy((payout) => (payout.status ?? "").toLowerCase() === "pending")}
            icon={Clock}
            tone="amber"
            loading={payouts.isPending}
          />
          <StatCard
            label="Total value (page)"
            value={sumBy(() => true)}
            icon={Wallet}
            tone="violet"
            loading={payouts.isPending}
          />
        </StatGrid>
      }
      filters={
        <>
          <SearchField
            value={list.search}
            onChange={list.setSearch}
            placeholder="Search restaurant or reference…"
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
      query={payouts}
      list={list}
      rowKey={(payout) => payout._id}
      emptyTitle="No payouts match these filters"
    />

    <CreateDialog
      open={deciding !== null}
      onOpenChange={(open) => !open && setDeciding(null)}
      title={deciding?.status === "failed" ? "Mark as failed" : "Mark as paid"}
      description={
        deciding?.status === "failed"
          ? `The transfer to ${nameOf(deciding.payout)} did not go through.`
          : `Do this after ${currency(deciding?.payout.netAmount ?? deciding?.payout.amount)} has left your bank for ${nameOf(deciding?.payout)}. It does not send any money.`
      }
      submitLabel={deciding?.status === "failed" ? "Mark failed" : "Mark paid"}
      fields={
        deciding?.status === "failed"
          ? [{ name: "notes", label: "What went wrong", type: "textarea", required: true }]
          : [
              { name: "transactionId", label: "Bank reference (UTR)", required: true },
              { name: "notes", label: "Note", type: "textarea" },
            ]
      }
      onSubmit={async (values) => {
        await act.mutateAsync({
          path: `/admin/payouts/${deciding!.payout._id}/status`,
          body: {
            status: deciding!.status,
            transactionId: values.transactionId?.trim(),
            notes: values.notes?.trim() || undefined,
          },
        });
        toast.success(deciding!.status === "failed" ? "Marked as failed" : "Marked as paid");
      }}
    />
    </>
  );
}
