import type { SupabaseClient } from "@supabase/supabase-js";
import { ROLE_HOME, roleOf } from "@/components/nav";
import { hasDateOfBirth } from "./authActions";

/**
 * Where to send someone straight after they sign in.
 *
 * An explicit `next` always wins — it's where the user was headed. Only the
 * default "/" is resolved by role, so a provider lands on their dashboard
 * rather than bouncing off the customer Home via <RoleRoute>.
 */
export async function resolveSignInDest(
  supabase: SupabaseClient,
  userId: string,
  next = "/"
): Promise<string> {
  const dest = await resolveRoleDest(supabase, userId, next);

  // 18+ gate (H2): Google signups collect no date of birth, and accounts
  // created before the gate have none either — send them to /dob first,
  // with the real destination preserved. Admin/business are out of scope.
  // (DobGate in the root layout is the second enforcement point for
  // anyone who reaches a screen without passing through here.)
  if (dest.startsWith("/dob") || dest.startsWith("/admin") || dest.startsWith("/business/") || dest === "/business") {
    return dest;
  }
  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", userId)
    .maybeSingle();
  const role = (profile as { role?: string } | null)?.role;
  if (role === "admin" || role === "business") return dest;
  if (!(await hasDateOfBirth(supabase, userId))) {
    return `/dob/?next=${encodeURIComponent(dest)}`;
  }
  return dest;
}

async function resolveRoleDest(
  supabase: SupabaseClient,
  userId: string,
  next = "/"
): Promise<string> {
  if (next !== "/") return next;

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", userId)
    .maybeSingle();
  const role = (profile as { role?: string } | null)?.role;

  // Only an *approved* provider gets the provider area, and only an *active*
  // business gets the dispatch board; see roleOf(). Both lookups are skipped
  // for everyone else, so the common customer path still costs one query.
  let status: string | null = null;
  if (role === "provider") {
    const { data: prov } = await supabase
      .from("providers")
      .select("status")
      .eq("profile_id", userId)
      .maybeSingle();
    status = (prov as { status?: string } | null)?.status ?? null;
  }

  let bizStatus: string | null = null;
  if (role === "business") {
    const { data: biz } = await supabase
      .from("businesses")
      .select("status")
      .eq("profile_id", userId)
      .maybeSingle();
    bizStatus = (biz as { status?: string } | null)?.status ?? null;
  }

  return ROLE_HOME[roleOf(true, role, status, bizStatus)];
}
