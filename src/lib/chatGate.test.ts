import { describe, expect, it } from "vitest";

import { chatBlockedMessage, chatGate, chatPeerId, isChatClosed } from "./chatGate";
import { CHAT_RETENTION_MONTHS_AFTER_JOB_END, TERMINAL_JOB_STATUSES } from "./retention";
import type { JobStatus } from "./types";

const ME = "cust-1";
const PRO = "pro-1";
const STRANGER = "someone-else";

const ALL_STATUSES: JobStatus[] = [
  "created",
  "bidding",
  "assigned",
  "en_route",
  "arrived",
  "in_progress",
  "completed",
  "paid",
  "rated",
  "cancelled",
  "disputed",
];

function job(status: JobStatus, providerId: string | null = PRO) {
  return { customer_id: ME, provider_id: providerId, status };
}

describe("chatPeerId", () => {
  it("resolves the other side for each party", () => {
    expect(chatPeerId(job("assigned"), ME)).toBe(PRO);
    expect(chatPeerId(job("assigned"), PRO)).toBe(ME);
  });

  it("is null before a pro is assigned", () => {
    expect(chatPeerId(job("created", null), ME)).toBeNull();
    expect(chatPeerId(job("bidding", null), ME)).toBeNull();
  });

  /* A stranger must get null, not the customer. Resolving them to one side
     of someone else's job is how a thread leaks. */
  it("is null for anyone not on the job", () => {
    expect(chatPeerId(job("assigned"), STRANGER)).toBeNull();
  });
});

describe("isChatClosed", () => {
  /* Derived from TERMINAL_JOB_STATUSES rather than written out, so if
     retention.ts ever gains or loses a terminal status this test follows it
     instead of silently disagreeing. */
  it("closes exactly the statuses retention.ts calls terminal", () => {
    for (const status of ALL_STATUSES) {
      const expected = (TERMINAL_JOB_STATUSES as readonly string[]).includes(status);
      expect(isChatClosed(status)).toBe(expected);
    }
  });

  it("covers every status in the union", () => {
    // A new JobStatus with no case here would otherwise go untested.
    expect(ALL_STATUSES).toHaveLength(11);
  });
});

describe("chatGate", () => {
  it("opens the composer while the job is live, for both parties", () => {
    for (const status of ["assigned", "en_route", "arrived", "in_progress"] as const) {
      for (const me of [ME, PRO]) {
        expect(chatGate(job(status), me)).toEqual({
          peerId: me === ME ? PRO : ME,
          canSend: true,
          reason: null,
        });
      }
    }
  });

  /* The whole point of the feature: a closed job keeps its peer — the
     contact card and history still render — and only loses canSend. */
  it("keeps the peer but stops sending once the job is terminal", () => {
    for (const status of TERMINAL_JOB_STATUSES) {
      const gate = chatGate(job(status), ME);
      expect(gate.canSend).toBe(false);
      expect(gate.reason).toBe("closed");
      expect(gate.peerId).toBe(PRO);
    }
  });

  it("has nothing to show before a pro is assigned", () => {
    for (const status of ["created", "bidding"] as const) {
      expect(chatGate(job(status, null), ME)).toEqual({
        peerId: null,
        canSend: false,
        reason: "no-peer",
      });
    }
  });

  it("refuses a stranger outright", () => {
    for (const status of ALL_STATUSES) {
      expect(chatGate(job(status), STRANGER)).toEqual({
        peerId: null,
        canSend: false,
        reason: "not-a-peer",
      });
    }
  });

  /* "not-a-peer" has to win over "no-peer": a stranger looking at an
     unassigned job must not be told to wait for a pro, as though the thread
     would then be theirs. */
  it("reports a stranger as a stranger even on an unassigned job", () => {
    expect(chatGate(job("created", null), STRANGER).reason).toBe("not-a-peer");
  });

  it("never lets a closed job be sendable, for any viewer", () => {
    for (const status of ALL_STATUSES) {
      for (const me of [ME, PRO, STRANGER]) {
        const gate = chatGate(job(status), me);
        if (isChatClosed(status)) expect(gate.canSend).toBe(false);
      }
    }
  });
});

describe("chatBlockedMessage", () => {
  it("says nothing when the composer is shown", () => {
    expect(chatBlockedMessage(null)).toBeNull();
  });

  it("explains each reason rather than just refusing", () => {
    expect(chatBlockedMessage("no-peer")).toContain("No pro is assigned yet");
    expect(chatBlockedMessage("not-a-peer")).toContain("between the customer and the pro");
  });

  /* The retention window is interpolated, not typed out, so the sentence
     cannot promise 12 months after the server policy changes. */
  it("names the retention window from the single source of truth", () => {
    const text = chatBlockedMessage("closed")!;
    expect(text).toContain(`${CHAT_RETENTION_MONTHS_AFTER_JOB_END} months`);
    expect(text).toContain("read-only");
  });
});
