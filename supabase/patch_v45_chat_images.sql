-- ============================================================
-- KARIGHAR — patch v45: image messages in job chat
--
-- Run ONCE in the Supabase SQL editor. The app does not apply this.
-- Everything below is idempotent, so running it twice is harmless.
--
-- !! CHECK THE NUMBER BEFORE YOU MERGE THIS UPSTREAM !!
-- "v44" is already double-booked across the two lanes: in THIS repo
-- patch_v44 is consent_records, while the WEB repo's patch_v44 is a
-- different patch entirely (chat_reports / chat_blocks /
-- chat_block_guard — see src/lib/chatSafety.ts, which documents it).
-- The authoritative schema.sql lives in the web repo, so "v45" may be
-- taken there too. Reconcile the number when merging. Going forward,
-- consider a `patch_m01_`-style prefix for mobile-originated patches so
-- the two sequences can never collide again.
--
-- WHAT THIS ADDS
--   1. messages.image_path / image_w / image_h, and `text` becomes
--      NULLABLE — guarded by a CHECK that every row still carries text
--      OR an image.
--   2. A PRIVATE `chat-images` bucket, readable and writable only by the
--      two people on the job named in the object's first path segment.
--   3. An OPTIONAL trigger refusing new messages on a closed job.
--
-- AFTER RUNNING IT, DO SECTION 4. One existing policy can silently
-- break image messages and this patch deliberately does not rewrite it.
-- ============================================================


-- ------------------------------------------------------------
-- 1. messages
-- ------------------------------------------------------------

alter table public.messages add column if not exists image_path text;
alter table public.messages add column if not exists image_w    int;
alter table public.messages add column if not exists image_h    int;

-- `text` was NOT NULL. An image-only message has no text.
alter table public.messages alter column text drop not null;

-- ...but a message must carry SOMETHING. A row with neither renders as an
-- empty bubble, and sanitizeMessageRow (lib/chatSafety.ts) drops it — so
-- the sender would watch their message vanish with no error. Guarded
-- rather than bare, because there is no `add constraint if not exists`.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'messages_has_content'
      and conrelid = 'public.messages'::regclass
  ) then
    alter table public.messages add constraint messages_has_content check (
      (text is not null and length(btrim(text)) > 0)
      or (image_path is not null and length(btrim(image_path)) > 0)
    );
  end if;
end $$;

-- The object key MUST begin with the job id. That first segment is the
-- only thing the storage policies in section 2 can authorise from, so a
-- row pointing anywhere else would be an image nobody could read.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'messages_image_path_shape'
      and conrelid = 'public.messages'::regclass
  ) then
    alter table public.messages add constraint messages_image_path_shape check (
      image_path is null or image_path like (job_id::text || '/%')
    );
  end if;
end $$;

-- Every read of this table is (job_id, created_at): the thread query
-- orders by it, and the inbox takes the newest per job.
create index if not exists messages_job_created_idx
  on public.messages (job_id, created_at);


-- ------------------------------------------------------------
-- 2. The private bucket
--
-- NOT public, unlike `avatars`. An avatar is meant to be seen; a photo of
-- the inside of someone's house, exchanged between two strangers who met
-- through a booking, is not. The app reads these through short-lived
-- signed URLs (lib/chatImage.ts).
-- ------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-images', 'chat-images', false, 3145728,
        array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public             = false,
      file_size_limit    = 3145728,
      allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

-- Am I one of the two people on this job?
create or replace function public.is_job_peer(p_job uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.jobs j
    where j.id = p_job
      and (j.customer_id = auth.uid() or j.provider_id = auth.uid())
  );
$$;

drop policy if exists chat_images_read   on storage.objects;
drop policy if exists chat_images_insert on storage.objects;

-- NOTE the regex guard before each ::uuid cast, and do not remove it. A
-- policy predicate that RAISES does not evaluate to false — it fails the
-- whole statement. One object whose first segment is not a uuid would
-- otherwise take the entire bucket down for every user.
create policy chat_images_read on storage.objects
  for select using (
    bucket_id = 'chat-images'
    and name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/'
    and public.is_job_peer(((storage.foldername(name))[1])::uuid)
  );

create policy chat_images_insert on storage.objects
  for insert with check (
    bucket_id = 'chat-images'
    and owner = auth.uid()
    and name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/'
    and public.is_job_peer(((storage.foldername(name))[1])::uuid)
  );

-- Deliberately NO update and NO delete policy for clients. Chat is
-- send-only by design (see the header of components/kg/ChatSheet.tsx) and
-- images follow the same rule. The delete-account edge function and the
-- retention job use the service key and bypass RLS.


-- ------------------------------------------------------------
-- 3. OPTIONAL — refuse new messages on a closed job
--
-- The app already enforces this (lib/chatGate.ts): once a job is
-- completed, paid, rated, cancelled or disputed, the composer is replaced
-- by a read-only note and the history stays visible. That is a UX gate,
-- not a security control.
--
-- !! THIS CHANGES BEHAVIOUR FOR THE WEB APP TOO !! If the web lane
-- currently lets either party message on a finished job, enabling this
-- breaks it with a raw Postgres error rather than a designed empty state.
-- Coordinate with the web repo first. Left commented out on purpose.
-- ------------------------------------------------------------

-- create or replace function public.messages_job_open_guard()
-- returns trigger
-- language plpgsql
-- security definer
-- set search_path = public
-- as $$
-- begin
--   if exists (
--     select 1 from public.jobs j
--     where j.id = new.job_id
--       and j.status in ('completed', 'cancelled', 'paid', 'rated', 'disputed')
--   ) then
--     raise exception 'This job is closed, so its chat is read-only.';
--   end if;
--   return new;
-- end $$;
--
-- drop trigger if exists messages_job_open_t on public.messages;
-- create trigger messages_job_open_t before insert on public.messages
--   for each row execute function public.messages_job_open_guard();


-- ------------------------------------------------------------
-- 4. DO THIS BY HAND AFTER RUNNING THE ABOVE
--
-- This patch deliberately does NOT redefine the existing RLS on
-- public.messages. Those policies live in the web repo's schema.sql, and
-- rewriting them blind from here could lock both parties out of their own
-- chat. But an INSERT policy carrying an explicit `text is not null`
-- clause would now refuse every image-only message — silently, since the
-- app restores the draft and shows no error. So run this and read it:
--
--   select polname, cmd, qual, with_check
--     from pg_policies where tablename = 'messages';
--
-- If any policy mentions `text`, relax it to allow a null text alongside a
-- non-null image_path, and mirror that change in the web repo.
--
-- Then confirm the rest landed:
--
--   select column_name, is_nullable from information_schema.columns
--     where table_name = 'messages' and table_schema = 'public';
--   select id, public, file_size_limit from storage.buckets
--     where id = 'chat-images';
--
-- And one more, which this patch cannot do: run_retention_cleanup() (web
-- repo, patch v39) deletes chat messages 12 months after a job ends, but
-- knows nothing about storage objects — so deleted rows would orphan their
-- images in the bucket forever, against the policy stated in
-- src/lib/retention.ts. Extend that function to delete the matching
-- storage.objects rows.
-- ------------------------------------------------------------
