# Supabase port notes — mobile → web (2026-12-08)

Files in this commit are byte-identical copies of the mobile repo
(`adeeluddin01/Karighar-mobile`, branch `master`, HEAD `3ed20c75`,
2026-11-29), verified by git-blob SHA against the mobile repo before
copying. Nothing in them was edited.

## What was copied

- `patch_v43_account_dob.sql` — `account_dob` table, 18+ gate (DOB).
- `patch_v44_consent_records.sql` — `consent_records` audit table.
- `patch_v45_chat_images.sql` — `messages.image_path/image_w/image_h`,
  nullable `text`, private `chat-images` bucket. The optional
  closed-job trigger stays commented out (see the file's §3).
- `push_tokens.sql` — `push_tokens` table + `notify_push()` trigger
  (pg_net → `send-push` Edge Function).
- `functions/delete-account/index.ts` — account-deletion Edge Function.
- `functions/send-push/index.ts` — Expo push fan-out Edge Function.

## Verification done before this commit (2026-12-08)

- All 4 SQL files parse cleanly (pglast / libpg_query): 13, 8, 13 and
  15 statements.
- No object-name collisions with web `schema.sql` or patches v2–v35
  (`account_dob`, `consent_records`, `push_tokens`, `chat-images`,
  `chat_reports`, `notify_push`, `request_account_deletion`,
  `run_retention_cleanup`, `mask_cnic` — none present in the web repo).
- All dependencies exist in the web schema: `profiles(id)`,
  `is_admin()`, `messages(job_id uuid, text not null)`,
  `jobs(customer_id, provider_id)`,
  `notifications(user_id, title, body, job_id, type)`.
- patch_v45 §4 check: the web `msg_insert` policy (patch_v27) carries
  **no** `text is not null` clause, so image-only messages will pass
  the INSERT policy. No policy change needed.
- No secret literals in any copied file (service-role key is referenced
  only as a server-side setting name in `push_tokens.sql`).
- All four patches are idempotent (`IF NOT EXISTS` / guarded `DO`
  blocks / `DROP ... IF EXISTS`), so re-running them is harmless.

## Things this commit does NOT do

- **It does not apply anything to the database.** SQL patches are
  applied by hand in the Supabase SQL editor; Edge Functions need
  `supabase functions deploy delete-account` and
  `supabase functions deploy send-push --no-verify-jwt`.
- **v36–v42 are still missing from both repos.** The mobile repo's
  comments reference web patches v37 (receipts), v38 (deletion worker),
  v39 (retention), v40 (`mask_cnic`), but no v36–v42 files exist in
  either repo — they were applied to the live database only. They
  cannot be copied until someone commits them.
- **`delete-account` will not work until v38 exists.** It calls the
  `request_account_deletion` RPC (the v38 worker). That worker is not
  in either repo; until it is committed and applied, invoking the
  function fails and the client reports the failure honestly.
- **`push_tokens.sql` needs server-side settings** before push works:
  `app.settings.edge_url` and `app.settings.service_role_key` (see the
  file's §2 comment). Unconfigured, the trigger is a no-op by design.
- **patch_v45 follow-up still open:** `run_retention_cleanup()` (v39)
  deletes chat messages 12 months after a job ends but does not delete
  their `chat-images` objects — extend it when v39 is committed.

## Known numbering collision — read before merging

Mobile `patch_v44` is `consent_records`. The mobile repo's
`chatSafety.ts` documents a *different* web `patch_v44`
(`chat_reports` / `chat_blocks` / `chat_block_guard`), but no such
file exists in the web repo today. If that patch is ever committed to
the web repo, it must not reuse the `patch_v44_` name — use the
`patch_m01_`-style prefix the mobile patch_v45 header suggests for
mobile-originated patches.
