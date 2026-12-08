import type { SupabaseClient } from "@supabase/supabase-js";
import {
  firstError,
  normalizePkPhone,
  validateEmail,
  validateName,
  validatePassword,
  validatePhone,
} from "./validate";
import { authRedirect } from "./siteUrl";
import { validateDob } from "./dob";

/* ============================================================
   The auth calls, in one place.

   The same email/password sign-up and sign-in logic was written out three
   times — the desktop form, the phone form and the in-place booking gate —
   which is how all three ended up missing `emailRedirectTo` and how the role
   came to be dropped on a confirmed-email signup. Components keep their own
   markup and state; the Supabase calls live here.
   ============================================================ */

export type SignUpInput = {
  email: string;
  password: string;
  fullName: string;
  phone: string;
  /** YYYY-MM-DD. 18+ gate (compliance H2): validated here and in the form. */
  dob: string;
  asProvider?: boolean;
};

export type SignUpResult =
  | { kind: "session"; userId: string }
  | { kind: "confirm-email" }
  | { kind: "error"; message: string };

/**
 * Create an account.
 *
 * Two things that used to go wrong:
 *
 * - `emailRedirectTo` was never sent, so GoTrue built the confirmation link
 *   from the dashboard's Site URL — which is why the email pointed at
 *   localhost. (The URL must also be on the project's Redirect URLs
 *   allow-list, or GoTrue silently falls back to Site URL anyway.)
 * - The chosen role was only written *after* sign-up, by updating `profiles`.
 *   With email confirmation on there is no session yet, so that update never
 *   ran and the role — along with the name and phone — was lost. They now
 *   travel in user metadata, and `handle_new_user()` applies them when the
 *   account is created.
 */
export async function signUpWithEmail(
  supabase: SupabaseClient,
  input: SignUpInput,
  next = "/"
): Promise<SignUpResult> {
  // All four fields are checked here rather than in the forms, because there
  // are three near-identical sign-up forms (the desktop card, the phone lane
  // and the in-booking gate) and they had already drifted apart once. The
  // password rule in particular existed only as `minLength` on the input,
  // which nothing but a real form submit honours.
  // 18+ gate (H2): checked here as well as in the forms, so every caller
  // enforces the same rule (mirrors mobile signUpWithEmail).
  const dobCheck = validateDob(input.dob);
  if (!dobCheck.ok) {
    return { kind: "error", message: dobCheck.error ?? "Enter a valid date of birth." };
  }

  const bad = firstError(
    validateName(input.fullName),
    validatePhone(input.phone),
    validateEmail(input.email),
    validatePassword(input.password)
  );
  if (bad) return { kind: "error", message: bad };

  // Non-null by validatePhone above; `!` would be a lie the next reader has
  // to verify, so re-derive it instead.
  const normPhone = normalizePkPhone(input.phone);
  if (!normPhone) {
    return {
      kind: "error",
      message: "Enter a valid Pakistani mobile number, e.g. 0300 1234567",
    };
  }

  const role = input.asProvider ? "provider" : "customer";
  const { data, error } = await supabase.auth.signUp({
    email: input.email.trim(),
    password: input.password,
    options: {
      emailRedirectTo: authRedirect(next),
      // `dob` travels in metadata so handle_new_user() (patch_v43) can
      // store it in `account_dob` when the account is created — with
      // email confirmation on there is no session yet, so no client
      // write can do it. NOTE: v43 stores the date of birth in the
      // `account_dob` satellite table (profile_id, dob), NOT as a
      // column on `profiles` — a job peer reads the whole profiles
      // row, and a date of birth must never travel with it.
      data: { full_name: input.fullName.trim(), phone: normPhone, role, dob: input.dob.trim() },
    },
  });

  if (error) return { kind: "error", message: error.message };

  // No session means a confirmation email is on its way; the DB trigger owns
  // the profile fields until the user comes back through /auth/callback/.
  if (!data.session) return { kind: "confirm-email" };

  // Signed in straight away (confirmation disabled). The trigger has already
  // written these, but it cannot know the role chosen in *this* tab if the
  // metadata round trip was skipped, so keep the explicit write.
  await supabase
    .from("profiles")
    .update({ full_name: input.fullName.trim(), phone: normPhone, role })
    .eq("id", data.session.user.id);

  // Signed in straight away (confirmation disabled). The trigger has
  // already written the DOB, but store it explicitly as well — and
  // surface a failure honestly instead of silently skipping it: the
  // account exists, but the DOB gate will ask for it again on sign-in.
  const dobError = await saveDateOfBirth(supabase, data.session.user.id, input.dob.trim());
  if (dobError) {
    return {
      kind: "error",
      message: `Your account was created but we couldn't save your date of birth (${dobError}). Sign in and you'll be asked for it again.`,
    };
  }

  return { kind: "session", userId: data.session.user.id };
}

/**
 * Whether this account already has a date of birth on file (patch_v43).
 * Google signups arrive with none — the DOB gate sends them to /dob to
 * fill it in before they land anywhere. Fail-closed like mobile: a
 * missing table / failed lookup reads as "no DOB".
 */
export async function hasDateOfBirth(
  supabase: SupabaseClient,
  userId: string
): Promise<boolean> {
  const { data } = await supabase
    .from("account_dob")
    .select("profile_id")
    .eq("profile_id", userId)
    .maybeSingle();
  return !!data;
}

/**
 * Store a user's date of birth (patch_v43 `account_dob`, owner/admin
 * only). Used on the signed-in paths — email signup above, and the /dob
 * gate screen Google signups go through, since OAuth collects no date
 * of birth at all. Returns an error sentence, or null. A failure is
 * returned, never swallowed.
 */
export async function saveDateOfBirth(
  supabase: SupabaseClient,
  userId: string,
  dob: string
): Promise<string | null> {
  const check = validateDob(dob);
  if (!check.ok) return check.error ?? "Enter a valid date of birth.";
  const { error } = await supabase
    .from("account_dob")
    .upsert({ profile_id: userId, dob: dob.trim() }, { onConflict: "profile_id" });
  return error ? error.message : null;
}

export async function signInWithEmail(
  supabase: SupabaseClient,
  email: string,
  password: string
) {
  return supabase.auth.signInWithPassword({ email: email.trim(), password });
}

/**
 * Start the Google OAuth redirect.
 *
 * The trailing slash matters: with `trailingSlash: true` the export is
 * `auth/callback/index.html`, so `/auth/callback?next=…` takes a 301 that can
 * drop the query string, and the un-slashed form may not match the project's
 * Redirect URLs allow-list either.
 */
export async function startGoogleOAuth(supabase: SupabaseClient, next = "/") {
  return supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: authRedirect(next) },
  });
}

/**
 * Human text for an `?error=` code handed back by /auth/callback/. Nothing
 * used to read that param at all, so a failed sign-in just redisplayed an
 * empty form with no explanation.
 */
export function authErrorMessage(code: string): string {
  switch (code) {
    case "oauth_denied":
    case "access_denied":
      return "Sign-in was cancelled. Try again, or use your email and password.";
    case "link_expired":
      return "That confirmation link has expired. Sign in to have a new one sent.";
    case "wrong_browser":
      return "Open the link in the browser you signed up in — or just sign in with your password below.";
    case "no_credentials":
      return "That sign-in link was incomplete. Please try again.";
    case "oauth":
      return "We couldn't finish signing you in. Please try again.";
    default:
      return "We couldn't finish signing you in. Please try again.";
  }
}

/** The signup confirmation notice. */
// Deliberately neutral about whether the address was already registered:
// Supabase returns a decoy user with no error for an existing email, so
// saying "account created" would leak which addresses have accounts.
export const CONFIRM_EMAIL_NOTICE =
  "Almost there — if that address is new, we've sent it a confirmation link. Open it to finish signing up.";
