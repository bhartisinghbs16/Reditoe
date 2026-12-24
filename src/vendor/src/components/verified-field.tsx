import React from "react";
import { Keyboard, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Button, Txt, colors } from "@/components/ui";
import { TextField } from "@/components/form";
import { API_BASE, NGROK_HEADERS } from "@/lib/api";
import { cleanEmail, cleanPhone, emailError, phoneError } from "@/lib/validation";

/**
 * A contact detail the vendor has to prove they hold.
 *
 * Asks the server for a code and takes it back. The proof it reports upward
 * comes from the server, and registration refuses the contact without one -
 * so a tick drawn in the app on its own gets nowhere.
 */
async function call(path: string, body: unknown) {
  // Never left hanging: a request that has not answered in 20 s is reported
  // as a failure the vendor can retry, rather than a spinner that never ends.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...NGROK_HEADERS,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text();
    const payload = text ? JSON.parse(text) : null;
    if (!response.ok) throw new Error(payload?.message ?? `Request failed (${response.status})`);
    return payload;
  } catch (error: any) {
    if (error?.name === "AbortError") {
      throw new Error("The server took too long to answer. Please try again.");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** How long before another code can be asked for. */
const RESEND_SECONDS = 30;

export function VerifiedField({
  channel,
  label,
  placeholder,
  icon,
  value,
  onChangeText,
  keyboardType,
  proof,
  onVerified,
  className = "",
}: {
  channel: "email" | "phone";
  label: string;
  placeholder: string;
  icon: keyof typeof Ionicons.glyphMap;
  value: string;
  onChangeText: (next: string) => void;
  keyboardType?: "default" | "numeric" | "email-address" | "phone-pad";
  proof: string | null;
  onVerified: (proof: string | null) => void;
  className?: string;
}) {
  const [sending, setSending] = React.useState(false);
  const [checking, setChecking] = React.useState(false);
  const [sent, setSent] = React.useState(false);
  const [code, setCode] = React.useState("");
  const [note, setNote] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [resendIn, setResendIn] = React.useState(0);

  React.useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn((left) => left - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  /* Changing the address undoes the tick, so it cannot be carried across. */
  const lastVerified = React.useRef<string | null>(proof ? value : null);
  const lastSentTo = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (proof && lastVerified.current && lastVerified.current !== value) {
      onVerified(null);
      setSent(false);
      setCode("");
      setNote(null);
    }
    // A code sent to an address that has since been edited is no use.
    if (!proof && lastSentTo.current && lastSentTo.current !== value) {
      lastSentTo.current = null;
      setSent(false);
      setCode("");
      setNote(null);
      setResendIn(0);
    }
  }, [value, proof, onVerified]);

  const invalid = channel === "email" ? emailError(value) : phoneError(value);

  /**
   * Asks for a code.
   *
   * The box for the code opens straight away rather than after the server
   * has answered: sending an email can take a few seconds, and a button that
   * shows nothing until then reads as an app that is not working.
   */
  const send = async () => {
    if (invalid) {
      setFailed(true);
      setNote(invalid);
      return;
    }
    const wasSent = sent;
    setSending(true);
    setSent(true);
    setFailed(false);
    setNote(`Sending a code to ${value.trim()}…`);
    try {
      await call("/signup-verification/send", { channel, value: value.trim(), role: "vendor" });
      lastSentTo.current = value;
      setResendIn(RESEND_SECONDS);
      setNote(
        channel === "email"
          ? `Code sent to ${value.trim()}. It can take a minute to arrive - check your spam folder too.`
          : "Code sent to your mobile."
      );
    } catch (error: any) {
      setSent(wasSent);
      setFailed(true);
      setNote(error?.message ?? "Could not send the code.");
    } finally {
      setSending(false);
    }
  };

  const confirm = async () => {
    Keyboard.dismiss();
    setChecking(true);
    setNote(null);
    setFailed(false);
    try {
      const response: any = await call("/signup-verification/confirm", {
        channel,
        value: value.trim(),
        code,
      });
      const issued = response?.data?.proof ?? response?.proof;
      if (!issued) throw new Error("The server did not confirm that code.");
      lastVerified.current = value;
      onVerified(issued);
      setNote(null);
    } catch (error: any) {
      setFailed(true);
      setNote(error?.message ?? "That code was not accepted.");
    } finally {
      setChecking(false);
    }
  };

  return (
    <View className={className}>
      <TextField
        label={label}
        placeholder={placeholder}
        icon={icon}
        keyboardType={keyboardType}
        value={value}
        onChangeText={(next) =>
          onChangeText(channel === "email" ? cleanEmail(next) : cleanPhone(next))
        }
      />

      {proof ? (
        <View className="mt-1.5 flex-row items-center gap-1.5">
          <Ionicons name="checkmark-circle" size={16} color={colors.ok.default} />
          <Txt size="sm" weight="bold" className="text-emerald-600">
            Verified
          </Txt>
        </View>
      ) : (
        <>
          {sent && (
            <View className="mt-3">
              <TextField
                label="Verification code"
                placeholder="Enter the 6-digit code"
                icon="keypad-outline"
                keyboardType="numeric"
                value={code}
                onChangeText={(next) => setCode(next.replace(/\D/g, "").slice(0, 6))}
              />
              <Button
                label={checking ? "Checking…" : "Verify code"}
                icon="checkmark-circle-outline"
                loading={checking}
                disabled={code.length !== 6 || checking || sending}
                onPress={() => void confirm()}
                className="mt-2.5"
              />
            </View>
          )}

          {/*
            A full-size button rather than a line of small text: it was easy
            to miss and hard to tap.
          */}
          <Button
            label={
              sending
                ? "Sending code…"
                : sent
                  ? resendIn > 0
                    ? `Send code again in ${resendIn}s`
                    : "Send code again"
                  : `Verify this ${channel === "email" ? "email" : "number"}`
            }
            icon={sent ? "refresh-outline" : "send-outline"}
            variant="outline"
            loading={sending}
            disabled={sending || resendIn > 0 || value.trim().length < 5}
            onPress={() => void send()}
            className="mt-2.5"
          />
        </>
      )}

      {note && (
        <Txt size="tiny" className={`mt-1.5 ${failed ? "text-red-600" : "text-slate-500"}`}>
          {note}
        </Txt>
      )}
    </View>
  );
}
