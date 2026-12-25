"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, CircleAlert, Copy, MailOpen, Send, UsersRound } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog, type ConfirmRequest } from "@/components/common/confirm-dialog";
import { EmptyState, ErrorState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { Panel } from "@/components/common/panel";
import { StatCard, StatGrid } from "@/components/common/stat-card";
import { StatusBadge } from "@/components/common/status-badge";
import { CampaignMenuItems } from "@/components/marketing/campaign-actions";
import { PhonePreview } from "@/components/marketing/compose";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useCampaign } from "@/lib/queries";
import { campaignView, channelLabel, openRate } from "@/lib/campaigns";
import {
  dateTime,
  number as formatNumber,
  percent,
  shortId,
  titleCase,
} from "@/lib/format";
import { refDoc, type Campaign, type Customer } from "@/lib/types";

/** One campaign: what it said, who it went to, and what came of it. */

/** Enough to check who was missed without drawing thousands of rows. */
const DELIVERIES_SHOWN = 100;

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[0.6875rem] text-muted-foreground">{label}</p>
      <div className="mt-0.5 text-[0.8125rem] font-medium break-words">{children}</div>
    </div>
  );
}

export default function CampaignDetailPage() {
  const params = useParams<{ id: string }>();
  const campaign = useCampaign(params.id);

  if (campaign.isPending) {
    return (
      <>
        <Skeleton className="h-9 w-64" />
        <Skeleton className="mt-4 h-40 w-full" />
        <Skeleton className="mt-3 h-96 w-full" />
      </>
    );
  }

  if (campaign.isError) {
    return (
      <div className="surface">
        <ErrorState
          title="Couldn't load this campaign"
          description={campaign.error?.message}
          onRetry={() => campaign.refetch()}
        />
      </div>
    );
  }

  if (!campaign.data) {
    return (
      <div className="surface">
        <EmptyState
          title="Campaign not found"
          action={
            <Button asChild variant="outline" size="sm">
              <Link href="/marketing/campaigns">Back to campaigns</Link>
            </Button>
          }
        />
      </div>
    );
  }

  return <CampaignDetail data={campaign.data} />;
}

function CampaignDetail({ data }: { data: Campaign }) {
  const router = useRouter();
  const [confirm, setConfirm] = React.useState<ConfirmRequest | null>(null);
  const campaign = campaignView(data);
  const code = shortId(campaign._id, "CMP");
  const rate = openRate(campaign);
  // The people it missed come first: they are the ones worth looking at.
  const deliveries = React.useMemo(
    () =>
      [...(data.deliveryLogs ?? [])].sort(
        (a, b) => Number(b.status === "FAILED") - Number(a.status === "FAILED")
      ),
    [data.deliveryLogs]
  );

  return (
    <>
      <PageHeader
        title={campaign.name ?? "Campaign"}
        badge={<StatusBadge status={campaign.status} />}
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Campaigns", href: "/marketing/campaigns" },
          { label: campaign.name ?? "Detail" },
        ]}
        actions={
          <>
            <Button asChild variant="outline" size="lg">
              <Link href="/marketing/campaigns">
                <ArrowLeft className="size-4" />
                Back to Campaigns
              </Link>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="lg">
                  Actions
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <CampaignMenuItems
                  campaign={campaign}
                  ask={setConfirm}
                  onDeleted={() => router.push("/marketing/campaigns")}
                />
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      <StatGrid columns={4}>
        <StatCard
          label="Customers it is for"
          value={formatNumber(campaign.people)}
          icon={UsersRound}
          tone="indigo"
        />
        <StatCard
          label="Reached"
          value={formatNumber(campaign.reached)}
          icon={Send}
          tone="emerald"
        />
        <StatCard
          label="Not reached"
          value={formatNumber(campaign.missed)}
          icon={CircleAlert}
          tone="amber"
        />
        <StatCard
          label="Opened in the app"
          value={
            rate === null
              ? formatNumber(campaign.opened)
              : `${formatNumber(campaign.opened)} (${percent(rate)})`
          }
          icon={MailOpen}
          tone="violet"
        />
      </StatGrid>

      <div className="mt-3 grid items-start gap-3 lg:grid-cols-[1fr_1.8fr]">
        <Panel title="Message">
          <PhonePreview title={campaign.title ?? ""} message={campaign.message ?? ""} />
        </Panel>

        <div className="flex flex-col gap-3">
          <Panel title="Details">
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              <Fact label="Campaign code">
                <span className="flex items-center gap-1.5">
                  <span className="font-mono text-[0.75rem]">{code}</span>
                  <button
                    type="button"
                    aria-label="Copy campaign code"
                    className="rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(code);
                        toast.success("Campaign code copied");
                      } catch {
                        toast.error("Couldn't copy to the clipboard");
                      }
                    }}
                  >
                    <Copy className="size-3.5" />
                  </button>
                </span>
              </Fact>
              <Fact label="Sent as">{channelLabel(campaign.type)}</Fact>
              <Fact label="Goes to">{campaign.audience}</Fact>
              <Fact label={campaign.status === "scheduled" ? "Goes out" : "Sent"}>
                {dateTime(campaign.sendAt)}
              </Fact>
              <Fact label="Finished">{dateTime(campaign.finishedAt)}</Fact>
              <Fact label="Created">{dateTime(campaign.createdAt)}</Fact>
              {campaign.description && (
                <div className="sm:col-span-2 xl:col-span-3">
                  <Fact label="Note">
                    <span className="whitespace-pre-line">{campaign.description}</span>
                  </Fact>
                </div>
              )}
            </div>
          </Panel>

          <Panel
            title="Who it went to"
            description={
              deliveries.length > DELIVERIES_SHOWN
                ? `Showing ${DELIVERIES_SHOWN} of ${formatNumber(deliveries.length)}, people it missed first.`
                : undefined
            }
            flush
          >
            {deliveries.length === 0 ? (
              <EmptyState
                icon={Send}
                title="Not sent to anyone yet"
                description="Each customer appears here as the campaign goes out."
              />
            ) : (
              <ul className="divide-y divide-border">
                {deliveries.slice(0, DELIVERIES_SHOWN).map((log, index) => {
                  const person = refDoc<Customer>(log.userId);
                  return (
                    <li
                      key={log._id ?? index}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 text-[0.8125rem]"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium">
                          {person?.name ?? "Deleted customer"}
                        </span>
                        <span className="block truncate text-[0.6875rem] text-muted-foreground">
                          {log.errorMessage ?? dateTime(log.sentAt)}
                        </span>
                      </span>
                      <StatusBadge status={log.status} label={titleCase(log.status)} />
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        </div>
      </div>

      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </>
  );
}
