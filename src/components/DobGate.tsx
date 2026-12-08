"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { hasDateOfBirth } from "@/lib/authActions";
import { useUser } from "@/lib/useUser";

/* ============================================================
   18+ DOB gate enforcement (H2), mounted once in the root layout
   so it covers the phone lane and the desktop lane alike — the
   web equivalent of mobile's useRequireDob + (app) layout check.

   A signed-in customer/provider with no `account_dob` row is sent
   to /dob with `next` preserved (Google signups, and accounts
   created before the gate, land here exactly once — /dob never
   asks twice). Guests are untouched, and admin/business accounts
   are out of scope: their screens are never gated.

   The lookup is re-run on every route change rather than read
   from useUser's cached hasDob: this component never remounts,
   so a cached "false" from before the user saved their DOB on
   /dob would bounce them straight back and loop. A fresh query
   per navigation is one small owner-row read, only for signed-in
   customer/provider accounts on gated paths. Fail-closed: a
   failed lookup reads as "no DOB" (hasDateOfBirth).
   ============================================================ */

/** Paths that must stay reachable without a DOB, or the gate loops /
    locks people out of signing in, legal pages and support. */
const EXEMPT_PREFIXES = [
  "/dob",
  "/signin",
  "/signup",
  "/auth",
  "/terms",
  "/privacy",
  "/support",
  "/admin",
  "/business", // dispatcher area; "/businesses" is customer-facing, gated below
];

function isExempt(pathname: string): boolean {
  // Segment-aware: "/business" exempts /business/team but not /businesses.
  return EXEMPT_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
}

export function DobGate() {
  const { user, profile, loading } = useUser();
  const pathname = usePathname();
  const router = useRouter();

  const role = profile?.role;
  const inScope = !!user && role !== "admin" && role !== "business";

  useEffect(() => {
    if (loading || !inScope || !user || isExempt(pathname)) return;
    let active = true;
    void hasDateOfBirth(createClient(), user.id).then((hasDob) => {
      if (!active || hasDob) return;
      const next = `${pathname}${window.location.search}`;
      router.replace(`/dob/?next=${encodeURIComponent(next)}`);
    });
    return () => {
      active = false;
    };
  }, [loading, inScope, user, pathname, router]);

  return null;
}
