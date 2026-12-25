"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileText, Loader2, Send, X } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/page-header";
import { Panel } from "@/components/common/panel";
import { ConfirmDialog, type ConfirmRequest } from "@/components/common/confirm-dialog";
import {
  ComposeField,
  PhonePreview,
  SummaryRow,
  TITLE_LIMIT,
  WhenToSend,
  indianTimeToIso,
  sendTimeProblem,
  type SendMode,
} from "@/components/marketing/compose";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useCampaignAudienceSize,
  useCreateCampaign,
  type CampaignChannel,
  type CampaignTargeting,
} from "@/lib/queries";
import { audienceInWords, channelLabel } from "@/lib/campaigns";
import { number as formatNumber } from "@/lib/format";

/**
 * Write a campaign to customers: a push, an email or both, to the customers
 * the rules pick out, now or at a set time.
 *
 * Every field is one the server stores and acts on. The earlier version also
 * took run days, bidding, a frequency cap, age, gender and device, and then
 * said on its last step that none of those were stored.
 */

const CHANNELS: CampaignChannel[] = ["PUSH_NOTIFICATION", "EMAIL", "MULTI_CHANNEL"];
const MESSAGE_LIMIT = 1000;

const USER_TYPES = [
  { value: "new", label: "New customers", hint: "Joined in the last 30 days" },
  { value: "existing", label: "Existing customers", hint: "Joined earlier than that" },
  { value: "inactive", label: "Away customers", hint: "Not opened the app for 90 days" },
] as const;

const ORDER_RULES = [
  { value: "any", label: "Any order history" },
  { value: "none", label: "Never ordered" },
  { value: "1", label: "Ordered at least once" },
  { value: "5", label: "5 or more orders" },
  { value: "10", label: "10 or more orders" },
  { value: "recent", label: "Ordered in the last 30 days" },
];

const ORDER_HISTORY: Record<string, CampaignTargeting["orderHistory"]> = {
  none: { maxOrders: 0 },
  "1": { minOrders: 1 },
  "5": { minOrders: 5 },
  "10": { minOrders: 10 },
  recent: { lastOrderDays: 30 },
};

export default function CreateCampaignPage() {
  const router = useRouter();
  const create = useCreateCampaign();
  const [name, setName] = React.useState("");
  const [channel, setChannel] = React.useState<CampaignChannel>("PUSH_NOTIFICATION");
  const [note, setNote] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [message, setMessage] = React.useState("");
  const [cities, setCities] = React.useState("");
  const [userTypes, setUserTypes] = React.useState<("new" | "existing" | "inactive")[]>([]);
  const [orderRule, setOrderRule] = React.useState("any");
  const [couponCode, setCouponCode] = React.useState("");
  const [onlyActive, setOnlyActive] = React.useState(false);
  const [mode, setMode] = React.useState<SendMode>("now");
  const [sendAt, setSendAt] = React.useState("");
  const [checked, setChecked] = React.useState(false);
  const [confirm, setConfirm] = React.useState<ConfirmRequest | null>(null);

  const targeting: CampaignTargeting = React.useMemo(() => {
    const names = cities.split(",").map((city) => city.trim()).filter(Boolean);
    return {
      userRoles: ["CUSTOMER"],
      ...(names.length ? { cities: names } : {}),
      ...(userTypes.length ? { userTypes } : {}),
      ...(ORDER_HISTORY[orderRule] ? { orderHistory: ORDER_HISTORY[orderRule] } : {}),
      ...(couponCode.trim() ? { excludeCouponCode: couponCode.trim().toUpperCase() } : {}),
      ...(onlyActive ? { excludeInactiveDays: 30 } : {}),
    };
  }, [cities, userTypes, orderRule, couponCode, onlyActive]);

  // Counted a moment after the typing stops, not on every letter of a city.
  const [counted, setCounted] = React.useState(targeting);
  React.useEffect(() => {
    const timer = setTimeout(() => setCounted(targeting), 500);
    return () => clearTimeout(timer);
  }, [targeting]);
  const size = useCampaignAudienceSize(counted);
  const settled = counted === targeting && !size.isPending;
  const people = size.data?.totalUsers;

  const errors = {
    name: name.trim() ? undefined : "Give the campaign a name.",
    title: title.trim() ? undefined : "A headline is required.",
    message: message.trim() ? undefined : "A message is required.",
    sendAt: sendTimeProblem(mode, sendAt),
  };
  const shown: Partial<typeof errors> = checked ? errors : {};

  async function save(status: "DRAFT" | "SCHEDULED" | "ACTIVE") {
    const saved = await create.mutateAsync({
      name: name.trim(),
      campaignType: channel,
      description: note.trim() || undefined,
      content: { title: title.trim(), message: message.trim() },
      targeting,
      schedule:
        status === "SCHEDULED"
          ? {
              type: "SCHEDULED",
              scheduledAt: indianTimeToIso(sendAt) ?? undefined,
              timezone: "Asia/Kolkata",
            }
          : { type: "IMMEDIATE" },
      status,
    });
    const metrics = saved.campaign?.metrics;
    toast.success(
      status === "DRAFT"
        ? "Saved as a draft. Nothing has been sent."
        : status === "SCHEDULED"
          ? "Scheduled. It goes out by itself at the time you picked."
          : saved.campaign?.status === "COMPLETED"
            ? `Sent. It reached ${formatNumber(metrics?.sentCount ?? 0)} of ${formatNumber(metrics?.targetCount ?? 0)} customers.`
            : "Sending. The figures fill in as it goes out."
    );
    router.push("/marketing/campaigns");
  }

  const report = (fallback: string) => (error: unknown) =>
    toast.error(error instanceof Error ? error.message : fallback);

  function saveDraft() {
    setChecked(true);
    if (errors.name || errors.title || errors.message) {
      toast.error("Fix the highlighted fields.");
      return;
    }
    save("DRAFT").catch(report("Couldn't save the draft"));
  }

  function submit() {
    setChecked(true);
    if (Object.values(errors).some(Boolean)) {
      toast.error("Fix the highlighted fields.");
      return;
    }
    if (mode === "later") {
      save("SCHEDULED").catch(report("Couldn't schedule it"));
      return;
    }
    if (settled && people === 0) {
      toast.error("No customer matches these rules, so there is nobody to send it to.");
      return;
    }
    setConfirm({
      title: "Send this campaign now?",
      description: `It goes to: ${audienceInWords(targeting)}${settled && people !== undefined ? ` (${formatNumber(people)} right now)` : ""}. A sent message cannot be taken back.`,
      confirmLabel: "Send now",
      run: () => save("ACTIVE"),
    });
  }

  return (
    <>
      <PageHeader
        title="Create campaign"
        description="A push notification, an email, or both, to the customers you choose."
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Campaigns", href: "/marketing/campaigns" },
          { label: "Create" },
        ]}
      />

      <div className="grid items-start gap-3 xl:grid-cols-[1.7fr_1fr]">
        <div className="flex flex-col gap-3">
          <Panel title="Campaign">
            <div className="grid gap-3 sm:grid-cols-2">
              <ComposeField label="Campaign name" htmlFor="name" required error={shown.name}>
                <Input
                  id="name"
                  value={name}
                  maxLength={100}
                  aria-invalid={Boolean(shown.name)}
                  placeholder="Weekend biryani offer"
                  onChange={(event) => setName(event.target.value)}
                />
              </ComposeField>
              <ComposeField label="Send as" htmlFor="channel">
                <Select
                  value={channel}
                  onValueChange={(value) => setChannel(value as CampaignChannel)}
                >
                  <SelectTrigger id="channel" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CHANNELS.map((value) => (
                      <SelectItem key={value} value={value}>
                        {channelLabel(value)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </ComposeField>
              <ComposeField
                label="Note for your team"
                htmlFor="note"
                hint="Optional. Customers never see it."
                className="sm:col-span-2"
              >
                <Textarea
                  id="note"
                  rows={2}
                  value={note}
                  maxLength={500}
                  onChange={(event) => setNote(event.target.value)}
                />
              </ComposeField>
            </div>
            <p className="text-[0.75rem] text-muted-foreground">
              For a picture inside the app, use{" "}
              <Link href="/marketing/banners" className="font-medium text-primary hover:underline">
                Banners
              </Link>
              .
            </p>
          </Panel>

          <Panel title="Message">
            <div className="grid gap-3">
              <ComposeField
                label="Headline"
                htmlFor="title"
                required
                error={shown.title}
                counter={`${title.length}/${TITLE_LIMIT}`}
              >
                <Input
                  id="title"
                  value={title}
                  maxLength={TITLE_LIMIT}
                  aria-invalid={Boolean(shown.title)}
                  placeholder="Hungry this weekend?"
                  onChange={(event) => setTitle(event.target.value)}
                />
              </ComposeField>
              <ComposeField
                label="Message"
                htmlFor="message"
                required
                error={shown.message}
                hint={
                  channel === "EMAIL" ? undefined : "Phones cut a push off after about 160 letters."
                }
                counter={`${message.length}/${MESSAGE_LIMIT}`}
              >
                <Textarea
                  id="message"
                  rows={4}
                  value={message}
                  maxLength={MESSAGE_LIMIT}
                  aria-invalid={Boolean(shown.message)}
                  placeholder="Flat 20% off every biryani until Sunday."
                  onChange={(event) => setMessage(event.target.value)}
                />
              </ComposeField>
            </div>
          </Panel>

          <Panel title="Who gets it" description="Leave everything as it is to reach every customer.">
            <div className="grid gap-4">
              <div className="grid gap-3 sm:grid-cols-3">
                {USER_TYPES.map((entry) => (
                  <label
                    key={entry.value}
                    htmlFor={`type-${entry.value}`}
                    className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border p-3 hover:bg-muted/50"
                  >
                    <Checkbox
                      id={`type-${entry.value}`}
                      className="mt-0.5"
                      checked={userTypes.includes(entry.value)}
                      onCheckedChange={(on) =>
                        setUserTypes((current) =>
                          on === true
                            ? [...current, entry.value]
                            : current.filter((value) => value !== entry.value)
                        )
                      }
                    />
                    <span>
                      <span className="block text-[0.8125rem] font-medium">{entry.label}</span>
                      <span className="block text-[0.6875rem] text-muted-foreground">
                        {entry.hint}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <ComposeField
                  label="Cities"
                  htmlFor="cities"
                  hint="Separate with commas. Empty means everywhere."
                >
                  <Input
                    id="cities"
                    value={cities}
                    placeholder="Delhi, Noida"
                    onChange={(event) => setCities(event.target.value)}
                  />
                </ComposeField>
                <ComposeField label="Order history" htmlFor="orders">
                  <Select value={orderRule} onValueChange={setOrderRule}>
                    <SelectTrigger id="orders" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ORDER_RULES.map((entry) => (
                        <SelectItem key={entry.value} value={entry.value}>
                          {entry.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </ComposeField>
                <ComposeField
                  label="Leave out customers who used coupon"
                  htmlFor="coupon"
                  hint="Optional. The coupon's code."
                >
                  <Input
                    id="coupon"
                    value={couponCode}
                    placeholder="WELCOME50"
                    onChange={(event) => setCouponCode(event.target.value)}
                  />
                </ComposeField>
                <div className="flex items-center gap-2 sm:pt-4">
                  <Checkbox
                    id="only-active"
                    checked={onlyActive}
                    onCheckedChange={(on) => setOnlyActive(on === true)}
                  />
                  <Label htmlFor="only-active" className="font-normal">
                    Only customers who opened the app in the last 30 days
                  </Label>
                </div>
              </div>
            </div>
          </Panel>

          <Panel title="When">
            <WhenToSend
              mode={mode}
              sendAt={sendAt}
              error={shown.sendAt}
              onMode={setMode}
              onSendAt={setSendAt}
            />
          </Panel>

          <div className="surface flex flex-wrap items-center justify-between gap-2 p-4">
            <Button variant="outline" onClick={() => router.push("/marketing/campaigns")}>
              <X className="size-4" />
              Cancel
            </Button>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" disabled={create.isPending} onClick={saveDraft}>
                <FileText className="size-4" />
                Save as draft
              </Button>
              <Button disabled={create.isPending} onClick={submit}>
                {create.isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Send className="size-4" />
                )}
                {mode === "now" ? "Send now" : "Schedule"}
              </Button>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <Panel title="Audience">
            <p data-numeric className="text-2xl font-semibold tracking-tight">
              {size.isError ? "—" : settled ? formatNumber(people ?? 0) : "Counting…"}
            </p>
            <p className="text-[0.75rem] text-muted-foreground">
              {size.isError
                ? "The count couldn't be loaded."
                : "customers match these rules right now"}
            </p>
            <div className="mt-3 border-t border-border pt-2">
              <SummaryRow label="Goes to" value={audienceInWords(targeting)} />
              <SummaryRow label="Send as" value={channelLabel(channel)} />
              <SummaryRow
                label="When"
                value={
                  mode === "now" ? "As soon as you send" : sendAt.replace("T", ", ") || undefined
                }
              />
            </div>
          </Panel>
          <Panel title="Preview">
            <PhonePreview title={title} message={message} />
          </Panel>
        </div>
      </div>

      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </>
  );
}
