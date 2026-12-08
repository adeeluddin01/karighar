"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { Icon } from "@/components/Icon";
import { KIcon } from "@/components/kg/icons";
import {
  ChatComposer,
  ChatSafetyRow,
  ChatSafetySheets,
  ChatTimeline,
  type SafetyState,
} from "@/components/kg/chatViews";
import { useJobChat } from "@/lib/useJobChat";

/**
 * Realtime job chat, as a sheet that rises over the screen — the chat
 * button on the tracking sheet opens it. Same engine as the Messages
 * thread and the pro-side <JobChat>: useJobChat.
 *
 * Deliberately NOT a route, and deliberately not replaced by the
 * Messages tab's full-screen thread: each sheet renders inline inside
 * the screen that owns it, so a half-filled rating form is still there
 * when it closes. The header links out to the full conversation for
 * anyone who wants it.
 *
 * In-chat Report / Block (patch_v44 tables): a blocked peer's messages
 * are hidden locally; the server-side chat_block_guard trigger is what
 * actually refuses their messages. That needs `peerId` from the
 * caller — without it there is nobody to report, and the row hides.
 *
 * Photos (patch_v45) and reviews interleaved at the moment they were
 * given come from the shared timeline. No edit/delete for messages:
 * chat is send-only, by design.
 */
export function ChatSheet({
  jobId,
  userId,
  withName,
  peerId,
  providerId,
  canSend = true,
  blockedNote,
  onClose,
}: {
  jobId: string;
  userId: string;
  withName?: string | null;
  /** The other party's profile id — the report/block target. */
  peerId?: string | null;
  /** The other party's provider profile, when they have a public one —
   *  a customer chatting with their pro, never the reverse, since
   *  customers have no public profile page. */
  providerId?: string | null;
  /** False once the job is over: history stays, the composer goes. */
  canSend?: boolean;
  /** Why the composer is closed (chatGate's sentence), when it is. */
  blockedNote?: string | null;
  onClose: () => void;
}) {
  const chat = useJobChat({ jobId, meId: userId, peerId });
  const [safety, setSafety] = useState<SafetyState>(null);
  const [reportMessageId, setReportMessageId] = useState<string | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  function openReport(messageId: string | null) {
    if (!peerId) return;
    setReportMessageId(messageId);
    setSafety("report");
  }

  return (
    <div
      className="over"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="over-card" role="dialog" aria-modal="true" aria-label="Messages">
        <span className="grab" />
        <div className="sh-head">
          <div>
            <h2 style={{ fontSize: 19 }}>Messages</h2>
            <small>{withName ? `With ${withName}` : "With your pro"}</small>
          </div>
          <div className="flex gap-1">
            {/* The whole thread, full screen — where photos are worth
                opening and the contact card lives. */}
            <Link
              href={`/messages/view/?job=${encodeURIComponent(jobId)}`}
              onClick={onClose}
              className="ic sm"
              aria-label="Open full conversation"
            >
              <KIcon name="chev-r" />
            </Link>
            {providerId && (
              <Link
                href={`/providers/view/?id=${encodeURIComponent(providerId)}`}
                onClick={onClose}
                className="ic sm"
                aria-label="View profile"
              >
                <KIcon name="user" />
              </Link>
            )}
            <button type="button" className="ic sm" onClick={onClose} aria-label="Close messages">
              <KIcon name="x" />
            </button>
          </div>
        </div>

        <div className="flex h-[320px] flex-col">
          <ChatTimeline
            chat={chat}
            meId={userId}
            peerName={withName ?? null}
            peerId={peerId}
            onReportMessage={(id) => openReport(id)}
          />
        </div>

        {chat.blockedByMe && (
          <p className="flex items-start gap-3 rounded-[var(--r-sm)] bg-[var(--warn-tint)] px-4 py-3 text-xs text-[var(--ink-2)]">
            <Icon name="shield" size="sm" className="mt-0.5 flex-none text-[var(--warn)]" />
            You blocked {withName ?? "this person"} on this job — their messages are hidden.
          </p>
        )}

        {canSend ? (
          <ChatComposer chat={chat} peerName={withName} />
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
      </div>

      <ChatSafetySheets
        chat={chat}
        safety={safety}
        setSafety={setSafety}
        reportMessageId={reportMessageId}
      />
    </div>
  );
}
