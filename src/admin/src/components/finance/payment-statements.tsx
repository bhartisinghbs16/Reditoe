"use client";

import * as React from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { IdentityCell, StackedCell } from "@/components/common/cells";
import {
  DataTable,
  TablePagination,
  type Column,
} from "@/components/common/data-table";
import { FilterBar, FilterSelect, SearchField } from "@/components/common/filter-bar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { api } from "@/lib/api";
import { currency, date as formatDate, dateTime } from "@/lib/format";
import { usePaymentStatements } from "@/lib/queries";
import { useListState } from "@/lib/use-list-state";
import type { PaymentStatement } from "@/lib/types";

const PAYEE_OPTIONS = [
  { value: "vendor", label: "Vendors" },
  { value: "rider", label: "Delivery partners" },
];

function Documents({ statement }: { statement: PaymentStatement }) {
  const [busy, setBusy] = React.useState(false);

  async function download({ type, part, title }: PaymentStatement["documents"][number]) {
    setBusy(true);
    try {
      await api.download(
        `/admin/invoices/payment-statements/${statement.id}/file`,
        `${statement.number}-${type}${part > 1 ? `-${part}` : ""}.pdf`,
        { query: { type, part } }
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : `Could not download: ${title}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          aria-label={`Documents for ${statement.payeeName}`}
        >
          <Download className="size-4" />
          {busy ? "Preparing…" : `Documents (${statement.documents.length})`}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {statement.documents.map((document) => (
          <DropdownMenuItem
            key={`${document.type}-${document.part}`}
            onSelect={() => void download(document)}
          >
            <span>
              <span className="block">{document.title}</span>
              <span className="block text-[0.6875rem] text-muted-foreground">
                {document.detail}
              </span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const COLUMNS: Column<PaymentStatement>[] = [
  {
    id: "payee",
    header: "Issued to",
    cell: (row) => (
      <IdentityCell
        square={row.payeeType === "vendor"}
        name={row.payeeName || "—"}
        secondary={row.payeeType === "vendor" ? "Vendor" : "Delivery partner"}
      />
    ),
  },
  {
    id: "number",
    header: "Statement",
    hideBelow: "lg",
    cell: (row) => (
      // The number is long and has no spaces; it wraps so Documents stays in view.
      <span className="block max-w-44 whitespace-normal">
        <span className="block text-[0.75rem] break-words">{row.number}</span>
        <span className="block text-[0.6875rem] text-muted-foreground">
          Issued {dateTime(row.generatedAt)}
        </span>
      </span>
    ),
  },
  {
    id: "period",
    header: "Period",
    hideBelow: "md",
    cell: (row) => (
      <StackedCell primary={formatDate(row.from)} secondary={`to ${formatDate(row.to)}`} />
    ),
  },
  {
    id: "orders",
    header: "Orders",
    align: "right",
    hideBelow: "xl",
    cell: (row) => <span className="tabular-nums">{row.orders}</span>,
  },
  {
    id: "net",
    header: "Net payable",
    align: "right",
    cell: (row) => (
      <StackedCell
        numeric
        className="text-right"
        primary={currency(row.net, true)}
        secondary={`${currency(row.gross, true)} less ${currency(row.deductions, true)}`}
      />
    ),
  },
  {
    id: "documents",
    header: "Documents",
    align: "right",
    cell: (row) => <Documents statement={row} />,
  },
];

/** What Process Payment has issued, newest first, with every PDF one click away. */
export function PaymentStatements() {
  const list = useListState({ payeeType: "" });
  const query = usePaymentStatements(list.params);

  return (
    <>
      <DataTable
      columns={COLUMNS}
      rows={query.data?.items ?? []}
      rowKey={(row) => row.id}
      loading={query.isPending}
      error={query.error}
      onRetry={() => query.refetch()}
      emptyTitle="No payment statements yet"
      emptyDescription="Use Process Payment to create the invoices and statements for a billing period."
      toolbar={
        <FilterBar onReset={list.reset}>
          <SearchField
            value={list.search}
            onChange={list.setSearch}
            placeholder="Search name or statement number…"
          />
          <FilterSelect
            value={list.filters.payeeType ?? ""}
            onChange={(value) => list.setFilter("payeeType", value)}
            options={PAYEE_OPTIONS}
            placeholder="Vendors and partners"
            allLabel="Vendors and partners"
          />
        </FilterBar>
      }
      />
      <div className="surface mt-3">
        <TablePagination
          page={list.page}
          pageSize={list.limit}
          total={query.data?.total ?? 0}
          onPageChange={list.setPage}
          onPageSizeChange={list.setLimit}
          className="border-t-0"
        />
      </div>
    </>
  );
}
