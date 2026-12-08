import { describe, expect, it } from "vitest";
import {
  addMonthsIso,
  clampIso,
  daysInMonth,
  humanDate,
  isIsoInRange,
  isMonthOutOfRange,
  isoOf,
  monthMatrix,
  MONTHS_LONG,
  monthTitle,
  partsOf,
  WEEKDAYS_MIN,
  WEEK_ROWS,
  yearRange,
} from "./calendar";

describe("isoOf / partsOf", () => {
  it("zero-pads every part", () => {
    expect(isoOf(2026, 0, 5)).toBe("2026-01-05");
    expect(isoOf(900, 8, 9)).toBe("0900-09-09");
  });

  it("round-trips", () => {
    expect(partsOf(isoOf(1995, 5, 15))).toEqual({ year: 1995, m0: 5, day: 15 });
  });

  /* The Date constructor rolls 2026-02-30 over to 2026-03-02, so a regex
     alone would accept it. Same guard as ageFromDob in dob.ts. */
  it("rejects a day that is not a real calendar date", () => {
    expect(partsOf("2026-02-30")).toBeNull();
    expect(partsOf("2023-02-29")).toBeNull();
    expect(partsOf("2026-13-01")).toBeNull();
    expect(partsOf("1995-6-15")).toBeNull();
    expect(partsOf("")).toBeNull();
  });

  it("accepts a real leap day", () => {
    expect(partsOf("2024-02-29")).toEqual({ year: 2024, m0: 1, day: 29 });
  });
});

describe("daysInMonth", () => {
  it("knows the leap rule, including the century exceptions", () => {
    expect(daysInMonth(2024, 1)).toBe(29);
    expect(daysInMonth(2023, 1)).toBe(28);
    expect(daysInMonth(2000, 1)).toBe(29);
    expect(daysInMonth(1900, 1)).toBe(28);
    expect(daysInMonth(2026, 3)).toBe(30);
    expect(daysInMonth(2026, 0)).toBe(31);
  });
});

describe("monthMatrix", () => {
  it("is always six rows of seven, so the sheet never resizes", () => {
    for (const [y, m] of [[2024, 1], [2026, 10], [2023, 1], [1995, 5]] as const) {
      const rows = monthMatrix(y, m);
      expect(rows).toHaveLength(WEEK_ROWS);
      for (const row of rows) expect(row).toHaveLength(7);
    }
  });

  it("pads the lead-in so the 1st lands in its Monday-first column", () => {
    // 1 June 1995 was a Thursday -> column 3 with Monday at 0.
    const rows = monthMatrix(1995, 5);
    expect(rows[0]!.slice(0, 3)).toEqual([null, null, null]);
    expect(rows[0]![3]).toBe("1995-06-01");
  });

  /* The worst case for Monday-first padding: a month starting on Sunday
     needs six blank cells, which is what forces the sixth row. */
  it("handles a month that starts on a Sunday", () => {
    // 1 October 2023 was a Sunday.
    const rows = monthMatrix(2023, 9);
    expect(rows[0]!.slice(0, 6)).toEqual([null, null, null, null, null, null]);
    expect(rows[0]![6]).toBe("2023-10-01");
    expect(rows.flat().filter(Boolean)).toHaveLength(31);
  });

  it("emits every day of the month exactly once, and nothing else", () => {
    const days = monthMatrix(2024, 1).flat().filter(Boolean);
    expect(days).toHaveLength(29);
    expect(days[0]).toBe("2024-02-01");
    expect(days[28]).toBe("2024-02-29");
    expect(new Set(days).size).toBe(29);
  });

  it("emits only dates that parse back to the same month", () => {
    for (const iso of monthMatrix(2026, 10).flat()) {
      if (iso === null) continue;
      expect(partsOf(iso)).toMatchObject({ year: 2026, m0: 10 });
    }
  });
});

describe("range helpers", () => {
  it("is inclusive at both bounds", () => {
    expect(isIsoInRange("1900-01-02", "1900-01-02", "2026-11-29")).toBe(true);
    expect(isIsoInRange("2026-11-29", "1900-01-02", "2026-11-29")).toBe(true);
    expect(isIsoInRange("1900-01-01", "1900-01-02", "2026-11-29")).toBe(false);
    expect(isIsoInRange("2026-11-30", "1900-01-02", "2026-11-29")).toBe(false);
  });

  it("clamps to the nearer bound", () => {
    expect(clampIso("1850-01-01", "1900-01-02", "2026-11-29")).toBe("1900-01-02");
    expect(clampIso("2050-01-01", "1900-01-02", "2026-11-29")).toBe("2026-11-29");
    expect(clampIso("1995-06-15", "1900-01-02", "2026-11-29")).toBe("1995-06-15");
  });

  it("disables a month only when none of its days are reachable", () => {
    expect(isMonthOutOfRange(2026, 11, "1900-01-02", "2026-11-29")).toBe(true);
    // November 2026 is partly in range (the 29th), so it stays tappable.
    expect(isMonthOutOfRange(2026, 10, "1900-01-02", "2026-11-29")).toBe(false);
    expect(isMonthOutOfRange(1900, 0, "1900-01-02", "2026-11-29")).toBe(false);
    expect(isMonthOutOfRange(1899, 11, "1900-01-02", "2026-11-29")).toBe(true);
  });
});

describe("addMonthsIso", () => {
  it("steps across a year boundary in both directions", () => {
    expect(addMonthsIso("2026-12-15", 1)).toBe("2027-01-15");
    expect(addMonthsIso("2026-01-15", -1)).toBe("2025-12-15");
  });

  /* Rolling 31 Jan over to 2 Mar would make the picker SKIP February
     entirely, so the day is clamped to the target month instead. */
  it("clamps the day rather than skipping a short month", () => {
    expect(addMonthsIso("2024-01-31", 1)).toBe("2024-02-29");
    expect(addMonthsIso("2023-01-31", 1)).toBe("2023-02-28");
    expect(addMonthsIso("2026-03-31", -1)).toBe("2026-02-28");
  });

  it("leaves an unparseable value alone", () => {
    expect(addMonthsIso("nonsense", 1)).toBe("nonsense");
  });
});

describe("yearRange", () => {
  it("runs newest first, so the useful years are at the top of the sheet", () => {
    const years = yearRange("1900-01-02", "2026-11-29");
    expect(years[0]).toBe(2026);
    expect(years[years.length - 1]).toBe(1900);
    expect(years).toHaveLength(127);
    for (let i = 1; i < years.length; i += 1) {
      expect(years[i]!).toBeLessThan(years[i - 1]!);
    }
  });

  it("is empty when the bounds are inverted or unparseable", () => {
    expect(yearRange("2026-01-01", "1900-01-01")).toEqual([]);
    expect(yearRange("bad", "2026-01-01")).toEqual([]);
  });
});

describe("names", () => {
  it("has twelve months and seven weekdays in both languages", () => {
    for (const lang of ["en", "ur"] as const) {
      expect(MONTHS_LONG[lang]).toHaveLength(12);
      expect(WEEKDAYS_MIN[lang]).toHaveLength(7);
      for (const n of [...MONTHS_LONG[lang], ...WEEKDAYS_MIN[lang]]) {
        expect(n.trim().length).toBeGreaterThan(0);
      }
    }
  });
});

describe("humanDate / monthTitle", () => {
  it("is day-first, like every other date in the app", () => {
    expect(humanDate("1995-06-15", "en")).toBe("15 June 1995");
    expect(monthTitle(1995, 5, "en")).toBe("June 1995");
  });

  /* The guard against anyone reaching for toLocaleDateString: Hermes ships
     no ICU, so that call returns US-format English on Android whatever the
     locale. These exact strings can only come from MONTHS_LONG. */
  it("renders Urdu from the hand-written table, never from Intl", () => {
    expect(humanDate("1995-06-15", "ur")).toBe("15 جون 1995");
    expect(monthTitle(2026, 0, "ur")).toBe("جنوری 2026");
  });

  it("returns null for a value it cannot read, so the field shows its placeholder", () => {
    expect(humanDate("", "en")).toBeNull();
    expect(humanDate("1995-06", "en")).toBeNull();
    expect(humanDate("2023-02-29", "en")).toBeNull();
  });
});
