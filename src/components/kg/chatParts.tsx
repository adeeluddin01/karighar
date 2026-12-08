"use client";

import { useEffect, useState } from "react";

import { Icon } from "@/components/Icon";
import type { ChatMessageRow } from "@/lib/chatSafety";
import { ratingHeadline, type PendingImage, type TimelineRating } from "@/lib/chatTimeline";
import { clsx } from "@/lib/clsx";

/* ============================================================
   The bubbles, shared by the full-screen thread, the in-job sheet and
   the desktop job panel.

   PORT NOTE (web): ported from mobile's src/components/kg/chatParts.tsx.
   They live here rather than in any one screen so a message cannot look
   like one thing in the sheet and another in the tab.

   Styling is Tailwind utilities over the shared CSS variables, not
   `.kg` classes: the desktop lane renders these same components inside
   AppShell, where the phone stylesheet (scoped to `.kg` below 768px)
   does not apply. The variables (--brand, --card-2, --ink, --mute) are
   defined globally and flip with the theme, so one set of classes
   serves both lanes.

   REPORTING IS AN EXPLICIT BUTTON here. Mobile long-presses a bubble;
   on the web that gesture is undiscoverable and fights text selection,
   so every peer message carries a small "Report" button instead. No
   edit/delete: chat is send-only by design.
   ============================================================ */

/** Widest a photo bubble gets. Tall enough to see, small enough to scroll past. */
const IMAGE_MAX = 220;

/** "28 Sep · 3:05 PM". PORT NOTE: Intl, where mobile hand-formats (Hermes has no ICU). */
export function messageStamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const day = d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const time = d.toLocaleTimeString("en-PK", { hour: "numeric", minute: "2-digit" });
  return `${day} · ${time}`;
}

/** "28 Sep" — the inbox row's date. */
export function shortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

function ReportButton({ onReport }: { onReport: () => void }) {
  return (
    <button
      type="button"
      onClick={onReport}
      aria-label="Report this message"
      className="mt-0.5 inline-flex items-center gap-1 self-start rounded-full px-2 py-1 text-[11px] font-bold text-[var(--mute)] hover:text-[var(--bad)]"
    >
      <Icon name="alert" size="sm" />
      Report
    </button>
  );
}

/* ---------- text ---------- */

export function TextBubble({
  message,
  mine,
  onReport,
}: {
  message: ChatMessageRow;
  mine: boolean;
  onReport?: () => void;
}) {
  return (
    <div className={clsx("flex max-w-[80%] flex-col", mine ? "self-end" : "self-start")}>
      <div
        className={clsx(
          "rounded-2xl px-3.5 py-2.5 text-sm leading-snug whitespace-pre-wrap break-words",
          mine
            ? "rounded-br-md bg-[var(--brand)] text-white"
            : "rounded-bl-md bg-[var(--card-2)] text-[var(--ink)]"
        )}
        aria-label={`${mine ? "You" : "Them"}, ${messageStamp(message.created_at)}: ${message.text ?? ""}`}
      >
        {message.text}
      </div>
      {onReport && <ReportButton onReport={onReport} />}
    </div>
  );
}

/* ---------- photo ---------- */

export function ImageBubble({
  message,
  mine,
  url,
  onReport,
}: {
  message: ChatMessageRow;
  mine: boolean;
  /** Signed, short-lived. Undefined while it resolves or if it failed. */
  url?: string;
  onReport?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);

  /* image_w/image_h let the bubble reserve the right box BEFORE the
     bytes arrive, so a thread of photos does not reflow as each one
     loads. A square is the fallback when the dimensions are missing. */
  const ratio = message.image_w && message.image_h ? message.image_w / message.image_h : 1;
  const caption = message.text?.trim();

  return (
    <div className={clsx("flex max-w-[80%] flex-col", mine ? "self-end" : "self-start")}>
      <div
        className={clsx(
          "overflow-hidden rounded-2xl",
          mine ? "rounded-br-md bg-[var(--brand)]" : "rounded-bl-md bg-[var(--card-2)]"
        )}
      >
        <button
          type="button"
          disabled={!url || failed}
          onClick={() => setOpen(true)}
          aria-label={`Photo from ${mine ? "you" : "them"}, ${messageStamp(message.created_at)}${
            caption ? `, captioned ${caption}` : ""
          }${url && !failed ? ". Opens the photo full screen" : ""}`}
          className="block w-full cursor-pointer disabled:cursor-default"
        >
          <span
            className="relative block"
            style={{ width: IMAGE_MAX, maxWidth: "100%", aspectRatio: String(ratio) }}
          >
            {url && !failed ? (
              // Plain <img>: a signed URL is short-lived and per-viewer,
              // so next/image's optimizer has nothing to cache.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={url}
                alt=""
                className="absolute inset-0 h-full w-full object-cover"
                onError={() => setFailed(true)}
              />
            ) : failed ? (
              /* A signed URL expires after an hour, so a thread left open
                 can reach this. Says so in place, rather than a broken box. */
              <span className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-[var(--card-2)] text-[var(--mute)]">
                <Icon name="alert" />
                <span className="text-xs">Photo unavailable</span>
              </span>
            ) : (
              <span className="absolute inset-0 animate-pulse bg-[var(--card-2)]" aria-hidden="true" />
            )}
          </span>
        </button>
        {caption && (
          <p
            className={clsx(
              "px-3.5 py-2 text-sm leading-snug whitespace-pre-wrap break-words",
              mine ? "text-white" : "text-[var(--ink)]"
            )}
          >
            {caption}
          </p>
        )}
      </div>
      {onReport && <ReportButton onReport={onReport} />}
      {open && url && <ImageViewer url={url} onClose={() => setOpen(false)} />}
    </div>
  );
}

/**
 * Full-screen photo.
 *
 * A local overlay rather than a route: a signed URL is not shareable,
 * so there is nothing to deep-link to, and this has to work from inside
 * ChatSheet — which is itself an overlay.
 */
export function ImageViewer({ url, onClose }: { url: string; onClose: () => void }) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-[rgba(6,10,9,0.96)]"
      role="dialog"
      aria-modal="true"
      aria-label="Photo"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt="" className="max-h-full max-w-full object-contain" />
      <button
        type="button"
        onClick={onClose}
        aria-label="Close photo"
        className="absolute top-4 right-4 grid h-11 w-11 place-items-center rounded-full bg-white/15 text-white"
      >
        <Icon name="x" />
      </button>
    </div>
  );
}

/** A photo mid-upload, or one whose upload failed. */
export function PendingBubble({
  pending,
  onRetry,
  onDrop,
}: {
  pending: PendingImage;
  onRetry: () => void;
  onDrop: () => void;
}) {
  const ratio = pending.width && pending.height ? pending.width / pending.height : 1;

  return (
    <div className="flex max-w-[80%] flex-col self-end">
      <div className="overflow-hidden rounded-2xl rounded-br-md bg-[var(--brand)]">
        <span
          className="relative block"
          style={{ width: IMAGE_MAX, maxWidth: "100%", aspectRatio: String(ratio) }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={pending.uri}
            alt=""
            className="absolute inset-0 h-full w-full object-cover opacity-55"
          />
        </span>
        {/* Retry and Remove in place, not a toast: a toast disappears and
            takes the only way back to the photo with it. */}
        {pending.state === "failed" ? (
          <div className="flex flex-wrap items-center gap-2 p-2.5 text-white">
            <span className="min-w-0 flex-1 text-xs">
              Didn&apos;t send{pending.error ? ` — ${pending.error}` : ""}
            </span>
            <button
              type="button"
              onClick={onRetry}
              aria-label="Retry sending photo"
              className="text-xs font-extrabold"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={onDrop}
              aria-label="Remove photo"
              className="text-xs font-extrabold opacity-80"
            >
              Remove
            </button>
          </div>
        ) : (
          <p className="p-2.5 text-xs text-white" aria-live="polite">
            Sending…
          </p>
        )}
      </div>
    </div>
  );
}

/* ---------- a rating, in the thread, at its own moment ---------- */

export function RatingCard({
  rating,
  peerName,
}: {
  rating: TimelineRating;
  peerName: string | null;
}) {
  return (
    /* A rating is not from either party TO the other in the bubble
       sense — it is a thing that happened to the job. Centred, so it
       reads as a marker in the timeline rather than someone's message. */
    <div className="flex max-w-[90%] flex-col items-center gap-1.5 self-center rounded-2xl bg-[var(--card-2)] px-4 py-3 text-center">
      <span className="text-xs font-bold text-[var(--mute)]">
        {ratingHeadline(rating, peerName)}
      </span>
      <span className="flex gap-0.5" aria-label={`${rating.rating} out of 5 stars`}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Icon
            key={n}
            name="star"
            size="sm"
            className={
              n <= rating.rating
                ? "fill-[var(--warn)] text-[var(--warn)]"
                : "text-[var(--line)]"
            }
          />
        ))}
      </span>
      {rating.comment && (
        <span className="text-xs text-[var(--ink)]">{rating.comment}</span>
      )}
      <span className="text-xs text-[var(--mute)]">{messageStamp(rating.created_at)}</span>
    </div>
  );
}

/** The day/time divider between bubbles. */
export function Stamp({ iso }: { iso: string }) {
  return (
    <div className="self-center py-0.5 text-xs text-[var(--mute)]">{messageStamp(iso)}</div>
  );
}
