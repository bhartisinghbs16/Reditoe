import { useEffect } from "react";
import { ActivityIndicator, View } from "react-native";
import { Stack, useRouter, useSegments, type ErrorBoundaryProps } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useFonts } from "expo-font";
import * as SplashScreen from "expo-splash-screen";
import Ionicons from "@expo/vector-icons/Ionicons";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { StoreProvider, useStore } from "@/lib/store";
import { AlertHost } from "@/components/alert-host";
import { ApplicationGate } from "@/components/application-gate";
import { NotificationTaps } from "@/components/notification-taps";
import { Button, Txt } from "@/components/ui";
import { UpdatePrompt } from "@/components/update-prompt";
import { colors } from "@/lib/theme";
import "@/global.css";

SplashScreen.preventAutoHideAsync().catch(() => {});

/** Shown in place of a blank screen when one of them fails to draw. */
export function ErrorBoundary({ retry }: ErrorBoundaryProps) {
  return (
    <View className="flex-1 items-center justify-center gap-3 bg-surface-sunken px-8">
      <Ionicons name="alert-circle-outline" size={40} color={colors.brand[600]} />
      <Txt size="lg" weight="bold" className="text-center">
        Something went wrong
      </Txt>
      <Txt size="sm" tone="muted" className="text-center">
        This screen could not be shown. Your orders are safe.
      </Txt>
      <Button label="Try again" icon="refresh-outline" onPress={() => void retry()} />
    </View>
  );
}

/** The routes reachable without a session. */
const PUBLIC_ROUTES = new Set(["login", "signup"]);

/**
 * Sends a signed-out vendor to the login screen and a signed-in one back into
 * the app. Lives inside the provider because it needs the session, and inside
 * the navigator because redirecting before mount is a no-op.
 */
function SessionGate({ children }: { children: React.ReactNode }) {
  const { authReady, session, restoreError, retryRestore, signOut } = useStore();
  const segments = useSegments();
  const router = useRouter();

  const route = segments[0] ?? "";
  const onPublicRoute = PUBLIC_ROUTES.has(route);

  useEffect(() => {
    if (!authReady || restoreError) return;
    if (!session && !onPublicRoute) router.replace("/login");
    else if (session && route === "login") router.replace("/");
  }, [authReady, restoreError, session, onPublicRoute, route, router]);

  if (!authReady) {
    return (
      <View className="flex-1 items-center justify-center bg-surface-sunken">
        <ActivityIndicator size="large" color={colors.brand[600]} />
      </View>
    );
  }

  // Still signed in, as far as this phone knows; the server could not be asked.
  if (restoreError && !session) {
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-surface-sunken px-8">
        <Ionicons name="cloud-offline-outline" size={40} color={colors.brand[600]} />
        <Txt size="lg" weight="bold" className="text-center">
          Can&apos;t reach Reditoe
        </Txt>
        <Txt size="sm" tone="muted" className="text-center">
          {restoreError}
        </Txt>
        <Button label="Try again" icon="refresh-outline" onPress={retryRestore} />
        <Button label="Sign out" variant="plain" size="sm" onPress={() => void signOut()} />
      </View>
    );
  }

  /* Signed in is not the same as approved: the gate shows where the
     application stands until it is, and lets the app through once it is. */
  return <ApplicationGate>{children}</ApplicationGate>;
}

export default function RootLayout() {
  // The icon set is a font; without loading it every glyph is a blank box.
  const [fontsLoaded] = useFonts({ ...Ionicons.font });

  useEffect(() => {
    if (fontsLoaded) SplashScreen.hideAsync().catch(() => {});
  }, [fontsLoaded]);

  if (!fontsLoaded) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardProvider>
      <SafeAreaProvider>
        <StoreProvider>
          <StatusBar style="dark" />
          <SessionGate>
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: colors.surface.sunken },
                animation: "slide_from_right",
              }}
            />
          </SessionGate>
          <NotificationTaps />
          <UpdatePrompt />
          <AlertHost />
        </StoreProvider>
      </SafeAreaProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}
