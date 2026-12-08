import { CHAT_RETENTION_MONTHS_AFTER_JOB_END, TERMINAL_JOB_STATUSES } from "./retention";
import type { Job, JobStatus } from "./types";

/* ============================================================
   Who may message whom, and until when.

   The rule: a thread exists only between the two people on one job — its
   customer and its assigned provider — and new messages stop when that job
   ends. A closed job keeps its contact card and its whole history; only the
   composer goes away.

   HALF OF THIS IS ALREADY SERVER-SIDE. The `msg_insert` policy on
   `messages` admits job participants only, which is why ProJobScreen does
   not even offer a chat button on an unclaimed job ("chat genuinely cannot
   work before the job is taken"). So the participant half is enforced in
   the database; what this module adds is the TERMINAL-job half and, more
   importantly, a UI that tells the truth about both instead of letting
   someone type a message that the server will refuse.

   Like dob.ts, this is a UX gate and not a security control — a crafted
   supabase-js call skips it. The optional `messages_job_open_t` trigger in
   patch_v45 is the server-side twin, and it is optional because it changes
   behaviour for the web app too.

   A new module rather than more of chatSafety.ts: that file is kept
   hand-diffable against the web app's copy, and this rule is ours.

   PORT NOTE (web): ported verbatim from mobile. The web now HAS the
   Messages inbox/thread this gate was written for, so the composer
   closes on terminal jobs here too — including in the in-job ChatSheet
   and the desktop JobChat panel, which previously let you type into a
   closed job and left the refusal to the server.
   ============================================================ */

/** Why the composer is not being shown, or null when it is. */
export type ChatGateReason =
  /** The job has no provider yet (`created` / `bidding`) — there is nobody to talk to. */
  | "no-peer"
  /** The viewer is on neither side of this job. */
  | "not-a-peer"
  /** The job is over. Read-only. */
  | "closed"
  | null;

export type ChatGate = {
  /** The other party's profile id, or null when there is not one. */
  peerId: string | null;
  canSend: boolean;
  reason: ChatGateReason;
};

type JobSides = Pick<Job, "customer_id" | "provider_id">;

/**
 * The other party on a job, from the viewer's side.
 *
 * Null when the job has no provider yet, and null for anyone who is not on
 * the job — a stranger has no peer here, rather than accidentally resolving
 * to the customer.
 */
export function chatPeerId(job: JobSides, meId: string): string | null {
  if (!job.provider_id) return null;
  if (meId === job.customer_id) return job.provider_id;
  if (meId === job.provider_id) return job.customer_id;
  return null;
}

/** True when this job's chat is over: no new messages, history intact. */
export function isChatClosed(status: JobStatus): boolean {
  // Reused, not re-listed: retention.ts owns which statuses are terminal,
  // and a second copy here would be one to forget to update.
  return (TERMINAL_JOB_STATUSES as readonly JobStatus[]).includes(status);
}

export function chatGate(
  job: JobSides & Pick<Job, "status">,
  meId: string
): ChatGate {
  const onThisJob = meId === job.customer_id || meId === job.provider_id;
  if (!onThisJob) return { peerId: null, canSend: false, reason: "not-a-peer" };

  const peerId = chatPeerId(job, meId);
  if (!peerId) return { peerId: null, canSend: false, reason: "no-peer" };

  if (isChatClosed(job.status)) return { peerId, canSend: false, reason: "closed" };

  return { peerId, canSend: true, reason: null };
}

/**
 * The sentence to show in place of the composer.
 *
 * Says why, not just that: "closed" names the retention window so the user
 * knows the history is not about to vanish, and the number comes from
 * retention.ts rather than being written out, so it cannot drift away from
 * the server's actual policy.
 */
export function chatBlockedMessage(reason: ChatGateReason): string | null {
  switch (reason) {
    case "no-peer":
      return "No pro is assigned yet. You'll be able to message as soon as one takes the job.";
    case "not-a-peer":
      return "This conversation is between the customer and the pro on this job.";
    case "closed":
      return `This job is closed, so the chat is read-only. Messages stay here for ${CHAT_RETENTION_MONTHS_AFTER_JOB_END} months.`;
    default:
      return null;
  }
}
