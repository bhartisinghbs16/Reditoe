"use client";

import * as React from "react";
import Link from "next/link";
import { CircleCheck, Download, Receipt, TriangleAlert } from "lucide-react";
import { ResourceListPage } from "@/components/common/resource-page";
import { StatCard, StatGrid } from "@/components/common/stat-card";
import { StackedCell } from "@/components/common/cells";
import { StatusBadge } from "@/components/common/status-badge";
import { FilterSelect, SearchField, SegmentedTabs } from "@/components/common/filter-bar";
import { PageHeader } from "@/components/common/page-header";
import { PaymentStatements } from "@/components/finance/payment-statements";
import { ProcessPaymentButton } from "@/components/finance/process-payment";
import type { Column } from "@/components/common/data-table";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { ExportButton } from "@/components/common/export-button";
import { api } from "@/lib/api";
import { useInvoices } from "@/lib/queries";
import { useListState } from "@/lib/use-list-state";
import { currency, date as formatDate, number as formatNumber } from "@/lib/format";
import { refDoc, refId } from "@/lib/types";
import type { Invoice, Order, Restaurant } from "@/lib/types";

const STATUS_OPTIONS = [
  { value: "paid", label: "Paid" },
  { value: "pending", label: "Pending" },
  { value: "generated", label: "Generated" },
  { value: "refunded", label: "Refunded" },
  { value: "cancelled", label: "Cancelled" },
];

/**
 * Unpaid past its due date reads as overdue even if the API hasn't caught up.
 * The API calls an unpaid invoice "pending" or "generated".
 */
function invoiceStatus(invoice: Invoice) {
  const status = (invoice.status ?? "").toLowerCase();
  const unpaid = ["unpaid", "pending", "generated"];
  if (status && !unpaid.includes(status)) return status;
  if (invoice.dueDate && new Date(invoice.dueDate).getTime() < Date.now())
    return "overdue";
  return status || "unpaid";
}

const BREADCRUMBS = [
  { label: "Dashboard", href: "/dashboard" },
  { label: "Finance", href: "/finance" },
  { label: "Invoices" },
];

const VIEWS = [
  { value: "statements", label: "Payment statements" },
  { value: "orders", label: "Order invoices" },
];

/** The order's invoice as a PDF, the same file the customer receives. */
function DownloadInvoice({ invoice }: { invoice: Invoice }) {
  const [busy, setBusy] = React.useState(false);
  const orderId = refId<Order>(invoice.orderId);
  if (!orderId) return null;
  const name = invoice.invoiceNumber ?? orderId;
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={busy}
      aria-label={`Download invoice ${name}`}
      onClick={async () => {
        setBusy(true);
        try {
          await api.download(`/admin/orders/${orderId}/invoice`, `${name}.pdf`);
        } catch (error) {
          toast.error(error instanceof Error ? error.message : "Could not download the invoice");
        } finally {
          setBusy(false);
        }
      }}
    >
      <Download className="size-4" />
      {busy ? "Preparing…" : "Download"}
    </Button>
  );
}

/**
 * Two lists under one heading: the statements issued to vendors and delivery
 * partners, and the invoice of each order. Process Payment fills both.
 */
export default function InvoicesPage() {
  const [view, setView] = React.useState("statements");
  const tabs = (
    <div className="mb-3">
      <SegmentedTabs value={view} onChange={setView} options={VIEWS} />
    </div>
  );
  const process = <ProcessPaymentButton onIssued={() => setView("statements")} />;

  if (view === "orders") return <OrderInvoices tabs={tabs} process={process} />;
  return (
    <>
      <PageHeader
        title="Invoices"
        description="Invoices and payment statements issued to vendors and delivery partners."
        breadcrumbs={BREADCRUMBS}
        actions={process}
      />
      {tabs}
      <PaymentStatements />
    </>
  );
}

function OrderInvoices({ tabs, process }: { tabs: React.ReactNode; process: React.ReactNode }) {
  const list = useListState({ status: "" });
  const invoices = useInvoices(list.params);

  const columns: Column<Invoice>[] = [
    {
      id: "invoice",
      header: "Invoice",
      cell: (invoice) => (
        <StackedCell
          primary={invoice.invoiceNumber ?? invoice._id.slice(-10).toUpperCase()}
          secondary={`Issued ${formatDate(invoice.issuedDate ?? invoice.createdAt)}`}
        />
      ),
    },
    {
      id: "restaurant",
      header: "Restaurant",
      hideBelow: "md",
      cell: (invoice) => refDoc<Restaurant>(invoice.restaurantId)?.name ?? "—",
    },
    {
      id: "order",
      header: "Order",
      hideBelow: "xl",
      cell: (invoice) => {
        const id = refId<Order>(invoice.orderId);
        if (!id) return <span className="text-muted-foreground">—</span>;
        return (
          <Link
            href={`/orders/${id}`}
            className="text-primary hover:underline"
            onClick={(event) => event.stopPropagation()}
          >
            {refDoc<Order>(invoice.orderId)?.orderNumber}
          </Link>
        );
      },
    },
    {
      id: "due",
      header: "Due",
      hideBelow: "lg",
      cell: (invoice) => formatDate(invoice.dueDate),
    },
    {
      id: "amount",
      header: "Amount",
      align: "right",
      cell: (invoice) => (
        <span className="tabular-nums">
          {currency(invoice.totalAmount ?? invoice.amount)}
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (invoice) => <StatusBadge status={invoiceStatus(invoice)} />,
    },
    {
      id: "download",
      header: "Invoice PDF",
      align: "right",
      cell: (invoice) => <DownloadInvoice invoice={invoice} />,
    },
  ];

  const rows = invoices.data?.items ?? [];
  const sumBy = (predicate: (invoice: Invoice) => boolean) =>
    currency(
      rows
        .filter(predicate)
        .reduce((sum, invoice) => sum + (invoice.totalAmount ?? invoice.amount ?? 0), 0)
    );

  return (
    <ResourceListPage
      title="Invoices"
      description="Issued invoices, what's been settled and what's overdue."
      breadcrumbs={BREADCRUMBS}
      actions={
        <>
        <ExportButton<Invoice>
          path="/admin/invoices"
          listKey="invoices"
          filename="reditoe-invoices"
          query={list.params}
          columns={[
              { header: "Invoice", value: (r) => r.invoiceNumber ?? r._id.slice(-10).toUpperCase() },
              { header: "Issued", value: (r) => r.issuedDate ?? r.createdAt },
              { header: "Restaurant", value: (r) => refDoc<Restaurant>(r.restaurantId)?.name ?? "" },
              { header: "Order", value: (r) => refDoc<Order>(r.orderId)?.orderNumber ?? "" },
              { header: "Due", value: (r) => r.dueDate },
              { header: "Amount", value: (r) => r.totalAmount ?? r.amount },
              { header: "Status", value: (r) => invoiceStatus(r) },
            ]}
        />
        {process}
        </>
      }
      stats={
        <>
        {tabs}
        <StatGrid columns={4}>
          <StatCard
            label="Invoices"
            value={formatNumber(invoices.data?.total)}
            icon={Receipt}
            tone="indigo"
            loading={invoices.isPending}
          />
          <StatCard
            label="Paid (page)"
            value={sumBy((invoice) => invoiceStatus(invoice) === "paid")}
            icon={CircleCheck}
            tone="emerald"
            loading={invoices.isPending}
          />
          <StatCard
            label="Overdue (page)"
            value={sumBy((invoice) => invoiceStatus(invoice) === "overdue")}
            icon={TriangleAlert}
            tone="rose"
            loading={invoices.isPending}
          />
          <StatCard
            label="Total billed (page)"
            value={sumBy(() => true)}
            icon={Receipt}
            tone="violet"
            loading={invoices.isPending}
          />
        </StatGrid>
        </>
      }
      filters={
        <>
          <SearchField
            value={list.search}
            onChange={list.setSearch}
            placeholder="Search invoice number…"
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
      query={invoices}
      list={list}
      rowKey={(invoice) => invoice._id}
      emptyTitle="No invoices match these filters"
    />
  );
}
