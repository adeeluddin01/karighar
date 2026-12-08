import type { Lang } from "./i18n";

/* ============================================================
   Calendar maths for the date-of-birth picker.

   PORT NOTE (web): ported faithfully from the mobile app's
   src/lib/calendar.ts. Pure, so it can be tested.

   NO Intl, NO toLocaleDateString, NO date-fns locales — the mobile
   original spells every name out by hand (Hermes ships a trimmed ICU,
   and date-fns has no `ur` locale), and the web copy keeps the same
   tables so both lanes render identical month/weekday names.

   Monday-first, because the app's dates are day-first en-GB throughout
   ("28 Sep", not "Sep 28").
   ============================================================ */

/** Monday. Matches the day-first dates used everywhere else in the app. */
export const WEEK_STARTS_ON = 1;

/** Rows in a month grid. Six always, so the sheet never changes height. */
export const WEEK_ROWS = 6;

export const MONTHS_LONG: Record<Lang, readonly string[]> = {
  en: [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ],
  ur: [
    "جنوری", "فروری", "مارچ", "اپریل", "مئی", "جون",
    "جولائی", "اگست", "ستمبر", "اکتوبر", "نومبر", "دسمبر",
  ],
};

/** Monday-first, so index 0 is the grid's leading column. */
export const WEEKDAYS_MIN: Record<Lang, readonly string[]> = {
  en: ["M", "T", "W", "T", "F", "S", "S"],
  ur: ["پیر", "منگل", "بدھ", "جمعرات", "جمعہ", "ہفتہ", "اتوار"],
};

/** Zero-padded `YYYY-MM-DD`. `m0` is zero-based, like Date's. */
export function isoOf(year: number, m0: number, day: number): string {
  const y = String(year).padStart(4, "0");
  const m = String(m0 + 1).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Split an ISO date, or null when it is not a real calendar day.
 *
 * Rejects 2026-02-30 the same way dob.ts's ageFromDob does — by requiring
 * the value to round-trip through Date, since the constructor silently rolls
 * an impossible day over into the next month.
 */
export function partsOf(iso: string): { year: number; m0: number; day: number } | null {
  const m = ISO_RE.exec((iso ?? "").trim());
  if (!m) return null;
  const year = Number(m[1]);
  const m0 = Number(m[2]) - 1;
  const day = Number(m[3]);
  const d = new Date(year, m0, day);
  if (d.getFullYear() !== year || d.getMonth() !== m0 || d.getDate() !== day) {
    return null;
  }
  return { year, m0, day };
}

/** Days in a month, leap years included. Day 0 of the next month. */
export function daysInMonth(year: number, m0: number): number {
  return new Date(year, m0 + 1, 0).getDate();
}

/**
 * Six rows of seven ISO day strings, `null` for the leading and trailing
 * blanks.
 *
 * Always six rows even when five would do, so moving between months never
 * resizes the sheet and shifts the row under the user's finger.
 */
export function monthMatrix(year: number, m0: number): (string | null)[][] {
  // getDay() is Sunday-based; shift it so Monday is column 0.
  const firstDow = (new Date(year, m0, 1).getDay() + 6) % 7;
  const total = daysInMonth(year, m0);

  const cells: (string | null)[] = [];
  for (let i = 0; i < firstDow; i += 1) cells.push(null);
  for (let d = 1; d <= total; d += 1) cells.push(isoOf(year, m0, d));
  while (cells.length < WEEK_ROWS * 7) cells.push(null);

  const rows: (string | null)[][] = [];
  for (let r = 0; r < WEEK_ROWS; r += 1) rows.push(cells.slice(r * 7, r * 7 + 7));
  return rows;
}

/** Inclusive at both ends. String compare is safe: ISO dates sort lexically. */
export function isIsoInRange(iso: string, minIso: string, maxIso: string): boolean {
  return iso >= minIso && iso <= maxIso;
}

export function clampIso(iso: string, minIso: string, maxIso: string): string {
  if (iso < minIso) return minIso;
  if (iso > maxIso) return maxIso;
  return iso;
}

/**
 * Step the visible month, keeping the day where it can.
 *
 * Clamps the day to the target month's length rather than rolling over, so
 * stepping from 31 January lands on 28/29 February and not on 2 March. A
 * picker that silently skips a month is worse than one that moves the day.
 */
export function addMonthsIso(iso: string, n: number): string {
  const p = partsOf(iso);
  if (!p) return iso;
  const total = p.year * 12 + p.m0 + n;
  const year = Math.floor(total / 12);
  const m0 = ((total % 12) + 12) % 12;
  return isoOf(year, m0, Math.min(p.day, daysInMonth(year, m0)));
}

/**
 * Selectable years, NEWEST FIRST.
 *
 * Descending on purpose: a date of birth is 18 to 80 years back, so the
 * years people want are at the top of the sheet's scroll view and the
 * picker needs no scroll-to-index plumbing to be usable.
 */
export function yearRange(minIso: string, maxIso: string): number[] {
  const lo = partsOf(minIso)?.year;
  const hi = partsOf(maxIso)?.year;
  if (lo === undefined || hi === undefined || hi < lo) return [];
  const out: number[] = [];
  for (let y = hi; y >= lo; y -= 1) out.push(y);
  return out;
}

/** True when no day in this month falls inside the range. */
export function isMonthOutOfRange(
  year: number,
  m0: number,
  minIso: string,
  maxIso: string
): boolean {
  const first = isoOf(year, m0, 1);
  const last = isoOf(year, m0, daysInMonth(year, m0));
  return last < minIso || first > maxIso;
}

/** "15 June 1995" / "15 جون 1995" — day-first, like every date in the app. */
export function humanDate(iso: string, lang: Lang): string | null {
  const p = partsOf(iso);
  if (!p) return null;
  return `${p.day} ${MONTHS_LONG[lang][p.m0]} ${p.year}`;
}

/** "June 1995" — the calendar header. */
export function monthTitle(year: number, m0: number, lang: Lang): string {
  return `${MONTHS_LONG[lang][m0]} ${year}`;
}
