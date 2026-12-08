import { chatPeerId, isChatClosed } from "./chatGate";
import type { ChatMessageRow } from "./chatSafety";
import type { Job, JobStatus } from "./types";

/* ============================================================
   The Messages inbox: one row per job you share with someone.

   THERE IS NO `conversations` TABLE, and this does not add one. A thread is
   just a job that has both a customer and a provider on it, plus that job's
   newest message. Jobs are the existing grain of the whole app — the chat,
   the tracking, the reviews and the receipt are all keyed by job_id — so
   introducing a second identity for the same relationship would mean two
   things to keep in step for no new capability.

   The newest-message-per-job reduction happens HERE, on the client, rather
   than in a view or an RPC. The reason is not performance: the authoritative
   schema.sql lives in the companion web repo, so a mobile-authored view
   would be a divergence the web lane does not know about. A user's own job
   count is in the tens, and the alternative is a cross-repo migration for a
   list this size. If someone ever accumulates hundreds of jobs, a
   `distinct on (job_id)` RPC is the upgrade, and `pickLatestPerJob` is the
   seam it slots into.

   PORT NOTE (web): ported verbatim from mobile; the queries live in
   the messages views / unreadThreads deps, as on mobile.

   Pure, so it is testable: the queries live in the screen.
   ============================================================ */

export type ThreadPeer = {
  id: string;
  full_name: string | null;
  avatar_url: string | null;
  phone?: string | null;
};

export type ChatThread = {
  jobId: string;
  jobTitle: string;
  jobStatus: JobStatus;
  /** Updated whenever the job moves; the fallback sort key for an empty thread. */
  jobUpdatedAt: string;
  peerId: string;
  peer: ThreadPeer | null;
  /** Null when nobody has written anything yet. */
  lastText: string | null;
  lastHasImage: boolean;
  lastSenderId: string | null;
  lastAt: string | null;
  /** The job has ended: history stays, the composer does not. */
  closed: boolean;
  unread: boolean;
};

type JobLike = Pick<
  Job,
  "id" | "title" | "status" | "customer_id" | "provider_id" | "updated_at"
>;

/**
 * The newest message per job.
 *
 * Expects `rows` already ordered created_at DESCENDING, which is how the
 * query asks for them — so the first row seen for a job is its newest and
 * no comparison is needed. Ties go to whichever the server returned first,
 * which is stable for a single query.
 */
export function pickLatestPerJob(
  rows: readonly ChatMessageRow[]
): Map<string, ChatMessageRow> {
  const out = new Map<string, ChatMessageRow>();
  for (const row of rows) {
    if (!out.has(row.job_id)) out.set(row.job_id, row);
  }
  return out;
}

/**
 * Build the inbox.
 *
 * `seen` maps a job id to the ISO timestamp of the newest message the user
 * had already looked at — see localCache. A job with no resolvable peer is
 * dropped rather than shown as a thread with nobody in it.
 */
export function toThreads(args: {
  jobs: readonly JobLike[];
  latest: Map<string, ChatMessageRow>;
  profiles: Map<string, ThreadPeer>;
  meId: string;
  seen: Record<string, string | undefined>;
}): ChatThread[] {
  const { jobs, latest, profiles, meId, seen } = args;
  const out: ChatThread[] = [];

  for (const job of jobs) {
    const peerId = chatPeerId(job, meId);
    // No provider yet, or not my job at all. Either way there is no thread.
    if (!peerId) continue;

    const last = latest.get(job.id) ?? null;
    const lastAt = last?.created_at ?? null;
    const seenAt = seen[job.id];

    out.push({
      jobId: job.id,
      jobTitle: job.title,
      jobStatus: job.status,
      jobUpdatedAt: job.updated_at,
      peerId,
      peer: profiles.get(peerId) ?? null,
      lastText: last?.text ?? null,
      lastHasImage: !!last?.image_path,
      lastSenderId: last?.sender_id ?? null,
      lastAt,
      closed: isChatClosed(job.status),
      /* Only the PEER's messages can be unread. Your own message is always
         "read", and without that check sending one would mark its own
         thread unread until you reopened it. */
      unread: !!lastAt && last?.sender_id !== meId && (!seenAt || lastAt > seenAt),
    });
  }

  return sortThreads(out);
}

/**
 * Newest activity first.
 *
 * A thread with no messages yet still belongs in the list — the job exists
 * and either party may be about to write — so it sorts by the job's own
 * updated_at instead.
 */
export function sortThreads(threads: readonly ChatThread[]): ChatThread[] {
  return [...threads].sort((a, b) => {
    const ka = a.lastAt ?? a.jobUpdatedAt;
    const kb = b.lastAt ?? b.jobUpdatedAt;
    if (ka === kb) return a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0;
    return ka < kb ? 1 : -1;
  });
}

/** How many threads have something unread, for the tab's dot. */
export function unreadThreadCount(threads: readonly ChatThread[]): number {
  return threads.reduce((n, t) => (t.unread ? n + 1 : n), 0);
}

/**
 * The one line of preview under a thread's name.
 *
 * "Photo" rather than an emoji or an empty bubble, because an image-only
 * message has no text at all and a blank row reads as a bug. A photo with a
 * caption previews the caption, which is the more useful half.
 */
export function threadPreview(thread: ChatThread, meId: string): string {
  if (!thread.lastAt) return "No messages yet";
  const mine = thread.lastSenderId === meId;
  const body = thread.lastText?.trim()
    ? thread.lastText.trim()
    : thread.lastHasImage
      ? "Photo"
      : "";
  if (!body) return "No messages yet";
  return mine ? `You: ${body}` : body;
}
