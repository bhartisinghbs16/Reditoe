"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  Plug,
  ShieldAlert,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/page-header";
import { Panel } from "@/components/common/panel";
import { StatusBadge } from "@/components/common/status-badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { API_BASE_URL } from "@/lib/api";
import { useIntegrationStatus, type IntegrationStatus } from "@/lib/queries";
import { cn } from "@/lib/utils";

/**
 * How to connect a service.
 *
 * Keys are never typed here: anything saved from the console is readable by
 * every admin session. This names the exact variables to set on the hosting,
 * gives the webhook address, and shows whether the server found the keys.
 */

interface Provider {
  value: keyof IntegrationStatus;
  label: string;
  category: string;
  /** Environment variables read for this service, and which app reads them. */
  env: string[];
  /** Set when the key goes on the admin site as well as the server. */
  note?: string;
  /** Path the provider calls back on, appended to the API base. */
  webhook?: string;
  docs: string;
}

const PROVIDERS: Provider[] = [
  {
    value: "razorpay",
    label: "Razorpay",
    category: "Payment gateway",
    env: ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"],
    webhook: "/webhooks/razorpay",
    docs: "https://razorpay.com/docs/webhooks/",
  },
  {
    value: "maps",
    label: "Google Maps",
    category: "Maps & location",
    env: ["GOOGLE_MAPS_API_KEY", "NEXT_PUBLIC_GOOGLE_MAPS_API_KEY"],
    note: "The first goes on the server, for distances and addresses. The second goes on this admin site, for the maps here, and the admin site must be built again after it is added.",
    docs: "https://developers.google.com/maps/documentation",
  },
  {
    value: "sms",
    label: "SMS (MSG91)",
    category: "Messaging",
    env: ["SMS_PROVIDER", "MSG91_AUTH_KEY", "MSG91_TEMPLATE_ID", "MSG91_SENDER_ID"],
    note: "Set SMS_PROVIDER to msg91.",
    docs: "https://docs.msg91.com/",
  },
  {
    value: "email",
    label: "Email (Brevo)",
    category: "Messaging",
    env: ["BREVO_API_KEY", "EMAIL_FROM"],
    docs: "https://developers.brevo.com/",
  },
  {
    value: "push",
    label: "Push notifications (Firebase)",
    category: "Messaging",
    env: ["FIREBASE_PROJECT_ID", "FIREBASE_CLIENT_EMAIL", "FIREBASE_PRIVATE_KEY"],
    docs: "https://firebase.google.com/docs/cloud-messaging",
  },
];

const CATEGORIES = [...new Set(PROVIDERS.map((entry) => entry.category))];

const STEPS = [
  { title: "Pick the service", hint: "This page then lists what it needs." },
  { title: "Add the variables on the hosting", hint: "In Railway, under Variables." },
  { title: "Add the webhook address", hint: "Only for services that call back." },
  { title: "Check it connected", hint: "The state below turns to Connected." },
];

function CopyRow({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2">
      <code className="min-w-0 flex-1 truncate font-mono text-[0.75rem]">{value}</code>
      <button
        type="button"
        aria-label={`Copy ${label}`}
        className="shrink-0 rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            toast.success(`${label} copied`);
          } catch {
            toast.error("Couldn't copy to the clipboard");
          }
        }}
      >
        <Copy className="size-3.5" />
      </button>
    </div>
  );
}

export default function AddIntegrationPage() {
  const status = useIntegrationStatus();
  const [category, setCategory] = React.useState(CATEGORIES[0]);
  const [providerValue, setProviderValue] = React.useState<string>(PROVIDERS[0].value);

  const inCategory = PROVIDERS.filter((entry) => entry.category === category);
  const provider =
    inCategory.find((entry) => entry.value === providerValue) ?? inCategory[0];

  const webhookUrl = provider?.webhook ? `${API_BASE_URL}${provider.webhook}` : null;

  const connected = (key: keyof IntegrationStatus) =>
    key === "maps"
      ? Boolean(process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY)
      : Boolean(status.data?.[key]?.configured);

  return (
    <>
      <PageHeader
        title="Connect a service"
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Settings", href: "/system/settings" },
          { label: "Integrations", href: "/system/settings" },
          { label: "Connect a service" },
        ]}
        actions={
          <Button asChild variant="outline" size="lg">
            <Link href="/system/settings">
              <ArrowLeft className="size-4" />
              Back to Settings
            </Link>
          </Button>
        }
      />

      <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex flex-col gap-3">
          <p className="flex items-start gap-2 rounded-xl bg-warning-muted px-3.5 py-3 text-[0.8125rem] text-warning-foreground">
            <ShieldAlert className="mt-0.5 size-4 shrink-0" />
            <span>
              Never paste a key into this console or into a chat. Keys go into the
              variables on your hosting.
            </span>
          </p>

          <Panel
            title="1. Select Integration"
            description="Choose the service you want to connect."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="category">Integration category</Label>
                <Select
                  value={category}
                  onValueChange={(next) => {
                    setCategory(next);
                    const first = PROVIDERS.find((entry) => entry.category === next);
                    if (first) setProviderValue(first.value);
                  }}
                >
                  <SelectTrigger id="category" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CATEGORIES.map((entry) => (
                      <SelectItem key={entry} value={entry}>
                        {entry}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="provider">Select integration</Label>
                <Select value={provider?.value} onValueChange={setProviderValue}>
                  <SelectTrigger id="provider" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {inCategory.map((entry) => (
                      <SelectItem key={entry.value} value={entry.value}>
                        {entry.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {provider && (
              <p className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3 text-[0.8125rem]">
                <span className="text-muted-foreground">Now:</span>
                <StatusBadge
                  status={connected(provider.value) ? "active" : "inactive"}
                  label={
                    status.isPending
                      ? "Checking…"
                      : status.isError
                        ? "Couldn't check"
                        : connected(provider.value)
                          ? "Connected"
                          : "Not connected"
                  }
                />
              </p>
            )}
          </Panel>

          <Panel
            title="2. Connection Details"
            description="What to set, and where."
          >
            <div>
              <p className="text-[0.8125rem] font-medium">
                Variables to add on the hosting
              </p>
              <p className="mt-0.5 text-[0.75rem] text-muted-foreground">
                {provider?.note ?? "They go on the server, which restarts by itself."}
              </p>
              <div className="mt-2 space-y-2">
                {provider?.env.map((name) => (
                  <CopyRow key={name} value={name} label={name} />
                ))}
              </div>
            </div>

            {webhookUrl && (
              <div className="mt-4 border-t border-border pt-3">
                <p className="text-[0.8125rem] font-medium">Webhook URL</p>
                <p className="mt-0.5 text-[0.75rem] text-muted-foreground">
                  Paste this into {provider.label}&apos;s dashboard.
                </p>
                <div className="mt-2">
                  <CopyRow value={webhookUrl} label="Webhook URL" />
                </div>
              </div>
            )}

            {!webhookUrl && (
              <p className="mt-4 border-t border-border pt-3 text-[0.75rem] text-muted-foreground">
                {provider?.label} doesn&apos;t call back — there is no webhook to
                configure.
              </p>
            )}
          </Panel>

          <Panel title="3. Check it">
            <p className="text-[0.8125rem] text-muted-foreground">
              Once the server is back up, reload this page. The state above should say
              Connected.
            </p>
            <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-3">
              <Button asChild variant="outline" size="sm">
                <Link href="/system/settings">
                  <Plug className="size-3.5" />
                  Open the Integrations tab
                </Link>
              </Button>
              {provider?.docs && (
                <Button asChild variant="outline" size="sm">
                  <a href={provider.docs} target="_blank" rel="noreferrer">
                    <ExternalLink className="size-3.5" />
                    {provider.label} documentation
                  </a>
                </Button>
              )}
            </div>
          </Panel>
        </div>

        <div className="flex flex-col gap-3">
          <Panel title="Steps">
            <ol className="space-y-3">
              {STEPS.map((step, index) => (
                <li key={step.title} className="flex items-start gap-2.5">
                  <span
                    className={cn(
                      "flex size-6 shrink-0 items-center justify-center rounded-full text-[0.625rem] font-semibold",
                      "bg-muted text-muted-foreground"
                    )}
                  >
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[0.8125rem] font-medium">
                      {step.title}
                    </span>
                    <span className="block text-[0.6875rem] text-muted-foreground">
                      {step.hint}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          </Panel>

          <Panel title="Supported Services">
            <ul className="space-y-2">
              {PROVIDERS.map((entry) => (
                <li key={entry.value} className="flex items-center gap-2.5">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted">
                    <Plug className="size-3.5 text-muted-foreground" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.8125rem] font-medium">
                      {entry.label}
                    </span>
                    <span className="block text-[0.6875rem] text-muted-foreground">
                      {entry.category}
                    </span>
                  </span>
                  {connected(entry.value) ? (
                    <Check className="size-3.5 shrink-0 text-emerald-600" />
                  ) : null}
                </li>
              ))}
            </ul>
            <p className="mt-3 border-t border-border pt-2.5 text-[0.75rem] text-muted-foreground">
              A tick means keys are in place.
            </p>
          </Panel>
        </div>
      </div>
    </>
  );
}
