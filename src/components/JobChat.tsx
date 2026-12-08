"use client";

import Link from "next/link";
import { useState } from "react";

import { Icon } from "@/components/Icon";
import {
  ChatComposer,
  ChatSafetyRow,
  ChatSafetySheets,
  ChatTimeline,
  type SafetyState,
} from "@/components/kg/chatViews";
import { useJobChat } from "@/lib/useJobChat";

/**
 * Realtime chat between customer and provider, scoped to a job — the
 * desktop job panel (booking view and pro job view).
 *
 * Same engine as the Messages thread and the phone <ChatSheet>:
 * useJobChat, so photos, interleaved reviews and Report/Block behave
 * identically on every surface. Report/Block needs `peerId` from the
 * caller — the customer on the pro's screen, the pro on the
 * customer's — without it there is nobody to report and the row hides.
 *
 * No edit/delete for messages: chat is send-only, by design.
 */
export function JobChat({
  jobId,
  userId,
  peerId,
  peerName,
  canSend = true,
  blockedNote,
}: {
  jobId: string;
  userId: string;
  /** The other party's profile id — the report/block target. */
  peerId?: string | null;
  peerName?: string | null;
  /** False once the job is over: history stays, the composer goes. */
  canSend?: boolean;
  /** Why the composer is closed (chatGate's sentence), when it is. */
  blockedNote?: string | null;
}) {
  const chat = useJobChat({ jobId, meId: userId, peerId });
  const [safety, setSafety] = useState<SafetyState>(null);
  const [reportMessageId, setReportMessageId] = useState<string | null>(null);

  function openReport(messageId: string | null) {
    if (!peerId) return;
    setReportMessageId(messageId);
    setSafety("report");
  }

  return (
    <div className="flex h-80 flex-col">
      <div className="flex justify-end">
        <Link
          href={`/messages/view/?job=${encodeURIComponent(jobId)}`}
          className="text-xs font-bold text-[var(--brand-fg)]"
        >
          Open full conversation
        </Link>
      </div>

      <ChatTimeline
        chat={chat}
        meId={userId}
        peerName={peerName ?? null}
        peerId={peerId}
        onReportMessage={(id) => openReport(id)}
      />

      {chat.blockedByMe && (
        <p className="mb-2 flex items-start gap-3 rounded-[var(--r-sm)] bg-[var(--warn-tint)] px-4 py-3 text-xs text-[var(--ink-2)]">
          <Icon name="shield" size="sm" className="mt-0.5 flex-none text-[var(--warn)]" />
          You blocked {peerName ?? "this person"} on this job — their messages are hidden.
        </p>
      )}

      {canSend ? (
        <ChatComposer chat={chat} peerName={peerName} />
      ) : blockedNote ? (
        <p className="flex items-start gap-3 rounded-[var(--r-sm)] bg-[var(--warn-tint)] px-4 py-3 text-xs text-[var(--ink-2)]">
          <Icon name="shield" size="sm" className="mt-0.5 flex-none text-[var(--warn)]" />
          {blockedNote}
        </p>
      ) : null}

      {peerId && (
        <ChatSafetyRow
          chat={chat}
          onReport={() => openReport(null)}
          onBlock={() => setSafety("block")}
        />
      )}

      <ChatSafetySheets
        chat={chat}
        safety={safety}
        setSafety={setSafety}
        reportMessageId={reportMessageId}
      />
    </div>
  );
}
