// 18+ age gate (compliance H2): contracts with under-18s are void, and
// this marketplace arranges in-home visits between strangers, so signup is
// 18+ for customers and providers alike.
//
// PORT NOTE (web): ported faithfully from the mobile app's src/lib/dob.ts
// (same calendar logic, same messages). Signatures:
//   validateDob(dob) -> { ok, error? }
//   isAdultDob(dob)  -> boolean
//   ageFromDob(dob)  -> number | null
//
// Pure and testable on purpose. This is a UX gate, not a security control —
// a crafted supabase-js call skips it. The database half is patch_v43
// (`account_dob`, owner/admin only, written via the `handle_new_user()`
// trigger from signup metadata and via saveDateOfBirth in authActions).

/** The minimum age to create a Karighar account. */
export const MIN_SIGNUP_AGE = 18;

/** Strict YYYY-MM-DD, so "2000-1-5" and "05/01/2000" never slip through. */
const DOB_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Whole years between a date of birth and a reference date, or null when
 * the value is not a real calendar date (including 2026-02-30, which the
 * regex alone would accept) or is in the future.
 *
 * `today` is injectable so the birthday boundary is testable without
 * waiting a year: someone born 2008-11-22 is 17 on 2026-11-21 and 18
 * on 2026-11-22.
 */
export function ageFromDob(dob: string, today: Date = new Date()): number | null {
  const m = DOB_RE.exec((dob ?? "").trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const born = new Date(year, month - 1, day);
  // The Date constructor rolls 2026-02-30 over to 2026-03-02 — reject
  // anything that doesn't round-trip to the same calendar day.
  if (
    born.getFullYear() !== year ||
    born.getMonth() !== month - 1 ||
    born.getDate() !== day
  ) {
    return null;
  }
  // Compare calendar dates, not timestamps: a birthday is a day, and
  // the time of day the check runs must not move it.
  const ref = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (born > ref) return null;
  let age = ref.getFullYear() - year;
  if (
    ref.getMonth() < month - 1 ||
    (ref.getMonth() === month - 1 && ref.getDate() < day)
  ) {
    age -= 1;
  }
  return age;
}

/** True when the date of birth belongs to someone 18 or older. */
export function isAdultDob(dob: string, today: Date = new Date()): boolean {
  const age = ageFromDob(dob, today);
  return age !== null && age >= MIN_SIGNUP_AGE;
}

/**
 * Why this date of birth can't be used to sign up, or `{ ok: true }` if
 * it can. A sentence to show the user, not a code. The under-18 message
 * names the rule and the age, so the person knows exactly what to fix
 * (wait, or check the date they typed) rather than getting a bare
 * "invalid".
 */
export function validateDob(
  dob: string,
  today: Date = new Date()
): { ok: boolean; error?: string } {
  const value = (dob ?? "").trim();
  if (!value) return { ok: false, error: "Enter your date of birth." };
  const age = ageFromDob(value, today);
  if (age === null) {
    return { ok: false, error: "Enter a valid date of birth, e.g. 2000-01-15." };
  }
  if (age < MIN_SIGNUP_AGE) {
    return {
      ok: false,
      error: `You must be ${MIN_SIGNUP_AGE} or older to create an account.`,
    };
  }
  return { ok: true };
}

/**
 * The earliest date the picker offers.
 *
 * patch_v43's `account_dob_sane` check is `dob > '1900-01-01'` — STRICTLY
 * greater — so the 2nd is the first day the database will accept. Offering
 * the 1st would mean a date the picker allows and the server refuses.
 */
export const DOB_FLOOR = "1900-01-02";

/**
 * The month the calendar should OPEN on: exactly MIN_SIGNUP_AGE years ago.
 *
 * Deliberately not `dobInputMax()`. A picker that opens on today puts the
 * common case — someone born thirty years back — hundreds of taps of
 * "previous month" away. Opening on the youngest permitted birthday puts
 * every legitimate answer within a year or two of the first screen, and the
 * year grid covers the rest.
 */
export function dobAnchor(today: Date = new Date()): string {
  const year = today.getFullYear() - MIN_SIGNUP_AGE;
  const m0 = today.getMonth();
  /* 29 February minus 18 years is not a date in a non-leap year, so the day
     has to go somewhere. Clamp it DOWN to the 28th rather than letting Date
     roll it forward to 1 March: someone born 1 March 2006 is still 17 on
     29 February 2024, so rolling forward would open the calendar on a date
     the 18+ gate then refuses. The 28th is exactly 18. */
  const lastOfMonth = new Date(year, m0 + 1, 0).getDate();
  const day = Math.min(today.getDate(), lastOfMonth);
  return `${year}-${String(m0 + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * The latest date a date-of-birth picker should offer: today.
 *
 * Today, NOT "eighteen years ago". An under-18 date stays selectable on
 * purpose: a day that is merely greyed out teaches nothing, whereas picking
 * it and being told "You must be 18 or older to create an account." names
 * the rule. validateDob is still the gate — see its message above.
 */
export function dobInputMax(today: Date = new Date()): string {
  const y = today.getFullYear();
  const m = String(today.getMonth() + 1).padStart(2, "0");
  const d = String(today.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Formats digits as the user types them into YYYY-MM-DD.
 *
 * Same shape as `formatCnic` in validate.ts: strip everything that is not a
 * digit, then re-insert the separators. Typing "19950615" becomes
 * "1995-06-15" without the user ever reaching for the dash, and pasting an
 * already-formatted date is idempotent because the dashes are stripped first.
 *
 * Deliberately does no validation — a half-typed "199" is a perfectly normal
 * intermediate state. `validateDob` judges the finished value.
 *
 * PORT NOTE (web): not called anywhere — every date-of-birth input uses
 * the calendar in <DateField>, which emits YYYY-MM-DD directly and is
 * never a text input. Kept for parity with the mobile copy of this file,
 * so the next hand-diff between the two stays clean.
 */
export function formatDob(input: string): string {
  const d = (input || "").replace(/\D/g, "").slice(0, 8);
  if (d.length <= 4) return d;
  if (d.length <= 6) return `${d.slice(0, 4)}-${d.slice(4)}`;
  return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;
}
