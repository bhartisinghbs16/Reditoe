import React from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Share, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import { Badge, Button, Card, IconPlate, NoteBar, Txt, colors } from "@/components/ui";
import { ScreenHeader } from "@/components/screen-header";
import { api } from "@/lib/api";
import { money } from "@/lib/format";

/**
 * Refer & earn for delivery partners.
 *
 * A partner can bring in another delivery partner or a restaurant. Each gets a
 * link of its own; the reward is the amount set in the admin panel for that
 * kind of referral, paid into the rider wallet once the newcomer is approved.
 */

type Target = "delivery_partner" | "vendor";

const TARGETS: Array<{
  key: Target;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  when: string;
}> = [
  {
    key: "delivery_partner",
    label: "Delivery partner",
    icon: "bicycle-outline",
    when: "once their KYC is approved",
  },
  {
    key: "vendor",
    label: "Restaurant",
    icon: "storefront-outline",
    when: "once the restaurant is approved",
  },
];

type Invite = { code: string; targetType: string; rewardAmount: number; link: string; status: string };
type Status = Awaited<ReturnType<typeof api.referralInvites>>;

const STATUS_LABEL: Record<string, { label: string; tone: "ok" | "warn" | "info" | "bad" | "neutral" }> = {
  invited: { label: "Invite sent", tone: "neutral" },
  registered: { label: "Signed up", tone: "info" },
  approved: { label: "Approved", tone: "ok" },
  rewarded: { label: "Rewarded", tone: "ok" },
  rejected: { label: "Not approved", tone: "bad" },
};

export default function ReferScreen() {
  const router = useRouter();
  const [enabled, setEnabled] = React.useState<boolean | null>(null);
  const [status, setStatus] = React.useState<Status | null>(null);
  const [selected, setSelected] = React.useState<Target>("delivery_partner");
  const [invites, setInvites] = React.useState<Partial<Record<Target, Invite>>>({});
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setError(null);
    try {
      const [config, mine] = await Promise.all([api.referralConfig(), api.referralInvites()]);
      setEnabled(config?.enabled !== false);
      setStatus(mine);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load your referrals.");
    } finally {
      setLoading(false);
    }
  }, []);

  // Every time the screen is opened, so an amount changed in the admin panel
  // shows without restarting the app.
  useFocusEffect(
    React.useCallback(() => {
      void load();
    }, [load]),
  );

  const amountFor = (target: Target) => Number(status?.amounts?.[target] ?? 0);

  /** The link for a target, made the first time it is needed and kept after. */
  async function linkFor(target: Target): Promise<Invite | null> {
    const have = invites[target];
    if (have?.link) return have;
    setBusy(true);
    setError(null);
    try {
      const invite = await api.createReferralInvite(target);
      setInvites((current) => ({ ...current, [target]: invite }));
      void load();
      return invite;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create your link.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function share() {
    const invite = await linkFor(selected);
    if (!invite) return;
    const target = TARGETS.find((entry) => entry.key === selected)!;
    const message =
      selected === "vendor"
        ? `List your restaurant on Reditoe and reach more customers. Sign up with my referral code ${invite.code}:\n\n${invite.link}`
        : `Deliver with Reditoe and earn on every order. Sign up as a ${target.label.toLowerCase()} with my referral code ${invite.code}:\n\n${invite.link}`;
    try {
      await Share.share({ title: "Join Reditoe", message });
    } catch {
      setError("Could not open the share sheet. Please try again.");
    }
  }

  const current = invites[selected];
  const target = TARGETS.find((entry) => entry.key === selected)!;
  const rows = status?.invites ?? [];

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-surface-sunken">
      <ScreenHeader title="Refer & Earn" trailing="none" onBack={() => router.back()} />
      <ScrollView
        contentContainerClassName="gap-3 p-4 pb-10"
        refreshControl={<RefreshControl refreshing={false} onRefresh={() => void load()} />}
      >
        {loading ? (
          <View className="items-center py-16">
            <ActivityIndicator color={colors.green[600]} />
          </View>
        ) : enabled === false ? (
          <NoteBar
            tone="amber"
            icon="pause-circle-outline"
            title="Referrals are paused"
            detail="Reditoe has switched the referral programme off for now. Check back later."
          />
        ) : (
          <>
            <Card className="p-4">
              <Txt weight="bold">Who are you inviting?</Txt>
              <View className="mt-3 flex-row gap-2.5">
                {TARGETS.map((entry) => {
                  const active = entry.key === selected;
                  return (
                    <Pressable
                      key={entry.key}
                      onPress={() => setSelected(entry.key)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: active }}
                      className={`flex-1 items-center rounded-tile border px-2 py-3.5 ${
                        active ? "border-green-600 bg-green-50" : "border-line bg-surface"
                      }`}
                    >
                      <IconPlate icon={entry.icon} tint={active ? "green" : "slate"} size={40} shape="circle" />
                      <Txt size="sm" weight="bold" className="mt-2 text-center">
                        {entry.label}
                      </Txt>
                      <Txt size="tiny" tone={active ? "green" : "muted"} weight="semibold" className="mt-0.5">
                        Earn {money(amountFor(entry.key))}
                      </Txt>
                    </Pressable>
                  );
                })}
              </View>
              <Txt size="tiny" tone="muted" className="mt-3">
                You get {money(amountFor(selected))} {target.when}. It goes into your wallet as a
                referral bonus and becomes withdrawable as you complete deliveries.
              </Txt>
            </Card>

            <Card className="p-4">
              <Txt size="tiny" tone="muted">
                Your link for a {target.label.toLowerCase()}
              </Txt>
              {current?.link ? (
                <>
                  <Txt size="sm" weight="semibold" className="mt-1.5">
                    {current.link}
                  </Txt>
                  <Txt size="tiny" tone="muted" className="mt-1">
                    Code {current.code}
                  </Txt>
                </>
              ) : (
                <Txt size="sm" tone="muted" className="mt-1.5">
                  Tap Share and we will make your link.
                </Txt>
              )}
              {error ? (
                <Txt size="tiny" tone="bad" className="mt-2">
                  {error}
                </Txt>
              ) : null}
              <Button
                label="Share via WhatsApp / more"
                icon="share-social-outline"
                className="mt-4"
                loading={busy}
                disabled={busy}
                onPress={() => void share()}
              />
            </Card>

            <Card className="p-4">
              <View className="flex-row items-center justify-between">
                <Txt weight="bold">Your referrals</Txt>
                <Txt size="tiny" tone="muted">
                  {status?.totals?.total ?? 0} sent · {money(status?.totals?.earned ?? 0)} earned
                </Txt>
              </View>
              {rows.length === 0 ? (
                <Txt size="sm" tone="muted" className="mt-3">
                  Nobody yet. Share your link and it will show here when they sign up.
                </Txt>
              ) : (
                rows.map((row) => {
                  const state = STATUS_LABEL[row.status] ?? { label: row.status, tone: "neutral" as const };
                  return (
                    <View key={row._id} className="mt-3 flex-row items-center border-t border-line pt-3">
                      <View className="min-w-0 flex-1">
                        <Txt size="sm" weight="semibold">
                          {row.targetType === "vendor"
                            ? "Restaurant"
                            : row.targetType === "delivery_partner"
                              ? "Delivery partner"
                              : "Customer"}
                        </Txt>
                        <Txt size="tiny" tone="muted">
                          {row.code} · {money(row.rewardAmount)}
                        </Txt>
                      </View>
                      <Badge label={state.label} tone={state.tone} />
                    </View>
                  );
                })
              )}
            </Card>
          </>
        )}
        {!loading && enabled !== false && error && !status ? (
          <Button label="Try again" variant="outline" onPress={() => void load()} />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}
