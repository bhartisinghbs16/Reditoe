"use client";

import * as React from "react";
import { toast } from "sonner";
import { Panel } from "@/components/common/panel";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useUpdateCustomer } from "@/lib/queries";

/** What staff want the next person to know about a customer. Never sent to the app. */
export function CustomerNotes({ customerId, saved }: { customerId: string; saved?: string }) {
  const update = useUpdateCustomer();
  const [typed, setTyped] = React.useState<string | null>(null);
  const value = typed ?? saved ?? "";

  return (
    <Panel title="Customer Notes">
      <Textarea
        rows={3}
        maxLength={2000}
        aria-label="Customer notes"
        value={value}
        placeholder="Prefers a call before delivery…"
        onChange={(event) => setTyped(event.target.value)}
      />
      <div className="mt-2 flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">Only your team sees this.</p>
        <Button
          size="sm"
          disabled={value === (saved ?? "") || update.isPending}
          onClick={() =>
            update
              .mutateAsync({ id: customerId, adminNotes: value.trim() })
              .then(() => {
                setTyped(null);
                toast.success("Note saved");
              })
              .catch((error: unknown) =>
                toast.error(error instanceof Error ? error.message : "Couldn't save the note")
              )
          }
        >
          {update.isPending ? "Saving…" : "Save note"}
        </Button>
      </div>
    </Panel>
  );
}
