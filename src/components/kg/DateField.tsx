"use client";

import { useState } from "react";

import { humanDate } from "@/lib/calendar";
import { DOB_FLOOR, dobAnchor, dobInputMax } from "@/lib/dob";
import { useLanguage } from "@/lib/i18n";
import { clsx } from "@/lib/clsx";

import { CalendarSheet } from "./CalendarSheet";
import { KIcon, type KIconName } from "./icons";

/* ============================================================
   A date input that opens a calendar and is NEVER a text input —
   web port of the mobile app's DateField.

   WHY THERE IS NO <input> HERE (same reasoning as mobile): a text
   input is the only thing that can raise a keyboard / invite
   typed YYYY-MM-DD entry. Having none removes the failure mode
   outright. This is a real <button>, so assistive tech announces
   a button that opens a calendar, not a disabled edit box.

   PORT NOTE (web): styled to match the phone lane's `.in.flat`
   field, but with inline styles over the shared CSS vars so the
   same control also works on the desktop lane (desktop AuthForm,
   AuthGateModal, pro onboarding), where the phone-only .kg
   stylesheet does not apply. `flat` is kept for call-site parity
   with mobile; the web field is always the flat/bordered variant.

   Displays the human form ("15 June 1995"), emits the machine form
   ("1995-06-15") — the exact string saveDateOfBirth upserts and
   patch_v43's check constraints expect.
   ============================================================ */

export function DateField({
  value,
  onChange,
  placeholder,
  icon = "cal",
  flat,
  invalid,
  min = DOB_FLOOR,
  max,
  anchor,
  label,
  sheetTitle,
}: {
  /** `YYYY-MM-DD`, or empty for nothing chosen yet. */
  value: string;
  onChange: (iso: string) => void;
  placeholder?: string;
  icon?: KIconName;
  flat?: boolean;
  invalid?: boolean;
  min?: string;
  /** Defaults to today, via dobInputMax() — under-18 dates stay
      selectable on purpose; validateDob is the gate. */
  max?: string;
  /** Month to open on when empty. Defaults to the 18th birthday. */
  anchor?: string;
  /** What the control is, for a screen reader. */
  label?: string;
  sheetTitle?: string;
}) {
  const { lang } = useLanguage();
  const [open, setOpen] = useState(false);
  void flat;

  const shown = value ? humanDate(value, lang) : null;

  return (
    <>
      <button
        type="button"
        className={clsx("in", "flat")}
        onClick={() => setOpen(true)}
        aria-label={label ?? placeholder}
        aria-haspopup="dialog"
        aria-expanded={open}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          width: "100%",
          height: 48,
          padding: "0 16px",
          borderRadius: 16,
          background: "var(--card)",
          border: `1px solid ${invalid ? "var(--bad)" : "var(--line)"}`,
          color: "var(--mute)",
          cursor: "pointer",
          boxSizing: "border-box",
          textAlign: "start",
        }}
      >
        {icon ? <KIcon name={icon} /> : null}
        <span
          style={{
            flex: 1,
            minWidth: 0,
            font: "600 16px var(--f-body)",
            color: shown ? "var(--ink)" : "var(--mute)",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {shown ?? placeholder}
        </span>
        {/* The affordance. Without it this reads as a filled-in text field. */}
        <KIcon name="chev-d" />
      </button>

      {/* Mounted on demand, matching mobile. */}
      {open ? (
        <CalendarSheet
          value={value || null}
          onPick={onChange}
          onClose={() => setOpen(false)}
          min={min}
          max={max ?? dobInputMax()}
          anchor={anchor ?? dobAnchor()}
          title={sheetTitle ?? label ?? placeholder}
        />
      ) : null}
    </>
  );
}
