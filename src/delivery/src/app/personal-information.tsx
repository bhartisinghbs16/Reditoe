import React from "react";
import { View } from "react-native";
import { Alert } from "@/lib/alert";
import { date } from "@/lib/format";
import { Ionicons } from "@expo/vector-icons";
import {
  Badge,
  Button,
  DetailRow,
  Divider,
  Field,
  NoteBar,
  Panel,
  Screen,
  colors,
} from "@/components/ui";
import { ScreenHeader } from "@/components/screen-header";
import { PartnerCard } from "@/components/partner-card";
import type { TintName } from "@/lib/theme";
import { request } from "@/lib/api";
import { useStore } from "@/lib/store";
import {
  cleanName,
  cleanPhone,
  cleanPlace,
  firstError,
  nameError,
  phoneError,
  placeError,
} from "@/lib/validation";

/** What each editable field accepts, and what it must be before saving. */
type EditableField = {
  key: string;
  label: string;
  keyboard?: "default" | "number-pad";
  clean?: (text: string) => string;
  check?: (value: string) => string | null;
  maxLength?: number;
  autoCapitalize?: "none" | "words" | "characters";
};

const cleanBloodGroup = (text: string) => text.toUpperCase().replace(/[^ABO+\-]/g, "").slice(0, 3);

const BASIC_FIELDS: EditableField[] = [
  { key: "name", label: "Full name", clean: cleanName, check: (v) => nameError(v, "full name"), maxLength: 50, autoCapitalize: "words" },
  {
    key: "bloodGroup",
    label: "Blood group",
    clean: cleanBloodGroup,
    check: (v) => (!v || /^(A|B|AB|O)[+-]$/.test(v) ? null : "Enter a blood group such as O+ or AB-."),
    maxLength: 3,
    autoCapitalize: "characters",
  },
  { key: "address", label: "Address", clean: (t) => t.replace(/^ +/, "").slice(0, 200), maxLength: 200 },
  { key: "city", label: "City", clean: cleanPlace, check: (v) => (v ? placeError(v, "city") : null), maxLength: 40, autoCapitalize: "words" },
  { key: "state", label: "State", clean: cleanPlace, check: (v) => (v ? placeError(v, "state") : null), maxLength: 40, autoCapitalize: "words" },
];

const EMERGENCY_FIELDS: EditableField[] = [
  {
    key: "emergencyContactName",
    label: "Contact name",
    clean: cleanName,
    check: (v) => nameError(v, "contact name"),
    maxLength: 50,
    autoCapitalize: "words",
  },
  {
    key: "emergencyContactPhone",
    label: "Mobile number",
    keyboard: "number-pad",
    clean: cleanPhone,
    check: (v) => phoneError(v),
    maxLength: 10,
  },
  {
    key: "emergencyRelationship",
    label: "Relationship",
    clean: (t) => cleanName(t, 30),
    maxLength: 30,
    autoCapitalize: "words",
  },
];

/**
 * Personal Information, reproduced from the reference: three titled cards —
 * Basic, Emergency Contact and Account — each opening with an Edit link and
 * closing on the reassurance note.
 */

/** The fields for whichever panel is open, plus the save. */
function Editor({
  fields,
  draft,
  setDraft,
  onSave,
  saving,
}: {
  fields: EditableField[];
  draft: Record<string, string>;
  setDraft: (next: Record<string, string>) => void;
  onSave: () => void;
  saving: boolean;
}) {
  const [tried, setTried] = React.useState(false);
  const problem = firstError(...fields.map((field) => field.check?.(draft[field.key] ?? "")));
  return (
    <View className="gap-2 px-4 pb-3">
      {fields.map((field) => (
        <Field
          key={field.key}
          label={field.label}
          placeholder={field.label}
          value={draft[field.key] ?? ""}
          keyboardType={field.keyboard}
          maxLength={field.maxLength}
          autoCapitalize={field.autoCapitalize}
          error={tried ? field.check?.(draft[field.key] ?? "") : null}
          onChangeText={(next) =>
            setDraft({ ...draft, [field.key]: field.clean ? field.clean(next) : next })
          }
        />
      ))}
      <Button
        label={saving ? "Saving…" : "Save changes"}
        onPress={() => {
          setTried(true);
          if (!problem) onSave();
        }}
        disabled={saving}
        className="mt-1"
      />
    </View>
  );
}

function Rows({
  rows,
  tint,
}: {
  rows: { icon: keyof typeof Ionicons.glyphMap; label: string; value?: string; node?: React.ReactNode }[];
  tint: TintName;
}) {
  return (
    <View className="pb-2">
      {rows.map((row, index) => (
        <View key={row.label}>
          {index > 0 && <Divider className="ml-16" />}
          <DetailRow
            icon={row.icon}
            tint={tint}
            label={row.label}
            // A field the rider has not supplied reads as missing. It used to
            // fall back to a fixture, so blanks were filled with a stranger's
            // details — an em-dash is the honest answer.
            value={row.value?.trim() ? row.value : row.node ? undefined : "Not provided"}
            valueNode={row.node}
          />
        </View>
      ))}
    </View>
  );
}

export default function PersonalInformation() {
  const { rider, refresh } = useStore();
  const { personal, emergency, account } = rider;

  const [editing, setEditing] = React.useState<null | "basic" | "emergency">(null);
  const [draft, setDraft] = React.useState({
    name: "",
    bloodGroup: "",
    address: "",
    city: "",
    state: "",
    emergencyContactName: "",
    emergencyContactPhone: "",
    emergencyRelationship: "",
  });
  const [saving, setSaving] = React.useState(false);

  /* Filled from the account each time a panel is opened, so an abandoned
   * edit is not still sitting there the next time. */
  React.useEffect(() => {
    if (!editing) return;
    setDraft({
      name: rider.name ?? "",
      bloodGroup: personal.bloodGroup ?? "",
      address: personal.address ?? "",
      city: personal.city ?? "",
      state: personal.state ?? "",
      emergencyContactName: emergency.name ?? "",
      emergencyContactPhone: emergency.phone ?? "",
      emergencyRelationship: emergency.relation ?? "",
    });
  }, [editing, rider.name, personal, emergency]);

  const save = async () => {
    setSaving(true);
    try {
      await request("/rider/profile", {
        method: "PUT",
        body:
          editing === "basic"
            ? {
                name: draft.name.trim(),
                bloodGroup: draft.bloodGroup.trim(),
                address: draft.address.trim(),
                city: draft.city.trim(),
                state: draft.state.trim(),
              }
            : {
                // The endpoint requires a name on every write.
                name: rider.name,
                emergencyContactName: draft.emergencyContactName.trim(),
                emergencyContactPhone: draft.emergencyContactPhone.trim(),
                emergencyRelationship: draft.emergencyRelationship.trim(),
              },
      });
      await refresh();
      setEditing(null);
      Alert.alert("Saved", "Your details have been updated.");
    } catch (error: any) {
      Alert.alert("Could not save", error?.message ?? "Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen>
      <ScreenHeader title="Personal Information" />

      <View className="gap-3.5 px-4 pt-3.5">
        <PartnerCard />

        <Panel
          title="Basic Information"
          action={editing === "basic" ? "Cancel" : "Edit"}
          onAction={() => setEditing(editing === "basic" ? null : "basic")}
          accent="green"
          actionIcon="none"
          right={<Ionicons name="create-outline" size={15} color={colors.green[600]} />}
        >
          {editing === "basic" ? (
            <Editor
              saving={saving}
              onSave={save}
              draft={draft}
              setDraft={(next) => setDraft(next as typeof draft)}
              fields={BASIC_FIELDS}
            />
          ) : (
          <Rows
            tint="green"
            rows={[
              { icon: "person-outline", label: "Full Name", value: rider.name },
              { icon: "calendar-outline", label: "Date of Birth", value: personal.dob ? date(personal.dob) : "" },
              { icon: "male-female-outline", label: "Gender", value: personal.gender },
              { icon: "call-outline", label: "Mobile Number", value: personal.phone },
              { icon: "mail-outline", label: "Email Address", value: personal.email },
              { icon: "home-outline", label: "Address", value: personal.address },
              { icon: "location-outline", label: "Current City", value: personal.city },
              { icon: "globe-outline", label: "State", value: personal.state },
              { icon: "water-outline", label: "Blood Group", value: personal.bloodGroup },
            ]}
          />
          )}
        </Panel>

        <Panel
          title="Emergency Contact"
          action={editing === "emergency" ? "Cancel" : "Edit"}
          onAction={() => setEditing(editing === "emergency" ? null : "emergency")}
          accent="green"
          actionIcon="none"
          right={<Ionicons name="create-outline" size={15} color={colors.green[600]} />}
        >
          {editing === "emergency" ? (
            <Editor
              saving={saving}
              onSave={save}
              draft={draft}
              setDraft={(next) => setDraft(next as typeof draft)}
              fields={EMERGENCY_FIELDS}
            />
          ) : (
          <Rows
            tint="orange"
            rows={[
              { icon: "call-outline", label: "Contact Name", value: emergency.name },
              { icon: "call-outline", label: "Mobile Number", value: emergency.phone },
              { icon: "people-outline", label: "Relationship", value: emergency.relation },
            ]}
          />
          )}
        </Panel>

        <Panel
          title="Account Information"
        >
          <Rows
            tint="violet"
            rows={[
              { icon: "calendar-outline", label: "Date of Joining", value: account.joined },
              {
                icon: "id-card-outline",
                label: "Account Status",
                node: <Badge label={account.status} tone={account.status === "Active" ? "ok" : "bad"} />,
              },
            ]}
          />
        </Panel>

        <NoteBar
          tone="green"
          icon="shield-checkmark"
          title="Your information is safe and secure with us."
          detail="We never share your personal details with anyone."
        />
      </View>
    </Screen>
  );
}
