"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { saveDateOfBirth } from "@/lib/authActions";
import { validateDob } from "@/lib/dob";
import { safeNext } from "@/lib/siteUrl";
import { useUser } from "@/lib/useUser";
import { DateField } from "@/components/kg/DateField";
import { KIcon } from "@/components/kg/icons";

/* ============================================================
   /dob — the date-of-birth completion step (H2), shared by the
   phone and desktop lanes; port of the mobile app's (auth)/dob.

   Google signups collect no date of birth, so resolveSignInDest
   and DobGate send anyone without one here before they land
   anywhere; the same screen backfills accounts created before
   the 18+ gate. The check is validateDob (18+), the store is
   patch_v43 `account_dob` (owner/admin only), and a saved DOB
   sends the user on to `next` — this screen never asks twice.

   There is deliberately no way out of this screen except saving
   (no back control in either lane) or signing out elsewhere;
   enforcement does not rely on this screen — DobGate sends a
   signed-in customer/provider with no DOB back here.

   TODO i18n: mobile uses auth.dobTitle/auth.dobBody/auth.dob/
   auth.dobHint/auth.dobSave; web i18n has no auth.* keys yet, so
   English strings for now (no machine-translated Urdu).
   ============================================================ */

export function DobForm({ lane }: { lane: "phone" | "web" }) {
  const router = useRouter();
  const search = useSearchParams();
  const { user, loading, hasDob, dobLoading } = useUser();

  const [dob, setDob] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rawNext = safeNext(search.get("next"));
  // Never bounce back into the gate itself.
  const dest = rawNext.startsWith("/dob") ? "/" : rawNext;

  // Signed out: this gate is for signed-in users only.
  useEffect(() => {
    if (!loading && !user) {
      router.replace(`/signin/?next=${encodeURIComponent(`/dob/?next=${encodeURIComponent(dest)}`)}`);
    }
  }, [loading, user, dest, router]);

  // Already has a DOB (e.g. saved in another tab): never ask twice.
  useEffect(() => {
    if (!loading && !dobLoading && user && hasDob) {
      router.replace(dest);
    }
  }, [loading, dobLoading, user, hasDob, dest, router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!user || busy) return;
    const check = validateDob(dob);
    if (!check.ok) {
      setError(check.error ?? "Enter a valid date of birth.");
      return;
    }
    setBusy(true);
    setError(null);
    const err = await saveDateOfBirth(createClient(), user.id, dob.trim());
    setBusy(false);
    if (err) {
      setError(err);
      return;
    }
    // DobGate re-reads account_dob on the route change, so it sees
    // the saved DOB immediately and does not bounce back here.
    router.replace(dest);
    router.refresh();
  }

  if (loading || dobLoading || !user) {
    return lane === "phone" ? (
      <div className="empty-k">
        <div className="spin" role="status" aria-label="Loading" />
        <small>Loading…</small>
      </div>
    ) : (
      <p className="text-sm text-muted-foreground" role="status">
        Loading…
      </p>
    );
  }

  const fields = (
    <>
      {error &&
        (lane === "phone" ? (
          <div className="note bad">
            <KIcon name="alert" />
            <p>{error}</p>
          </div>
        ) : (
          <p className="rounded-xl bg-destructive-light p-3 text-sm font-medium text-destructive">
            {error}
          </p>
        ))}

      {/* A calendar, not a masked text field: this is a hard gate, and
          typing YYYY-MM-DD for a date twenty years back is where people
          got stuck. <DateField> is never a text input — see its header. */}
      <DateField
        flat
        icon="clock"
        placeholder="Date of birth"
        label="Date of birth"
        value={dob}
        onChange={setDob}
        invalid={dob.length > 0 && !validateDob(dob).ok}
      />
      {lane === "phone" ? (
        <small>You must be 18 or older to use Karighar.</small>
      ) : (
        <p className="text-xs text-muted-foreground">
          You must be 18 or older to use Karighar.
        </p>
      )}

      <button
        type="submit"
        disabled={busy || dob.trim().length === 0}
        className={lane === "phone" ? "btn wide" : undefined}
        style={
          lane === "web"
            ? {
                width: "100%",
                height: 48,
                border: 0,
                borderRadius: 999,
                background: "var(--act)",
                color: "#fff",
                font: "800 15px var(--f-body)",
                cursor: busy || !dob ? "not-allowed" : "pointer",
                opacity: busy || !dob ? 0.5 : 1,
              }
            : undefined
        }
      >
        {busy ? "Please wait…" : "Save date of birth"}
      </button>
    </>
  );

  if (lane === "phone") {
    return (
      <form
        onSubmit={submit}
        style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 24 }}
      >
        <h2 style={{ fontSize: 26 }}>Confirm your date of birth</h2>
        <small>
          Karighar is for adults only. Add your date of birth to continue — we
          only ask once.
        </small>
        {fields}
      </form>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">
          Confirm your date of birth
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Karighar is for adults only. Add your date of birth to continue — we
          only ask once.
        </p>
      </div>
      {fields}
    </form>
  );
}
