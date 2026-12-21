"use client";

import * as React from "react";
import { FileCheck2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useProcessPayment } from "@/lib/queries";
import type { ProcessPaymentResult } from "@/lib/types";

/** Today, and days before it, as India dates: that is how the server reads them. */
const indiaDay = (daysAgo = 0) =>
  new Date(Date.now() - daysAgo * 86400000).toLocaleDateString("en-CA", {
    timeZone: "Asia/Kolkata",
  });

const PAYEES = [
  { value: "all", label: "Vendors and delivery partners" },
  { value: "vendors", label: "Vendors only" },
  { value: "riders", label: "Delivery partners only" },
];

/**
 * Issues the invoices and payment statements for a billing period.
 *
 * They are listed here and appear in the vendors' and delivery partners' apps
 * at the same moment. It does not send money, and the dialog says so.
 */
export function ProcessPaymentButton({ onIssued }: { onIssued: () => void }) {
  const [open, setOpen] = React.useState(false);
  const [from, setFrom] = React.useState(() => indiaDay(6));
  const [to, setTo] = React.useState(() => indiaDay());
  const [payees, setPayees] = React.useState("all");
  const [result, setResult] = React.useState<ProcessPaymentResult | null>(null);
  const process = useProcessPayment();

  function change(next: boolean) {
    if (process.isPending) return;
    setOpen(next);
    if (next) {
      setResult(null);
      process.reset();
    } else if (result && result.vendors + result.riders > 0) {
      onIssued();
    }
  }

  async function run(event: React.FormEvent) {
    event.preventDefault();
    setResult(null);
    try {
      const done = await process.mutateAsync({ from, to, payees });
      const issued = done.vendors + done.riders;
      if (issued > 0 && done.skipped.length === 0) {
        toast.success(
          `Issued ${done.vendors} vendor and ${done.riders} delivery partner ${
            issued === 1 ? "statement" : "statements"
          }`
        );
        setOpen(false);
        onIssued();
      } else {
        setResult(done);
      }
    } catch {
      // Shown in the dialog, beside the dates it is about.
    }
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogTrigger asChild>
        <Button size="lg">
          <FileCheck2 className="size-4" />
          Process Payment
        </Button>
      </DialogTrigger>

      <DialogContent className="max-w-lg">
        <form onSubmit={run} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Process Payment</DialogTitle>
            <DialogDescription>
              Creates the invoices and payment statements for the period and shows them in the
              Vendor and Delivery apps. It does not transfer any money.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="payment-from">From</Label>
              <Input
                id="payment-from"
                type="date"
                required
                value={from}
                max={to}
                onChange={(event) => setFrom(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="payment-to">To</Label>
              <Input
                id="payment-to"
                type="date"
                required
                value={to}
                min={from}
                max={indiaDay()}
                onChange={(event) => setTo(event.target.value)}
              />
            </div>
          </div>

          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">Issue to</legend>
            <RadioGroup value={payees} onValueChange={setPayees}>
              {PAYEES.map((option) => (
                <Label key={option.value} className="flex items-center gap-2 font-normal">
                  <RadioGroupItem value={option.value} />
                  {option.label}
                </Label>
              ))}
            </RadioGroup>
          </fieldset>

          <p className="text-[0.75rem] text-muted-foreground">
            Orders already on an earlier statement are left out, so no order is billed twice.
          </p>

          <div aria-live="polite" className="space-y-2 empty:hidden">
            {process.error && (
              <p className="rounded-lg bg-danger-muted px-3 py-2 text-[0.8125rem] text-danger-foreground">
                {process.error instanceof Error
                  ? process.error.message
                  : "The payment could not be processed. Please try again."}
              </p>
            )}
            {result && result.vendors + result.riders === 0 && result.skipped.length === 0 && (
              <p className="rounded-lg bg-muted px-3 py-2 text-[0.8125rem]">
                Nothing new to process. There are no completed orders in this period that are not
                already on a statement.
              </p>
            )}
            {result && result.skipped.length > 0 && (
              <div className="rounded-lg bg-muted px-3 py-2 text-[0.8125rem]">
                <p>
                  Issued {result.vendors + result.riders}, left out {result.skipped.length}:
                </p>
                <ul className="mt-1 max-h-32 list-disc overflow-y-auto pl-4">
                  {result.skipped.map((entry, index) => (
                    <li key={index}>
                      {entry.name}: {entry.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={process.isPending}
              onClick={() => change(false)}
            >
              {result ? "Close" : "Cancel"}
            </Button>
            <Button type="submit" disabled={process.isPending}>
              {process.isPending && <Loader2 className="size-4 animate-spin" />}
              {process.isPending ? "Processing…" : "Process Payment"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
