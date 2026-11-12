# Release 9 report (2026-11-12, Rulings EN770, EN799)

Status: **READY.** release/r9 `46cf874a` is cut from feat e6f106cc in lane 2 and merged with origin/main 8ca795f0 (Release 8.1) cleanly: no conflict, no file changed by the merge. The identity diff from e6f106cc is only the dropped ledger and SDD skill (1,929 paths) and the two reverted port files. **10 migrations** are new to staging, all after `20261110142407`: **no re-stamp**. The gate passed in one hold of the lock, every step first time: `npm ci`, `db reset` (453 migrations), `seed:packs`, whole unit **457 files, 10,414 tests**, typecheck, lint, build, the writer spec on the build **21/21** and `csp.spec` on the build **12/12** (three browsers each). The old app on the new database breaks only contact search until the deploy: **push first, then deploy at once**. Nothing reaches a real person by itself.

Nothing is pushed. Renan's yes (shown the migration list below) covers the staging db push and main.

## Branch

- Worktree: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2` (stack `AI_CRM_Platform_Lane2`, 563xx, app 3200). It was clean on `feat/lane2-qf5` (c1488e49), with only untracked `.superpowers/` files. `feat/lane2-*` branches were left alone. release-1, lane 1's stack and the app on 3300 were not touched.
- `git fetch origin` first: origin/feat/automation-engine = **e6f106cc91badc10696866074335d3e50dce84e7** (the brief's sha); origin/main = **8ca795f0a3a924a524cb7f18132208314b016501**. That is release/r8.1: a5d1de2f (release/r8) plus C487's three commits (3012a156, 2f2b0d6b, 8ca795f0). C487's five files on main are byte-identical to feat's (cherry-picked there as fd29effd, 7a224e10, 01825336).
- Merge base of feat and main: d7d4f586 (Release 8's feat sha). 79 feat commits since it (61 not `docs(ledger)`).
- Cut as Release 8 cut its own, with git plumbing (a temporary index in the scratchpad, `commit-tree`, `merge-tree --write-tree`), so lane 2's working tree was untouched until the switch:
  - `5f213f2b` chore(release): drop the build ledger and the SDD skill from the release. e6f106cc's tree minus `.superpowers/` (1,922 paths) and `.claude/skills/subagent-driven-development/` (7): **1,929 paths, no other path**.
  - `4c83623c` Revert "chore(local): engine worktree ports" (dca4a380). It changes only `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts`, back to main's versions (byte-identical to origin/main's after it); nothing after dca4a380 touched them on feat.
  - `46cf874a` Merge origin/main (8ca795f, release 8.1) into release/r9. **Clean, no conflict, no file changed**: the merged tree equals `4c83623c`'s (`925546e0`).
- **release/r9 head: `46cf874a`** (full **`46cf874a6c82cd6e538854da6ae2dbde0f656ce9`**). This is the sha main fast-forwards to.
- Checks:
  - origin/main is an ancestor of release/r9: main can fast-forward, **82 commits ahead** (79 from feat, plus the 3 above).
  - No `.superpowers/` or `.claude/` path on the branch (0).
  - `origin/main..release/r9`: 408 files, +8,873 −1,615 (src 112 files, +1,972 −569; tests and supabase/tests 279 files; 10 migrations).
  - `package.json` gains the `test:e2e:writer` script and the dev library `happy-dom@21.0.4` (QF-5, tests only); `package-lock.json` follows. `next` stays 16.4.2. No new runtime library.
- Lane 2's switch (brief step 1): `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` were copied to the scratchpad, their skip-worktree flags cleared, both restored to the branch version, `git switch release/r9`, the 563xx copies put back and the flags set again. Both are byte-identical to the backups (sha1 84704919…, 7dc33944…) after the switch and after the gate. Lane 2 is left **on release/r9**, its tracked files clean.

## Identity (EN770)

`git diff --stat e6f106cc release/r9`: **1,931 files, +14 −693,885**: 1,929 `D` rows, every one under `.superpowers/` or `.claude/skills/subagent-driven-development/`, and 2 `M` rows, `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` (the revert). The main merge brought **no file** (C487 is already on feat). **No other path.** So release/r9 carries exactly the app code of e6f106cc, which passed Merge QF-3 + QF-4's whole gate (merge-qf34-report.md) and Merge QF-5's gate (merge-qf5-report.md). No app path changed, so the whole e2e and integration were not run.

## What ships (new since main 8ca795f0)

- **QF-1 (QA-1, the shell and looks)** and **QF-2 (QA-1, broken data)**: tags stored as the client's keys (and a one-time mapping of stored tags), one lender's agreement files per lender page, and the rest of QA-1's round 1.
- **QF-3 (QA-2, security):** a signed-out token loses database access at once (SA2); the vault open is logged only for people who reach the client and capped at 20 refusals an hour (SA3); the authenticator once per sign-in for the vault (C490, EN779); owner checks ask for MFA first (SA4); members may no longer write a client's pack or other columns the app does not edit (SA5, with its insert side, fix round 1 I2); one agency per account (SA1); the public form and booking caps count only what was saved (SL4); HTML-to-text in linear time (SI1); typed direction controls stripped (SI2); webhook address ranges (SI4); the error route's per-address cap and route check (SL7).
- **QF-4 (QA-2, browser hardening, speed and volume):** every page's policy from the proxy with a per-request nonce, `form-action`, `nosniff`, a referrer policy (SL1, SL6); session cookies SameSite=Lax, Secure on https, 7 days (SL1, SL2); the deals board's counts over every deal and its columns paged (SC1); contacts newest first, paged by keyset, with a capped total (SC3, SC4); zod jitless; smaller page bundles.
- **QF-5:** the signing template writer Renan found broken on staging (four fix rounds; tested in Chromium, Firefox and WebKit).

## Migrations (EN13)

- Staging's newest is `20261110142407_funding_f1_offer_fees` (Release 8 pushed 44; Release 8.1 had none). origin/main's newest is the same file.
- `git diff --name-status origin/main release/r9 -- supabase/migrations`: **10 `A` rows, nothing else**: no migration of main is missing or changed. No two migrations share a stamp. After `db reset` the lane 2 stack holds **453** (443 + 10), newest `20261112000600`.
- **10 migrations are new to staging. Every one sorts after `20261110142407`, so no re-stamp was needed.** Apply order:

1. `20261111061500_contact_tag_keys` (QF-2 C1): new `private.tag_words`, `private.contact_tag_keys_map` and `public.client_tags_in_use`; **backfill** (below).
2. `20261111061600_funding_qf2_lender_files` (QF-2 F4): `vault_documents.lender_id` (null), check `vault_documents_lender_check`, a composite foreign key to `lenders`, index `vault_documents_lender_idx`; **drops `vault_document_begin(8 args)`** and makes it with a 9th argument `p_lender_id` defaulted to null; re-makes `private.lender_agreement_retain` (a new refusal, CR040: another lender's file); **backfill** (below).
3. `20261111120000_qf4_deals_contacts_at_volume` (QF-4): new `pipeline_stage_totals`, `pipeline_board_cards`, `count_contacts`; three indexes on `opportunities` and `contacts`; **drops `search_contacts(10 args, with p_page)`** and makes it with 11 arguments (`p_page` gone; `p_after`, `p_before` defaulted).
4. `20261111145000_qf3_live_session` (QF-3 SA2): new `private.session_live()`; re-makes `accessible_client_ids`, `agency_ids_with_role`, `is_agency_member`, `is_any_agency_member`, `money_client_ids`, `vault_client_ids`, `staff_cell_verify` (same arguments); rewrites the 8 rules of `user_call_settings` and `user_alert_settings`.
5. `20261111145100_qf3_vault_open` (SA3, C490): re-makes `private.mfa_fresh` (no 5-minute window) and `vault_open` (same arguments); index `vault_access_log_failed_user_idx`.
6. `20261111145200_qf3_owner_checks` (SA4): **drops `private.require_client_owner(bigint)`** and makes it with a 2nd argument defaulted; re-makes `private.dnc_open_import` and `state_setting_save` (same arguments).
7. `20261111145300_qf3_client_columns` (SA5): **`revoke update on public.clients from authenticated`**, then update granted on 9 columns only; new `client_pack_mark`; re-makes `apply_pack` (same arguments).
8. `20261111145400_qf3_one_agency` (SA1): re-makes `add_agency_member` (same arguments, service role only) with the new refusal CR041.
9. `20261111145500_qf3_public_caps` (SL4): re-makes `funding_intake_take` and `private.booking_take` (same arguments).
10. `20261112000600_qf3_fix_round_1`: **`revoke insert on public.clients from authenticated`**, then insert granted on `agency_id`, `name`, `timezone` only; re-makes `add_agency_member` (a lock on the invited person), `vault_open` (logged by membership), `client_pack_mark` (only from `apply_pack`'s own call), `apply_pack`, `vault_value_review_decide` (C490's words).

- **Functions dropped that exist on staging** (exact argument types; the drop fails if staging differs; Step 4.2 checks): `vault_document_begin(bigint,bigint,bigint,text,text,integer,bytea,text)` (2), `search_contacts(bigint,text,text,integer,uuid,boolean,timestamptz,timestamptz,text,boolean)` (3), `private.require_client_owner(bigint)` (6). Each is made again in the next statement with a new argument list.
- **Made new (none may exist yet; Step 4.3):** 9 functions, 5 indexes, 1 column, 1 check.
- **Re-made in place, already on staging: 17 function names**, each with the same arguments and return type (Step 4.4), plus `apply_pack`, `add_agency_member`, `vault_open` twice (7 and 10, 8 and 10, 5 and 10). After `db reset`, the only names with two versions in `public`/`private` are still `private.add_business_days` and `private.send_gate`.
- **Grants changed:** on `public.clients`, `authenticated` loses table-wide UPDATE and INSERT; it keeps SELECT, gets UPDATE on `tag_options, booking_url, review_url, calendar_timezone, calendar_week_start, calendar_slot_interval_min, calendar_google_busy, calendar_google_invite, calendar_default_id` and INSERT on `agency_id, name, timezone` (checked after `db reset`). The service role keeps every column.
- **Checks added on tables that hold rows:** one, `vault_documents_lender_check` on the new column (every stored row has `lender_id` null, so it passes by construction; validated after `db reset`). **NOT VALID:** none from these migrations (only Supabase's own `realtime.messages`).
- **Renamed or dropped columns:** none. **Views:** none. **Cron:** no change (32 jobs after `db reset`, the same 32 as Release 8). **Vault:** no new secret. **Storage:** no new bucket. **Realtime:** unchanged. **Packs:** none changed since Release 8 (no `seed:packs` step).
- **Backfills (rows changed inside the push):** two, each counted first in Step 4.5 and 4.6.
  1. (1) A contact's tag that is not one of its client's tag options but whose words match one becomes that option; repeats go, order stays. Tags that match no option stay. `updated_at` and the engine's tag event do not move (the migration turns off `engine_contact_tags` and `set_updated_at` for that one statement, lines 34–35 and 58–59), so **no workflow starts**.
  2. (2) A lender agreement file named by agreements of exactly one lender is tied to that lender (`lender_id` set). No trigger on `vault_documents` fires on `lender_id`.
- **Locks during the push:** (1) turns triggers on `contacts` off and on (a short exclusive lock on `contacts`); (3) builds two indexes on `opportunities` and one on `contacts` without `concurrently` (writes to them wait while each builds; seconds at staging's size).

### The old app (main 8ca795f0) on the new database, between the push and the deploy

Read from the migrations, the reset database and 8ca795f0's code; not tested on staging.

- **QF-3's clients grants (SA5, I2): no old-app write to `clients` fails.** Every member write to `clients` in 8ca795f0's `src` is one of: `tag_options` (`src/lib/actions/settings.ts` 217), `booking_url` and `review_url` (`src/lib/actions/connections.ts` 1891–1892), and `calendar_timezone`, `calendar_week_start`, `calendar_slot_interval_min`, `calendar_google_busy`, `calendar_google_invite`, `calendar_default_id` (`src/lib/actions/calendars.ts` 141–148): all 9 are granted. No other `.from("clients")` update, insert or upsert exists in `src` (the two in `scripts/seed-demo.ts` use the local service client). In the database, only two security-invoker functions write `clients` (a query of every function body after `db reset`): `create_client_with_pack` inserts `(agency_id, name, timezone)` only, and `apply_pack` updates `tag_options` and sets the pack through the definer `client_pack_mark`, with its own transaction mark. Both are what 8ca795f0's **New client** calls (`src/lib/actions/clients.ts` 89), so the old app's New client keeps working. The other writers (`client_delete`, `client_restore`, `ai_reply_handover`, `engine_busy_switch_off`, `client_pack_mark`, `private.purge_deleted_clients`) are definers, unaffected.
- **The live-session helpers (SA2):** the old app signs in with the same Supabase sessions; a signed-in user's token carries a `session_id` that is in `auth.sessions`, so nothing changes for them. A token whose session was signed out is refused at once (the fix). Workers and the service role never pass the helpers. Needs postgres to read `auth.sessions` on staging (the controller checked it; Step 4.7 checks again, and a `false` there is a stop: every member read would fail).
- **`add_agency_member`'s new refusal (SA1):** only on inviting someone who already belongs to another agency. The old invite (`src/lib/team/users.ts` 88–98) throws before any email (`inviteUserByEmail` is at 115), and the old Team page shows "Could not invite the member. Please try again." (8ca795f0's `dbFailure`). Staging has one agency and 0 users in two agencies (the controller's check; Step 4.7).
- **`client_pack_mark`:** new; the old app never calls it. It is reached only through `apply_pack`, as above.
- **`vault_open`, `mfa_fresh`, `staff_cell_verify`, `state_setting_save`, `vault_value_review_decide`, `funding_intake_take`:** same arguments. The vault asks for the authenticator once per sign-in (fewer step-ups). A refused open past 20 in an hour answers `TOO_MANY`, which the old app shows as a plain refusal.
- **`vault_document_begin` (QF-2):** the old app's four callers pass the 8 named arguments; the new function has the same names plus `p_lender_id` defaulted, so they still reach it (one version only). The old lender page still lists every agreement file; choosing another lender's tied file as an agreement's signed file is refused (CR040, shown as "Could not … Please try again.").
- **Tags (QF-2):** the old app still stores a typed tag as typed. One typed in the minutes between the push and the deploy is not mapped (the backfill runs once); the new app maps it the next time that contact is saved.
- **`search_contacts` (QF-4): this one breaks.** 8ca795f0 calls it with `p_page` (`src/lib/actions/contacts.ts` 115–120; `src/lib/actions/workflows.ts` 819). After migration 3 no function takes `p_page`, so PostgREST answers "function not found" and the old app shows "Could not search the contacts. Please try again." on: the **Contacts** list (it loads through `searchContacts`), its search, the contact picker in dialogs, the dialer's search, Bulk send's search, and a workflow's "find a contact's runs". Every other page works. It lasts until the new deployment is Ready.
- **A Vercel preview** of any older commit on the staging database has the same gap (C385's protection covers previews).

**Push first, then deploy at once (as Release 8).** The new app on the old database breaks more: it calls five functions the old database lacks (`client_tags_in_use` on Contacts, Add contact, Edit contact and Import; `pipeline_board_cards` and `pipeline_stage_totals` on the Deals board; `count_contacts`; `search_contacts` with `p_after`/`p_before`) and reads `vault_documents.lender_id` (the lender page). It would also run before the security fixes are in the database. So the push comes first, and main's fast-forward follows it straight away (Step 7), which keeps the contact-search gap to the build time (a few minutes). Staging has no real client yet.

## Nothing reaches a real person by itself (brief step 4)

**Finding: holds.** Nothing new since main 8ca795f0 sends an email or a text, places a call or reaches a lender unless a person acts first. Release 8's findings A to F hold: their files are unchanged since 8ca795f0 except where named below.

1. **No new send path.** In every line the release adds to `src`, `scripts` and `supabase/migrations`, there is **no** call to `sendOneOff`, `sendFromMailbox`, `inviteUserByEmail`, Twilio `messages.create`, `net.http_post`, `cron.schedule`, `client_message_approve`, `message_begin`, `notification_add`, `link_system_email` or `fetch(` (grep of the added lines: 0). No new `/api` route and no new public route (the two new files under `src/app` are 404 pages). No migration schedules or changes a cron job (32 before and after).
2. **The error route `/api/errors` sends nothing out.** It records a report only through `recordAppError` (`src/app/api/errors/route.ts` 50), which calls the database function `app_error_record` with the service role (`src/lib/monitoring/record.ts` 21–37); that function only inserts or counts a row in `app_errors` (`supabase/migrations/20261014090201_release_safety_fixes.sql` 6–31), whose only trigger is `set_updated_at`. New: a report is kept only for one of the app's own routes (`isAppRoute`) and at most 10 a minute per caller address (`allowed`, same line 50). No email, text, alert or outbound request.
3. **The apply and booking caps (QF-3 SL4)** only change what is counted; the numbers stay (`20261111145500_qf3_public_caps.sql`): the form allows 5 tries an hour per address (21) and 200 **saved** applications a day per client (24–25); the booking page 20 partial-lead tries an hour per address and 50 **saved** partial leads a day per calendar (41–46). Saved applications and leads were already at most 200 and 50 a day, so the most a stranger can cause per day is unchanged. Each continue email still goes only to the address the applicant typed, at most 3 a day per link (Release 8's A.4). The functions send nothing; `funding_intake_take` is called by the form's own submit (`src/lib/funding/intake-server.ts` 68).
4. **Invites (QF-3 SA1):** someone in another agency is refused before any email (`src/lib/team/users.ts` 88–98, the email at 115); the inviter sees the usual words (`src/lib/actions/team.ts` 67). An invite is still a person's press.
5. **The backfills** start nothing: the tag mapping runs with the engine's tag trigger off (`20261111061500_contact_tag_keys.sql` 34–35, 58–59); tying lender files fires no trigger (the `vault_documents` update triggers fire on `status`, `opportunity_id`, `received_on` or `contact_id`, never `lender_id`).
6. **The signing writer (QF-5)** edits a template's text in the browser (`src/components/document-writer.tsx`: no server call of its own); sending a document for signature is still the separate **Send for signature** press.
7. **The rest** (QF-1's shell, QF-4's policy, cookies and paging, the HTML-to-text change in `resend/inbound.ts`, `twilio/a2p.ts` and `outreach/replies/bounce.ts`, the webhook address ranges in `automation/net.ts`) changes reading, checking or showing only.
8. The receptionist stays off (no change to its files or settings); demo data cannot reach staging (`scripts/shared.ts` unchanged).

## Settings and keys (brief step 5)

- **No new `process.env` name** (the set of names in `src` and `next.config.ts` is identical on 8ca795f0 and release/r9; the only removed lines are `next.config.ts`'s CSP, moved to `src/lib/csp.ts`, which reads the same `NEXT_PUBLIC_SUPABASE_URL` and `NODE_ENV`). **No new or changed `maxDuration`** and no new route config (`runtime`, `dynamic`, `preferredRegion`).
- **QF-4's CSP and cookies need no Vercel setting.** The policy comes from the proxy with a nonce per request; every page now renders per request (EN782: no static `/login`), so a few more function calls. `/api/*` answers `default-src 'none'; frame-ancestors 'none'` from `next.config.ts`. The session cookie is `Secure` when the request came over https (`x-forwarded-proto`, which Vercel sets to https), SameSite=Lax, and lasts 7 days from the last use; people stay signed in across the deploy.
- **QF-3's SA2** needs postgres to read `auth.sessions` on staging: the controller checked it (read-only); Step 4.7 checks it again.

## Gate (EN770)

Lane 2's stack, from a fresh `npx supabase db reset`; each step once, **all inside one hold** of `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock` (EN493). The gate script took the lock with a **noclobber** write, holder line `lane2 Release 9 2026-11-12T11:46:54Z`, checked before every step that the lock still held exactly that line, and removed it at the end only because it still did. The lock was free: **taken at 11:46:54Z with no wait, removed at 11:57:15Z**. A quiet check (5 s sample, games only) ran before each step: all QUIET but one sample before typecheck (a Roblox player at 0.43 core for that sample; the next was quiet, and typecheck passed). Logs: scratchpad `release-9\` (`gate.sh`, `summary.txt`, one log per step, `local-checks.txt`, `notes-sql.out`, `identity-diff-stat.txt`, `identity-diff-names.txt`).

| Step | Result |
| --- | --- |
| `npm ci` | exit 0, `added 696 packages` (35 s). Its advice: not acted on |
| `npx supabase status` / `npx supabase db reset` (lane 2's stack only; no `--linked`, no `--db-url`) | OK, **453 migrations** from scratch (443 + 10), newest `20261112000600_qf3_fix_round_1` (39 s) |
| `npm run seed:packs` | `Seeded 14 new pack(s); 0 already up to date` |
| local checks (psql in lane 2's db container) | **32 cron jobs**, 32 names, all active (Release 8's list); overloads only `private.add_business_days` 2 and `private.send_gate` 2; the 29 functions made or re-made by the 10, one version each, with the new argument lists for `search_contacts` (11), `vault_document_begin` (9), `require_client_owner` (2); `clients` for `authenticated`: table-level SELECT only, column INSERT `agency_id, name, timezone`, column UPDATE the 9 app columns; `add_agency_member` executable by `service_role` only; `vault_documents_lender_check` validated; the 5 new indexes; buckets `audit-evidence` and `vault` (private, as before); `supabase_realtime`: `public.conversations` only; packs as Release 8 (funding 18); no view in `public`; not valid: only Supabase's `realtime.messages` |
| `.next` cleared; whole unit (`npm test`) | **457 files, 10,414 passed** (61 s): Merge QF-5's count |
| `npm run typecheck` | clean, exit 0 |
| `npm run lint` | clean, exit 0, no warning printed |
| `.next` cleared; `npm run build` | OK, **Next.js 16.4.2** (Turbopack), compiled in 11.8 s, **38/38** pages; the only `○` (static) entries are `/apple-icon.png` and `/manifest.webmanifest`: every page renders per request (the nonce), as in Merge QF-3+QF-4's build |
| `test:e2e:writer`'s spec on the build: `tests/e2e/signing-writer.spec.ts` with lane 2's gitignored `tests/e2e/.auth/pw-prod.config.ts` (the repo's config, `next start -p 3200`, `E2E_PRODUCTION=1`, Chromium, Firefox, WebKit), `--workers=1` | **21 of 21** (7 tests x 3 browsers), 0 flaky (82 s). `npm run test:e2e:writer` itself always starts `next dev`, so its spec ran through the production config, as Merge QF-5 did |
| `csp.spec` on the build, same config | **12 of 12** (4 per browser), 0 flaky (201 s) |
| after | no tracked file changed by any run; nothing listens on 3200; Playwright stopped `next start` each time |
| notes' SQL (after the gate, read-only, lane 2's db) | every query of Steps 4.1–4.9 and 6.2–6.7 parses. Post-push shape: 4.2 the 3 new signatures; 4.3 **16** rows; 4.4 `17`, `17`, `17` and `8`; 4.5 and 4.6 no rows (no data); 4.7 `0`, `true`; 4.8 `SELECT` only; 6.2 the two overloads; 6.5 no rows; 6.6 `true`; 6.7 `0`, `0`, `0`, null |

Not run (EN770, no app path changed): test:db, integration, gen:types, whole e2e, `prefetch.spec`, `npm audit`, demo:seed/reset. They ran green on the same app code in Merge QF-3+QF-4 (test:db 12,895 with one load flake, integration 1,305 after its stale-test fix, whole e2e 639/641 with one load flake and prefetch's own skip, csp + prefetch 15/15 on the build) and Merge QF-5 (unit 10,414, writer 21/21 on dev and on the build, the other signing specs 26/26, csp 12/12). Lane 2's stack was already running and is left running (I did not start it); it now holds a fresh reset of release/r9's schema with the packs seeded.

## Release notes for Renan

What this release brings to staging (everything since Release 8.1):
- **The signing template writer works** (QF-5): typing, lists, boxes and the guard's note, in Chrome, Firefox and Safari.
- **QA-1's fixes** (QF-1, QF-2): the shell and looks; tags you type become the business's own tags (stored ones are matched once); each lender page shows only that lender's agreement files.
- **QA-2's security fixes** (QF-3): signing out ends database access at once; the vault asks for your authenticator once per sign-in; members can no longer change a business's pack or other settings through the API; one agency per account; the public form and booking page cannot be closed by junk posts.
- **QA-2's browser, speed and volume fixes** (QF-4): a stricter page policy with a nonce; safer session cookies (7 days); the Deals board counts every deal and pages its columns; Contacts newest first with a total.

Release sha: **`46cf874a6c82cd6e538854da6ae2dbde0f656ce9`** (`46cf874`), branch `release/r9`. main fast-forwards to this sha.

**Nothing in this release sends an email or a text, or reaches anyone, by itself.** The report above says why.

**Who does each step.** Each step says **Claude** or **Renan**. Claude does the git and database steps (from the Staging folder, which is linked to staging; never from a dev checkout), the read-only SQL checks through the Supabase connector (results written into these notes) and the read-only Vercel checks. Renan gives his yes, re-tests the signing writer and does any setting. Type secrets only where a step says to; never paste them into a chat, a commit or a document. All commands are for **Windows PowerShell**, where `curl` is typed `curl.exe`.

### Step 0. Push the branch (Claude)

Claude looks at main first:
- If main is still `8ca795f`, Claude runs `git push origin release/r9` (a new branch).
- If main moved, Claude merges it into `release/r9`, runs the identity gate again and gives the new sha; every later step then uses it instead of `46cf874`.

This only uploads the branch: nothing goes live. Vercel builds a **preview** of it on the staging database.

### Step 1. Vercel settings (Claude checks, read-only; Renan only if one is off)

Nothing new is needed. No new variable, no new `maxDuration`, no route config; the page policy and cookies need no setting.
1. Previews stay protected (C385): **Settings → Deployment Protection → Vercel Authentication** on, Standard Protection.
2. Fluid Compute still **Enabled** (Release 8's step 1.1).

### Step 2. Back up the staging database (Claude; Renan if it asks for the password)

```powershell
cd "C:\Users\Renan\Desktop\AI CRM Platform Staging"
$stamp = Get-Date -Format "yyyyMMdd-HHmm"
$dir = "C:\Users\Renan\Desktop\AI CRM Platform Backups\staging-db\$stamp"
New-Item -ItemType Directory -Force $dir | Out-Null
npx supabase db dump -f "$dir\roles.sql" --role-only
npx supabase db dump -f "$dir\schema.sql"
npx supabase db dump -f "$dir\data.sql" --use-copy --data-only
Get-ChildItem $dir
```

If `db dump` asks for the database password, Claude stops and **Renan** runs the same block himself (Docker Desktop running).

Check: three files, none 0 bytes, `data.sql` the largest. The copy holds client data: keep it in the Backups folder and never send it to anyone.

### Step 3. Put the Staging folder on the release (Claude)

```powershell
cd "C:\Users\Renan\Desktop\AI CRM Platform Staging"
git status --short
git fetch origin
git checkout --detach origin/release/r9
git log -1 --oneline
npm ci
if (Test-Path ".next\dev\types") { Remove-Item -Recurse -Force ".next\dev\types" }
Test-Path ".next\dev\types"
```

Check: `git status --short` prints nothing (anything: stop and ask Renan); `git log` prints `46cf874 Merge origin/main (8ca795f, release 8.1) into release/r9` (or step 0's new sha); `npm ci` ends with no line starting `npm error` (its `npm warn` lines and advice are not acted on); the last line prints `False`.

### Step 4. Checks before the push (Claude, through the Supabase connector; read-only)

Each query alone, on the staging project. Claude writes each result here under "Result". Any "stop" result: Claude stops and asks Renan.

1. **Scheduled jobs** (and Release 8's step 13 if still pending):

   ```sql
   select distinct on (j.jobname) j.jobname, d.status, d.start_time, d.return_message
   from cron.job j left join cron.job_run_details d on d.jobid = j.jobid
   order by j.jobname, d.start_time desc;
   ```

   Expected **32 rows**, each `succeeded` with a recent start time. A `failed` job: stop. Result: ___
2. **The three functions the push removes and makes again:**

   ```sql
   select p.oid::regprocedure::text as fn
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where (n.nspname = 'public' and p.proname in ('vault_document_begin', 'search_contacts')) or (n.nspname = 'private' and p.proname = 'require_client_owner')
   order by 1;
   ```

   Expected exactly **3 rows**: `private.require_client_owner(bigint)`, `search_contacts(bigint,text,text,integer,uuid,boolean,timestamp with time zone,timestamp with time zone,text,boolean)`, `vault_document_begin(bigint,bigint,bigint,text,text,integer,bytea,text)`. Anything else: stop. Result: ___
3. **What the push makes new (none may exist yet):**

   ```sql
   select 'function' as kind, n.nspname || '.' || p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where (n.nspname, p.proname) in (('private', 'tag_words'), ('private', 'contact_tag_keys_map'), ('public', 'client_tags_in_use'), ('private', 'lender_files_tie'),
                                    ('public', 'pipeline_stage_totals'), ('public', 'pipeline_board_cards'), ('public', 'count_contacts'), ('private', 'session_live'),
                                    ('public', 'client_pack_mark'))
   union all
   select 'index', indexname from pg_indexes where schemaname = 'public'
     and indexname in ('vault_documents_lender_idx', 'opportunities_stage_newest_idx', 'opportunities_pipeline_newest_idx', 'contacts_newest_idx', 'vault_access_log_failed_user_idx')
   union all
   select 'column', 'vault_documents.lender_id' from information_schema.columns where table_schema = 'public' and table_name = 'vault_documents' and column_name = 'lender_id'
   union all
   select 'rule', conname from pg_constraint where conname = 'vault_documents_lender_check'
   order by 1, 2;
   ```

   Expected "Success. No rows returned". Any row: stop. Result: ___
4. **The 17 functions and 8 rules the push makes again in place:**

   ```sql
   select count(*) as names, count(*) filter (where versions = 1) as one_each, sum(versions) as versions
   from (select n.nspname, p.proname, count(*) as versions
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where (n.nspname::text, p.proname::text) in (
           ('private', 'accessible_client_ids'), ('private', 'agency_ids_with_role'), ('private', 'is_agency_member'), ('private', 'is_any_agency_member'),
           ('private', 'money_client_ids'), ('private', 'vault_client_ids'), ('private', 'mfa_fresh'), ('private', 'dnc_open_import'),
           ('private', 'booking_take'), ('private', 'lender_agreement_retain'),
           ('public', 'staff_cell_verify'), ('public', 'vault_open'), ('public', 'state_setting_save'), ('public', 'apply_pack'),
           ('public', 'add_agency_member'), ('public', 'funding_intake_take'), ('public', 'vault_value_review_decide'))
         group by 1, 2) x;
   ```

   ```sql
   select count(*) as rules from pg_policies
   where schemaname = 'public' and tablename in ('user_call_settings', 'user_alert_settings')
     and policyname in ('user_call_settings_select', 'user_call_settings_insert', 'user_call_settings_update', 'user_call_settings_delete',
                        'user_alert_settings_select', 'user_alert_settings_insert', 'user_alert_settings_update', 'user_alert_settings_delete');
   ```

   Expected `17`, `17`, `17`, then `8`. Anything else: stop. Result: ___
5. **Backfill counted first: contacts whose tags the push maps to their business's own tags** (counts only):

   ```sql
   select c.client_id, count(*) as contacts
   from public.contacts c join public.clients cl on cl.id = c.client_id
   where exists (select 1 from unnest(c.tags) t (tag)
                 where t.tag <> all (cl.tag_options)
                   and exists (select 1 from unnest(cl.tag_options) o (key)
                               where lower(btrim(regexp_replace(o.key, '[[:space:]_-]+', ' ', 'g'))) = lower(btrim(regexp_replace(t.tag, '[[:space:]_-]+', ' ', 'g')))))
   group by c.client_id order by c.client_id;
   ```

   Each such contact's tag becomes the business's tag; no workflow starts. Does not stop the push. Result: ___
6. **Backfill counted first: lender agreement files the push ties to a lender:**

   ```sql
   select d.client_id, count(*) as agreement_files,
          count(*) filter (where (select count(distinct a.lender_id) from public.lender_agreements a where a.client_id = d.client_id and a.vault_document_id = d.id) = 1) as to_tie
   from public.vault_documents d
   where d.class = 'lender_agreement' and d.contact_id is null and d.opportunity_id is null
   group by d.client_id order by d.client_id;
   ```

   `to_tie` files get their lender; the rest show under "Not tied to a lender" on the lender pages. Does not stop the push. Result: ___
7. **One agency per person, and the session check can read sessions:**

   ```sql
   select count(*) as users_in_two_agencies from (select m.user_id from public.agency_members m group by 1 having count(distinct m.agency_id) > 1) x;
   ```

   ```sql
   select has_table_privilege('postgres', 'auth.sessions', 'select') as postgres_reads_sessions;
   ```

   Expected `0` and `true`. `false`: **stop** (every member's database access would fail after the push). Result: ___
8. **What members may write on clients today** (the push narrows it):

   ```sql
   select privilege_type from information_schema.table_privileges
   where table_schema = 'public' and table_name = 'clients' and grantee = 'authenticated' order by 1;
   ```

   Expected `INSERT`, `SELECT`, `UPDATE` among the rows, no `DELETE`. Result: ___
9. **No demo workspace on staging:**

   ```sql
   select a.name as agency, a.is_demo, count(c.id) as clients
   from public.agencies a left join public.clients c on c.agency_id = a.id
   group by a.id, a.name, a.is_demo order by a.name;
   ```

   Expected `is_demo` `false` on every row. Result: ___

### Step 5. Push the database (Claude, then Renan's yes, then Claude; from the Staging folder)

1. **Claude:** `npx supabase migration list`. Check: every row up to and including `20261110142407` has a Remote time; exactly **10** rows have Remote empty, the first `20261111061500`, the last `20261112000600`; no empty row above a row with a time. Anything else: stop.
2. **Claude:** `npx supabase db push --dry-run`. Check: the same 10 files and nothing else. If it suggests `--include-all`: stop and ask Renan (never run it).
3. **Renan: your yes.** Claude shows you the 10 file names (the list in the report above, 1 to 10) and the results of Step 4. The push is not run without your yes.
4. **Claude:** `npx supabase db push`, answer `Y` after checking the list is the same 10. Then `npx supabase migration list`: a Remote time on every row. If the push stops with an error, do not run it again: copy the error and ask Renan.

**What runs during the push** (seconds): the tag mapping (4.5) and the lender tie (4.6); three functions removed and made again with new arguments (4.2); the session check in every access helper; members' writes on `clients` narrowed to the columns the app edits; four new indexes and the lender column.

**Between this step and the deploy in step 7, the old app (Release 8.1) runs on the new database:** contact search fails ("Could not search the contacts"), including the Contacts list, the contact picker and the dialer's search. Everything else works. **Go straight on to steps 6 and 7.**

### Step 6. Right after the push (Claude, through the Supabase connector; read-only)

1. **Scheduled jobs:** `select jobname, schedule, active from cron.job order by jobname;` Expected the same **32 rows** as Release 8's step 6.1, all `true`. Result: ___
2. **Only the two planned overloads:**

   ```sql
   select n.nspname || '.' || p.proname as name, count(*) as versions from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private') group by 1 having count(*) > 1 order by 1;
   ```

   Expected exactly `private.add_business_days` `2` and `private.send_gate` `2`. Then 4.2 again: 3 rows, `private.require_client_owner(bigint,text)`, `search_contacts(…,boolean,bigint,bigint)` (11 arguments, no `integer`), `vault_document_begin(…,text,bigint)` (9). Result: ___
3. **What is new:** 4.3 again. Expected **16 rows**: 9 functions, 5 indexes, the column and the rule. Result: ___
4. **Members' writes on clients:** 4.8 again, expected only `SELECT`; then:

   ```sql
   select privilege_type, string_agg(column_name, ', ' order by column_name) as columns from information_schema.column_privileges
   where table_schema = 'public' and table_name = 'clients' and grantee = 'authenticated' and privilege_type in ('INSERT', 'UPDATE')
   group by 1 order by 1;
   ```

   Expected `INSERT` `agency_id, name, timezone` and `UPDATE` `booking_url, calendar_default_id, calendar_google_busy, calendar_google_invite, calendar_slot_interval_min, calendar_timezone, calendar_week_start, review_url, tag_options`. Result: ___
5. **The backfills done:** 4.5 again, expected no rows. Then:

   ```sql
   select client_id, count(*) filter (where lender_id is not null) as tied, count(*) filter (where lender_id is null) as untied
   from public.vault_documents where class = 'lender_agreement' and contact_id is null and opportunity_id is null
   group by client_id order by client_id;
   ```

   Expected `tied` = 4.6's `to_tie` for each client. Result: ___
6. **The lender rule:** `select conname, convalidated from pg_constraint where conname = 'vault_documents_lender_check';` Expected one row, `true`. Result: ___
7. **The receptionist and the lead engine are still off** (Release 8's 6.6):

   ```sql
   select (select count(*) from public.receptionist_settings) as receptionist_settings,
          (select count(*) from public.phone_numbers where receptionist_mode <> 'off') as numbers_not_off,
          (select count(*) from public.receptionist_sessions) as sessions,
          (select own_agency_id from private.platform_settings) as own_agency_id;
   ```

   Expected `0`, `0`, `0` and `own_agency_id` as before. Result: ___

### Step 7. Main moves, and the production deploy (Claude)

```
git push origin 46cf874a6c82cd6e538854da6ae2dbde0f656ce9:refs/heads/main
```

(or step 0's new sha). main (`8ca795f`, release 8.1) is already inside the release. Then Claude checks Vercel (read-only): a new **Production** deployment of main at `46cf874` that turns **Ready**. If it fails, Claude reads its build log and tells Renan; the previous deployment keeps serving with step 5's contact-search gap. **Only if Vercel blocks the deploy**, **Renan** makes his empty deploy commit, as Release 8's step 7 (`git commit --allow-empty -m "deploy release 9"` on `origin/main` from the Staging folder, after `git log` shows `46cf874`).

### Step 8. The deployed app (Claude)

```powershell
curl.exe -i -X POST https://trifecta-crm.vercel.app/api/engine
curl.exe -i -X POST https://trifecta-crm.vercel.app/api/audit-worker
curl.exe -i -X POST https://trifecta-crm.vercel.app/api/outreach-worker
curl.exe -i -X POST https://trifecta-crm.vercel.app/api/statement-worker
curl.exe -i https://trifecta-crm.vercel.app/api/nope
curl.exe -I https://trifecta-crm.vercel.app/login
curl.exe -I https://trifecta-crm.vercel.app/login
```

Check:
- the four workers answer `401` with `{"error":"Unauthorized"}`;
- `/api/nope` answers `404` with `{"error":"Not found"}` and `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`;
- `/login` answers `200` both times, each with a `Content-Security-Policy` whose `script-src` is `'self' 'nonce-…' 'strict-dynamic'` with a **different** nonce each time and no `'unsafe-inline'`, with `form-action 'self'` and `https://uclvrurgjogbrqejpbxr.supabase.co` in `connect-src`; plus `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.
- **The signing template page loads:** Claude, in Renan's Chrome (signed in; look only), opens a test client's **Documents → Templates** and one template: the writer shows with its toolbar, and the browser console has no `Content-Security-Policy` refusal. If Renan's Chrome is not available, this moves into Step 9.

### Step 9. Checks in the app after the deploy (Renan)

Use a test client and a test contact who is you. **Nothing below sends anything to anyone but you.**
1. **The signing writer (QF-5):** open a template; type, make a list, add a signing box, undo; save. Then send it for signing to yourself and sign it.
2. **Contacts:** the list shows newest first, with a total and Next/Previous; search finds a contact; Add contact with a typed tag such as "Do not contact" stores the business's tag.
3. **Deals:** the board's column counts and values match every deal; a long column shows more on demand.
4. **The vault:** open one item; the authenticator is asked once, then not again until you sign out.
5. **Sign out, then back in:** the app works after signing in again.
6. **A lender page:** only that lender's agreement files (others under "Not tied to a lender").
7. **Release 8's step 12** checks still pending (Funding HQ, broker profile, fees, a deal's link and Send, Online application, an offer, Mark funded, status update, the audit, Agency HQ).

### Step 10. The next day (Claude, connector)

Step 4.1 again. Expected **32 rows**, each `succeeded` with a start time inside its schedule. A `failed` job: Claude reads `return_message` and tells Renan. Result: ___

### Step 11. Optional settings (Renan; no code, none needed for this release)

From QA-2's ranked list §5:
1. **Supabase → Authentication → Sessions** (Pro plan): **Time-box user sessions: 7 days; Inactivity timeout: 24 hours.** The app's cookie already lasts 7 days from the last use; with the time-box, the database also refuses a session past it. Everyone signs in again weekly.
2. **Supabase → Authentication → JWT expiry:** optional now. QF-3 ends a signed-out session's database access at once, so a shorter expiry (5 to 10 minutes) only shortens how long a stolen token works without its session being signed out.
3. The rest of §5, still open: Function Region Portland (pdx1) and a redeploy; leaked-password protection; Pro daily backups and PITR; secrets marked Sensitive, Production only; the Vercel Firewall rule (60 a minute per IP on the public and webhook routes, Bot Protection on `/apply/*` and `/b/*`); sign-up off, secure password change, minimum length 12, SSL enforced, exposed schemas `public` only, rotate staging's secret key, two-factor on every account; the workspace-scoped AI key (C491).

### Decisions waiting on you

1. **The db push and main** (Step 5.3): your yes, shown the 10 migrations.
2. **The contact-search gap:** between the push and the deploy (a few minutes) contact search fails on staging. Accept it (no real client yet), or ask for the old `search_contacts` to be kept one more release (a code change and a new gate).
3. The optional settings in Step 11.
4. Release 8's open decisions and checks (C491's key, Trifecta Funding's AI limit, pack 18 for an existing funding client, zero data retention).

### If something goes wrong

- **The app (Renan):** Vercel → **Deployments** → the Release 8.1 production deployment (main `8ca795f`, `dpl_EohFGyHXFU1MwwEfHDoffBcn1nmK`) → **⋯** → **Instant Rollback**. It runs on the new database with step 5's gap: **contact search fails** until the release is deployed again. Claude checks the rollback on Vercel (read-only).
- **The database:** restore from the step 2 copy only if data went wrong, and only after Renan decides to. Everything written after the copy is lost.

## Summary

- **Status: READY.** release/r9 head **`46cf874a6c82cd6e538854da6ae2dbde0f656ce9`** = feat e6f106cc + `5f213f2b` (ledger and SDD skill dropped: 1,929 paths) + `4c83623c` (dca4a380 reverted) + `46cf874a` (merge of origin/main 8ca795f0, clean, no file changed). main fast-forwards to it (82 commits). Not pushed. Lane 2 is left on release/r9 with its 563xx port files restored (skip-worktree).
- **Identity:** `git diff e6f106cc release/r9` = 1,929 deleted ledger/skill paths + `supabase/config.toml` + `tests/unit/scripts/demo-safety.test.ts`, nothing else.
- **Gate (one hold, 11:46:54Z–11:57:15Z, no wait):** npm ci 696 packages; db reset 453 migrations; seed:packs 14; unit **457 files, 10,414**; typecheck 0; lint 0 (no warning); build OK (38/38); writer spec on the build **21/21**; csp.spec on the build **12/12** (both in Chromium, Firefox and WebKit).
- **Migrations:** **10** new to staging, **no re-stamps**: `20261111061500_contact_tag_keys`, `20261111061600_funding_qf2_lender_files`, `20261111120000_qf4_deals_contacts_at_volume`, `20261111145000_qf3_live_session`, `20261111145100_qf3_vault_open`, `20261111145200_qf3_owner_checks`, `20261111145300_qf3_client_columns`, `20261111145400_qf3_one_agency`, `20261111145500_qf3_public_caps`, `20261112000600_qf3_fix_round_1`. Three functions dropped and made again with new arguments; members' writes on `clients` narrowed to the 9 + 3 columns the app writes; two backfills (tags to keys, lender files tied), each counted first; no cron, vault, bucket, view, realtime or pack change.
- **Old app on the new database:** every old write to `clients` is within the new grants; the live-session helpers, `add_agency_member`'s refusal and `client_pack_mark` change nothing for it in practice; `vault_document_begin` keeps working; **`search_contacts` without `p_page` breaks its contact search** until the deploy. **Push first, then fast-forward main at once.**
- **Step 4:** holds, with file:line above (no new send path; `/api/errors` only records a row; the caps keep their numbers).
- **Settings:** no new variable, `maxDuration` or route config; CSP and cookies need no Vercel setting.
- **For Renan:** his yes for the push and main (Step 5.3), re-testing the signing writer (Step 9.1), Release 8's step 12, the optional session settings (Step 11), and decision 2 (the minutes of broken contact search).
- **Not done or not checked:** nothing was tested on staging; the old app's behaviour on the new database is read from code and the reset database, not run. Lane 1, release-1, the app on 3300 and other stacks were not touched; no process I did not start was stopped; `.env.local`, `.demo/login.md` and `client-audits/` were not read; no model was called; no message was sent to another session. This report is the one file written in lane 1's ledger folder, not committed.
