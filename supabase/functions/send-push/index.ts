// Supabase Edge Function: fan one `notifications` row out to the user's
// devices via Expo's push service.
//
// Deploy:
//   supabase functions deploy send-push --no-verify-jwt
//
// Called by the `notifications_push` trigger in ../../push_tokens.sql. It is
// invoked with the service-role key, which is also what it uses to read
// push_tokens (RLS would otherwise hide another user's rows).
//
// This runs on Deno, not in the app bundle — the imports below are URLs by
// design and are not resolvable by the React Native TypeScript project.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const EXPO_PUSH = "https://exp.host/--/api/v2/push/send";

type Payload = {
  user_id: string;
  title: string;
  body: string | null;
  job_id: string | null;
  type: string;
};

type ExpoTicket = {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: { error?: string };
};

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  // Only the trigger should reach this; the service-role key is the gate.
  const auth = req.headers.get("Authorization") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!serviceKey || auth !== `Bearer ${serviceKey}`) {
    return new Response("Unauthorized", { status: 401 });
  }

  let payload: Payload;
  try {
    payload = await req.json();
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  const supabase = createClient(Deno.env.get("SUPABASE_URL") ?? "", serviceKey);

  const { data: tokens, error } = await supabase
    .from("push_tokens")
    .select("token")
    .eq("user_id", payload.user_id);

  if (error) {
    return Response.json({ sent: 0, error: error.message }, { status: 500 });
  }

  const list = (tokens ?? []).map((t: { token: string }) => t.token);
  if (list.length === 0) return Response.json({ sent: 0 });

  // Expo accepts up to 100 messages per request.
  const messages = list.map((to) => ({
    to,
    title: payload.title,
    body: payload.body ?? "",
    sound: "default",
    priority: "high",
    channelId: "default",
    // Read by usePushNotifications to pick the screen to open.
    data: { job_id: payload.job_id, type: payload.type },
  }));

  const res = await fetch(EXPO_PUSH, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(messages),
  });

  if (!res.ok) {
    return Response.json({ sent: 0, error: await res.text() }, { status: 502 });
  }

  const result = (await res.json()) as { data?: ExpoTicket[] };
  const tickets = result.data ?? [];

  // Prune tokens Expo tells us are dead — an uninstalled app otherwise
  // leaves a row that fails on every future send.
  const dead = tickets
    .map((ticket, i) => (ticket.details?.error === "DeviceNotRegistered" ? list[i] : null))
    .filter((t): t is string => !!t);

  if (dead.length) {
    await supabase.from("push_tokens").delete().in("token", dead);
  }

  return Response.json({
    sent: tickets.filter((t) => t.status === "ok").length,
    pruned: dead.length,
  });
});
