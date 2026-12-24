/**
 * When an incentive runs and which deliveries count towards it. All in Indian
 * time, whatever the server's clock is set to.
 */
const IST_OFFSET_MS = 330 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

const inIndia = (date) => new Date(new Date(date).getTime() + IST_OFFSET_MS);

/**
 * The period `now` falls in: the day, the week from Monday, the month, or the
 * template's own dates. Null outside a custom period.
 *
 *   period  its first moment, which identifies it
 *   start   where counting begins: not before the incentive was created, so
 *           nobody is paid for deliveries made before it was offered
 *   end     its last moment, not included
 */
export function incentiveWindow(template, now = new Date()) {
  const ist = inIndia(now);
  const at = (year, month, day) => new Date(Date.UTC(year, month, day) - IST_OFFSET_MS);
  const [y, m, d] = [ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()];
  let period;
  let end;
  if (template.periodType === 'custom') {
    [period, end] = [template.periodStart, template.periodEnd];
    if (!period || !end || now < period || now >= end) return null;
  } else if (template.periodType === 'daily') {
    [period, end] = [at(y, m, d), at(y, m, d + 1)];
  } else if (template.periodType === 'monthly') {
    [period, end] = [at(y, m, 1), at(y, m + 1, 1)];
  } else {
    const monday = d - ((ist.getUTCDay() + 6) % 7);
    [period, end] = [at(y, m, monday), at(y, m, monday + 7)];
  }
  const created = template.createdAt || period;
  return { period, start: created > period ? created : period, end };
}

/** Hours of the day, from and up to. Night runs past midnight. */
const HOURS = {
  morning: (h) => h >= 5 && h < 12,
  evening: (h) => h >= 17 && h < 21,
  night: (h) => h >= 21 || h < 5,
  peak_hours: (h) => h >= 18 && h < 22,
};

/** Whether a delivery made at `at` counts towards the template. */
export function matchesConditions(template, order, at) {
  const c = template.conditions || {};
  const total = Number(order.total) || 0;
  if (total < (c.minOrderValue ?? 0) || total > (c.maxOrderValue ?? Infinity)) return false;
  if ((Number(order.distanceKmUsed) || 0) > (c.maxDistance ?? Infinity)) return false;

  const ist = inIndia(at);
  const weekend = [0, 6].includes(ist.getUTCDay());
  const limits = [...(c.timeRestrictions || [])];
  if (template.type === 'peak_hours') limits.push('peak_hours');
  // Several hours, or both kinds of day, widen the choice; hours and days together narrow it.
  const days = limits.filter((l) => l === 'weekend_only' || l === 'weekday_only');
  if (days.length && !days.includes(weekend ? 'weekend_only' : 'weekday_only')) return false;
  const hours = limits.filter((l) => HOURS[l]);
  if (hours.length && !hours.some((l) => HOURS[l](ist.getUTCHours()))) return false;

  const areas = (c.areaRestrictions || []).map((a) => a.trim().toLowerCase()).filter(Boolean);
  // An area incentive that names no area has nothing to count.
  if (!areas.length) return template.type !== 'area_based';
  const { street, city, zipCode } = order.deliveryAddress || {};
  const place = [street, city, zipCode].filter(Boolean).join(' ').toLowerCase();
  return areas.some((area) => place.includes(area));
}

/** Hours spent on duty inside the window, from the on and off switches. */
export function onlineHoursIn(history, { start, end }, now = new Date()) {
  const until = Math.min(new Date(end).getTime(), now.getTime());
  const from = new Date(start).getTime();
  const switches = [...(history || [])].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  let total = 0;
  switches.forEach((entry, i) => {
    if (!entry.status) return;
    const on = Math.max(new Date(entry.timestamp).getTime(), from);
    const off = Math.min(switches[i + 1] ? new Date(switches[i + 1].timestamp).getTime() : until, until);
    if (off > on) total += off - on;
  });
  return Math.round((total / HOUR_MS) * 100) / 100;
}
