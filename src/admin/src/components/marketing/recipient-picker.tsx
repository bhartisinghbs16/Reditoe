"use client";

import * as React from "react";
import { Check, Loader2, Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCouponRecipients } from "@/lib/queries";
import { shortId } from "@/lib/format";
import { cn } from "@/lib/utils";

/** A vendor or customer an offer is limited to. */
export interface Recipient {
  _id: string;
  name?: string;
  phone?: string;
  /** Owner and city for a vendor, email for a customer. */
  detail?: string;
  code?: string;
}

/**
 * Finds vendors or customers by ID, name or mobile number and keeps the ones
 * picked as chips. Results come from the server as the admin types, so it
 * searches everyone rather than the first page of a list.
 */
export function RecipientPicker({
  type,
  label,
  hint,
  selected,
  onChange,
}: {
  type: "vendor" | "user";
  label: string;
  hint: string;
  selected: Recipient[];
  onChange: (next: Recipient[]) => void;
}) {
  const inputId = React.useId();
  const [text, setText] = React.useState("");
  const [search, setSearch] = React.useState("");

  // One request once the typing pauses, not one for every letter.
  React.useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);

  const results = useCouponRecipients(type, search);
  const picked = new Set(selected.map((entry) => entry._id));
  const waiting = text.trim().length >= 2 && (results.isFetching || text.trim() !== search);
  const found = results.data ?? [];

  const toggle = (entry: Recipient) =>
    onChange(
      picked.has(entry._id)
        ? selected.filter((item) => item._id !== entry._id)
        : [...selected, entry]
    );

  return (
    <div className="space-y-2">
      <Label htmlFor={inputId}>
        {label}
        {selected.length > 0 && (
          <span className="font-normal text-muted-foreground"> ({selected.length} selected)</span>
        )}
      </Label>

      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id={inputId}
          value={text}
          className="pr-8 pl-8"
          placeholder="Search by ID, name or mobile number"
          autoComplete="off"
          onChange={(event) => setText(event.target.value)}
        />
        {waiting && (
          <Loader2 className="absolute top-1/2 right-2.5 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
        )}
      </div>

      {search.length >= 2 && text.trim().length >= 2 && (
        <div className="max-h-56 overflow-y-auto rounded-lg border border-border" aria-live="polite">
          {results.error ? (
            <p className="px-3 py-2.5 text-[0.75rem] text-danger-foreground">
              The search did not work. Change the text to try again.
            </p>
          ) : found.length === 0 ? (
            <p className="px-3 py-2.5 text-[0.75rem] text-muted-foreground">
              {waiting ? "Searching…" : `No ${type === "vendor" ? "vendor" : "user"} matches “${search}”.`}
            </p>
          ) : (
            found.map((entry) => (
              <button
                key={entry._id}
                type="button"
                aria-pressed={picked.has(entry._id)}
                onClick={() => toggle(entry)}
                className={cn(
                  "flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors not-last:border-b not-last:border-border/70 hover:bg-muted/60",
                  picked.has(entry._id) && "bg-primary/5"
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[0.8125rem] font-medium">
                    {entry.name || "No name"}
                  </span>
                  <span className="block truncate text-[0.6875rem] text-muted-foreground">
                    {[entry.phone, entry.detail, entry.code || shortId(entry._id)]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                {picked.has(entry._id) && <Check className="size-4 shrink-0 text-primary" />}
              </button>
            ))
          )}
        </div>
      )}

      {selected.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {selected.map((entry) => (
            <li
              key={entry._id}
              className="flex items-center gap-1 rounded-full border border-border bg-muted/50 py-1 pr-1 pl-2.5 text-[0.75rem]"
            >
              <span className="max-w-48 truncate">
                {entry.name || shortId(entry._id)}
                {entry.phone ? (
                  <span className="text-muted-foreground"> {entry.phone}</span>
                ) : null}
              </span>
              <button
                type="button"
                aria-label={`Remove ${entry.name || "selection"}`}
                className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => toggle(entry)}
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <p className="text-[0.75rem] text-muted-foreground">{hint}</p>
    </div>
  );
}
