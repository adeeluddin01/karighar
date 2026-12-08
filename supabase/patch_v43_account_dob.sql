-- ============================================================
-- KARIGHAR — patch v43: account date of birth (the 18+ gate)
-- Run ONCE in the Supabase SQL editor. Idempotent.
--
-- WHY THIS IS URGENT
-- ------------------
-- The mobile app has always read and written `account_dob`, but the table
-- was never created. The failure is silent and total:
--
--   1. On sign-in, useSession queries account_dob. The table is missing, so
--      the query errors, `data` comes back null, and `hasDob` is set to
--      false. The code does that deliberately — "fail closed", because a
--      lookup failure must not let an unverified account through the gate.
--   2. app/(app)/_layout.tsx sees `hasDob === false` and redirects to /dob.
--   3. The user enters their date of birth. saveDateOfBirth() upserts into
--      account_dob, which fails for the same reason.
--   4. There is no way forward. Every signed-in user is stuck on the date of
--      birth screen permanently, and a Play reviewer signing in with the
--      test account hits exactly this.
--
-- Creating the table ends the trap: the upsert succeeds, `hasDob` becomes
-- true, and the gate releases.
--
-- WHY A SEPARATE TABLE, NOT A COLUMN ON `profiles`
-- ------------------------------------------------
-- `profiles` is readable by other people in several places — a pro sees a
-- customer's name once assigned, public_provider_profiles exposes rows to
-- anonymous visitors. A date of birth is identity data and belongs to nobody
-- but its owner and an admin, so it lives in its own table with its own
-- policies rather than inheriting whatever `profiles` currently allows.
-- ============================================================


-- ------------------------------------------------------------
-- 1. The table
-- ------------------------------------------------------------
-- profile_id is both the primary key and the foreign key: one row per
-- account, and it disappears with the account. This is also what makes
-- `upsert(..., { onConflict: "profile_id" })` in authActions.ts work.
create table if not exists account_dob (
  profile_id  uuid primary key references profiles(id) on delete cascade,
  dob         date not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table account_dob enable row level security;


-- ------------------------------------------------------------
-- 2. The 18+ rule, enforced in the database
-- ------------------------------------------------------------
-- validateDob() in the app checks this too, but the app is not the security
-- boundary: the anon key ships inside the APK, so a hand-written request can
-- skip every line of client code. The gate is only real if Postgres refuses
-- the row. Added as a named constraint so a re-run does not duplicate it.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'account_dob_adult'
  ) then
    alter table account_dob
      add constraint account_dob_adult
      check (dob <= (current_date - interval '18 years'));
  end if;
end $$;

-- A date of birth in the future, or implausibly far back, is a typo rather
-- than a person.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'account_dob_sane'
  ) then
    alter table account_dob
      add constraint account_dob_sane
      check (dob > date '1900-01-01' and dob <= current_date);
  end if;
end $$;


-- ------------------------------------------------------------
-- 3. Policies — owner and admin only
-- ------------------------------------------------------------
-- Dropped first so this file can be re-run safely.
drop policy if exists account_dob_select on account_dob;
drop policy if exists account_dob_insert on account_dob;
drop policy if exists account_dob_update on account_dob;

-- Read: your own row, or any row if you are an admin. No peer access at all
-- — unlike a name or phone, a pro never needs a customer's date of birth.
create policy account_dob_select on account_dob
  for select
  using (profile_id = auth.uid() or is_admin());

-- Write: only your own row, and only for yourself. `with check` is what stops
-- a caller inserting a row keyed to somebody else's profile_id.
create policy account_dob_insert on account_dob
  for insert
  with check (profile_id = auth.uid());

-- Update exists because the app upserts: a user correcting a typo on the
-- gate screen writes the same primary key a second time.
create policy account_dob_update on account_dob
  for update
  using (profile_id = auth.uid())
  with check (profile_id = auth.uid());

-- Deliberately no delete policy. Clearing your date of birth would put you
-- back behind the gate with no way to tell that apart from never having set
-- it. Account deletion removes the row through the cascade above.


-- ------------------------------------------------------------
-- 4. Keep updated_at honest
-- ------------------------------------------------------------
create or replace function account_dob_touch()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists account_dob_touch on account_dob;
create trigger account_dob_touch
  before update on account_dob
  for each row execute function account_dob_touch();


-- ------------------------------------------------------------
-- 5. Check it worked
-- ------------------------------------------------------------
-- Should return one row describing the table.
-- select * from information_schema.tables where table_name = 'account_dob';
