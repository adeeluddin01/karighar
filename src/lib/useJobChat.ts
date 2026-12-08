"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  buildChatBlock,
  buildChatReport,
  isPeerBlocked,
  sanitizeMessageList,
  sanitizeMessageRow,
  visibleMessages,
  type ChatBlockRow,
  type ChatMessageRow,
} from "@/lib/chatSafety";
import { signChatImages, uploadChatImage, type ChatShot } from "@/lib/chatImage";
import {
  buildTimeline,
  toTimelineRatings,
  type PendingImage,
  type ReviewRow,
  type TimelineItem,
} from "@/lib/chatTimeline";
import { createClient } from "@/lib/supabase/client";

/* ============================================================
   The chat engine, shared by the thread screen, the in-job sheet and
   the desktop job panel.

   PORT NOTE (web): ported from mobile's src/lib/hooks/useJobChat.ts.
   Web hooks live flat in src/lib/ (useUser, useNotifications), so this
   does too. The supabase client comes from createClient() here rather
   than a module singleton, and the realtime channel is created and
   removed directly — the shape the old ChatSheet already used —
   instead of mobile's joinChannel helper.

   WHY THIS IS A HOOK AND NOT COPIED INTO EACH SURFACE. Every surface
   wants the same `kg-messages:<jobId>` topic with the same listener
   shape. One hook means one configure, which makes it impossible for
   two surfaces to disagree about what the channel carries.

   RATINGS ARE LOADED, NOT SUBSCRIBED. `kg-messages:<jobId>` carries
   message INSERTs only, so a review written while the thread is open
   does not arrive. That is deliberate: a job is rated at most twice in
   its life, and from the OTHER screen (the booking view's rate step,
   the pro job view's rate card), so the refetch on the next open picks
   it up. A second channel for a twice-per-job event is not worth the
   socket.

   OPTIMISTIC BUBBLES, FOR IMAGES ONLY. Text keeps the original
   behaviour — no optimistic bubble, the row arrives back over the
   channel, and the draft is restored if it never made it. An image
   upload takes seconds, though, and a silent gap reads as a failure,
   so a picked photo gets a pending bubble immediately. The two paths
   differ on purpose.

   REPORT / BLOCK ERRORS ARE HONEST. chat_reports / chat_blocks may not
   exist on the live database yet; when the insert fails, the caller
   gets the server's message back and shows it. Nothing here reports
   success it did not get.
   ============================================================ */

export type JobChat = {
  timeline: TimelineItem[];
  messages: ChatMessageRow[];
  /** Signed read URLs by object key; a missing entry means "unavailable". */
  imageUrls: Map<string, string>;
  blockedByMe: boolean;
  loading: boolean;
  send: (text: string) => Promise<boolean>;
  sendImage: (shot: ChatShot) => Promise<void>;
  retryImage: (tempId: string) => void;
  dropImage: (tempId: string) => void;
  report: (input: {
    messageId: string | null;
    reason: string;
    detail?: string;
  }) => Promise<string | null>;
  toggleBlock: () => Promise<string | null>;
  reload: () => Promise<void>;
};

export function useJobChat({
  jobId,
  meId,
  peerId,
}: {
  jobId: string;
  meId: string;
  peerId?: string | null;
}): JobChat {
  const supabase = useMemo(() => createClient(), []);
  const [messages, setMessages] = useState<ChatMessageRow[]>([]);
  const [ratings, setRatings] = useState<ReviewRow[][]>([[], []]);
  const [blocks, setBlocks] = useState<ChatBlockRow[]>([]);
  const [pending, setPending] = useState<PendingImage[]>([]);
  const [imageUrls, setImageUrls] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);

  // Shots keyed by tempId, so a failed upload can be retried without
  // asking the user to pick the photo again.
  const shots = useRef<Map<string, ChatShot>>(new Map());

  const load = useCallback(async () => {
    try {
      /* `select("*")` rather than naming columns, as ChatSheet always
         has: it keeps working against a database that has not run
         patch_v45, where image_path does not exist and naming it fails
         the query. */
      const [{ data: msgs }, { data: reviews }, { data: customerReviews }] =
        await Promise.all([
          supabase.from("messages").select("*").eq("job_id", jobId).order("created_at"),
          supabase.from("reviews").select("*").eq("job_id", jobId),
          supabase.from("customer_reviews").select("*").eq("job_id", jobId),
        ]);

      // H8: a row the retention job deleted (or a half-formed payload)
      // is dropped, never rendered — the thread stays up.
      const clean = sanitizeMessageList(msgs);
      setMessages(clean);
      setRatings([
        (reviews as ReviewRow[] | null) ?? [],
        (customerReviews as ReviewRow[] | null) ?? [],
      ]);

      const paths = clean
        .map((m) => m.image_path)
        .filter((p): p is string => !!p);
      if (paths.length > 0) setImageUrls(await signChatImages(supabase, paths));
    } catch {
      setMessages([]);
      setRatings([[], []]);
    } finally {
      setLoading(false);
    }
  }, [jobId, supabase]);

  const loadBlocks = useCallback(async () => {
    if (!peerId || !meId) return;
    // If chat_blocks does not exist live yet this errors and data is
    // null: nobody reads as blocked, and a block attempt surfaces the
    // real error instead of faking success.
    const { data } = await supabase
      .from("chat_blocks")
      .select("*")
      .eq("blocker_id", meId)
      .eq("blocked_id", peerId);
    setBlocks(Array.isArray(data) ? (data as ChatBlockRow[]) : []);
  }, [meId, peerId, supabase]);

  useEffect(() => {
    void (async () => {
      await load();
    })();
    void (async () => {
      await loadBlocks();
    })();
    if (!jobId) return;

    const channel = supabase
      .channel(`kg-messages:${jobId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `job_id=eq.${jobId}`,
        },
        (payload) => {
          const row = sanitizeMessageRow(payload.new);
          if (!row) return;
          // Realtime can replay, so dedupe by id rather than appending blind.
          setMessages((prev) => (prev.some((m) => m.id === row.id) ? prev : [...prev, row]));
          // A photo arriving needs a signed URL before it can be drawn,
          // and this is also how the sender's own image resolves.
          if (row.image_path) {
            const path = row.image_path;
            void signChatImages(supabase, [path]).then((signed) => {
              const url = signed.get(path);
              if (url) setImageUrls((prev) => new Map(prev).set(path, url));
            });
          }
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [jobId, load, loadBlocks, supabase]);

  const blockedByMe = !!peerId && isPeerBlocked(blocks, meId, peerId, jobId);
  const shown = visibleMessages(messages, blockedByMe && peerId ? [peerId] : []);

  const timeline = buildTimeline({
    messages: shown,
    ratings: toTimelineRatings({
      reviews: ratings[0] ?? [],
      customerReviews: ratings[1] ?? [],
      meId,
    }),
    pending,
  });

  /** True when it went; false restores the caller's draft. */
  const send = useCallback(
    async (text: string): Promise<boolean> => {
      const body = text.trim();
      if (!body) return false;
      // No optimistic bubble — the row arrives back over the channel.
      // The insert fails when the peer has blocked you (the v44 guard),
      // which is exactly when the draft must survive.
      const { error } = await supabase
        .from("messages")
        .insert({ job_id: jobId, sender_id: meId, text: body });
      return !error;
    },
    [jobId, meId, supabase]
  );

  const failPending = useCallback((tempId: string, error: string) => {
    setPending((prev) =>
      prev.map((p) => (p.tempId === tempId ? { ...p, state: "failed", error } : p))
    );
  }, []);

  const upload = useCallback(
    async (tempId: string, shot: ChatShot) => {
      const up = await uploadChatImage(supabase, jobId, meId, shot);
      if (up.error) {
        failPending(tempId, up.error);
        return;
      }

      const { error } = await supabase.from("messages").insert({
        job_id: jobId,
        sender_id: meId,
        text: null,
        image_path: up.path,
        image_w: shot.width,
        image_h: shot.height,
      });
      if (error) {
        failPending(tempId, error.message);
        return;
      }

      // The real bubble arrives over the channel; drop the placeholder
      // and its object URL with it.
      setPending((prev) => prev.filter((p) => p.tempId !== tempId));
      shots.current.delete(tempId);
      URL.revokeObjectURL(shot.uri);
    },
    [failPending, jobId, meId, supabase]
  );

  const sendImage = useCallback(
    async (shot: ChatShot) => {
      const tempId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      shots.current.set(tempId, shot);
      setPending((prev) => [
        ...prev,
        { tempId, uri: shot.uri, width: shot.width, height: shot.height, state: "uploading" },
      ]);
      await upload(tempId, shot);
    },
    [upload]
  );

  const retryImage = useCallback(
    (tempId: string) => {
      const shot = shots.current.get(tempId);
      if (!shot) return;
      setPending((prev) =>
        prev.map((p) =>
          p.tempId === tempId ? { ...p, state: "uploading", error: undefined } : p
        )
      );
      void upload(tempId, shot);
    },
    [upload]
  );

  const dropImage = useCallback((tempId: string) => {
    setPending((prev) => prev.filter((p) => p.tempId !== tempId));
    const shot = shots.current.get(tempId);
    if (shot) URL.revokeObjectURL(shot.uri);
    shots.current.delete(tempId);
  }, []);

  /** Returns an error sentence, or null on success. */
  const report = useCallback(
    async (input: { messageId: string | null; reason: string; detail?: string }) => {
      if (!peerId) return "There's nobody to report on this job.";
      const built = buildChatReport({
        reporterId: meId,
        jobId,
        messageId: input.messageId,
        reportedUserId: peerId,
        reason: input.reason,
        detail: input.detail,
      });
      if (!built.row) return built.error;
      const { error } = await supabase.from("chat_reports").insert(built.row);
      return error ? `Couldn't send that report — ${error.message}` : null;
    },
    [jobId, meId, peerId, supabase]
  );

  const toggleBlock = useCallback(async () => {
    if (!peerId) return "There's nobody to block on this job.";
    if (blockedByMe) {
      const { error } = await supabase
        .from("chat_blocks")
        .delete()
        .eq("blocker_id", meId)
        .eq("blocked_id", peerId)
        .eq("job_id", jobId);
      if (error) return `Couldn't unblock — ${error.message}`;
      setBlocks((prev) => prev.filter((b) => !(b.blocked_id === peerId && b.job_id === jobId)));
      return null;
    }
    const built = buildChatBlock({ blockerId: meId, blockedId: peerId, jobId });
    if (!built.row) return built.error;
    const { error } = await supabase.from("chat_blocks").insert(built.row);
    if (error) return `Couldn't block — ${error.message}`;
    setBlocks((prev) => [...prev, built.row]);
    return null;
  }, [blockedByMe, jobId, meId, peerId, supabase]);

  const reload = useCallback(async () => {
    await Promise.all([load(), loadBlocks()]);
  }, [load, loadBlocks]);

  return {
    timeline,
    messages: shown,
    imageUrls,
    blockedByMe,
    loading,
    send,
    sendImage,
    retryImage,
    dropImage,
    report,
    toggleBlock,
    reload,
  };
}
