import type { SupabaseClient } from "@supabase/supabase-js";

/* ============================================================
   Photos in a job chat.

   PORT NOTE (web): ported from mobile's src/lib/chatImage.ts. The
   bucket, limits, path shape and signed-URL read path are identical;
   only the pick/resize hop differs — a file input plus a canvas
   re-encode here, expo-image-picker + expo-image-manipulator there.
   Modelled on avatar.ts for the same reason mobile's is: same
   validate/upload shape, same missing-bucket message.

   THE BUCKET IS PRIVATE. An avatar is a public object; a photo of the
   inside of someone's house, exchanged between two strangers who met
   through a booking, is not. Reads go through short-lived signed URLs,
   so `getPublicUrl` and avatar.ts's `withCacheBust` have no part here.
   ============================================================ */

/** The private bucket from patch_v45. Never `avatars` — that one is public. */
export const CHAT_IMAGE_BUCKET = "chat-images";

/** Matches the bucket's own file_size_limit, so the two cannot disagree. */
export const CHAT_IMAGE_MAX_BYTES = 3 * 1024 * 1024;

/**
 * Longest side after resize: 1280px, not avatar.ts's 512.
 *
 * An avatar is drawn at 76px at most. A chat photo gets opened
 * full-screen to look at a broken pipe or a meter reading, so it needs
 * to survive being the whole screen on a 3x device.
 */
export const CHAT_IMAGE_WIDTH = 1280;

/** How long a signed read URL lasts. Long enough to read a thread. */
export const CHAT_IMAGE_TTL_SECONDS = 60 * 60;

const ALLOWED = ["image/jpeg", "image/png", "image/webp"];

/** What the file input should offer, kept next to the check that enforces it. */
export const CHAT_IMAGE_ACCEPT = ALLOWED.join(",");

/**
 * A picked photo, resized and re-encoded, ready to upload.
 *
 * PORT NOTE (web): mobile's ChatShot is `{ uri, width, height }` where
 * uri is a file on disk. Here `blob` is the JPEG bytes and `uri` is an
 * object URL for the optimistic bubble — the caller revokes it once the
 * real row arrives (see useJobChat).
 */
export type ChatShot = { blob: Blob; uri: string; width: number; height: number };

/**
 * Why this photo can't be sent, or null if it can.
 *
 * A sentence, not a code — both of these are things the person can fix.
 */
export function validateChatImage(file: { type: string; size: number }): string | null {
  if (!ALLOWED.includes(file.type)) return "Pick a JPG, PNG or WebP image.";
  if (file.size > CHAT_IMAGE_MAX_BYTES) {
    const mb = (file.size / 1024 / 1024).toFixed(1);
    return `That photo is ${mb}MB. Pick one under 3MB.`;
  }
  return null;
}

/**
 * Where a chat photo lives.
 *
 * TIMESTAMPED, unlike avatarPath(), and the contrast is deliberate.
 * avatar.ts is deterministic on purpose — one object per account,
 * overwritten in place, because nothing would ever clean up the old
 * ones. A chat photo is the opposite: every photo is its own message,
 * so a deterministic key would make the second photo silently replace
 * the first one's bubble. Hence `upsert: false` on the upload too.
 *
 * The `<jobId>/` prefix is NOT cosmetic. It is the only thing the
 * storage policies can authorise from — they parse the first path
 * segment back to a job and check the caller is on it — and
 * `messages_image_path_shape` enforces the shape server-side.
 */
export function chatImagePath(jobId: string, senderId: string, now: number = Date.now()): string {
  return `${jobId}/${senderId}-${now}.jpg`;
}

export type ChatImagePrepare =
  | { shot: ChatShot; error: null }
  | { shot: null; error: string };

/**
 * Decode a picked file, shrink it to at most 1280px on its longest
 * side, and re-encode as JPEG.
 *
 * Always re-encodes, which also strips EXIF (including GPS) from the
 * original — a photo of someone's home should not carry its coordinates
 * into the bucket. The size check runs on the RESIZED bytes, like
 * mobile: a 6MB camera original that shrinks under 3MB is fine, and
 * only a photo that resists compression is refused.
 */
export async function prepareChatImage(file: File): Promise<ChatImagePrepare> {
  // Type first, before decoding anything: the accept attribute is a
  // hint, not a check.
  if (!ALLOWED.includes(file.type)) {
    return { shot: null, error: "Pick a JPG, PNG or WebP image." };
  }

  const sourceUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("decode"));
      el.src = sourceUrl;
    });

    const scale = Math.min(1, CHAT_IMAGE_WIDTH / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return { shot: null, error: "Couldn't read that photo. Pick another one." };
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.75)
    );
    if (!blob) return { shot: null, error: "Couldn't read that photo. Pick another one." };

    const bad = validateChatImage({ type: "image/jpeg", size: blob.size });
    if (bad) return { shot: null, error: bad };

    // The dimensions are the point of returning them: they become
    // image_w / image_h, which let a bubble reserve the right box
    // before the bytes arrive instead of reflowing the thread as each
    // photo loads.
    return { shot: { blob, uri: URL.createObjectURL(blob), width, height }, error: null };
  } catch {
    return { shot: null, error: "Couldn't read that photo. Pick another one." };
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}

export type ChatImageUpload =
  | { path: string; error: null }
  | { path: null; error: string };

/**
 * Put the photo in the bucket. Does NOT insert the message row — the
 * caller does, so it can keep its optimistic bubble in step with the
 * result.
 */
export async function uploadChatImage(
  supabase: SupabaseClient,
  jobId: string,
  senderId: string,
  shot: ChatShot
): Promise<ChatImageUpload> {
  const bad = validateChatImage({ type: "image/jpeg", size: shot.blob.size });
  if (bad) return { path: null, error: bad };

  const path = chatImagePath(jobId, senderId);
  const { error } = await supabase.storage
    .from(CHAT_IMAGE_BUCKET)
    // upsert:false — see chatImagePath. Two photos must never collide.
    .upload(path, shot.blob, { upsert: false, contentType: "image/jpeg" });

  if (error) {
    // The most likely cause on a database that has not run patch_v45,
    // and the one error message that would otherwise be baffling.
    const missing =
      /bucket/i.test(error.message) && /not found|does not exist/i.test(error.message);
    return {
      path: null,
      error: missing ? "Photo storage isn't set up yet." : error.message,
    };
  }

  return { path, error: null };
}

/**
 * Signed read URLs for a batch of object keys.
 *
 * One call for the whole visible thread rather than one per bubble: a
 * thread with twenty photos would otherwise be twenty round trips
 * before anything appeared. Paths that fail to sign are simply absent
 * from the map, and their bubbles show "Photo unavailable" rather than
 * taking the thread down.
 */
export async function signChatImages(
  supabase: SupabaseClient,
  paths: readonly string[]
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unique = [...new Set(paths.filter(Boolean))];
  if (unique.length === 0) return out;

  try {
    const { data } = await supabase.storage
      .from(CHAT_IMAGE_BUCKET)
      .createSignedUrls(unique, CHAT_IMAGE_TTL_SECONDS);
    for (const row of data ?? []) {
      if (row.signedUrl && row.path) out.set(row.path, row.signedUrl);
    }
  } catch {
    // Offline, or storage unavailable. An empty map renders placeholders.
  }
  return out;
}
