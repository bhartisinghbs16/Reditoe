import React from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

/**
 * The sign-in page as a browser shows it, on a desktop and on a phone.
 *
 * Only the web uses this; the installed apps keep their own screens. The same
 * file is in user, vendor and delivery, so the three pages stay one design:
 * change one and copy it to the others. The page itself holds no sign-in
 * logic, it is handed the state of the screen that does.
 */

const RED = "#dc2626";
const FONT = "Inter, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const INTER =
  "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap";

type IconName = keyof typeof Ionicons.glyphMap;

export interface WebSignInProps {
  /** The pill beside the name, e.g. "Vendor partner". */
  badge: string;
  tagline: string;
  icon: IconName;
  title: string;
  detail: string;
  /** What the page says to somebody who has no account yet. */
  join: { title: string; detail: string; formTitle: string; formDetail: string };

  phone: string;
  onPhone: (next: string) => void;
  phoneValid: boolean;
  code: string;
  onCode: (next: string) => void;
  codeSent: boolean;
  busy: boolean;
  resendIn: number;
  onSubmit: () => void;
  onResend: () => void;
  notice?: string | null;
  error?: string | null;
  /** Under the number in place of "we'll text you a code". */
  hint?: string | null;
  /** On the button in place of "Send One-Time Code". */
  sendLabel?: string;
}

function T({
  children,
  className = "",
  ...rest
}: { children: React.ReactNode; className?: string } & React.ComponentProps<typeof Text>) {
  return (
    <Text {...rest} style={[{ fontFamily: FONT }, rest.style]} className={`text-[#0f172a] ${className}`}>
      {children}
    </Text>
  );
}

function IconTile({ name, className, size }: { name: IconName; className: string; size: number }) {
  return (
    <View
      className={`shrink-0 items-center justify-center rounded-xl border border-[#fee2e2] bg-[#fef2f2] ${className}`}
    >
      <Ionicons name={name} size={size} color={RED} />
    </View>
  );
}

/** Red for a problem, green for news. */
function Message({ text, bad }: { text: string; bad?: boolean }) {
  return (
    <View
      accessibilityRole="alert"
      className={`mt-4 flex-row items-start gap-2 rounded-xl border px-3 py-2.5 ${
        bad ? "border-[#fecaca] bg-[#fef2f2]" : "border-[#bbf7d0] bg-[#f0fdf4]"
      }`}
    >
      <Ionicons
        name={bad ? "alert-circle" : "checkmark-circle"}
        size={17}
        color={bad ? RED : "#15803d"}
      />
      <T className={`min-w-0 flex-1 text-[13px] leading-5 ${bad ? "!text-[#b91c1c]" : "!text-[#166534]"}`}>
        {text}
      </T>
    </View>
  );
}

export function WebSignIn(props: WebSignInProps) {
  const { phone, code, codeSent, busy, resendIn } = props;
  const [joining, setJoining] = React.useState(false);
  const [focus, setFocus] = React.useState<"phone" | "code" | null>(null);
  /** Set by a press on the button; an untouched field is not told off. */
  const [problem, setProblem] = React.useState<string | null>(null);
  const phoneBox = React.useRef<TextInput>(null);

  React.useEffect(() => {
    if (document.querySelector(`link[href="${INTER}"]`)) return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = INTER;
    document.head.appendChild(link);
  }, []);

  const submit = () => {
    if (busy) return;
    if (!codeSent && !props.phoneValid) {
      setProblem("Enter a 10-digit mobile number starting with 6, 7, 8 or 9.");
      phoneBox.current?.focus();
      return;
    }
    if (codeSent && code.trim().length !== 6) {
      setProblem("Enter the 6-digit code we sent you.");
      return;
    }
    setProblem(null);
    props.onSubmit();
  };

  const box = (on: boolean) =>
    `h-12 flex-row items-center overflow-hidden rounded-xl border ${
      on ? "border-[#dc2626] bg-white" : "border-[#e2e8f0] bg-[#f8fafc]"
    }`;
  // 16px at least: a phone browser zooms the page in on a smaller field.
  const input = "h-full min-w-0 flex-1 px-3 text-[16px] text-[#0f172a]";

  return (
    <View className="flex-1 bg-[#f4f6fb]">
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexGrow: 1 }}
        showsVerticalScrollIndicator={false}
      >
        <View className="flex-row items-center justify-center gap-3 px-4 pb-2 pt-6">
          <View className="h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 border-[#fdba74] bg-[#10214b]">
            <T className="text-[17px] font-extrabold italic !text-white">
              R<T className="font-extrabold !text-[#ef4444]">.</T>
            </T>
          </View>
          <View className="min-w-0 shrink">
            <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
              <T className="text-[22px] font-extrabold leading-7">
                Redi<T className="font-extrabold !text-[#dc2626]">toe</T>
              </T>
              <View className="rounded-full border border-[#fecaca] bg-[#fef2f2] px-2 py-0.5">
                <T className="text-[10px] font-bold uppercase tracking-wide !text-[#dc2626]">
                  {props.badge}
                </T>
              </View>
            </View>
            <T className="text-xs !text-[#64748b]">{props.tagline}</T>
          </View>
        </View>

        <View className="w-full max-w-[472px] flex-1 self-center px-4 py-6 sm:justify-center sm:py-10">
          <View
            className="rounded-2xl border border-[#e2e8f0] bg-white p-5 sm:p-8"
            style={{ boxShadow: "0 10px 30px rgba(15, 23, 42, 0.06)" } as object}
          >
            <View className="flex-row items-center gap-3">
              <IconTile name={props.icon} className="h-9 w-9" size={19} />
              <T
                accessibilityRole="header"
                className="min-w-0 flex-1 text-[21px] font-bold leading-7 sm:text-[24px] sm:leading-8"
              >
                {joining ? props.join.formTitle : props.title}
              </T>
            </View>
            <T className="mt-2.5 text-[14px] leading-[22px] !text-[#64748b]">
              {joining ? props.join.formDetail : props.detail}
            </T>

            <T className="mb-2 mt-5 text-[13px] font-semibold">
              Mobile Number <T className="!text-[#dc2626]">*</T>
            </T>
            <View className={box(focus === "phone")}>
              <View className="h-full flex-row items-center gap-2 border-r border-[#e2e8f0] bg-[#f1f5f9] px-3">
                <T className="text-[11px] font-bold">IN</T>
                <T className="text-[15px] font-medium">+91</T>
              </View>
              <View className="pl-3">
                <Ionicons name="phone-portrait-outline" size={17} color="#94a3b8" />
              </View>
              <TextInput
                ref={phoneBox}
                value={phone}
                onChangeText={(next) => {
                  setProblem(null);
                  props.onPhone(next);
                }}
                onSubmitEditing={submit}
                onFocus={() => setFocus("phone")}
                onBlur={() => setFocus(null)}
                accessibilityLabel="Mobile number"
                placeholder="98765 43210"
                placeholderTextColor="#94a3b8"
                inputMode="numeric"
                autoComplete="tel"
                className={input}
                style={{ fontFamily: FONT }}
              />
            </View>

            {codeSent ? (
              <Pressable onPress={() => props.onPhone("")} className="mt-2 self-start">
                <T className="text-xs font-semibold !text-[#dc2626]">Use a different number</T>
              </Pressable>
            ) : (
              <View className="mt-2 flex-row items-start gap-1.5">
                <Ionicons name="shield-checkmark-outline" size={14} color="#16a34a" />
                <T className="min-w-0 flex-1 text-xs leading-4 !text-[#64748b]">
                  {props.hint || "We'll text a 6-digit one-time verification code to this number."}
                </T>
              </View>
            )}

            {codeSent && (
              <>
                <View className="mb-2 mt-5 flex-row items-center justify-between gap-3">
                  <T className="text-[13px] font-semibold">
                    6-Digit Code <T className="!text-[#dc2626]">*</T>
                  </T>
                  <Pressable disabled={resendIn > 0 || busy} onPress={props.onResend} hitSlop={8}>
                    <T
                      className={`text-xs font-semibold ${
                        resendIn > 0 || busy ? "!text-[#64748b]" : "!text-[#dc2626]"
                      }`}
                    >
                      {resendIn > 0 ? `Resend in ${resendIn}s` : "Resend code"}
                    </T>
                  </Pressable>
                </View>
                <View className={box(focus === "code")}>
                  <View className="pl-3">
                    <Ionicons name="keypad-outline" size={17} color="#94a3b8" />
                  </View>
                  <TextInput
                    value={code}
                    onChangeText={(next) => {
                      setProblem(null);
                      props.onCode(next.replace(/\D/g, "").slice(0, 6));
                    }}
                    onSubmitEditing={submit}
                    onFocus={() => setFocus("code")}
                    onBlur={() => setFocus(null)}
                    autoFocus
                    accessibilityLabel="6-digit code"
                    placeholder="000000"
                    placeholderTextColor="#94a3b8"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    className={input}
                    style={{ fontFamily: FONT, letterSpacing: 4 }}
                  />
                </View>
              </>
            )}

            {problem || props.error ? (
              <Message bad text={(problem || props.error) as string} />
            ) : props.notice ? (
              <Message text={props.notice} />
            ) : null}

            <Pressable
              onPress={submit}
              disabled={busy}
              accessibilityRole="button"
              className={`mt-5 h-12 flex-row items-center justify-center gap-2 rounded-xl bg-[#dc2626] hover:bg-[#b91c1c] active:bg-[#b91c1c] ${
                busy ? "opacity-70" : ""
              }`}
              style={{ boxShadow: "0 8px 18px rgba(220, 38, 38, 0.24)" } as object}
            >
              {busy && <ActivityIndicator size="small" color="#ffffff" />}
              <T className="text-[15px] font-semibold !text-white">
                {busy
                  ? codeSent
                    ? "Checking…"
                    : "Sending…"
                  : codeSent
                    ? "Verify & Continue"
                    : props.sendLabel || "Send One-Time Code"}
              </T>
              {!busy && <Ionicons name="arrow-forward" size={17} color="#ffffff" />}
            </Pressable>
          </View>

          {/*
            One number and one code both sign in and sign up, and the server
            tells which once the number is proved. So this changes what the
            form says and puts the cursor in it; it does not lead elsewhere.
          */}
          <View
            className="mt-4 flex-row items-center gap-3 rounded-2xl border border-[#e2e8f0] bg-white p-4 sm:px-5"
            style={{ boxShadow: "0 10px 30px rgba(15, 23, 42, 0.04)" } as object}
          >
            <IconTile name={props.icon} className="h-10 w-10" size={20} />
            <View className="min-w-0 flex-1">
              <T className="text-[14px] font-bold">
                {joining ? "Already registered?" : props.join.title}
              </T>
              <T className="mt-0.5 text-xs leading-4 !text-[#64748b]">
                {joining ? "Sign in with the same mobile number" : props.join.detail}
              </T>
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setJoining(!joining);
                setProblem(null);
                phoneBox.current?.focus();
              }}
              className="h-10 shrink-0 items-center justify-center rounded-xl bg-[#dc2626] px-4 hover:bg-[#b91c1c] active:bg-[#b91c1c]"
            >
              <T className="text-[13px] font-semibold !text-white">{joining ? "Sign in" : "Sign up"}</T>
            </Pressable>
          </View>
        </View>

        <View className="items-center border-t border-[#e2e8f0] bg-[#f8fafc] px-4 py-4">
          <T className="text-center text-xs !text-[#64748b]">
            © {new Date().getFullYear()} Reditoe. All rights reserved.
          </T>
        </View>
      </ScrollView>
    </View>
  );
}
