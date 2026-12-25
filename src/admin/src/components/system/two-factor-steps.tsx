"use client";

import * as React from "react";
import Image from "next/image";
import { Check, Copy, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";

/**
 * The two screens of setting up two-step sign-in, shared by the sign-in page
 * (the first time) and Profile (moving to a new phone).
 *
 * Scan, prove a code can be read back, then save the recovery codes. Nothing
 * is switched on until the middle step passes, so a QR that did not scan
 * properly cannot lock somebody out of the console they administer.
 */

export function AuthenticatorSetup({
  qr,
  secret,
  busy,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  qr: string;
  secret: string;
  busy: boolean;
  confirmLabel: string;
  onConfirm: (code: string) => void;
  onCancel: () => void;
}) {
  const [code, setCode] = React.useState("");

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        onConfirm(code.trim());
      }}
    >
      <ol className="ml-4 list-decimal space-y-1 text-sm text-muted-foreground">
        <li>Install Google Authenticator or Microsoft Authenticator on your phone.</li>
        <li>In the app, add an account and scan this code.</li>
        <li>Type the 6-digit code it shows below.</li>
      </ol>

      <div className="flex flex-wrap items-start gap-4">
        <Image
          src={qr}
          alt="Scan this with your authenticator app"
          width={180}
          height={180}
          unoptimized
          className="rounded-lg border border-border bg-white p-2"
        />
        <div className="min-w-48 flex-1 space-y-3">
          <div>
            <p className="text-[0.8125rem] font-medium">Cannot scan?</p>
            <p className="mt-1 font-mono text-[0.8125rem] break-all">{secret}</p>
            <p className="mt-0.5 text-[0.75rem] text-muted-foreground">
              Type this key into the app instead.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="totp">Code from the app</Label>
            <Input
              id="totp"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="123456"
              inputMode="numeric"
              autoComplete="one-time-code"
              className="h-10 max-w-40 text-center tracking-[0.3em]"
            />
          </div>
        </div>
      </div>

      <div className="flex gap-2">
        <Button type="submit" disabled={code.replace(/\D/g, "").length !== 6 || busy}>
          {busy ? "Checking…" : confirmLabel}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Shown once, straight after switching on, and never again. */
export function RecoveryCodes({
  codes,
  doneLabel,
  onDone,
}: {
  codes: string[];
  doneLabel: string;
  onDone: () => void;
}) {
  const [saved, setSaved] = React.useState(false);
  const [copied, setCopied] = React.useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard is blocked in some browsers; the codes are on screen anyway.
      toast.message("Select the codes and copy them manually.");
    }
  };

  return (
    <div className="space-y-3">
      <Alert>
        <TriangleAlert className="size-4" />
        <AlertDescription>
          <strong>Save these recovery codes now.</strong> They are shown only this
          once. If you lose your phone, each one signs you in a single time.
        </AlertDescription>
      </Alert>

      <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-muted/30 p-3 font-mono text-sm">
        {codes.map((entry) => (
          <span key={entry}>{entry}</span>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" size="sm" onClick={copy}>
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          {copied ? "Copied" : "Copy all"}
        </Button>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={saved}
            onChange={(event) => setSaved(event.target.checked)}
          />
          I have saved these somewhere safe
        </label>
        <Button type="button" size="sm" className="ml-auto" disabled={!saved} onClick={onDone}>
          {doneLabel}
        </Button>
      </div>
    </div>
  );
}
