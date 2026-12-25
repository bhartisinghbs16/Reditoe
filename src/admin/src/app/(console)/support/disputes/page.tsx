"use client";

import * as React from "react";
import Link from "next/link";
import { CircleCheck, Clock, Eye, IndianRupee, MessageSquareWarning, Plus } from "lucide-react";
import { toast } from "sonner";
import { ResourceListPage } from "@/components/common/resource-page";
import { StatCard, StatGrid } from "@/components/common/stat-card";
import { StackedCell } from "@/components/common/cells";
import { StatusBadge } from "@/components/common/status-badge";
import { FilterSelect, SearchField } from "@/components/common/filter-bar";
import { CreateDialog } from "@/components/common/create-dialog";
import type { Column } from "@/components/common/data-table";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAdminAction, useDisputes } from "@/lib/queries";
import { useListState } from "@/lib/use-list-state";
import { PRIORITY_OPTIONS } from "@/lib/domain";
import { currency, dateTime, number as formatNumber, titleCase } from "@/lib/format";
import { refDoc, refId } from "@/lib/types";
import type { Customer, Dispute, Order } from "@/lib/types";

const STATUS_OPTIONS = [
  { value: "open", label: "Open" },
  { value: "under_review", label: "Under review" },
  { value: "resolved", label: "Resolved" },
  { value: "rejected", label: "Rejected" },
];

const TYPE_OPTIONS = [
  { value: "order_quality", label: "Food quality" },
  { value: "delivery_issue", label: "Delivery problem" },
  { value: "payment_dispute", label: "Payment problem" },
  { value: "service_complaint", label: "Service complaint" },
  { value: "refund_request", label: "Refund not received" },
  { value: "other", label: "Something else" },
];

const DECISION_OPTIONS = [
  { value: "favor_customer", label: "The customer is right" },
  { value: "favor_vendor", label: "The restaurant is right" },
  { value: "favor_rider", label: "The delivery partner is right" },
  { value: "compromise", label: "Settled in the middle" },
];

const typeLabel = (dispute: Dispute) =>
  TYPE_OPTIONS.find((option) => option.value === dispute.disputeType)?.label ??
  titleCase(dispute.disputeType);
const isOpen = (dispute: Dispute) => !["resolved", "rejected"].includes(dispute.status ?? "");
const orderTotal = (dispute: Dispute) => refDoc<Order>(dispute.orderId)?.total ?? 0;

export default function DisputesPage() {
  const list = useListState({ status: "" });
  const disputes = useDisputes(list.params);
  const act = useAdminAction(["disputes", "orders"]);
  const [creating, setCreating] = React.useState(false);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [closing, setClosing] = React.useState<{ dispute: Dispute; as: "resolve" | "reject" } | null>(
    null
  );

  const columns: Column<Dispute>[] = [
    {
      id: "dispute",
      header: "Dispute",
      cell: (dispute) => (
        <StackedCell
          primary={dispute.title ?? dispute.disputeId}
          secondary={`${dispute.disputeId ?? dispute._id.slice(-10).toUpperCase()} · ${typeLabel(dispute)}`}
        />
      ),
    },
    {
      id: "order",
      header: "Order",
      cell: (dispute) => {
        const id = refId<Order>(dispute.orderId);
        if (!id) return <span className="text-muted-foreground">—</span>;
        return (
          <Link
            href={`/orders/${id}`}
            className="text-primary hover:underline"
            onClick={(event) => event.stopPropagation()}
          >
            {refDoc<Order>(dispute.orderId)?.orderNumber}
          </Link>
        );
      },
    },
    {
      id: "raisedBy",
      header: "Raised by",
      hideBelow: "md",
      cell: (dispute) => (
        <StackedCell
          primary={refDoc<Customer>(dispute.initiatorId)?.name ?? titleCase(dispute.initiatorRole)}
          secondary={titleCase(dispute.initiatorRole)}
        />
      ),
    },
    {
      id: "amount",
      header: "Order value",
      align: "right",
      hideBelow: "lg",
      cell: (dispute) => (
        <span className="tabular-nums">{currency(orderTotal(dispute))}</span>
      ),
    },
    {
      id: "resolution",
      header: "Resolution",
      hideBelow: "xl",
      className: "max-w-xs",
      cell: (dispute) => (
        <p className="line-clamp-2 text-sm text-muted-foreground">
          {dispute.resolution?.description || "—"}
        </p>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (dispute) => <StatusBadge status={dispute.status} />,
    },
    {
      id: "raised",
      header: "Raised",
      hideBelow: "lg",
      cell: (dispute) => dateTime(dispute.createdAt),
    },
    {
      id: "actions",
      header: "Action",
      align: "right",
      cell: (dispute) => (
        <Button variant="outline" size="sm" onClick={() => setOpenId(dispute._id)}>
          <Eye className="size-3.5" />
          Open
        </Button>
      ),
    },
  ];

  const rows = disputes.data?.items ?? [];
  const shown = rows.find((dispute) => dispute._id === openId) ?? null;
  const statusIs = (dispute: Dispute, status: string) =>
    (dispute.status ?? "").toLowerCase().replace(/[\s-]+/g, "_") === status;

  return (
    <>
    <ResourceListPage
      title="Disputes"
      description="Orders somebody disagrees about, and what was decided."
      breadcrumbs={[
        { label: "Dashboard", href: "/dashboard" },
        { label: "Support", href: "/support" },
        { label: "Disputes" },
      ]}
      actions={
        <Button size="lg" onClick={() => setCreating(true)}>
          <Plus className="size-4" />
          New dispute
        </Button>
      }
      stats={
        <StatGrid columns={4}>
          <StatCard
            label="Disputes"
            value={formatNumber(disputes.data?.total)}
            icon={MessageSquareWarning}
            tone="indigo"
            loading={disputes.isPending}
          />
          <StatCard
            label="Open (page)"
            value={formatNumber(rows.filter((d) => statusIs(d, "open")).length)}
            icon={Clock}
            tone="amber"
            loading={disputes.isPending}
          />
          <StatCard
            label="Under review (page)"
            value={formatNumber(rows.filter((d) => statusIs(d, "under_review")).length)}
            icon={CircleCheck}
            tone="rose"
            loading={disputes.isPending}
          />
          <StatCard
            label="Unsettled order value (page)"
            value={currency(rows.filter(isOpen).reduce((sum, d) => sum + orderTotal(d), 0))}
            icon={IndianRupee}
            tone="violet"
            loading={disputes.isPending}
          />
        </StatGrid>
      }
      filters={
        <>
          <SearchField
            value={list.search}
            onChange={list.setSearch}
            placeholder="Search dispute or order number…"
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
      query={disputes}
      list={list}
      rowKey={(dispute) => dispute._id}
      emptyTitle="No disputes"
      emptyDescription="Nobody is disagreeing about an order right now."
    />

    <Sheet open={shown !== null} onOpenChange={(open) => !open && setOpenId(null)}>
      {shown && (
        <SheetContent className="w-full sm:max-w-md">
          <SheetHeader>
            <SheetTitle>{shown.title ?? "Dispute"}</SheetTitle>
          </SheetHeader>
          <div className="flex-1 space-y-4 overflow-y-auto px-4 pb-4 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={shown.status} />
              <span className="text-muted-foreground">{typeLabel(shown)}</span>
            </div>
            <p className="text-pretty whitespace-pre-line">{shown.description}</p>
            {shown.resolution?.description && (
              <div className="rounded-lg bg-muted px-3 py-2.5">
                <p className="font-medium">
                  {DECISION_OPTIONS.find((o) => o.value === shown.resolution?.decision)?.label ??
                    titleCase(shown.resolution.decision)}
                </p>
                <p className="mt-0.5 text-pretty">{shown.resolution.description}</p>
                {(shown.resolution.refundAmount ?? 0) > 0 && (
                  <p className="mt-0.5 text-muted-foreground">
                    Agreed refund {currency(shown.resolution.refundAmount)}
                  </p>
                )}
              </div>
            )}
            <div>
              <p className="font-medium">What has happened</p>
              <ul className="mt-1.5 space-y-2">
                {(shown.timeline ?? []).map((entry, index) => (
                  <li key={index}>
                    <p className="text-pretty">{entry.message ?? titleCase(entry.status)}</p>
                    <p className="text-xs text-muted-foreground">{dateTime(entry.timestamp)}</p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          {isOpen(shown) && (
            <SheetFooter className="flex-row flex-wrap justify-end">
              {shown.status === "open" && (
                <Button
                  variant="outline"
                  disabled={act.isPending}
                  onClick={() =>
                    act
                      .mutateAsync({
                        path: `/admin/disputes/${shown._id}/status`,
                        body: { status: "under_review" },
                      })
                      .then(() => toast.success("Marked as under review"))
                      .catch((error: unknown) =>
                        toast.error(error instanceof Error ? error.message : "Couldn't change that")
                      )
                  }
                >
                  Start review
                </Button>
              )}
              <Button
                variant="outline"
                onClick={() => setClosing({ dispute: shown, as: "reject" })}
              >
                Reject
              </Button>
              <Button onClick={() => setClosing({ dispute: shown, as: "resolve" })}>Resolve</Button>
            </SheetFooter>
          )}
        </SheetContent>
      )}
    </Sheet>

    <CreateDialog
      open={creating}
      onOpenChange={setCreating}
      title="New dispute"
      submitLabel="Create dispute"
      initial={{ disputeType: "order_quality", priority: "medium" }}
      fields={[
        { name: "orderNumber", label: "Order number", required: true, placeholder: "RI-2612-250001" },
        {
          name: "disputeType",
          label: "What it is about",
          type: "select",
          required: true,
          options: TYPE_OPTIONS,
        },
        { name: "title", label: "Title", required: true, placeholder: "Two items missing" },
        {
          name: "description",
          label: "What happened",
          type: "textarea",
          required: true,
          placeholder: "The customer says the bag had one biryani instead of two.",
        },
        {
          name: "priority",
          label: "Priority",
          type: "select",
          required: true,
          options: PRIORITY_OPTIONS,
        },
      ]}
      onSubmit={async (values) => {
        await act.mutateAsync({ path: "/admin/disputes/create", method: "post", body: values });
        toast.success("Dispute created");
      }}
    />

    <CreateDialog
      open={closing !== null}
      onOpenChange={(open) => !open && setClosing(null)}
      title={closing?.as === "reject" ? "Reject this dispute" : "Resolve this dispute"}
      description="This closes the dispute and notes the decision on the order. It does not send any money: refunds are made from the order."
      submitLabel={closing?.as === "reject" ? "Reject dispute" : "Resolve dispute"}
      fields={
        closing?.as === "reject"
          ? [{ name: "description", label: "Reason", type: "textarea", required: true }]
          : [
              {
                name: "decision",
                label: "Decision",
                type: "select",
                required: true,
                options: DECISION_OPTIONS,
              },
              { name: "description", label: "Why", type: "textarea", required: true },
              { name: "actionTaken", label: "What was done", placeholder: "Refunded one biryani" },
              { name: "refundAmount", label: "Agreed refund (₹)", type: "number", placeholder: "0" },
            ]
      }
      onSubmit={async (values) => {
        const path = `/admin/disputes/${closing!.dispute._id}`;
        if (closing!.as === "reject") {
          await act.mutateAsync({
            path: `${path}/status`,
            body: { status: "rejected", notes: values.description.trim() },
          });
          toast.success("Dispute rejected");
          return;
        }
        await act.mutateAsync({
          path: `${path}/resolve`,
          body: {
            decision: values.decision,
            description: values.description.trim(),
            actionTaken: values.actionTaken?.trim() || undefined,
            refundAmount: Number(values.refundAmount) || undefined,
          },
        });
        toast.success("Dispute resolved");
      }}
    />
    </>
  );
}
