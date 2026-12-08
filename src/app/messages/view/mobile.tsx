"use client";

import { useSearchParams } from "next/navigation";

import { roleOf } from "@/components/nav";
import { Screen, TopBar } from "@/components/kg/Screen";
import { MessagesGate, MessageThread } from "@/components/kg/chatViews";
import { Spin } from "@/components/kg/parts";
import { useLanguage } from "@/lib/i18n";
import { useRequireAuth } from "@/lib/useUser";

/**
 * One conversation, full screen (phone lane): /messages/view/?job=<id>.
 * No tab bar — this is a detail screen pushed from the inbox, and the
 * composer owns the bottom of the screen. Layout rules for the thread
 * column are in the messages section of karighar-mobile.css.
 */
export default function MessageThreadScreen() {
  const { tNav } = useLanguage();
  const jobId = useSearchParams().get("job") ?? "";
  const { user, profile, providerStatus, businessStatus, loading } = useRequireAuth(
    `/messages/view/?job=${encodeURIComponent(jobId)}`
  );
  const role = roleOf(!!user, profile?.role, providerStatus, businessStatus);

  return (
    <Screen>
      <TopBar title={tNav("Messages")} back="/messages" />
      <div className="kg-thread">
        {loading || !user ? (
          <Spin label="Loading…" />
        ) : (
          <MessagesGate role={role}>
            <MessageThread jobId={jobId} userId={user.id} />
          </MessagesGate>
        )}
      </div>
    </Screen>
  );
}
