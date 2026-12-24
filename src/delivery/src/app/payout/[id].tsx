import React from "react";
import { Share, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  ActionLink,
  Badge,
  Button,
  Divider,
  EmptyState,
  IconPlate,
  NoteBar,
  Panel,
  Screen,
  Txt,
} from "@/components/ui";
import { ScreenHeader } from "@/components/screen-header";
import { PartnerCard } from "@/components/partner-card";
import { ProgressTrack } from "@/components/tracker";
import { money } from "@/lib/format";
import { docTone } from "@/lib/theme";
import { useStore } from "@/lib/store";

/**
 * Payout to Bank, reproduced from the reference: the status header with its
 * six facts and the tracker, the bank it was sent to, and the help note with
 * the share action beneath it. A breakdown with a ₹100 charge, a batch number
 * and a payment method were here too; the server records none of them, so they
 * were invented and are gone.
 */

function Facts({
  items,
}: {
  items: { label: string; value: string; note?: string; node?: React.ReactNode }[];
}) {
  return (
    <View className="flex-row">
      {items.map((item, index) => (
        <View
          key={item.label}
          className={`flex-1 px-3 ${index > 0 ? "border-l border-line" : ""}`}
        >
          <Txt size="tiny" tone="muted" numberOfLines={1}>
            {item.label}
          </Txt>
          {item.node ?? (
            <Txt size="sm" weight="semibold" className="mt-1" numberOfLines={2}>
              {item.value}
            </Txt>
          )}
          {item.note && (
            <Txt size="tiny" tone="muted">
              {item.note}
            </Txt>
          )}
        </View>
      ))}
    </View>
  );
}

export default function PayoutDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { payouts, ready } = useStore();

  const payout = payouts.find((p) => p.id === id);

  if (!payout) {
    return (
      <Screen>
        <ScreenHeader title="Payout to Bank" trailing="none" />
        <EmptyState
          icon="business-outline"
          title={ready ? "Payout not found" : "Opening payout"}
          detail={
            ready
              ? "Open Payout Summary to see every settlement on your account."
              : "Getting the latest details."
          }
          action="Payout Summary"
          onAction={() => router.replace("/payout-summary")}
        />
      </Screen>
    );
  }

  return (
    <Screen>
      <ScreenHeader title="Payout to Bank" />

      <View className="gap-3.5 px-4 pt-3.5">
        <PartnerCard />

        <Panel bodyClassName="pb-4">
          <View className="pt-4">
            <Facts
              items={[
                {
                  label: "Payout Status",
                  value: payout.status,
                  node: (
                    <View className="mt-1">
                      <Badge
                        label={payout.status}
                        tone={docTone[payout.status] ?? "neutral"}
                      />
                    </View>
                  ),
                },
                { label: "Payout ID", value: payout.id },
                { label: "Requested On", value: payout.at },
              ]}
            />
          </View>

          <Divider className="my-4" />

          <Facts
            items={[
              {
                label: "Payout Amount",
                value: money(payout.amount),
                node: (
                  <Txt size="xl" weight="bold" tone="green" className="mt-1">
                    {money(payout.amount)}
                  </Txt>
                ),
              },
              {
                label: payout.status === "Failed" ? "Closed On" : "Paid On",
                value: payout.processedAt,
              },
              { label: "Reference ID", value: payout.reference },
            ]}
          />

          <Divider className="my-4" />

          <View className="px-3">
            {payout.status === "Failed" ? (
              <NoteBar
                tone="red"
                icon="close-circle"
                title="This payout did not go through."
                detail={payout.reason || "Contact support to find out why."}
              />
            ) : (
              <ProgressTrack
                current={payout.step}
                steps={[
                  { label: "Requested", icon: "business", at: payout.at },
                  { label: "Processing", icon: "time" },
                  {
                    label: "Paid to Bank",
                    icon: "checkmark-circle",
                    at: payout.step === 2 ? payout.processedAt : undefined,
                  },
                ]}
              />
            )}
          </View>
        </Panel>

        <NoteBar
          tone="green"
          icon="shield-checkmark"
          detail="TDS is deducted as per the Income Tax Act and is shown in your payment statement."
        />

        <Panel
          title="Paid To"
          action="View / Change Bank"
          onAction={() => router.push("/bank-details" as never)}
          accent="green"
          bodyClassName="px-4 pb-4"
        >
          <View className="flex-row items-center gap-3">
            <IconPlate icon="business" tint="blue" size={44} />
            <View className="min-w-0 flex-1">
              <Txt weight="bold">{payout.bank.name || "—"}</Txt>
              <Txt size="tiny" tone="muted">
                A/c No. {payout.bank.accountMasked || "—"}
              </Txt>
              <Txt size="tiny" tone="muted">
                IFSC: {payout.bank.ifsc || "—"}
              </Txt>
              <Txt size="tiny" tone="muted">
                Account Holder Name: {payout.bank.holder || "—"}
              </Txt>
            </View>
          </View>
        </Panel>

        <NoteBar
          tone="blue"
          icon="information-circle"
          title="Need Help?"
          detail="If your payout is delayed or failed, please contact our support team."
          right={
            <View className="rounded-tile border border-info px-3 py-2">
              <ActionLink
                label="Contact Support"
                accent="info"
                icon="none"
                onPress={() => router.push("/support")}
              />
            </View>
          }
        />

        {/*
          Both had no handler. "Download Receipt" is gone — the API has no
          receipt file to hand over — and sharing now sends the payout's own
          figures, which is what somebody wants it for.
        */}
        <Button
          label="Share Details"
          variant="outline"
          accent="info"
          icon="share-social-outline"
          onPress={() =>
            void Share.share({
              message: [
                `Reditoe payout ${payout.id}`,
                `Status: ${payout.status}`,
                `Amount: ₹${payout.amount.toFixed(2)}`,
                `Requested: ${payout.at}`,
                `Reference: ${payout.reference}`,
              ].join("\n"),
            }).catch(() => {})
          }
        />

        <Button
          label="Payout Summary"
          size="lg"
          iconRight="chevron-forward"
          onPress={() => router.replace("/payout-summary")}
        />
      </View>
    </Screen>
  );
}
