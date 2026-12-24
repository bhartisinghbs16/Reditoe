import React from "react";
import { ActivityIndicator, AppState, TextInput, View } from "react-native";
import { useRouter, useSegments } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button, Card, IconPlate, Txt, colors } from "@/components/ui";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { KeyboardScroll } from "@/components/keyboard";
import { Alert } from "@/lib/alert";
import { pickAndUploadDocument } from "@/lib/pick-document";

/** Screens a vendor can use while the application is still with us. */
const OPEN_WHILE_WAITING = new Set(["edit-profile", "delivery-area", "support", "signup"]);

/** What can be sent again when a document is what was wrong. */
const DOCUMENTS = [
  { type: "fssai", label: "FSSAI License" },
  { type: "pan", label: "PAN Card" },
  { type: "gst", label: "GST Certificate" },
  { type: "aadhaar", label: "Aadhaar Card" },
  { type: "shop", label: "Shop License" },
  { type: "bank", label: "Cancelled Cheque" },
];

/**
 * What a vendor sees before their application is approved.
 *
 * Signing in and being approved are separate questions. A vendor whose
 * application is still with us reaches the app and is told where it stands,
 * rather than being turned away at sign-in or dropped into order and menu
 * screens for a restaurant that is not live yet.
 *
 * `access` is the server's answer, not something re-derived here, so the app
 * and the API cannot disagree about what to show.
 */

interface Application {
  hasApplication: boolean;
  access: "dashboard" | "review" | "rejected" | "correction" | "none";
  headline: string;
  body?: string;
  reason?: string | null;
  canResubmit?: boolean;
  restaurantName?: string;
}

export function ApplicationGate({ children }: { children: React.ReactNode }) {
  const { session, signOut, refresh } = useStore();
  const router = useRouter();
  const route = useSegments()[0] ?? "";
  const [uploading, setUploading] = React.useState<string | null>(null);
  const [sentDocs, setSentDocs] = React.useState<string[]>([]);
  const access = React.useRef<Application["access"] | null>(null);
  /*
   * Read through a ref: the store hands out a new `refresh` with every poll,
   * and depending on it checked the application again each time - which takes
   * the navigator down and drops the vendor back on the dashboard.
   */
  const refreshAll = React.useRef(refresh);
  refreshAll.current = refresh;
  const [state, setState] = React.useState<Application | null>(null);
  const [checking, setChecking] = React.useState(true);
  const [note, setNote] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  /** `quietly` leaves what is on screen there while it asks. */
  const load = React.useCallback(async (quietly = false) => {
    if (!session) {
      access.current = null;
      setState(null);
      setChecking(false);
      return;
    }
    if (!quietly) setChecking(true);
    try {
      const fresh = await api.get<Application>("/vendor/application");
      const opened =
        fresh.access === "dashboard" && access.current !== null && access.current !== "dashboard";
      access.current = fresh.access;
      setState(fresh);
      // Everything was refused until now, so there is nothing loaded yet.
      if (opened) void refreshAll.current();
    } catch {
      // Unreachable is not a refusal — let the app through and let its own
      // screens report the outage. An answer already had still stands.
      if (!quietly) setState(null);
    } finally {
      setChecking(false);
    }
  }, [session]);

  React.useEffect(() => {
    void load();
  }, [load]);

  // An approval while the app was in the background should not need a restart.
  React.useEffect(() => {
    const back = AppState.addEventListener("change", (next) => {
      if (next === "active" && access.current && access.current !== "dashboard") void load(true);
    });
    return () => back.remove();
  }, [load]);

  const sendDocument = async (doc: (typeof DOCUMENTS)[number]) => {
    if (uploading) return;
    try {
      const sent = await pickAndUploadDocument(doc.type, () => setUploading(doc.type));
      if (sent) setSentDocs((current) => [...new Set([...current, doc.type])]);
    } catch (reason: any) {
      Alert.alert(`Could not upload your ${doc.label}`, reason?.message ?? "Please try again.");
    } finally {
      setUploading(null);
    }
  };

  const resubmit = async () => {
    setSending(true);
    setError(null);
    try {
      await api.post("/vendor/application/resubmit", { note: note.trim() || undefined });
      setNote("");
      setSentDocs([]);
      await load(true);
    } catch (reason: any) {
      setError(reason?.message ?? "Could not resubmit your application.");
    } finally {
      setSending(false);
    }
  };

  if (!session) return <>{children}</>;

  if (checking) {
    return (
      <View className="flex-1 items-center justify-center bg-surface-sunken">
        <ActivityIndicator size="large" color={colors.brand[600]} />
      </View>
    );
  }

  if (!state || state.access === "dashboard" || state.access === "none") {
    return <>{children}</>;
  }

  const rejected = state.access === "rejected";
  const covered = !OPEN_WHILE_WAITING.has(route);

  /*
   * Laid over the app rather than put in its place: with the navigator taken
   * away there was no way to the screens where a detail is corrected, so a
   * vendor was told to fix something and given nowhere to do it.
   */
  return (
    <View className="flex-1">
      {children}
      {covered && (
    <SafeAreaView edges={["top"]} className="absolute inset-0 bg-surface-sunken">
      <KeyboardScroll contentContainerClassName="p-4 pb-10">
        <Card className="items-center p-6">
          <IconPlate
            icon={rejected ? "alert-circle" : "time-outline"}
            tint={rejected ? "red" : "amber"}
            size={54}
          />
          <Txt size="xl" weight="bold" className="mt-3 text-center">
            {state.headline}
          </Txt>
          <Txt size="sm" tone="muted" className="mt-2 text-center">
            {state.body}
          </Txt>

          {state.restaurantName && (
            <Txt size="tiny" tone="faint" className="mt-3">
              Application for {state.restaurantName}
            </Txt>
          )}
        </Card>

        {/* The reason is the whole point of the screen when there is one. */}
        {state.reason && (
          <Card className="mt-3 p-4">
            <Txt size="tiny" tone="muted">
              {rejected ? "Reason for rejection" : "What needs changing"}
            </Txt>
            <Txt size="sm" className="mt-1">
              {state.reason}
            </Txt>
          </Card>
        )}

        {state.canResubmit && (
          <Card className="mt-3 p-4">
            <Txt weight="bold">Correct your details</Txt>
            <View className="mt-2.5 flex-row gap-2">
              <Button
                label="Edit details"
                icon="create-outline"
                variant="outline"
                size="sm"
                className="flex-1"
                onPress={() => router.push("/edit-profile")}
              />
              <Button
                label="Set location"
                icon="location-outline"
                variant="outline"
                size="sm"
                className="flex-1"
                onPress={() => router.push("/delivery-area")}
              />
            </View>

            <Txt size="sm" weight="semibold" className="mt-4">
              Replace a document
            </Txt>
            {DOCUMENTS.map((doc) => (
              <View key={doc.type} className="mt-2 flex-row items-center gap-2">
                <Txt size="sm" tone="soft" className="min-w-0 flex-1">
                  {doc.label}
                </Txt>
                {sentDocs.includes(doc.type) && (
                  <Ionicons name="checkmark-circle" size={16} color={colors.ok.default} />
                )}
                <Button
                  label={uploading === doc.type ? "Sending…" : "Upload"}
                  icon="cloud-upload-outline"
                  variant="outline"
                  size="sm"
                  disabled={uploading !== null}
                  onPress={() => void sendDocument(doc)}
                />
              </View>
            ))}
          </Card>
        )}

        {state.canResubmit && (
          <Card className="mt-3 p-4">
            <Txt weight="bold">Send it back for review</Txt>
            <Txt size="tiny" tone="muted" className="mt-0.5">
              Correct your details first, then resubmit.
            </Txt>
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder="Anything to tell the reviewer? (optional)"
              placeholderTextColor={colors.ink.faint}
              multiline
              className="mt-3 min-h-[76px] rounded-tile border border-line p-3 text-[14px] text-ink"
              style={{ textAlignVertical: "top" }}
            />
            {error && (
              <Txt size="tiny" tone="bad" className="mt-2">
                {error}
              </Txt>
            )}
            <Button
              label={sending ? "Sending…" : "Submit for review again"}
              className="mt-3"
              disabled={sending}
              onPress={() => void resubmit()}
            />
          </Card>
        )}

        <View className="mt-3 flex-row gap-3">
          <Button
            label="Check again"
            variant="outline"
            icon="refresh-outline"
            className="flex-1"
            onPress={() => void load()}
          />
          <Button
            label="Sign out"
            variant="outline"
            icon="log-out-outline"
            className="flex-1"
            onPress={() => void signOut()}
          />
        </View>
        <Button
          label="Help & Support"
          variant="plain"
          icon="headset-outline"
          className="mt-3"
          onPress={() => router.push("/support")}
        />
      </KeyboardScroll>
    </SafeAreaView>
      )}
    </View>
  );
}
