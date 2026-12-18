/**
 * What a field will accept, and whether what is in it is acceptable.
 *
 * Two halves for every kind of value: a `clean…` function that runs on every
 * keystroke and simply drops characters that can never belong (a digit in a
 * name, a symbol in an IFSC code), and an `is…`/`…Error` check that runs before
 * a step can be left. Dropping rather than rejecting means a paste with stray
 * spaces or dashes still lands as something usable.
 *
 * Shared by the customer, vendor and delivery apps; keep the three copies the
 * same.
 */

/* ── Names ──────────────────────────────────────────────────────────────── */

export const NAME_MAX = 50;

/**
 * A person's name: letters and single spaces only. No digits, no symbols -
 * the client's testers flagged both.
 */
export function cleanName(text: string, max = NAME_MAX): string {
  return text
    .replace(/[^A-Za-z ]/g, "")
    .replace(/ {2,}/g, " ")
    .replace(/^ +/, "")
    .slice(0, max);
}

export function nameError(value: string, what = "name"): string | null {
  const name = value.trim();
  if (!name) return `Enter the ${what}.`;
  if (!/^[A-Za-z]+( [A-Za-z]+)*$/.test(name)) return `The ${what} can contain letters and spaces only.`;
  if (name.replace(/ /g, "").length < 2) return `Enter the full ${what}.`;
  return null;
}

/** A city or state: letters and spaces, as with a name. */
export const cleanPlace = (text: string) => cleanName(text, 40);

export function placeError(value: string, what: string): string | null {
  const place = value.trim();
  if (!place) return `Enter the ${what}.`;
  if (!/^[A-Za-z]+( [A-Za-z]+)*$/.test(place)) return `The ${what} can contain letters and spaces only.`;
  if (place.replace(/ /g, "").length < 2) return `Enter a valid ${what}.`;
  return null;
}

/**
 * A business or vehicle name ("Cafe 24", "Activa 6G"): letters, digits,
 * spaces and the few marks real names use.
 */
export function cleanTitle(text: string, max = 50): string {
  return text
    .replace(/[^A-Za-z0-9 &'.,\-]/g, "")
    .replace(/ {2,}/g, " ")
    .replace(/^ +/, "")
    .slice(0, max);
}

export function titleError(value: string, what: string): string | null {
  const title = value.trim();
  if (!title) return `Enter the ${what}.`;
  if (!/[A-Za-z0-9]/.test(title)) return `Enter a valid ${what}.`;
  return null;
}

/* ── Numbers ────────────────────────────────────────────────────────────── */

export const digitsOnly = (text: string, max: number) => text.replace(/\D/g, "").slice(0, max);

/** An Indian mobile number: ten digits starting 6-9. */
export const cleanPhone = (text: string) => {
  const digits = text.replace(/\D/g, "");
  // A pasted "+91 98765 43210" keeps the number, not the country code.
  return (digits.length > 10 && digits.startsWith("91") ? digits.slice(2) : digits).slice(0, 10);
};

export function phoneError(value: string, what = "mobile number"): string | null {
  if (!value) return `Enter the ${what}.`;
  if (!/^[6-9]\d{9}$/.test(value)) return `Enter a valid 10-digit ${what}.`;
  return null;
}

export const cleanPincode = (text: string) => digitsOnly(text, 6);

export function pincodeError(value: string): string | null {
  if (!value) return "Enter the pincode.";
  if (!/^[1-9]\d{5}$/.test(value)) return "Enter a valid 6-digit pincode.";
  return null;
}

/* ── Email ──────────────────────────────────────────────────────────────── */

export const cleanEmail = (text: string) => text.replace(/\s/g, "").slice(0, 254);

export function emailError(value: string): string | null {
  const email = value.trim();
  if (!email) return "Enter the email address.";
  if (!/^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/.test(email)) return "Enter a valid email address.";
  return null;
}

/* ── Vehicle ────────────────────────────────────────────────────────────── */

/**
 * A registration number, kept the way the RTO writes it without spaces:
 * AP03BX4417. Letters are upper-cased and anything else is dropped.
 */
export const cleanVehicleNumber = (text: string) =>
  text.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);

/**
 * State code, district number, an optional series of up to three letters and a
 * four-digit number (AP03BX4417, DL3CAB1234, KA019999), or the Bharat series
 * (22BH1234AA).
 */
export function vehicleNumberError(value: string): string | null {
  if (!value) return "Enter the vehicle number.";
  const standard = /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}$/;
  const bharat = /^\d{2}BH\d{4}[A-Z]{1,2}$/;
  if (!standard.test(value) && !bharat.test(value)) {
    return "Enter a valid vehicle number, for example AP03BX4417.";
  }
  return null;
}

/** AP03BX4417 → "AP 03 BX 4417", for showing back to the rider. */
export function formatVehicleNumber(value: string): string {
  const match = /^([A-Z]{2})(\d{1,2})([A-Z]{0,3})(\d{4})$/.exec(value);
  if (!match) return value;
  return match.slice(1).filter(Boolean).join(" ");
}

/* ── Bank ───────────────────────────────────────────────────────────────── */

/** A bank's name: letters, spaces, "&" and "." ("Jammu & Kashmir Bank"). */
export function cleanBankName(text: string): string {
  return text
    .replace(/[^A-Za-z &.]/g, "")
    .replace(/ {2,}/g, " ")
    .replace(/^ +/, "")
    .slice(0, 60);
}

export function bankNameError(value: string): string | null {
  const bank = value.trim();
  if (!bank) return "Enter the bank name.";
  if (!/^[A-Za-z][A-Za-z &.]*$/.test(bank)) return "The bank name can contain letters only.";
  if (bank.replace(/[^A-Za-z]/g, "").length < 3) return "Enter the full bank name.";
  return null;
}

/** Indian bank account numbers run from 9 to 18 digits. */
export const ACCOUNT_NUMBER_MIN = 9;
export const ACCOUNT_NUMBER_MAX = 18;

export const cleanAccountNumber = (text: string) => digitsOnly(text, ACCOUNT_NUMBER_MAX);

export function accountNumberError(value: string): string | null {
  if (!value) return "Enter the account number.";
  if (value.length < ACCOUNT_NUMBER_MIN || value.length > ACCOUNT_NUMBER_MAX) {
    return `The account number must be ${ACCOUNT_NUMBER_MIN} to ${ACCOUNT_NUMBER_MAX} digits.`;
  }
  if (/^0+$/.test(value)) return "Enter a valid account number.";
  return null;
}

/** Eleven characters, letters and digits only, upper-cased as typed. */
export const cleanIfsc = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 11);

/** Four letters for the bank, a zero, then six letters or digits for the branch. */
export function ifscError(value: string): string | null {
  if (!value) return "Enter the IFSC code.";
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(value)) return "Enter a valid 11-character IFSC code, for example SBIN0001234.";
  return null;
}

/** The first problem in a list of checks, or null when every one passed. */
export const firstError = (...errors: (string | null | undefined)[]) =>
  errors.find((error) => Boolean(error)) ?? null;

/**
 * A referral code as it is typed. Our own codes look like REF-USR-AB12CD34,
 * but the client asked for any code to be typeable: upper and lower case,
 * numbers and special characters (# @ _ ! and so on) are all kept. Only
 * spaces and invisible control characters are dropped, since a code never
 * holds them and a pasted code often carries a stray one.
 */
export const cleanReferralCode = (raw: string) =>
  raw.replace(/[\s\p{C}]/gu, "").slice(0, 30);
