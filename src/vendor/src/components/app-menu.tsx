import React from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { IconPlate, Txt, colors } from "@/components/ui";
import type { TintName } from "@/lib/theme";
import { useStore } from "@/lib/store";

/** Every section of the app, behind the menu button on the main tabs. */
const LINKS: { icon: keyof typeof Ionicons.glyphMap; tint: TintName; label: string; href: string }[] = [
  { icon: "home-outline", tint: "red", label: "Dashboard", href: "/" },
  { icon: "bag-handle-outline", tint: "green", label: "Orders", href: "/orders" },
  { icon: "restaurant-outline", tint: "amber", label: "Menu", href: "/menu" },
  { icon: "wallet-outline", tint: "violet", label: "Payments", href: "/earnings" },
  { icon: "pricetag-outline", tint: "red", label: "Offers & Coupons", href: "/offers" },
  { icon: "storefront-outline", tint: "blue", label: "Restaurant Information", href: "/restaurant-info" },
  { icon: "time-outline", tint: "teal", label: "Working Hours", href: "/working-hours" },
  { icon: "bicycle-outline", tint: "green", label: "Delivery Area", href: "/delivery-area" },
  { icon: "business-outline", tint: "blue", label: "Bank Details", href: "/bank-details" },
  { icon: "document-text-outline", tint: "violet", label: "Documents", href: "/documents" },
  { icon: "notifications-outline", tint: "amber", label: "Notifications", href: "/notifications" },
  { icon: "settings-outline", tint: "blue", label: "Settings", href: "/more" },
  { icon: "headset-outline", tint: "red", label: "Help & Support", href: "/support" },
];

export function AppMenu({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const { vendor } = useStore();

  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <View className="flex-1 flex-row" style={{ backgroundColor: "rgba(0,0,0,0.35)" }}>
        <View className="h-full w-[290px] bg-surface">
          <SafeAreaView edges={["top", "bottom"]} className="flex-1">
            <View className="flex-row items-center gap-3 border-b border-line px-4 py-4">
              <View className="min-w-0 flex-1">
                <Txt size="lg" weight="bold" numberOfLines={1}>
                  {vendor.name}
                </Txt>
                <Txt size="tiny" tone="muted" numberOfLines={1}>
                  Outlet ID: {vendor.outletId}
                </Txt>
              </View>
              <Pressable
                onPress={onClose}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Close menu"
                className="active:opacity-60"
              >
                <Ionicons name="close" size={24} color={colors.ink.muted} />
              </Pressable>
            </View>

            <ScrollView contentContainerClassName="py-2">
              {LINKS.map((link) => (
                <Pressable
                  key={link.href}
                  accessibilityRole="button"
                  accessibilityLabel={link.label}
                  onPress={() => {
                    onClose();
                    router.push(link.href as never);
                  }}
                  className="flex-row items-center gap-3 px-4 py-2.5 active:opacity-70"
                >
                  <IconPlate icon={link.icon} tint={link.tint} size={36} />
                  <Txt weight="semibold">{link.label}</Txt>
                </Pressable>
              ))}
            </ScrollView>
          </SafeAreaView>
        </View>
        <Pressable onPress={onClose} accessibilityLabel="Close menu" className="flex-1" />
      </View>
    </Modal>
  );
}
