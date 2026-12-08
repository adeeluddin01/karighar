import { describe, expect, it } from "vitest";
import {
  ageFromDob,
  dobAnchor,
  DOB_FLOOR,
  dobInputMax,
  formatDob,
  isAdultDob,
  MIN_SIGNUP_AGE,
  validateDob,
} from "./dob";

describe("ageFromDob", () => {
  it("computes whole years, respecting the birthday boundary", () => {
    // Born 2008-11-22: 17 the day before the 18th birthday, 18 on it.
    expect(ageFromDob("2008-11-22", new Date(2026, 10, 21))).toBe(17);
    expect(ageFromDob("2008-11-22", new Date(2026, 10, 22))).toBe(18);
    expect(ageFromDob("2000-01-15", new Date(2026, 10, 23))).toBe(26);
  });
  it("rejects non-dates, impossible days, and future dates", () => {
    expect(ageFromDob("")).toBeNull();
    expect(ageFromDob("05/01/2000")).toBeNull();
    expect(ageFromDob("2000-1-5")).toBeNull();
    expect(ageFromDob("2026-02-30")).toBeNull();
    expect(ageFromDob("2030-01-01", new Date(2026, 10, 23))).toBeNull();
    expect(ageFromDob("not-a-date")).toBeNull();
  });
});

describe("isAdultDob", () => {
  it("is true at 18 and false at 17", () => {
    expect(isAdultDob("2008-11-22", new Date(2026, 10, 22))).toBe(true);
    expect(isAdultDob("2008-11-23", new Date(2026, 10, 22))).toBe(false);
    expect(isAdultDob("garbage")).toBe(false);
  });
});

describe("validateDob", () => {
  it("accepts an adult date of birth", () => {
    expect(validateDob("2000-01-15", new Date(2026, 10, 23))).toEqual({ ok: true });
  });
  it("rejects an empty value with a clear message", () => {
    const r = validateDob("");
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/date of birth/i);
  });
  it("rejects an invalid date with a clear message", () => {
    const r = validateDob("2026-02-30");
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/valid date of birth/);
  });
  it("rejects under-18 with the rule and the age named", () => {
    const r = validateDob("2010-06-01", new Date(2026, 10, 23));
    expect(r.ok).toBe(false);
    expect(r.error).toBe("You must be 18 or older to create an account.");
  });
  it("rejects a future date", () => {
    expect(validateDob("2030-01-01", new Date(2026, 10, 23)).ok).toBe(false);
  });
});

describe("dobInputMax", () => {
  it("returns today as YYYY-MM-DD", () => {
    expect(dobInputMax(new Date(2026, 10, 23))).toBe("2026-11-23");
  });
});

describe("formatDob", () => {
  it("inserts the dashes as digits are typed", () => {
    expect(formatDob("1")).toBe("1");
    expect(formatDob("1995")).toBe("1995");
    expect(formatDob("19950")).toBe("1995-0");
    expect(formatDob("199506")).toBe("1995-06");
    expect(formatDob("1995061")).toBe("1995-06-1");
    expect(formatDob("19950615")).toBe("1995-06-15");
  });

  it("is idempotent, so re-typing over a formatted value is stable", () => {
    expect(formatDob("1995-06-15")).toBe("1995-06-15");
    expect(formatDob(formatDob("19950615"))).toBe("1995-06-15");
  });

  it("ignores characters that are not digits", () => {
    expect(formatDob("19/95/06/15")).toBe("1995-06-15");
    expect(formatDob("abc1995")).toBe("1995");
  });

  it("stops at eight digits so a long paste cannot overflow the field", () => {
    expect(formatDob("199506151234")).toBe("1995-06-15");
  });

  it("handles deletion back through a separator", () => {
    // User backspaces "1995-06-1" -> the trailing digit goes, not the dash.
    expect(formatDob("1995-06-")).toBe("1995-06");
    expect(formatDob("1995-0")).toBe("1995-0");
  });

  it("leaves an empty field empty", () => {
    expect(formatDob("")).toBe("");
  });
});

describe("DOB_FLOOR", () => {
  /* patch_v43's account_dob_sane check is `dob > '1900-01-01'` — strictly
     greater — so offering the 1st would mean a date the picker allows and
     the database refuses. */
  it("is the first day the database will actually accept", () => {
    expect(DOB_FLOOR).toBe("1900-01-02");
    expect(DOB_FLOOR > "1900-01-01").toBe(true);
  });

  it("is a real date an adult could have been born on", () => {
    expect(ageFromDob(DOB_FLOOR, new Date(2026, 10, 29))).toBe(126);
    expect(isAdultDob(DOB_FLOOR, new Date(2026, 10, 29))).toBe(true);
  });
});

describe("dobAnchor", () => {
  it("is exactly MIN_SIGNUP_AGE years before the reference date", () => {
    expect(dobAnchor(new Date(2026, 10, 29))).toBe("2008-11-29");
    expect(dobAnchor(new Date(2026, 0, 1))).toBe("2008-01-01");
  });

  /* The month the calendar opens on must itself be selectable, or the
     picker opens on a screen of greyed-out days. */
  it("lands on a date that is permitted, for any reference date", () => {
    for (const today of [
      new Date(2026, 10, 29),
      new Date(2026, 1, 28),
      new Date(2024, 1, 29),
      new Date(2025, 6, 4),
      new Date(2030, 11, 31),
    ]) {
      const anchor = dobAnchor(today);
      expect(ageFromDob(anchor, today)).toBe(MIN_SIGNUP_AGE);
      expect(isAdultDob(anchor, today)).toBe(true);
      expect(validateDob(anchor, today).ok).toBe(true);
      expect(anchor <= dobInputMax(today)).toBe(true);
    }
  });

  /* 29 February minus 18 years is not a date in a non-leap year, and the
     direction matters: 1 March 2006 is still 17 on 29 February 2024, so
     rolling FORWARD would open the calendar on a rejected date. */
  it("clamps a leap day back to the 28th, not forward into March", () => {
    expect(dobAnchor(new Date(2024, 1, 29))).toBe("2006-02-28");
    expect(ageFromDob("2006-02-28", new Date(2024, 1, 29))).toBe(MIN_SIGNUP_AGE);
    expect(ageFromDob("2006-03-01", new Date(2024, 1, 29))).toBe(MIN_SIGNUP_AGE - 1);
  });
});
