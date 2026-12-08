-- ============================================================
-- Push notification delivery.
--
-- Run this once against the Karighar project (SQL Editor, or psql).
--
-- The app already writes a `notifications` row for every event worth
-- telling someone about. This adds the two missing pieces:
--   1. somewhere to keep each device's Expo push token;
--   2. a trigger that pings an Edge Function whenever a notification row is
--      inserted, so the function can fan it out to that user's devices.
-- ============================================================

-- ---------- 1. device tokens ----------

create table if not exists public.push_tokens (
  token       text primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  platform    text not null check (platform in ('ios', 'android')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists push_tokens_user_id_idx on public.push_tokens (user_id);

alter table public.push_tokens enable row level security;

-- A device may only ever see or touch its own user's tokens. The Edge
-- Function reads them with the service role, which bypasses RLS.
drop policy if exists push_tokens_select_own on public.push_tokens;
create policy push_tokens_select_own on public.push_tokens
  for select using (auth.uid() = user_id);

drop policy if exists push_tokens_insert_own on public.push_tokens;
create policy push_tokens_insert_own on public.push_tokens
  for insert with check (auth.uid() = user_id);

drop policy if exists push_tokens_update_own on public.push_tokens;
create policy push_tokens_update_own on public.push_tokens
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Deliberately permissive on delete: signing out removes the row by token,
-- and the row may belong to the user who is on their way out.
drop policy if exists push_tokens_delete_own on public.push_tokens;
create policy push_tokens_delete_own on public.push_tokens
  for delete using (auth.uid() = user_id);


-- ---------- 2. fan a new notification out to the user's devices ----------
--
-- pg_net makes the HTTP call asynchronously, so a slow push service can
-- never block or fail the insert that triggered it.

create extension if not exists pg_net with schema extensions;

-- Settings the trigger needs. Set them once, as the postgres role:
--
--   alter database postgres
--     set app.settings.edge_url = 'https://<project-ref>.functions.supabase.co';
--   alter database postgres
--     set app.settings.service_role_key = '<service-role key>';
--
-- The service-role key lives only here, server-side. It must never reach
-- the app bundle.

create or replace function public.notify_push()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  edge_url text := current_setting('app.settings.edge_url', true);
  svc_key  text := current_setting('app.settings.service_role_key', true);
begin
  -- Unconfigured is not an error: the app works fine without push.
  if edge_url is null or svc_key is null then
    return new;
  end if;

  perform net.http_post(
    url     := edge_url || '/send-push',
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'Authorization', 'Bearer ' || svc_key
               ),
    body    := jsonb_build_object(
                 'user_id', new.user_id,
                 'title',   new.title,
                 'body',    new.body,
                 'job_id',  new.job_id,
                 'type',    new.type
               )
  );

  return new;
end;
$$;

drop trigger if exists notifications_push on public.notifications;
create trigger notifications_push
  after insert on public.notifications
  for each row execute function public.notify_push();
