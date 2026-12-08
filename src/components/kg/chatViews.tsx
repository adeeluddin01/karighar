"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import {
  ImageBubble,
  PendingBubble,
  RatingCard,
  TextBubble,
  shortDate,
} from "@/components/kg/chatParts";
import { STATUS_PILL, STATUS_PILL_UR, isActiveJob } from "@/components/kg/job";
import { initials } from "@/components/kg/parts";
import { chatBlockedMessage, chatGate } from "@/lib/chatGate";
import { CHAT_IMAGE_ACCEPT, prepareChatImage } from "@/lib/chatImage";
import { CHAT_REPORT_REASONS, sanitizeMessageList } from "@/lib/chatSafety";
import { loadSeenMap, markThreadSeen } from "@/lib/chatSeen";
import {
  pickLatestPerJob,
  threadPreview,
  toThreads,
  type ChatThread,
  type ThreadPeer,
} from "@/lib/chatThreads";
import { newestAt, type TimelineItem } from "@/lib/chatTimeline";
import { useLanguage } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/client";
import type { Job } from "@/lib/types";
import { useJobChat, type JobChat } from "@/lib/useJobChat";
import { LIMITS } from "@/lib/validate";
import { clsx } from "@/lib/clsx";
import { invalidateUnreadThreads } from "@/components/messagesTab";

/* ============================================================
   The Messages surfaces, shared by the phone and desktop lanes.

   PORT NOTE (web): mobile has MessagesScreen + ThreadScreen as native
   screens; here the same two views are components, and each route's
   mobile.tsx / desktop.tsx is a thin frame around them (Screen +
   TabBar on the phone, AppShell in a column on desktop). One
   implementation, so the lanes cannot drift — the desktop inbox is
   the phone inbox in a narrower column, not a two-pane redesign.

   Like chatParts, styling is Tailwind over the shared CSS variables
   so it renders inside `.kg` and inside AppShell alike. The handful
   of phone-only layout rules live in the messages section of
   karighar-mobile.css.
   ============================================================ */

/** Enough jobs to be every real user's whole history, bounded so one
 *  pathological account cannot drag thousands of rows over 3G. */
const THREAD_JOB_CAP = 60;

/** Round initials avatar with the photo layered over, as <Ava> does —
 *  but lane-neutral, since <Ava>'s classes only exist inside `.kg`. */
export function ChatAvatar({
  name,
  src,
  verified,
}: {
  name?: string | null;
  src?: string | null;
  verified?: boolean;
}) {
  return (
    <span className="relative grid h-12 w-12 flex-none place-items-center rounded-full bg-[var(--brand-tint)] text-sm font-extrabold text-[var(--brand-fg)]">
      {initials(name)}
      {src && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          className="absolute inset-0 h-full w-full rounded-full object-cover"
          onError={(e) => {
            e.currentTarget.style.display = "none";
          }}
        />
      )}
      {verified && (
        <i className="absolute -right-0.5 -bottom-0.5 grid h-4 w-4 place-items-center rounded-full bg-[var(--brand-2)] text-white">
          <Icon name="check" size="sm" className="h-2.5 w-2.5" />
        </i>
      )}
    </span>
  );
}

function StatusPill({ status }: { status: Job["status"] }) {
  const { lang } = useLanguage();
  const pill = STATUS_PILL[status];
  const tone =
    pill.tone === "ok"
      ? "bg-[var(--brand-tint)] text-[var(--brand-fg)]"
      : pill.tone === "warn"
        ? "bg-[var(--warn-tint)] text-[var(--warn)]"
        : pill.tone === "bad"
          ? "bg-[var(--bad-tint)] text-[var(--bad)]"
          : "bg-[var(--card-2)] text-[var(--ink-2)]";
  return (
    <span
      className={clsx(
        "inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-bold whitespace-nowrap",
        tone
      )}
    >
      {pill.live && <span className="h-1.5 w-1.5 rounded-full bg-[var(--brand-2)]" />}
      {lang === "ur" ? STATUS_PILL_UR[status] : pill.label}
    </span>
  );
}

/* ============================================================
   Inbox
   ============================================================ */

type Pane = "active" | "past";

/**
 * One row per job you share with someone — see lib/chatThreads for why
 * a thread IS a job and there is no conversations table.
 *
 * DELIBERATELY NOT REALTIME, as on mobile: a postgres_changes filter
 * takes a single `eq`, so watching every one of a user's jobs would
 * mean one channel per job. Realtime belongs inside a thread, where
 * there is exactly one job_id to filter on. Here: load on mount, which
 * on the web is also what returning from a thread does.
 */
export function MessagesInbox({ userId, role }: { userId: string; role?: string }) {
  const { t } = useLanguage();
  const [threads, setThreads] = useState<ChatThread[] | null>(null);
  const [pane, setPane] = useState<Pane>("active");

  useEffect(() => {
    let active = true;
    (async () => {
      const supabase = createClient();
      /* Only jobs with a pro on them: before one is assigned there is
         nobody to talk to, and `.or()` covers both sides in one query
         since either column may be me. */
      const { data: jobRows } = await supabase
        .from("jobs")
        .select("id,title,status,customer_id,provider_id,updated_at")
        .not("provider_id", "is", null)
        .or(`customer_id.eq.${userId},provider_id.eq.${userId}`)
        .order("updated_at", { ascending: false })
        .limit(THREAD_JOB_CAP);
      if (!active) return;

      const jobs = (jobRows as Job[] | null) ?? [];
      if (jobs.length === 0) {
        setThreads([]);
        return;
      }

      const jobIds = jobs.map((j) => j.id);
      const peerIds = [
        ...new Set(
          jobs.map((j) => (j.customer_id === userId ? j.provider_id : j.customer_id))
        ),
      ].filter((v): v is string => !!v);

      const [{ data: msgRows }, { data: profileRows }, seen] = await Promise.all([
        /* `select("*")` rather than naming columns: it keeps working
           against a database that has not run patch_v45 yet, where
           image_path does not exist and naming it would fail the query. */
        supabase
          .from("messages")
          .select("*")
          .in("job_id", jobIds)
          .order("created_at", { ascending: false }),
        supabase.from("profiles").select("id,full_name,avatar_url").in("id", peerIds),
        loadSeenMap(jobIds),
      ]);
      if (!active) return;

      setThreads(
        toThreads({
          jobs,
          latest: pickLatestPerJob(sanitizeMessageList(msgRows)),
          profiles: new Map(
            ((profileRows as ThreadPeer[] | null) ?? []).map((p) => [p.id, p])
          ),
          meId: userId,
          seen,
        })
      );
    })();
    return () => {
      active = false;
    };
  }, [userId]);

  const { active, past } = useMemo(() => {
    const all = threads ?? [];
    return {
      active: all.filter((x) => isActiveJob(x.jobStatus)),
      past: all.filter((x) => !isActiveJob(x.jobStatus)),
    };
  }, [threads]);

  const shown = pane === "active" ? active : past;

  return (
    <div className="flex flex-col gap-3.5">
      <div
        className="inline-flex self-start rounded-full bg-[var(--card-2)] p-1"
        role="tablist"
        aria-label="Conversations"
      >
        {(
          [
            { value: "active", label: t("bookings.active"), count: active.length },
            { value: "past", label: t("bookings.past"), count: past.length },
          ] as const
        ).map((opt) => (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={pane === opt.value}
            onClick={() => setPane(opt.value)}
            className={clsx(
              "inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[13px] font-bold whitespace-nowrap",
              pane === opt.value
                ? "bg-[var(--card)] text-[var(--ink)] shadow-[0_2px_8px_rgba(20,32,27,0.12)]"
                : "text-[var(--ink-2)]"
            )}
          >
            {opt.label}
            <span
              className={clsx(
                "rounded-full px-1.5 text-[11px] leading-[18px]",
                pane === opt.value
                  ? "bg-[var(--brand-tint)] text-[var(--brand-fg)]"
                  : "bg-[var(--card-2)]"
              )}
            >
              {opt.count}
            </span>
          </button>
        ))}
      </div>

      {threads === null ? (
        <>
          <div className="h-[78px] animate-pulse rounded-[var(--r)] bg-[var(--card-2)]" aria-hidden="true" />
          <div className="h-[78px] animate-pulse rounded-[var(--r)] bg-[var(--card-2)]" aria-hidden="true" />
          <div className="h-[78px] animate-pulse rounded-[var(--r)] bg-[var(--card-2)]" aria-hidden="true" />
        </>
      ) : shown.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-10 text-center">
          <span className="grid h-14 w-14 place-items-center rounded-2xl bg-[var(--brand-tint)] text-[var(--brand-fg)]">
            <Icon name="inbox" size="lg" />
          </span>
          <h3 className="text-[17px] font-extrabold text-[var(--ink)]">
            {pane === "active" ? "No conversations yet" : "No past conversations"}
          </h3>
          <p className="text-xs text-[var(--mute)]">
            {pane === "active"
              ? role === "provider"
                ? "Once you take a job you can message the customer here."
                : "Once a pro takes your booking you can message them here."
              : "Chats from finished jobs stay here, read-only."}
          </p>
          {pane === "active" && role !== "provider" && (
            <Link
              href="/book"
              className="mt-2 inline-flex h-10 items-center rounded-full bg-[var(--act)] px-4 text-[13px] font-extrabold text-white"
            >
              {t("bookings.bookService")}
            </Link>
          )}
        </div>
      ) : (
        shown.map((thread) => {
          const name = thread.peer?.full_name ?? "Karighar user";
          return (
            <Link
              key={thread.jobId}
              href={`/messages/view/?job=${encodeURIComponent(thread.jobId)}`}
              aria-label={`Conversation with ${name} about ${thread.jobTitle}${
                thread.unread ? ", unread" : ""
              }`}
              className="flex items-center gap-3 rounded-[var(--r)] bg-[var(--card)] p-3.5 text-[var(--ink)] no-underline"
            >
              <ChatAvatar name={name} src={thread.peer?.avatar_url} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex items-center gap-2">
                  <b className="min-w-0 flex-1 truncate text-sm">{name}</b>
                  <span className="flex-none text-xs text-[var(--mute)]">
                    {shortDate(thread.lastAt ?? thread.jobUpdatedAt)}
                  </span>
                  {thread.unread && (
                    <span
                      className="h-2.5 w-2.5 flex-none rounded-full bg-[var(--act)]"
                      aria-hidden="true"
                    />
                  )}
                </span>
                <span
                  className={clsx(
                    "truncate text-xs",
                    thread.unread ? "font-bold text-[var(--ink)]" : "text-[var(--mute)]"
                  )}
                >
                  {threadPreview(thread, userId)}
                </span>
                <span className="flex items-center gap-2">
                  <StatusPill status={thread.jobStatus} />
                  <span className="min-w-0 flex-1 truncate text-xs text-[var(--mute)]">
                    {thread.jobTitle}
                  </span>
                </span>
              </span>
            </Link>
          );
        })
      )}
    </div>
  );
}

/* ============================================================
   Composer + safety, shared by thread / sheet / desktop panel
   ============================================================ */

export function ChatComposer({
  chat,
  peerName,
}: {
  chat: JobChat;
  peerName?: string | null;
}) {
  const toast = useToast();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setText("");
    const ok = await chat.send(body);
    // No optimistic bubble — the row arrives back over the channel.
    // Restore the draft if it never made it, including when the other
    // party has blocked you and the v44 guard refuses the insert.
    if (!ok) {
      setText(body);
      toast("Couldn't send that message. Try again.", "error");
    }
    setSending(false);
  }

  async function attach(file: File | undefined) {
    if (!file) return;
    const { shot, error } = await prepareChatImage(file);
    if (!shot) {
      toast(error, "error");
      return;
    }
    await chat.sendImage(shot);
  }

  return (
    <form onSubmit={send} className="flex items-center gap-2">
      <input
        ref={fileRef}
        type="file"
        accept={CHAT_IMAGE_ACCEPT}
        className="hidden"
        aria-label="Send a photo"
        onChange={(e) => {
          void attach(e.target.files?.[0]);
          // Reset, so picking the same photo twice still fires change.
          e.target.value = "";
        }}
      />
      <button
        type="button"
        onClick={() => fileRef.current?.click()}
        aria-label="Send a photo"
        className="grid h-11 w-11 flex-none place-items-center rounded-full bg-[var(--card)] text-[var(--ink)] shadow-[var(--shadow)]"
      >
        <Icon name="camera" />
      </button>
      <label className="flex h-11 min-w-0 flex-1 items-center rounded-full border border-[var(--line)] bg-[var(--card)] px-4">
        <input
          maxLength={LIMITS.messageText}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Write a message"
          autoComplete="off"
          aria-label={peerName ? `Message ${peerName}` : "Message"}
          className="min-w-0 flex-1 bg-transparent text-base font-semibold text-[var(--ink)] outline-none placeholder:text-[var(--mute)] sm:text-sm"
        />
      </label>
      <button
        type="submit"
        aria-label="Send"
        disabled={!text.trim() || sending}
        className="grid h-11 w-11 flex-none place-items-center rounded-full bg-[var(--act)] text-white disabled:opacity-50"
      >
        <Icon name="send" />
      </button>
    </form>
  );
}

export type SafetyState = null | "report" | "block";

/**
 * Report / Block sheets. Errors from the server are shown verbatim —
 * chat_reports / chat_blocks may not exist live yet, and a report that
 * did not land must never read as one that did.
 */
export function ChatSafetySheets({
  chat,
  safety,
  setSafety,
  reportMessageId,
}: {
  chat: JobChat;
  safety: SafetyState;
  setSafety: (s: SafetyState) => void;
  reportMessageId: string | null;
}) {
  const toast = useToast();
  const [reason, setReason] = useState<string | null>(null);
  const [detail, setDetail] = useState("");
  const [busy, setBusy] = useState(false);

  // A fresh sheet starts clean, whichever message it was opened from.
  // Adjusted during render (React's pattern for prop-derived resets)
  // rather than in an effect.
  const [lastOpen, setLastOpen] = useState<string | null>(null);
  const openKey = safety ? `${safety}:${reportMessageId ?? ""}` : null;
  if (openKey !== lastOpen) {
    setLastOpen(openKey);
    if (safety === "report") {
      setReason(null);
      setDetail("");
    }
  }

  if (!safety) return null;

  async function submitReport() {
    if (!reason || busy) return;
    setBusy(true);
    const err = await chat.report({ messageId: reportMessageId, reason, detail });
    setBusy(false);
    if (err) {
      toast(err, "error");
      return;
    }
    toast("Reported. We'll look into it.", "success");
    setSafety(null);
  }

  async function toggleBlock() {
    if (busy) return;
    setBusy(true);
    const wasBlocked = chat.blockedByMe;
    const err = await chat.toggleBlock();
    setBusy(false);
    if (err) {
      toast(err, "error");
      return;
    }
    toast(
      wasBlocked ? "Unblocked." : "Blocked on this job. Their messages are hidden.",
      "success"
    );
    setSafety(null);
  }

  const title =
    safety === "report"
      ? reportMessageId
        ? "Report this message"
        : "Report this person"
      : chat.blockedByMe
        ? "Unblock this person?"
        : "Block this person?";
  const subtitle =
    safety === "report"
      ? "Tell us what happened and we'll look into it."
      : chat.blockedByMe
        ? "They'll be able to message you on this job again."
        : "They won't be able to message you on this job, and their messages here are hidden.";

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[rgba(20,32,27,0.45)] sm:items-center"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setSafety(null);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-[86dvh] w-full max-w-md flex-col gap-3 overflow-y-auto rounded-t-[28px] bg-[var(--card)] p-5 pb-[calc(20px+env(safe-area-inset-bottom,0px))] sm:rounded-[28px]"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[19px] font-extrabold text-[var(--ink)]">{title}</h2>
            <p className="text-xs text-[var(--mute)]">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={() => setSafety(null)}
            aria-label="Close"
            className="grid h-9 w-9 flex-none place-items-center rounded-full border border-[var(--line)] text-[var(--ink)]"
          >
            <Icon name="x" size="sm" />
          </button>
        </div>

        {safety === "report" ? (
          <>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Reason">
              {CHAT_REPORT_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  role="radio"
                  aria-checked={reason === r}
                  onClick={() => setReason(r)}
                  className={clsx(
                    "h-[38px] rounded-full border px-3.5 text-[13px] font-bold whitespace-nowrap",
                    reason === r
                      ? "border-[var(--brand-tint)] bg-[var(--brand-tint)] text-[var(--brand-fg)]"
                      : "border-[var(--line)] bg-[var(--card)] text-[var(--ink-2)]"
                  )}
                >
                  {r}
                </button>
              ))}
            </div>
            <textarea
              value={detail}
              onChange={(e) => setDetail(e.target.value)}
              placeholder="Anything else we should know?"
              aria-label="Report detail"
              className="min-h-[84px] w-full resize-none rounded-[var(--r-sm)] border border-[var(--line)] bg-[var(--card)] px-3.5 py-3 text-base text-[var(--ink)] outline-none placeholder:text-[var(--mute)] focus:border-[var(--brand-2)] sm:text-[13px]"
            />
            <button
              type="button"
              disabled={!reason || busy}
              onClick={() => void submitReport()}
              className="h-[52px] w-full rounded-full bg-[var(--act)] text-[15px] font-extrabold text-white disabled:opacity-50"
            >
              {busy ? "Sending…" : "Send report"}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => void toggleBlock()}
              className="h-[52px] w-full rounded-full bg-[var(--act)] text-[15px] font-extrabold text-white disabled:opacity-50"
            >
              {busy ? "Saving…" : chat.blockedByMe ? "Unblock" : "Block on this job"}
            </button>
            <button
              type="button"
              onClick={() => setSafety(null)}
              className="h-[52px] w-full rounded-full border border-[var(--line)] bg-[var(--card)] text-[15px] font-extrabold text-[var(--ink)]"
            >
              Cancel
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** The Report / Block row under the composer. */
export function ChatSafetyRow({
  chat,
  onReport,
  onBlock,
}: {
  chat: JobChat;
  onReport: () => void;
  onBlock: () => void;
}) {
  return (
    <div className="flex items-center justify-center gap-4 pt-1">
      <button
        type="button"
        onClick={onReport}
        aria-label="Report this person"
        className="px-1 py-2 text-xs font-bold text-[var(--mute)]"
      >
        Report
      </button>
      <button
        type="button"
        onClick={onBlock}
        aria-label={chat.blockedByMe ? "Unblock this person" : "Block this person"}
        className="px-1 py-2 text-xs font-bold text-[var(--mute)]"
      >
        {chat.blockedByMe ? "Unblock" : "Block"}
      </button>
    </div>
  );
}

/** The scrolling timeline. Oldest first; pinned to the newest on change. */
export function ChatTimeline({
  chat,
  meId,
  peerName,
  peerId,
  onReportMessage,
  className,
}: {
  chat: JobChat;
  meId: string;
  peerName?: string | null;
  peerId?: string | null;
  onReportMessage: (messageId: string) => void;
  className?: string;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const count = chat.timeline.length;

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [count]);

  const renderItem = (item: TimelineItem) => {
    if (item.kind === "rating") {
      return <RatingCard key={item.key} rating={item.rating} peerName={peerName ?? null} />;
    }
    if (item.kind === "pending") {
      return (
        <PendingBubble
          key={item.key}
          pending={item.pending}
          onRetry={() => chat.retryImage(item.pending.tempId)}
          onDrop={() => chat.dropImage(item.pending.tempId)}
        />
      );
    }
    const m = item.message;
    const mine = m.sender_id === meId;
    // Explicit Report button on someone else's message. Reporting your
    // own makes no sense, and buildChatReport refuses it anyway.
    const onReport = mine || !peerId ? undefined : () => onReportMessage(m.id);
    return m.image_path ? (
      <ImageBubble
        key={item.key}
        message={m}
        mine={mine}
        url={chat.imageUrls.get(m.image_path)}
        onReport={onReport}
      />
    ) : (
      <TextBubble key={item.key} message={m} mine={mine} onReport={onReport} />
    );
  };

  return (
    <div
      ref={scrollRef}
      className={clsx("flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-1 py-2", className)}
    >
      {!chat.loading && chat.timeline.length === 0 && (
        <p className="mt-5 text-center text-xs text-[var(--mute)]">
          No messages yet. Say hello.
        </p>
      )}
      {chat.timeline.map(renderItem)}
    </div>
  );
}

/* ============================================================
   Thread
   ============================================================ */

type PeerProfile = {
  id: string;
  full_name: string | null;
  avatar_url: string | null;
  phone: string | null;
};

/**
 * One conversation, full height.
 *
 * WHO CAN WRITE HERE: only the customer and the assigned provider, and
 * only while the job is open. chatGate decides; a closed job keeps its
 * contact card and its whole history and loses just the composer.
 *
 * The in-job <ChatSheet> still exists and is not replaced by this.
 * Both run on useJobChat. Replacing the sheet with a route would take
 * a customer off their live tracking map to answer a message.
 */
export function MessageThread({ jobId, userId }: { jobId: string; userId: string }) {
  const [job, setJob] = useState<Job | null>(null);
  const [peer, setPeer] = useState<PeerProfile | null>(null);
  const [fetching, setFetching] = useState(true);
  const [safety, setSafety] = useState<SafetyState>(null);
  const [reportMessageId, setReportMessageId] = useState<string | null>(null);

  const gate = job ? chatGate(job, userId) : null;
  const chat = useJobChat({ jobId, meId: userId, peerId: gate?.peerId ?? null });

  const loadJob = useCallback(async () => {
    const supabase = createClient();
    const { data } = await supabase.from("jobs").select("*").eq("id", jobId).maybeSingle();
    const j = (data as Job | null) ?? null;
    setJob(j);

    /* The peer's name, face and number come from `profiles` only. The
       profiles_job_peer policy already lets job peers read each other's
       basic profile in both directions, which is why this needs no new
       policy — and why it must not reach for `customers`, which holds
       addresses and has no peer read policy. */
    if (j) {
      const peerId = userId === j.customer_id ? j.provider_id : j.customer_id;
      if (peerId) {
        const { data: prof } = await supabase
          .from("profiles")
          .select("id,full_name,avatar_url,phone")
          .eq("id", peerId)
          .maybeSingle();
        setPeer((prof as PeerProfile | null) ?? null);
      }
    }
    setFetching(false);
  }, [jobId, userId]);

  useEffect(() => {
    void (async () => {
      await loadJob();
    })();
  }, [loadJob]);

  /* Mark the thread seen on open, and keep marking as messages arrive
     while it is open — what is on screen has been read. The unread
     store is invalidated so the tab's dot clears on the way back
     rather than lingering until its TTL expires. */
  const newest = newestAt(chat.messages);
  useEffect(() => {
    if (jobId && newest) {
      void markThreadSeen(jobId, newest);
      invalidateUnreadThreads();
    }
  }, [jobId, newest]);

  function openReport(messageId: string | null) {
    if (!gate?.peerId) return;
    setReportMessageId(messageId);
    setSafety("report");
  }

  if (fetching) {
    return (
      <div className="flex flex-1 items-center justify-center py-16" role="status" aria-label="Loading">
        <span className="h-7 w-7 animate-spin rounded-full border-[3px] border-[var(--line)] border-t-[var(--brand-2)]" />
      </div>
    );
  }

  /* Not a peer: render no history and issue no further queries. RLS
     would refuse them anyway, and failing clean beats a screen of
     error toasts. */
  if (!job || !gate || gate.reason === "not-a-peer") {
    return (
      <div className="flex flex-1 items-center justify-center px-6 py-16">
        <p className="flex items-start gap-3 rounded-[var(--r-sm)] bg-[var(--warn-tint)] px-4 py-3 text-sm text-[var(--ink-2)]">
          <Icon name="shield" className="mt-0.5 flex-none text-[var(--warn)]" />
          {job ? chatBlockedMessage("not-a-peer") : "That conversation isn't available."}
        </p>
      </div>
    );
  }

  const iAmCustomer = userId === job.customer_id;
  const peerName = peer?.full_name ?? (iAmCustomer ? "Your pro" : "Customer");
  const blockedReason = chatBlockedMessage(gate.reason);
  const jobHref = iAmCustomer
    ? `/bookings/view/?id=${encodeURIComponent(job.id)}`
    : `/pro/jobs/view/?id=${encodeURIComponent(job.id)}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* The contact card stays put, closed job or not: knowing who you
          are talking to and being able to ring them does not expire
          when the job does. */}
      <div className="flex items-center gap-3 rounded-[var(--r)] bg-[var(--card)] p-3">
        <Link
          href={jobHref}
          aria-label={`${peerName}. ${job.title}. Opens the job`}
          className="flex min-w-0 flex-1 items-center gap-3 text-[var(--ink)] no-underline"
        >
          {/* The tick marks a VERIFIED PRO, so it belongs only when the
              peer is one — i.e. when I am the customer. */}
          <ChatAvatar name={peerName} src={peer?.avatar_url} verified={iAmCustomer} />
          <span className="flex min-w-0 flex-1 flex-col items-start gap-1">
            <b className="max-w-full truncate text-sm">{peerName}</b>
            <span className="max-w-full truncate text-xs text-[var(--mute)]">{job.title}</span>
            <StatusPill status={job.status} />
          </span>
        </Link>
        {/* Only a customer can open a pro's public page; customers have
            no public profile. */}
        {iAmCustomer && job.provider_id && (
          <Link
            href={`/providers/view/?id=${encodeURIComponent(job.provider_id)}`}
            aria-label="View profile"
            className="grid h-11 w-11 flex-none place-items-center rounded-full bg-[var(--card)] text-[var(--ink)] shadow-[var(--shadow)]"
          >
            <Icon name="user" />
          </Link>
        )}
        {peer?.phone && (
          <a
            href={`tel:${peer.phone}`}
            aria-label={`Call ${peerName}`}
            /* The phone's own dialler. Voice-over-internet calling is a
               separate piece of work: it needs a WebRTC stack plus a
               TURN relay to survive carrier NAT, which is a vendor
               decision. Until then this is the honest hand-off, and it
               is what both job screens already do. */
            className="grid h-11 w-11 flex-none place-items-center rounded-full bg-[var(--card)] text-[var(--ink)] shadow-[var(--shadow)]"
          >
            <Icon name="phone" />
          </a>
        )}
      </div>

      <ChatTimeline
        chat={chat}
        meId={userId}
        peerName={peer?.full_name ?? null}
        peerId={gate.peerId}
        onReportMessage={(id) => openReport(id)}
      />

      {chat.blockedByMe && (
        <p className="mb-2 flex items-start gap-3 rounded-[var(--r-sm)] bg-[var(--warn-tint)] px-4 py-3 text-xs text-[var(--ink-2)]">
          <Icon name="shield" size="sm" className="mt-0.5 flex-none text-[var(--warn)]" />
          You blocked {peerName} on this job — their messages are hidden.
        </p>
      )}

      {gate.canSend ? (
        <ChatComposer chat={chat} peerName={peerName} />
      ) : (
        /* Composer gone, history intact. The note says WHY, and names
           the retention window so nobody thinks the thread is about
           to go. */
        <p className="flex items-start gap-3 rounded-[var(--r-sm)] bg-[var(--warn-tint)] px-4 py-3 text-xs text-[var(--ink-2)]">
          <Icon name="shield" size="sm" className="mt-0.5 flex-none text-[var(--warn)]" />
          {blockedReason}
        </p>
      )}

      {gate.peerId && (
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

/**
 * Customer + provider only. Guests never reach here — useRequireAuth
 * sends them to sign-in first. A business or admin who follows a link
 * gets told plainly rather than an inbox that is not theirs: neither
 * role is a party to a job chat, and their tabs are unchanged.
 */
export function MessagesGate({
  role,
  children,
}: {
  role: string;
  children: React.ReactNode;
}) {
  if (role === "customer" || role === "provider") return <>{children}</>;
  return (
    <div className="flex flex-col items-center gap-2 py-10 text-center">
      <span className="grid h-14 w-14 place-items-center rounded-2xl bg-[var(--brand-tint)] text-[var(--brand-fg)]">
        <Icon name="chat" size="lg" />
      </span>
      <h3 className="text-[17px] font-extrabold text-[var(--ink)]">
        Messages is for customers and pros
      </h3>
      <p className="max-w-xs text-xs text-[var(--mute)]">
        A conversation belongs to the customer and the pro on one job, so there is
        no inbox for this account.
      </p>
    </div>
  );
}
