"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useUser } from "@/lib/useUser";
import { Icon } from "@/components/Icon";
import { isActive, roleOf } from "@/components/nav";
import { phoneTabsForRole, useUnreadThreadCount } from "@/components/messagesTab";
import { useLanguage } from "@/lib/i18n";
import { clsx } from "@/lib/clsx";

// Mobile tab bar for the pro and admin areas (the customer screens have their
// own <TabBar> inside the `.kg` surface). Same shape as the redesign's: a
// floating white pill where only the active tab shows its label, in a dark
// inner pill.
//
// Both bars read the same PHONE_NAV, so the tabs don't change shape when a
// provider moves between a customer screen and their own area. The fifth
// tab, Messages, is spliced in by phoneTabsForRole (components/
// messagesTab.ts) so providers get it here too; nav.ts stays at four.
export function BottomNav() {
  const { user, profile, providerStatus, businessStatus, loading } = useUser();
  const { tNav } = useLanguage();
  const pathname = usePathname();
  const role = roleOf(!!user, profile?.role, providerStatus, businessStatus);
  const unread = useUnreadThreadCount(
    user && (role === "customer" || role === "provider") ? user.id : null
  );
  if (loading) return null;

  const tabs = phoneTabsForRole(role);

  return (
    <nav
      aria-label="Tabs"
      className="fixed inset-x-4 bottom-[calc(1.1rem+env(safe-area-inset-bottom,0px))] z-40 flex h-[66px] items-center justify-between rounded-full bg-[var(--navbg)] p-1.5 shadow-[0_14px_34px_rgba(20,32,27,0.18)] md:hidden"
    >
      {tabs.map((t) => {
        const on = isActive(pathname, t.href);
        const dot = t.href === "/messages" && unread > 0;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-label={dot ? `${tNav(t.label)}, ${unread} unread` : tNav(t.label)}
            aria-current={on ? "page" : undefined}
            className={clsx(
              "relative inline-flex h-[54px] min-w-0 items-center gap-2 rounded-full text-sm font-extrabold",
              on
                ? "bg-[var(--navpill)] px-3.5 text-[var(--navfg)]"
                : "px-3 text-foreground"
            )}
          >
            <Icon name={t.icon} size="lg" />
            {on && <span className="truncate">{tNav(t.label)}</span>}
            {dot && (
              <i
                aria-hidden="true"
                className="absolute top-2.5 right-2.5 h-2 w-2 rounded-full border-2 border-[var(--navbg)] bg-[var(--act)]"
              />
            )}
          </Link>
        );
      })}
    </nav>
  );
}
