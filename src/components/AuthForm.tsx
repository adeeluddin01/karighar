"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { resolveSignInDest } from "@/lib/roleHome";
import {
  CONFIRM_EMAIL_NOTICE,
  authErrorMessage,
  signInWithEmail,
  signUpWithEmail,
  startGoogleOAuth,
} from "@/lib/authActions";
import { Button, Card, Field, Input } from "@/components/ui";
import { Logo } from "@/components/Logo";
import { safeNext } from "@/lib/siteUrl";
import { LIMITS } from "@/lib/validate";
import { DateField } from "@/components/kg/DateField";
import { validateDob } from "@/lib/dob";

export function AuthForm({ mode }: { mode: "signin" | "signup" }) {
  const router = useRouter();
  const search = useSearchParams();
  const next = safeNext(search.get("next"));
  const asProvider = search.get("role") === "provider";

  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [dob, setDob] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // /auth/callback/ sends failures here as ?error=. Nothing read that param
  // before, so a failed sign-in just redisplayed an empty form.
  const arrivalError = search.get("error");

  const dest = asProvider ? "/pro/onboarding" : next;

  async function google() {
    setError(null);
    const { error } = await startGoogleOAuth(createClient(), dest);
    if (error) setError(error.message);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    const supabase = createClient();

    if (mode === "signup") {
      // 18+ gate (H2) before submit; signUpWithEmail checks again.
      const dobCheck = validateDob(dob);
      if (!dobCheck.ok) {
        setError(dobCheck.error ?? "Enter a valid date of birth.");
        setBusy(false);
        return;
      }
      const result = await signUpWithEmail(
        supabase,
        { email, password, fullName, phone, dob, asProvider },
        dest
      );
      if (result.kind === "error") {
        setError(result.message);
        setBusy(false);
        return;
      }
      if (result.kind === "confirm-email") {
        setNotice(CONFIRM_EMAIL_NOTICE);
        setBusy(false);
        return;
      }
      router.push(dest);
      router.refresh();
    } else {
      const { data, error } = await signInWithEmail(supabase, email, password);
      if (error) {
        setError(error.message);
        setBusy(false);
        return;
      }
      // A provider or admin belongs in their own area, not the customer Home.
      router.push(await resolveSignInDest(supabase, data.user.id, next));
      router.refresh();
    }
  }

  return (
    <Card className="mx-auto w-full max-w-sm">
      <Logo size={52} className="mb-4" />
      <h1 className="text-2xl font-extrabold tracking-tight">
        {mode === "signup"
          ? asProvider
            ? "Join KARIGHAR as a Pro"
            : "Create your account"
          : "Welcome back"}
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {mode === "signup"
          ? "It takes less than a minute."
          : "Sign in to book and track services."}
      </p>

      {arrivalError && (
        <p className="mt-4 rounded-xl bg-destructive-light p-3 text-sm font-medium text-destructive">
          {authErrorMessage(arrivalError)}
        </p>
      )}

      <button
        type="button"
        onClick={google}
        className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl border border-border py-2.5 text-sm font-semibold hover:bg-secondary"
      >
        <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
          <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.4 29.3 35 24 35c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.6 5.1 29.6 3 24 3 12.4 3 3 12.4 3 24s9.4 21 21 21c10.5 0 20-7.6 20-21 0-1.2-.1-2.3-.4-3.5z"/>
          <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.6 5.1 29.6 3 24 3 16 3 9.1 7.6 6.3 14.7z"/>
          <path fill="#4CAF50" d="M24 45c5.2 0 10-2 13.6-5.2l-6.3-5.3C29.2 36 26.7 37 24 37c-5.3 0-9.7-2.6-11.3-7l-6.5 5C9 40.3 15.9 45 24 45z"/>
          <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.3-2.3 4.2-4 5.5l6.3 5.3C41 36.3 44 30.8 44 24c0-1.2-.1-2.3-.4-3.5z"/>
        </svg>
        Continue with Google
      </button>

      <div className="my-4 flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" /> or {mode === "signup" ? "sign up" : "sign in"} with email
        <span className="h-px flex-1 bg-border" />
      </div>

      <form onSubmit={submit} className="space-y-4">
        {mode === "signup" && (
          <>
            <Field label="Full name">
              <Input
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                autoComplete="name"
                maxLength={LIMITS.fullName}
                placeholder="Ahmed Khan"
              />
            </Field>
            <Field label="Phone number" hint="We use this to coordinate your service.">
              <Input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
                placeholder="03XX-XXXXXXX"
                inputMode="tel"
                autoComplete="tel"
                maxLength={18}
              />
            </Field>
            {/* Calendar only, never a text input — see DateField. */}
            <Field label="Date of birth" hint="You must be 18 or older to create an account.">
              <DateField
                placeholder="Date of birth"
                label="Date of birth"
                value={dob}
                onChange={setDob}
                invalid={dob.length > 0 && !validateDob(dob).ok}
              />
            </Field>
          </>
        )}
        <Field label="Email">
          <Input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="email"
            placeholder="you@email.com"
          />
        </Field>
        <Field label="Password">
          <Input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={6}
            autoComplete={mode === "signup" ? "new-password" : "current-password"}
            placeholder="At least 6 characters"
          />
        </Field>

        {error && <p className="errtxt">{error}</p>}
        {notice && (
          <p className="rounded-xl bg-warning-light p-3 text-sm text-warning-foreground">{notice}</p>
        )}

        <Button type="submit" disabled={busy} className="w-full">
          {busy ? "Please wait…" : mode === "signup" ? "Create account" : "Sign in"}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        {mode === "signup" ? (
          <>
            Already have an account?{" "}
            <Link href={`/signin/?next=${encodeURIComponent(next)}`} className="font-semibold text-primary">
              Sign in
            </Link>
          </>
        ) : (
          <>
            New to KARIGHAR?{" "}
            <Link href={`/signup/?next=${encodeURIComponent(next)}`} className="font-semibold text-primary">
              Create an account
            </Link>
          </>
        )}
      </p>
    </Card>
  );
}
