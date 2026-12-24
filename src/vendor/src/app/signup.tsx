import React from "react";
import { Keyboard, Linking, Modal, Pressable, ScrollView, View } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import { PageBar } from "@/components/screen-header";
import {
  CheckRow,
  FieldLabel,
  KeyValue,
  NoteCard,
  SelectField,
  TagToggle,
  TextField,
  WizardSteps,
} from "@/components/form";
import { Badge, Button, Card, IconPlate, Txt, colors } from "@/components/ui";
import { friendlyDateTime } from "@/lib/format";
import { registerVendor, uploadKycDocument } from "@/lib/api";
import { Alert } from "@/lib/alert";
import { askForHelp } from "@/lib/contact";
import { useStore } from "@/lib/store";
import { VerifiedField } from "@/components/verified-field";
import { tints, type TintName } from "@/lib/theme";
import { locate } from "@/lib/locate";
import { requestLocationWithDisclosure } from "@/lib/location-permission";
import { KeyboardScroll, type KeyboardScrollRef } from "@/components/keyboard";
import { shrinkImage } from "@/lib/shrink-image";
import {
  accountNumberError,
  bankNameError,
  cleanAccountNumber,
  cleanBankName,
  cleanIfsc,
  cleanName,
  cleanPincode,
  cleanPlace,
  cleanTitle,
  cleanReferralCode,
  firstError,
  ifscError,
  nameError,
  pincodeError,
  placeError,
  titleError,
} from "@/lib/validation";

/**
 * Vendor Sign Up — a copy of the reference five-step onboarding flow:
 * Restaurant Info → Documents → Bank Details → Review → Complete.
 *
 * Reached from Login once the vendor's mobile number has been verified and
 * turned out not to belong to anybody; the number is carried in rather than
 * asked for again. Step 4 posts to `/vendor/register`, which returns a token —
 * so a successful registration also signs the vendor in. Documents and bank details are
 * collected on the way through but the register endpoint accepts neither;
 * they belong to the KYC and bank endpoints once the account exists.
 */

const STEPS = ["Restaurant Info", "Documents", "Bank Details", "Review", "Complete"];
const STEP_ICONS: (keyof typeof Ionicons.glyphMap)[] = [
  "storefront-outline",
  "document-text-outline",
  "business-outline",
  "eye-outline",
  "checkmark-circle-outline",
];

const CUISINES = [
  "North Indian",
  "South Indian",
  "Chinese",
  "Fast Food",
  "Biryani",
  "Cafe",
  "Bakery",
  "Desserts",
  "Other",
];

const DOCUMENTS: {
  /** What the API stores it under — see the vendor KYC controller. */
  type: string;
  label: string;
  detail: string;
  formats: string;
  tint: TintName;
  icon: keyof typeof Ionicons.glyphMap;
  required?: boolean;
  action?: string;
  /** Uploading again adds another rather than replacing what is there. */
  multiple?: boolean;
}[] = [
  {
    type: "fssai",
    label: "FSSAI License",
    detail: "Upload valid FSSAI license",
    formats: "JPG, PNG or PDF – Max 5MB",
    tint: "red",
    icon: "ribbon-outline",
    required: true,
  },
  {
    type: "pan",
    label: "PAN Card",
    detail: "Upload PAN card of your business",
    formats: "JPG, PNG or PDF – Max 5MB",
    tint: "red",
    icon: "card-outline",
    required: true,
  },
  {
    type: "gst",
    label: "GST Certificate",
    detail: "Upload GST registration certificate",
    formats: "JPG, PNG or PDF – Max 5MB",
    tint: "red",
    icon: "receipt-outline",
    required: true,
  },
  {
    type: "shop",
    label: "Shop & Establishment License",
    detail: "Upload shop & establishment license",
    formats: "JPG, PNG or PDF – Max 5MB",
    tint: "red",
    icon: "business-outline",
  },
  {
    // Named outright rather than hidden inside "Owner Identity Proof": the KYC
    // section is required to list Aadhaar, and the API has always stored it
    // under its own name.
    type: "aadhaar",
    label: "Aadhaar Card",
    detail: "Upload the owner's Aadhaar card",
    formats: "JPG, PNG or PDF – Max 5MB",
    tint: "red",
    icon: "person-outline",
    required: true,
  },
  {
    type: "cancelledCheque",
    label: "Cancelled Cheque",
    detail: "Upload a cancelled cheque for your account",
    formats: "JPG, PNG or PDF – Max 5MB",
    tint: "red",
    icon: "document-text-outline",
  },
  {
    /*
     * Photos of the place, and as many as the vendor wants.
     *
     * This took one photo and filed it with the licences, so there was no
     * gallery to build and nothing for a customer or an admin to look at.
     * Uploading again adds another rather than replacing the first.
     */
    type: "restaurantPhoto",
    label: "Restaurant Images",
    detail: "Front view, seating, kitchen — add as many as you like",
    formats: "JPG or PNG – Max 5MB each",
    tint: "red",
    icon: "camera-outline",
    required: true,
    action: "Add Photo",
    multiple: true,
  },
  {
    type: "menu",
    label: "Menu Upload (Optional)",
    detail: "Upload a photo or PDF of your menu",
    formats: "JPG, PNG or PDF – Max 5MB",
    tint: "red",
    icon: "book-outline",
  },
];

/* ── Step 1 — Restaurant info ───────────────────────────────────────────── */

interface Form {
  restaurantName: string;
  street: string;
  city: string;
  zipCode: string;
  phone: string;
  email: string;
  contactPersonName: string;
  /**
   * Bank details. These were on the screen but bound to nothing — no value, no
   * change handler — so everything typed was discarded on the way to Review and
   * the vendor's account details never reached us at all.
   */
  accountHolderName: string;
  bankName: string;
  accountNumber: string;
  confirmAccountNumber: string;
  ifsc: string;
  accountType: string;
  /** What was picked in the bank list; "Other" opens a box to type the name. */
  bankChoice: string;
  /**
   * Where the restaurant actually is.
   *
   * Dispatch measures a rider's distance from these, so without them a
   * restaurant is unreachable by the radius rules — it was never captured at
   * registration, and typing an address does not produce a position.
   */
  latitude: string;
  longitude: string;
  referralCode: string;
}

/**
 * The banks the account can be with, and the two kinds of account.
 *
 * Both were `SelectField`s with nothing behind them — the component takes an
 * `onPress` and none was passed, so tapping them did nothing. A fixed list is
 * right here: it is the field a vendor is most likely to mistype, and the API
 * stores it as free text either way.
 */
const BANKS = [
  "State Bank of India",
  "HDFC Bank",
  "ICICI Bank",
  "Axis Bank",
  "Punjab National Bank",
  "Bank of Baroda",
  "Canara Bank",
  "Union Bank of India",
  "Kotak Mahindra Bank",
  "IndusInd Bank",
  "IDFC FIRST Bank",
  "Yes Bank",
  "Federal Bank",
  "Other",
];

const ACCOUNT_TYPES = ["Savings Account", "Current Account"];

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

function RestaurantStep({
  cuisines,
  toggleCuisine,
  form,
  setField,
  emailProof,
  setEmailProof,
  accountEmail,
  show,
}: {
  /** The message for a field, once Continue has been tried on this step. */
  show: (message: string | null) => string | null;
  cuisines: string[];
  toggleCuisine: (name: string) => void;
  form: Form;
  setField: (key: keyof Form, value: string) => void;
  /** Proof from the server that the email address was confirmed. */
  emailProof: string | null;
  setEmailProof: (proof: string | null) => void;
  /**
   * The email already on the account, when this is a vendor finishing a
   * registration that stopped half way. It is theirs and was verified when the
   * account was made - a code is never sent to an address an account already
   * holds - so it is shown, not asked for.
   */
  accountEmail?: string | null;
}) {
  const [locating, setLocating] = React.useState(false);
  const [locationError, setLocationError] = React.useState<string | null>(null);
  const located = Boolean(form.latitude && form.longitude);

  /**
   * Takes the device's current position.
   *
   * Orders are offered to riders by distance from the restaurant, so a
   * restaurant with no coordinates cannot be dispatched from — a typed address
   * is not a position, and nothing was geocoding it.
   */
  const capture = async () => {
    setLocating(true);
    setLocationError(null);
    try {
      const permission = { granted: await requestLocationWithDisclosure() };
      if (!permission.granted) {
        setLocationError(
          "Location permission was refused. Allow it in Settings so riders can be matched to your restaurant."
        );
        return;
      }
      // Riders are navigated to this very point, so it waits for a GPS fix.
      const { latitude, longitude, accuracy } = await locate();
      setField("latitude", String(latitude));
      setField("longitude", String(longitude));
      if (accuracy !== null && accuracy > 50) {
        setLocationError(
          `Accurate to about ${Math.round(accuracy)} m only. Step outside and capture it again so riders reach your door.`
        );
      }
    } catch {
      setLocationError("Could not read your location. Try again with GPS switched on.");
    } finally {
      setLocating(false);
    }
  };

  return (
    <View className="gap-3">
      <Card className="p-4">
        <View className="flex-row items-center gap-2.5">
          <IconPlate
            icon={located ? "checkmark-circle" : "location-outline"}
            tint={located ? "green" : "red"}
            size={38}
          />
          <View className="min-w-0 flex-1">
            <Txt weight="bold">Restaurant location</Txt>
            <Txt size="tiny" tone="muted">
              {located
                ? `Captured: ${Number(form.latitude).toFixed(5)}, ${Number(form.longitude).toFixed(5)}`
                : "Stand at your restaurant and capture its position."}
            </Txt>
          </View>
        </View>

        <Txt size="micro" tone="faint" className="mt-2">
          Orders are offered to riders near your restaurant, so this decides
          which of them see yours.
        </Txt>

        {locationError && (
          <Txt size="micro" tone="bad" className="mt-2">
            {locationError}
          </Txt>
        )}

        <Button
          label={locating ? "Getting location…" : located ? "Capture again" : "Use my current location"}
          icon="navigate-outline"
          variant={located ? "outline" : "solid"}
          size="sm"
          className="mt-3"
          disabled={locating}
          onPress={() => void capture()}
        />
      </Card>
      <Card className="flex-row items-center gap-3 p-4">
        <IconPlate icon="storefront" tint="red" size={52} />
        <View className="min-w-0 flex-1">
          <Txt weight="bold">Join Reditoe and grow your business</Txt>
          {[
            "Get more orders and increase sales",
            "Fast payouts and 24/7 support",
            "Easy to manage menu & orders",
          ].map((line) => (
            <View key={line} className="mt-1 flex-row items-center gap-1.5">
              <Ionicons name="checkmark-circle" size={14} color={colors.ok.default} />
              <Txt size="tiny" tone="soft" className="flex-1">
                {line}
              </Txt>
            </View>
          ))}
        </View>
      </Card>

      <Card className="p-4">
        <Txt size="lg" weight="bold">
          Restaurant Information
        </Txt>
        <Txt size="tiny" tone="muted" className="mb-3 mt-0.5">
          Please provide basic details about your restaurant
        </Txt>

        <TextField
          label="Restaurant Name"
          required
          placeholder="Enter restaurant name"
          icon="storefront-outline"
          maxLength={50}
          autoCapitalize="words"
          value={form.restaurantName}
          onChangeText={(next) => setField("restaurantName", cleanTitle(next, 50))}
          error={show(titleError(form.restaurantName, "restaurant name"))}
        />
        <TextField
          label="Owner / Contact Person"
          required
          placeholder="Who should we contact?"
          icon="person-outline"
          maxLength={50}
          autoCapitalize="words"
          value={form.contactPersonName}
          onChangeText={(next) => setField("contactPersonName", cleanName(next))}
          error={show(nameError(form.contactPersonName, "contact person's name"))}
          className="mt-3"
        />

        <View className="mt-3">
          <FieldLabel label="Cuisine Type" required hint="(Select one or more)" />
          <View className="flex-row flex-wrap gap-2">
            {CUISINES.map((cuisine) => (
              <TagToggle
                key={cuisine}
                label={cuisine}
                icon="restaurant-outline"
                tint="red"
                selected={cuisines.includes(cuisine)}
                onPress={() => toggleCuisine(cuisine)}
              />
            ))}
          </View>
        </View>

        <TextField
          label="Referral Code (Optional)"
          placeholder="Enter referral code"
          icon="gift-outline"
          value={form.referralCode}
          autoCapitalize="none"
          onChangeText={(next) =>
            setField("referralCode", cleanReferralCode(next))
          }
          className="mt-3"
        />

        <TextField
          label="Restaurant Address"
          required
          placeholder="Street and area"
          icon="location-outline"
          multiline
          maxLength={200}
          value={form.street}
          onChangeText={(next) => setField("street", next.replace(/^\s+/, ""))}
          error={show(!form.street.trim() ? "Enter the restaurant address." : null)}
          className="mt-3"
        />

        <View className="mt-3 flex-row gap-2.5">
          <TextField
            label="City"
            required
            placeholder="Enter city"
            icon="business-outline"
            autoCapitalize="words"
            value={form.city}
            onChangeText={(next) => setField("city", cleanPlace(next))}
            error={show(placeError(form.city, "city"))}
            className="flex-1"
          />
          <TextField
            label="Pincode"
            required
            placeholder="Enter pincode"
            icon="location-outline"
            keyboardType="numeric"
            value={form.zipCode}
            onChangeText={(next) => setField("zipCode", cleanPincode(next))}
            error={show(pincodeError(form.zipCode))}
            className="flex-1"
          />
        </View>

        {/*
          The number the vendor signed in with: verified by the code that
          brought them here, and not editable - it is what the account is for,
          and what they will sign in with from now on.
        */}
        <View className="mt-3">
          <FieldLabel label="Mobile Number" required />
          <View className="h-12 flex-row items-center gap-2 rounded-tile border border-line bg-surface-sunken px-3">
            <Ionicons name="call-outline" size={17} color={colors.ink.faint} />
            <Txt weight="semibold" className="flex-1">
              +91 {form.phone}
            </Txt>
            <Ionicons name="checkmark-circle" size={16} color={colors.ok.default} />
            <Txt size="tiny" weight="semibold" tone="ok">
              Verified
            </Txt>
          </View>
        </View>
        {accountEmail ? (
          <View className="mt-3">
            <FieldLabel label="Email ID" required />
            <View className="h-12 flex-row items-center gap-2 rounded-tile border border-line bg-surface-sunken px-3">
              <Ionicons name="mail-outline" size={17} color={colors.ink.faint} />
              <Txt weight="semibold" className="flex-1" numberOfLines={1}>
                {accountEmail}
              </Txt>
              <Ionicons name="checkmark-circle" size={16} color={colors.ok.default} />
              <Txt size="tiny" weight="semibold" tone="ok">
                On your account
              </Txt>
            </View>
          </View>
        ) : (
          <VerifiedField
            channel="email"
            label="Email ID"
            placeholder="Enter email ID"
            icon="mail-outline"
            keyboardType="email-address"
            value={form.email}
            onChangeText={(next) => setField("email", next)}
            proof={emailProof}
            onVerified={setEmailProof}
            className="mt-3"
          />
        )}
        <Txt size="micro" tone="muted" className="mt-1.5">
          {accountEmail
            ? "This email is already on your account, so there is nothing to verify."
            : "The email is verified by a code before the application can be submitted — it and your mobile number are how Reditoe and your customers reach the restaurant."}
        </Txt>
      </Card>
    </View>
  );
}

/* ── Step 2 — Documents ─────────────────────────────────────────────────── */

/**
 * A file the vendor has chosen, held on the phone until the account exists.
 *
 * Documents used to be sent the moment they were picked, to an endpoint that
 * needs a signed-in vendor with a restaurant on file. A new vendor has neither
 * until the application is submitted, so every upload was refused and the
 * step could not be finished. They are now sent straight after registration,
 * which is also what makes "Remove" simple: nothing has left the phone yet.
 */
export interface HeldFile {
  uri: string;
  name: string;
  mimeType?: string | null;
  /** The browser's own File, on the web only. */
  file?: File;
}

function DocumentsStep({
  files,
  onAdd,
  onRemove,
}: {
  files: Record<string, HeldFile[]>;
  onAdd: (type: string, file: HeldFile, multiple: boolean) => void;
  onRemove: (type: string, index: number) => void;
}) {
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const pick = async (doc: (typeof DOCUMENTS)[number]) => {
    setError(null);
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        // The server takes these and nothing else; a photo cannot be a PDF.
        type:
          doc.type === "restaurantPhoto"
            ? ["image/jpeg", "image/png"]
            : ["image/jpeg", "image/png", "application/pdf"],
        copyToCacheDirectory: true,
      });
      if (picked.canceled || !picked.assets?.[0]) return;

      setBusy(doc.type);
      // Photos are shrunk now, so they are quick to send and under the
      // server's 5 MB limit; PDFs are kept as they are.
      const asset = await shrinkImage(picked.assets[0]);
      if (!asset.file && !asset.uri) {
        throw new Error("That file could not be read. Please choose it again.");
      }
      const size = asset.size ?? asset.file?.size;
      if (size && size > 5 * 1024 * 1024) {
        throw new Error(`That file is over 5 MB. Please choose a smaller ${doc.label}.`);
      }
      onAdd(
        doc.type,
        {
          uri: asset.uri,
          name: asset.name ?? `${doc.type}.jpg`,
          mimeType: asset.mimeType ?? mimeFromName(asset.name),
          file: asset.file,
        },
        Boolean(doc.multiple)
      );
    } catch (reason: any) {
      setError(reason?.message ?? `Could not read the ${doc.label}.`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <View className="gap-3">
      <NoteCard
        icon="shield-checkmark"
        tint="red"
        title="Secure & Verified"
        detail="Your documents are safe with us and will only be used for verification. They are sent when you submit your application."
      />

      {error && <NoteCard icon="alert-circle" tint="red" title="Could not add that file" detail={error} />}

      <Card className="overflow-hidden">
        <View className="px-4 pb-3 pt-4">
          <Txt size="lg" weight="bold">
            Upload Documents
          </Txt>
          <Txt size="tiny" tone="muted" className="mt-0.5">
            Please upload clear and valid documents
          </Txt>
        </View>

        {DOCUMENTS.map((doc) => {
          const chosen = files[doc.type] ?? [];
          const done = chosen.length > 0;
          return (
            <View key={doc.label} className="border-t border-line px-3.5 py-3">
              <View className="flex-row items-center gap-3">
                <IconPlate
                  icon={done ? "checkmark-circle" : doc.icon}
                  tint={done ? "green" : doc.tint}
                  size={40}
                />
                <View className="min-w-0 flex-1">
                  <View className="flex-row items-center gap-0.5">
                    <Txt size="sm" weight="bold" numberOfLines={2} className="shrink">
                      {doc.label}
                    </Txt>
                    {doc.required && (
                      <Txt size="sm" weight="bold" tone="brand">
                        *
                      </Txt>
                    )}
                  </View>
                  <Txt size="micro" tone={done ? "ok" : "muted"} numberOfLines={2}>
                    {done
                      ? doc.multiple
                        ? `${chosen.length} image${chosen.length === 1 ? "" : "s"} added`
                        : "Added"
                      : doc.detail}
                  </Txt>
                  {!done && (
                    <Txt size="micro" tone="faint" numberOfLines={1}>
                      ({doc.formats})
                    </Txt>
                  )}
                </View>
                {/* A single document is replaced; photos are added to. */}
                {(!done || doc.multiple) && (
                  <Button
                    label={
                      busy === doc.type
                        ? "Preparing…"
                        : done
                          ? "Add more"
                          : doc.action ?? "Upload"
                    }
                    icon={done ? "add-outline" : "cloud-upload-outline"}
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    onPress={() => void pick(doc)}
                  />
                )}
              </View>

              {/*
                Each chosen file with a way to take it off again, so a wrong
                or blurred photo can be removed and chosen again.
              */}
              {chosen.map((file, index) => (
                <View
                  key={`${file.uri}-${index}`}
                  className="ml-[52px] mt-2 flex-row items-center gap-2 rounded-tile bg-surface-sunken px-3 py-2"
                >
                  <Ionicons
                    name={file.mimeType === "application/pdf" ? "document-outline" : "image-outline"}
                    size={16}
                    color={colors.ink.muted}
                  />
                  <Txt size="tiny" className="min-w-0 flex-1" numberOfLines={1}>
                    {file.name}
                  </Txt>
                  <Pressable
                    onPress={() => onRemove(doc.type, index)}
                    hitSlop={8}
                    accessibilityLabel={`Remove ${file.name}`}
                    className="flex-row items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1.5 active:opacity-60"
                  >
                    <Ionicons name="trash-outline" size={14} color={colors.bad.default} />
                    <Txt size="tiny" weight="semibold" tone="bad">
                      Remove
                    </Txt>
                  </Pressable>
                </View>
              ))}
            </View>
          );
        })}
      </Card>

      <NoteCard
        icon="information-circle"
        tint="red"
        detail="Note: Documents marked * are mandatory. Please ensure documents are clear and not expired. Tap Remove to take a file off and choose it again."
      />
    </View>
  );
}

/**
 * The list a SelectField opens.
 *
 * A modal rather than a dropdown: on a phone this is a full-width sheet, and it
 * keeps the choice visible while scrolling a long list of banks.
 */
function ChoiceSheet({
  title,
  options,
  visible,
  selected,
  onPick,
  onClose,
}: {
  title: string;
  options: string[];
  visible: boolean;
  selected?: string;
  onPick: (value: string) => void;
  onClose: () => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable className="flex-1 justify-end bg-black/40" onPress={onClose}>
        <Pressable onPress={(event) => event.stopPropagation()}>
          <View className="max-h-[70%] rounded-t-3xl bg-surface pb-6 pt-4">
            <View className="mb-3 h-1 w-10 self-center rounded-full bg-line" />
            <Txt weight="bold" className="px-5 pb-2">
              {title}
            </Txt>
            <ScrollView>
              {options.map((option) => {
                const active = option === selected;
                return (
                  <Pressable
                    key={option}
                    onPress={() => {
                      onPick(option);
                      onClose();
                    }}
                    className="flex-row items-center justify-between border-t border-line px-5 py-3.5 active:opacity-70"
                  >
                    <Txt size="sm" weight={active ? "bold" : "regular"}>
                      {option}
                    </Txt>
                    {active && (
                      <Ionicons name="checkmark" size={18} color={colors.brand[600]} />
                    )}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/* ── Step 3 — Bank details ──────────────────────────────────────────────── */

function BankStep({
  form,
  setField,
  show,
}: {
  form: Form;
  setField: (key: keyof Form, value: string) => void;
  show: (message: string | null) => string | null;
}) {
  const [picking, setPicking] = React.useState<"bank" | "type" | null>(null);

  // Typing an account number twice is only worth asking for if the two are
  // compared, which they were not.
  const mismatch =
    form.confirmAccountNumber.length > 0 &&
    form.accountNumber !== form.confirmAccountNumber;

  return (
    <View className="gap-3">
      <NoteCard
        icon="shield-checkmark"
        tint="green"
        title="Safe & Secure Payments"
        detail="Add your bank details to receive payments directly in your account. We use 256-bit SSL encryption to protect your information."
      />

      <Card className="p-4">
        <Txt size="lg" weight="bold">
          Bank Account Details
        </Txt>
        <Txt size="tiny" tone="muted" className="mb-3 mt-0.5">
          Please provide your business bank account details
        </Txt>

        <TextField
          label="Account Holder Name"
          required
          placeholder="Enter account holder name as per bank"
          icon="person-outline"
          maxLength={50}
          autoCapitalize="words"
          value={form.accountHolderName}
          onChangeText={(next) => setField("accountHolderName", cleanName(next))}
          error={show(nameError(form.accountHolderName, "account holder name"))}
        />

        <SelectField
          label="Bank Name"
          required
          placeholder="Select your bank"
          icon="business-outline"
          className="mt-3"
          value={form.bankChoice || undefined}
          onPress={() => setPicking("bank")}
        />
        {!form.bankChoice && show("Choose your bank.") && (
          <Txt size="micro" tone="bad" className="mt-1">
            Choose your bank.
          </Txt>
        )}
        {/* A bank that is not in the list is typed in - letters only. */}
        {form.bankChoice === "Other" && (
          <TextField
            label="Your bank's name"
            required
            placeholder="Enter the bank name"
            icon="business-outline"
            maxLength={60}
            autoCapitalize="words"
            value={form.bankName}
            onChangeText={(next) => setField("bankName", cleanBankName(next))}
            error={show(bankNameError(form.bankName))}
            className="mt-3"
          />
        )}

        <TextField
          label="Account Number"
          required
          placeholder="Enter account number"
          icon="card-outline"
          keyboardType="numeric"
          maxLength={18}
          className="mt-3"
          value={form.accountNumber}
          onChangeText={(next) => setField("accountNumber", cleanAccountNumber(next))}
          error={show(accountNumberError(form.accountNumber))}
        />

        <TextField
          label="Confirm Account Number"
          required
          placeholder="Re-enter account number"
          icon="card-outline"
          keyboardType="numeric"
          maxLength={18}
          className="mt-3"
          value={form.confirmAccountNumber}
          onChangeText={(next) => setField("confirmAccountNumber", cleanAccountNumber(next))}
          error={show(!form.confirmAccountNumber ? "Re-enter the account number." : null)}
        />
        {mismatch && (
          <Txt size="micro" tone="bad" className="mt-1">
            The two account numbers do not match.
          </Txt>
        )}

        <View className="mt-3">
          <FieldLabel label="IFSC Code" required />
          <TextField
            placeholder="Enter IFSC code"
            icon="key-outline"
            maxLength={11}
            autoCapitalize="characters"
            value={form.ifsc}
            onChangeText={(next) => setField("ifsc", cleanIfsc(next))}
            error={show(ifscError(form.ifsc))}
          />
        </View>

        <SelectField
          label="Account Type"
          required
          placeholder="Select account type"
          icon="wallet-outline"
          className="mt-3"
          value={form.accountType || undefined}
          onPress={() => setPicking("type")}
        />
        {!form.accountType && show("Choose the account type.") && (
          <Txt size="micro" tone="bad" className="mt-1">
            Choose the account type.
          </Txt>
        )}
      </Card>

      <ChoiceSheet
        title="Select your bank"
        options={BANKS}
        visible={picking === "bank"}
        selected={form.bankChoice}
        onPick={(value) => {
          setField("bankChoice", value);
          setField("bankName", value === "Other" ? "" : value);
        }}
        onClose={() => setPicking(null)}
      />
      <ChoiceSheet
        title="Account type"
        options={ACCOUNT_TYPES}
        visible={picking === "type"}
        selected={form.accountType}
        onPick={(value) => setField("accountType", value)}
        onClose={() => setPicking(null)}
      />
    </View>
  );
}

/* ── Step 4 — Review ────────────────────────────────────────────────────── */

function ReviewSection({
  title,
  icon,
  tint,
  onEdit,
  children,
}: {
  title: string;
  icon: keyof typeof Ionicons.glyphMap;
  tint: TintName;
  /** Jumps back to the step this section summarises. */
  onEdit: () => void;
  children: React.ReactNode;
}) {
  return (
    <Card className="p-4">
      <View className="flex-row items-center gap-2.5">
        <IconPlate icon={icon} tint={tint} size={34} />
        <Txt weight="bold" className="flex-1">
          {title}
        </Txt>
        {/* Was a label and a pencil in a plain View — nothing to press, so
            review was a dead end for anyone who spotted a mistake. */}
        <Pressable
          onPress={onEdit}
          hitSlop={8}
          className="flex-row items-center gap-1 active:opacity-70"
        >
          <Ionicons name="pencil-outline" size={13} color={colors.brand[600]} />
          <Txt size="tiny" weight="semibold" tone="brand">
            Edit
          </Txt>
        </Pressable>
      </View>
      <View className="mt-3">{children}</View>
    </Card>
  );
}

function ReviewStep({
  confirmed,
  setConfirmed,
  agreed,
  setAgreed,
  cuisines,
  form,
  onEditStep,
  files,
}: {
  files: Record<string, HeldFile[]>;
  confirmed: boolean;
  setConfirmed: (next: boolean) => void;
  agreed: boolean;
  setAgreed: (next: boolean) => void;
  cuisines: string[];
  form: Form;
  onEditStep: (step: number) => void;
}) {
  return (
    <View className="gap-3">
      <NoteCard
        icon="clipboard"
        tint="blue"
        title="Almost There!"
        detail="Please review your details before submitting."
      />

      <ReviewSection
        title="Restaurant Information"
        icon="storefront-outline"
        tint="red"
        onEdit={() => onEditStep(0)}
      >
        <KeyValue label="Restaurant Name" value={form.restaurantName || "—"} />
        <KeyValue label="Contact Person" value={form.contactPersonName || "—"} />
        <KeyValue label="Cuisine Type" value={cuisines.join(", ") || "—"} />
        <KeyValue label="Address" value={form.street || "—"} />
        <KeyValue label="City" value={form.city || "—"} />
        <KeyValue label="Pincode" value={form.zipCode || "—"} />
        <KeyValue label="Contact Number" value={form.phone || "—"} />
        <KeyValue label="Email ID" value={form.email || "—"} />
      </ReviewSection>

      <ReviewSection
        title="Documents"
        icon="document-text-outline"
        tint="green"
        onEdit={() => onEditStep(1)}
      >
        {DOCUMENTS.map((doc) => {
          const count = files[doc.type]?.length ?? 0;
          return (
            <View key={doc.label} className="flex-row items-center gap-2 py-1.5">
              <Ionicons
                name={count ? "checkmark-circle" : "ellipse-outline"}
                size={15}
                color={count ? colors.ok.default : colors.ink.faint}
              />
              <Txt size="sm" tone="soft" className="flex-1" numberOfLines={1}>
                {doc.label.replace(" (Optional)", "")}
              </Txt>
              <Txt size="tiny" weight="semibold" tone={count ? "ok" : "faint"}>
                {count ? (doc.multiple ? `${count} added` : "Added") : "Not added"}
              </Txt>
            </View>
          );
        })}
      </ReviewSection>

      <ReviewSection
        title="Bank Details"
        icon="business-outline"
        tint="violet"
        onEdit={() => onEditStep(2)}
      >
        <KeyValue label="Account Holder" value={form.accountHolderName || "—"} />
        <KeyValue label="Bank" value={form.bankName || "—"} />
        <KeyValue
          label="Account Number"
          value={form.accountNumber ? `••••${form.accountNumber.slice(-4)}` : "—"}
        />
        <KeyValue label="IFSC" value={form.ifsc || "—"} />
        <KeyValue label="Account Type" value={form.accountType || "—"} />
      </ReviewSection>

      <NoteCard
        icon="shield-checkmark"
        tint="amber"
        title="Secure & Verified"
        detail="Your information is 100% safe and secure with Reditoe. We will verify your details within 24-48 hours."
      />

      <Card className="px-3.5 py-1">
        <CheckRow
          label="I confirm that all the information provided is correct and true."
          checked={confirmed}
          onToggle={() => setConfirmed(!confirmed)}
        />
        <CheckRow
          label="I have read and agree to the Vendor Agreement, Terms & Conditions and Privacy Policy, and consent to Reditoe verifying my KYC documents."
          checked={agreed}
          onToggle={() => setAgreed(!agreed)}
        />
        <View className="flex-row flex-wrap gap-x-4 gap-y-1 pb-3 pl-9">
          {[
            ["Vendor Agreement", "https://www.reditoe.com/vendor-agreement.html"],
            ["Terms & Conditions", "https://www.reditoe.com/terms.html"],
            ["Privacy Policy", "https://www.reditoe.com/privacy.html"],
          ].map(([label, url]) => (
            <Pressable
              key={url}
              hitSlop={6}
              accessibilityRole="link"
              onPress={() => void Linking.openURL(url).catch(() => {})}
            >
              <Txt size="sm" weight="semibold" tone="brand">
                {label}
              </Txt>
            </Pressable>
          ))}
        </View>
      </Card>
    </View>
  );
}

/* ── Step 5 — Complete ──────────────────────────────────────────────────── */

function CompleteStep({
  form,
  result,
}: {
  form: Form;
  result: { applicationId: string; message: string } | null;
}) {
  const details = [
    { icon: "storefront-outline" as const, label: "Restaurant Name", value: form.restaurantName || "—" },
    {
      icon: "clipboard-outline" as const,
      // Named the way the client's list names it, and the same value the
      // admin console shows as the outlet's reference.
      label: "Application Number",
      // Printed as the server issued it. Slicing the id here produced a
      // third reference for the same restaurant, agreeing with nothing.
      value: result?.applicationId || "—",
    },
    { icon: "time-outline" as const, label: "Submitted On", value: friendlyDateTime(new Date()) },
    { icon: "mail-outline" as const, label: "Registered Email", value: form.email || "—" },
    { icon: "call-outline" as const, label: "Contact Number", value: form.phone || "—" },
  ];

  return (
    <View className="gap-3">
      <View
        style={{ backgroundColor: tints.green.bg }}
        className="items-center rounded-card p-5"
      >
        <View className="h-16 w-16 items-center justify-center rounded-full bg-ok">
          <Ionicons name="checkmark" size={34} color="#ffffff" />
        </View>
        <Txt size="2xl" weight="bold" className="mt-3">
          Registration Submitted!
        </Txt>
        <Txt weight="semibold" tone="ok" className="mt-0.5">
          Thank you for joining Reditoe.
        </Txt>
        <Txt size="tiny" tone="soft" className="mt-1.5 text-center">
          Your application has been successfully submitted and is now under review.
        </Txt>

        <Card className="mt-4 w-full flex-row gap-3 p-3.5">
          <IconPlate icon="document-text-outline" tint="green" size={44} />
          <View className="min-w-0 flex-1">
            <Txt weight="bold">What happens next?</Txt>
            {[
              "Our team will verify your details & documents",
              "You will be notified within 24-48 hours",
              "Once verified, you can start receiving orders",
            ].map((line) => (
              <View key={line} className="mt-1.5 flex-row items-start gap-2">
                <View className="mt-1.5 h-1.5 w-1.5 rounded-full bg-ok" />
                <Txt size="tiny" tone="soft" className="flex-1">
                  {line}
                </Txt>
              </View>
            ))}
          </View>
        </Card>
      </View>

      <Card className="overflow-hidden">
        <Txt size="lg" weight="bold" className="px-3.5 pb-2.5 pt-3.5">
          Your Application Details
        </Txt>
        {details.map((row, index) => (
          <View
            key={row.label}
            className={`flex-row items-center gap-3 border-t border-line px-3.5 py-2.5 ${
              index === details.length - 1 ? "" : ""
            }`}
          >
            <IconPlate icon={row.icon} tint="green" size={30} />
            <Txt size="tiny" tone="muted" className="flex-1" numberOfLines={1}>
              {row.label}
            </Txt>
            <Txt size="tiny" weight="semibold" className="flex-[1.2] text-right" numberOfLines={2}>
              {row.value}
            </Txt>
          </View>
        ))}
      </Card>

      <NoteCard
        icon="information-circle"
        tint="blue"
        title="Important Information"
        bullets={[
          "You will receive an email and SMS once your account is verified.",
          "Open this app at any time to see how your application is doing.",
          "For any help, contact our support team.",
        ]}
      />

      <View className="flex-row items-center justify-center gap-1.5 pb-1">
        <Ionicons name="shield-checkmark" size={13} color={tints.green.fg} />
        <Txt size="micro" tone="muted">
          Your information is 100% safe and secure with{" "}
          <Txt size="micro" weight="bold" tone="brand">
            Reditoe
          </Txt>
        </Txt>
      </View>
    </View>
  );
}

/* ── Screen ─────────────────────────────────────────────────────────────── */

export default function VendorSignUp() {
  const router = useRouter();
  const params = useLocalSearchParams<{ ref?: string }>();
  const { pendingSignup, cancelSignUp, adoptSession } = useStore();
  const [leaving, setLeaving] = React.useState(false);
  const [step, setStep] = React.useState(0);
  const [cuisines, setCuisines] = React.useState<string[]>([]);
  const [confirmed, setConfirmed] = React.useState(false);
  const [agreed, setAgreed] = React.useState(false);
  /** documentType -> the files chosen for it, held until the account exists. */
  const [files, setFiles] = React.useState<Record<string, HeldFile[]>>({});
  /** Files already sent, so a retry after a dropped upload does not resend them. */
  const sentFiles = React.useRef(new Set<string>());
  const [busy, setBusy] = React.useState(false);
  /** What Submit is doing right now, so a long wait says why. */
  const [progress, setProgress] = React.useState<string | null>(null);
  /** Field messages appear once Continue has been tried on a step. */
  const [tried, setTried] = React.useState(false);
  const scroller = React.useRef<KeyboardScrollRef>(null);
  const show = (message: string | null) => (tried ? message : null);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<{ applicationId: string; message: string } | null>(
    null
  );

  const [form, setForm] = React.useState<Form>({
    restaurantName: "",
    street: "",
    city: "",
    zipCode: "",
    phone: "",
    email: "",
    contactPersonName: "",
    accountHolderName: "",
    bankName: "",
    accountNumber: "",
    confirmAccountNumber: "",
    ifsc: "",
    accountType: "",
    bankChoice: "",
    latitude: "",
    longitude: "",
    referralCode: "",
  });

  const setField = (key: keyof Form, value: string) => {
    // What was wrong may just have been put right; Continue checks again.
    setError(null);
    setForm((current) => ({ ...current, [key]: value }));
  };

  /*
   * The number comes from the verification that brought the vendor here, and the
   * proof of it travels with the registration. A vendor with no verified number
   * has nothing to sign up with - the app was restarted, or this screen was
   * opened some other way - and starts again at Login, which is where the number
   * is verified. Not once the application is in: by then the number has done its
   * job and is deliberately gone.
   */
  const phoneProof = pendingSignup?.phoneProof ?? null;
  const verifiedPhone = pendingSignup?.phone.replace(/\D/g, "").slice(-10) ?? "";
  React.useEffect(() => {
    if (verifiedPhone) setField("phone", verifiedPhone);
  }, [verifiedPhone]);
  React.useEffect(() => {
    if (!pendingSignup && !result) router.replace("/login");
  }, [pendingSignup, result, router]);

  /*
   * Finishing a registration that stopped half way: the account exists, so what
   * it already knows is filled in, and its email - which cannot be verified
   * again - is shown rather than asked for.
   */
  const resume = pendingSignup?.resume ?? null;
  const accountEmail = resume?.email ? resume.email : null;
  React.useEffect(() => {
    if (!resume) return;
    setForm((current) => ({
      ...current,
      contactPersonName: current.contactPersonName || resume.name,
      email: accountEmail ?? current.email,
    }));
  }, [resume, accountEmail]);

  React.useEffect(() => {
    if (typeof params.ref === "string" && params.ref.trim()) {
      setField("referralCode", params.ref.trim().toUpperCase());
    }
  }, [params.ref]);

  const toggleCuisine = (name: string) =>
    setCuisines((current) =>
      current.includes(name) ? current.filter((entry) => entry !== name) : [...current, name]
    );

  /**
   * What is missing on the step being shown, or null.
   *
   * Only the documents step is gated here: the fields on the other steps are
   * already checked as they are typed, and the review step has its own
   * confirmation tick.
   */
  const [emailProof, setEmailProof] = React.useState<string | null>(null);

  const missingDocuments = DOCUMENTS.filter(
    (doc) => doc.required && !files[doc.type]?.length
  );

  const stepProblem =
    step === 0
      ? firstError(
          titleError(form.restaurantName, "restaurant name"),
          nameError(form.contactPersonName, "contact person's name"),
          cuisines.length === 0 ? "Choose at least one cuisine." : null,
          !form.street.trim() ? "Enter the restaurant address." : null,
          placeError(form.city, "city"),
          pincodeError(form.zipCode),
          !emailProof && !accountEmail ? "Verify the restaurant's email address to continue." : null
        )
      : step === 1 && missingDocuments.length > 0
        ? missingDocuments.length === 1
          ? `Upload your ${missingDocuments[0].label} before continuing.`
          : `Still to upload: ${missingDocuments.map((doc) => doc.label).join(", ")}.`
        : step === 2
          ? firstError(
              nameError(form.accountHolderName, "account holder name"),
              !form.bankChoice ? "Choose your bank." : bankNameError(form.bankName),
              accountNumberError(form.accountNumber),
              !form.confirmAccountNumber
                ? "Re-enter the account number to confirm it."
                : form.confirmAccountNumber !== form.accountNumber
                  ? "The two account numbers do not match."
                  : null,
              ifscError(form.ifsc),
              !form.accountType ? "Choose the account type." : null
            )
          : null;

  /**
   * Moves to a step straight away: keyboard closed, new step shown from the
   * top. The page used to stay scrolled down where the buttons were, so the
   * next step began off screen and the button seemed not to have worked.
   */
  const goto = (next: number) => {
    Keyboard.dismiss();
    setError(null);
    setTried(false);
    setStep(next);
    scroller.current?.scrollTo({ y: 0, animated: false });
  };

  /** Back out of sign-up: forget the verified number and return to Login. */
  const leaveSignUp = () => {
    cancelSignUp();
    router.replace("/login");
  };

  /**
   * Into the app with the account just made. Registering hands over a session,
   * which nothing used to pick up: both buttons here led to the sign-in screen
   * and another code.
   */
  const finish = async () => {
    if (leaving) return;
    setLeaving(true);
    try {
      router.replace((await adoptSession()) ? "/" : "/login");
    } catch {
      router.replace("/login");
    } finally {
      setLeaving(false);
    }
  };

  /** One step back, and out of sign-up only from the first - once that is sure. */
  const goBack = () => {
    if (busy) return;
    if (step === 4) return void finish();
    if (step > 0) return goto(step - 1);
    if (!form.restaurantName && !form.contactPersonName && !form.street) return leaveSignUp();
    Alert.alert("Leave sign up?", "What you have filled in so far will be lost.", [
      { text: "Stay", style: "cancel" },
      { text: "Leave", style: "destructive", onPress: leaveSignUp },
    ]);
  };

  const complete = step === 4;
  const review = step === 3;

  const requiredDocs = DOCUMENTS.filter((doc) => doc.required);
  const allDocsUploaded = requiredDocs.every((doc) => files[doc.type]?.length);

  /**
   * Move on once every required document is in.
   *
   * The brief asks for the step to advance by itself rather than leaving the
   * vendor to work out that they are finished. Only at the moment the last one
   * is added: coming back to this step to remove or swap a file must not
   * throw the vendor straight out of it again. The delay is there so the last
   * tick is seen before the screen changes.
   */
  const wasComplete = React.useRef(allDocsUploaded);
  React.useEffect(() => {
    const justCompleted = allDocsUploaded && !wasComplete.current;
    wasComplete.current = allDocsUploaded;
    if (step !== 1 || !justCompleted) return;
    const timer = setTimeout(() => goto(2), 700);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, allDocsUploaded]);

  const addFile = (type: string, file: HeldFile, multiple: boolean) =>
    setFiles((current) => ({
      ...current,
      [type]: multiple ? [...(current[type] ?? []), file] : [file],
    }));
  const removeFile = (type: string, index: number) =>
    setFiles((current) => ({
      ...current,
      [type]: (current[type] ?? []).filter((_, at) => at !== index),
    }));

  /** Sends one held file to the account that registration just created. */
  const sendFile = async (type: string, held: HeldFile) => {
    const body = new FormData();
    if (held.file) {
      body.append("document", held.file, held.name);
    } else {
      body.append("document", {
        uri: held.uri,
        name: held.name,
        // An untyped part is refused by some servers; guessed from the name.
        type: held.mimeType ?? mimeFromName(held.name) ?? "image/jpeg",
      } as any);
    }
    body.append("documentType", type);
    await uploadKycDocument(body);
  };

  /**
   * Sends every held document, three at a time, each retried once. Returns
   * the labels of any that still did not go.
   */
  const sendFiles = async () => {
    const queue = DOCUMENTS.flatMap((doc) =>
      (files[doc.type] ?? []).map((held) => ({ doc, held, key: `${doc.type}:${held.uri}` }))
    ).filter((item) => !sentFiles.current.has(item.key));
    const failed = new Set<string>();
    let sent = 0;
    setProgress(`Uploading documents (0/${queue.length})…`);
    for (let at = 0; at < queue.length; at += 3) {
      await Promise.all(
        queue.slice(at, at + 3).map(async ({ doc, held, key }) => {
          try {
            await sendFile(doc.type, held);
          } catch {
            try {
              await sendFile(doc.type, held);
            } catch {
              failed.add(doc.label.replace(" (Optional)", ""));
              return;
            }
          }
          sentFiles.current.add(key);
          sent += 1;
          setProgress(`Uploading documents (${sent}/${queue.length})…`);
        })
      );
    }
    return [...failed];
  };

  /** The three the API refuses without. */
  const missing = !form.restaurantName.trim()
    ? "Enter the restaurant name."
    : !form.city.trim()
      ? "Enter the city."
      : !form.email.trim()
        ? "Enter the restaurant's email address."
        : null;

  const submit = async () => {
    if (missing) {
      goto(0);
      setError(missing);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // Registered once: a retry after a failed upload only sends documents.
      let registration = result;
      if (!registration) {
        setProgress("Creating your account…");
        const created = await registerVendor({
          ...form,
          cuisine: cuisines.join(", "),
          emailProof,
          phoneProof,
          referralCode: form.referralCode.trim().toUpperCase() || undefined,
        });
        registration = { applicationId: created.applicationId, message: created.message };
        setResult(registration);
        // The number has done its job; the account exists and signs in with it.
        cancelSignUp();
      }

      const failed = await sendFiles();
      if (failed.length > 0) {
        throw new Error(
          `Your restaurant is registered, but ${failed.join(", ")} did not upload. ` +
            "Check your connection and tap Submit again to send them."
        );
      }
      goto(4);
    } catch (reason: any) {
      setError(reason?.message ?? "Couldn't submit your registration.");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-surface-sunken">
      <View className="border-b border-line bg-surface">
        <PageBar
          title="Vendor Sign Up"
          leading="back"
          onLeading={goBack}
          right={
            <Pressable
              onPress={askForHelp}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Help"
              className="flex-row items-center gap-1 active:opacity-60"
            >
              <Ionicons name="headset-outline" size={18} color={colors.brand[600]} />
              <Txt size="sm" weight="bold" tone="brand">
                Help
              </Txt>
            </Pressable>
          }
        />
        {/* Back to an earlier step only: jumping ahead skipped its checks. */}
        <WizardSteps
          steps={STEPS}
          current={step}
          icons={STEP_ICONS}
          onStep={(next) => {
            if (next < step && step !== 4 && !busy) goto(next);
          }}
        />
      </View>

      {error && (
        <View className="flex-row items-start gap-2 border-b border-line bg-bad-soft px-4 py-2.5">
          <Ionicons name="alert-circle" size={15} color={colors.bad.default} />
          <Txt size="tiny" className="flex-1 text-bad-ink">
            {error}
          </Txt>
        </View>
      )}

      <KeyboardScroll
        ref={scroller}
        showsVerticalScrollIndicator={false}
        contentContainerClassName="px-4 pb-6 pt-3"
      >
        {step === 0 && resume && (
          <View className="mb-3">
            <NoteCard
              icon="information-circle"
              tint="amber"
              title="Finish registering your restaurant"
              detail="Your number is verified and your account is set up, but your restaurant was never saved. Fill in its details to finish."
            />
          </View>
        )}
        {step === 0 && (
          <RestaurantStep
            cuisines={cuisines}
            toggleCuisine={toggleCuisine}
            form={form}
            setField={setField}
            emailProof={emailProof}
            setEmailProof={setEmailProof}
            accountEmail={accountEmail}
            show={show}
          />
        )}
        {step === 1 && (
          <>
            <DocumentsStep files={files} onAdd={addFile} onRemove={removeFile} />
            {/* Named, so the vendor knows which one is holding them up. */}
            {stepProblem && tried && (
              <NoteCard
                icon="alert-circle"
                tint="red"
                title="Documents still needed"
                detail={stepProblem}
              />
            )}
          </>
        )}
        {step === 2 && <BankStep form={form} setField={setField} show={show} />}
        {review && (
          <ReviewStep
            confirmed={confirmed}
            setConfirmed={setConfirmed}
            agreed={agreed}
            setAgreed={setAgreed}
            cuisines={cuisines}
            form={form}
            files={files}
            onEditStep={(next) => goto(next)}
          />
        )}
        {complete && <CompleteStep form={form} result={result} />}

        <View className="mt-4 flex-row items-center justify-center gap-1.5">
          <Ionicons name="shield-checkmark" size={13} color={colors.ok.default} />
          <Txt size="tiny" tone="muted">
            Your information is 100% safe and secure with{" "}
            <Txt size="tiny" weight="bold" tone="brand">
              Reditoe.
            </Txt>
          </Txt>
        </View>
      </KeyboardScroll>

      <View className="flex-row gap-2.5 border-t border-line bg-surface px-4 pb-6 pt-3">
        {complete ? (
          <Button
            label="See application status"
            iconRight="chevron-forward"
            className="flex-1"
            loading={leaving}
            disabled={leaving}
            onPress={() => void finish()}
          />
        ) : (
          <>
            {step > 0 && (
              <Button
                label="Back"
                icon="chevron-back"
                variant="plain"
                className="flex-1"
                disabled={busy}
                onPress={() => goto(step - 1)}
              />
            )}
            <Button
              label={
                busy
                  ? progress ?? "Submitting…"
                  : review
                    ? result
                      ? "Retry upload"
                      : "Submit for Verification"
                    : "Save & Continue"
              }
              iconRight={busy ? undefined : "chevron-forward"}
              loading={busy}
              disabled={busy || (review && (!confirmed || !agreed))}
              className={step > 0 ? "flex-[1.6]" : "flex-1"}
              onPress={() => {
                Keyboard.dismiss();
                /*
                 * A step is not finished until it is finished. This used to
                 * increment the step with no check at all, so a restaurant
                 * could be submitted for verification without a single
                 * document against it - and nobody found out until an admin
                 * opened the application and had nothing to approve.
                 */
                if (stepProblem) {
                  // Each field with a problem now says so in red.
                  setTried(true);
                  setError(stepProblem);
                  return;
                }
                setError(null);
                if (review) void submit();
                else goto(step + 1);
              }}
            />
          </>
        )}
      </View>
    </SafeAreaView>
  );
}
