"use client";

import * as React from "react";
import { CircleX, Pause, Play, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { ConfirmRequest } from "@/components/common/confirm-dialog";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useCampaignAction, useDeleteCampaign, type CampaignAction } from "@/lib/queries";
import type { CampaignView } from "@/lib/campaigns";

/** What each state allows, matching what the server accepts. */
const ALLOWED: Record<string, CampaignAction[]> = {
  draft: ["activate", "cancel"],
  scheduled: ["activate", "pause", "cancel"],
  active: ["pause", "cancel"],
  paused: ["resume", "cancel"],
};

/** The menu entries for one campaign, shared by the list and its own page. */
export function CampaignMenuItems({
  campaign,
  ask,
  onDeleted,
}: {
  campaign: CampaignView;
  ask: (request: ConfirmRequest) => void;
  onDeleted?: () => void;
}) {
  const act = useCampaignAction();
  const remove = useDeleteCampaign();
  const allowed = ALLOWED[campaign.status] ?? [];
  const name = campaign.name ?? "This campaign";

  const run = (action: CampaignAction, done: string) => async () => {
    await act.mutateAsync({ id: campaign._id, action });
    toast.success(done);
  };
  const runNow = (action: CampaignAction, done: string) => () => {
    run(action, done)().catch((error: unknown) =>
      toast.error(error instanceof Error ? error.message : "That didn't work")
    );
  };

  return (
    <>
      {allowed.includes("activate") && campaign.type !== "BANNER" && (
        <DropdownMenuItem
          onSelect={() =>
            ask({
              title: "Send this campaign now?",
              description: `"${name}" goes to: ${campaign.audience}. A sent message cannot be taken back.`,
              confirmLabel: "Send now",
              run: run("activate", "Sending. The figures fill in as it goes out."),
            })
          }
        >
          <Send className="size-4" />
          Send now
        </DropdownMenuItem>
      )}
      {allowed.includes("pause") && (
        <DropdownMenuItem onSelect={runNow("pause", "Campaign paused")}>
          <Pause className="size-4" />
          Pause
        </DropdownMenuItem>
      )}
      {allowed.includes("resume") && (
        <DropdownMenuItem onSelect={runNow("resume", "Campaign resumed")}>
          <Play className="size-4" />
          Resume
        </DropdownMenuItem>
      )}
      {allowed.includes("cancel") && (
        <DropdownMenuItem
          onSelect={() =>
            ask({
              title: "Cancel this campaign?",
              description: `"${name}" will not be sent to anyone else, and cannot be started again.`,
              confirmLabel: "Cancel campaign",
              destructive: true,
              run: run("cancel", "Campaign cancelled"),
            })
          }
        >
          <CircleX className="size-4" />
          Cancel campaign
        </DropdownMenuItem>
      )}
      {campaign.status !== "active" && (
        <DropdownMenuItem
          variant="destructive"
          onSelect={() =>
            ask({
              title: "Delete this campaign?",
              description: `"${name}" and its figures are removed from the console.`,
              confirmLabel: "Delete",
              destructive: true,
              run: async () => {
                await remove.mutateAsync({ id: campaign._id });
                toast.success("Campaign deleted");
                onDeleted?.();
              },
            })
          }
        >
          <Trash2 className="size-4" />
          Delete
        </DropdownMenuItem>
      )}
    </>
  );
}
