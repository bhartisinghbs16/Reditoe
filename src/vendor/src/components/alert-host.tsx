import React from "react";
import { Modal, Platform, Pressable, View } from "react-native";
import { Button, Txt } from "@/components/ui";
import { setAlertHost, type WebAlert } from "@/lib/alert";

/** Draws `Alert.alert` in the browser, where the phone's own box does not exist. */
export function AlertHost() {
  const [queue, setQueue] = React.useState<WebAlert[]>([]);

  React.useEffect(() => {
    if (Platform.OS !== "web") return;
    setAlertHost((alert) => setQueue((current) => [...current, alert]));
    return () => setAlertHost(null);
  }, []);

  const alert = queue[0];
  if (!alert) return null;

  const close = () => setQueue((current) => current.slice(1));
  const dismiss = () => {
    if (!alert.dismissable) return;
    close();
    const cancel = alert.buttons.find((button) => button.style === "cancel");
    if (alert.onDismiss) alert.onDismiss();
    else if (cancel) cancel.onPress?.();
    else alert.buttons[0]?.onPress?.();
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={dismiss}>
      <Pressable
        onPress={dismiss}
        accessibilityLabel="Dismiss"
        className="flex-1 items-center justify-center px-6"
        style={{ backgroundColor: "rgba(0,0,0,0.4)" }}
      >
        <Pressable
          onPress={() => {}}
          accessibilityRole="alert"
          className="w-full max-w-[360px] rounded-card bg-surface p-5"
        >
          <Txt size="lg" weight="bold">
            {alert.title}
          </Txt>
          {alert.message ? (
            <Txt size="sm" tone="soft" className="mt-2">
              {alert.message}
            </Txt>
          ) : null}
          <View className="mt-4 gap-2">
            {/* The way out goes last, under the actions it backs out of. */}
            {[...alert.buttons]
              .sort((a, b) => Number(a.style === "cancel") - Number(b.style === "cancel"))
              .map((button, index) => (
                <Button
                  key={`${button.text}-${index}`}
                  label={button.text ?? "OK"}
                  variant={button.style === "cancel" ? "plain" : "solid"}
                  accent={button.style === "destructive" ? "brand" : "indigo"}
                  onPress={() => {
                    close();
                    button.onPress?.();
                  }}
                />
              ))}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
