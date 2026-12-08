/* ============================================================
   PORT NOTE (web): ported from the mobile app's src/lib/retention.ts,
   which itself adopted this schedule from the website's supabase patch
   v39. Constants only — the deletion itself is server-side. Kept as its
   own module so chatGate.ts can reuse TERMINAL_JOB_STATUSES exactly as
   it does on mobile, instead of re-listing terminal statuses.

   Retention schedule (H8) — the app's data map, adopted from the
   website's supabase patch v39 (patch_v39_location_retention.sql).

   This file is documentation + constants only. Nothing here
   deletes anything: the deletion itself is server-side
   (the v39 trigger `jobs_clear_tracking_t` + the
   `run_retention_cleanup()` function, scheduled via pg_cron in the
   Supabase dashboard — a human task, out of scope for the app).
   The app's two obligations under v39 are:

   1. Tolerate rows disappearing — a `job_tracking` row or a chat
      message the server cleaned up must never crash a screen
      (readers already treat missing rows as "gone", never as an
      error to retry forever).
   2. Clear its own local caches on sign-out / deletion — see
      src/lib/localCache.ts, wired into useSession.signOut().

   Schedule (v39 header — policy, not physics; the owner can
   change the intervals in run_retention_cleanup()):
   ============================================================ */

/** Live tracking rows: deleted the moment the job ends (v39 trigger on jobs → completed/cancelled). */
export const TRACKING_DELETED_ON_JOB_END = true;
/** Backstop for tracking rows the trigger never saw: any row on a terminal job, or older than this, is deleted. */
export const TRACKING_BACKSTOP_DAYS = 90;

/** Chat messages: deleted 12 months after the job ends (jobs.updated_at is the end-time approximation). */
export const CHAT_RETENTION_MONTHS_AFTER_JOB_END = 12;

/**
 * Chat photos go with their message row — same bucket, same clock.
 *
 * NOT yet true in the database. patch_v45 adds the `chat-images` bucket,
 * but run_retention_cleanup() (web repo, v39) deletes `messages` rows and
 * knows nothing about storage objects, so today a deleted message leaves
 * its photo behind. Section 4 of patch_v45 spells out the fix. This
 * constant is the app-side statement of the intended policy, and the
 * reason it is `true` rather than absent: a retention claim that nothing
 * records is one nobody notices is unimplemented.
 */
export const CHAT_IMAGES_DELETED_WITH_MESSAGES = true;

/** Notifications: deleted 90 days after creation, read or unread. */
export const NOTIFICATION_RETENTION_DAYS = 90;

/**
 * Reviews: NEVER deleted by the retention job. Kept while the
 * account exists; anonymised (not deleted) when the account is
 * deleted (patch v38) — they are the rating record, and deleting
 * them would rewrite a provider's public rating.
 */
export const REVIEWS_DELETED_BY_RETENTION = false;

/**
 * Jobs / payments / provider_ledger / receipts: kept indefinitely.
 * They are the financial and accountability record (commission
 * owed, refunds, receipts under Sindh CPA s.19). Account deletion
 * anonymises them instead (patch v38).
 */
export const FINANCIAL_RECORDS_KEPT_INDEFINITELY = true;

/** Terminal job statuses, as v39 reads them (paid/rated follow completed; disputed can follow it too). */
export const TERMINAL_JOB_STATUSES = [
  "completed",
  "cancelled",
  "paid",
  "rated",
  "disputed",
] as const;

export type RetentionCategory =
  | "job_tracking"
  | "messages"
  | "notifications"
  | "reviews"
  | "jobs_payments_ledger_receipts";

/** Human-readable form of the schedule, for a settings/about surface if one ever needs it. */
export const RETENTION_SCHEDULE: { category: RetentionCategory; rule: string }[] = [
  {
    category: "job_tracking",
    rule: "Deleted when the job ends; any row on an ended job or older than 90 days is removed as a backstop.",
  },
  {
    category: "messages",
    rule: "Deleted 12 months after the job ends, with any photos they carry in the chat-images bucket.",
  },
  {
    category: "notifications",
    rule: "Deleted 90 days after creation.",
  },
  {
    category: "reviews",
    rule: "Never deleted by retention; anonymised when the account is deleted.",
  },
  {
    category: "jobs_payments_ledger_receipts",
    rule: "Kept indefinitely as the financial record; anonymised, not deleted, when the account is deleted.",
  },
];
