"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { AppShell } from "@/components/AppShell";
import { roleOf } from "@/components/nav";
import { MessagesGate, MessageThread } from "@/components/kg/chatViews";
import { Card, PageHeader, Spinner } from "@/components/ui";
import { useRequireAuth } from "@/lib/useUser";

/**
 * Desktop thread: AppShell with the same thread component in a
 * column, at a fixed height so the timeline scrolls and the composer
 * stays put — the phone layout, wider. No two-pane redesign.
 */
export default function MessageThreadPage() {
  const jobId = useSearchParams().get("job") ?? "";
  const { user, profile, providerStatus, businessStatus, loading } = useRequireAuth(
    `/messages/view/?job=${encodeURIComponent(jobId)}`
  );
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
      <PageHeader
        title="Messages"
        subtitle={<Link href="/messages">← All conversations</Link>}
      />
      <MessagesGate role={role}>
        <Card className="flex h-[72dvh] flex-col">
          <MessageThread jobId={jobId} userId={user.id} />
        </Card>
      </MessagesGate>
    </AppShell>
  );
}
