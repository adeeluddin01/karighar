import { describe, expect, it } from "vitest";

import {
  buildChatBlock,
  buildChatReport,
  isPeerBlocked,
  messageHasImage,
  sanitizeMessageList,
  sanitizeMessageRow,
  visibleMessages,
  CHAT_REPORT_REASONS,
  type ChatMessageRow,
} from "./chatSafety";

const msg = (over: Partial<ChatMessageRow> = {}): ChatMessageRow => ({
  id: "m1",
  job_id: "j1",
  sender_id: "peer",
  text: "hello",
  // patch_v45: a message carries text OR an image, so a text message has
  // these explicitly null rather than absent.
  image_path: null,
  image_w: null,
  image_h: null,
  created_at: "2026-11-23T00:00:00Z",
  ...over,
});

describe("buildChatReport", () => {
  it("builds a chat_reports row carrying the job_id", () => {
    const { row, error } = buildChatReport({
      reporterId: "me",
      jobId: "j1",
      messageId: "m1",
      reportedUserId: "peer",
      reason: "Spam or scam",
      detail: "asked for payment off-app",
    });
    expect(error).toBeNull();
    expect(row).toEqual({
      reporter_id: "me",
      job_id: "j1",
      message_id: "m1",
      reported_user_id: "peer",
      reason: "Spam or scam",
      detail: "asked for payment off-app",
    });
  });

  it("allows a header report with no message (message_id null)", () => {
    const { row, error } = buildChatReport({
      reporterId: "me",
      jobId: "j1",
      messageId: null,
      reportedUserId: "peer",
      reason: "Harassment",
    });
    expect(error).toBeNull();
    expect(row?.message_id).toBeNull();
    expect(row?.detail).toBeNull();
  });

  it("refuses a report with no reason, and a report against yourself", () => {
    expect(
      buildChatReport({ reporterId: "me", jobId: "j1", messageId: null, reportedUserId: "peer", reason: "  " }).error
    ).toBe("Pick a reason for the report.");
    expect(
      buildChatReport({ reporterId: "me", jobId: "j1", messageId: null, reportedUserId: "me", reason: "Other" }).error
    ).toBe("You can't report yourself.");
  });

  it("offers the expected reasons", () => {
    expect(CHAT_REPORT_REASONS).toContain("Abusive or threatening");
  });
});

describe("buildChatBlock / isPeerBlocked", () => {
  it("builds a job-scoped block row, and refuses self-block", () => {
    const { row, error } = buildChatBlock({ blockerId: "me", blockedId: "peer", jobId: "j1" });
    expect(error).toBeNull();
    expect(row).toEqual({ blocker_id: "me", blocked_id: "peer", job_id: "j1" });
    expect(buildChatBlock({ blockerId: "me", blockedId: "me", jobId: "j1" }).error).toBe(
      "You can't block yourself."
    );
  });

  it("matches a job-scoped block and a global (null job) block", () => {
    const blocks = [
      { blocker_id: "me", blocked_id: "peer", job_id: "j1" },
      { blocker_id: "me", blocked_id: "other", job_id: null },
    ];
    expect(isPeerBlocked(blocks, "me", "peer", "j1")).toBe(true);
    expect(isPeerBlocked(blocks, "me", "peer", "j2")).toBe(false);
    expect(isPeerBlocked(blocks, "me", "other", "j2")).toBe(true);
    expect(isPeerBlocked(blocks, "peer", "me", "j1")).toBe(false);
  });
});

describe("visibleMessages", () => {
  it("hides a blocked peer's messages, keeps mine", () => {
    const list = [msg({ id: "a", sender_id: "peer" }), msg({ id: "b", sender_id: "me" })];
    expect(visibleMessages(list, ["peer"]).map((m) => m.id)).toEqual(["b"]);
    expect(visibleMessages(list, []).map((m) => m.id)).toEqual(["a", "b"]);
  });
});

describe("sanitizeMessageRow / sanitizeMessageList (H8)", () => {
  it("passes a complete row through", () => {
    expect(sanitizeMessageRow(msg())).toEqual(msg());
  });

  it("drops rows deleted mid-flight / half-formed payloads instead of crashing", () => {
    expect(sanitizeMessageRow(null)).toBeNull();
    expect(sanitizeMessageRow(undefined)).toBeNull();
    expect(sanitizeMessageRow("gone")).toBeNull();
    expect(sanitizeMessageRow({ id: "x", sender_id: "peer" })).toBeNull();
    expect(sanitizeMessageRow({ ...msg(), text: 42 })).toBeNull();
  });

  it("turns a non-array payload into an empty list and filters bad rows", () => {
    expect(sanitizeMessageList(null)).toEqual([]);
    expect(sanitizeMessageList({})).toEqual([]);
    expect(sanitizeMessageList([msg(), { id: "bad" }, null])).toEqual([msg()]);
  });

  /* patch_v45 made `text` nullable so a photo can be a message on its own.
     These pin the new contract: one of text/image_path is required, and a
     bad DIMENSION is not grounds for discarding a real message. */
  it("keeps an image-only message, which has no text at all", () => {
    const photo = msg({ text: null, image_path: "j1/pro-1-123.jpg", image_w: 1280, image_h: 960 });
    expect(sanitizeMessageRow(photo)).toEqual(photo);
    expect(messageHasImage(photo)).toBe(true);
  });

  it("keeps a photo that also carries a caption", () => {
    const both = msg({ text: "look at this", image_path: "j1/pro-1-123.jpg" });
    expect(sanitizeMessageRow(both)).toEqual(both);
  });

  it("drops a row with neither text nor an image, since nothing would render", () => {
    expect(sanitizeMessageRow({ ...msg(), text: null, image_path: null })).toBeNull();
    expect(sanitizeMessageRow({ ...msg(), text: "   ", image_path: null })).toBeNull();
  });

  it("drops a row whose image_path is the wrong type", () => {
    expect(sanitizeMessageRow({ ...msg(), text: null, image_path: 42 })).toBeNull();
  });

  it("normalises an absent text to null rather than leaving it undefined", () => {
    const row = sanitizeMessageRow({
      id: "m2",
      job_id: "j1",
      sender_id: "peer",
      image_path: "j1/a.jpg",
      created_at: "2026-11-23T00:00:00Z",
    });
    expect(row).not.toBeNull();
    expect(row!.text).toBeNull();
    expect(row!.image_w).toBeNull();
  });

  /* Losing the aspect ratio costs the bubble a nicely sized box. Losing the
     message costs the user their photo. Degrade, do not discard. */
  it("keeps the message but forgets an unreadable dimension", () => {
    const row = sanitizeMessageRow({
      ...msg(),
      text: null,
      image_path: "j1/a.jpg",
      image_w: "wide",
      image_h: Number.NaN,
    });
    expect(row).not.toBeNull();
    expect(row!.image_path).toBe("j1/a.jpg");
    expect(row!.image_w).toBeNull();
    expect(row!.image_h).toBeNull();
  });

  it("reports a text message as carrying no image", () => {
    expect(messageHasImage(msg())).toBe(false);
  });
});
