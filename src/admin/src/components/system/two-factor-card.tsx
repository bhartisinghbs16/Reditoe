"use client";

import * as React from "react";
import { ShieldCheck, Smartphone, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Panel } from "@/components/common/panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { StatusBadge } from "@/components/common/status-badge";
import { AuthenticatorSetup, RecoveryCodes } from "@/components/system/two-factor-steps";
import {
  useEnableTwoFactor,
  useStartTwoFactorSetup,
  useTwoFactorStatus,
} from "@/lib/queries";

/**
 * Two-step sign-in for the person signed in.
 *
 * Every admin needs it and sets it up when signing in, so there is no switch
 * to turn it off. What is left to do here is move it to a new phone, which
 * also issues fresh recovery codes. The old phone works until the new one has
 * been proved.
 */
export function TwoFactorCard() {
  const { data, isPending } = useTwoFactorStatus();
  const start = useStartTwoFactorSetup();
  const enable = useEnableTwoFactor();

  const [setup, setSetup] = React.useState<{ qr: string; secret: string } | null>(null);
  const [codes, setCodes] = React.useState<string[] | null>(null);
  const [password, setPassword] = React.useState("");

  const on = Boolean(data?.enabled);
  const left = data?.recoveryCodesRemaining ?? 0;

  async function begin() {
    try {
      setSetup(await start.mutateAsync(on ? { password } : {}));
      setPassword("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not start setup");
    }
  }

  async function confirm(code: string) {
    try {
      const result = await enable.mutateAsync({ token: code });
      setSetup(null);
      setCodes(result.recoveryCodes);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That code was not accepted");
    }
  }

  return (
    <Panel
      title="Two-step sign-in"
      description="A code from your phone is asked for as well as your password."
    >
      {isPending ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : codes ? (
        <RecoveryCodes codes={codes} doneLabel="Done" onDone={() => setCodes(null)} />
      ) : setup ? (
        <AuthenticatorSetup
          qr={setup.qr}
          secret={setup.secret}
          busy={enable.isPending}
          confirmLabel={on ? "Use this phone" : "Turn on"}
          onConfirm={confirm}
          onCancel={() => setSetup(null)}
        />
      ) : on ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status="active" label="On" />
            <span className="text-sm text-muted-foreground">
              {left} recovery code{left === 1 ? "" : "s"} left
            </span>
          </div>

          {left <= 2 && (
            <Alert>
              <TriangleAlert className="size-4" />
              <AlertDescription>
                You are running low on recovery codes. Set up your phone again below
                to be given a fresh set.
              </AlertDescription>
            </Alert>
          )}

          <p className="border-t border-border pt-3 text-sm text-muted-foreground">
            New phone, or need new recovery codes? Set it up again.
          </p>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void begin();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="move-password" className="text-[0.8125rem]">
                Your password
              </Label>
              <Input
                id="move-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="h-9 w-56"
              />
            </div>
            <Button
              type="submit"
              variant="outline"
              size="sm"
              className="h-9"
              disabled={!password || start.isPending}
            >
              <Smartphone className="size-3.5" />
              {start.isPending ? "Preparing…" : "Set up again"}
            </Button>
          </form>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Not set up yet. You will be asked to do it the next time you sign in, or
            you can do it now.
          </p>
          <Button onClick={begin} disabled={start.isPending}>
            <ShieldCheck className="size-4" />
            {start.isPending ? "Preparing…" : "Set up two-step sign-in"}
          </Button>
        </div>
      )}
    </Panel>
  );
}
