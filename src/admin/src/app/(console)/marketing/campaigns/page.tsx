"use client";

import * as React from "react";
import Link from "next/link";
import {
  Award,
  BellRing,
  CalendarClock,
  CircleCheck,
  Eye,
  Image as ImageIcon,
  MailOpen,
  Megaphone,
  MoreVertical,
  Plus,
  UsersRound,
} from "lucide-react";
import { ConfirmDialog, type ConfirmRequest } from "@/components/common/confirm-dialog";
import { DataTable, TablePagination, type Column } from "@/components/common/data-table";
import { FilterBar, FilterSelect, SearchField } from "@/components/common/filter-bar";
import { PageHeader } from "@/components/common/page-header";
import { Panel } from "@/components/common/panel";
import { StatusBadge } from "@/components/common/status-badge";
import { DonutChart } from "@/components/charts/charts";
import { MiniMetricCard } from "@/components/dashboard/metric-card";
import { CampaignMenuItems } from "@/components/marketing/campaign-actions";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Progress } from "@/components/ui/progress";
import { useCampaigns } from "@/lib/queries";
import { useListState } from "@/lib/use-list-state";
import {
  CHANNEL_LABELS,
  campaignView,
  channelLabel,
  openRate,
  type CampaignView,
} from "@/lib/campaigns";
import { dateTime, number as formatNumber, percent, titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Campaigns: what has gone out, what is waiting, and how many customers each
 * one reached and got to open the app.
 */

const STATUS_OPTIONS = [
  { value: "draft", label: "Draft" },
  { value: "scheduled", label: "Scheduled" },
  { value: "active", label: "Sending" },
  { value: "paused", label: "Paused" },
  { value: "completed", label: "Sent" },
  { value: "cancelled", label: "Cancelled" },
];

const statusLabel = (status: string) =>
  STATUS_OPTIONS.find((entry) => entry.value === status)?.label ?? titleCase(status);

const TYPE_OPTIONS = Object.entries(CHANNEL_LABELS).map(([value, label]) => ({ value, label }));

const TILE_TINTS = [
  "bg-rose-50 text-rose-600",
  "bg-amber-50 text-amber-600",
  "bg-violet-50 text-violet-600",
  "bg-emerald-50 text-emerald-600",
  "bg-sky-50 text-sky-600",
  "bg-orange-50 text-orange-600",
];

/** Medals on the top-three ranking. */
const MEDALS = ["text-amber-500", "text-slate-400", "text-orange-700"];

export default function CampaignsPage() {
  const list = useListState({ status: "", type: "" });
  const campaigns = useCampaigns(list.params);
  const [confirm, setConfirm] = React.useState<ConfirmRequest | null>(null);

  const rows = React.useMemo(
    () => (campaigns.data?.items ?? []).map(campaignView),
    [campaigns.data]
  );

  const countOf = (status: string) => rows.filter((row) => row.status === status).length;
  const reached = rows.reduce((sum, row) => sum + row.reached, 0);
  const opened = rows.reduce((sum, row) => sum + row.opened, 0);

  const statusMix = STATUS_OPTIONS.map(({ value, label }) => ({ label, value: countOf(value) }))
    .filter((slice) => slice.value > 0)
    .sort((a, b) => b.value - a.value);

  const topPerformers = [...rows]
    .filter((row) => row.reached > 0)
    .sort((a, b) => (openRate(b) ?? 0) - (openRate(a) ?? 0))
    .slice(0, 3);

  const columns: Column<CampaignView>[] = [
    {
      id: "campaign",
      header: "Campaign",
      cell: (campaign, index) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={cn(
              "flex size-10 shrink-0 items-center justify-center rounded-lg",
              TILE_TINTS[index % TILE_TINTS.length]
            )}
          >
            <Megaphone className="size-4" />
          </span>
          <div className="max-w-56 min-w-0">
            <div className="truncate font-medium">{campaign.name ?? "Untitled"}</div>
            <div className="truncate text-xs text-muted-foreground">
              {campaign.title ?? "No message yet"}
            </div>
          </div>
        </div>
      ),
    },
    {
      id: "type",
      header: "Sent as",
      hideBelow: "lg",
      cell: (campaign) => (
        <StatusBadge tone="info" dot={false} label={channelLabel(campaign.type)} />
      ),
    },
    {
      id: "audience",
      header: "Goes to",
      hideBelow: "xl",
      className: "max-w-52 whitespace-normal",
      cell: (campaign) => <span className="text-xs">{campaign.audience}</span>,
    },
    {
      id: "reach",
      header: "Reached",
      align: "right",
      cell: (campaign) => (
        <span className="tabular-nums">
          {campaign.people > 0
            ? `${formatNumber(campaign.reached)} of ${formatNumber(campaign.people)}`
            : "—"}
        </span>
      ),
    },
    {
      id: "opened",
      header: "Opened",
      hideBelow: "lg",
      cell: (campaign) => {
        const rate = openRate(campaign);
        if (rate === null) return "—";
        return (
          <div className="min-w-[6.5rem]">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="font-medium tabular-nums">{percent(rate)}</span>
              <span className="text-muted-foreground tabular-nums">
                {formatNumber(campaign.opened)}
              </span>
            </div>
            <Progress value={rate} className="mt-1 h-1.5" />
          </div>
        );
      },
    },
    {
      id: "status",
      header: "Status",
      cell: (campaign) => (
        <StatusBadge status={campaign.status} label={statusLabel(campaign.status)} />
      ),
    },
    {
      id: "when",
      header: "When",
      hideBelow: "xl",
      cell: (campaign) => (
        <span className="text-xs">
          {campaign.sendAt ? dateTime(campaign.sendAt) : "Not sent yet"}
        </span>
      ),
    },
    {
      id: "actions",
      header: "Action",
      align: "right",
      cell: (campaign) => (
        <div className="flex items-center justify-end gap-1.5">
          <Button asChild variant="outline" size="icon-sm">
            <Link href={`/marketing/campaigns/${campaign._id}`} aria-label="View campaign">
              <Eye className="size-3.5" />
            </Link>
          </Button>
          {/* A campaign still going out has "Pause" and "Cancel" here; it can
              only be deleted once it has stopped. */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Campaign actions">
                <MoreVertical className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <CampaignMenuItems campaign={campaign} ask={setConfirm} />
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Campaigns"
        description="Push notifications and emails sent to a chosen group of customers."
        breadcrumbs={[{ label: "Dashboard", href: "/dashboard" }, { label: "Campaigns" }]}
        actions={
          <Button asChild size="lg">
            <Link href="/marketing/campaigns/new">
              <Plus className="size-4" />
              Create Campaign
            </Link>
          </Button>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <MiniMetricCard
          label="Total Campaigns"
          value={formatNumber(campaigns.data?.total)}
          hint="All time"
          icon={Megaphone}
          tone="purple"
        />
        <MiniMetricCard
          label="Scheduled"
          value={formatNumber(countOf("scheduled"))}
          hint="Waiting for their time, on this page"
          icon={CalendarClock}
          tone="amber"
        />
        <MiniMetricCard
          label="Sent"
          value={formatNumber(countOf("completed"))}
          hint="Finished, on this page"
          icon={CircleCheck}
          tone="green"
        />
        <MiniMetricCard
          label="Reached"
          value={formatNumber(reached)}
          hint="Customers, on this page"
          icon={UsersRound}
          tone="blue"
        />
        <MiniMetricCard
          label="Opened"
          value={formatNumber(opened)}
          hint="In the app, on this page"
          icon={MailOpen}
          tone="green"
        />
      </div>

      <div className="mt-3 grid items-start gap-3 xl:grid-cols-[3fr_1fr]">
        <div className="min-w-0">
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(campaign) => campaign._id}
            loading={campaigns.isPending}
            error={campaigns.error}
            onRetry={() => campaigns.refetch()}
            emptyTitle="No campaigns match these filters"
            emptyDescription="Campaigns you create appear here."
            toolbar={
              <FilterBar onReset={list.reset}>
                <SearchField
                  value={list.search}
                  onChange={list.setSearch}
                  placeholder="Search campaign name…"
                />
                <FilterSelect
                  value={list.filters.type ?? ""}
                  onChange={(value) => list.setFilter("type", value)}
                  options={TYPE_OPTIONS}
                  placeholder="Sent as"
                  allLabel="All Types"
                />
                <FilterSelect
                  value={list.filters.status ?? ""}
                  onChange={(value) => list.setFilter("status", value)}
                  options={STATUS_OPTIONS}
                  placeholder="All Status"
                  allLabel="All Status"
                />
              </FilterBar>
            }
          />

          <div className="surface mt-3">
            <TablePagination
              page={list.page}
              pageSize={list.limit}
              total={campaigns.data?.total ?? 0}
              onPageChange={list.setPage}
              onPageSizeChange={list.setLimit}
              className="border-t-0"
            />
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <Panel title="By status">
            {rows.length === 0 ? (
              <p className="text-[0.8125rem] text-muted-foreground">No campaigns loaded.</p>
            ) : (
              <DonutChart
                slices={statusMix}
                centerLabel="Total"
                centerValue={formatNumber(rows.length)}
                height={230}
              />
            )}
          </Panel>

          <Panel title="Most opened" description="By share of customers who opened it, on this page.">
            {topPerformers.length === 0 ? (
              <p className="text-[0.8125rem] text-muted-foreground">
                No campaign has reached anyone yet.
              </p>
            ) : (
              <ol className="space-y-3">
                {topPerformers.map((campaign, index) => (
                  <li key={campaign._id} className="flex items-start gap-2.5">
                    <Award className={cn("mt-0.5 size-4 shrink-0", MEDALS[index])} />
                    <Link
                      href={`/marketing/campaigns/${campaign._id}`}
                      className="min-w-0 flex-1 hover:underline"
                    >
                      <span className="block truncate text-[0.8125rem] font-medium">
                        {campaign.name ?? "Untitled"}
                      </span>
                      <span className="block text-[0.6875rem] text-muted-foreground">
                        {percent(openRate(campaign) ?? 0)} of {formatNumber(campaign.reached)} opened
                        it
                      </span>
                    </Link>
                  </li>
                ))}
              </ol>
            )}
          </Panel>

          <Panel title="Quick Actions" bodyClassName="p-0">
            <ul>
              {[
                {
                  icon: BellRing,
                  label: "Send Push Notification",
                  href: "/marketing/notifications/new",
                },
                { icon: ImageIcon, label: "Manage Banners", href: "/marketing/banners" },
              ].map(({ icon: Icon, label, href }) => (
                <li key={label}>
                  <Link
                    href={href}
                    className="flex w-full items-center gap-2.5 px-4 py-2.5 text-[0.8125rem] transition-colors not-last:border-b not-last:border-border/70 hover:bg-muted/60"
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>

      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </>
  );
}
