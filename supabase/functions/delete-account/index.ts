// Supabase Edge Function: delete-account (compliance H1).
//
// *** NOT YET DEPLOYED *** — there is no live database here and this
// function has never been deployed to staging. Deploy in Phase 4:
//   supabase functions deploy delete-account
// The client (src/lib/deleteAccount.ts) calls it via
// supabase.functions.invoke("delete-account") and reports a failure
// honestly until then; nothing in the app pretends deletion works
// before this function exists.
//
// What it does, in the order patch_v38 documents for the route:
//   1. STORAGE first: delete the caller's objects in `verification`
//      (CNIC/selfie) and `avatars` through the Storage API with the
//      service_role key. (Deleting the storage.objects rows, which the
//      v38 worker does, only revokes access — the bytes need the API
//      delete.)
//   2. DATABASE: invoke the v38 worker, rpc("request_account_deletion"),
//      with the CALLER's own JWT, so auth.uid() inside the worker is
//      the caller. The worker deletes or anonymizes everything else
//      (job_tracking, messages, bids, disputes, unpaid jobs outright;
//      paid jobs / payments / receipts kept anonymized) and records
//      the request in account_deletion_requests. It RAISES — and
//      deletes nothing — while the user is a party to a disputed job
//      or has an open dispute. A failure here aborts the whole
//      deletion: the auth user is NOT deleted.
//   3. AUTH: delete the `auth.users` row via the Admin API
//      (supabase.auth.admin.deleteUser) with the service_role key.
//      Only after this step may the client report "deleted".
//
// The v38 worker's own entry point is `request_account_deletion()`;
// the underlying worker it calls is `delete_user_data(p_user)`.
// This function does NOT call delete_user_data directly: that
// function also gates on auth.uid(), which is null for a
// service_role caller, so the caller's JWT must be the one that
// reaches the database.
//
// Auth: the caller must send their own JWT (Authorization: Bearer
// <user JWT>). The service_role key is read from the environment and
// never leaves the server.
//
// This runs on Deno, not in the app bundle — the imports below are
// URLs by design and are not resolvable by the React Native
// TypeScript project (same shape as supabase/functions/send-push).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const DELETION_BUCKETS = ["verification", "avatars"] as const;

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: "Server is not configured for account deletion." }, 500);
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return json({ error: "Sign in first." }, 401);
  }
  const userJwt = authHeader.slice("Bearer ".length);

  // Service-role client: Storage API deletes + the Admin API call.
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Who is asking? The Admin API verifies the caller's JWT; a forged
  // or expired token fails here, before anything is deleted.
  const {
    data: { user },
    error: userError,
  } = await admin.auth.getUser(userJwt);
  if (userError || !user) {
    return json({ error: "Sign in first." }, 401);
  }
  const userId = user.id;

  // --- 1. STORAGE: the caller's own files, via the Storage API. ---
  // A failure here stops the flow BEFORE the database call, so a
  // half-deleted account (files gone, data intact) is reported as a
  // failure, not as success.
  for (const bucket of DELETION_BUCKETS) {
    const { data, error: listError } = await admin.storage
      .from(bucket)
      .list(userId, { limit: 1000 });
    if (listError) {
      return json(
        { error: `Couldn't delete your files — ${listError.message}. Nothing was deleted.` },
        500
      );
    }
    const paths = (data ?? []).map((o) => `${userId}/${o.name}`);
    if (paths.length > 0) {
      const { error: removeError } = await admin.storage.from(bucket).remove(paths);
      if (removeError) {
        return json(
          { error: `Couldn't delete your files — ${removeError.message}. Nothing was deleted.` },
          500
        );
      }
    }
  }

  // --- 2. DATABASE: the v38 worker, as the caller. ---
  // A second client carrying the caller's JWT, so auth.uid() inside
  // request_account_deletion() is the caller (service_role has no
  // uid, and the worker refuses a null one).
  const asCaller = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY") ?? "", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${userJwt}` } },
  });
  const { error: rpcError } = await asCaller.rpc("request_account_deletion");
  if (rpcError) {
    // The worker raises on an open/disputed job and deletes nothing.
    // Report its message (e.g. "Resolve the open dispute first …").
    return json({ error: rpcError.message }, 400);
  }

  // --- 3. AUTH: the auth.users row, via the Admin API. ---
  const { error: deleteError } = await admin.auth.admin.deleteUser(userId);
  if (deleteError) {
    return json(
      {
        error:
          `Your data was deleted, but we couldn't remove your sign-in (${deleteError.message}). ` +
          `Contact support@thekarighar.com and quote this — do not try to delete again.`,
      },
      500
    );
  }

  return json({ ok: true }, 200);
});
