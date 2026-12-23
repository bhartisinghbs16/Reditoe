"use client";

import * as React from "react";
import { Download, FileText, Files, Loader2, Receipt, X } from "lucide-react";
import { toast } from "sonner";
import { IdentityCell, StackedCell } from "@/components/common/cells";
import {
  DataTable,
  TablePagination,
  type Column,
} from "@/components/common/data-table";
import { FilterBar, FilterSelect, SearchField } from "@/components/common/filter-bar";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { currency, date as formatDate, dateTime } from "@/lib/format";
import { usePaymentStatements } from "@/lib/queries";
import { useListState } from "@/lib/use-list-state";
import type { PaymentStatement } from "@/lib/types";

const PAYEE_OPTIONS = [
  { value: "vendor", label: "Vendors" },
  { value: "rider", label: "Delivery partners" },
];

type Document = PaymentStatement["documents"][number];

/**
 * The three documents a statement can carry, each with its own button. They
 * used to sit behind one "Documents (3)" menu; the client asked for them side
 * by side so each can be fetched on its own.
 */
const KINDS = [
  { type: "statement", label: "Statement", icon: FileText },
  { type: "fee_invoice", label: "Fee invoice", icon: Receipt },
  { type: "order_invoices", label: "Order invoices", icon: Files },
] as const;

type Kind = (typeof KINDS)[number]["type"];

const fileName = (statement: PaymentStatement, document: Document) =>
  `${statement.number}-${document.type}${document.part > 1 ? `-${document.part}` : ""}.pdf`;

async function downloadDocument(statement: PaymentStatement, document: Document) {
  await api.download(
    `/admin/invoices/payment-statements/${statement.id}/file`,
    fileName(statement, document),
    { query: { type: document.type, part: document.part } }
  );
}

/**
 * Downloads one after another rather than all at once: the browser asks once
 * whether the site may save several files, and the API renders each PDF in
 * turn instead of a burst of them together.
 */
async function downloadAll(items: Array<[PaymentStatement, Document]>) {
  let failed = 0;
  for (const [statement, document] of items) {
    try {
      await downloadDocument(statement, document);
    } catch {
      failed += 1;
    }
  }
  return failed;
}

function DocumentButtons({ statement }: { statement: PaymentStatement }) {
  const [busy, setBusy] = React.useState<Kind | null>(null);

  async function run(type: Kind, label: string) {
    const parts = statement.documents.filter((document) => document.type === type);
    setBusy(type);
    const failed = await downloadAll(parts.map((document) => [statement, document]));
    setBusy(null);
    if (failed) toast.error(`Could not download: ${label}`);
  }

  return (
    <div className="flex items-center justify-end gap-1.5">
      {KINDS.map(({ type, label, icon: Icon }) => {
        const parts = statement.documents.filter((document) => document.type === type);
        // A delivery partner's statement has no fee or order invoices; an
        // empty slot keeps the columns lined up with the vendor rows.
        if (!parts.length) return <span key={type} className="w-[6.75rem]" aria-hidden />;
        const detail = parts.map((document) => document.detail).join(", ");
        return (
          <Button
            key={type}
            variant="outline"
            size="sm"
            className="w-[6.75rem] justify-start"
            disabled={busy !== null}
            title={`${label}: ${detail}`}
            aria-label={`Download ${label.toLowerCase()} for ${statement.payeeName ?? statement.number}`}
            onClick={() => void run(type, label)}
          >
            {busy === type ? <Loader2 className="animate-spin" /> : <Icon />}
            {label}
          </Button>
        );
      })}
    </div>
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
      // The number is long and has no spaces; it wraps so the downloads stay in view.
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
    header: "Download",
    align: "right",
    cell: (row) => <DocumentButtons statement={row} />,
  },
];

/** What Process Payment has issued, newest first, with every PDF one click away. */
export function PaymentStatements() {
  const list = useListState({ payeeType: "" });
  const query = usePaymentStatements(list.params);
  const rows = React.useMemo(() => query.data?.items ?? [], [query.data]);

  // Kept by id with the row itself, so a choice made on page 1 is still
  // there, and still downloadable, after moving to page 2.
  const [chosen, setChosen] = React.useState<Map<string, PaymentStatement>>(new Map());
  const [busy, setBusy] = React.useState<Kind | "all" | null>(null);

  function onSelectedChange(ids: string[]) {
    setChosen((current) => {
      const next = new Map(current);
      for (const row of rows) {
        if (ids.includes(row.id)) next.set(row.id, row);
        else next.delete(row.id);
      }
      return next;
    });
  }

  function selectAllOnPage() {
    onSelectedChange(rows.map((row) => row.id));
  }

  async function downloadChosen(kind: Kind | "all") {
    const items: Array<[PaymentStatement, Document]> = [];
    for (const statement of chosen.values()) {
      for (const document of statement.documents) {
        if (kind === "all" || document.type === kind) items.push([statement, document]);
      }
    }
    if (!items.length) {
      toast.info("None of the selected statements has that document.");
      return;
    }
    setBusy(kind);
    const failed = await downloadAll(items);
    setBusy(null);
    const done = items.length - failed;
    if (failed) toast.error(`${done} of ${items.length} files downloaded; ${failed} failed.`);
    else toast.success(`${done} ${done === 1 ? "file" : "files"} downloaded`);
  }

  const count = chosen.size;
  const allOnPage = rows.length > 0 && rows.every((row) => chosen.has(row.id));

  return (
    <>
      <DataTable
        columns={COLUMNS}
        rows={rows}
        rowKey={(row) => row.id}
        loading={query.isPending}
        error={query.error}
        onRetry={() => query.refetch()}
        selectable
        selected={[...chosen.keys()]}
        onSelectedChange={onSelectedChange}
        emptyTitle="No payment statements yet"
        emptyDescription="Use Process Payment to create the invoices and statements for a billing period."
        toolbar={
          <div className="space-y-3">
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
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Button
                variant="outline"
                size="sm"
                disabled={!rows.length || allOnPage}
                onClick={selectAllOnPage}
              >
                Select all
              </Button>
              {count > 0 ? (
                <>
                  <span className="tabular-nums text-muted-foreground">
                    {count} selected
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setChosen(new Map())}
                    aria-label="Clear the selection"
                  >
                    <X />
                    Clear
                  </Button>
                  <span className="mx-1 h-5 w-px bg-border" aria-hidden />
                  <span className="text-muted-foreground">Download for selected:</span>
                  {KINDS.map(({ type, label, icon: Icon }) => (
                    <Button
                      key={type}
                      variant="outline"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() => void downloadChosen(type)}
                    >
                      {busy === type ? <Loader2 className="animate-spin" /> : <Icon />}
                      {label}
                    </Button>
                  ))}
                  <Button
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => void downloadChosen("all")}
                  >
                    {busy === "all" ? <Loader2 className="animate-spin" /> : <Download />}
                    All documents
                  </Button>
                </>
              ) : (
                <span className="text-muted-foreground">
                  Tick restaurants or partners to download their documents together.
                </span>
              )}
            </div>
          </div>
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
