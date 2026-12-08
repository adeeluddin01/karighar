"use client";

import { roleOf } from "@/components/nav";
import { AlertsBell } from "@/components/kg/AlertsBell";
import { Screen, Scroll, Tabs } from "@/components/kg/Screen";
import { MessagesGate, MessagesInbox } from "@/components/kg/chatViews";
import { Skel } from "@/components/kg/parts";
import { useLanguage } from "@/lib/i18n";
import { useRequireAuth } from "@/lib/useUser";

/**
 * The Messages tab (phone lane) — the replica of the app's inbox.
 * A guest is sent to sign in by useRequireAuth; customer + provider
 * only, via MessagesGate. The list itself is shared with desktop.
 */
export default function MessagesScreen() {
  const { tNav } = useLanguage();
  const { user, profile, providerStatus, businessStatus, loading } =
    useRequireAuth("/messages");
  const role = roleOf(!!user, profile?.role, providerStatus, businessStatus);

  return (
    <Screen>
      <Scroll>
        <header className="hh">
          <h1>{tNav("Messages")}</h1>
          <AlertsBell />
        </header>

        {loading || !user ? (
          <>
            <Skel h={78} />
            <Skel h={78} />
            <Skel h={78} />
          </>
        ) : (
          <MessagesGate role={role}>
            <MessagesInbox userId={user.id} role={role} />
          </MessagesGate>
        )}
      </Scroll>
      <Tabs />
    </Screen>
  );
}
