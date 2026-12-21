import React from "react";
import { View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Button, Card, Chip, Txt, colors } from "@/components/ui";
import { TextField } from "@/components/form";
import { ScreenHeader } from "@/components/screen-header";
import { useStore } from "@/lib/store";
import { KeyboardScroll } from "@/components/keyboard";

/**
 * Create an offer, or edit one when opened with its id.
 *
 * "Create" on the Offers screen had no handler, and neither did the "Create
 * Offer" on its empty state - so a vendor with no offers was shown a button
 * inviting them to make one, and nothing happened when they pressed it. The
 * coupon API has had create, toggle and delete the whole time.
 *
 * Checked here as well as on the server, so a vendor is told what is wrong
 * before the round trip rather than after it. What went wrong is written above
 * the button and stays there, and a save goes back to the list, which says the
 * offer is there: the client reported pressing Create and seeing nothing at
 * all.
 */
const TYPES = [
  { id: "percentage", label: "% off" },
  // "flat" is the server's word; "fixed" was sent here and refused.
  { id: "flat", label: "Rs off" },
] as const;

/** Types the slashes in, so only digits are entered. */
function formatDate(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

/** DD/MM/YYYY to the ISO date the server stores, or null if it is not real. */
function isoFrom(value: string): string | null {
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

/** An offer runs to the end of its last day, so today is still a valid one. */
function dayIsOver(iso: string): boolean {
  return new Date(`${iso}T23:59:59`).getTime() < Date.now();
}

function typedDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(date.getDate())}/${two(date.getMonth() + 1)}/${date.getFullYear()}`;
}

export default function NewOffer() {
  const router = useRouter();
  const { offers, saveOffer } = useStore();
  const { id } = useLocalSearchParams<{ id?: string }>();
  // Read once: a background refresh must not overwrite what is being typed.
  const [editing] = React.useState(() => offers.find((offer) => offer.id === id) ?? null);
  const terms = editing?.terms;

  const [code, setCode] = React.useState(editing?.code ?? "");
  const [discountType, setDiscountType] = React.useState<"percentage" | "flat">(
    terms && !terms.percentage ? "flat" : "percentage"
  );
  const [value, setValue] = React.useState(terms ? String(terms.value) : "");
  const [minOrder, setMinOrder] = React.useState(editing?.minOrder ? String(editing.minOrder) : "");
  const [maxDiscount, setMaxDiscount] = React.useState(
    terms?.maxDiscount ? String(terms.maxDiscount) : ""
  );
  const [expiry, setExpiry] = React.useState(typedDate(terms?.endDate));
  const [description, setDescription] = React.useState(terms?.description ?? "");
  /**
   * A customer's mobile number, to issue this offer to them alone: only they
   * see it in the app and only they can use it. Empty: an offer for everyone.
   */
  const [issueTo, setIssueTo] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  /** The server's reason the last save failed. */
  const [failure, setFailure] = React.useState<string | null>(null);
  /** Nothing is called wrong until the vendor has tried to save. */
  const [tried, setTried] = React.useState(false);

  // Whatever is changed next makes the last refusal out of date.
  React.useEffect(() => {
    setFailure(null);
  }, [code, discountType, value, minOrder, maxDiscount, expiry, description, issueTo]);

  const problem = (() => {
    if (id && !editing) return "This offer is no longer here. Go back and open it again.";
    if (code.trim().length < 3) return "Give the offer a code of at least three characters.";
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount <= 0) return "Enter how much comes off.";
    if (discountType === "percentage" && amount > 100)
      return "A percentage discount cannot be more than 100.";
    const iso = isoFrom(expiry);
    if (!iso) return "Enter the expiry date as DD/MM/YYYY.";
    if (dayIsOver(iso)) return "The expiry date has already passed.";
    if (issueTo.trim() && issueTo.replace(/\D/g, "").length < 10)
      return "Enter the customer's 10-digit mobile number, or leave it empty.";
    return null;
  })();

  const save = async () => {
    setTried(true);
    if (problem || saving) return;
    setSaving(true);
    setFailure(null);
    const name = code.trim().toUpperCase();
    try {
      await saveOffer(
        {
          ...(editing ? {} : { code: name }),
          discountType,
          discountValue: Number(value),
          expiryDate: isoFrom(expiry) as string,
          description: description.trim(),
          minOrderAmount: minOrder ? Number(minOrder) : null,
          // Only meaningful on a percentage: a flat amount off is already capped.
          maxDiscountAmount:
            discountType === "percentage" && maxDiscount ? Number(maxDiscount) : null,
          assignedTo: issueTo.trim() ? [issueTo.replace(/\D/g, "").slice(-10)] : undefined,
        },
        editing?.id
      );
      router.dismissTo({
        pathname: "/offers",
        params: {
          notice: editing
            ? `${name} was updated.`
            : `${name} was created and is live for customers.`,
          at: String(Date.now()),
        },
      });
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Please check your connection and try again.");
      setSaving(false);
    }
  };

  const shownProblem = tried ? problem : null;
  const trouble = failure
    ? `Could not ${editing ? "save" : "create"} the offer. ${failure}`
    : shownProblem;

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-surface">
      <ScreenHeader title={editing ? "Edit Offer" : "Create Offer"} />
      <KeyboardScroll contentContainerClassName="px-4 pb-44 pt-3">
        <Card className="p-4">
          {editing ? (
            <View>
              <Txt size="tiny" tone="muted">
                Offer code
              </Txt>
              <Txt size="lg" weight="bold" className="mt-0.5">
                {editing.code}
              </Txt>
              <Txt size="tiny" tone="muted" className="mt-0.5">
                The code cannot be changed, because orders already use it.
              </Txt>
            </View>
          ) : (
            <TextField
              label="Offer code"
              placeholder="e.g. WELCOME50"
              icon="pricetag-outline"
              value={code}
              onChangeText={(next) => setCode(next.toUpperCase().replace(/\s/g, ""))}
            />
          )}

          <Txt size="tiny" tone="muted" className="mb-1.5 mt-3">
            Discount type
          </Txt>
          <View className="flex-row gap-2">
            {TYPES.map((entry) => (
              <Chip
                key={entry.id}
                label={entry.label}
                active={discountType === entry.id}
                onPress={() => setDiscountType(entry.id)}
              />
            ))}
          </View>

          <TextField
            label={discountType === "percentage" ? "Percent off" : "Amount off"}
            placeholder={discountType === "percentage" ? "10" : "50"}
            icon="cash-outline"
            keyboardType="numeric"
            value={value}
            onChangeText={(next) => setValue(next.replace(/\D/g, "").slice(0, 5))}
            className="mt-3"
          />

          <TextField
            label="Minimum order (optional)"
            placeholder="199"
            icon="basket-outline"
            keyboardType="numeric"
            value={minOrder}
            onChangeText={(next) => setMinOrder(next.replace(/\D/g, "").slice(0, 6))}
            className="mt-3"
          />

          {discountType === "percentage" && (
            <TextField
              label="Maximum discount (optional)"
              placeholder="100"
              icon="trending-down-outline"
              keyboardType="numeric"
              value={maxDiscount}
              onChangeText={(next) => setMaxDiscount(next.replace(/\D/g, "").slice(0, 6))}
              className="mt-3"
            />
          )}

          <TextField
            label="Expires on"
            placeholder="DD/MM/YYYY"
            icon="calendar-outline"
            keyboardType="numeric"
            value={expiry}
            onChangeText={(next) => setExpiry(formatDate(next))}
            className="mt-3"
          />

          <TextField
            label="Description (optional)"
            placeholder="What customers see"
            icon="document-text-outline"
            value={description}
            onChangeText={setDescription}
            className="mt-3"
          />

          {editing ? (
            terms?.issued && (
              <Txt size="tiny" tone="muted" className="mt-3">
                Only the customer this was issued to can see and use it.
              </Txt>
            )
          ) : (
            <>
              <TextField
                label="Issue to one customer (optional)"
                placeholder="Customer's mobile number"
                icon="person-outline"
                value={issueTo}
                onChangeText={setIssueTo}
                keyboardType="phone-pad"
                maxLength={14}
                className="mt-3"
              />
              <Txt size="tiny" tone="muted" className="mt-1">
                Leave empty to show the offer to every customer.
              </Txt>
            </>
          )}
        </Card>
      </KeyboardScroll>

      <View className="absolute inset-x-0 bottom-0 border-t border-line bg-surface px-4 pb-6 pt-3">
        {trouble && (
          <View
            accessibilityLiveRegion="assertive"
            className="mb-3 flex-row items-start gap-2 rounded-tile bg-bad-soft px-3 py-2.5"
          >
            <Ionicons name="alert-circle" size={17} color={colors.bad.default} />
            <Txt size="sm" className="min-w-0 flex-1">
              {trouble}
            </Txt>
          </View>
        )}
        <Button
          label={
            saving
              ? editing
                ? "Saving…"
                : "Creating…"
              : editing
                ? "Save changes"
                : "Create offer"
          }
          onPress={save}
          loading={saving}
        />
      </View>
    </SafeAreaView>
  );
}
