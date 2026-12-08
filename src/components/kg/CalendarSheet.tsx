"use client";

import { useEffect, useState } from "react";

import {
  addMonthsIso,
  humanDate,
  isIsoInRange,
  isMonthOutOfRange,
  isoOf,
  monthMatrix,
  MONTHS_LONG,
  monthTitle,
  partsOf,
  WEEKDAYS_MIN,
  yearRange,
} from "@/lib/calendar";
import { useLanguage } from "@/lib/i18n";
import { KIcon } from "./icons";

/* ============================================================
   The calendar, as a bottom sheet — web port of the mobile
   app's CalendarSheet.

   PORT NOTE (web): React Native <Sheet>/Pressable become a fixed
   overlay + real <button>s. Styling is inline styles over the
   shared CSS vars (--card, --ink, --brand …) rather than .kg
   classes, because this control is also used on the desktop lane
   (desktop AuthForm, AuthGateModal, pro onboarding) where the
   phone-only .kg stylesheet does not apply. The vars are defined
   in globals.css for both lanes and both themes.

   Three modes, because a date of birth is 18 to 80 years back and a
   month-at-a-time calendar is hundreds of taps away from 1975.
   Tapping the title walks days -> months -> years, and the year
   list runs newest-first so the useful end is already at the top.

   RTL: the header is a plain flex row in source order
   [prev, title, next]; dir="rtl" flips the row and the .kg chevron
   mirroring in karighar-mobile.css flips the glyphs on the phone
   lane. Do not add row-reverse or swap the icon names.
   ============================================================ */

type Mode = "days" | "months" | "years";

const chipStyle = (selected: boolean, disabled: boolean): React.CSSProperties => ({
  width: "100%",
  padding: "12px 4px",
  border: 0,
  borderRadius: "var(--r-sm)",
  background: selected ? "var(--brand)" : "var(--card-2)",
  color: selected ? "#fff" : disabled ? "var(--mute)" : "var(--ink)",
  font: "700 13px var(--f-body)",
  cursor: disabled ? "not-allowed" : "pointer",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
});

export function CalendarSheet({
  value,
  onPick,
  onClose,
  min,
  max,
  anchor,
  title,
}: {
  /** The selected day as `YYYY-MM-DD`, or nothing chosen yet. */
  value?: string | null;
  /** Commits the choice. One tap, no confirm step. */
  onPick: (iso: string) => void;
  onClose: () => void;
  min: string;
  max: string;
  /** Which month to open on when `value` is empty. */
  anchor: string;
  title?: string;
}) {
  const { lang } = useLanguage();

  /* Open on the selection if there is one, else on the anchor — never on
     today, which for a date of birth is the least useful month there is.
     `max` is the last resort and always parses, so this cannot be null. */
  const start = partsOf(value ?? "") ?? partsOf(anchor) ?? partsOf(max)!;
  const [view, setView] = useState({ year: start.year, m0: start.m0 });
  const [mode, setMode] = useState<Mode>("days");

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const now = new Date();
  const todayIso = isoOf(now.getFullYear(), now.getMonth(), now.getDate());

  const monthAfter = (n: number) =>
    partsOf(addMonthsIso(isoOf(view.year, view.m0, 1), n));

  // A step is pointless when every day of the target month is out of bounds.
  const canStep = (n: number) => {
    const next = monthAfter(n);
    return !!next && !isMonthOutOfRange(next.year, next.m0, min, max);
  };

  const step = (n: number) => {
    const next = monthAfter(n);
    if (next) setView({ year: next.year, m0: next.m0 });
  };

  const pick = (iso: string) => {
    onPick(iso);
    onClose();
  };

  const navBtn = (disabled: boolean): React.CSSProperties => ({
    width: 44,
    height: 44,
    borderRadius: "50%",
    display: "inline-grid",
    placeItems: "center",
    background: "var(--card-2)",
    color: disabled ? "var(--mute)" : "var(--ink)",
    border: 0,
    cursor: disabled ? "not-allowed" : "pointer",
    flex: "none",
    padding: 0,
  });

  const days = (
    <>
      <div style={{ display: "flex" }} aria-hidden="true">
        {WEEKDAYS_MIN[lang].map((d, i) => (
          <div
            key={i}
            style={{
              width: "14.2857%",
              textAlign: "center",
              padding: "6px 0",
              font: "700 11px var(--f-body)",
              color: "var(--mute)",
            }}
          >
            {d}
          </div>
        ))}
      </div>

      <div style={{ display: "flex", flexWrap: "wrap" }} role="grid">
        {monthMatrix(view.year, view.m0)
          .flat()
          .map((iso, i) => {
            if (iso === null)
              return <div key={`blank-${i}`} style={{ width: "14.2857%", aspectRatio: "1", padding: 2, boxSizing: "border-box" }} />;
            const parts = partsOf(iso)!;
            const selected = iso === value;
            const allowed = isIsoInRange(iso, min, max);
            return (
              <div key={iso} style={{ width: "14.2857%", aspectRatio: "1", padding: 2, boxSizing: "border-box" }}>
                <button
                  type="button"
                  onClick={() => pick(iso)}
                  disabled={!allowed}
                  aria-label={humanDate(iso, lang) ?? iso}
                  aria-pressed={selected}
                  style={{
                    width: "100%",
                    height: "100%",
                    display: "grid",
                    placeItems: "center",
                    borderRadius: "999px",
                    border:
                      !selected && iso === todayIso
                        ? "1px solid var(--brand-2)"
                        : "1px solid transparent",
                    background: selected ? "var(--brand)" : "transparent",
                    /* Out of range is a muted colour, not reduced opacity,
                       matching the mobile original's contrast reasoning. */
                    color: selected ? "#fff" : allowed ? "var(--ink)" : "var(--mute)",
                    font: "600 14px var(--f-body)",
                    cursor: allowed ? "pointer" : "not-allowed",
                    padding: 0,
                  }}
                >
                  {parts.day}
                </button>
              </div>
            );
          })}
      </div>
    </>
  );

  const months = (
    <div style={{ display: "flex", flexWrap: "wrap" }}>
      {MONTHS_LONG[lang].map((name, m0) => {
        const out = isMonthOutOfRange(view.year, m0, min, max);
        const selected = m0 === view.m0;
        return (
          <div key={m0} style={{ width: "33.3333%", padding: 4, boxSizing: "border-box" }}>
            <button
              type="button"
              onClick={() => {
                setView({ year: view.year, m0 });
                setMode("days");
              }}
              disabled={out}
              aria-label={`${name} ${view.year}`}
              aria-pressed={selected}
              style={chipStyle(selected, out)}
            >
              {name}
            </button>
          </div>
        );
      })}
    </div>
  );

  const years = (
    <div style={{ display: "flex", flexWrap: "wrap", maxHeight: "46vh", overflowY: "auto" }}>
      {yearRange(min, max).map((y) => {
        const selected = y === view.year;
        return (
          <div key={y} style={{ width: "25%", padding: 4, boxSizing: "border-box" }}>
            <button
              type="button"
              onClick={() => {
                // Keep the month where it is, unless that month has no
                // selectable day in the year just chosen.
                const m0 = isMonthOutOfRange(y, view.m0, min, max) ? 0 : view.m0;
                setView({ year: y, m0 });
                setMode("months");
              }}
              aria-label={String(y)}
              aria-pressed={selected}
              style={chipStyle(selected, false)}
            >
              {y}
            </button>
          </div>
        );
      })}
    </div>
  );

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 70,
        background: "rgba(20, 32, 27, 0.45)",
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "center",
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title ?? "Pick a date"}
        style={{
          background: "var(--card)",
          color: "var(--ink)",
          borderRadius: "28px 28px 0 0",
          width: "100%",
          maxWidth: 440,
          maxHeight: "88dvh",
          overflowY: "auto",
          padding: "14px 18px calc(18px + env(safe-area-inset-bottom, 0px))",
          display: "flex",
          flexDirection: "column",
          gap: 12,
          boxSizing: "border-box",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <h2 style={{ margin: 0, font: "800 18px var(--f-display)" }}>
            {/* TODO i18n: no auth.dob keys in web i18n yet. */}
            {title ?? "Pick a date"}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" style={navBtn(false)}>
            <KIcon name="x" />
          </button>
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          {/* Stepping is a day-grid action; in the month and year grids the
              title itself is the navigation, so the chevrons stand down. */}
          <button
            type="button"
            aria-label="Previous month"
            onClick={() => step(-1)}
            disabled={mode !== "days" || !canStep(-1)}
            style={navBtn(mode !== "days" || !canStep(-1))}
          >
            <KIcon name="chev-l" />
          </button>
          <button
            type="button"
            onClick={() =>
              setMode(mode === "days" ? "months" : mode === "months" ? "years" : "days")
            }
            aria-label={`${monthTitle(view.year, view.m0, lang)}. Change month or year`}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "8px 12px",
              border: 0,
              borderRadius: "999px",
              background: "var(--card-2)",
              color: "var(--ink)",
              font: "800 14px var(--f-body)",
              cursor: "pointer",
            }}
          >
            {mode === "years" ? String(view.year) : monthTitle(view.year, view.m0, lang)}
            <KIcon name="chev-d" xs />
          </button>
          <button
            type="button"
            aria-label="Next month"
            onClick={() => step(1)}
            disabled={mode !== "days" || !canStep(1)}
            style={navBtn(mode !== "days" || !canStep(1))}
          >
            <KIcon name="chev-r" />
          </button>
        </div>

        {mode === "days" ? days : mode === "months" ? months : years}
      </div>
    </div>
  );
}
