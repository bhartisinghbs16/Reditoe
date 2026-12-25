"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { FileText, Loader2, Send, X } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/page-header";
import { Panel } from "@/components/common/panel";
import { ConfirmDialog, type ConfirmRequest } from "@/components/common/confirm-dialog";
import {
  ComposeField,
  MESSAGE_LIMIT,
  PhonePreview,
  SummaryRow,
  TITLE_LIMIT,
  WhenToSend,
  indianTimeToIso,
  sendTimeProblem,
  type SendMode,
} from "@/components/marketing/compose";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCreateNotification } from "@/lib/queries";
import { NOTIFICATION_AUDIENCES, NOTIFICATION_TYPES, sentSummary } from "@/lib/notifications";

/**
 * Write a push notification: what it says, who gets it, and when.
 *
 * Every field here is one the server keeps and acts on. The earlier version
 * also asked for sounds, badges, platforms and a recurring schedule, and then
 * said on its last step that none of them were stored.
 */
export default function CreateNotificationPage() {
  const router = useRouter();
  const create = useCreateNotification();
  const [title, setTitle] = React.useState("");
  const [message, setMessage] = React.useState("");
  const [type, setType] = React.useState("PROMOTIONAL");
  const [audience, setAudience] = React.useState("CUSTOMERS");
  const [mode, setMode] = React.useState<SendMode>("now");
  const [sendAt, setSendAt] = React.useState("");
  const [checked, setChecked] = React.useState(false);
  const [confirm, setConfirm] = React.useState<ConfirmRequest | null>(null);

  const audienceLabel =
    NOTIFICATION_AUDIENCES.find((entry) => entry.value === audience)?.label ?? audience;

  const errors = {
    title: title.trim() ? undefined : "A title is required.",
    message: message.trim() ? undefined : "A message is required.",
    sendAt: sendTimeProblem(mode, sendAt),
  };
  const shown = checked ? errors : { title: undefined, message: undefined, sendAt: undefined };

  async function save(status: "draft" | "scheduled" | "sent") {
    const saved = await create.mutateAsync({
      title: title.trim(),
      message: message.trim(),
      type,
      audience,
      status,
      scheduledFor:
        status === "scheduled" ? (indianTimeToIso(sendAt) ?? undefined) : undefined,
    });
    toast.success(
      status === "draft"
        ? "Saved as a draft. Nothing has been sent."
        : status === "scheduled"
          ? "Scheduled. It goes out by itself at the time you picked."
          : sentSummary(saved.notification)
    );
    router.push("/marketing/notifications");
  }

  function saveDraft() {
    setChecked(true);
    if (errors.title || errors.message) {
      toast.error("Fix the highlighted fields.");
      return;
    }
    save("draft").catch((error: unknown) =>
      toast.error(error instanceof Error ? error.message : "Couldn't save the draft")
    );
  }

  function submit() {
    setChecked(true);
    if (errors.title || errors.message || errors.sendAt) {
      toast.error("Fix the highlighted fields.");
      return;
    }
    if (mode === "later") {
      save("scheduled").catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : "Couldn't schedule it")
      );
      return;
    }
    setConfirm({
      title: "Send this now?",
      description: `It goes to: ${audienceLabel}. A sent notification cannot be taken back.`,
      confirmLabel: "Send now",
      run: () => save("sent"),
    });
  }

  return (
    <>
      <PageHeader
        title="New notification"
        description="Sent to the app on people's phones, and kept in their notification list."
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Push notifications", href: "/marketing/notifications" },
          { label: "New" },
        ]}
      />

      <div className="grid items-start gap-3 xl:grid-cols-[1.7fr_1fr]">
        <div className="flex flex-col gap-3">
          <Panel title="Message">
            <div className="grid gap-3">
              <ComposeField
                label="Title"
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
                  placeholder="Flat ₹100 off today"
                  onChange={(event) => setTitle(event.target.value)}
                />
              </ComposeField>
              <ComposeField
                label="Message"
                htmlFor="message"
                required
                error={shown.message}
                counter={`${message.length}/${MESSAGE_LIMIT}`}
              >
                <Textarea
                  id="message"
                  rows={3}
                  value={message}
                  maxLength={MESSAGE_LIMIT}
                  aria-invalid={Boolean(shown.message)}
                  placeholder="Order before 9 pm and save at every restaurant near you."
                  onChange={(event) => setMessage(event.target.value)}
                />
              </ComposeField>
            </div>
          </Panel>

          <Panel title="Who gets it">
            <div className="grid gap-4 sm:grid-cols-2">
              <ComposeField label="Audience" htmlFor="audience">
                <Select value={audience} onValueChange={setAudience}>
                  <SelectTrigger id="audience" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {NOTIFICATION_AUDIENCES.map((entry) => (
                      <SelectItem key={entry.value} value={entry.value}>
                        {entry.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </ComposeField>
              <ComposeField
                label="Type"
                htmlFor="type"
                hint="For sorting your own list."
              >
                <Select value={type} onValueChange={setType}>
                  <SelectTrigger id="type" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {NOTIFICATION_TYPES.map((entry) => (
                      <SelectItem key={entry.value} value={entry.value}>
                        {entry.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </ComposeField>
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
            <Button
              variant="outline"
              onClick={() => router.push("/marketing/notifications")}
            >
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
          <Panel title="Preview">
            <PhonePreview title={title} message={message} />
          </Panel>
          <Panel title="Summary">
            <SummaryRow label="Goes to" value={audienceLabel} />
            <SummaryRow
              label="When"
              value={
                mode === "now" ? "As soon as you send" : sendAt.replace("T", ", ") || undefined
              }
            />
          </Panel>
        </div>
      </div>

      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </>
  );
}
