/**
 * Whether a restaurant is open, from the weekly hours its vendor set in the
 * vendor app (Working hours).
 *
 * The restaurant page used to print "Open now · Closes at 11:00 PM" for every
 * restaurant at every hour, so after closing time the customer was still told
 * the kitchen was open.
 */

export interface WorkingSlot {
  /** 24-hour "HH:MM". */
  opensAt: string;
  closesAt: string;
  label?: string;
}

export interface WorkingDay {
  day: string;
  closed?: boolean;
  slots?: WorkingSlot[];
}

export interface OpenStatus {
  open: boolean;
  /** "Open now" or "Closed now". */
  label: string;
  /** "Closes at 11:00 PM", "Opens at 6:00 PM", "Opens tomorrow at 9:00 AM"; empty when unknown. */
  detail: string;
}

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** "18:30" to minutes after midnight. */
const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

/** "18:30" to "6:30 PM". */
export const clockTime = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h >= 12 ? "PM" : "AM";
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, "0")} ${suffix}`;
};

/**
 * The day and minute in India. The hours are the restaurant's own, so they are
 * read on Indian time whatever time zone the phone happens to be set to.
 */
const indiaNow = (now: Date) => {
  const ist = new Date(now.getTime() + (5 * 60 + 30) * 60_000);
  return { day: ist.getUTCDay(), minute: ist.getUTCHours() * 60 + ist.getUTCMinutes() };
};

export function openStatus(
  restaurant: { isOpen?: boolean; workingHours?: WorkingDay[] },
  now: Date = new Date()
): OpenStatus {
  const hours = restaurant.workingHours ?? [];
  // The vendor switched the kitchen off: closed, whatever the hours say.
  if (restaurant.isOpen === false) return { open: false, label: "Closed now", detail: "" };

  const byDay = new Map(hours.map((entry) => [entry.day.toLowerCase(), entry]));
  const { day, minute } = indiaNow(now);
  const today = byDay.get(DAYS[day]);

  // No hours entered for today: nothing to go on but the vendor's switch.
  if (!today) return { open: true, label: "Open now", detail: "" };

  const slots = today.closed
    ? []
    : [...(today.slots ?? [])].sort((a, b) => minutes(a.opensAt) - minutes(b.opensAt));

  const current = slots.find((s) => minute >= minutes(s.opensAt) && minute < minutes(s.closesAt));
  if (current) {
    return { open: true, label: "Open now", detail: `Closes at ${clockTime(current.closesAt)}` };
  }

  const laterToday = slots.find((s) => minutes(s.opensAt) > minute);
  if (laterToday) {
    return { open: false, label: "Closed now", detail: `Opens at ${clockTime(laterToday.opensAt)}` };
  }

  // The next day in the week with a slot.
  for (let ahead = 1; ahead <= 7; ahead += 1) {
    const entry = byDay.get(DAYS[(day + ahead) % 7]);
    const first = entry && !entry.closed
      ? [...(entry.slots ?? [])].sort((a, b) => minutes(a.opensAt) - minutes(b.opensAt))[0]
      : undefined;
    if (first) {
      const when =
        ahead === 1
          ? "tomorrow"
          : DAYS[(day + ahead) % 7].replace(/^./, (c) => c.toUpperCase());
      return { open: false, label: "Closed now", detail: `Opens ${when} at ${clockTime(first.opensAt)}` };
    }
  }
  return { open: false, label: "Closed now", detail: "" };
}
