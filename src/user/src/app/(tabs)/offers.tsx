import React from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import { Card, IconTile, SectionHead, Txt, colors } from "@/components/ui";
import { HeaderAction } from "@/components/screen-header";
import { LinearGradient } from "@/components/photo";
import { offerGroups, offerSteps } from "@/lib/data";
import { accents } from "@/lib/theme";
import { currency, currencyExact, date } from "@/lib/format";
import { useStore } from "@/lib/store";
import type { Offer } from "@/lib/data";

/**
 * "Offers & Coupons": the code field, the circular category row, the perforated coupon tickets and
 * the four-step explainer at the foot. It lists only the coupons the cart can
 * use (see `offers` in the store), so it stays empty until a dish is added.
 */

/** A coupon ticket — tinted stub, perforation, then the detail and Apply. */
function CouponTicket({
  offer,
  applied,
  short = 0,
  note,
  onApply,
  onRemove,
}: {
  offer: Offer;
  applied: boolean;
  /** Rupees still to add before it can be used; 0 when it can be. */
  short?: number;
  /** Why it cannot be used on this order, when that is not the amount. */
  note?: string;
  onApply: () => void;
  onRemove: () => void;
}) {
  const tint = accents[offer.accent];

  return (
    <View className="mx-4 mb-3 flex-row overflow-hidden rounded-card">
      {/* Stub */}
      <View
        style={{ backgroundColor: tint.bg }}
        className="w-[88px] items-center justify-center px-1 py-5"
      >
        {offer.lead ? (
          <Txt size="tiny" weight="bold" style={{ color: tint.fg }}>
            {offer.lead}
          </Txt>
        ) : null}
        <Txt weight="bold" style={{ color: tint.fg }} className="text-2xl">
          {offer.figure}
        </Txt>
        <Txt size="tiny" weight="bold" style={{ color: tint.fg }}>
          {offer.trail}
        </Txt>
      </View>

      {/* Perforation — two notches and a dashed seam, as the reference draws. */}
      <View className="w-0">
        <View
          style={{ backgroundColor: "#ffffff" }}
          className="absolute -left-2 -top-2 h-4 w-4 rounded-full"
        />
        <View
          style={{ backgroundColor: "#ffffff" }}
          className="absolute -bottom-2 -left-2 h-4 w-4 rounded-full"
        />
      </View>

      <View
        style={{ backgroundColor: `${tint.bg}80` }}
        className="min-w-0 flex-1 flex-row items-center gap-2 p-3"
      >
        <View className="min-w-0 flex-1">
          {offer.issuedToYou ? (
            <View className="mb-1 self-start rounded-md bg-leaf-50 px-1.5 py-0.5">
              <Txt size="micro" weight="bold" className="text-leaf-700">
                Issued to you
              </Txt>
            </View>
          ) : null}
          <Txt size="sm" weight="bold" numberOfLines={2}>
            {offer.title}
          </Txt>
          <Txt size="tiny" tone="muted" numberOfLines={2}>
            {offer.detail}
          </Txt>

          <View className="mt-2 flex-row items-center gap-1.5 self-start rounded-md border border-line bg-white px-2 py-1">
            <Txt size="micro" weight="semibold" tone="muted">
              Code:{" "}
              <Txt size="micro" weight="bold" style={{ color: tint.fg }}>
                {offer.code}
              </Txt>
            </Txt>
          </View>

          <Txt size="micro" tone="muted" className="mt-1.5">
            {[
              offer.minOrder > 0 ? `Min. order ${currency(offer.minOrder)}` : "No minimum order",
              offer.kind === "percent" && offer.maxDiscount
                ? `up to ${currency(offer.maxDiscount)} off`
                : null,
              offer.expiresOn ? `valid till ${date(offer.expiresOn)}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Txt>
          {short > 0 ? (
            <Txt size="tiny" weight="bold" tone="brand" className="mt-1">
              Add {currencyExact(short)} more to use this
            </Txt>
          ) : note ? (
            <Txt size="tiny" weight="bold" tone="brand" className="mt-1">
              {note}
            </Txt>
          ) : null}
        </View>

        <Pressable
          onPress={applied ? onRemove : onApply}
          disabled={(short > 0 || Boolean(note)) && !applied}
          accessibilityLabel={`${applied ? "Remove" : "Apply"} ${offer.code}`}
          className={`h-9 items-center justify-center rounded-tile border px-4 active:opacity-70 ${
            applied
              ? "border-leaf-600 bg-leaf-50"
              : short > 0 || note
                ? "border-line bg-white opacity-50"
                : "border-brand-500 bg-white"
          }`}
        >
          <Txt size="sm" weight="bold" tone={applied ? "ok" : short > 0 || note ? "muted" : "brand"}>
            {applied ? "Remove" : "Apply"}
          </Txt>
        </Pressable>
      </View>
    </View>
  );
}

export default function OffersScreen() {
  const router = useRouter();
  const { applyOffer, appliedOffer, itemCount, lockedOffers, myCoupons, offers, refreshOffers } = useStore();
  // Which screen opened this one, when it was not the tab bar.
  const { from, show } = useLocalSearchParams<{ from?: string; show?: string }>();
  /** "My Coupons": only the ones issued to this customer, usable now or not. */
  const [mine, setMine] = React.useState(show === "mine");
  React.useEffect(() => {
    if (show !== "mine") return;
    setMine(true);
    router.setParams({ show: "" });
  }, [show, router]);
  const [group, setGroup] = React.useState<string>("all");
  const [code, setCode] = React.useState("");
  const [codeProblem, setCodeProblem] = React.useState<string | null>(null);

  useFocusEffect(refreshOffers);
  // Leaving puts the full list back, so the Offers tab never reopens on "My Coupons".
  useFocusEffect(React.useCallback(() => () => setMine(false), []));

  // Only the groups there is something in; four of the six could never have any.
  const present = new Set([...offers, ...lockedOffers.map((e) => e.offer)].map((o) => o.group));
  const groups = offerGroups.filter((entry) => entry.id === "all" || present.has(entry.id));
  const inGroup = (offer: Offer) =>
    mine
      ? offer.issuedToYou === true
      : group === "all" || !present.has(group as Offer["group"]) || offer.group === group;
  const shown = offers.filter(inGroup);
  const locked = lockedOffers.filter((entry) => inGroup(entry.offer));
  const listed = new Set([...shown, ...locked.map((e) => e.offer)].map((o) => o.id));
  const elsewhere = mine ? myCoupons.filter((offer) => !listed.has(offer.id)) : [];

  const apply = (offer: Offer) => {
    applyOffer(offer);
    if (itemCount === 0) return;
    if (from === "checkout") router.dismissTo("/checkout");
    else if (from === "cart") router.dismissTo("/cart");
    else router.push("/cart");
  };

  const applyCode = () => {
    const typed = code.trim().toLowerCase();
    if (!typed) return;
    const match = offers.find((o) => o.code.toLowerCase() === typed);
    if (match) {
      setCodeProblem(null);
      apply(match);
      return;
    }
    const waiting = lockedOffers.find((entry) => entry.offer.code.toLowerCase() === typed);
    setCodeProblem(
      waiting
        ? `Add ${currencyExact(waiting.short)} more to your cart to use ${waiting.offer.code}.`
        : itemCount === 0
          ? "Add a dish to your cart first, then apply the code."
          : "This code cannot be used on this order. Check the spelling, or pick an offer below."
    );
  };

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-surface">
      <View className="flex-row items-center gap-3 bg-surface px-4 pb-3 pt-2">
        <View className="min-w-0 flex-1">
          <Txt size="2xl" weight="bold">
            Offers & Coupons
          </Txt>
          <Txt size="tiny" tone="muted">
            Save more on every order
          </Txt>
        </View>
        <HeaderAction
          icon="ticket-outline"
          label={mine ? "All Offers" : "My Coupons"}
          onPress={() => setMine((on) => !on)}
        />
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerClassName={itemCount > 0 ? "pb-28" : "pb-8"}
      >
        {/* Coupon code */}
        <Card className="mx-4 flex-row items-center gap-3 p-3">
          <IconTile icon="pricetag" tint={accents.red} size={40} square />
          <View className="min-w-0 flex-1">
            <Txt size="tiny" tone="muted">
              Have a coupon code?
            </Txt>
            <TextInput
              value={code}
              onChangeText={(next) => {
                setCode(next);
                setCodeProblem(null);
              }}
              placeholder="Enter code here"
              placeholderTextColor={colors.ink.faint}
              autoCapitalize="characters"
              className="h-7 p-0 text-[15px] font-semibold text-ink"
            />
          </View>
          <Pressable
            onPress={applyCode}
            className="h-11 items-center justify-center rounded-tile border border-brand-500 px-5 active:opacity-70"
          >
            <Txt weight="bold" tone="brand">
              Apply
            </Txt>
          </Pressable>
        </Card>

        {codeProblem ? (
          <Txt size="tiny" weight="semibold" tone="bad" className="mx-5 mt-2">
            {codeProblem}
          </Txt>
        ) : null}

        {/* Categories */}
        {!mine && groups.length > 2 && <Card className="mx-4 mt-4 px-1 py-3">
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="gap-1 px-2"
          >
            {groups.map((entry) => {
              const active = group === entry.id;
              return (
                <Pressable
                  key={entry.id}
                  onPress={() => setGroup(entry.id)}
                  className="w-[74px] items-center gap-1.5 active:opacity-70"
                >
                  <IconTile icon={entry.icon} tint={accents[entry.accent]} size={46} />
                  <Txt
                    size="micro"
                    weight="semibold"
                    tone={active ? "brand" : "soft"}
                    numberOfLines={1}
                  >
                    {entry.label}
                  </Txt>
                  <View
                    className={`h-[3px] w-8 rounded-full ${
                      active ? "bg-brand-600" : "bg-transparent"
                    }`}
                  />
                </Pressable>
              );
            })}
          </ScrollView>
        </Card>}

        {/* Coupons */}
        <SectionHead
          title={mine ? "Coupons issued to you" : "Offers for this order"}
          onAction={!mine && group !== "all" ? () => setGroup("all") : undefined}
          className="mb-3 mt-6 px-4"
        />

        {shown.length === 0 && locked.length === 0 && elsewhere.length === 0 && (
          <Txt size="sm" tone="muted" className="mx-4 mb-2">
            {mine
              ? "No coupons have been issued to you yet. When Reditoe or a restaurant gives you one, it appears here."
              : itemCount > 0
              ? "No offers apply to this order yet. Offers for this restaurant, and coupons issued to you, appear here when the order qualifies."
              : "Add a dish to your cart to see the offers you can use on that order."}
          </Txt>
        )}

        {shown.map((offer) => (
          <CouponTicket
            key={offer.id}
            offer={offer}
            applied={appliedOffer?.id === offer.id}
            onApply={() => apply(offer)}
            onRemove={() => applyOffer(null)}
          />
        ))}

        {locked.map(({ offer, short }) => (
          <CouponTicket
            key={offer.id}
            offer={offer}
            short={short}
            applied={appliedOffer?.id === offer.id}
            onApply={() => apply(offer)}
            onRemove={() => applyOffer(null)}
          />
        ))}

        {elsewhere.map((offer) => (
          <CouponTicket
            key={offer.id}
            offer={offer}
            applied={false}
            note={
              itemCount === 0
                ? "Add a dish to your cart to use this"
                : "Not for the restaurant in your cart"
            }
            onApply={() => {}}
            onRemove={() => {}}
          />
        ))}

        {/* How to apply */}
        <Card className="mx-4 mt-3 p-4">
          <Txt weight="bold">How to apply offers?</Txt>
          <View className="mt-4 flex-row">
            {offerSteps.map((step, index) => (
              <React.Fragment key={step.label}>
                {index > 0 && (
                  <View className="w-4 items-center pt-4">
                    <Ionicons
                      name="chevron-forward"
                      size={14}
                      color={colors.ink.faint}
                    />
                  </View>
                )}
                <View className="flex-1 items-center gap-1.5">
                  <IconTile icon={step.icon} tint={accents[step.accent]} size={44} />
                  <Txt
                    size="micro"
                    tone="soft"
                    numberOfLines={3}
                    className="text-center"
                  >
                    {step.label}
                  </Txt>
                  <View
                    style={{ backgroundColor: accents[step.accent].fg }}
                    className="h-5 w-5 items-center justify-center rounded-full"
                  >
                    <Txt size="micro" weight="bold" tone="white">
                      {index + 1}
                    </Txt>
                  </View>
                </View>
              </React.Fragment>
            ))}
          </View>
        </Card>

        <View className="mx-4 mt-4 flex-row items-center gap-2 rounded-card bg-surface-sunken px-3 py-3">
          <Ionicons name="information-circle-outline" size={17} color={colors.ink.muted} />
          <Txt size="tiny" tone="muted" className="flex-1">
            One coupon applies per order. Discounts come off the item total before
            taxes; free-delivery codes waive the fee instead. Each coupon shows its own minimum order.
          </Txt>
        </View>
      </ScrollView>

    </SafeAreaView>
  );
}
