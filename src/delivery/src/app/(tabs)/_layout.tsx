import React from "react";
import { Tabs } from "expo-router";
import { Platform, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors } from "@/lib/theme";
import { useStore } from "@/lib/store";

/**
 * The bottom bar: Home, Orders, Earnings and Profile. The active tab is red and carries a short rule beneath
 * its label.
 */

function TabBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <View className="absolute -right-2.5 -top-1 h-[17px] min-w-[17px] items-center justify-center rounded-full border-2 border-white bg-brand-500 px-1">
      <Text className="text-[9px] font-bold text-white">{count > 9 ? "9+" : count}</Text>
    </View>
  );
}

/** Label with the reference's underline on the active tab. */
function TabLabel({ label, focused }: { label: string; focused: boolean }) {
  return (
    <View className="items-center">
      <Text
        style={{ color: focused ? colors.brand[500] : colors.ink.muted }}
        className={`text-[11px] ${focused ? "font-bold" : "font-medium"}`}
      >
        {label}
      </Text>
      {focused && (
        <View
          style={{ backgroundColor: colors.brand[500] }}
          className="mt-0.5 h-0.5 w-4 rounded-full"
        />
      )}
    </View>
  );
}

export default function TabsLayout() {
  const { counts } = useStore();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.brand[500],
        tabBarInactiveTintColor: colors.ink.muted,
        tabBarStyle: {
          backgroundColor: colors.surface.default,
          borderTopColor: colors.line.default,
          borderTopWidth: 1,
          height: Platform.OS === "ios" ? 88 : 68,
          paddingTop: 8,
          paddingBottom: Platform.OS === "ios" ? 28 : 10,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          tabBarLabel: ({ focused }) => <TabLabel label="Home" focused={focused} />,
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? "home" : "home-outline"} size={22} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="orders"
        options={{
          tabBarLabel: ({ focused }) => <TabLabel label="Orders" focused={focused} />,
          tabBarIcon: ({ color, focused }) => (
            <View>
              <Ionicons
                name={focused ? "bag-handle" : "bag-handle-outline"}
                size={22}
                color={color}
              />
              <TabBadge count={counts.New} />
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="earnings"
        options={{
          tabBarLabel: ({ focused }) => <TabLabel label="Earnings" focused={focused} />,
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? "wallet" : "wallet-outline"} size={22} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          tabBarLabel: ({ focused }) => <TabLabel label="Profile" focused={focused} />,
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? "person" : "person-outline"} size={22} color={color} />
          ),
        }}
      />
    </Tabs>
  );
}
