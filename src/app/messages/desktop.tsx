"use client";

import { AppShell } from "@/components/AppShell";
import { roleOf } from "@/components/nav";
import { MessagesGate, MessagesInbox } from "@/components/kg/chatViews";
import { PageHeader, Spinner } from "@/components/ui";
import { useRequireAuth } from "@/lib/useUser";

/**
 * Desktop Messages: AppShell with the same inbox component in a
 * column. Deliberately no two-pane redesign — the phone inbox is the
 * design, and a wider list of the same rows serves desktop fine.
 */
export default function MessagesPage() {
  const { user, profile, providerStatus, businessStatus, loading } =
    useRequireAuth("/messages");
  const role = roleOf(!!user, profile?.role, providerStatus, businessStatus);

  if (loading || !user) {
    return (
      <AppShell width="narrow">
        <Spinner label="Loading…" />
      </AppShell>
    );
  }

  return (
    <AppShell width="narrow">
      <PageHeader title="Messages" subtitle="One conversation per job, with the other party on it." />
      <MessagesGate role={role}>
        <MessagesInbox userId={user.id} role={role} />
      </MessagesGate>
    </AppShell>
  );
}
