"use client";

import * as React from "react";
import Link from "next/link";
import { BellRing, Eye, Plus, Send, Trash2, UsersRound } from "lucide-react";
import { toast } from "sonner";
import { ResourceListPage } from "@/components/common/resource-page";
import { StatCard, StatGrid } from "@/components/common/stat-card";
import { StackedCell } from "@/components/common/cells";
import { StatusBadge } from "@/components/common/status-badge";
import { FilterSelect, SearchField } from "@/components/common/filter-bar";
import type { Column } from "@/components/common/data-table";
import { Button } from "@/components/ui/button";
import { useDeleteNotification, useNotifications, useSendNotification } from "@/lib/queries";
import { ConfirmDialog, type ConfirmRequest } from "@/components/common/confirm-dialog";
import { NOTIFICATION_AUDIENCES, sentSummary } from "@/lib/notifications";
import { useListState } from "@/lib/use-list-state";
import {
  dateTime,
  number as formatNumber,
  percent,
  relativeTime,
  titleCase,
} from "@/lib/format";
import type { NotificationRecord } from "@/lib/types";

/** "New customers (joined…)" is too long for a table cell or a filter. */
const AUDIENCE_OPTIONS = NOTIFICATION_AUDIENCES.map((entry) => ({
  value: entry.value.toLowerCase(),
  label: entry.label.replace(/ \(.*$/, ""),
}));

const audienceLabel = (value?: string) =>
  AUDIENCE_OPTIONS.find((entry) => entry.value === value)?.label ?? titleCase(value ?? "all");

const STATUS_OPTIONS = [
  { value: "draft", label: "Draft" },
  { value: "scheduled", label: "Scheduled" },
  { value: "sent", label: "Sent" },
  { value: "failed", label: "Failed" },
];

export default function PushNotificationsPage() {
  const list = useListState({ audience: "", status: "" });
  const notifications = useNotifications({ ...list.params, recipient: "PEOPLE" });
  const send = useSendNotification();
  const remove = useDeleteNotification();
  const [confirm, setConfirm] = React.useState<ConfirmRequest | null>(null);

  const columns: Column<NotificationRecord>[] = [
    {
      id: "notification",
      header: "Notification",
      className: "max-w-md",
      cell: (notification) => (
        <StackedCell
          primary={notification.title ?? "Untitled"}
          secondary={notification.message}
        />
      ),
    },
    {
      id: "audience",
      header: "Audience",
      hideBelow: "md",
      cell: (notification) => notification.recipientName ?? audienceLabel(notification.audience),
    },
    {
      id: "type",
      header: "Type",
      hideBelow: "xl",
      cell: (notification) => titleCase(notification.type),
    },
    {
      id: "sent",
      header: "Phones reached",
      align: "right",
      hideBelow: "lg",
      cell: (notification) => (
        <span className="tabular-nums">
          {notification.status === "sent"
            ? `${formatNumber(notification.sentCount ?? 0)} of ${formatNumber(notification.targetCount ?? 0)}`
            : "—"}
        </span>
      ),
    },
    {
      id: "open",
      header: "Opened",
      align: "right",
      hideBelow: "xl",
      cell: (notification) => {
        const people = notification.targetCount ?? 0;
        const read = notification.readCount ?? 0;
        return (
          <span className="tabular-nums">
            {people > 0 ? `${formatNumber(read)} (${percent((read / people) * 100)})` : "—"}
          </span>
        );
      },
    },
    {
      id: "status",
      header: "Status",
      cell: (notification) => <StatusBadge status={notification.status} />,
    },
    {
      id: "when",
      header: "When",
      hideBelow: "lg",
      cell: (notification) => {
        const scheduled = notification.status === "scheduled";
        const at = scheduled
          ? notification.scheduledFor
          : (notification.sentAt ?? notification.createdAt);
        return (
          <StackedCell
            primary={
              scheduled ? "Goes out" : notification.sentAt ? relativeTime(at) : "Not sent yet"
            }
            secondary={dateTime(at)}
          />
        );
      },
    },
    {
      id: "actions",
      header: "Action",
      align: "right",
      cell: (notification) => (
        <div className="flex items-center justify-end gap-1.5">
          {["draft", "scheduled"].includes(notification.status ?? "") && (
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                setConfirm({
                  title: "Send this now?",
                  description: `"${notification.title ?? "This notification"}" goes to: ${audienceLabel(notification.audience)}. A sent notification cannot be taken back.`,
                  confirmLabel: "Send now",
                  run: async () => {
                    const result = await send.mutateAsync({ id: notification._id });
                    toast.success(sentSummary(result.notification));
                  },
                })
              }
            >
              <Send className="size-3.5" />
              Send now
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Delete notification"
            onClick={() =>
              setConfirm({
                title: "Delete this notification?",
                description:
                  notification.status === "sent"
                    ? "It is removed from this list and from delivery partners' lists. Phones that already got it keep it."
                    : "It has not been sent, and will not be.",
                confirmLabel: "Delete",
                destructive: true,
                run: async () => {
                  await remove.mutateAsync({ id: notification._id });
                  toast.success("Notification deleted");
                },
              })
            }
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      ),
    },
  ];

  const rows = notifications.data?.items ?? [];
  const totalSent = rows.reduce((sum, item) => sum + (item.sentCount ?? 0), 0);
  const totalRead = rows.reduce((sum, item) => sum + (item.readCount ?? 0), 0);
  const totalPeople = rows.reduce((sum, item) => sum + (item.targetCount ?? 0), 0);

  return (
    <>
    <ResourceListPage
      title="Push notifications"
      description="Messages sent to the apps, who received them and how many opened."
      breadcrumbs={[
        { label: "Dashboard", href: "/dashboard" },
        { label: "Marketing" },
        { label: "Push notifications" },
      ]}
      actions={
        <Button asChild size="lg">
          <Link href="/marketing/notifications/new">
            <Plus className="size-4" />
            New notification
          </Link>
        </Button>
      }
      stats={
        <StatGrid columns={4}>
          <StatCard
            label="Notifications"
            value={formatNumber(notifications.data?.total)}
            icon={BellRing}
            tone="indigo"
            loading={notifications.isPending}
          />
          <StatCard
            label="People (page)"
            value={formatNumber(totalPeople)}
            icon={UsersRound}
            tone="violet"
            loading={notifications.isPending}
          />
          <StatCard
            label="Phones reached (page)"
            value={formatNumber(totalSent)}
            icon={Send}
            tone="emerald"
            loading={notifications.isPending}
          />
          <StatCard
            label="Opened (page)"
            value={formatNumber(totalRead)}
            icon={Eye}
            tone="amber"
            loading={notifications.isPending}
          />
        </StatGrid>
      }
      filters={
        <>
          <SearchField
            value={list.search}
            onChange={list.setSearch}
            placeholder="Search title or message…"
          />
          <FilterSelect
            value={list.filters.audience ?? ""}
            onChange={(value) => list.setFilter("audience", value)}
            options={AUDIENCE_OPTIONS}
            placeholder="All audiences"
            allLabel="All audiences"
          />
          <FilterSelect
            value={list.filters.status ?? ""}
            onChange={(value) => list.setFilter("status", value)}
            options={STATUS_OPTIONS}
            placeholder="All statuses"
            allLabel="All statuses"
          />
        </>
      }
      columns={columns}
      query={notifications}
      list={list}
      rowKey={(notification) => notification._id}
      emptyTitle="No notifications sent yet"
    />

    <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </>
  );
}
