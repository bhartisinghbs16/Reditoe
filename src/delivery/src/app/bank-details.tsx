import React from "react";
import { View } from "react-native";
import {
  Button,
  DetailRow,
  Divider,
  Field,
  NoteBar,
  Panel,
  Screen,
  Txt,
} from "@/components/ui";
import { ScreenHeader } from "@/components/screen-header";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import {
  accountNumberError,
  bankNameError,
  cleanAccountNumber,
  cleanBankName,
  cleanIfsc,
  cleanName,
  firstError,
  ifscError,
  nameError,
} from "@/lib/validation";

/** The account payouts are sent to: what is on file, and a form to change it. */

const EMPTY = { holder: "", bank: "", number: "", confirm: "", ifsc: "" };

export default function BankDetails() {
  const { rider, refresh } = useStore();
  const { bank } = rider;
  const has = Boolean(bank.accountMasked);

  const [editing, setEditing] = React.useState(false);
  const [form, setForm] = React.useState(EMPTY);
  const [tried, setTried] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState(false);

  const set = (key: keyof typeof EMPTY) => (value: string) =>
    setForm((current) => ({ ...current, [key]: value }));

  const errors = {
    holder: nameError(form.holder, "account holder name"),
    bank: bankNameError(form.bank),
    number: accountNumberError(form.number),
    confirm: form.confirm === form.number ? null : "The two account numbers do not match.",
    ifsc: ifscError(form.ifsc),
  };

  const open = () => {
    // The number is typed again in full: only its last four digits are shown.
    setForm({ ...EMPTY, holder: bank.holder, bank: bank.name, ifsc: bank.ifsc });
    setTried(false);
    setError(null);
    setSaved(false);
    setEditing(true);
  };

  const save = async () => {
    setTried(true);
    if (firstError(...Object.values(errors))) return;
    setSaving(true);
    setError(null);
    try {
      await api.updateBankDetails({
        accountHolderName: form.holder.trim(),
        bankName: form.bank.trim(),
        accountNumber: form.number,
        ifsc: form.ifsc,
      });
      await refresh();
      setEditing(false);
      setSaved(true);
    } catch (reason: any) {
      setError(reason?.message ?? "Could not save that. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const rows = [
    { icon: "person-outline" as const, label: "Account Holder", value: bank.holder },
    { icon: "business-outline" as const, label: "Bank", value: bank.name },
    { icon: "card-outline" as const, label: "Account Number", value: bank.accountMasked },
    { icon: "keypad-outline" as const, label: "IFSC", value: bank.ifsc },
  ];

  return (
    <Screen>
      <ScreenHeader title="Bank Details" />

      <View className="gap-3.5 px-4 pt-3.5">
        {saved && (
          <NoteBar
            tone="green"
            icon="checkmark-circle"
            title="Bank details saved."
            detail="Our team will verify the new account before the next payout."
          />
        )}

        <Panel title="Payout account">
          {editing ? (
            <View className="gap-3 px-4 pb-4">
              <Field
                label="Account holder name"
                placeholder="As it appears at the bank"
                value={form.holder}
                onChangeText={(next) => set("holder")(cleanName(next))}
                maxLength={50}
                autoCapitalize="words"
                error={tried ? errors.holder : null}
              />
              <Field
                label="Bank name"
                placeholder="State Bank of India"
                value={form.bank}
                onChangeText={(next) => set("bank")(cleanBankName(next))}
                maxLength={60}
                autoCapitalize="words"
                error={tried ? errors.bank : null}
              />
              <Field
                label="Account number"
                placeholder="9 to 18 digits"
                value={form.number}
                onChangeText={(next) => set("number")(cleanAccountNumber(next))}
                keyboardType="number-pad"
                maxLength={18}
                error={tried ? errors.number : null}
              />
              <Field
                label="Account number again"
                placeholder="Type it once more"
                value={form.confirm}
                onChangeText={(next) => set("confirm")(cleanAccountNumber(next))}
                keyboardType="number-pad"
                maxLength={18}
                error={tried ? errors.confirm : null}
              />
              <Field
                label="IFSC code"
                placeholder="SBIN0001234"
                value={form.ifsc}
                onChangeText={(next) => set("ifsc")(cleanIfsc(next))}
                maxLength={11}
                autoCapitalize="characters"
                error={tried ? errors.ifsc : null}
              />
              {error && <NoteBar tone="red" icon="alert-circle" detail={error} />}
              <View className="flex-row gap-2">
                <Button
                  label="Cancel"
                  variant="outline"
                  accent="brand"
                  className="flex-1"
                  onPress={() => setEditing(false)}
                />
                <Button
                  label={saving ? "Saving…" : "Save"}
                  accent="green"
                  className="flex-1"
                  loading={saving}
                  onPress={() => void save()}
                />
              </View>
            </View>
          ) : (
            <View className="pb-4">
              {has ? (
                rows.map((row, index) => (
                  <View key={row.label}>
                    {index > 0 && <Divider className="ml-16" />}
                    <DetailRow
                      icon={row.icon}
                      tint="blue"
                      label={row.label}
                      value={row.value || "Not provided"}
                    />
                  </View>
                ))
              ) : (
                <Txt size="sm" tone="muted" className="px-4">
                  No bank account is on file. Add one so your earnings can be paid out.
                </Txt>
              )}
              <Button
                label={has ? "Change bank account" : "Add bank account"}
                variant="outline"
                accent="brand"
                icon={has ? "create-outline" : "add"}
                className="mx-4 mt-3"
                onPress={open}
              />
            </View>
          )}
        </Panel>

        <NoteBar
          tone="blue"
          icon="information-circle"
          title="The account must be in your own name."
          detail="Changing it means it has to be verified again before a payout can be sent to it."
        />
      </View>
    </Screen>
  );
}
