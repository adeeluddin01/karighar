import { describe, expect, it } from "vitest";

import type { ChatMessageRow } from "./chatSafety";
import {
  pickLatestPerJob,
  sortThreads,
  threadPreview,
  toThreads,
  unreadThreadCount,
  type ChatThread,
  type ThreadPeer,
} from "./chatThreads";
import type { Job, JobStatus } from "./types";

const ME = "cust-1";
const PRO = "pro-1";

const msg = (over: Partial<ChatMessageRow> & { id: string; job_id: string }): ChatMessageRow => ({
  sender_id: PRO,
  text: "hello",
  image_path: null,
  image_w: null,
  image_h: null,
  created_at: "2026-11-20T10:00:00Z",
  ...over,
});

type JobLike = Pick<Job, "id" | "title" | "status" | "customer_id" | "provider_id" | "updated_at">;

const job = (over: Partial<JobLike> & { id: string }): JobLike => ({
  title: "Fix the AC",
  status: "assigned" as JobStatus,
  customer_id: ME,
  provider_id: PRO,
  updated_at: "2026-11-01T00:00:00Z",
  ...over,
});

const peers = new Map<string, ThreadPeer>([
  [PRO, { id: PRO, full_name: "Bilal Ahmed", avatar_url: null }],
  [ME, { id: ME, full_name: "Ayesha Khan", avatar_url: null }],
]);

function build(
  jobs: JobLike[],
  rows: ChatMessageRow[],
  meId = ME,
  seen: Record<string, string | undefined> = {}
) {
  return toThreads({ jobs, latest: pickLatestPerJob(rows), profiles: peers, meId, seen });
}

describe("pickLatestPerJob", () => {
  /* The query asks for created_at DESC, so the first row seen for a job is
     its newest. This test is what catches someone "optimising" the query's
     ordering away. */
  it("takes the first row per job, trusting the descending order", () => {
    const latest = pickLatestPerJob([
      msg({ id: "b", job_id: "j1", created_at: "2026-11-20T12:00:00Z", text: "newer" }),
      msg({ id: "a", job_id: "j1", created_at: "2026-11-20T09:00:00Z", text: "older" }),
      msg({ id: "d", job_id: "j2", created_at: "2026-11-19T09:00:00Z", text: "j2" }),
    ]);
    expect(latest.get("j1")!.text).toBe("newer");
    expect(latest.get("j2")!.text).toBe("j2");
    expect(latest.size).toBe(2);
  });

  it("copes with jobs interleaved in the result", () => {
    const latest = pickLatestPerJob([
      msg({ id: "1", job_id: "j1", created_at: "2026-11-20T12:00:00Z" }),
      msg({ id: "2", job_id: "j2", created_at: "2026-11-20T11:00:00Z" }),
      msg({ id: "3", job_id: "j1", created_at: "2026-11-20T10:00:00Z" }),
    ]);
    expect(latest.get("j1")!.id).toBe("1");
    expect(latest.get("j2")!.id).toBe("2");
  });

  it("is empty for no rows", () => {
    expect(pickLatestPerJob([]).size).toBe(0);
  });
});

describe("toThreads", () => {
  it("resolves the peer from whichever side the viewer is on", () => {
    const asCustomer = build([job({ id: "j1" })], [], ME);
    expect(asCustomer[0]!.peerId).toBe(PRO);
    expect(asCustomer[0]!.peer!.full_name).toBe("Bilal Ahmed");

    const asProvider = build([job({ id: "j1" })], [], PRO);
    expect(asProvider[0]!.peerId).toBe(ME);
    expect(asProvider[0]!.peer!.full_name).toBe("Ayesha Khan");
  });

  /* A job with no provider has nobody to talk to, so it is not a thread —
     it must not appear as a row with a blank name. */
  it("drops a job with no pro assigned", () => {
    const threads = build(
      [job({ id: "j1", provider_id: null, status: "created" }), job({ id: "j2" })],
      []
    );
    expect(threads.map((t) => t.jobId)).toEqual(["j2"]);
  });

  it("drops a job the viewer is not on at all", () => {
    expect(build([job({ id: "j1" })], [], "stranger")).toEqual([]);
  });

  it("marks a terminal job closed but still lists it", () => {
    const threads = build([job({ id: "j1", status: "rated" })], []);
    expect(threads[0]!.closed).toBe(true);
    expect(threads[0]!.jobId).toBe("j1");
  });

  it("surfaces an empty thread with no last message", () => {
    const t = build([job({ id: "j1" })], [])[0]!;
    expect(t.lastAt).toBeNull();
    expect(t.lastText).toBeNull();
    expect(t.unread).toBe(false);
  });

  it("carries the image flag through", () => {
    const t = build(
      [job({ id: "j1" })],
      [msg({ id: "m1", job_id: "j1", text: null, image_path: "j1/a.jpg" })]
    )[0]!;
    expect(t.lastHasImage).toBe(true);
    expect(t.lastText).toBeNull();
  });

  it("tolerates a peer whose profile did not come back", () => {
    const t = toThreads({
      jobs: [job({ id: "j1" })],
      latest: new Map(),
      profiles: new Map(),
      meId: ME,
      seen: {},
    })[0]!;
    expect(t.peerId).toBe(PRO);
    expect(t.peer).toBeNull();
  });
});

describe("unread", () => {
  it("is unread when the peer wrote after the last visit", () => {
    const t = build(
      [job({ id: "j1" })],
      [msg({ id: "m1", job_id: "j1", created_at: "2026-11-20T10:00:00Z" })],
      ME,
      { j1: "2026-11-20T09:00:00Z" }
    )[0]!;
    expect(t.unread).toBe(true);
  });

  it("is read once the visit is at or after the newest message", () => {
    for (const seenAt of ["2026-11-20T10:00:00Z", "2026-11-21T00:00:00Z"]) {
      const t = build(
        [job({ id: "j1" })],
        [msg({ id: "m1", job_id: "j1", created_at: "2026-11-20T10:00:00Z" })],
        ME,
        { j1: seenAt }
      )[0]!;
      expect(t.unread).toBe(false);
    }
  });

  it("is unread when the thread has never been opened", () => {
    const t = build([job({ id: "j1" })], [msg({ id: "m1", job_id: "j1" })], ME, {})[0]!;
    expect(t.unread).toBe(true);
  });

  /* Your own message must never mark its own thread unread — otherwise
     sending one lights up the tab you just sent it from. */
  it("never counts your own message as unread", () => {
    const t = build(
      [job({ id: "j1" })],
      [msg({ id: "m1", job_id: "j1", sender_id: ME })],
      ME,
      {}
    )[0]!;
    expect(t.unread).toBe(false);
  });

  it("counts the unread threads for the tab dot", () => {
    const threads = build(
      [job({ id: "j1" }), job({ id: "j2" }), job({ id: "j3" })],
      [
        msg({ id: "a", job_id: "j1" }),
        msg({ id: "b", job_id: "j2", sender_id: ME }),
      ]
    );
    expect(unreadThreadCount(threads)).toBe(1);
  });
});

describe("sortThreads", () => {
  it("puts the newest activity first", () => {
    const threads = build(
      [
        job({ id: "old", updated_at: "2026-11-01T00:00:00Z" }),
        job({ id: "new", updated_at: "2026-11-02T00:00:00Z" }),
      ],
      [
        msg({ id: "a", job_id: "old", created_at: "2026-11-20T10:00:00Z" }),
        msg({ id: "b", job_id: "new", created_at: "2026-11-22T10:00:00Z" }),
      ]
    );
    expect(threads.map((t) => t.jobId)).toEqual(["new", "old"]);
  });

  /* An empty thread is still a real thread, so it sorts by the job's own
     activity rather than falling to the bottom forever. */
  it("sorts a message-less thread by the job's updated_at", () => {
    const threads = build(
      [
        job({ id: "chatted", updated_at: "2026-11-01T00:00:00Z" }),
        job({ id: "silent", updated_at: "2026-11-25T00:00:00Z" }),
      ],
      [msg({ id: "a", job_id: "chatted", created_at: "2026-11-20T10:00:00Z" })]
    );
    expect(threads.map((t) => t.jobId)).toEqual(["silent", "chatted"]);
  });

  /* Stable, because an unstable order makes rows jump between refreshes. */
  it("breaks a tie deterministically", () => {
    const a = { jobId: "b", lastAt: "2026-11-20T10:00:00Z" } as ChatThread;
    const b = { jobId: "a", lastAt: "2026-11-20T10:00:00Z" } as ChatThread;
    expect(sortThreads([a, b]).map((t) => t.jobId)).toEqual(["a", "b"]);
    expect(sortThreads([b, a]).map((t) => t.jobId)).toEqual(["a", "b"]);
  });

  it("does not mutate its input", () => {
    const input = build([job({ id: "j1" }), job({ id: "j2" })], []);
    const copy = [...input];
    sortThreads(input);
    expect(input).toEqual(copy);
  });
});

describe("threadPreview", () => {
  const t = (over: Partial<ChatThread>): ChatThread =>
    ({
      lastAt: "2026-11-20T10:00:00Z",
      lastSenderId: PRO,
      lastText: "on my way",
      lastHasImage: false,
      ...over,
    }) as ChatThread;

  it("prefixes your own message", () => {
    expect(threadPreview(t({ lastSenderId: ME }), ME)).toBe("You: on my way");
    expect(threadPreview(t({}), ME)).toBe("on my way");
  });

  /* An image-only message has no text, and a blank preview row reads as a
     bug rather than as a photo. */
  it("says Photo for an image with no caption", () => {
    expect(threadPreview(t({ lastText: null, lastHasImage: true }), ME)).toBe("Photo");
    expect(threadPreview(t({ lastText: null, lastHasImage: true, lastSenderId: ME }), ME)).toBe(
      "You: Photo"
    );
  });

  it("prefers the caption when a photo has one", () => {
    expect(threadPreview(t({ lastText: "see this", lastHasImage: true }), ME)).toBe("see this");
  });

  it("says so when nothing has been written yet", () => {
    expect(threadPreview(t({ lastAt: null }), ME)).toBe("No messages yet");
    expect(threadPreview(t({ lastText: "  ", lastHasImage: false }), ME)).toBe("No messages yet");
  });
});
