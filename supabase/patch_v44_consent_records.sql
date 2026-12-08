-- ============================================================
-- KARIGHAR — patch v44: consent records
-- Run ONCE in the Supabase SQL editor. Idempotent.
--
-- WHY
-- ---
-- The first-launch privacy notice writes a row here when someone taps Accept
-- or Decline. The table was never created, so the insert fails and the user
-- gets an error the moment they try to accept the privacy policy — the first
-- interactive thing the app asks of them.
--
-- The banner itself is resilient: the LOCAL record is the gate, so a failed
-- insert never traps anyone behind the notice. But recordConsent() throws so
-- the failure is surfaced rather than silently swallowed, and that throw is
-- the error on screen.
--
-- WHAT A ROW MEANS
-- ----------------
-- "This person was shown version X of the policy and chose Y, at this time."
-- It is an audit trail, not a feature: if someone later asks what they were
-- told and when, this is the answer. Rows are therefore append-only — see
-- the policies below.
--
-- MATCHES THE CLIENT EXACTLY. src/lib/consent.ts inserts
--   { user_id, choice, policy_version }
-- and nothing else. Do not add NOT NULL columns without a default, or that
-- insert starts failing again.
-- ============================================================


-- ------------------------------------------------------------
-- 1. The table
-- ------------------------------------------------------------
create table if not exists public.consent_records (
  id              uuid primary key default gen_random_uuid(),

  -- NULLABLE ON PURPOSE. The notice is shown to guests as well as signed-in
  -- users, and a guest has no profile to point at. A null row still records
  -- that a device was shown the policy and what it chose.
  user_id         uuid references public.profiles (id) on delete set null,

  -- 'foreground-only' never reaches the database: consent.ts treats it as a
  -- local-only choice. Constrained to what the client can actually send.
  choice          text not null check (choice in ('accepted', 'declined')),

  -- CONSENT_VERSION from consent.ts, e.g. '2026-11-22'. Kept as text rather
  -- than a date because it is a version label that happens to look like one.
  policy_version  text not null,

  created_at      timestamptz not null default now()
);

create index if not exists consent_records_user_id_idx
  on public.consent_records (user_id);

-- Answering "what did this person last agree to?" is the common read.
create index if not exists consent_records_user_created_idx
  on public.consent_records (user_id, created_at desc);

alter table public.consent_records enable row level security;


-- ------------------------------------------------------------
-- 2. Policies
-- ------------------------------------------------------------
drop policy if exists consent_records_insert on public.consent_records;
drop policy if exists consent_records_select on public.consent_records;

-- Insert: anyone, including an anonymous visitor, because the notice appears
-- before sign-in. The check is what stops abuse: you may write a row for
-- yourself or for nobody, never one attributed to another account.
create policy consent_records_insert on public.consent_records
  for insert
  with check (user_id is null or user_id = auth.uid());

-- Read: your own rows, or any row if you are an admin. Nobody reads another
-- user's consent history.
create policy consent_records_select on public.consent_records
  for select
  using (user_id = auth.uid() or is_admin());

-- Deliberately NO update and NO delete policy, for anyone including admins.
-- An audit trail you can edit is not an audit trail. If the policy changes,
-- CONSENT_VERSION is bumped and a NEW row is written; the old one stands as
-- the record of what was agreed at the time.


-- ------------------------------------------------------------
-- 3. Check it worked
-- ------------------------------------------------------------
-- select * from information_schema.tables where table_name = 'consent_records';
