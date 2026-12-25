"use client";

import * as React from "react";
import { Check, X } from "lucide-react";
import { toast } from "sonner";
import { CreateDialog } from "@/components/common/create-dialog";
import { Button } from "@/components/ui/button";
import { useAdminAction } from "@/lib/queries";
import { currency } from "@/lib/format";
import type { Refund } from "@/lib/types";

/**
 * Approve or reject a refund that is waiting. Approving sends the money at
 * once, so the dialog says where it goes and asks before doing it.
 */
export function RefundActions({ refund, className }: { refund: Refund; className?: string }) {
  const act = useAdminAction(["refunds", "orders", "customers", "dashboard"]);
  const [asking, setAsking] = React.useState<"approve" | "reject" | null>(null);

  if ((refund.status ?? "").toLowerCase() !== "pending") return null;

  const amount = currency(refund.amount, true);
  const destinations = [
    ...(refund.paidOnline
      ? [{ value: "original_payment", label: "Back to the card or UPI they paid with" }]
      : []),
    { value: "wallet", label: "Their Reditoe wallet" },
  ];

  return (
    <div
      className={className ?? "flex flex-wrap justify-end gap-2"}
      onClick={(event) => event.stopPropagation()}
    >
      <Button size="sm" onClick={() => setAsking("approve")}>
        <Check className="size-3.5" />
        Approve
      </Button>
      <Button variant="outline" size="sm" onClick={() => setAsking("reject")}>
        <X className="size-3.5" />
        Reject
      </Button>

      <CreateDialog
        open={asking === "approve"}
        onOpenChange={(open) => !open && setAsking(null)}
        title={`Refund ${amount}?`}
        description="The money is sent as soon as you confirm, and cannot be taken back."
        submitLabel={`Refund ${amount}`}
        initial={{
          refundMethod: refund.method === "wallet" || !refund.paidOnline ? "wallet" : "original_payment",
        }}
        fields={[
          {
            name: "refundMethod",
            label: "Send it to",
            type: "select",
            required: true,
            options: destinations,
            hint: refund.paidOnline
              ? undefined
              : "This order was not paid online, so there is no payment to send it back to.",
          },
          { name: "notes", label: "Note", type: "textarea", placeholder: "Seen by your team only" },
        ]}
        onSubmit={async (values) => {
          await act.mutateAsync({
            path: `/admin/refunds/${refund._id}/approve`,
            body: { refundMethod: values.refundMethod, notes: values.notes?.trim() || undefined },
          });
          toast.success(`${amount} refunded`);
        }}
      />

      <CreateDialog
        open={asking === "reject"}
        onOpenChange={(open) => !open && setAsking(null)}
        title="Reject this refund"
        submitLabel="Reject refund"
        fields={[
          {
            name: "reason",
            label: "Reason",
            type: "textarea",
            required: true,
            placeholder: "The restaurant confirmed every item was packed.",
          },
        ]}
        onSubmit={async (values) => {
          await act.mutateAsync({
            path: `/admin/refunds/${refund._id}/reject`,
            body: { reason: values.reason.trim() },
          });
          toast.success("Refund rejected");
        }}
      />
    </div>
  );
}
