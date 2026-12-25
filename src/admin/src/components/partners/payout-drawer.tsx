"use client";

import * as React from "react";
import Link from "next/link";
import { Wallet } from "lucide-react";
import { SegmentedTabs } from "@/components/common/filter-bar";
import { StatusBadge } from "@/components/common/status-badge";
import { PayoutStatementButton } from "@/components/partners/payout-statement-button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useRiderPayouts, type PartnerFinance } from "@/lib/queries";
import {
  currency,
  date as formatDate,
  dateTime,
  initials,
  number as formatNumber,
  phone as formatPhone,
  shortId,
} from "@/lib/format";
import { cn } from "@/lib/utils";

/** One partner's earnings, bank account and what they have been paid. */

const TABS = [
  { label: "Earnings", value: "earnings" },
  { label: "Bank & payouts", value: "payouts" },
  { label: "Deliveries", value: "deliveries" },
];

function Line({
  label,
  hint,
  value,
  strong,
  danger,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  value: React.ReactNode;
  strong?: boolean;
  danger?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-3 py-2 text-[0.8125rem] not-last:border-b not-last:border-border/70">
      <span className={cn("min-w-0", strong && "font-semibold")}>
        {label}
        {hint && <span className="block text-[0.6875rem] text-muted-foreground">{hint}</span>}
      </span>
      <span
        className={cn(
          "shrink-0 text-right font-medium tabular-nums",
          strong && "font-semibold",
          danger && "text-danger-foreground"
        )}
      >
        {value}
      </span>
    </div>
  );
}

export function PayoutDrawer({
  partner,
  onClose,
}: {
  partner: PartnerFinance | null;
  onClose: () => void;
}) {
  if (!partner) return null;
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      {/* Keyed on the partner so opening a different row starts on the first tab. */}
      <PayoutBody key={partner._id} partner={partner} />
    </Sheet>
  );
}

function PayoutBody({ partner }: { partner: PartnerFinance }) {
  const [tab, setTab] = React.useState("earnings");
  const details = useRiderPayouts(partner._id);
  const bank = details.data?.bank;

  return (
    <SheetContent className="w-full sm:max-w-lg">
      <SheetHeader>
        <SheetTitle>Earnings and payouts</SheetTitle>
      </SheetHeader>

      <div className="flex-1 space-y-4 overflow-y-auto px-4 pb-4">
        <div className="flex items-start gap-2.5">
          <Avatar className="size-11">
            <AvatarImage src={partner.image ?? undefined} alt="" />
            <AvatarFallback>{initials(partner.name)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <Link
              href={`/partners/${partner._id}`}
              className="truncate text-[0.9375rem] font-semibold hover:underline"
            >
              {partner.name}
            </Link>
            <p className="mt-0.5 text-[0.75rem] text-muted-foreground">
              {partner.riderId ?? shortId(partner._id, "RDTP")} · {formatPhone(partner.phone)}
            </p>
          </div>
          {partner.isBlocked && <StatusBadge status="blocked" />}
        </div>

        <SegmentedTabs value={tab} onChange={setTab} options={TABS} />

        {tab === "earnings" && (
          <>
            <div>
              <Line
                label="Delivery fees"
                hint={`${formatNumber(partner.deliveries)} deliveries`}
                value={currency(partner.deliveryFees, true)}
              />
              <Line label="Incentives" value={currency(partner.incentives, true)} />
              <Line
                label="Penalties"
                value={partner.penalties > 0 ? `−${currency(partner.penalties, true)}` : currency(0, true)}
                danger={partner.penalties > 0}
              />
              <Line label="Earned" value={currency(partner.earned, true)} strong />
            </div>
            <div>
              <Line
                label="Paid out"
                hint={partner.lastPaidAt ? `Last on ${formatDate(partner.lastPaidAt)}` : undefined}
                value={currency(partner.paidOut, true)}
              />
              <Line label="Asked for, not paid yet" value={currency(partner.awaiting, true)} />
              <Line label="In their wallet" value={currency(partner.inWallet, true)} strong />
            </div>
          </>
        )}

        {tab !== "earnings" && details.isPending && <Skeleton className="h-48 w-full" />}
        {tab !== "earnings" && details.isError && (
          <p className="text-[0.8125rem] text-danger-foreground">
            {details.error instanceof Error ? details.error.message : "Couldn't load this."}{" "}
            <button type="button" className="font-medium underline" onClick={() => details.refetch()}>
              Try again
            </button>
          </p>
        )}

        {tab === "payouts" && details.data && (
          <>
            {bank?.accountNumberLast4 ? (
              <div>
                <Line label="Account holder" value={bank.accountHolderName ?? "—"} />
                <Line label="Bank" value={bank.bankName ?? "—"} />
                <Line label="Account number" value={`••••${bank.accountNumberLast4}`} />
                <Line label="IFSC" value={bank.ifsc ?? "—"} />
                <Line label="Checked" value={bank.verified ? "Yes" : "Not yet"} />
              </div>
            ) : (
              <p className="text-[0.8125rem] text-muted-foreground">
                This partner has not added a bank account.
              </p>
            )}
            <div>
              <p className="text-[0.8125rem] font-semibold">Withdrawals</p>
              {details.data.payouts.length === 0 ? (
                <p className="mt-1 text-[0.8125rem] text-muted-foreground">None yet.</p>
              ) : (
                details.data.payouts.map((payout) => (
                  <Line
                    key={payout.id}
                    label={
                      <StatusBadge
                        status={payout.status === "processed" ? "paid" : payout.status}
                      />
                    }
                    hint={dateTime(payout.processedAt ?? payout.requestedAt)}
                    value={currency(payout.amount, true)}
                  />
                ))
              )}
            </div>
          </>
        )}

        {tab === "deliveries" && details.data && (
          <div>
            {details.data.transactions.length === 0 ? (
              <p className="text-[0.8125rem] text-muted-foreground">No deliveries yet.</p>
            ) : (
              details.data.transactions.map((entry) => (
                <Line
                  key={entry.id}
                  label={entry.orderNumber ?? "Delivery"}
                  hint={dateTime(entry.at)}
                  value={currency(entry.total, true)}
                />
              ))
            )}
          </div>
        )}

        <div>
          <p className="mb-2 text-[0.8125rem] font-semibold">Payout statement (PDF)</p>
          <PayoutStatementButton riderId={partner._id} />
        </div>
      </div>

      <SheetFooter className="flex-row justify-end">
        <Button asChild>
          <Link href="/partners/withdrawals">
            <Wallet className="size-4" />
            Withdrawal requests
          </Link>
        </Button>
      </SheetFooter>
    </SheetContent>
  );
}
