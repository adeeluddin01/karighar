"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import type { BusinessStatus, Profile, ProviderStatus } from "@/lib/types";
import { hasDateOfBirth } from "@/lib/authActions";

// Client hook: current auth user + their profile row, plus their provider
// verification status (null if they're not a provider at all). `loading`
// guards redirects.
//
// `providerStatus` matters beyond the pro pages: a customer who has started
// (or is mid-review for) a pro application still gets the default customer
// nav until they're actually `approved` — see roleOf() in components/nav.ts.
//
// `businessStatus` is the same idea for a dispatcher: the `businesses` row
// being `active`, not `role === "business"`, is what opens the business area.
export function useUser() {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [providerStatus, setProviderStatus] = useState<ProviderStatus | null>(null);
  const [businessStatus, setBusinessStatus] = useState<BusinessStatus | null>(null);
  // DOB gate state (H2, patch_v43 `account_dob`): true when the signed-in
  // user has a DOB on file, false when they don't, null when signed out.
  // Mirrors mobile useSession's hasDob/dobLoading. Fail-closed: a failed
  // lookup reads as false (hasDateOfBirth), so the gate, not the app, is
  // where that gets resolved.
  const [hasDob, setHasDob] = useState<boolean | null>(null);
  const [dobLoading, setDobLoading] = useState(true);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const supabase = createClient();
    let active = true;

    async function load() {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!active) return;
      setUser(user);
      if (!user) {
        setHasDob(null);
        setDobLoading(false);
      }
      if (user) {
        const dob = await hasDateOfBirth(supabase, user.id);
        if (!active) return;
        setHasDob(dob);
        setDobLoading(false);
        const { data } = await supabase
          .from("profiles")
          .select("*")
          .eq("id", user.id)
          .single();
        if (!active) return;
        const p = data as Profile | null;
        setProfile(p);

        if (p?.role === "provider") {
          const { data: prov } = await supabase
            .from("providers")
            .select("status")
            .eq("profile_id", user.id)
            .maybeSingle();
          if (active) setProviderStatus((prov as { status: ProviderStatus } | null)?.status ?? null);
        } else if (active) {
          setProviderStatus(null);
        }

        if (p?.role === "business") {
          const { data: biz } = await supabase
            .from("businesses")
            .select("status")
            .eq("profile_id", user.id)
            .maybeSingle();
          if (active) setBusinessStatus((biz as { status: BusinessStatus } | null)?.status ?? null);
        } else if (active) {
          setBusinessStatus(null);
        }
      }
      if (active) setLoading(false);
    }
    load();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_e, session) => {
      setUser(session?.user ?? null);
      if (!session?.user) {
        setProfile(null);
        setProviderStatus(null);
        setBusinessStatus(null);
        setHasDob(null);
        setDobLoading(false);
      } else {
        // Signed in in place (e.g. the booking gate): re-read the DOB
        // state so the gate sees this account, not the previous one.
        setDobLoading(true);
        void hasDateOfBirth(supabase, session.user.id).then((dob) => {
          if (active) {
            setHasDob(dob);
            setDobLoading(false);
          }
        });
      }
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  return { user, profile, providerStatus, businessStatus, hasDob, dobLoading, loading };
}

// Redirect to /signin if not authenticated (call inside a client page).
export function useRequireAuth(nextPath: string) {
  const { user, profile, providerStatus, businessStatus, hasDob, dobLoading, loading } = useUser();
  const router = useRouter();
  useEffect(() => {
    if (!loading && !user) {
      router.replace(`/signin?next=${encodeURIComponent(nextPath)}`);
    }
  }, [loading, user, nextPath, router]);
  return { user, profile, providerStatus, businessStatus, hasDob, dobLoading, loading };
}
