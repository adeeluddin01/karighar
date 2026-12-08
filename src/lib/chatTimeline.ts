import type { ChatMessageRow } from "./chatSafety";

/* ============================================================
   Messages and reviews in one stream, in the order they happened.

   A rating is part of the conversation, not a separate record of it: the
   customer rates the pro, the pro rates the customer, and both belong at
   the point in the thread where they were given. Showing them anywhere else
   loses the thing that makes a rating legible — what had just been said.

   TWO TABLES, ONE DIRECTION EACH. `reviews` is customer -> provider (one
   per job; job_id is unique there) and `customer_reviews` is
   provider -> customer. Neither has a tags or tip column; BookingViewScreen
   folds those into `comment`, so `comment` renders verbatim.

   PORT NOTE (web): ported from mobile; only PendingImage gained the
   optional `error` above.

   Pure, and the sort is STABLE. An unstable comparator would let bubbles
   swap places between realtime re-renders, which looks like a bug even
   though no content changed.
   ============================================================ */

/** A row from `reviews` or `customer_reviews` — they share a shape. */
export type ReviewRow = {
  id: string;
  job_id: string;
  customer_id: string;
  provider_id: string;
  rating: number;
  comment: string | null;
  created_at: string;
};

export type TimelineRating = {
  id: string;
  /** "c2p" = customer rated the pro; "p2c" = pro rated the customer. */
  direction: "c2p" | "p2c";
  rating: number;
  comment: string | null;
  created_at: string;
  /** The viewer wrote this one. */
  byMe: boolean;
};

/** A photo the user has just picked, not yet a row in the database. */
export type PendingImage = {
  /** Local only, so a failed upload can be retried or dropped. */
  tempId: string;
  /** PORT NOTE (web): an object URL for the resized blob, not a file uri. */
  uri: string;
  width: number;
  height: number;
  state: "uploading" | "failed";
  /** PORT NOTE (web): why the upload failed, shown in the bubble. */
  error?: string;
};

export type TimelineItem =
  | { kind: "message"; at: string; key: string; message: ChatMessageRow }
  | { kind: "rating"; at: string; key: string; rating: TimelineRating }
  | { kind: "pending"; at: string; key: string; pending: PendingImage };

/** Order within one timestamp, so a tie is never resolved by luck. */
const KIND_ORDER = { message: 0, rating: 1, pending: 2 } as const;

/**
 * Turn the two review tables into one list, tagged with direction and
 * authorship.
 *
 * `byMe` is derived from which COLUMN names the author, never from
 * comparing the viewer to both ids and guessing: on `reviews` the author is
 * the customer, and on `customer_reviews` it is the provider.
 */
export function toTimelineRatings(args: {
  reviews: readonly ReviewRow[];
  customerReviews: readonly ReviewRow[];
  meId: string;
}): TimelineRating[] {
  const { reviews, customerReviews, meId } = args;
  return [
    ...reviews.map((r) => ({
      id: r.id,
      direction: "c2p" as const,
      rating: r.rating,
      comment: r.comment,
      created_at: r.created_at,
      byMe: r.customer_id === meId,
    })),
    ...customerReviews.map((r) => ({
      id: r.id,
      direction: "p2c" as const,
      rating: r.rating,
      comment: r.comment,
      created_at: r.created_at,
      byMe: r.provider_id === meId,
    })),
  ];
}

/**
 * The thread, oldest first.
 *
 * Pending uploads always land at the end regardless of their timestamp:
 * they are the thing the user just did, and a photo picked while scrolled
 * back through history still belongs at the bottom.
 */
export function buildTimeline(args: {
  messages: readonly ChatMessageRow[];
  ratings: readonly TimelineRating[];
  pending?: readonly PendingImage[];
}): TimelineItem[] {
  const { messages, ratings, pending = [] } = args;

  const items: TimelineItem[] = [
    ...messages.map(
      (m): TimelineItem => ({
        kind: "message",
        at: m.created_at,
        key: `m:${m.id}`,
        message: m,
      })
    ),
    ...ratings.map(
      (r): TimelineItem => ({
        kind: "rating",
        at: r.created_at,
        key: `r:${r.id}`,
        rating: r,
      })
    ),
  ];

  items.sort((a, b) => {
    if (a.at !== b.at) return a.at < b.at ? -1 : 1;
    if (a.kind !== b.kind) return KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });

  // Appended after the sort, so they cannot be ordered into the history.
  for (const p of pending) {
    items.push({ kind: "pending", at: "", key: `p:${p.tempId}`, pending: p });
  }

  return items;
}

/**
 * Who rated whom, in words.
 *
 * Built from the direction and authorship rather than from raw ids, so it
 * reads correctly to both parties without the caller working out which side
 * it is on.
 */
export function ratingHeadline(rating: TimelineRating, peerName: string | null): string {
  const them = peerName ?? (rating.direction === "c2p" ? "the pro" : "the customer");
  return rating.byMe ? `You rated ${them}` : `${them} rated you`;
}

/** The newest message timestamp in a thread, for the read marker. */
export function newestAt(messages: readonly ChatMessageRow[]): string | null {
  let newest: string | null = null;
  for (const m of messages) {
    if (newest === null || m.created_at > newest) newest = m.created_at;
  }
  return newest;
}
