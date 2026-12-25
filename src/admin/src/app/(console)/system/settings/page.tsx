"use client";

import * as React from "react";
import Link from "next/link";
import {
  BellRing,
  ChevronRight,
  HelpCircle,
  KeyRound,
  Loader2,
  Percent,
  Plug,
  Save,
  ScrollText,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { ErrorState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { Panel } from "@/components/common/panel";
import { StatusBadge } from "@/components/common/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { API_BASE_URL } from "@/lib/api";
import {
  useIntegrationStatus,
  useSaveSettings,
  useSettings,
  type IntegrationStatus,
} from "@/lib/queries";
import { cn } from "@/lib/utils";

/**
 * Platform settings.
 *
 * Every control here is one the server stores and acts on. The screen used to
 * carry about thirty more (maintenance mode, quiet hours, payout cycle, TDS,
 * currency, password rotation) that were sent on save, dropped by the server,
 * and showed "Settings saved" all the same.
 */

type Section = Record<string, unknown>;
type SettingsShape = Record<string, Section | undefined>;

/** A number box: where it is stored, its limits, and what a blank one means. */
interface NumberSpec {
  label: string;
  hint?: string;
  /** e.g. "distancePricing.baseFee" */
  path: string;
  min: number;
  max?: number;
  step?: string;
  /** Blank is allowed and means "no limit". */
  blank?: string;
}

const NUMBERS = {
  minimumOrder: {
    label: "Smallest order (₹)",
    hint: "Food total a customer must reach before ordering. 0 means no minimum.",
    path: "platformControls.minimumOrderValue",
    min: 0,
  },
  walletShare: {
    label: "Most of an order wallet credit can pay (%)",
    hint: "10 means a ₹500 order can use up to ₹50 of wallet credit.",
    path: "walletSettings.maxUsagePercentage",
    min: 0,
    max: 100,
  },
  gst: {
    label: "GST on commission (%)",
    path: "taxConfiguration.gst.percentage",
    min: 0,
    max: 30,
  },
  baseFee: {
    label: "Delivery fee (₹)",
    hint: "Charged on every delivery, up to the distance beside it.",
    path: "distancePricing.baseFee",
    min: 0,
  },
  thresholdKm: {
    label: "Distance the fee covers (km)",
    path: "distancePricing.thresholdKm",
    min: 0,
    step: "0.1",
  },
  perKmExtra: {
    label: "Each extra km (₹)",
    path: "distancePricing.perKmExtra",
    min: 0,
  },
  maxDeliveryFee: {
    label: "Highest delivery fee (₹)",
    path: "distancePricing.maxDeliveryFee",
    min: 0,
    blank: "No limit",
  },
  maxDeliveryKm: {
    label: "Farthest delivery (km)",
    hint: "Orders to addresses beyond this are refused.",
    path: "distancePricing.maxDeliveryKm",
    min: 0,
    step: "0.1",
    blank: "No limit",
  },
  dispatchRadius: {
    label: "How far to look for a partner (km)",
    hint: "Used once the food is ready. Before that the search widens by itself, from 1 to 5 km.",
    path: "riderDispatch.riderDispatchRadiusKm",
    min: 0.1,
    max: 50,
    step: "0.1",
  },
  requestExpiry: {
    label: "Time a partner has to accept (seconds)",
    path: "riderDispatch.requestExpirySeconds",
    min: 10,
    max: 600,
  },
  userReferral: {
    label: "Customer brings a customer (₹)",
    hint: "Paid to the customer who shared the code.",
    path: "referralSettings.userReferralAmount",
    min: 0,
  },
  vendorReferral: {
    label: "Bringing a restaurant (₹)",
    hint: "Paid once the restaurant is approved.",
    path: "referralSettings.vendorReferralAmount",
    min: 0,
  },
  riderReferral: {
    label: "Bringing a delivery partner (₹)",
    hint: "Paid once the partner is approved.",
    path: "referralSettings.deliveryReferralAmount",
    min: 0,
  },
} satisfies Record<string, NumberSpec>;

const read = (source: SettingsShape, path: string) =>
  path
    .split(".")
    .reduce<unknown>((at, key) => (at as Section | undefined | null)?.[key], source);

/** Builds `{ a: { b: value } }` from "a.b", keeping what is already there. */
function write(target: Section, path: string, value: unknown): Section {
  const [head, ...rest] = path.split(".");
  return {
    ...target,
    [head]: rest.length ? write((target[head] as Section) ?? {}, rest.join("."), value) : value,
  };
}

function problemWith(spec: NumberSpec, text: string) {
  if (text.trim() === "") return spec.blank ? undefined : "Enter a number.";
  const value = Number(text);
  if (!Number.isFinite(value)) return "Enter a number.";
  if (value < spec.min) return `Must be ${spec.min} or more.`;
  if (spec.max !== undefined && value > spec.max) return `Must be ${spec.max} or less.`;
  return undefined;
}

function ToggleRow({
  label,
  description,
  checked,
  onCheckedChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = React.useId();
  return (
    <div className="flex items-start justify-between gap-4 py-3 not-last:border-b not-last:border-border">
      <div className="min-w-0">
        <Label htmlFor={id} className="text-sm font-medium">
          {label}
        </Label>
        {description && (
          <p className="mt-0.5 text-xs text-pretty text-muted-foreground">{description}</p>
        )}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}

const INTEGRATIONS: Array<{
  key: keyof IntegrationStatus;
  label: string;
  hint: string;
  /** Read from the server's own answer, so it says what can actually be done. */
  detail?: (status: IntegrationStatus) => string | null;
}> = [
  {
    key: "razorpay",
    label: "Razorpay",
    hint: "Online card, UPI and netbanking payments",
    detail: (s) =>
      s.razorpay.configured
        ? `${s.razorpay.mode === "live" ? "LIVE keys" : "Test keys"} · ending ${s.razorpay.keyEnding}`
        : null,
  },
  { key: "wallet", label: "Platform wallet", hint: "Store credit and refunds to wallet" },
  {
    key: "push",
    label: "Push notifications",
    hint: "Order and marketing pushes to the apps",
    detail: (s) => s.push.provider,
  },
  {
    key: "email",
    label: "Email",
    hint: "Receipts, verification and alerts",
    detail: (s) => (s.email.configured ? `${s.email.provider} · from ${s.email.from}` : null),
  },
  {
    key: "sms",
    label: "SMS",
    hint: "Sign-in codes",
    detail: (s) => s.sms.provider,
  },
  { key: "maps", label: "Google Maps", hint: "Live tracking and address lookup" },
];

const QUICK_LINKS = [
  { icon: Percent, label: "Commission", hint: "What each restaurant is charged", href: "/finance/commission" },
  { icon: ShieldCheck, label: "Users & roles", hint: "Who can do what in the console", href: "/system/roles" },
  { icon: KeyRound, label: "Password & two-step sign-in", hint: "For your own account", href: "/system/profile" },
  { icon: ScrollText, label: "Activity log", hint: "What admins have changed", href: "/system/activity" },
  { icon: BellRing, label: "Alerts", hint: "Orders and requests that need you", href: "/notifications" },
];

function LinkList({ links }: { links: typeof QUICK_LINKS }) {
  return (
    <ul>
      {links.map(({ icon: Icon, label, hint, href }) => (
        <li key={href}>
          <Link
            href={href}
            className="flex w-full items-center gap-2.5 px-4 py-2.5 transition-colors hover:bg-muted/60"
          >
            <Icon className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block text-[0.8125rem] font-medium">{label}</span>
              <span className="block text-[0.6875rem] text-muted-foreground">{hint}</span>
            </span>
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function SettingsPage() {
  const integrations = useIntegrationStatus();
  const settings = useSettings<SettingsShape>();
  const save = useSaveSettings();

  /*
   * Only what was changed here, by path. Nothing else is sent, so a tab left
   * open since yesterday cannot write old values over somebody's newer ones.
   */
  const [edits, setEdits] = React.useState<Record<string, string | boolean>>({});
  const dirty = Object.keys(edits).length > 0;

  const stored = settings.data ?? {};
  const edit = (path: string, value: string | boolean) =>
    setEdits((current) => ({ ...current, [path]: value }));

  const flag = (path: string) => Boolean(edits[path] ?? read(stored, path));
  const text = (path: string) => String(edits[path] ?? read(stored, path) ?? "");

  /** Maps is checked here: its key belongs to the console, not the server. */
  const isConfigured = (key: keyof IntegrationStatus) =>
    key === "maps"
      ? Boolean(process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY)
      : Boolean(integrations.data?.[key]?.configured);

  async function onSave() {
    const specs = Object.values(NUMBERS) as NumberSpec[];
    let body: Section = {};
    for (const [path, value] of Object.entries(edits)) {
      const spec = specs.find((entry) => entry.path === path);
      if (!spec) {
        body = write(body, path, value);
        continue;
      }
      const problem = problemWith(spec, String(value));
      if (problem) {
        toast.error(`${spec.label}: ${problem}`);
        return;
      }
      body = write(body, path, String(value).trim() === "" ? null : Number(value));
    }
    try {
      await save.mutateAsync(body);
      setEdits({});
      toast.success("Settings saved");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save settings");
    }
  }

  const toggle = (path: string, label: string, description?: string) => (
    <ToggleRow
      label={label}
      description={description}
      checked={flag(path)}
      onCheckedChange={(checked) => edit(path, checked)}
    />
  );

  const numberBox = (spec: NumberSpec, disabled = false) => {
    const id = spec.path.replace(/\./g, "-");
    const problem = spec.path in edits ? problemWith(spec, text(spec.path)) : undefined;
    return (
      <div className="space-y-1.5">
        <Label htmlFor={id}>{spec.label}</Label>
        <Input
          id={id}
          type="number"
          min={spec.min}
          max={spec.max}
          step={spec.step}
          disabled={disabled}
          value={text(spec.path)}
          placeholder={spec.blank}
          aria-invalid={Boolean(problem)}
          onChange={(event) => edit(spec.path, event.target.value)}
        />
        {(problem ?? spec.hint) && (
          <p
            className={cn(
              "text-xs text-pretty",
              problem ? "text-danger-foreground" : "text-muted-foreground"
            )}
          >
            {problem ?? spec.hint}
          </p>
        )}
      </div>
    );
  };

  const ordersOn = flag("platformControls.ordersEnabled");
  const codOn = flag("platformControls.codEnabled");
  const onlineOn = flag("platformControls.onlinePaymentsEnabled");

  return (
    <>
      <PageHeader
        title="Settings"
        description="How ordering, payments, delivery and referrals work across the platform."
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "System" },
          { label: "Settings" },
        ]}
        actions={
          <>
            <Button asChild variant="outline" size="lg">
              <Link href="/support">
                <HelpCircle className="size-4" />
                Need Help?
              </Link>
            </Button>
            {dirty && (
              <Button
                variant="outline"
                size="lg"
                disabled={save.isPending}
                onClick={() => setEdits({})}
              >
                Undo changes
              </Button>
            )}
            <Button size="lg" disabled={!dirty || save.isPending} onClick={onSave}>
              {save.isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Save className="size-4" />
              )}
              Save changes
            </Button>
          </>
        }
      />

      {settings.isPending ? (
        <Skeleton className="h-96 w-full" />
      ) : settings.isError ? (
        /* Showing the form anyway would offer blank boxes to save over real values. */
        <div className="surface">
          <ErrorState
            title="Couldn't load the settings"
            description={settings.error?.message}
            onRetry={() => settings.refetch()}
          />
        </div>
      ) : (
        <div className="grid items-start gap-3 xl:grid-cols-[3fr_1fr]">
          <Tabs defaultValue="general">
            <TabsList className="mb-4 flex-wrap">
              <TabsTrigger value="general">General</TabsTrigger>
              <TabsTrigger value="payments">Payments &amp; GST</TabsTrigger>
              <TabsTrigger value="delivery">Delivery</TabsTrigger>
              <TabsTrigger value="referral">Referral</TabsTrigger>
              <TabsTrigger value="security">Security</TabsTrigger>
              <TabsTrigger value="integrations">Integrations</TabsTrigger>
            </TabsList>

            <TabsContent value="general">
              <div className="grid gap-4 lg:grid-cols-2">
                <Panel title="Ordering">
                  {toggle(
                    "platformControls.ordersEnabled",
                    "Accept new orders",
                    "Turn off to stop new orders at every restaurant. Orders already placed carry on."
                  )}
                  <div className="pt-3">{numberBox(NUMBERS.minimumOrder)}</div>
                </Panel>
                <Panel title="New sign-ups">
                  {toggle(
                    "platformControls.vendorSignupEnabled",
                    "Restaurants can apply",
                    "From the restaurant app. You still approve each one."
                  )}
                  {toggle(
                    "platformControls.riderSignupEnabled",
                    "Delivery partners can apply",
                    "From the partner app. You still approve each one."
                  )}
                </Panel>
              </div>
            </TabsContent>

            <TabsContent value="payments">
              <div className="grid gap-4 lg:grid-cols-2">
                <Panel title="Ways to pay">
                  {toggle(
                    "platformControls.onlinePaymentsEnabled",
                    "Online payment",
                    "Cards, UPI and net banking through Razorpay."
                  )}
                  {toggle("platformControls.codEnabled", "Cash on delivery")}
                  {!codOn && !onlineOn && (
                    <p className="rounded-lg bg-warning-muted px-3 py-2.5 text-xs text-warning-foreground">
                      With both off, customers have no way to pay for an order.
                    </p>
                  )}
                  <div className="pt-3">{numberBox(NUMBERS.walletShare)}</div>
                </Panel>
                <Panel title="GST on commission">
                  {toggle(
                    "taxConfiguration.gst.enabled",
                    "Charge GST on commission",
                    "For restaurants without their own terms."
                  )}
                  <div className="pt-3">
                    {numberBox(NUMBERS.gst, !flag("taxConfiguration.gst.enabled"))}
                  </div>
                  <p className="mt-4 border-t border-border pt-3 text-xs text-muted-foreground">
                    Commission itself is set per restaurant, on the{" "}
                    <Link
                      href="/finance/commission"
                      className="font-medium text-primary hover:underline"
                    >
                      Commission page
                    </Link>
                    .
                  </p>
                </Panel>
              </div>
            </TabsContent>

            <TabsContent value="delivery">
              <div className="grid gap-4 lg:grid-cols-2">
                <Panel title="Delivery fee">
                  {toggle(
                    "distancePricing.distanceEnabled",
                    "Charge more for longer distances",
                    "Off uses the delivery fee set on each restaurant instead."
                  )}
                  <div className="grid gap-4 pt-3 sm:grid-cols-2">
                    {numberBox(NUMBERS.baseFee, !flag("distancePricing.distanceEnabled"))}
                    {numberBox(NUMBERS.thresholdKm, !flag("distancePricing.distanceEnabled"))}
                    {numberBox(NUMBERS.perKmExtra, !flag("distancePricing.distanceEnabled"))}
                    {numberBox(NUMBERS.maxDeliveryFee, !flag("distancePricing.distanceEnabled"))}
                    {numberBox(NUMBERS.maxDeliveryKm)}
                  </div>
                </Panel>
                <Panel title="Finding a delivery partner">
                  <div className="space-y-4">
                    {numberBox(NUMBERS.dispatchRadius)}
                    {numberBox(NUMBERS.requestExpiry)}
                  </div>
                </Panel>
              </div>
            </TabsContent>

            <TabsContent value="referral">
              <Panel title="Referral rewards">
                {toggle("referralSettings.enabled", "Referral rewards on")}
                {toggle(
                  "referralSettings.creditAfterDelivery",
                  "Pay a customer referral after the first delivered order",
                  "Off pays it as soon as the new customer joins."
                )}
                <div className="grid gap-4 pt-3 md:grid-cols-3">
                  {numberBox(NUMBERS.userReferral)}
                  {numberBox(NUMBERS.vendorReferral)}
                  {numberBox(NUMBERS.riderReferral)}
                </div>
              </Panel>
            </TabsContent>

            <TabsContent value="security">
              <Panel title="Security" bodyClassName="p-0">
                <LinkList
                  links={QUICK_LINKS.filter((link) =>
                    ["/system/profile", "/system/roles", "/system/activity"].includes(link.href)
                  )}
                />
              </Panel>
            </TabsContent>

            <TabsContent value="integrations">
              <Panel
                title="Integrations"
                description="Whether the server has working keys for each service. Keys are set on the hosting, never here."
                action={
                  <Button asChild variant="outline" size="sm">
                    <Link href="/system/settings/integrations/new">How to connect one</Link>
                  </Button>
                }
              >
                <ul className="grid gap-2.5 lg:grid-cols-2">
                  {INTEGRATIONS.map((integration) => (
                    <li
                      key={integration.key}
                      className="flex items-start gap-2.5 rounded-xl border border-border p-3"
                    >
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                        <Plug className="size-4 text-muted-foreground" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-2 text-[0.8125rem] font-medium">
                          {integration.label}
                          <StatusBadge
                            status={isConfigured(integration.key) ? "active" : "inactive"}
                            label={
                              integrations.isPending
                                ? "Checking…"
                                : integrations.isError && integration.key !== "maps"
                                  ? "Couldn't check"
                                  : isConfigured(integration.key)
                                    ? "Connected"
                                    : "Not connected"
                            }
                          />
                        </p>
                        <p className="text-[0.6875rem] text-muted-foreground">
                          {(integrations.data && integration.detail?.(integrations.data)) ??
                            integration.hint}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              </Panel>
            </TabsContent>
          </Tabs>

          <div className="flex flex-col gap-3">
            <Panel title="Right now">
              {[
                { label: "New orders", on: ordersOn, yes: "Accepting", no: "Paused" },
                { label: "Online payment", on: onlineOn, yes: "On", no: "Off" },
                { label: "Cash on delivery", on: codOn, yes: "On", no: "Off" },
              ].map((row) => (
                <div
                  key={row.label}
                  className="flex items-start justify-between gap-3 border-b border-border/70 py-1.5 text-[0.8125rem]"
                >
                  <span className="text-muted-foreground">{row.label}</span>
                  <StatusBadge
                    status={row.on ? "active" : "inactive"}
                    label={row.on ? row.yes : row.no}
                  />
                </div>
              ))}
              <div className="flex items-start justify-between gap-3 py-1.5 text-[0.8125rem]">
                <span className="shrink-0 text-muted-foreground">Server</span>
                <span className="min-w-0 truncate font-mono text-[0.6875rem]">{API_BASE_URL}</span>
              </div>
              {dirty && (
                <p className="mt-2 text-[0.75rem] text-warning-foreground">
                  You have unsaved changes. Press Save changes to apply them.
                </p>
              )}
            </Panel>

            <Panel title="Related" bodyClassName="p-0">
              <LinkList links={QUICK_LINKS} />
            </Panel>
          </div>
        </div>
      )}
    </>
  );
}
