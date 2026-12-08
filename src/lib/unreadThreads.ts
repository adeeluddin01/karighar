import type { SupabaseClient } from "@supabase/supabase-js";

import { sanitizeMessageList } from "./chatSafety";
import { loadSeenMap } from "./chatSeen";
import { pickLatestPerJob, toThreads, unreadThreadCount, type ThreadPeer } from "./chatThreads";
import type { Job } from "./types";

/* ============================================================
   "Is anything unread?", for the dot on the Messages tab.

   PORT NOTE (web): ported from mobile. The tab bars here are TabBar
   (.kg screens) and BottomNav (provider/admin pages); both read this
   store through the seam in components/messagesTab.ts, so the count is
   still fetched once however many bars are mounted.

   A tiny shared store rather than a hook per consumer, for the reason
   notificationsStore spells out at length: the tab bar renders on every tab
   screen, so N components would otherwise mean N identical queries.

   DELIBERATELY NOT REALTIME, and deliberately throttled. postgres_changes
   takes a single `eq` filter, so watching a user's whole job list would mean
   one channel per job — see the note in MessagesScreen. This refreshes when
   something asks and the answer is stale enough to be worth re-asking, which
   in practice is on navigation. A dot that appears a few seconds late costs
   nothing; a socket per job costs battery on every screen.

   The fetch is injected so the decision logic above it stays testable
   without a database, which is the same split notificationsStore uses.
   ============================================================ */

/** How long an answer is considered good enough to reuse. */
export const UNREAD_TTL_MS = 20_000;

export type UnreadDeps = {
  fetchJobs: (userId: string) => Promise<Job[]>;
  fetchMessages: (jobIds: string[]) => Promise<unknown>;
  loadSeen: (jobIds: string[]) => Promise<Record<string, string | undefined>>;
};

type State = { userId: string | null; count: number; at: number };

let state: State = { userId: null, count: 0, at: 0 };
let inFlight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The current count. Zero for a signed-out user, and zero until asked. */
export function snapshot(): number {
  return state.count;
}

/** True when the cached answer is too old (or for a different user) to reuse. */
export function isStale(userId: string | null, now: number = Date.now()): boolean {
  if (userId !== state.userId) return true;
  return now - state.at >= UNREAD_TTL_MS;
}

/** Drops the cached count — on sign-out, and when a thread is read. */
export function invalidate(): void {
  state = { ...state, at: 0 };
}

export function reset(): void {
  state = { userId: null, count: 0, at: 0 };
  inFlight = null;
  emit();
}

/**
 * Recount, unless a fresh answer is already in hand.
 *
 * Concurrent callers share one request: the tab bar can easily ask from
 * several screens in the same frame.
 */
export async function refresh(
  userId: string | null,
  deps: UnreadDeps,
  opts: { force?: boolean; now?: number } = {}
): Promise<void> {
  const now = opts.now ?? Date.now();

  if (!userId) {
    if (state.count !== 0 || state.userId !== null) {
      state = { userId: null, count: 0, at: now };
      emit();
    }
    return;
  }

  if (!opts.force && !isStale(userId, now)) return;
  if (inFlight) return inFlight;

  inFlight = (async () => {
    try {
      const jobs = await deps.fetchJobs(userId);
      if (jobs.length === 0) {
        state = { userId, count: 0, at: now };
        return;
      }
      const jobIds = jobs.map((j) => j.id);
      const [rows, seen] = await Promise.all([
        deps.fetchMessages(jobIds),
        deps.loadSeen(jobIds),
      ]);
      const threads = toThreads({
        jobs,
        latest: pickLatestPerJob(sanitizeMessageList(rows)),
        // Names are irrelevant to a count, and fetching them would be a
        // third round trip for something nobody sees.
        profiles: new Map<string, ThreadPeer>(),
        meId: userId,
        seen,
      });
      state = { userId, count: unreadThreadCount(threads), at: now };
    } catch {
      /* Offline, or RLS said no. Keep the previous count but let it go
         stale, so the next ask retries rather than caching a failure. */
      state = { ...state, userId, at: 0 };
    } finally {
      inFlight = null;
      emit();
    }
  })();

  return inFlight;
}

/** Supabase-backed deps. Kept out of the store so the store stays testable. */
export function makeUnreadDeps(
  // PORT NOTE (web): typed as the real client; mobile takes a structural
  // { from } so its store test can pass a stub.
  supabase: SupabaseClient,
  jobCap = 60
): UnreadDeps {
  return {
    async fetchJobs(userId) {
      const { data } = await supabase
        .from("jobs")
        .select("id,title,status,customer_id,provider_id,updated_at")
        .not("provider_id", "is", null)
        .or(`customer_id.eq.${userId},provider_id.eq.${userId}`)
        .order("updated_at", { ascending: false })
        .limit(jobCap);
      return (data as Job[] | null) ?? [];
    },
    async fetchMessages(jobIds) {
      // select("*") so this keeps working before patch_v45 adds image_path.
      const { data } = await supabase
        .from("messages")
        .select("*")
        .in("job_id", jobIds)
        .order("created_at", { ascending: false });
      return data;
    },
    loadSeen: loadSeenMap,
  };
}
