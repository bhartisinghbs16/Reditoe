import React from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { IconPlate, Txt, colors } from "@/components/ui";
import type { TintName } from "@/lib/theme";
import { useStore } from "@/lib/store";

/** Every screen a partner can open, behind the menu button on the main tabs. */
const LINKS: { icon: keyof typeof Ionicons.glyphMap; tint: TintName; label: string; href: string }[] = [
  { icon: "home-outline", tint: "red", label: "Home", href: "/" },
  { icon: "bag-handle-outline", tint: "orange", label: "Orders", href: "/orders" },
  { icon: "wallet-outline", tint: "green", label: "Earnings", href: "/earnings" },
  { icon: "cash-outline", tint: "violet", label: "Payouts", href: "/payout-summary" },
  { icon: "business-outline", tint: "blue", label: "Bank Details", href: "/bank-details" },
  { icon: "document-text-outline", tint: "blue", label: "Documents", href: "/documents" },
  { icon: "notifications-outline", tint: "amber", label: "Notifications", href: "/notifications" },
  { icon: "gift-outline", tint: "green", label: "Refer & Earn", href: "/refer" },
  { icon: "person-outline", tint: "teal", label: "Profile", href: "/profile" },
  { icon: "settings-outline", tint: "slate", label: "Settings", href: "/settings" },
  { icon: "headset-outline", tint: "red", label: "Help & Support", href: "/support" },
];

export function AppMenu({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const { rider } = useStore();

  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <View className="flex-1 flex-row" style={{ backgroundColor: "rgba(0,0,0,0.35)" }}>
        <View className="h-full w-[290px] bg-surface">
          <SafeAreaView edges={["top", "bottom"]} className="flex-1">
            <View className="flex-row items-center gap-3 border-b border-line px-4 py-4">
              <View className="min-w-0 flex-1">
                <Txt size="lg" weight="bold" numberOfLines={1}>
                  {rider.name || "Menu"}
                </Txt>
                <Txt size="tiny" tone="muted">
                  {rider.id}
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
        <Pressable
          onPress={onClose}
          accessibilityLabel="Close menu"
          className="flex-1"
        />
      </View>
    </Modal>
  );
}
