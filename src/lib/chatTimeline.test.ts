import { describe, expect, it } from "vitest";

import type { ChatMessageRow } from "./chatSafety";
import {
  buildTimeline,
  newestAt,
  ratingHeadline,
  toTimelineRatings,
  type PendingImage,
  type ReviewRow,
  type TimelineRating,
} from "./chatTimeline";

const CUST = "cust-1";
const PRO = "pro-1";

const msg = (id: string, at: string, over: Partial<ChatMessageRow> = {}): ChatMessageRow => ({
  id,
  job_id: "j1",
  sender_id: CUST,
  text: "hi",
  image_path: null,
  image_w: null,
  image_h: null,
  created_at: at,
  ...over,
});

const review = (id: string, at: string, over: Partial<ReviewRow> = {}): ReviewRow => ({
  id,
  job_id: "j1",
  customer_id: CUST,
  provider_id: PRO,
  rating: 5,
  comment: null,
  created_at: at,
  ...over,
});

describe("toTimelineRatings", () => {
  /* Authorship comes from WHICH COLUMN names the author, not from matching
     the viewer against both ids: on `reviews` the author is the customer,
     on `customer_reviews` it is the provider. Both ids appear on both rows,
     so guessing would get one of the two directions wrong. */
  it("tags direction and authorship per table", () => {
    const out = toTimelineRatings({
      reviews: [review("r1", "2026-11-20T10:00:00Z")],
      customerReviews: [review("c1", "2026-11-20T11:00:00Z")],
      meId: CUST,
    });
    expect(out).toEqual([
      expect.objectContaining({ id: "r1", direction: "c2p", byMe: true }),
      expect.objectContaining({ id: "c1", direction: "p2c", byMe: false }),
    ]);
  });

  it("flips authorship for the other party, same rows", () => {
    const out = toTimelineRatings({
      reviews: [review("r1", "2026-11-20T10:00:00Z")],
      customerReviews: [review("c1", "2026-11-20T11:00:00Z")],
      meId: PRO,
    });
    expect(out[0]).toMatchObject({ direction: "c2p", byMe: false });
    expect(out[1]).toMatchObject({ direction: "p2c", byMe: true });
  });

  it("carries the rating and comment through verbatim", () => {
    const out = toTimelineRatings({
      reviews: [review("r1", "2026-11-20T10:00:00Z", { rating: 4, comment: "On time · Polite" })],
      customerReviews: [],
      meId: CUST,
    });
    expect(out[0]).toMatchObject({ rating: 4, comment: "On time · Polite" });
  });

  it("is empty when neither party has rated", () => {
    expect(toTimelineRatings({ reviews: [], customerReviews: [], meId: CUST })).toEqual([]);
  });
});

describe("buildTimeline", () => {
  const rating = (id: string, at: string): TimelineRating => ({
    id,
    direction: "c2p",
    rating: 5,
    comment: null,
    created_at: at,
    byMe: true,
  });

  it("interleaves ratings into the messages by time, oldest first", () => {
    const items = buildTimeline({
      messages: [
        msg("m1", "2026-11-20T09:00:00Z"),
        msg("m2", "2026-11-20T12:00:00Z"),
      ],
      ratings: [rating("r1", "2026-11-20T10:30:00Z")],
    });
    expect(items.map((i) => i.key)).toEqual(["m:m1", "r:r1", "m:m2"]);
  });

  it("puts a rating given after the last message at the end", () => {
    const items = buildTimeline({
      messages: [msg("m1", "2026-11-20T09:00:00Z")],
      ratings: [rating("r1", "2026-11-21T09:00:00Z")],
    });
    expect(items.map((i) => i.kind)).toEqual(["message", "rating"]);
  });

  /* A rating is written by a status change that can share a timestamp with
     the message that triggered it. An unstable order here would make
     bubbles swap places on every realtime re-render. */
  it("breaks an identical timestamp deterministically", () => {
    const at = "2026-11-20T10:00:00Z";
    const a = buildTimeline({ messages: [msg("m1", at)], ratings: [rating("r1", at)] });
    const b = buildTimeline({ ratings: [rating("r1", at)], messages: [msg("m1", at)] });
    expect(a.map((i) => i.key)).toEqual(["m:m1", "r:r1"]);
    expect(b.map((i) => i.key)).toEqual(a.map((i) => i.key));
  });

  it("orders two messages sharing a timestamp stably by id", () => {
    const at = "2026-11-20T10:00:00Z";
    expect(
      buildTimeline({ messages: [msg("mb", at), msg("ma", at)], ratings: [] }).map((i) => i.key)
    ).toEqual(["m:ma", "m:mb"]);
  });

  /* A pending upload is the thing the user just did. If it sorted by its
     timestamp it could appear partway up a long history, where they would
     never see it. */
  it("always appends pending uploads, whatever the history", () => {
    const pending: PendingImage[] = [
      { tempId: "p1", uri: "file:///a.jpg", width: 100, height: 100, state: "uploading" },
    ];
    const items = buildTimeline({
      messages: [msg("m1", "2027-01-01T00:00:00Z")],
      ratings: [rating("r1", "2027-01-02T00:00:00Z")],
      pending,
    });
    expect(items[items.length - 1]).toMatchObject({ kind: "pending", key: "p:p1" });
  });

  it("handles an empty thread", () => {
    expect(buildTimeline({ messages: [], ratings: [] })).toEqual([]);
  });

  it("gives every item a unique key, so no two rows collide", () => {
    const items = buildTimeline({
      messages: [msg("x", "2026-11-20T09:00:00Z")],
      // Same bare id as the message; the prefix is what keeps them apart.
      ratings: [rating("x", "2026-11-20T10:00:00Z")],
      pending: [
        { tempId: "x", uri: "file:///a.jpg", width: 1, height: 1, state: "uploading" },
      ],
    });
    expect(new Set(items.map((i) => i.key)).size).toBe(3);
  });

  it("does not mutate its inputs", () => {
    const messages = [msg("m2", "2026-11-20T12:00:00Z"), msg("m1", "2026-11-20T09:00:00Z")];
    const copy = [...messages];
    buildTimeline({ messages, ratings: [] });
    expect(messages).toEqual(copy);
  });
});

describe("ratingHeadline", () => {
  const r = (over: Partial<TimelineRating> = {}): TimelineRating => ({
    id: "r1",
    direction: "c2p",
    rating: 5,
    comment: null,
    created_at: "2026-11-20T10:00:00Z",
    byMe: true,
    ...over,
  });

  it("reads correctly from both sides of the same rating", () => {
    expect(ratingHeadline(r({ byMe: true }), "Bilal")).toBe("You rated Bilal");
    expect(ratingHeadline(r({ byMe: false }), "Ayesha")).toBe("Ayesha rated you");
  });

  /* Falls back to the ROLE, not to a blank or an id: "the pro rated you"
     still tells the reader what happened. */
  it("falls back to the role when the name did not load", () => {
    expect(ratingHeadline(r({ byMe: false, direction: "c2p" }), null)).toBe("the pro rated you");
    expect(ratingHeadline(r({ byMe: false, direction: "p2c" }), null)).toBe(
      "the customer rated you"
    );
  });
});

describe("newestAt", () => {
  it("finds the newest timestamp regardless of order", () => {
    expect(
      newestAt([
        msg("a", "2026-11-20T09:00:00Z"),
        msg("c", "2026-11-22T09:00:00Z"),
        msg("b", "2026-11-21T09:00:00Z"),
      ])
    ).toBe("2026-11-22T09:00:00Z");
  });

  it("is null for an empty thread, so nothing is marked read", () => {
    expect(newestAt([])).toBeNull();
  });
});
