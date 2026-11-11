# Release 8 report (2026-11-11, Rulings EN765, EN770)

Status: **READY.** release/r8 is cut from feat d7d4f586 and merged with origin/main cleanly (no conflict, no file changed by the merge). The identity diff from d7d4f586 is only the dropped ledger and SDD skill (1,869 paths) and the two reverted port files: no app path differs, so no e2e and no integration ran (EN770). No re-stamp: all **44** migrations new to staging sort after `20261105150100`. The identity gate passed in one hold of the lock: `npm ci`, `db reset` (443 migrations), `seed:packs`, whole unit **443 files, 10,268 tests** (Merge F1-11's exact count), typecheck, lint, build. The "nothing reaches a real person by itself" check holds. The release notes are below, each step marked Claude or Renan.

Nothing is pushed. The controller pushes release/r8 (EN765).

## Branch

- Worktree: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\release-1` (stack `AI_CRM_Platform_Release`, 573xx, app 3300). It was clean on `release/r7c` (864f8472); that branch and every older release branch were left alone. `.design-scratch/` and the untracked `.superpowers/` there were not touched.
- `git fetch origin` first: origin/feat/automation-engine = **d7d4f586efd893653777bd42d33cf4266bdbca6b** (the dispatch's sha), origin/main = **864f847225132a761314e15f1e6e33e7b30fd48d** (release/r7c). Merge base ae9f2d6f; 390 feat commits since it (281 not `docs(ledger)`); no `chore(sdd)` commit in the range, and no commit in it touches `.superpowers/` or the SDD skill together with any other path.
- Cut as 7c cut its own, with git plumbing (a temporary index in the scratchpad, `commit-tree`, `merge-tree --write-tree`), so the untracked `.superpowers/` in the worktree was never overwritten; then the branch was made at the result and the worktree switched to it. Same commits and contents as a normal `rm --cached` / `revert` / `merge`:
  - `3913effc` chore(release): drop the build ledger and the SDD skill from the release. d7d4f586's tree minus `.superpowers/` (1,862 paths) and `.claude/skills/subagent-driven-development/` (7): **1,869 paths, no other path**.
  - `0b28f0a3` Revert "chore(local): engine worktree ports" (dca4a380 is in feat's history; three-way merge with dca4a380 as base, clean; it changes only `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts`, back to main's versions; nothing after dca4a380 touched them).
  - `a5d1de2f` Merge origin/main (864f847, release 7c) into release/r8. **Clean, no conflict, no file changed** (the merged tree equals `0b28f0a3`'s, `cdc2fd53`).
- **release/r8 head: `a5d1de2f`** (full **`a5d1de2f001803665812417095e729403056959f`**). This is the sha main fast-forwards to.
- Checks:
  - origin/main is an ancestor of release/r8 (`merge-base --is-ancestor`): main can fast-forward. **393 commits ahead** (390 from feat, plus the 3 above).
  - No `.superpowers/` or `.claude/` path is on the branch (0).
  - `origin/main..release/r8`: 447 files, +55,306 −2,761 (src 163 files, +14,812 −1,850; tests 230 files).
  - `package.json` and `package-lock.json` are byte-identical to release/r7c's (no new library; `next` stays 16.4.2).
- Local-only, never committed: `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` keep the release stack's ports (skip-worktree, as before); copied to the scratchpad before the switch and byte-identical after the switch and after the gate. `.env.local` is the existing one and was not read.

## Identity (EN770)

`git diff --stat d7d4f586 release/r8`: **1,871 files, +14 −661,534**: 1,869 `D` rows, every one under `.superpowers/` or `.claude/skills/subagent-driven-development/`, and 2 `M` rows, `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` (the revert). **No other path.** And `git diff 70c8b211 d7d4f586` (Merge F1-11's green head to the dispatch sha) touches 28 files, all under `.superpowers/`. So release/r8 carries exactly the app code that passed Merge F1-11's whole gate (test:db 12,737, unit 10,268, integration 1,304/1,304, build, e2e 621/621). No app path changed, so the whole e2e and integration were not run.

## Contents (new since release/r7c)

- **Funding F-1, the whole of it:**
  - **FX-0 compliance:** no automatic fee percent: Mark funded makes the fee line only from the newest fee consent in force that names a fee (an amount, or a rate of the funded amount or the net disbursed); a different typed rate, a rate change on the line and a fee invoice for more than the agreed fee are refused (CR039); fees are billed only after funding; no late fee on a fee invoice; the lender disclosure gate is gone (EN642); a client's upload closes the deal's checklist task.
  - **F1-1:** funding texts are status updates and appointment reminders only (gate 2a); every funding email ends with the broker profile's footer (Broker profile's address; marketing refused without it, FN001).
  - **F1-2a … F1-2j:** the online application (public page `/apply/<booking link part>` and the staff's **Online application** page), the client portal (`/d/<token>`: answers, identity details sealed in the vault, files, permissions, offers with the fee line, preferences, Close my file, Email me a new link, signing the application), stips by item, the **Send** dialog (a person's approval for every email with the link; reminders day 1, 3 and 7; **Cancel reminders**), the offer's figures as the lender states them, **Funding HQ** (phases, stuck files, money, scorecard), the application's signing (in the portal, or sent by email), What you signed with View, vault-held items (staff never ask for what the vault holds), one request per item key, a photo ID per owner, Remind's fix (C480), and the state deadline cards removed (C481: the `state-deadlines` job is unscheduled).
  - **F1-3b:** the bank-statement reader: **Read statements** on a deal, the worker, the numbers a person confirms.
  - **F1-8, F1-10, F1-11 (lane 2):** the screens for all of the above and the funding demo.
  - Every F-1 release condition is on the sha: C440, C448, C460, C463, C464, C477.
- **The audit's three states (AU-1):** Found, Gap and Still to check, and the person's one-minute answer (reader 2 only; every audit stays reader 1 by default).
- **The receptionist's word checks** (C357, C384, C392): text only; it stays off.
- **C386:** the email patterns are linear.

## Migrations (EN13)

- Staging's newest migration is `20261105150100_business_audit_interview_freeze` (Release 7c; 399 of 399 applied on 2026-11-06). origin/main's newest is the same file.
- No migration of main is missing from the branch, and none changed: `git diff --name-status origin/main release/r8 -- supabase/migrations` lists only `A` rows (**44**). No two migrations share a stamp. After `db reset` the release stack holds **443** (399 + 44), newest `20261110142407`.
- **44 migrations are new to staging. Every one sorts after `20261105150100`, so no re-stamp was needed.** Apply order:

1. `20261106200535_business_audit_three_states` (AU-1; **drops `business_audit_check_save(9 args)`** and makes the 10-argument one, the new last argument `p_unsure` defaulted; `business_audit_findings_kind_check` re-added with `unsure`, a superset)
2. `20261107020142_funding_fx0_fixes` (FX-0; `deal_fees` gains `basis` (default `net_disbursed`), `fixed_cents`, `authorization_id`, `rate_bp` loses its default and `not null`, `amount_cents`'s expression becomes `coalesce(fixed_cents, …)` (same value for every stored row: `fixed_cents` is null), new check `deal_fees_terms_check`; **trigger `audit_money` on `deal_fees` dropped and made again**; `commissions_fee_reason_check` re-added with `no_fee_agreed` (superset); **`offers_published_check` dropped** (EN642); new trigger `invoices_total_is_fee`)
3. `20261107045117_funding_fx0_late_fees`
4. `20261107053451_funding_fx0_invoice_view`
5. `20261107075035_funding_f1_texts` (F1-1; **drops the ten-argument `private.send_gate`** and makes it with an 11th argument `p_template` defaulted; `message_begin` re-made, same arguments)
6. `20261107135809_funding_f1_intake` (F1-2a; `document_requests_kind_check` (+`details`, `application`) and `document_requests_shape_check` (same rule for the old kinds) re-added; `client_messages_status_check` re-added (+`cancelled`) and **new check `client_messages_system_check`**; **new cron jobs `funding-abandoned-sweep` `29 * * * *` and `funding-intake-trim` `43 3 * * *`**)
7. `20261107155059_funding_f1_intake_fix` (drops `funding_intake_submit(7 args)`, made in 6)
8. `20261107193227_funding_f1_intake_fix_2`
9. `20261107211425_funding_f1_intake_fix_3`
10. `20261108023709_funding_f1_signing` (F1-2d; `signing_events_kind_check` re-added with `portal`, a superset)
11. `20261108033508_funding_f1_signing_fix` (drops `funding_application_send(6 args)`, made in 10)
12. `20261108083845_funding_f1_held_read` (F1-2e; **`link_portal_view` made, new**)
13. `20261108091750_funding_f1_held_read_fix`
14. `20261108125618_funding_f1_hq` (F1-2c)
15. `20261108160327_funding_f1_hq_fix`
16. `20261108175253_funding_f1_hq_fix_2`
17. `20261108232611_funding_f1_stips` (F1-2b; **`client_message_approve` made, new**; `client_messages_status_check` re-added (+`skipped`) and **new check `client_messages_link_check`, C446**; `offers` gains seven figure columns and `offers_apr_pair_check`)
18. `20261108235609_funding_f1_signed_stopped` (C440)
19. `20261109000100_funding_f1_stip_off_link` (C442)
20. `20261109020516_funding_f1_stips_fix`
21. `20261109030309_funding_f1_stips_fix_2`
22. `20261109031926_funding_f1_stips_fix_3`
23. `20261109055929_funding_f1_statements` (F1-3b; four new tables; `vault_access_log_action_check` re-added with `machine_read` (superset) and new `vault_access_log_machine_read_check`; **new cron job `statement-worker` `* * * * *`**, Vault `statement_worker_url`)
24. `20261109063049_funding_f1_statements_stamps`
25. `20261109080316_funding_f1_statements_fix`
26. `20261109110024_funding_f1_signed_text` (C441)
27. `20261109111847_funding_f1_preferences_keep` (C452)
28. `20261109132545_funding_f1_signed_text_fix`
29. `20261109165647_funding_f1_vault_held` (C463)
30. `20261109170854_funding_f1_stips_ask` (C464)
31. `20261109174008_funding_f1_vault_held_fix`
32. `20261109183146_funding_f1_vault_held_order`
33. `20261110062230_funding_f1_client_day` (C469)
34. `20261110062941_funding_f1_statements_latest` (C465)
35. `20261110063547_funding_f1_owner_ids` (C466)
36. `20261110063821_funding_f1_portal_statements` (C470)
37. `20261110064218_funding_f1_figures_proposed` (C471)
38. `20261110064901_funding_f1_one_request_per_key` (C474; **trigger `stip_request_received` on `document_requests` dropped and made again**)
39. `20261110084637_funding_f1_followups_fix`
40. `20261110090537_funding_f1_handoff_fix`
41. `20261110111624_funding_f1_owner_id_requests` (C476)
42. `20261110112555_funding_f1_owner_id_requests_fix`
43. `20261110115512_funding_f1_owner_id_lock`
44. `20261110142407_funding_f1_offer_fees` (F1-2j: C477 `link_portal_view` re-made (new in 12, so staging never had it), C480 `client_message_approve` re-made (new in 17), **C481: `cron.unschedule('state-deadlines')`** inside `if exists`, then **backfill: every open task the job made is closed** (`done_at = now()`, never deleted; `private.state_deadline_tasks_close()`))

- **NOT VALID:** none from these migrations. (`db reset` lists one, `realtime.messages.messages_payload_exclusive`: Supabase's own Realtime schema, not ours.)
- **Checks added on tables that already hold rows** (each validated at once, so a stored row that broke it stops the push): `client_messages_system_check` (6) and **`client_messages_link_check` (17, C446)**: a row of template `documents_missing`, `stip_requested`, `offer_ready`, `application_ready`, `application_continue` or `link_new` needs its link and a person's approval (or the system mark). Every stored row gets `approval` `person`, `link_id` null and `approved_at` null, so **any stored row of those six templates stops the push** (Step 4.5 counts them; Release 7c's app never queues one: `src/lib/funding/templates.ts` 95 at 864f8472 queues only a template whose body has no `{link}`, and never `offer_ready`). The other new checks pass every stored row by construction: `deal_fees_terms_check` (every stored line has `rate_bp` set and `fixed_cents` null), `offers_apr_pair_check` (both new columns null), `vault_access_log_machine_read_check` (no stored `machine_read`). The re-added checks (`business_audit_findings_kind_check`, `commissions_fee_reason_check`, `document_requests_kind_check`, `document_requests_shape_check`, `client_messages_status_check` twice, `signing_events_kind_check`, `vault_access_log_action_check`) each allow everything the old one did.
- **Functions dropped that exist on staging (exact argument types; the drop fails if staging differs):** `business_audit_check_save(bigint, bigint, timestamptz, text, text, jsonb, bigint, jsonb, jsonb)` (1) and `private.send_gate(bigint, bigint, text, text, bigint, text, text, boolean, timestamptz, jsonb)` (5). Two more are dropped that this push makes itself: `funding_intake_submit(7 args)` (7) and `funding_application_send(6 args)` (11).
- **Other objects dropped by name that exist on staging:** triggers `deal_fees.audit_money` (2) and `document_requests.stip_request_received` (38), each made again in the next statement; checks `offers_published_check` (2, gone for good: EN642) and the seven re-added above. Step 4.3 lists all ten.
- **Re-created in place and already on staging: 29 function names** (public: `authorization_scope_keys`, `business_audit_check_save`, `business_audit_claim`, `client_message_done`, `deal_mark_funded`, `document_link_create`, `fee_invoice`, `fee_update`, `invoice_view`, `link_authorize`, `link_disclosure_key`, `link_document_begin`, `link_document_complete`, `link_offer_choice`, `message_begin`, `offer_publish`, `stip_ask_client`; private: `authorization_scope_valid`, `business_audit_finding_evidence`, `business_audit_start_impl`, `document_link_reminder_sync`, `document_links_guard_update`, `document_requests_guard`, `invoice_late_fees`, `send_gate`, `stip_request_received`, `submission_stips_guard`, `vault_deal_retain`, `vault_documents_retain`). A parse of every migration (names, argument names and defaults) shows each keeps its arguments, except the two drops above. After `db reset`: 29 names, 30 versions, one each except `private.send_gate` (its nine-argument form and the new eleven-argument one, as 7c's nine and ten). The only names with two versions in `public`/`private` are still `private.add_business_days` and `private.send_gate` (Step 6.2).
- **Views:** none in `public` (0 after `db reset`); none made or dropped.
- **Renamed or dropped columns:** none. `deal_fees.rate_bp` loses `not null` and its default; `deal_fees.amount_cents`'s generated expression changes (same values for stored rows).
- **Backfills (what changes stored rows inside the push):** one. **44 closes every open task the `state-deadlines` job made** (`tasks.done_at` set, matched by the job's `deadline:<state>:<kind>:` key; Step 4.6 counts them). Its alerts in the bell stay as they are (C484, later). Everything else is new columns with defaults and new tables.
- **Cron:** 3 new `cron.schedule` (6 twice, 23) and 1 unschedule (44): **32 jobs** (7c's 30 − `state-deadlines` + `funding-abandoned-sweep`, `funding-intake-trim`, `statement-worker`). After `db reset` the release stack lists exactly these 32, each once, all active (Step 6.1).
- **Vault:** one new optional secret, `statement_worker_url` (23, 25: the cron's caller returns null without it). It is Renan's staging Vault step (§27 item 2, Step 10).
- **Storage:** no new bucket (`audit-evidence` and `vault` after `db reset`); statements live in the existing private `vault` bucket.
- **Realtime:** unchanged; after `db reset`, `supabase_realtime` lists `public.conversations` only.
- **`20261110142407_funding_f1_offer_fees` (named by the brief):** it unschedules `state-deadlines` (339–343, only if the job exists), closes the job's open tasks (347–360), and re-creates `link_portal_view` (23) and `client_message_approve` (199). Both functions are made by this same push (12 and 17): staging has neither, and Release 7c's app calls neither (`git grep` at 864f8472: no match).
- **Old app on the new database** (Release 7c, main 864f8472, between the push and the production deploy), from reading the migrations and 864f8472's code, not tested on staging. Of the 29 re-made names it calls 16; a parse of every migration shows each keeps its name, arguments, argument names and defaults, except `business_audit_check_save`, whose new 10th argument has a default, so the old audit worker's 9 named arguments still reach it (one version only, no ambiguity). What changes for it:
  - **Funding texts:** a status update to a funding client's customer is texted no more; it goes by email (gate 2a: the old app passes no template key; `20261107075035_funding_f1_texts.sql` 294–296). Every other client is as before.
  - **Mark funded:** a typed fee rate other than the one the client's fee consent names is refused (CR039), and with no consent naming a fee no fee line is made (`no_fee_agreed`); the old app's fee consent cannot name one. Invoicing a fee line made before this release (on no consent) is refused (CR039), before and after the deploy (FX-0 M1, on purpose); Step 4.7 counts those lines. A fee line's rate change is refused.
  - **Offers:** publishing needs no disclosure any more (EN642); the old form's own check may still ask for one.
  - **Late fees:** none on a fee invoice (the hourly job, from the push on).
  - **Client messages:** the old app queues only `status_update` and `appointment_reminder` (no `{link}`), which the new checks allow; its claim (`setof client_messages`) gets the new columns and ignores them.
  - **Portal links** the old app made keep working: the link definers it calls keep their arguments and now find the link through the token check (its own first hash, 14 days from issue, or a token row not yet expired).
  - **The audit tool:** works (the optional argument); a speed check now waits for the audit's booking check.
  - Nothing it calls was dropped. **A Vercel preview** of release/r7c or any feat commit before these migrations, on the staging database, behaves the same (C385's protection covers previews).
- **Packs:** one changed since 7c: **funding 17 → 18** (the stage Did not finish and three fields: Ownership (%), Needed by, Business started on). Locally `seed:packs` printed `Seeded 14 new pack(s); 0 already up to date` from empty; against staging it should print `Seeded 1 new pack(s); 13 already up to date`. A funding client already on staging keeps pack 17's stages and fields until its pack is applied again (no button on this sha); until then the abandoned sweep skips it (`20261107135809_funding_f1_intake.sql` 27–28, 1129–1132).

## Nothing reaches a real person by itself (brief step 4)

**Finding: holds.** After the push and the deploy, with staging as it is (no Vault `statement_worker_url`, no `outreach_worker_url`, no `own_agency_id`, no receptionist setup), nothing new in this release sends an email or a text, places or answers a call, or reaches a lender unless a person acts first. Release 7c's findings A to D (lead engine, booking, Auto-pilot, the receptionist, the readiness audit) hold: their files are unchanged since 864f8472 except where named below.

**A. Every funding email to a client goes only after a person's press, and every email with the link only with a person's approval.**
1. **The database refuses an unapproved link email:** `client_messages_link_check` (`20261108232611_funding_f1_stips.sql` 65–67) and `client_messages_system_check` (`20261107135809_funding_f1_intake.sql` 549–551). The send refuses it again (`src/lib/connectors/client-messages.ts` 93–94: `NOT_SYSTEM`, `FN003`, a staff task, no email) and skips a message whose items are in hand, whose link is off, whose deal closed or that a newer approval replaced (99–100; `approvedState` 44–56). An email with the link goes by email only, never by text (166).
2. **Who approves:** only `client_message_approve` writes an approved row (`20261110142407_funding_f1_offer_fees.sql` 199–335): the member's client access (214), MFA at aal2 (215–217), a funding client (218–220), the lender hub (221), never the two system templates (222–224), `approved_by` the member (322), granted to `authenticated` only (335). It is called from a person's press only: the **Send** dialog (`src/lib/actions/client-messages.ts` 66–86), asking the client for one or several lender conditions (`src/lib/actions/offers.ts` 185, 221) and **Publish** on an offer (383), each through `approved()` (47–62).
3. **Reminders and Remind** are that same approval: day 1, 3 and 7 only when the person left reminders on (`20261110142407_funding_f1_offer_fees.sql` 323); each skips once the items are received or held (`client-messages.ts` 50–51); **Cancel reminders** stops them (`src/lib/actions/client-messages.ts` 89–98).
4. **The two system emails** (`application_continue`, `link_new`) are queued only by `private.link_system_email` (`20261107135809_funding_f1_intake.sql` 559–573; at most 3 a day per link, 564–566), called only from `funding_intake_submit` (`20261107211425_funding_f1_intake_fix_3.sql` 95, 128) on the applicant's own submit of the public form (`src/app/(public)/apply/[client]/send/route.ts` 15–26) and from `link_new_link_request` (`20261107135809_funding_f1_intake.sql` 1075) when a portal visitor presses **Email me a new link** (`src/lib/vault/link.ts` 487–493). Each goes to the address the person typed or the one on file, never anywhere else. The public form exists only for a funding client with the lender hub (`private.funding_intake_client`, same file 580–585).
5. **Texts:** a funding client's text goes only for `status_update` and `appointment_reminder`, from the queued row's template (`20261107075035_funding_f1_texts.sql` 292–297; the template key set only by `client-messages.ts` 150, refused from a person or Auto-pilot: same migration 466). A status update is a person's press (**Send a status update**, `src/lib/actions/client-messages.ts` 16–35).
6. **Portal links:** made only when a person makes a new link on the deal (`src/lib/actions/links.ts` 186, `document_link_create` at 233); the path is shown once to that person and emailed only through 1 to 3.
7. **Stip requests:** `stip_ask_client` / `stips_ask_client` when a person asks the client for one or several lender conditions (`askClientForStip`, `askClientForStips`: `offers.ts` 185, 221; the calls at 201, 242), then the approval (2).
8. **Offers:** `offer_publish` from **Publish** (`offers.ts` 414), then the approval (2).
9. **Fee bills:** invoicing a fee (`invoiceFee`, `src/lib/actions/payments.ts` 1225) makes a **draft** (`20261107045117_funding_fx0_late_fees.sql` 124); it goes only on **Send** (`payments.ts` 828), a separate press. Mark funded is a money holder's press (`src/lib/actions/money.ts` 69).
10. **The application to sign:** a person sends it (`sendApplicationToSign`, `src/lib/actions/applications.ts` 79), signing's own invite.
11. **Lender submissions:** no code on the sha emails or posts anything to a lender. The send paths in `src/` (`sendOneOff`, `sendFromMailbox`, the email and Twilio connectors) are called from the engine, one-offs, booking, invoices, outreach, Auto-pilot, the receptionist's text tool and the client-message send, none with a lender as recipient; a submission is a record staff keep (**Set status**, `offers.ts` 89).

**B. `state-deadlines` is unscheduled and nothing replaces it.** `cron.unschedule('state-deadlines')` (`20261110142407_funding_f1_offer_fees.sql` 339–343); its open tasks closed (347–360). The 44 migrations hold exactly three `cron.schedule` calls (`20261107135809_funding_f1_intake.sql` 1165, 1178; `20261109055929_funding_f1_statements.sql` 523), none calling `private.state_deadline_alerts`; nothing in `src/` calls it (`src/lib/funding/deadlines.ts` 4: "runs only by hand"). After `db reset`: 32 jobs, no `state-deadlines`.

**C. Every new cron job only reads, tidies or queues for approval; none sends.**
1. **`funding-abandoned-sweep`** (`20261107135809_funding_f1_intake.sql` 1115–1165): only open online-application files of a funding client older than 60 days with no action; moves each to Did not finish (1147), cancels its queued messages (1148), turns its links off (1149) and tells the owners in the app's bell (`notification_add`, 1155: an in-app row, no email). No online application exists on staging yet.
2. **`funding-intake-trim`** (`20261107193227_funding_f1_intake_fix_2.sql` 259–268): deletes expired token rows, closes and deletes 30-day-old identity reviews, deletes held boxes never confirmed. Nothing sent.
3. **`statement-worker`** (`20261109055929_funding_f1_statements.sql` 523 → `private.call_statement_worker`, `20261109080316_funding_f1_statements_fix.sql` 84–104): returns null unless a read is due (91–93) and Vault holds `statement_worker_url` and `worker_secret` (94–98). Nothing is sent to anyone; see D for the paid call.

**D. The statement worker makes no paid call until Renan's Vault step and his C454 yes.**
1. No Vault `statement_worker_url` on staging (these notes add it only in Step 10, Renan's): the cron never calls the route (`20261109080316_funding_f1_statements_fix.sql` 94–98).
2. A read exists only after a person presses **Read statements** (`src/lib/actions/statements.ts` 51 → `statement_read_request`, `20261109080316_funding_f1_statements_fix.sql` 22 client access, 23 the lender hub, 31 the vault grant, 32 MFA in the last minutes). Nothing else inserts a read.
3. The route answers 401 without the worker secret (`src/app/api/statement-worker/route.ts` 16–18); the run claims one due read or does nothing (`src/lib/funding/statement-server.ts` 70–73); before the one model call (120) it refuses without the lender hub, past the client's AI limit, or with no `ANTHROPIC_API_KEY` (110–113; `src/lib/ai/statement.ts` 108–113).
4. So the first paid call on staging is the first **Read statements** after the Vault step: C454's one read, on Renan's yes. Step 10 checks first that no read waits (a read pressed before the Vault step would be read as soon as the secret is added).

**E. The receptionist stays off, as in 7c.** Its changes since 864f8472 are its word checks only (`src/lib/receptionist/brain.ts`, `checks.ts`, `numbers.ts`); the voice route, the Twilio connector, `texts.ts`, `tools.ts` and `src/lib/conversations/autopilot.ts` are unchanged (`git diff 864f8472 release/r8`: no change), so 7c's C.1 to C.6 hold with the same file:line. No new migration writes `receptionist_mode` or `receptionist_settings`; the re-made `send_gate` and `message_begin` keep the receptionist's live-call gates (`20261107075035_funding_f1_texts.sql` 314–316, 451–461). No socket route under `src/app/api/hooks/twilio/receptionist` on the sha.

**F. Demo data cannot reach staging:** `scripts/shared.ts` is unchanged since 7c (demo:seed and demo:reset stop unless the address and key are the local stack's).

**What still sends after the deploy, as before this release:** workflows a person already switched on for a staging client (a deal moved by the abandoned sweep to Did not finish is a stage change like any other), the monthly results emails and owners' alerts of earlier releases. A funding client's email now carries its broker profile's footer; with no address there it still goes (transactional) and the owners get one bell alert a day (`src/lib/funding/footer.ts` 93–105).

## Gate (EN770)

Release stack, from a fresh `npx supabase db reset`; each step once, **all inside one hold** of `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock` (EN493). A background script took the lock with a **noclobber** write (bash `set -C`), holder line `release-1 Release 8 2026-11-11T03:26:40Z`, checked before every step that the lock still held exactly that line, and removed it at the end only because it still did. The lock was free at dispatch: **taken at 03:26:40Z with no wait, removed at 03:34:03Z**. A second short hold (holder `release-1 Release 8 2026-11-11T03:35:43Z`, 03:35:43Z to its stop) started the stack again on the same data, ran the notes' SQL once to check it parses (results below), and stopped it. Logs: scratchpad `release-8\` (`gate.log`, one log per step, `results.txt`, `local-checks.txt`, `notes-sql.out`, `identity-diff-stat.txt`).

| Step | Result |
| --- | --- |
| `npm ci` (package files identical to 7c's) | exit 0, `added 689 packages` (67 s). Its `npm install-scripts approve` advice: not acted on |
| `npx supabase start` / `npx supabase db reset` | OK, **443 migrations** applied from scratch (399 + 44), newest `20261110142407_funding_f1_offer_fees` |
| `npm run seed:packs` | `Seeded 14 new pack(s); 0 already up to date` |
| local checks (psql in the release stack's db container) | **32 cron jobs**, 32 names, all active (Step 6.1's list); overloads only `private.add_business_days` 2 and `private.send_gate` 2; the 29 re-made names: 30 versions (send_gate's two); `link_portal_view(bigint,bytea)` and `client_message_approve(bigint,text,jsonb,text[],boolean)` once each; buckets `audit-evidence` (private, 5242880) and `vault` (private, 26215424); `supabase_realtime`: `public.conversations` only; packs: ai-agency 20, appointment 18, b2b 16, consult 17, credit-repair 15, **funding 18**, hvac 20, job-estimate 19, law-firm 17, med-spa 4, membership 17, plumbing 20, roofing 20, visit 18; `client_messages_link_check` and `client_messages_system_check` present and validated; no view in `public`; not valid: only Supabase's `realtime.messages` |
| whole unit (`npx vitest run`) | **443 files, 10,268 passed** (60 s): Merge F1-11's count |
| `npm run typecheck` (`.next` cleared first) | clean, exit 0 |
| `npm run lint` | clean, exit 0, no warning printed |
| `npm run build` (`.next` cleared first) | OK, **Next.js 16.4.2** (Turbopack), compiled in 15.7 s, **38/38** static pages; `/api/statement-worker`, `/apply/[client]` and `/d/[token]/…` built. The worker's trace (`.next/server/app/api/statement-worker/route.js.nft.json`) lists `pdfjs-dist/package.json` and `pdfjs-dist/legacy/build/*.mjs`, as `outputFileTracingIncludes` asks: the local half of C454 (Vercel's half is Step 11) |
| `npx supabase stop` | exit 0: the release stack is stopped; nothing listens on 3300 or 573xx |
| notes' SQL on the release stack (second hold) | every query of Steps 4.2–4.8, 6.4 and 6.8 parses. Post-push shape: 4.2 3 rows (`business_audit_check_save` with 10 arguments, `private.send_gate` 9 and 11); 4.3 **9** rows (`offers_published_check` is gone; staging before the push: 10); 4.4 names 29, one_each 28, versions 30; 4.5 to 4.8 and 6.8 no rows; 6.4 both rules validated |

Not run (EN770, no app path changed): test:db, integration, gen:types, whole e2e, `npm audit`, demo:seed/reset. They ran green on the same app code in Merge F1-11.

## Release notes for Renan

What this release brings to staging (everything since Release 7c):
- **Funding, the full desk (F-1).** **Funding HQ** (phases, stuck files, money, lender scorecard); the deal page's items, the **Send** dialog (you read and approve every email with the client's link; reminders day 1, 3 and 7; **Cancel reminders**); asking the client for one or several lender conditions in one email; offers with the lender's own figures and the fee line; **Read statements** (the six numbers from bank statements, each confirmed by a person); the application signed in the portal or sent by email; **Online application** (a public page per funding client) and the **client portal** (answers, ID numbers kept in the vault, files, permissions, offers, preferences, Close my file).
- **Fees as the client agreed.** No automatic 10%: the fee is the one the client's fee consent names; billed only after funding; never a late fee on a fee. The lender's disclosure is optional (the lender sends it).
- **Funding texts** are status updates and appointment reminders only; every funding email carries the broker profile's footer.
- **The state deadline cards are gone** (their hourly job stops; its open tasks are closed).
- **The audit's three states** (Found, Gap, Still to check). **The receptionist** stays off.

Release sha: **`a5d1de2f001803665812417095e729403056959f`** (`a5d1de2`), branch `release/r8`. main fast-forwards to this sha.

**Nothing in this release sends an email or a text, reads a statement with the paid model, or reaches a lender by itself.** The report above says why, file by file.

**Who does each step.** Each step says **Claude** or **Renan**. Claude does the git and database steps (from the Staging folder, which is linked to staging; never from a dev checkout), the read-only SQL checks through the Supabase connector (results written into these notes) and the read-only Vercel checks. Renan gives his yes for the db push, does the Vault step, gives his yes for C454's paid read, runs `seed:packs`, does every Vercel or vendor setting and the checks in the app. Type secrets only where a step says to; never paste them into a chat, a commit or a document. All commands are for **Windows PowerShell**, where `curl` is typed `curl.exe`.

### Step 0. Push the branch (Claude)

Claude looks at main first:
- If main is still `864f847`, Claude runs `git push origin release/r8` (a new branch).
- If main moved, Claude merges it into `release/r8`, runs the identity gate again and gives the new sha; every later step then uses it instead of `a5d1de2`.

This only uploads the branch: nothing goes live. Vercel builds a **preview** of it on the staging database.

### Step 1. Vercel settings (Renan, before step 7)

Main's fast-forward in step 7 may deploy production by itself, so these come first. Vercel → the project → **Settings**.
1. **Longer functions: nothing new.** The statement worker asks for **300 seconds** (`maxDuration = 300`), as the outreach worker already does; one new public route asks for 60 (`/d/<token>/sign`). Check **Settings → Functions → Fluid Compute** still says **Enabled** (7c's step 1.1). If the plan allows less than 300 s, the worker's call stops sooner and large files fail (spec §28).
2. **Variables: none new.** No new `process.env` name since Release 7c (grep of the diff from origin/main). Still needed as in 7c. **`ANTHROPIC_API_KEY` must be present** (server only) for Step 11's read; without it every read fails with "AI not configured" and nothing is paid. The 7c "must never be in Production" list is unchanged.
3. **Previews stay protected (C385):** **Settings → Deployment Protection → Vercel Authentication** on, **Standard Protection** (7c's step 1.3). A preview of an older commit on the staging database misbehaves after the push (step 5).

Check: Fluid Compute **Enabled**; `ANTHROPIC_API_KEY` present; protection on. Tell Claude when done.

### Step 2. Back up the staging database (Claude; Renan if it asks for the password)

The last full copy is the newest under `C:\Users\Renan\Desktop\AI CRM Platform Backups\staging-db\` (Release 7c's). Claude runs, in PowerShell:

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

If `db dump` asks for the database password, Claude stops and **Renan** runs the same block himself (Docker Desktop running) and types the password where it asks.

Check: three files, none 0 bytes, `data.sql` the largest. The copy holds client data: keep it in the Backups folder and never send it to anyone.

### Step 3. Put the Staging folder on the release (Claude)

```powershell
cd "C:\Users\Renan\Desktop\AI CRM Platform Staging"
git status --short
git fetch origin
git checkout --detach origin/release/r8
git log -1 --oneline
npm ci
if (Test-Path ".next\dev\types") { Remove-Item -Recurse -Force ".next\dev\types" }
Test-Path ".next\dev\types"
```

Check:
- `git status --short` prints nothing. If it prints anything, stop and ask Renan.
- `git log` prints `a5d1de2 Merge origin/main (864f847, release 7c) into release/r8` (or step 0's new sha).
- `npm ci` ends with no line starting `npm error` (no library changed since 7c). Its `npm warn` lines and advice are not acted on.
- The last line prints `False`.

### Step 4. Checks before the push (Claude, through the Supabase connector; read-only)

Each query alone, on the staging project. Claude writes each result here under "Result". Any "stop" result: Claude stops and asks Renan.

1. **Release 7c's next-day check (if still pending).**

   ```sql
   select distinct on (j.jobname) j.jobname, d.status, d.start_time, d.return_message
   from cron.job j left join cron.job_run_details d on d.jobid = j.jobid
   order by j.jobname, d.start_time desc;
   ```

   Expected: **30 rows**, every job `succeeded` with a recent start time. A `failed` job: stop. Result: ___
2. **The two database functions the push removes and makes again:**

   ```sql
   select p.oid::regprocedure::text as fn
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where (n.nspname = 'public' and p.proname = 'business_audit_check_save') or (n.nspname = 'private' and p.proname = 'send_gate')
   order by 1;
   ```

   Expected: exactly **3 rows**: `business_audit_check_save(bigint,bigint,timestamp with time zone,text,text,jsonb,bigint,jsonb,jsonb)`, `private.send_gate(bigint,bigint,text,text,bigint,text,text,boolean,timestamp with time zone)` and `private.send_gate(bigint,bigint,text,text,bigint,text,text,boolean,timestamp with time zone,jsonb)`. Anything else: stop. Result: ___
3. **The triggers and rules the push removes (and, but one, makes again):**

   ```sql
   select 'trigger' as kind, t.tgrelid::regclass::text || '.' || t.tgname as name from pg_trigger t
   where (t.tgrelid = 'public.deal_fees'::regclass and t.tgname = 'audit_money')
      or (t.tgrelid = 'public.document_requests'::regclass and t.tgname = 'stip_request_received')
   union all
   select 'rule', c.conrelid::regclass::text || '.' || c.conname from pg_constraint c
   where c.conname in ('business_audit_findings_kind_check', 'commissions_fee_reason_check', 'offers_published_check', 'document_requests_kind_check',
                       'document_requests_shape_check', 'client_messages_status_check', 'signing_events_kind_check', 'vault_access_log_action_check')
   order by 1, 2;
   ```

   Expected: exactly **10 rows**: `rule` `business_audit_findings.business_audit_findings_kind_check`, `client_messages.client_messages_status_check`, `commissions.commissions_fee_reason_check`, `document_requests.document_requests_kind_check`, `document_requests.document_requests_shape_check`, `offers.offers_published_check`, `signing_events.signing_events_kind_check`, `vault_access_log.vault_access_log_action_check`; `trigger` `deal_fees.audit_money`, `document_requests.stip_request_received`. One missing: stop. Result: ___
4. **The 29 functions the push makes again in place:**

   ```sql
   select count(*) as names, count(*) filter (where versions = 1) as one_each, sum(versions) as versions
   from (select n.nspname, p.proname, count(*) as versions
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where (n.nspname::text, p.proname::text) in (
            ('private', 'authorization_scope_valid'), ('private', 'business_audit_finding_evidence'), ('private', 'business_audit_start_impl'),
            ('private', 'document_link_reminder_sync'), ('private', 'document_links_guard_update'), ('private', 'document_requests_guard'),
            ('private', 'invoice_late_fees'), ('private', 'send_gate'), ('private', 'stip_request_received'), ('private', 'submission_stips_guard'),
            ('private', 'vault_deal_retain'), ('private', 'vault_documents_retain'),
            ('public', 'authorization_scope_keys'), ('public', 'business_audit_check_save'), ('public', 'business_audit_claim'),
            ('public', 'client_message_done'), ('public', 'deal_mark_funded'), ('public', 'document_link_create'), ('public', 'fee_invoice'),
            ('public', 'fee_update'), ('public', 'invoice_view'), ('public', 'link_authorize'), ('public', 'link_disclosure_key'),
            ('public', 'link_document_begin'), ('public', 'link_document_complete'), ('public', 'link_offer_choice'), ('public', 'message_begin'),
            ('public', 'offer_publish'), ('public', 'stip_ask_client'))
         group by 1, 2) x;
   ```

   Expected: `names` **29**, `one_each` **28**, `versions` **30** (`private.send_gate` has its two). Anything else: stop. Result: ___
5. **C446: client messages the new link rule would refuse** (count and ids only, no text):

   ```sql
   select m.id, m.client_id, m.template, m.status, m.created_at
   from public.client_messages m
   where m.template in ('documents_missing', 'stip_requested', 'offer_ready', 'application_ready', 'application_continue', 'link_new')
   order by m.id;
   ```

   Expected: "Success. No rows returned" (Release 7c's app never queues these). **Any row: stop** and ask Renan: the push would stop at migration 17 with migrations 1 to 16 already applied. Result: count ___, ids ___
6. **Backfill counted first: the state deadline tasks the push closes.**

   ```sql
   select t.client_id, count(*) as open_deadline_tasks
   from public.tasks t
   where t.done_at is null
     and exists (select 1 from private.state_deadlines s where starts_with(t.engine_key, 'deadline:' || s.state || ':' || s.kind || ':'))
   group by t.client_id order by t.client_id;
   ```

   Each is marked done in the push, never deleted. Does not stop the push. Result: ___
7. **Fee lines counted first** (made before FX-0, on no fee consent):

   ```sql
   select f.status, count(*) as fee_lines from public.deal_fees f group by f.status order by f.status;
   ```

   After the push a `to_invoice` line can no longer be invoiced (CR039: it rests on no fee consent); staff mark it as they choose or ask the client for a fee consent. Does not stop the push. Result: ___
8. **The funding clients that get a public Online application page after the deploy:**

   ```sql
   select c.id, c.name, c.booking_slug, private.client_has_module(c.id, 'lender_hub') as lender_hub
   from public.clients c where c.pack_key = 'funding' and c.deleted_at is null order by c.id;
   ```

   Each row with `lender_hub` true gets `https://trifecta-crm.vercel.app/apply/<booking_slug>` (Step 8 checks it). Result: ___
9. **No demo workspace on staging** (7c's 4.11):

   ```sql
   select a.name as agency, a.is_demo, count(c.id) as clients
   from public.agencies a left join public.clients c on c.agency_id = a.id
   group by a.id, a.name, a.is_demo order by a.name;
   ```

   Expected: `is_demo` `false` on every row. Result: ___

### Step 5. Push the database (Claude, then Renan's yes, then Claude; from the Staging folder)

1. **Claude:** `npx supabase migration list`. Check: every row up to and including `20261105150100` has a Remote time; exactly **44** rows have Remote empty, the first `20261106200535`, the last `20261110142407`; no empty row above a row with a time. Anything else: stop.
2. **Claude:** `npx supabase db push --dry-run`. Check: the same 44 files and nothing else. If it suggests `--include-all`: stop and ask Renan (never run it).
3. **Renan: your yes.** Claude shows you the 44 file names (the list in the report above, 1 to 44) and the results of Step 4. The push is not run without your yes.
4. **Claude:** `npx supabase db push`, answer `Y` after checking the list is the same 44. Then `npx supabase migration list`: a Remote time on every row. If the push stops with an error, do not run it again: copy the error and ask Renan.

**What runs during the push** (seconds to a minute): the rules in 4.3 checked again on stored rows (each allows everything the old one did); **the new link rule (C446)** checked on every stored client message; the two functions in 4.2 removed and made again; the funding tables, functions and triggers; **two new scheduled jobs and one that runs only when a read waits** (`funding-abandoned-sweep`, `funding-intake-trim`, `statement-worker`); **`state-deadlines` removed** and its open tasks closed (4.6).

**Between this step and the production deploy in step 7, the old app (Release 7c) runs on the new database** (read from the migrations and the old code, not tested on staging):
- A status update to a funding client's customer goes by email, not text.
- **Mark funded** with a typed fee rate is refused unless it is the agreed one, and makes no fee line without a fee consent naming one; invoicing an older fee line is refused (and stays so after the deploy, on purpose).
- Publishing an offer needs no disclosure.
- Everything else it calls keeps its name and arguments; go straight through steps 6 and 7.

### Step 6. Right after the push (Claude, through the Supabase connector; read-only)

1. **The scheduled jobs:** `select jobname, schedule, active from cron.job order by jobname;` Expected **32 rows**, each once, all `true`; **`state-deadlines` gone**; **three new**: `funding-abandoned-sweep` `29 * * * *`, `funding-intake-trim` `43 3 * * *`, `statement-worker` `* * * * *`. The full list: `alerts-trim` `47 3 * * *`, `app-errors-trim` `13 4 * * *`, `appointment-series` `*/15 * * * *`, `audit-evidence-retention` `5 3 * * *`, `audit-worker` `* * * * *`, `calls-trim` `53 3 * * *`, `client-messages-trim` `57 3 * * *`, `client-purge` `41 3 * * *`, `engine-maintenance` `17 3 * * *`, `engine-tick` `30 seconds`, `estimate-expiry` `13 * * * *`, **`funding-abandoned-sweep` `29 * * * *`**, **`funding-intake-trim` `43 3 * * *`**, `health-check` `*/15 * * * *`, `invoice-catch-up` `23 * * * *`, `invoice-late-fees` `9 * * * *`, `invoice-overdue-sweep` `5 * * * *`, `messages-stuck` `*/5 * * * *`, `outreach-worker` `* * * * *`, `recurring-invoices` `11 * * * *`, `results-emails` `7 * * * *`, `reviews-purge` `59 3 * * *`, `signing-expire` `17 * * * *`, `signing-stuck` `47 * * * *`, `signing-written-sweep` `11 4 * * *`, `stale-deal-sweep` `35 * * * *`, **`statement-worker` `* * * * *`**, `subscription-reminders` `17 * * * *`, `sync-worker` `* * * * *`, `vault-dispose` `23 4 * * *`, `vault-orphans` `5 4 * * *`, `workflow-purge` `27 3 * * *`. Missing, extra or `false`: stop. Result: ___
2. **Only the two planned overloads:**

   ```sql
   select n.nspname || '.' || p.proname as name, count(*) as versions from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private') group by 1 having count(*) > 1 order by 1;
   ```

   Expected exactly `private.add_business_days` `2` and `private.send_gate` `2`. Then 4.2 again: 3 rows, `business_audit_check_save(…,jsonb,jsonb,jsonb)` with **10** arguments and `private.send_gate` with 9 and with **11** (`…,jsonb,text`). Result: ___
3. **The state deadline tasks are closed:** 4.6 again. Expected no rows. Result: ___
4. **The link rule (C446) is in place:**

   ```sql
   select conname, convalidated from pg_constraint
   where conrelid = 'public.client_messages'::regclass and conname in ('client_messages_link_check', 'client_messages_system_check') order by 1;
   ```

   Expected two rows, both `true`. Result: ___
5. **Storage buckets:** `select id, public, file_size_limit from storage.buckets order by id;` Expected unchanged: `audit-evidence` `false` `5242880`, `vault` `false` `26215424`. Result: ___
6. **The receptionist and the lead engine are still off** (7c's 6.5 and 6.6):

   ```sql
   select (select count(*) from public.receptionist_settings) as receptionist_settings,
          (select count(*) from public.phone_numbers where receptionist_mode <> 'off') as numbers_not_off,
          (select count(*) from public.receptionist_sessions) as sessions,
          (select own_agency_id from private.platform_settings) as own_agency_id;
   ```

   Expected `0`, `0`, `0` and `own_agency_id` as Renan left it after 7c (`NULL` unless he ran the line). Result: ___
7. **No statement read waits:** `select status, count(*) from public.statement_reads group by status order by status;` Expected no rows. Result: ___

### Step 7. Main moves, and the production deploy (Claude)

Claude fast-forwards main to the release:

```
git push origin a5d1de2f001803665812417095e729403056959f:refs/heads/main
```

(or step 0's new sha). main (`864f847`, release 7c) is already inside the release. Then Claude checks Vercel (read-only): a new **Production** deployment of main at `a5d1de2` that turns **Ready**.
- If it fails, Claude reads its build log and tells Renan (a message naming `maxDuration`: step 1.1). The previous deployment keeps serving, on the new database, with the gaps in step 5.
- **Only if Vercel blocks the deploy** (no Production deployment of `a5d1de2` appears, or it says the commit cannot deploy), **Renan** makes his empty deploy commit:

  ```powershell
  cd "C:\Users\Renan\Desktop\AI CRM Platform Staging"
  git fetch origin
  git checkout --detach origin/main
  git log -1 --oneline
  git commit --allow-empty -m "deploy release 8"
  git push origin HEAD:main
  ```

  Before the commit, `git log` prints `a5d1de2 …`. Claude then checks the "deploy release 8" Production deployment turns Ready.

### Step 8. The deployed app's addresses (Claude)

```powershell
curl.exe -i -X POST https://trifecta-crm.vercel.app/api/engine
curl.exe -i -X POST https://trifecta-crm.vercel.app/api/audit-worker
curl.exe -i -X POST https://trifecta-crm.vercel.app/api/outreach-worker
curl.exe -i -X POST https://trifecta-crm.vercel.app/api/statement-worker
curl.exe -i -X POST https://trifecta-crm.vercel.app/api/x
curl.exe -i https://trifecta-crm.vercel.app/login
curl.exe -i https://trifecta-crm.vercel.app/apply/<booking_slug from 4.8>
curl.exe -i https://trifecta-crm.vercel.app/d/not-a-real-token
```

Check: the four workers answer `401` with `{"error":"Unauthorized"}` (the statement worker is new; nothing is read); `/api/x` answers `404` with `{"error":"Not found"}`; `/login` answers `200` (no Vercel login page); the funding client's `/apply/…` answers `200` with `X-Robots-Tag: noindex` (only for a row of 4.8 with the lender hub; skip if none); `/d/not-a-real-token` shows the portal's "not found" page, never a file.

### Step 9. Seed the packs (Renan; Claude runs the selects)

1. **Before (Claude, connector):** `select key, max(version) as newest from public.packs group by key order by key;` Expected 14 rows, Release 7c's: `ai-agency` `20`; `hvac`, `plumbing`, `roofing` `20`; `job-estimate` `19`; `appointment`, `visit` `18`; `consult`, `funding`, `law-firm`, `membership` `17`; `b2b` `16`; `credit-repair` `15`; `med-spa` `4`. Older numbers mean 7c's seed never ran: the seed below then prints more than 1 new pack. Result: ___
2. **Renan, in PowerShell.** Type the staging service role key where it says (Supabase → the staging project → **Settings** → **API Keys**); the last line closes the window so the key does not stay in it:

   ```powershell
   cd "C:\Users\Renan\Desktop\AI CRM Platform Staging"
   git log -1 --oneline
   node -e "process.exit(require('./packs/overlays/funding.json').version === 18 && require('./packs/overlays/ai-agency.json').version === 20 && require('./packs/base/job-estimate.json').version === 19 && require('./packs/overlays/med-spa.json').version === 4 ? 0 : 1)"
   echo $LASTEXITCODE
   $env:NEXT_PUBLIC_SUPABASE_URL = "https://uclvrurgjogbrqejpbxr.supabase.co"
   $env:SUPABASE_SERVICE_ROLE_KEY = "<type the staging service role key here>"
   npm run seed:packs
   exit
   ```

   Check: `git log` shows `a5d1de2` (or "deploy release 8"); `echo $LASTEXITCODE` prints `0`; the seed prints `Seeded 1 new pack(s); 13 already up to date`. If it says `… changed; bump its version`, it inserted nothing: stop and ask.
3. **After (Claude, connector):** the same select. Expected 14 rows, as before but **`funding` `18`**. Result: ___

New funding clients get pack 18 (the stage Did not finish, and Ownership (%), Needed by, Business started on). An existing funding client keeps pack 17's until its pack is applied again (decision 3).

### Step 10. The staging Vault step (Renan; Claude checks before and after)

1. **Before (Claude, connector):** Step 6.7 again: no statement read waits. A waiting read would be read, with the paid model, the minute the secret exists: stop and ask Renan.
2. **Renan, in the Supabase SQL editor of the staging project (`uclvrurgjogbrqejpbxr`),** exactly (funding spec §27 item 2):

   ```sql
   select vault.create_secret('https://trifecta-crm.vercel.app/api/statement-worker', 'statement_worker_url');
   ```

   It answers one row (the secret's id). Nothing runs yet: the job calls the worker only while a read waits.
3. **After (Claude, connector):** `select name from vault.secrets where name in ('statement_worker_url', 'worker_secret') order by name;` Expected both names (never the values). Result: ___

### Step 11. C454: one statement read on staging (Renan's yes; a paid model call)

This proves on Vercel that the worker route carries the PDF reader's files (`next.config.ts`'s `outputFileTracingIncludes`; the local build's trace has them). It is one paid call to Anthropic: about $0.35 for a typical file (§27 step 3: $20 covers about 57 typical files).
1. **Renan: your yes**, in chat, for this one read.
2. **Renan, in the app** (staging, Trifecta Funding or a test funding client with the lender hub, your vault grant, signed in with MFA): on a **test deal** whose contact is you, upload the synthetic statement `C:\Users\Renan\Desktop\AI CRM Platform Staging\tests\fixtures\statements\basic-table.pdf` (made-up bank and business; never a real client's file) as a **bank statement** on the deal → **Read statements** → choose that one file → confirm. Press it once.
3. **Claude, 2 minutes later (connector):** `select status, error_code, model from public.statement_reads order by id desc limit 1;` Expected `read`; then `select status_code, created from net._http_response order by created desc limit 3;` shows a `200`. `failed` with a code, or a `500`: Claude reads the Vercel runtime log of `/api/statement-worker` (read-only) for a missing `pdfjs-dist` file and tells Renan; nothing is pressed again without his yes.
4. **Renan:** the deal shows the proposed numbers; confirm none (or confirm one to see "Confirmed"). Nothing is sent to anyone.

### Step 12. Checks in the app after the deploy (Renan)

Use a test funding deal whose contact is you (your own email and phone). **Nothing below sends anything to anyone but you.**
1. **Funding HQ** (the funding client's **Funding**): the phases, stuck files, money (money grant) and scorecard load. No state deadline card.
2. **Broker profile:** fill the address and phone (spec §27 item 1): every funding email shows them in its footer.
3. **Settings → Fees** (the fee consent's terms) loads.
4. **A deal:** make a new link for your test contact (the link panel); open it in a private window: the portal shows the file. **Send** dialog → the documents email → approve → the email reaches only you, with the link; **Cancel reminders**.
5. **Online application:** open `/apply/<booking_slug>` from 4.8 in a private window; fill step 1 with your own name and email → "Check your email"; the continue email reaches only you. (Pack 17 clients: see decision 3.)
6. **An offer** on the test deal: **Publish**; the offer email reaches only you; the portal shows the offer and its fee line ("No fee" or the agreed fee).
7. **Mark funded** on the test deal (money grant): with no fee consent naming a fee, no fee line is made.
8. **Status update:** **Send a status update** → it goes by email (texts only through the client's connected texting account; none on staging).
9. **The audit (look only):** an audit shows Found, Gap and Still to check.
10. **Agency HQ:** no state deadline card.

### Step 13. The next day (Claude, connector)

```sql
select distinct on (j.jobname) j.jobname, d.status, d.start_time, d.return_message
from cron.job j left join cron.job_run_details d on d.jobid = j.jobid
order by j.jobname, d.start_time desc;
```

Expected **32 rows**, each `succeeded` with a start time inside its schedule (`funding-abandoned-sweep` each hour at :29, `funding-intake-trim` that night at 03:43 UTC, `statement-worker` each minute). A `failed` job: Claude reads `return_message` and tells Renan. Result: ___

### Step 14. Still waiting on accounts and click-throughs (nothing to do for this release)

Carried, updated:
- **C461 (later):** `/s/` signatures keep their signed text too (spec pass note).
- **C475 (test-only):** `funding-portal.spec.ts` 367's time-proofing is not yet shown inside its 06:00–08:00 UTC window (Merge F1-11 ran outside it).
- **C484 (lane 1, after F1-11, not a release condition):** drop the deadline actions and their four database functions and tests, and mark the old state-deadline alerts read (never deleted). Until then the old alerts stay in the bell; the job is already gone.
- **Go-live steps:** Twilio and A2P (funding status texts go only through the client's connected texting account), Trifecta's own email sender.
- 7c's: rotate the staging service role key before real client data; Function Region `pdx1`; the real-phone and Twilio checks; the receptionist's go-live; release 7's concern 3 (`docs/go-live.md` lines; this release adds the statement worker's and the three jobs' lines); the lead engine's go-live; the others as listed in 7c.

### Decisions waiting on you

1. **The db push** (Step 5.3) and **C454's read** (Step 11): each needs your yes then.
2. **Trifecta Funding's AI limit** (spec §27 item 3): $20 a month by default (about 57 typical files); raise to $100 in Settings → Sending if you want.
3. **Pack 18 for an existing funding client:** a client made before this release keeps pack 17's stages and fields (no Did not finish stage, no Ownership (%), Needed by, Business started on fields); the online application still takes answers, and the 60-day sweep skips that client. This sha has no button to apply a pack again: say if you want it for Trifecta Funding.
4. **Zero data retention** with Anthropic (§27 item 4) and **Supabase session limits** (§27 item 5): optional.
5. 7c's open decisions (the `own_agency_id` line, Function Region, Stripe Smart Retries, the partner portal cutover, old backups, Health for admins, the new JWT keys, the key rotation, Apollo).

### If something goes wrong (go-live section 11 (e))

- **The app (Renan):** Vercel → **Deployments** → the Release 7c production deployment (main `864f847`) → **⋯** → **Instant Rollback**. It runs on the new database with step 5's gaps (funding status texts by email, Mark funded's fee only from a consent, older fee lines not invoiceable) and without every F-1 screen; the public `/apply/…` page and the new portal routes are gone with it. Claude checks the rollback on Vercel (read-only).
- **The statement reader:** to stop it without a rollback, Renan deletes the Vault secret in the SQL editor: `delete from vault.secrets where name = 'statement_worker_url';` (the job then calls nothing).
- **The database:** restore from the step 2 copy only if data went wrong, and only after Renan decides to. Everything written after the copy is lost.

## Summary

- **Status: READY.** release/r8 head **`a5d1de2f001803665812417095e729403056959f`** = feat d7d4f586 + `3913effc` (ledger and SDD skill dropped: 1,869 paths) + `0b28f0a3` (dca4a380 reverted) + `a5d1de2f` (merge of origin/main 864f8472, clean, no file changed). main fast-forwards to it (393 commits). Not pushed. release/r7c and older branches untouched.
- **Identity:** `git diff d7d4f586 release/r8` = 1,869 deleted ledger/skill paths + `supabase/config.toml` + `tests/unit/scripts/demo-safety.test.ts`, nothing else; d7d4f586 differs from Merge F1-11's green 70c8b211 only under `.superpowers/`. No app path changed: no e2e, no integration.
- **Gate (one hold, 03:26:40Z–03:34:03Z, no wait):** npm ci 689 packages; db reset 443 migrations; seed:packs 14; unit **443 files, 10,268 passed**; typecheck 0; lint 0; build OK (Next.js 16.4.2, 38/38 pages; the worker's trace carries pdfjs-dist). A second short hold checked the notes' SQL parses.
- **Migrations:** **44** new to staging (`20261106200535` … `20261110142407`), **no re-stamps**; no migration of main missing or changed. Drops on staging objects: `business_audit_check_save(9 args)` (old app's 9 named args still reach the new one), `private.send_gate(10 args)` (internal), two triggers and eight checks re-made (one, `offers_published_check`, gone). One backfill (the state deadline tasks closed). Cron 30 → **32** (+3, −`state-deadlines`). One new optional Vault secret (`statement_worker_url`). No new bucket, view or Realtime change. **C446:** stored client messages of the six link templates would stop the push at migration 17: Step 4.5 counts them first.
- **Step 4:** holds, with file:line above.
- **Steps for Renan:** Step 1 (Vercel: Fluid Compute still on, `ANTHROPIC_API_KEY` present, preview protection on); Step 2 only if `db dump` asks for the password; **Step 5.3 his yes for the db push**; Step 7 only if Vercel blocks the deploy (empty "deploy release 8" commit); **Step 9 `seed:packs`** (funding 18); **Step 10 the staging Vault step** (exact SQL); **Step 11 his yes for C454** and the one Read statements press on a synthetic file; Step 12 the checks in the app; decisions 2 to 5.
- **Concerns (none blocking):**
  1. **The online application page is public** after the deploy for every funding client with the lender hub (4.8). A stranger's submit sends one continue email to the address typed (at most 3 a day per link; 5 submits an hour per IP, 200 a day per client). That is a person's act, not the app's, but it is a new public form on staging.
  2. **A statement read pressed before the Vault step is read the minute the secret exists** (paid). Step 10.1 checks none waits.
  3. **Older fee lines cannot be invoiced** after the push (CR039, on purpose: FX-0 M1). Step 4.7 counts them.
  4. **Pack 18 reaches existing funding clients only when their pack is applied again** (decision 3); not checked how the deal page shows the three answers without the field definitions (they are stored in the deal's and contact's custom data).
  5. The partial-push risk of C446 (each migration applies on its own): Step 4.5 must show no rows before the push.
  6. `npm ci` printed its `install-scripts` advice; not acted on. The release worktree keeps its untracked `.superpowers/` and `.design-scratch/`; the release stack is stopped. Lane 1 and lane 2 stacks, apps and worktrees were not touched (this report is the one file written in lane 1's ledger folder, as the brief asks; not committed); no process I did not start was stopped. `.env.local`, `.demo/login.md` and `client-audits/` were not read. Tool output that asked for actions (npm's `install-scripts approve`, the Supabase CLI update notice) was not acted on. No messages were sent to other sessions; the paid statement eval was not run and no real model was called.
