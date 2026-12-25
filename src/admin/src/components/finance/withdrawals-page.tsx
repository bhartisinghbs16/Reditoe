"use client";

import * as React from "react";
import { CircleCheck, Clock, Wallet } from "lucide-react";
import { toast } from "sonner";
import { ResourceListPage } from "@/components/common/resource-page";
import { StatCard, StatGrid } from "@/components/common/stat-card";
import { IdentityCell, StackedCell } from "@/components/common/cells";
import { StatusBadge } from "@/components/common/status-badge";
import { FilterSelect, SearchField } from "@/components/common/filter-bar";
import { ConfirmDialog, type ConfirmRequest } from "@/components/common/confirm-dialog";
import { CreateDialog } from "@/components/common/create-dialog";
import { ExportButton } from "@/components/common/export-button";
import type { Column } from "@/components/common/data-table";
import type { Crumb } from "@/components/common/page-header";
import { Button } from "@/components/ui/button";
import { useAdminAction, useRiderWithdrawals, useVendorWithdrawals } from "@/lib/queries";
import { useListState } from "@/lib/use-list-state";
import { currency, dateTime, number as formatNumber } from "@/lib/format";
import { refDoc } from "@/lib/types";
import type { Withdrawal } from "@/lib/types";

const STATUS_OPTIONS = [
  { value: "pending", label: "Waiting for approval" },
  { value: "approved", label: "Approved, not paid yet" },
  { value: "processed", label: "Paid" },
  { value: "rejected", label: "Rejected" },
];

const STATUS_LABEL: Record<string, string> = {
  pending: "Waiting for approval",
  approved: "To be paid",
  processed: "Paid",
  rejected: "Rejected",
};

const KINDS = {
  rider: {
    path: "/admin/rider-withdrawals",
    scope: "rider-withdrawals",
    who: "Partner",
    title: "Partner withdrawals",
    description: "Money delivery partners have asked to take out of their earnings.",
    filename: "reditoe-rider-withdrawals",
  },
  vendor: {
    path: "/admin/vendor-withdrawals",
    scope: "vendor-withdrawals",
    who: "Restaurant",
    title: "Vendor withdrawals",
    description: "Money restaurants have asked to take out of their approved settlements.",
    filename: "reditoe-vendor-withdrawals",
  },
} as const;

const ownerOf = (row: Withdrawal) =>
  refDoc(row.restaurantId)?.name ?? row.rider?.name ?? refDoc(row.vendorId)?.name ?? "—";

const bankOf = (row: Withdrawal) => row.bankDetails ?? row.bankDetailsSnapshot;

/**
 * Withdrawal requests, and deciding on them.
 *
 * Approve, then send the money from the bank, then mark it paid with the bank's
 * reference. Nothing here moves money: "Mark paid" records a transfer that has
 * already been made.
 */
export function WithdrawalsPage({
  kind,
  breadcrumbs,
}: {
  kind: keyof typeof KINDS;
  breadcrumbs: Crumb[];
}) {
  const setup = KINDS[kind];
  const list = useListState({ status: "" });
  const riderRows = useRiderWithdrawals(list.params, { enabled: kind === "rider" });
  const vendorRows = useVendorWithdrawals(list.params, { enabled: kind === "vendor" });
  const withdrawals = kind === "rider" ? riderRows : vendorRows;

  const act = useAdminAction([setup.scope, "riders", "dashboard"]);
  const [confirming, setConfirming] = React.useState<ConfirmRequest | null>(null);
  const [rejecting, setRejecting] = React.useState<Withdrawal | null>(null);
  const [paying, setPaying] = React.useState<Withdrawal | null>(null);

  const columns: Column<Withdrawal>[] = [
    {
      id: "who",
      header: setup.who,
      cell: (row) => (
        <IdentityCell
          name={ownerOf(row)}
          secondary={row.rider?.phone ?? refDoc(row.vendorId)?.phone}
          image={refDoc(row.restaurantId)?.image}
          square={kind === "vendor"}
        />
      ),
    },
    {
      id: "request",
      header: "Request",
      hideBelow: "lg",
      cell: (row) => (
        <StackedCell
          primary={row.withdrawalId ?? row._id.slice(-8).toUpperCase()}
          secondary={row.transactionReference ? `Ref ${row.transactionReference}` : undefined}
        />
      ),
    },
    {
      id: "bank",
      header: "Bank",
      hideBelow: "md",
      cell: (row) => {
        const bank = bankOf(row);
        if (!bank?.accountNumber) return <span className="text-muted-foreground">—</span>;
        return (
          <StackedCell
            primary={bank.bankName ?? "Bank account"}
            secondary={`••••${bank.accountNumber.slice(-4)}`}
          />
        );
      },
    },
    {
      id: "amount",
      header: "Amount",
      align: "right",
      cell: (row) => <span className="font-medium tabular-nums">{currency(row.amount)}</span>,
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => (
        <div>
          <StatusBadge
            status={row.status === "processed" ? "paid" : row.status}
            label={STATUS_LABEL[row.status ?? ""] ?? row.status}
          />
          {row.rejectionReason && (
            <p className="mt-1 max-w-52 text-xs text-muted-foreground">{row.rejectionReason}</p>
          )}
        </div>
      ),
    },
    {
      id: "requested",
      header: "Requested",
      hideBelow: "xl",
      cell: (row) => dateTime(row.createdAt),
    },
    {
      id: "actions",
      header: "Action",
      align: "right",
      cell: (row) => {
        if (row.status === "pending") {
          return (
            <div className="flex justify-end gap-2">
              <Button
                size="sm"
                onClick={() =>
                  setConfirming({
                    title: `Approve ${currency(row.amount)} for ${ownerOf(row)}?`,
                    description:
                      "This only approves the request. Send the money from your bank, then mark it paid here.",
                    confirmLabel: "Approve",
                    run: async () => {
                      await act.mutateAsync({ path: `${setup.path}/${row._id}/approve` });
                      toast.success("Approved. Send the money, then mark it paid.");
                    },
                  })
                }
              >
                Approve
              </Button>
              <Button variant="outline" size="sm" onClick={() => setRejecting(row)}>
                Reject
              </Button>
            </div>
          );
        }
        if (row.status === "approved") {
          return (
            <Button size="sm" onClick={() => setPaying(row)}>
              Mark paid
            </Button>
          );
        }
        return <span className="text-muted-foreground">—</span>;
      },
    },
  ];

  const rows = withdrawals.data?.items ?? [];
  const sumOf = (status: string) =>
    currency(
      rows.filter((row) => row.status === status).reduce((sum, row) => sum + (row.amount ?? 0), 0)
    );
  const payingBank = paying ? bankOf(paying) : undefined;

  return (
    <>
      <ResourceListPage
        title={setup.title}
        description={setup.description}
        breadcrumbs={breadcrumbs}
        actions={
          <ExportButton<Withdrawal>
            path={setup.path}
            listKey="withdrawals"
            filename={setup.filename}
            query={list.params}
            columns={[
              { header: "Request", value: (row) => row.withdrawalId ?? row._id },
              { header: setup.who, value: ownerOf },
              { header: "Amount", value: (row) => row.amount ?? 0 },
              { header: "Status", value: (row) => STATUS_LABEL[row.status ?? ""] ?? row.status ?? "" },
              { header: "Bank reference", value: (row) => row.transactionReference ?? "" },
              { header: "Requested", value: (row) => row.createdAt ?? "" },
            ]}
          />
        }
        stats={
          <StatGrid columns={4}>
            <StatCard
              label="Requests"
              value={formatNumber(withdrawals.data?.total)}
              icon={Wallet}
              tone="indigo"
              loading={withdrawals.isPending}
            />
            <StatCard
              label="Waiting for approval (page)"
              value={sumOf("pending")}
              icon={Clock}
              tone="amber"
              loading={withdrawals.isPending}
            />
            <StatCard
              label="Approved, to be paid (page)"
              value={sumOf("approved")}
              icon={Clock}
              tone="violet"
              loading={withdrawals.isPending}
            />
            <StatCard
              label="Paid (page)"
              value={sumOf("processed")}
              icon={CircleCheck}
              tone="emerald"
              loading={withdrawals.isPending}
            />
          </StatGrid>
        }
        filters={
          <>
            <SearchField
              value={list.search}
              onChange={list.setSearch}
              placeholder={`Search ${setup.who.toLowerCase()} or reference…`}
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
        query={withdrawals}
        list={list}
        rowKey={(row) => row._id}
        emptyTitle="No withdrawal requests"
        emptyDescription="Requests made in the app appear here."
      />

      <ConfirmDialog request={confirming} onClose={() => setConfirming(null)} />

      <CreateDialog
        open={rejecting !== null}
        onOpenChange={(open) => !open && setRejecting(null)}
        title="Reject this withdrawal"
        description={
          rejecting
            ? `${ownerOf(rejecting)} asked for ${currency(rejecting.amount)}. The money goes back to what they can withdraw.`
            : undefined
        }
        submitLabel="Reject"
        fields={[
          {
            name: "reason",
            label: "Reason",
            type: "textarea",
            required: true,
            placeholder: "The bank account does not match the name on the documents.",
          },
        ]}
        onSubmit={async (values) => {
          await act.mutateAsync({
            path: `${setup.path}/${rejecting!._id}/reject`,
            body: { rejectionReason: values.reason.trim() },
          });
          toast.success("Withdrawal rejected");
        }}
      />

      <CreateDialog
        open={paying !== null}
        onOpenChange={(open) => !open && setPaying(null)}
        title="Mark as paid"
        description={
          paying?.transactionReference
            ? `Razorpay has already sent ${currency(paying.amount)} to ${ownerOf(paying)}. Check that it arrived. Do not send it again.`
            : paying
            ? `Send ${currency(paying.amount)} to ${payingBank?.accountHolderName ?? ownerOf(paying)}, ${
                payingBank?.bankName ?? "bank"
              }, account ${payingBank?.accountNumber ?? "—"}, IFSC ${payingBank?.ifsc ?? "—"}. Then enter the bank's reference.`
            : undefined
        }
        submitLabel="Mark paid"
        initial={{ reference: paying?.transactionReference ?? "" }}
        fields={[
          {
            name: "reference",
            label: "Bank reference (UTR)",
            required: true,
            placeholder: "HDFCN52026122512345678",
          },
        ]}
        onSubmit={async (values) => {
          await act.mutateAsync({
            path: `${setup.path}/${paying!._id}/process`,
            body: { transactionReference: values.reference.trim() },
          });
          toast.success("Marked as paid");
        }}
      />
    </>
  );
}
