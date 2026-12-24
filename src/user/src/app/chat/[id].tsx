import React from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import { Txt, colors } from "@/components/ui";
import { ScreenHeader } from "@/components/screen-header";
import { api, ApiError, type OrderChat } from "@/lib/api";
import { KeyboardAvoider } from "@/components/keyboard";

/**
 * Messaging the delivery partner about this order.
 *
 * The Chat button on the tracking screen opened the phone's SMS app, which
 * meant handing a rider's number to the customer's messaging app and losing
 * every word of it to a private thread nobody could look at afterwards.
 *
 * Polled rather than held on a socket: this is two people arranging a
 * handover over a few minutes, and a message that lands a few seconds late
 * costs nothing next to a connection kept open for every order in the city.
 */

const POLL_MS = 6_000;

export default function OrderChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();

  const [chat, setChat] = React.useState<OrderChat | null>(null);
  const [draft, setDraft] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  /** Nobody has accepted the delivery yet, so there is nobody to write to. */
  const [waiting, setWaiting] = React.useState(false);
  const [sending, setSending] = React.useState(false);
  const scroller = React.useRef<ScrollView | null>(null);

  const load = React.useCallback(async () => {
    if (!id) return;
    try {
      setChat(await api.orderChat(id));
      setWaiting(false);
      setError(null);
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === "NO_RIDER_YET") {
        setWaiting(true);
        setError(null);
        return;
      }
      setError(reason instanceof Error ? reason.message : "Could not open this chat.");
    }
  }, [id]);

  React.useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  const send = async () => {
    const text = draft.trim();
    if (!text || !id) return;
    setSending(true);
    setError(null);
    // Cleared first: leaving it in the box invites the same message twice
    // while the request is still going.
    setDraft("");
    try {
      setChat(await api.sendOrderChat(id, text));
    } catch (reason) {
      setDraft(text);
      setError(reason instanceof Error ? reason.message : "That did not send.");
    } finally {
      setSending(false);
    }
  };

  const closed = chat ? !chat.open : false;

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-surface-sunken">
      <ScreenHeader
        title="Delivery partner"
        subtitle={chat?.orderNumber ? `Order ${chat.orderNumber}` : undefined}
      />

      <KeyboardAvoider
        behavior="padding"
        keyboardVerticalOffset={Platform.OS === "ios" ? 90 : 0}
        className="flex-1"
      >
        {!chat ? (
          <View className="flex-1 items-center px-8 pt-12">
            {waiting ? (
              <>
                <Ionicons name="bicycle-outline" size={30} color={colors.ink.faint} />
                <Txt weight="bold" className="mt-2">
                  No delivery partner yet
                </Txt>
                <Txt size="tiny" tone="muted" className="mt-0.5 text-center">
                  You can write to them here as soon as one accepts your order.
                </Txt>
              </>
            ) : error ? null : (
              <ActivityIndicator color={colors.brand[600]} />
            )}
          </View>
        ) : (
          <ScrollView
            ref={scroller}
            contentContainerClassName="px-4 py-4 gap-2"
            onContentSizeChange={() => scroller.current?.scrollToEnd({ animated: false })}
            keyboardShouldPersistTaps="handled"
          >
            {chat.messages.length === 0 && (
              <View className="mt-8 items-center px-6">
                <Ionicons name="chatbubbles-outline" size={30} color={colors.ink.faint} />
                <Txt weight="bold" className="mt-2">
                  Say hello
                </Txt>
                <Txt size="tiny" tone="muted" className="mt-0.5 text-center">
                  Gate codes, landmarks, or anything that helps them find you.
                </Txt>
              </View>
            )}

            {chat.messages.map((entry, index) => (
              <View
                key={`${entry.sentAt ?? index}-${index}`}
                className={`max-w-[82%] rounded-card px-3 py-2.5 ${
                  entry.mine
                    ? "self-end bg-brand-600"
                    : "self-start border border-line bg-surface"
                }`}
              >
                <Txt size="sm" tone={entry.mine ? "white" : "default"}>
                  {entry.message}
                </Txt>
              </View>
            ))}
          </ScrollView>
        )}

        {error && (
          <View className="mx-4 mb-2 flex-row items-start gap-2 rounded-tile bg-bad-soft px-3 py-2.5">
            <Ionicons name="alert-circle" size={15} color={colors.bad.default} />
            <Txt size="tiny" className="flex-1 text-bad-ink">
              {error}
            </Txt>
          </View>
        )}

        {closed ? (
          <View className="border-t border-line bg-surface px-4 py-3">
            <Txt size="tiny" tone="muted" className="text-center">
              This order is finished, so the chat is closed. Contact support if you
              still need help.
            </Txt>
          </View>
        ) : !chat ? null : (
          <View className="flex-row items-end gap-2 border-t border-line bg-surface px-3 py-2.5">
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder="Message your delivery partner…"
              placeholderTextColor={colors.ink.faint}
              multiline
              className="max-h-28 min-h-11 flex-1 rounded-card border border-line px-3 py-2.5 text-ink"
            />
            <Pressable
              onPress={send}
              disabled={!draft.trim() || sending}
              accessibilityLabel="Send message"
              className={`h-11 w-11 items-center justify-center rounded-full ${
                draft.trim() && !sending ? "bg-brand-600" : "bg-line"
              }`}
            >
              <Ionicons name="send" size={17} color="#fff" />
            </Pressable>
          </View>
        )}
      </KeyboardAvoider>
    </SafeAreaView>
  );
}
