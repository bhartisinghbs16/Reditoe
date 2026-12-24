import React from "react";
import { ActivityIndicator, Keyboard, Pressable, ScrollView, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import * as Location from "expo-location";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppBar } from "@/components/screen-header";
import {
  Button,
  Field,
  IconPlate,
  NoteBar,
  Panel,
  SelectField,
  Txt,
  colors,
} from "@/components/ui";
import { VerifiedField } from "@/components/verified-field";
import { KeyboardScroll, type KeyboardScrollRef } from "@/components/keyboard";
import { shrinkImage } from "@/lib/shrink-image";
import {
  accountNumberError,
  bankNameError,
  cleanAccountNumber,
  cleanBankName,
  cleanIfsc,
  cleanName,
  cleanPhone,
  cleanPincode,
  cleanPlace,
  cleanTitle,
  cleanVehicleNumber,
  firstError,
  formatVehicleNumber,
  ifscError,
  nameError,
  phoneError,
  pincodeError,
  placeError,
  titleError,
  vehicleNumberError,
} from "@/lib/validation";
import { request, uploadForm } from "@/lib/api";
import {
  EMPTY_DRAFT,
  clearDraft,
  loadDraft,
  saveDraft,
  type RiderDraft,
} from "@/lib/registration";

/**
 * Rider onboarding, in the steps the brief sets out.
 *
 * Who they are is taken on the Sign Up screen, after Login has verified their
 * mobile number, and lands here as a draft; these are the rest — personal
 * details, where they are based, documents, bank — and the application is
 * submitted at the end.
 *
 * Every step writes the draft, so a rider who is interrupted comes back to
 * where they were rather than to an empty form. The account is created by the
 * submission rather than at sign-up, so an abandoned attempt leaves nothing
 * behind.
 */

const STEPS = ["Personal", "Address", "Documents", "Bank", "Review"];

/** What the API stores each document under. */
const DOCUMENTS = [
  { type: "aadhaar", label: "Aadhaar Card", required: true },
  { type: "pan", label: "PAN Card", required: true },
  { type: "drivingLicense", label: "Driving Licence", required: true },
  // Not everyone riding owns the vehicle, so the book is not theirs to produce.
  { type: "vehicleRC", label: "Vehicle RC", required: false },
  { type: "vehiclePhoto", label: "Vehicle photo", required: true },
  { type: "insurance", label: "Vehicle insurance", required: false },
  // Nowhere to send the money without it.
  { type: "passbookCancelledCheque", label: "Passbook or cancelled cheque", required: true },
  { type: "selfie", label: "Photo of you", required: false },
];

const ACCOUNT_TYPES = ["Savings Account", "Current Account"];
const VEHICLES = ["bike", "scooter", "car", "van", "cycle"];

function Choice({
  options,
  value,
  onPick,
}: {
  options: string[];
  value: string;
  onPick: (next: string) => void;
}) {
  return (
    <View className="mt-2 flex-row flex-wrap gap-2">
      {options.map((option) => {
        const active = option === value;
        return (
          <Pressable
            key={option}
            onPress={() => onPick(option)}
            className={`rounded-tile border px-3 py-2 active:opacity-70 ${
              active ? "border-brand-500 bg-brand-50" : "border-line bg-surface"
            }`}
          >
            <Txt size="tiny" weight={active ? "bold" : "regular"} tone={active ? "brand" : "default"}>
              {option}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * Types the slashes in, so the rider only enters digits.
 *
 * Anything that is not a digit is dropped rather than rejected: a paste that
 * carries dashes or spaces still lands as a date instead of failing.
 */
/** A content type guessed from the file name, for pickers that report none. */
function mimeFromName(name?: string | null): string | null {
  const extension = String(name || "").split(".").pop()?.toLowerCase();
  if (!extension) return null;
  if (extension === "pdf") return "application/pdf";
  if (extension === "png") return "image/png";
  if (extension === "webp") return "image/webp";
  if (extension === "heic") return "image/heic";
  if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
  return null;
}

function formatDateInput(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

/**
 * DD/MM/YYYY to the ISO date the server stores, or null if it is not a real
 * date. Checked by rebuilding it, so 31/02/2000 is refused rather than
 * silently rolling into March.
 */
function isoFromDDMMYYYY(value: string): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!match) return null;
  const [, dd, mm, yyyy] = match;
  const date = new Date(Number(yyyy), Number(mm) - 1, Number(dd));
  if (
    date.getFullYear() !== Number(yyyy) ||
    date.getMonth() !== Number(mm) - 1 ||
    date.getDate() !== Number(dd)
  ) {
    return null;
  }
  return `${yyyy}-${mm}-${dd}`;
}

/** Whole years between an ISO date of birth and today. */
function ageFrom(iso: string): number {
  const [yyyy, mm, dd] = iso.split("-").map(Number);
  const today = new Date();
  let age = today.getFullYear() - yyyy;
  if (today.getMonth() + 1 < mm || (today.getMonth() + 1 === mm && today.getDate() < dd)) age -= 1;
  return age;
}

/**
 * Sends a few at a time rather than one after another: with six documents the
 * one-by-one loop was most of the wait after Submit.
 */
async function inBatches<T>(items: T[], size: number, run: (item: T) => Promise<void>) {
  for (let start = 0; start < items.length; start += size) {
    await Promise.all(items.slice(start, start + size).map(run));
  }
}

/**
 * Who an emergency contact can be, as the client specified them.
 *
 * "Other" is deliberately last and deliberately present: somebody's contact
 * is their neighbour or their landlord, and a list with no way out means they
 * pick the nearest wrong answer.
 */
const EMERGENCY_RELATIONSHIPS = [
  "Father",
  "Mother",
  "Wife",
  "Brother",
  "Friend",
  "Relative",
  "Other",
] as const;

export default function RiderRegister() {
  const router = useRouter();
  const [draft, setDraft] = React.useState<RiderDraft | null>(null);

  /*
   * Proof from the server that the email address was confirmed. Registration
   * will not accept it without one, so a tick drawn in the app on its own gets
   * nowhere. The mobile number's proof is already in the draft: it was issued
   * when the code that brought the rider here came back. This one is kept
   * beside it, so reopening the form does not lose it.
   */
  const emailProof = draft?.emailProof || null;
  const [step, setStep] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(false);
  /** What Submit is doing right now, so a long wait says why. */
  const [progress, setProgress] = React.useState<string | null>(null);
  /**
   * Inline field messages appear once Continue has been pressed on a step,
   * not while the rider is still typing the first letter.
   */
  const [tried, setTried] = React.useState(false);
  const scroller = React.useRef<KeyboardScrollRef>(null);

  /**
   * Holds the documents the rider has chosen, until there is an account to
   * attach them to.
   *
   * Not in the saved draft: a File on the web and a cache uri on a phone
   * neither survive being written to storage and read back. Coming back to a
   * half-finished application means picking the files again, which is the
   * honest behaviour - the alternative is a filename shown against a file
   * that is no longer there.
   *
   * Declared with the other state, above the early return for a draft that has
   * not loaded yet. Below it, the first render (no draft) called one hook fewer
   * than the next (draft loaded), and React throws "Rendered more hooks than
   * during the previous render" - the screen after sign-up never appeared.
   */
  const [pendingDocs, setPendingDocs] = React.useState<
    Record<string, DocumentPicker.DocumentPickerAsset>
  >({});

  // Reopen where they left off.
  React.useEffect(() => {
    void (async () => {
      const saved = await loadDraft();
      if (!saved || !saved.phoneProof) {
        // No verified number: that happens at Login.
        router.replace("/(auth)/login");
        return;
      }
      if (!saved.email) {
        // The number is verified but the sign-up page has not been done.
        router.replace("/(auth)/signup");
        return;
      }
      // The files themselves are not kept, so their names must not be either:
      // the application went in without them while the form showed them chosen.
      setDraft({ ...saved, documents: {} });
      const documentsStep = STEPS.indexOf("Documents");
      setStep(saved.emailProof ? Math.min(saved.step, documentsStep) : 0);
    })();
  }, [router]);

  const set = React.useCallback(
    (key: keyof RiderDraft, value: any) =>
      setDraft((current) => {
        if (!current) return current;
        const next = { ...current, [key]: value };
        void saveDraft(next);
        return next;
      }),
    []
  );

  /**
   * Moves between steps straight away.
   *
   * The keyboard is closed and the new step is shown from its top. Before,
   * the page stayed scrolled to where the buttons were, so the next step
   * appeared off screen and Continue looked as if it had done nothing.
   */
  const goto = (next: number) => {
    Keyboard.dismiss();
    setError(null);
    setTried(false);
    setStep(next);
    scroller.current?.scrollTo({ y: 0, animated: false });
    if (draft) void saveDraft({ ...draft, step: next });
  };

  if (!draft) {
    return (
      <View className="flex-1 items-center justify-center bg-surface-sunken">
        <ActivityIndicator color={colors.brand[500]} />
      </View>
    );
  }

  /**
   * Chooses one document. Nothing is sent yet.
   *
   * This used to upload immediately, to an endpoint that attaches the file to
   * the rider's account - and the account is not created until the last step
   * of this form. So every upload answered "Rider not found", the filename
   * was never recorded, and the Continue button, which waits for the required
   * documents, could never be satisfied. The application could not be
   * submitted at all.
   *
   * The files now travel with the application: registered first, uploaded
   * straight after, which is the order the API was built for.
   */
  const chooseDocument = async (type: string, label: string) => {
    setError(null);
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ["image/*", "application/pdf"],
        copyToCacheDirectory: true,
      });
      if (picked.canceled || !picked.assets?.[0]) return;

      const original = picked.assets[0];
      if (!original.file && !original.uri) {
        throw new Error("That file could not be read. Please choose it again.");
      }
      // Shrunk now, while the rider carries on, so Submit only has to send it.
      const file = await shrinkImage(original);

      setPendingDocs((current) => ({ ...current, [type]: file }));
      set("documents", { ...draft.documents, [type]: file.name ?? label });
    } catch (reason: any) {
      setError(reason?.message ?? `Could not read your ${label}.`);
    }
  };

  /** Takes a chosen document back off the application, to choose again. */
  const removeDocument = (type: string) => {
    setPendingDocs((current) => {
      const next = { ...current };
      delete next[type];
      return next;
    });
    const documents = { ...draft.documents };
    delete documents[type];
    set("documents", documents);
  };

  /**
   * Sends one held document to the new account.
   *
   * The two platforms want different things in a FormData part: on the web
   * the picker hands back a real File and no useful uri, and appending
   * {uri, name, type} there makes the browser serialise an object instead of
   * sending the file.
   */
  const sendDocument = async (
    type: string,
    file: DocumentPicker.DocumentPickerAsset
  ) => {
    const body = new FormData();
    if (file.file) {
      body.append("document", file.file, file.name ?? type);
    } else {
      body.append("document", {
        uri: file.uri,
        name: file.name || `${type}.jpg`,
        // An untyped part is refused by some servers; guessed from the
        // extension rather than sent as application/octet-stream.
        type: file.mimeType || mimeFromName(file.name) || "image/jpeg",
      } as any);
    }
    body.append("documentType", String(type));
    body.append("email", String(draft.email ?? ""));
    body.append("phone", String(draft.phone ?? ""));

    await uploadForm("/rider/register/upload-document", body);
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    setProgress("Creating your account…");
    try {
      await request("/rider/register", {
        method: "POST",
        anonymous: true,
        body: {
          name: draft.name,
          email: draft.email,
          phone: draft.phone,
          referralCode: draft.referralCode || undefined,
          emailProof,
          phoneProof: draft.phoneProof,

          // Stored as an ISO date whatever the rider typed.
          dateOfBirth: isoFromDDMMYYYY(draft.dateOfBirth) || undefined,
          gender: draft.gender || undefined,
          emergencyContactName: draft.emergencyContactName,
          emergencyContactPhone: draft.emergencyContactPhone,
          emergencyRelationship: draft.emergencyRelationship,

          fullAddress: draft.address,
          city: draft.city,
          landmark: draft.landmark || undefined,
          state: draft.state || undefined,
          pincode: draft.pincode || undefined,

          /*
           * The postal address, resolved here rather than on the server: the
           * checkbox is a question about this form, and whichever way it is
           * answered the rider has exactly one address to be written to.
           */
          communicationAddress: draft.communicationSameAsAddress
            ? draft.address
            : draft.communicationAddress,
          communicationCity: draft.communicationSameAsAddress
            ? draft.city
            : draft.communicationCity,
          communicationLandmark: draft.communicationSameAsAddress
            ? draft.landmark
            : draft.communicationLandmark,
          communicationState: draft.communicationSameAsAddress
            ? draft.state
            : draft.communicationState,
          communicationPincode: draft.communicationSameAsAddress
            ? draft.pincode
            : draft.communicationPincode,
          communicationSameAsAddress: draft.communicationSameAsAddress,

          vehicleType: draft.vehicleType,
          vehicleBrand: draft.vehicleBrand,
          vehicleModel: draft.vehicleModel,
          vehicleName: `${draft.vehicleBrand} ${draft.vehicleModel}`.trim(),
          vehicleNumber: cleanVehicleNumber(draft.vehicleNumber),

          accountHolderName: draft.accountHolderName,
          bankName: draft.bankName,
          accountNumber: draft.accountNumber,
          ifscCode: draft.ifscCode,
          branchName: draft.accountType,
        },
      });
      /*
       * Now that the account exists, the documents can be attached, and the
       * application closed off. Registering alone left every rider with
       * `isProfileComplete` false and no papers on file.
       */
      const failed: string[] = [];
      const toSend = DOCUMENTS.filter((doc) => pendingDocs[doc.type]);
      let sent = 0;
      setProgress(`Uploading documents (0/${toSend.length})…`);
      await inBatches(toSend, 3, async (doc) => {
        try {
          await sendDocument(doc.type, pendingDocs[doc.type]);
        } catch {
          // One more try: a dropped connection mid-upload is the usual cause.
          try {
            await sendDocument(doc.type, pendingDocs[doc.type]);
          } catch {
            failed.push(doc.label);
            return;
          }
        }
        sent += 1;
        setProgress(`Uploading documents (${sent}/${toSend.length})…`);
      });

      if (failed.length > 0) {
        throw new Error(
          `Your account was created, but ${failed.join(" and ")} did not upload. ` +
            "Sign in and add them from Documents."
        );
      }

      setProgress("Finishing up…");
      await request("/rider/register/finalize", {
        method: "POST",
        anonymous: true,
        body: { email: draft.email, phone: draft.phone },
      });

      await clearDraft();
      setDone(true);
    } catch (reason: any) {
      setError(reason?.message ?? "Could not submit your application.");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  if (done) {
    return (
      <SafeAreaView edges={["top"]} className="flex-1 bg-surface-sunken">
        <ScrollView contentContainerClassName="p-4">
          <Panel title="Application submitted" bodyClassName="px-4 pb-4">
            <View className="items-center py-3">
              <IconPlate icon="checkmark-circle" tint="green" size={56} />
              <Txt size="xl" weight="bold" className="mt-3 text-center">
                Thanks — we have your application
              </Txt>
              <Txt size="sm" tone="muted" className="mt-2 text-center">
                Our team will review it and let you know. You can sign in with your
                mobile number to check where it has got to.
              </Txt>
            </View>
          </Panel>
          <Button
            label="Go to sign in"
            accent="brand"
            size="lg"
            className="mt-4"
            onPress={() => router.replace("/(auth)/login")}
          />
        </ScrollView>
      </SafeAreaView>
    );
  }

  const requiredDocs = DOCUMENTS.filter((doc) => doc.required);
  const docsDone = requiredDocs.every((doc) => draft.documents[doc.type]);

  const dobIso = isoFromDDMMYYYY(draft.dateOfBirth);
  const dobError = !draft.dateOfBirth.trim()
    ? "Enter your date of birth."
    : !dobIso
      ? "Enter your date of birth as DD/MM/YYYY."
      : ageFrom(dobIso) < 18
        ? "You must be at least 18 years old to deliver with Reditoe."
        : ageFrom(dobIso) > 80
          ? "Check your date of birth."
          : null;
  const emergencyPhoneError =
    phoneError(draft.emergencyContactPhone, "emergency contact number") ??
    (draft.emergencyContactPhone === draft.phone
      ? "Your emergency contact must be someone else's number."
      : null);

  /** What is missing on the step being shown, or null. */
  const problem = (() => {
    if (step === 0) {
      return firstError(
        nameError(draft.name, "full name"),
        /*
         * The email address has to be proved before the rider goes any further,
         * so a signup cannot be finished against one that belongs to somebody
         * else. The mobile number already was, by signing in with it.
         */
        !emailProof ? "Verify your email address to continue." : null,
        dobError,
        nameError(draft.emergencyContactName, "emergency contact name"),
        emergencyPhoneError,
        !draft.emergencyRelationship ? "Choose your emergency contact's relationship to you." : null
      );
    }
    if (step === 1) {
      return firstError(
        !draft.address.trim() ? "Enter your address." : null,
        placeError(draft.city, "city"),
        placeError(draft.state, "state"),
        pincodeError(draft.pincode),
        // Only checked when it is a second address; otherwise it is the one above.
        ...(draft.communicationSameAsAddress
          ? []
          : [
              !draft.communicationAddress.trim()
                ? "Enter your communication address, or tick the box above."
                : null,
              placeError(draft.communicationCity, "communication city"),
              placeError(draft.communicationState, "communication state"),
              pincodeError(draft.communicationPincode),
            ])
      );
    }
    if (step === 2) {
      return firstError(
        titleError(draft.vehicleBrand, "vehicle make"),
        titleError(draft.vehicleModel, "vehicle model"),
        vehicleNumberError(draft.vehicleNumber),
        !docsDone ? "Upload the required documents." : null
      );
    }
    if (step === 3) {
      return firstError(
        nameError(draft.accountHolderName, "account holder name"),
        bankNameError(draft.bankName),
        accountNumberError(draft.accountNumber),
        ifscError(draft.ifscCode),
        !draft.accountType ? "Choose an account type." : null
      );
    }
    return null;
  })();

  /** Shown under a field once Continue has been tried on its step. */
  const show = (message: string | null) => (tried ? message : null);

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-surface-sunken">
      <AppBar title="Become a partner" leading="back" />

      {/* Where they are, and how much is left. */}
      <View className="flex-row gap-1.5 px-4 pb-2">
        {STEPS.map((label, index) => (
          <View key={label} className="flex-1">
            <View
              className={`h-1 rounded-full ${index <= step ? "bg-brand-500" : "bg-line"}`}
            />
            <Txt
              size="micro"
              tone={index === step ? "brand" : "faint"}
              weight={index === step ? "bold" : "regular"}
              className="mt-1"
            >
              {label}
            </Txt>
          </View>
        ))}
      </View>

      <KeyboardScroll ref={scroller} contentContainerClassName="p-4 pb-10">
        {error && (
          <View className="mb-3">
            <NoteBar tone="red" icon="alert-circle" detail={error} />
          </View>
        )}

        {step === 0 && (
          <Panel title="Personal details" bodyClassName="px-4 pb-4">
            <Field
              label="Full name"
              value={draft.name}
              onChangeText={(next) => set("name", cleanName(next))}
              placeholder="As it appears on your ID"
              maxLength={50}
              autoCapitalize="words"
              error={show(nameError(draft.name, "full name"))}
            />
            {/*
              The number the rider signed in with: verified by the code that
              brought them here, and not editable - it is what the account is
              for, and what they will sign in with from now on.
            */}
            <View className="mt-3">
              <Txt size="tiny" tone="muted" className="mb-0.5">
                Mobile number
              </Txt>
              <View className="min-h-12 flex-row items-center gap-2 rounded-tile border border-line bg-surface-sunken px-3 py-3">
                <Txt weight="semibold" className="flex-1">
                  +91 {draft.phone}
                </Txt>
                <Ionicons name="checkmark-circle" size={16} color={colors.green[600]} />
                <Txt size="tiny" weight="semibold" className="text-green-600">
                  Verified
                </Txt>
              </View>
            </View>
            <VerifiedField
              channel="email"
              label="Email"
              value={draft.email}
              onChangeText={(next) => set("email", next)}
              placeholder="you@example.com"
              keyboardType="email-address"
              role="rider"
              counterpart={draft.phone}
              proof={emailProof}
              onVerified={(proof) => set("emailProof", proof ?? "")}
            />
            {/*
              Written the way it is read in India. The field asked for
              YYYY-MM-DD, which nobody types, so riders entered 12/05/1998 and
              the server stored something it could not parse. The slashes are
              inserted as they type and it is sent as an ISO date.
            */}
            <Field
              label="Date of birth"
              value={draft.dateOfBirth}
              onChangeText={(next) => set("dateOfBirth", formatDateInput(next))}
              placeholder="DD/MM/YYYY"
              keyboardType="number-pad"
              maxLength={10}
              error={show(dobError)}
            />
            <Txt size="tiny" tone="muted" className="mb-1 mt-3">
              Gender
            </Txt>
            <Choice
              options={["Male", "Female", "Other"]}
              value={draft.gender}
              onPick={(next) => set("gender", next)}
            />
            <View className="mt-4">
              <Txt weight="bold">Emergency contact</Txt>
              <Field
                label="Name"
                value={draft.emergencyContactName}
                onChangeText={(next) => set("emergencyContactName", cleanName(next))}
                placeholder="Who should we call"
                maxLength={50}
                autoCapitalize="words"
                error={show(nameError(draft.emergencyContactName, "emergency contact name"))}
              />
              <Field
                label="Their number"
                value={draft.emergencyContactPhone}
                onChangeText={(next) => set("emergencyContactPhone", cleanPhone(next))}
                placeholder="9123456789"
                keyboardType="number-pad"
                maxLength={10}
                error={show(emergencyPhoneError)}
              />
              {/*
                Chosen from a list rather than typed. "Wife", "wife" and
                "spouse" are one relationship written three ways, and only one
                of them sorts or counts.
              */}
              <SelectField
                label="Relationship"
                placeholder="Select relationship"
                value={draft.emergencyRelationship}
                options={EMERGENCY_RELATIONSHIPS}
                onSelect={(next) => set("emergencyRelationship", next)}
                icon="people"
              />
            </View>
          </Panel>
        )}

        {step === 1 && (
          <>
            <Panel title="Where you live" bodyClassName="px-4 pb-4">
              {/*
                Typed out in parts rather than captured from GPS.
                
                The step used to ask for a street and a city and then read the
                phone's coordinates, which is not an address: nothing could be
                posted to it, and a rider signing up at a friend's house
                registered their friend's house. Orders are offered by where
                the rider is at the time, which the app reports while they are
                on duty - it was never this.
              */}
              <Field
                label="Address"
                value={draft.address}
                onChangeText={(next) => set("address", next.replace(/^ +/, ""))}
                placeholder="House, street, area"
                maxLength={200}
                error={show(!draft.address.trim() ? "Enter your address." : null)}
              />
              <Field
                label="City"
                value={draft.city}
                onChangeText={(next) => set("city", cleanPlace(next))}
                placeholder="Tirupati"
                maxLength={40}
                autoCapitalize="words"
                error={show(placeError(draft.city, "city"))}
              />
              <Field
                label="Landmark"
                value={draft.landmark}
                onChangeText={(next) => set("landmark", next.replace(/^ +/, ""))}
                placeholder="Near the railway station"
                maxLength={80}
              />
              <Field
                label="State"
                value={draft.state}
                onChangeText={(next) => set("state", cleanPlace(next))}
                placeholder="Andhra Pradesh"
                maxLength={40}
                autoCapitalize="words"
                error={show(placeError(draft.state, "state"))}
              />
              <Field
                label="Pincode"
                value={draft.pincode}
                onChangeText={(next) => set("pincode", cleanPincode(next))}
                placeholder="517501"
                keyboardType="number-pad"
                maxLength={6}
                error={show(pincodeError(draft.pincode))}
              />
            </Panel>

            <Panel title="Communication address" className="mt-4" bodyClassName="px-4 pb-4">
              <Pressable
                onPress={() =>
                  set("communicationSameAsAddress", !draft.communicationSameAsAddress)
                }
                className="flex-row items-center gap-2.5 py-1 active:opacity-70"
              >
                <View
                  style={{
                    borderColor: draft.communicationSameAsAddress
                      ? colors.bad.default
                      : colors.line.strong,
                    backgroundColor: draft.communicationSameAsAddress
                      ? colors.bad.default
                      : "transparent",
                  }}
                  className="h-5 w-5 items-center justify-center rounded border"
                >
                  {draft.communicationSameAsAddress && (
                    <Ionicons name="checkmark" size={14} color="#ffffff" />
                  )}
                </View>
                <Txt size="sm">Same as the address above</Txt>
              </Pressable>

              {!draft.communicationSameAsAddress && (
                <View className="mt-2">
                  <Field
                    label="Address"
                    value={draft.communicationAddress}
                    onChangeText={(next) => set("communicationAddress", next.replace(/^ +/, ""))}
                    placeholder="House, street, area"
                    maxLength={200}
                    error={show(
                      !draft.communicationAddress.trim() ? "Enter your communication address." : null
                    )}
                  />
                  <Field
                    label="City"
                    value={draft.communicationCity}
                    onChangeText={(next) => set("communicationCity", cleanPlace(next))}
                    placeholder="Tirupati"
                    maxLength={40}
                    autoCapitalize="words"
                    error={show(placeError(draft.communicationCity, "city"))}
                  />
                  <Field
                    label="Landmark"
                    value={draft.communicationLandmark}
                    onChangeText={(next) => set("communicationLandmark", next.replace(/^ +/, ""))}
                    placeholder="Near the railway station"
                    maxLength={80}
                  />
                  <Field
                    label="State"
                    value={draft.communicationState}
                    onChangeText={(next) => set("communicationState", cleanPlace(next))}
                    placeholder="Andhra Pradesh"
                    maxLength={40}
                    autoCapitalize="words"
                    error={show(placeError(draft.communicationState, "state"))}
                  />
                  <Field
                    label="Pincode"
                    value={draft.communicationPincode}
                    onChangeText={(next) => set("communicationPincode", cleanPincode(next))}
                    placeholder="517501"
                    keyboardType="number-pad"
                    maxLength={6}
                    error={show(pincodeError(draft.communicationPincode))}
                  />
                </View>
              )}
            </Panel>
          </>
        )}

        {step === 2 && (
          <>
            <Panel title="Your vehicle" bodyClassName="px-4 pb-4">
              <Txt size="tiny" tone="muted">
                Type
              </Txt>
              <Choice
                options={VEHICLES}
                value={draft.vehicleType}
                onPick={(next) => set("vehicleType", next)}
              />
              <Field
                label="Make"
                value={draft.vehicleBrand}
                onChangeText={(next) => set("vehicleBrand", cleanTitle(next, 30))}
                placeholder="Honda"
                maxLength={30}
                autoCapitalize="words"
                error={show(titleError(draft.vehicleBrand, "vehicle make"))}
              />
              <Field
                label="Model"
                value={draft.vehicleModel}
                onChangeText={(next) => set("vehicleModel", cleanTitle(next, 30))}
                placeholder="Activa 6G"
                maxLength={30}
                error={show(titleError(draft.vehicleModel, "vehicle model"))}
              />
              {/*
                Letters and digits only, upper-cased as typed, and checked
                against the RTO format (AP03BX4417, or 22BH1234AA for the
                Bharat series) before the step can be left.
              */}
              <Field
                label="Number plate"
                value={draft.vehicleNumber}
                onChangeText={(next) => set("vehicleNumber", cleanVehicleNumber(next))}
                placeholder="AP03BX4417"
                autoCapitalize="characters"
                maxLength={10}
                error={show(vehicleNumberError(draft.vehicleNumber))}
              />
            </Panel>

            <View className="mt-3">
              <Panel title="Documents" bodyClassName="px-4 pb-4">
                {DOCUMENTS.map((doc) => {
                  const uploaded = draft.documents[doc.type];
                  return (
                    <View
                      key={doc.type}
                      className="flex-row items-center gap-3 border-b border-line py-3 last:border-0"
                    >
                      <IconPlate
                        icon={uploaded ? "checkmark-circle" : "document-outline"}
                        tint={uploaded ? "green" : "red"}
                        size={36}
                      />
                      <View className="min-w-0 flex-1">
                        <Txt size="sm" weight="bold">
                          {doc.label}
                          {doc.required ? " *" : ""}
                        </Txt>
                        <Txt size="micro" tone={uploaded ? "green" : "muted"} numberOfLines={1}>
                          {uploaded ?? "JPG, PNG or PDF"}
                        </Txt>
                      </View>
                      {/* "Choose", not "Upload": the file goes up with the
                          application, once there is an account to attach it to. */}
                      <View className="items-end gap-1.5">
                        <Button
                          label={uploaded ? "Replace" : "Choose"}
                          variant="outline"
                          accent="brand"
                          size="sm"
                          onPress={() => void chooseDocument(doc.type, doc.label)}
                        />
                        {uploaded && (
                          <Pressable
                            onPress={() => removeDocument(doc.type)}
                            hitSlop={8}
                            accessibilityLabel={`Remove ${doc.label}`}
                            className="flex-row items-center gap-1 px-1 py-1 active:opacity-60"
                          >
                            <Ionicons name="trash-outline" size={14} color={colors.bad.default} />
                            <Txt size="tiny" weight="semibold" tone="brand">
                              Remove
                            </Txt>
                          </Pressable>
                        )}
                      </View>
                    </View>
                  );
                })}
              </Panel>
            </View>
          </>
        )}

        {step === 3 && (
          <Panel title="Where we pay you" bodyClassName="px-4 pb-4">
            <Field
              label="Account holder name"
              value={draft.accountHolderName}
              onChangeText={(next) => set("accountHolderName", cleanName(next))}
              placeholder="As it appears at the bank"
              maxLength={50}
              autoCapitalize="words"
              error={show(nameError(draft.accountHolderName, "account holder name"))}
            />
            <Field
              label="Bank name"
              value={draft.bankName}
              onChangeText={(next) => set("bankName", cleanBankName(next))}
              placeholder="State Bank of India"
              maxLength={60}
              autoCapitalize="words"
              error={show(bankNameError(draft.bankName))}
            />
            <Field
              label="Account number"
              value={draft.accountNumber}
              onChangeText={(next) => set("accountNumber", cleanAccountNumber(next))}
              placeholder="9 to 18 digits"
              keyboardType="number-pad"
              maxLength={18}
              error={show(accountNumberError(draft.accountNumber))}
            />
            <Field
              label="IFSC code"
              value={draft.ifscCode}
              onChangeText={(next) => set("ifscCode", cleanIfsc(next))}
              placeholder="SBIN0001234"
              autoCapitalize="characters"
              maxLength={11}
              error={show(ifscError(draft.ifscCode))}
            />
            <Txt size="tiny" tone="muted" className="mb-1 mt-3">
              Account type
            </Txt>
            <Choice
              options={ACCOUNT_TYPES}
              value={draft.accountType}
              onPick={(next) => set("accountType", next)}
            />
          </Panel>
        )}

        {step === 4 && (
          <>
            <NoteBar
              tone="amber"
              icon="clipboard"
              title="Almost there"
              detail="Check your details, then send the application for review."
            />
            <View className="mt-3">
              <Panel title="Review" bodyClassName="px-4 pb-4">
                {[
                  ["Name", draft.name],
                  ["Mobile", draft.phone],
                  ["Email", draft.email],
                  ["Date of birth", draft.dateOfBirth],
                  ["Emergency contact", `${draft.emergencyContactName} · ${draft.emergencyContactPhone}`],
                  ["Address", `${draft.address}, ${draft.city}`],
                  [
                    "Vehicle",
                    `${draft.vehicleBrand} ${draft.vehicleModel} · ${formatVehicleNumber(draft.vehicleNumber)}`,
                  ],
                  ["Documents", `${Object.keys(draft.documents).length} chosen`],
                  ["Bank", `${draft.bankName} · ${draft.accountNumber.slice(-4).padStart(8, "•")}`],
                ].map(([label, value]) => (
                  <View key={label} className="flex-row justify-between border-b border-line py-2.5 last:border-0">
                    <Txt size="tiny" tone="muted">
                      {label}
                    </Txt>
                    <Txt size="tiny" weight="semibold" className="ml-3 flex-1 text-right">
                      {value || "—"}
                    </Txt>
                  </View>
                ))}
              </Panel>
            </View>
          </>
        )}

        {/*
          Why Continue is greyed out. This was a line of small grey text, and a
          button that does nothing with no visible reason looks broken - the
          email check in particular sits at the top of step one, well above the
          button.
        */}
        {problem && (
          <View className="mt-3">
            <NoteBar tone={tried ? "red" : "amber"} icon="information-circle" detail={problem} />
          </View>
        )}

        <View className="mt-5 flex-row gap-3">
          {step > 0 && (
            <Button
              label="Back"
              variant="outline"
              accent="brand"
              className="flex-1"
              onPress={() => goto(step - 1)}
            />
          )}
          {/*
            Not greyed out while something is missing: a button that ignores
            the tap reads as slow or broken. Pressing it points at what is
            wrong instead, field by field.
          */}
          <Button
            label={
              busy
                ? progress ?? "Submitting…"
                : step === STEPS.length - 1
                  ? "Submit application"
                  : "Continue"
            }
            accent="brand"
            className="flex-[1.6]"
            loading={busy}
            disabled={busy}
            onPress={() => {
              Keyboard.dismiss();
              if (problem) {
                setTried(true);
                return;
              }
              if (step === STEPS.length - 1) void submit();
              else goto(step + 1);
            }}
          />
        </View>
        {busy && (
          <Txt size="tiny" tone="muted" className="mt-2 text-center">
            Please keep the app open until your application is sent.
          </Txt>
        )}
      </KeyboardScroll>
    </SafeAreaView>
  );
}
