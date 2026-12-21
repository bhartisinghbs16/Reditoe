import React from "react";
import { Pressable, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Txt, colors } from "@/components/ui";
import { currencyExact } from "@/lib/format";
import { useStore } from "@/lib/store";

/**
 * The offers row on the cart and payment screens: what is applied, or how many
 * offers this order can use, and the way through to them.
 */
export function OffersStrip({ from, className = "" }: { from: "cart" | "checkout"; className?: string }) {
  const router = useRouter();
  const { appliedOffer, lockedOffers, offers, totals } = useStore();

  const detail = appliedOffer
    ? totals.couponError
      ? `Not applied: ${totals.couponError}`
      : `You saved ${currencyExact(totals.discount)} on this order`
    : offers.length > 0
      ? `${offers.length} ${offers.length === 1 ? "offer" : "offers"} for this order`
      : lockedOffers.length > 0
        ? `Add ${currencyExact(lockedOffers[0].short)} more to use ${lockedOffers[0].offer.code}`
        : "No offers for this order yet";

  return (
    <Pressable
      onPress={() => router.push({ pathname: "/offers", params: { from } })}
      className={`flex-row items-center gap-3 rounded-card border border-leaf-100 bg-leaf-50 px-3 py-3 active:opacity-80 ${className}`}
    >
      <Ionicons name="pricetags-outline" size={24} color={colors.leaf[600]} />
      <View className="min-w-0 flex-1">
        <Txt weight="bold" numberOfLines={1}>
          {!appliedOffer
            ? "Save more with offers"
            : totals.couponError
              ? appliedOffer.code
              : `${appliedOffer.code} applied`}
        </Txt>
        <Txt size="tiny" tone="muted" numberOfLines={2}>
          {detail}
        </Txt>
      </View>
      <View className="flex-row items-center gap-0.5 rounded-lg border border-line bg-white px-2.5 py-2">
        <Txt size="tiny" weight="bold">
          View offers
        </Txt>
        <Ionicons name="chevron-forward" size={13} color={colors.ink.default} />
      </View>
    </Pressable>
  );
}
