import React from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { Button, Divider, IconPlate, Panel, Screen, Txt } from "@/components/ui";
import { ScreenHeader } from "@/components/screen-header";

/** What "Safety Guidelines" on the home screen opens. */

const GUIDELINES = [
  {
    icon: "shield-checkmark-outline" as const,
    title: "Wear your helmet",
    detail: "Strapped, on every trip, however short.",
  },
  {
    icon: "speedometer-outline" as const,
    title: "Keep to the speed limit",
    detail: "Follow signals and lanes. No order is worth a risk on the road.",
  },
  {
    icon: "phone-portrait-outline" as const,
    title: "Stop before you use your phone",
    detail: "Pull over to accept an order, call or check the map.",
  },
  {
    icon: "rainy-outline" as const,
    title: "Slow down in rain and at night",
    detail: "Use your headlight and leave more room to brake.",
  },
  {
    icon: "construct-outline" as const,
    title: "Check your vehicle before you start",
    detail: "Brakes, tyres, lights and fuel. Keep your licence and papers with you.",
  },
  {
    icon: "call-outline" as const,
    title: "In an emergency, get safe first",
    detail: "Call 112 for police or an ambulance, then tell our support team.",
  },
];

export default function Safety() {
  const router = useRouter();
  return (
    <Screen>
      <ScreenHeader title="Safety Guidelines" />
      <View className="gap-3.5 px-4 pt-3.5">
        <Panel title="On every delivery" bodyClassName="pb-2">
          {GUIDELINES.map((item, index) => (
            <View key={item.title}>
              {index > 0 && <Divider className="ml-16" />}
              <View className="flex-row items-center gap-3 px-4 py-3">
                <IconPlate icon={item.icon} tint="blue" size={38} />
                <View className="min-w-0 flex-1">
                  <Txt weight="semibold">{item.title}</Txt>
                  <Txt size="tiny" tone="muted" className="mt-0.5">
                    {item.detail}
                  </Txt>
                </View>
              </View>
            </View>
          ))}
        </Panel>
        <Button
          label="Help & Support"
          variant="outline"
          accent="brand"
          icon="headset-outline"
          onPress={() => router.push("/support")}
        />
      </View>
    </Screen>
  );
}
