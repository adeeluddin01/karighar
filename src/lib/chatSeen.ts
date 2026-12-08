/* ============================================================
   "You have already read this thread", stored on the device.

   PORT NOTE (web): ported from mobile, where this is AsyncStorage.
   Here it is localStorage, under the same "kg-chat-seen:" prefix, and
   the functions keep their async signatures so callers read the same
   in both repos. localStorage is synchronous; the Promise is kept for
   parity, not because anything is awaited.

   WHY NOT A read_at COLUMN. There isn't one, and adding one means a
   migration plus a write on every thread open. A per-device marker
   buys the thing the inbox actually needs — a dot on the rows you have
   not looked at — for no schema change at all.

   WHAT THIS IS NOT: a read receipt. Nothing is sent to the other party
   and nothing in the UI claims they can see it. It is also per-device,
   so reading a thread on the phone leaves it unread on desktop. Both
   are acceptable for a dot; neither would be acceptable for a "seen"
   tick, so do not grow this into one — that wants the column.
   ============================================================ */

const PREFIX = "kg-chat-seen:";

const keyFor = (jobId: string) => `${PREFIX}${jobId}`;

/**
 * Record that the user has seen everything in this thread up to `iso`.
 *
 * Never moves the marker BACKWARDS. A stale `iso` captured before the
 * last couple of messages arrived would otherwise un-read a thread the
 * user had just finished reading.
 */
export async function markThreadSeen(jobId: string, iso: string): Promise<void> {
  if (!jobId || !iso) return;
  try {
    const current = localStorage.getItem(keyFor(jobId));
    if (current && current >= iso) return;
    localStorage.setItem(keyFor(jobId), iso);
  } catch {
    // Storage unavailable (private mode, quota). An unread dot that will
    // not clear is a far smaller problem than a thread that will not open.
  }
}

/**
 * Every thread's last-seen timestamp, keyed by job id.
 *
 * A failure returns an empty map, which renders everything as unread
 * rather than crashing the list.
 */
export async function loadSeenMap(
  jobIds: readonly string[]
): Promise<Record<string, string | undefined>> {
  const out: Record<string, string | undefined> = {};
  if (jobIds.length === 0) return out;
  try {
    for (const jobId of jobIds) {
      const value = localStorage.getItem(keyFor(jobId));
      if (value) out[jobId] = value;
    }
  } catch {
    return {};
  }
  return out;
}
