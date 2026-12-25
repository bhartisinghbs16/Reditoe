"use client";

import * as React from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";

/** Pieces the notification and campaign forms share. */

export const TITLE_LIMIT = 60;
export const MESSAGE_LIMIT = 160;

export function ComposeField({
  label,
  htmlFor,
  required,
  error,
  hint,
  counter,
  children,
  className,
}: {
  label: string;
  htmlFor?: string;
  required?: boolean;
  error?: string;
  hint?: string;
  counter?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={htmlFor}>
        {label}
        {required && <span className="text-primary"> *</span>}
      </Label>
      {children}
      <div className="flex justify-between gap-3 text-[0.75rem]">
        <p className={error ? "text-danger-foreground" : "text-muted-foreground"}>
          {error ?? hint}
        </p>
        {counter && (
          <p className="shrink-0 text-muted-foreground tabular-nums">{counter}</p>
        )}
      </div>
    </div>
  );
}

export function SummaryRow({ label, value }: { label: string; value?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5 text-[0.8125rem] not-last:border-b not-last:border-border/70">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 text-right font-medium break-words">{value || "—"}</span>
    </div>
  );
}

/** How the message reads on a phone, at its real width. */
export function PhonePreview({ title, message }: { title: string; message: string }) {
  return (
    <div className="rounded-2xl bg-slate-900 p-4 text-white">
      <p className="mt-2 text-center text-3xl font-light">9:41</p>
      <div className="mt-4 rounded-xl bg-white/95 p-2.5 text-slate-900">
        <div className="flex items-center gap-1.5">
          <span className="flex size-4 items-center justify-center rounded bg-primary text-[0.5rem] font-bold text-primary-foreground">
            R
          </span>
          <span className="text-[0.6875rem] font-semibold">Reditoe</span>
          <span className="ml-auto text-[0.625rem] text-slate-500">now</span>
        </div>
        <p className="mt-1 text-[0.75rem] font-semibold break-words">
          {title || "Your title appears here"}
        </p>
        <p className="mt-0.5 text-[0.6875rem] break-words whitespace-pre-line text-slate-700">
          {message || "And the message beneath it"}
        </p>
      </div>
    </div>
  );
}

export type SendMode = "now" | "later";

/** A `datetime-local` value read as Indian time, whatever the computer is set to. */
export function indianTimeToIso(value: string) {
  const parsed = new Date(`${value}:00+05:30`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/** Why a chosen time cannot be used, or undefined when it can. */
export function sendTimeProblem(mode: SendMode, sendAt: string) {
  if (mode === "now") return undefined;
  const iso = sendAt ? indianTimeToIso(sendAt) : null;
  if (!iso) return "Pick the date and time to send it.";
  if (new Date(iso).getTime() <= Date.now()) return "Pick a time that is still to come.";
  return undefined;
}

export function WhenToSend({
  mode,
  sendAt,
  error,
  onMode,
  onSendAt,
}: {
  mode: SendMode;
  sendAt: string;
  error?: string;
  onMode: (mode: SendMode) => void;
  onSendAt: (value: string) => void;
}) {
  return (
    <>
      <RadioGroup
        value={mode}
        onValueChange={(value) => onMode(value as SendMode)}
        className="grid gap-3 sm:grid-cols-2"
      >
        {[
          { value: "now", title: "Send now", hint: "Goes out as soon as you press Send." },
          { value: "later", title: "Schedule", hint: "Goes out by itself at the time you pick." },
        ].map((option) => (
          <label
            key={option.value}
            htmlFor={`send-${option.value}`}
            className={cn(
              "flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition-colors",
              mode === option.value
                ? "border-primary bg-primary/5"
                : "border-border hover:bg-muted/50"
            )}
          >
            <RadioGroupItem value={option.value} id={`send-${option.value}`} className="mt-0.5" />
            <span className="min-w-0 flex-1">
              <span className="block text-[0.8125rem] font-medium">{option.title}</span>
              <span className="block text-[0.6875rem] text-muted-foreground">
                {option.hint}
              </span>
            </span>
          </label>
        ))}
      </RadioGroup>
      {mode === "later" && (
        <ComposeField
          label="Date and time (India)"
          htmlFor="send-at"
          required
          error={error}
          className="mt-4 sm:max-w-xs"
        >
          <Input
            id="send-at"
            type="datetime-local"
            value={sendAt}
            aria-invalid={Boolean(error)}
            onChange={(event) => onSendAt(event.target.value)}
          />
        </ComposeField>
      )}
    </>
  );
}
