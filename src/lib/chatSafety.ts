// PORT NOTE (web): ported verbatim from mobile. chat_reports /
// chat_blocks may or may not exist on the live database yet — callers
// must surface the insert error honestly and never fake success.
//
// In-chat report / block helpers (M4, patch_v44). Pure and testable.
//
// Tables (patch_v44):
//   * chat_reports — reporter_id, job_id, message_id (null = report the user
//     on the job, not one message), reported_user_id, reason, detail.
//   * chat_blocks  — blocker_id, blocked_id, job_id (null = global block).
//
// Enforcement is server-side: the chat_block_guard trigger refuses a
// blocked sender's message insert no matter which client sends it. This
// module only builds the rows and decides what the local UI shows.
//
// No edit/delete for messages: chat is send-only. That is a deliberate
// scope decision, not a missing helper — see ChatSheet. patch_v45 adds
// image messages, and they follow the same rule: there is no client policy
// to update or delete a stored object either.

export type ChatMessageRow = {
  id: string;
  job_id: string;
  sender_id: string;
  /** NULL on an image-only message (patch_v45). Was NOT NULL before that. */
  text: string | null;
  /** Object key in the private `chat-images` bucket: `<job_id>/<file>.jpg`. */
  image_path: string | null;
  /** Intrinsic size, so a bubble can reserve the right box before the
   *  image loads. Null on a text message, and null rather than a guess when
   *  the stored value is unreadable. */
  image_w: number | null;
  image_h: number | null;
  created_at: string;
};

export type ChatBlockRow = {
  id?: string;
  blocker_id: string;
  blocked_id: string;
  /** Null = global block (every job with this person). */
  job_id: string | null;
  created_at?: string;
};

export type ChatReportRow = {
  reporter_id: string;
  job_id: string;
  /** Null = report the user on this job, not one message. */
  message_id: string | null;
  reported_user_id: string;
  reason: string;
  detail: string | null;
};

/** Reasons offered for reporting a chat message or user. */
export const CHAT_REPORT_REASONS = [
  "Abusive or threatening",
  "Harassment",
  "Spam or scam",
  "Inappropriate content",
  "Other",
] as const;

export type ChatReportReason = (typeof CHAT_REPORT_REASONS)[number];

/**
 * Build the chat_reports row for an in-chat report. Returns an error
 * string instead of a row when the report cannot be filed (no reason, or
 * reporting yourself). A report from chat always carries the job_id.
 */
export function buildChatReport(input: {
  reporterId: string;
  jobId: string;
  /** Null when reporting the user from the chat header rather than a message. */
  messageId: string | null;
  reportedUserId: string;
  reason: string;
  detail?: string;
}): { row: ChatReportRow; error: null } | { row: null; error: string } {
  if (!input.reason.trim()) return { row: null, error: "Pick a reason for the report." };
  if (input.reporterId === input.reportedUserId) {
    return { row: null, error: "You can't report yourself." };
  }
  return {
    row: {
      reporter_id: input.reporterId,
      job_id: input.jobId,
      message_id: input.messageId,
      reported_user_id: input.reportedUserId,
      reason: input.reason.trim(),
      detail: input.detail?.trim() ? input.detail.trim() : null,
    },
    error: null,
  };
}

/**
 * Build the chat_blocks row for a job-scoped block. A global block is the
 * same row with jobId null. Returns an error string when blocking yourself.
 */
export function buildChatBlock(input: {
  blockerId: string;
  blockedId: string;
  /** Null = block everywhere, not just on this job. */
  jobId: string | null;
}): { row: ChatBlockRow; error: null } | { row: null; error: string } {
  if (input.blockerId === input.blockedId) {
    return { row: null, error: "You can't block yourself." };
  }
  return {
    row: { blocker_id: input.blockerId, blocked_id: input.blockedId, job_id: input.jobId },
    error: null,
  };
}

/** True when `meId` has blocked `peerId` on this job or globally. */
export function isPeerBlocked(
  blocks: ChatBlockRow[],
  meId: string,
  peerId: string,
  jobId: string
): boolean {
  return blocks.some(
    (b) =>
      b.blocker_id === meId &&
      b.blocked_id === peerId &&
      (b.job_id === null || b.job_id === jobId)
  );
}

/**
 * The messages to render: a blocked peer's messages are hidden locally.
 * The blocker's own messages are never hidden.
 */
export function visibleMessages(
  messages: ChatMessageRow[],
  blockedPeerIds: string[]
): ChatMessageRow[] {
  if (blockedPeerIds.length === 0) return messages;
  const hidden = new Set(blockedPeerIds);
  return messages.filter((m) => !hidden.has(m.sender_id));
}

/** A string if it is one and has content, else null. */
function text0(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

/** A finite number if it is one, else null — never NaN, never a string. */
function num0(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Defensive row check (H8): a message row the retention job deleted, or a
 * realtime payload that arrives half-formed, must never crash the sheet.
 * Returns the row when it has everything the bubble needs, null otherwise.
 *
 * "Everything the bubble needs" changed with patch_v45. A message now
 * carries text OR an image, so `text` alone is no longer required — but
 * one of the two still is, because a row with neither draws nothing and
 * the messages_has_content constraint says it cannot exist. A non-string
 * `text` (rather than a missing one) is still a malformed row and still
 * dropped; a bad image_w only costs the bubble its aspect ratio, so that
 * degrades to null instead of discarding a real message.
 */
export function sanitizeMessageRow(row: unknown): ChatMessageRow | null {
  if (row == null || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  if (
    typeof r.id !== "string" ||
    typeof r.job_id !== "string" ||
    typeof r.sender_id !== "string" ||
    typeof r.created_at !== "string"
  ) {
    return null;
  }
  // Present but of the wrong type is corruption, not absence.
  if (r.text != null && typeof r.text !== "string") return null;
  if (r.image_path != null && typeof r.image_path !== "string") return null;

  const text = text0(r.text);
  const imagePath = text0(r.image_path);
  // Nothing to render.
  if (text === null && imagePath === null) return null;

  return {
    id: r.id,
    job_id: r.job_id,
    sender_id: r.sender_id,
    text,
    image_path: imagePath,
    image_w: num0(r.image_w),
    image_h: num0(r.image_h),
    created_at: r.created_at,
  };
}

/** True when this message carries a photo. */
export function messageHasImage(m: ChatMessageRow): boolean {
  return !!m.image_path;
}

/** Defensive list check: a non-array payload (or null) becomes an empty list. */
export function sanitizeMessageList(data: unknown): ChatMessageRow[] {
  if (!Array.isArray(data)) return [];
  const out: ChatMessageRow[] = [];
  for (const row of data) {
    const m = sanitizeMessageRow(row);
    if (m) out.push(m);
  }
  return out;
}
