"use client";

import { useEffect, useSyncExternalStore } from "react";

import { PHONE_NAV, type PhoneNavLink, type Role } from "@/components/nav";
import { createClient } from "@/lib/supabase/client";
import {
  invalidate,
  makeUnreadDeps,
  refresh,
  snapshot,
  subscribe,
} from "@/lib/unreadThreads";

/* ============================================================
   The fifth tab: Messages.

   PORT NOTE (web): this mirrors mobile's MOBILE_ONLY_TABS seam in
   src/lib/routes.ts. nav.ts is NOT edited — PHONE_NAV stays exactly
   four tabs per role, byte-diffable with the mobile app's copy, and
   nav.test.ts keeps asserting that. Messages is spliced in here, by
   the two bars that render PHONE_NAV (TabBar in kg/Screen.tsx for the
   .kg screens, BottomNav for the provider/admin pages), so a provider
   gets the tab on their own screens too and not only on customer ones.

   Signed-in customer + provider only. A guest gets none: with no
   account there are no jobs, so there are no threads, and an empty
   inbox behind a tab is a dead end. Business and admin keep their
   existing four tabs unchanged — Messages is a customer/provider
   surface, and neither role is a party to a job chat.

   Role here is the EFFECTIVE role from roleOf(): an approved provider
   is "provider", someone mid-application still reads as "customer"
   (and may well have customer-side threads), an active business is
   "business" and gets no tab.
   ============================================================ */

export const MESSAGES_TAB: PhoneNavLink = {
  href: "/messages",
  label: "Messages",
  icon: "chat",
  kicon: "chat",
};

/** Roles that get the Messages tab. */
const MESSAGES_ROLES: ReadonlySet<Role> = new Set(["customer", "provider"]);

/**
 * The phone tabs for a role, with Messages spliced in before Profile
 * for the roles that get it.
 *
 * Before Profile, which is last in every role's PHONE_NAV — so one
 * splice puts it in the right place for all of them and Profile stays
 * rightmost. Appending would push Profile off the end it has always
 * occupied.
 */
export function phoneTabsForRole(role: Role): PhoneNavLink[] {
  const nav = [...PHONE_NAV[role]];
  if (!MESSAGES_ROLES.has(role)) return nav;
  const profileAt = nav.findIndex((link) => link.href === "/profile");
  nav.splice(profileAt < 0 ? nav.length : profileAt, 0, MESSAGES_TAB);
  return nav;
}

/**
 * How many threads have something unread, for the dot on the tab.
 *
 * Backed by the shared unreadThreads store: however many bars ask, one
 * throttled recount happens (see that module for why it is not
 * realtime). Zero when signed out or when the role gets no tab — the
 * caller passes null in both cases and no query is made.
 */
export function useUnreadThreadCount(userId: string | null): number {
  const count = useSyncExternalStore(subscribe, snapshot, () => 0);

  useEffect(() => {
    if (!userId) {
      void refresh(null, makeUnreadDeps(createClient()));
      return;
    }
    void refresh(userId, makeUnreadDeps(createClient()));
  }, [userId]);

  return userId ? count : 0;
}

/** Drop the cached count — after a thread is read, so the dot clears. */
export function invalidateUnreadThreads(): void {
  invalidate();
}
