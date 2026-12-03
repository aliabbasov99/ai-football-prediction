/**
 * Date handling for the `fixtures` collection.
 *
 * `fixtures.date` used to be written as human text ("Friday, April 18 2025").
 * That silently broke every Mongo range query, because Mongo compares strings
 * lexicographically and "Wednesday, October 23 2024" sorts *before*
 * "2026-09-27". A query for "today .. +14 days" returned nothing at all even
 * though the collection held nearly 7000 fixtures.
 *
 * Everything now writes ISO `YYYY-MM-DD`. These helpers still read the old
 * text form so the migration, and any row written before it, stays comparable.
 *
 * All conversions are done in UTC. The scrapers build dates from UTC
 * components, so parsing them back in local time would shift them by a day
 * east of Greenwich - which is exactly where this project runs.
 */

export type DateInput = string | number | Date | null | undefined;

export interface DateParts {
  /** ISO calendar day, `YYYY-MM-DD`. */
  date: string;
  /** `HH:MM`, or `""` when the source gave no time of day. */
  time: string;
  /** Epoch seconds at 00:00 UTC, for range queries and sorting. */
  timestamp: number;
}

const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

const MONTH_LOOKUP: Map<string, number> = new Map();
for (let i = 0; i < MONTHS.length; i += 1) {
  MONTH_LOOKUP.set(MONTHS[i], i);
  // "Sep" and "Sept" both have to resolve; the sites use both.
  MONTH_LOOKUP.set(MONTHS[i].slice(0, 3), i);
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

const fromUtc = (d: Date): DateParts => ({
  date: `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`,
  time: `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`,
  timestamp: Math.floor(d.getTime() / 1000),
});

/** Midnight UTC of the given parts, so two dates on the same day compare equal. */
const startOfUtcDay = (y: number, m: number, day: number): Date =>
  new Date(Date.UTC(y, m, day, 0, 0, 0, 0));

const validYmd = (y: number, m: number, d: number): boolean =>
  Number.isFinite(y) && m >= 0 && m <= 11 && d >= 1 && d <= 31;

/**
 * Epoch to a Date. Sources disagree on units: misli sends milliseconds,
 * footystats and sportsgambler send seconds.
 */
function fromEpoch(value: number): Date | undefined {
  if (!Number.isFinite(value) || value <= 0) return undefined;
  // 1e11 seconds is the year 5138; 1e11 milliseconds is 1973. Anything in
  // between can only be milliseconds.
  const ms = value > 1e11 ? value : value * 1000;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function fromString(value: string): Date | undefined {
  const text = value.trim();
  if (!text) return undefined;

  // Bare epoch as text, e.g. "1758912000".
  if (/^\d{10}$/.test(text)) return fromEpoch(Number(text));
  if (/^\d{13}$/.test(text)) return fromEpoch(Number(text));

  // "20/09/2026", "20-09-2026", "2026-09-20" - day first unless the year leads.
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]) - 1;
    const d = Number(m[3]);
    if (validYmd(y, mo, d)) return startOfUtcDay(y, mo, d);
  }

  // "27-sep-2026" - the oddslot row href format.
  m = /^(\d{1,2})-([A-Za-z]{3,4})-(\d{4})$/.exec(text);
  if (m) {
    const mo = MONTH_LOOKUP.get(m[2].toLowerCase());
    const d = Number(m[1]);
    const y = Number(m[3]);
    if (mo !== undefined && validYmd(y, mo, d)) return startOfUtcDay(y, mo, d);
  }

  // "Friday, April 18 2025" - the format the scrapers used to write. Parsed
  // explicitly in UTC; `new Date()` would read it as local time and land on
  // the previous day anywhere east of Greenwich.
  m = /^[A-Za-z]+,?\s+([A-Za-z]{3,9})\s+(\d{1,2})\s+(\d{4})$/.exec(text);
  if (m) {
    const mo = MONTH_LOOKUP.get(m[1].toLowerCase());
    const d = Number(m[2]);
    const y = Number(m[3]);
    if (mo !== undefined && validYmd(y, mo, d)) return startOfUtcDay(y, mo, d);
  }

  // "18 April 2025", "April 18, 2025".
  m = /^(\d{1,2})\s+([A-Za-z]{3,9}),?\s+(\d{4})$/.exec(text);
  if (m) {
    const mo = MONTH_LOOKUP.get(m[2].toLowerCase());
    const d = Number(m[1]);
    const y = Number(m[3]);
    if (mo !== undefined && validYmd(y, mo, d)) return startOfUtcDay(y, mo, d);
  }

  m = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/.exec(text);
  if (m) {
    const mo = MONTH_LOOKUP.get(m[1].toLowerCase());
    const d = Number(m[2]);
    const y = Number(m[3]);
    if (mo !== undefined && validYmd(y, mo, d)) return startOfUtcDay(y, mo, d);
  }

  // "12.05.2026" - day.month.year, as used in parts of the old data.
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]) - 1;
    const y = Number(m[3]);
    if (validYmd(y, mo, d)) return startOfUtcDay(y, mo, d);
  }

  // Last resort. Kept last so the explicit UTC branches above always win.
  const loose = new Date(text);
  return Number.isNaN(loose.getTime()) ? undefined : loose;
}

/** Normalises any supported input to a Date, or undefined if unparseable. */
export function toDate(value: DateInput): Date | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value;
  if (typeof value === "number") return fromEpoch(value);
  return fromString(value);
}

/** ISO `YYYY-MM-DD` for any supported input. */
export function toIsoDate(value: DateInput): string | undefined {
  return toDate(value)?.toISOString().slice(0, 10);
}

/** Date, time and epoch seconds in one pass. */
export function toDateParts(value: DateInput): DateParts | undefined {
  const d = toDate(value);
  return d ? fromUtc(d) : undefined;
}

/** ISO date shifted by whole days, used to widen a fixture lookup window. */
export function shiftIsoDate(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Whole days between two ISO dates; negative when `b` is earlier. */
export function isoDayDiff(a: string, b: string): number {
  const da = new Date(`${a}T00:00:00Z`).getTime();
  const db = new Date(`${b}T00:00:00Z`).getTime();
  if (Number.isNaN(da) || Number.isNaN(db)) return Number.POSITIVE_INFINITY;
  return Math.round((db - da) / 86_400_000);
}

/**
 * SportsGambler publishes kickoff as `19:30 Sun 20/09` - a time of day and a
 * day/month with no year, on a page that lists both finished and upcoming
 * matches. The year is therefore whichever one puts the date closest to now,
 * which is correct for both sides of a season boundary.
 */
export function parseTimeAndDayMonth(time: string, dayMonth: string): DateParts | undefined {
  const m = /^(\d{1,2})[/.](\d{1,2})$/.exec(dayMonth.trim());
  if (!m) return undefined;

  const day = Number(m[1]);
  const month = Number(m[2]) - 1;
  if (month < 0 || month > 11 || day < 1 || day > 31) return undefined;

  const hhmm = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  const hour = hhmm ? Math.min(23, Number(hhmm[1])) : 0;
  const minute = hhmm ? Math.min(59, Number(hhmm[2])) : 0;

  const now = Date.now();
  let best: Date | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (let year = new Date(now).getUTCFullYear() - 1; year <= new Date(now).getUTCFullYear() + 1; year += 1) {
    const candidate = new Date(Date.UTC(year, month, day, hour, minute, 0, 0));
    if (Number.isNaN(candidate.getTime())) continue;
    const distance = Math.abs(candidate.getTime() - now);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    }
  }

  return best ? fromUtc(best) : undefined;
}

/**
 * FootyStats publishes kickoff as `27th September at 07:45pm` - an ordinal day,
 * a spelled-out month and a 12-hour clock, again with no year. The day and the
 * time are pulled apart first, then the year is chosen the same way as in
 * `parseTimeAndDayMonth`: whichever lands closest to today.
 */
export function parseTimeAndNamedDate(text: string): DateParts | undefined {
  const clean = text.replace(/\s+/g, " ").trim();

  const dateM = /(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})/.exec(clean);
  if (!dateM) return undefined;

  const month = MONTH_LOOKUP.get(dateM[2].toLowerCase());
  if (month === undefined) return undefined;
  const day = Number(dateM[1]);
  if (day < 1 || day > 31) return undefined;

  // "07:45pm" / "7:45 PM" / "07:45"; a missing meridiem means the site gave 24h.
  const timeM = /(\d{1,2}):(\d{2})\s*(am|pm)?/i.exec(clean);
  if (!timeM) return undefined;

  let hour = Number(timeM[1]);
  const minute = Number(timeM[2]);
  const meridiem = timeM[3]?.toLowerCase();
  if (meridiem === "pm" && hour < 12) hour += 12;
  if (meridiem === "am" && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return undefined;

  const now = Date.now();
  let best: Date | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let year = new Date(now).getUTCFullYear() - 1; year <= new Date(now).getUTCFullYear() + 1; year += 1) {
    const candidate = new Date(Date.UTC(year, month, day, hour, minute, 0, 0));
    if (Number.isNaN(candidate.getTime())) continue;
    const distance = Math.abs(candidate.getTime() - now);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    }
  }

  return best ? fromUtc(best) : undefined;
}
