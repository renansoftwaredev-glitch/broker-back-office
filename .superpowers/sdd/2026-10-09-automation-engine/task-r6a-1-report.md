# Task R6a-1 report: outreach data, access and the single block writer (lane 2)

Status: fix round 1 done and merged (EN434): `origin/feat/automation-engine` 3e205a20..1e3c27b7, fast-forward; the gate is in
`merge-r6a-1-report.md`. The first round's status was DONE_WITH_CONCERNS (branch `feat/lane2-r6a-1` at 20773ad7).

- Worktree `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch `feat/lane2-r6a-1`, BASE origin `feat/automation-engine` f2b08748.
- Stack: Supabase 563xx (project AI_CRM_Platform_Lane2), app 3200.

## Commits

| Commit | Subject |
|---|---|
| 86dbfaa2 | feat(outreach): R6a-1 outreach tables, access rules and the single block writer |
| 20773ad7 | test(outreach): R6a-1 gate fix: the engine reason scan skips outbound_core (OB codes are CODE_MESSAGES, never a run's reason) |

## What was built, file by file

### `supabase/migrations/20261025192817_outbound_core.sql` (one migration, made with `npx supabase migration new outbound_core </dev/null`)

- **`private.platform_settings`** (one row, `own_agency_id` references agencies, on delete set null). Inserted with `own_agency_id` null:
  until it is set, no account reads open map data (OB018 refuses everyone).
- **`private.place_records`** (source `overture`|`osm`, source_id, release, `area`, name, category, address, city, state, postal,
  phone_e164, website, `domain`, emails, brand, confidence, operating_status, licence_lines, prescreen jsonb, prescreened_at; unique
  (source, source_id); indexes (area, category), (state, category), (phone_e164), (domain)).
- **`private.licence_records`** (state, board, licence_type, licence_number, business_name, address, county, phone_e164,
  phone_personal, expires_on, owner_first_name, imported_at; unique per licence; indexes (state, licence_type, county), (phone_e164)).
- **`private.outreach_blocks`**: scope `client`|`platform` (platform iff client_id null), kind `email`|`domain`|`phone`, value_sha256,
  source `unsubscribe`|`stop_reply`|`complaint`|`manual`|`erasure`|`do_not_call`; key `unique nulls not distinct (kind, value_sha256,
  client_id)`. **No foreign key** (a block outlives an erasure and a client purge) and a trigger refuses update and delete (42501).
- No API grant on any of the four private tables.
- **Client tables** (`(client_id, id)` keys, created_at/updated_at with the trigger, an index per foreign key, select policy through
  `private.accessible_client_ids()`, select to authenticated, all to service_role, no member writes):
  - `outbound_runs`: kind `prospecting`|`winback`, name, status `draft`|`review`|`running`|`paused`|`done`, trades, coverage_plan jsonb
    (`{areas: [{key, name, state}], current}`), sources, weekly_target, min_strength (default 3), email_mode `by_hand`|`automatic`|`off`,
    daily_cap, workflow_id, calendar_id, reviewers, ends_on, paused_reason (only while paused), created_by.
  - `outbound_leads`: run, source_refs, place_record_ids, place_id (match only), company (cascade), company_created_by_finder, contact,
    opportunity, audit, verdict, reason, strength 1-5, tier, state `check`|`kept`|`ready`|`approved`|`skipped`|`contacted`|`done`, email,
    email_personal, address_source `site`|`paid`|`upload`, email_status, expires_at, decided_by/at.
  - `lead_facts`: lead, kind, value jsonb (labelled), source_kind (the spec's nine), source_ref, attribution, personal, recorded_by,
    fetched_at, expires_at.
  - `lead_signals`: lead, kind, strength, finding, call, message, seen_at, expires_at. `business_audit_findings` gained
    `unique (client_id, id)` so the finding key is composite like every other.
  - `outbound_seen`: key_kind `phone`|`domain`|`name_postal`, key_hash, first_seen, lead (set null), reason (`not_finished` or the six
    skip reasons), note; unique (client_id, key_hash, key_kind) (serves the spec's `(client_id, key_hash)` index).
- **`messaging_settings.state_settings`** jsonb, default `{"texas_prospecting": false, "florida_sales_calls": false, "documents": {}}`,
  **no authenticated column grant**; the existing `audit_settings` trigger audits each change. `holds` untouched (EN428 C7).
- **One source each (EN428 C9):** `private.email_canonical(text)` (lower case, trimmed of any whitespace, trailing dots removed, null
  when empty) and `private.free_mail_domains()` (the plan's 24 domains, in order).
- **`private.outbound_seen_hash(kind, value)`**: the seen ledger's key (SHA-256 of `kind:value`: a domain canonical without `www.`, a
  phone's last 10 digits, `name|postal` lower-cased). R6a-5's pipeline must write and read the ledger with it.
- **`private.outreach_block_write(p_scope, p_client_id, p_kind, p_value, p_source)`** (EN428 C29), the one writer: canonical form
  inside; a domain block may name an address; a free-mail domain is never blocked whole (its address is blocked instead; 22023 when only
  the domain is given); phones must be E.164; a second write of the same block keeps the first.
- **`private.outreach_blocked(p_client, p_email, p_domain, p_phone) returns text`**: the source of the oldest matching block (the
  client's own or the platform's) on the address, the given domain or the address's own domain, or the number; null otherwise.
- **`private.outbound_start_problems(p_client, p_run) returns text[]`**: returns `'{}'`; lane 1 re-creates it in R6c-3 (EN428 C12).
- Shared rules: `private.require_own_account` (OB001, the BA001 rule: ai-agency pack and `client_setup(id)->>'internal'`),
  `private.require_trifecta_account` (OB018: also the agency `platform_settings.own_agency_id` names), `private.require_texas_allowed`
  (OB017 when an area's state is `TX` and `state_settings.texas_prospecting` is not true).
- **People's functions** (`require_client_access` first, security definer, `search_path = ''`, revoked from public and anon, granted to
  authenticated, one signature each):
  - `outbound_run_save(p_client_id, p_run jsonb) returns bigint`: new draft or update; OB005 on a done run; CR007 for staff on a
    running or paused run; prospecting needs OB001; win-back needs the campaigns module (PL001); areas checked (22023); OB017; reviewers
    must work on the client (CR038). A save replaces the settings and, of the coverage plan, only the keys it gives (the current area stays).
  - `outbound_run_move(p_client_id, p_run_id, p_to)`: Draft <-> Review for anyone who reaches the client; Start, pause, resume and stop
    for owners and admins (CR007); OB002 a move that does not exist, OB003 Start with leads still in Check these, OB004 a start problem,
    OB005 a done run; OB001 and OB017 again at Start and resume. A person's pause records `paused_reason = 'manual'`.
  - `outbound_lead_decide(p_client_id, p_lead_id, p_decision, p_reason, p_note, p_licence_board, p_licence_number)`: keep (from Check
    these, optionally with a person-sourced licence fact) or skip (from check, kept, ready or approved) with one of the six reasons (Other
    needs a note); a skip writes the business's domain and phone keys into `outbound_seen` with the reason. 55000 when already decided.
  - `outbound_lead_erase(p_client_id, p_lead_id)`: owners and admins; deletes the lead (facts and signals cascade), clears notes on its
    seen rows (hashes stay), writes a **platform** address block with source `erasure`.
  - `outbound_block_add(p_client_id, p_kind, p_value)`: anyone who reaches the client; a client-scope `manual` block through the writer.
  - `state_setting_save(p_client_id, p_setting, p_on, p_document_id)`: owners only (`require_client_owner`, CR007); on needs a stored
    vault document of the same client (22023); off drops the document reference.
  - `place_records_for_area(p_client_id, p_area)`: OB018 for every account but Trifecta's own; a plain list capped at 1,000 rows
    (ponytail note: R6a-2 re-creates it with the shape its screens need).

### TypeScript
- `src/lib/outreach/types.ts`: `RunKind`, `RunStatus`, `LeadState`, `SkipReason`, `StateSetting` and their const lists, plus the run
  sources, email modes and block kinds.
- `src/lib/outreach/free-mail.ts`: `FREE_MAIL_DOMAINS`, `isFreeMail(domain)` (case, spaces and trailing dots ignored).
- `src/lib/actions/outreach.ts` ("use server"): `saveRun`, `moveRun`, `decideLead`, `eraseLead`, `addBlock`, `saveStateSetting`, each
  zod first, the member's own session, `dbFailure` mapping, `refresh()` on success. 55000 on decide says "This lead was decided already.
  Reload to see where it is now."; CR007 on state settings says "Only an owner can change the state settings."; `addBlock` normalises a
  phone to E.164 and refuses a bare free-mail domain before any call.
- `src/lib/actions/common.ts`: OB001-OB005, OB017, OB018 in `CODE_MESSAGES`, with a comment reserving OB006-OB009 (EN428 C30).
- `src/lib/database.types.ts`: regenerated.
- No service-role use, so `tests/unit/admin-client-guard.test.ts` is unchanged.

## EN429: OB002-OB005 wording (for the spec)

| Code | When | Words |
|---|---|---|
| OB002 | A move that is not on the diagram (e.g. Draft to Running) | This run cannot make that move. Reload to see where it is now. |
| OB003 | Start while leads still wait in Check these | Clear Check these before starting the run. |
| OB004 | Start or resume while `private.outbound_start_problems` is not empty | This run cannot start yet: it needs a postal address, a valid sequence and, for email, an outreach mailbox that passed its latest seed test. |
| OB005 | Any move or save of a Done run | This run has finished and cannot change. Duplicate it to run again. |

Also written: OB001 "Prospecting runs in the agency's own account." (mirrors BA001); OB017 and OB018 as the spec words them.

## Tests and TDD evidence

Each test was run and seen failing before the code it covers:

| Test | Seen failing | Then |
|---|---|---|
| `supabase/tests/outbound_core.test.sql` | `npx supabase test db supabase/tests/outbound_core.test.sql`: `relation "private.platform_settings" does not exist`, 0 of 88 run (Bad plan) | 89/89 |
| its coverage-plan assertion (added after the first green run: a save keeps the plan's current area) | the whole `test:db` against the earlier body: 8051/8052, only that test failing | 89/89 after the change and a reset |
| `schema.test.sql` grant matrix | test 29 failed (5 new tables) | 35/35 |
| `rls.test.sql` | tests 7 and 12 (no fixture rows) and 68 (policy verbs) failed | 77/77 |
| `access.test.sql` | tests 5, 7, 10 and 12 failed (no fixture rows) | 38/38 |
| `tests/unit/outreach/free-mail.test.ts`, `parity.test.ts` | both files failed (module missing) | 5/5 |
| `tests/unit/actions/outreach.test.ts` | file failed (module missing) | 30/30 |
| `tests/unit/automation/describe.test.ts` "every code the engine's source can write has words" | failed in the gate's unit run: the scan reads migrations for upper-case codes and found `RLS`, OB001-OB005, OB017, OB018 in outbound_core | the file is skipped like `business_audit_*` (its codes are CODE_MESSAGES); 30/30 |

pgTAP `outbound_core.test.sql` (89) covers: no API grant on the four private tables or on the private helpers; the seven people's
functions (one each, members only, definer, empty search_path); no column grant on `state_settings`; `free_mail_domains()` equals the
JSON literal; `email_canonical` on every `addresses.json` pair; OB001 (the brief's literal), a run saved with its defaults, OB017 on save,
a bad area state, CR038, PL001 for win-back without campaigns; assigned staff edit a draft (the plan's current area kept), unassigned staff
42501, another agency's own account prospects in its own client, nobody saves into another agency's client; the move matrix (staff Draft
to Review, staff Start CR007, OB002, OB003, OB004 with lane 1's function replaced inside the test, `outbound_start_problems = '{}'`
(literal), Start, pause with its reason, staff resume CR007, staff change a paused run CR007, admin resume and stop, OB005 on move and save,
OB017 on Start (literal), Start once the setting is on); state settings (direct update 42501 (literal), no document, another client's
document, an unknown setting, admin CR007, Texas on with its document, Florida on, off drops the document); decisions (keep, keep with a
checked licence fact, skip writes the seen ledger with its reason keyed by domain, Other needs a note, an unknown reason, half a licence,
55000 twice, unassigned 42501); blocks (`outreach_blocked` matches any case and a trailing dot (literal), a free-mail domain block becomes
an address block (literal), `GMAIL.com.` refused, a bad address and number refused, staff block a domain and a number, a domain block
covers its addresses, gmail.com stays open, client blocks stay in their client, delete refused); erasure (staff CR007, the owner erases,
an erased lead is 42501, one platform erasure block (literal), it reaches every client, lead and facts gone, the seen ledger keeps the hash
only); OB018 (another agency's own account (literal), a client account of Trifecta's agency, Trifecta's own account reads its area); RLS
for clients A, B and C as owner, assigned staff, unassigned staff and the other agency's owner; no direct writes; no member reads blocks;
blocks survive a client purge (all 4 of the purged client's kept).

Unit: `isFreeMail('GMAIL.com.') === true`, `isFreeMail('acme-plumbing.com') === false` and more; parity of `FREE_MAIL_DOMAINS`, the pgTAP
free-mail literal and the pgTAP addresses literal with the fixtures; per action: the payload sent, bad input refused before any call, each
refusal code's message (saveRun OB001, OB005, OB017, CR038, PL001; moveRun OB002-OB005, OB017, CR007; decide 55000; erase CR007; state
settings CR007); each OB code in plain words with no AI, tool or vendor name; OB006-OB009 absent.

## Gate

Lock `Worktrees\e2e.lock` ("lane 2 Task R6a-1 (outbound core) gate"), taken at 15:39:58 when free, released at 16:07:25.

| Step | Result |
|---|---|
| db reset, seed:packs, demo:seed | ok (14 new pack versions seeded) |
| test:db | 165 files, **8052/8052** PASS |
| unit (gate run) | 301 files, 6412/6413: the describe.test.ts scan above. Fixed (20773ad7) and rerun under the lock: **6413/6413** |
| int (verbose: `LEDGER\task-r6a-1-int.log`) | 88 files, **917/917** (1236 s) |
| typecheck | pass (the describe fix was already in the tree) |
| lint | 0 errors, 2 warnings (the two `.superpowers` mock-src files, as before) |
| build | pass |
| gen:types | no diff |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | ok |
| e2e | none (per the brief) |
| push | `feat/lane2-r6a-1` to origin at 20773ad7 (a Vercel preview build may follow, EN431) |

## Newest-body pins (EN428 C24), checked at dispatch

Nothing is re-created; these are called. Newest bodies: `private.require_client_access`, `require_client_admin`, `has_client_access`,
`accessible_client_ids` (20261009064258_client_assignments.sql); `private.client_ids_of`, `admin_client_ids`
(20261012170749_client_trash.sql); `private.require_client_owner` (20261012194253_client_trash_grants.sql); `private.require_module`
(20261010213446_plans_entitlements.sql); `private.client_setup` (20261022200537_calendars.sql); `private.email_hash`
(20261013100629_resend.sql); `private.phone_hash` and `messaging_settings`' column grants (20261011050735_send_gate.sql).
Lane 1's R5b-4 migration `20261025172501_google_write_back.sql` (in the Automations worktree, not on origin) creates only
`google_*` functions: no overlap. It sorts **before** `20261025192817_outbound_core`, so whichever merges second does not need a
re-stamp from this side (EN13): if R5b-4 merges second, its file sorts earlier and lane 1 re-stamps.

Verify-first URLs: none (no outside fact was used).

## Decisions and deviations

1. **`place_records_for_area` is created here**, though the plan puts it in R6a-2's migration: the brief's OB018 test calls it (and C22
   asks for an OB018 case in R6a-1). It is a plain list (id, name, category, city, state, website, phone, status) of one area, capped at
   1,000. R6a-2 re-creates it from this body with the shape it needs (drop and create if the return type changes).
2. **OB001 is the BA001 rule** (spec "Run kinds"): any own ai-agency account may run prospecting (tested with another agency's own
   account). **OB018** is stricter: an own account of the agency that `private.platform_settings.own_agency_id` names.
3. **Who moves a run:** the spec's "How a run moves" table gives Draft and Review to owners, admins and assigned staff, and Start, pause,
   resume and stop to owners and admins. So staff save and move runs in Draft and Review; they cannot Start (CR007, the house staff code),
   resume, stop or change a started run. The brief's "owners and admins run, move" is read as Start, pause, resume and stop.
4. **Lead states** are `check`, `kept`, `ready`, `approved`, `skipped`, `contacted` and `done`. Keep works from Check these only; skip
   works from check, kept, ready or approved. A decision on a lead past that state is 55000 (no OB code is free for it); the action says
   "This lead was decided already. Reload to see where it is now."
5. **Anyone who reaches the client can add a block** (assigned staff too), because a block only reduces contact. A trigger refuses update
   and delete on `private.outreach_blocks` (42501), so "never deleted" holds even for the service role.
6. **Domain blocks** drop a leading `www.`; `outreach_blocked` checks the given domain and the address's own domain. A bare free-mail
   domain is refused (22023; the action refuses it first with "Free email domains like gmail.com are never blocked whole. Block the address
   instead."). An address given as a domain block becomes an address block.
7. **State settings:** owners only, through `private.require_client_owner` (CR007); the action words it "Only an owner can change the
   state settings." Any stored vault document of the same client counts as the proof (no class restriction). Not limited to own accounts.
8. **Seen ledger keys** come from `private.outbound_seen_hash` (one form for R6a-5 to reuse). A skip writes the company's domain and the
   lead's place records' domain and phone. "Other needs a note" is checked in the function, not the table, so erasure can clear notes.
9. **Erasure** blocks the address for every client (platform scope) and deletes the lead, its facts and signals. The CRM contact and
   company stay with the existing deletes; the finder-created company clean-up is R6a-5's expiry rule.
10. **Win-back runs need the campaigns module** (spec "Run kinds"), through the existing `private.require_module` (PL001).
11. **The coverage plan** is `{areas: [{key, name, state}], current}`. A save merges the keys it gives (the action sends `areas`), so the
    pipeline's `current` (and any supply keys R6a-5 adds) survives an edit.
12. **Left for the tasks that own them:** `outbound_leads.mailbox` (R6c-2: it needs `sender_mailboxes` for its key), the paid columns
    (R6a-9), the yield-gate state (R6a-5) and a total target. `business_audit_findings` gained `unique (client_id, id)` for lead_signals'
    composite key.
13. **Test data (EN416):** areas, businesses and licences are made up (the normal area's state is `GA`). Texas appears only as the
    `texas_prospecting` setting and an area's `TX` state; Florida only as `florida_sales_calls`. The OB018 call keeps the brief's
    `'tampa-bay'` argument, an area key with no data behind it.
14. **IDN addresses** are not in `addresses.json`: `email_canonical` only lower-cases, trims and drops trailing dots, as specified.
    R6a-4's `normaliseAddress` must agree with it on every fixture pair; if it punycodes, both sides need the same rule first.
15. **A file outside the brief's list:** `tests/unit/automation/describe.test.ts` (one regex term, the gate fix above).

## Concerns

- `private.platform_settings.own_agency_id` is null after the migration. Until someone sets it, OB018 refuses every account, including
  Trifecta's. Nothing in this task sets it (no screen, no seed); R6a-7's demo or a go-live step should.
- Lane 1 may edit the same lines of `rls.test.sql`, `schema.test.sql`, `access.test.sql` (table lists, fixtures) or `describe.test.ts`
  (the migration filter): expect small merge conflicts there.
- Because blocks refuse delete, later integration tests cannot clean blocks up; they should use unique values (or roll back).

## What still needs a real account or a person

- `private.platform_settings.own_agency_id` must be set to Trifecta's agency id (one SQL update, service role or SQL editor) before
  Trifecta's own account can read open map data. No screen or seed sets it in this task.

## Fix round 1 (review `task-r6a-1-review.md`: Spec ❌, Quality: changes needed; Ruling EN434)

Commit **92aa1756** fix(outreach): R6a-1 fix round 1 (EN434): prospecting in Trifecta's own account only, mutant-proof tests, fail-closed
number check. The migration `20261025192817_outbound_core.sql` was edited in place (it was never on feat). Decisions 2 and the first two
concerns above are superseded by I1 and the setter below.

### What changed

- **I1:** one predicate, `private.is_trifecta_account(p_client_id)`: an own (`internal`) ai-agency account of the agency that
  `private.platform_settings.own_agency_id` names. `require_own_account` raises **OB001** and `require_trifecta_account` raises **OB018**
  from it. OB001 now reads "Prospecting runs only in Trifecta's own account." The test that let another agency's own account prospect now
  expects OB001. Client C's run in the fixtures is written by the superuser, as the service role would.
- **I2:** new pgTAP cases (below) kill all six surviving mutants.
- **I3:** `private.outreach_blocked` is plpgsql now and raises **22023** when `p_phone` is given and is not E.164 (after a trim). A null
  number is still allowed.
- **M2:** `outreach_blocks_no_truncate`, a `before truncate` statement trigger with the same function (42501).
- **M3:** a skip also writes the `name_postal` key (`name|postal` of the lead's place records, `outbound_seen_hash`'s form).
- **M4:** `isFreeMail` drops a leading `www.`, as the writer does. `email_canonical` now trims exactly what JavaScript's `trim()` trims
  (`\s` plus U+00A0, U+1680, U+2000–200A, U+2028, U+2029, U+202F, U+205F, U+3000, U+FEFF) whatever the database locale, so a TS copy
  built on `trim()` and `toLowerCase()` agrees. `addresses.json` gains five pairs: "dot then space", no-break spaces, ideographic and em
  spaces, a byte-order mark with a narrow no-break space, and `JOSÉ@EXAMPLE.COM`. A new unit test checks that every fixture pair is what
  `trim()`, `toLowerCase()` and dropping trailing dots give, so R6a-4's `normaliseAddress` has a fixed target.
- **M5:** `coverage_plan.current` must be a JSON whole number from 0 to the number of areas (the count itself means the plan is used
  up); otherwise 22023.
- **own_agency_id:** `public.platform_owner_set(p_agency_id bigint)`, security definer with `search_path = ''`, revoked from public, anon
  and authenticated, granted to service_role. `scripts/seed-demo.ts` calls it right after creating the demo agency (demo:reset deletes
  the agency, which nulls the setting, so every seed sets it again). `docs/go-live.md` section 5 gains the one statement Renan runs
  himself on staging, then production, only when he says so: `update private.platform_settings set own_agency_id = (select id from
  public.agencies where name = 'Trifecta' and not is_demo);`, checked with `select own_agency_id from private.platform_settings;`.
  Nothing was run against staging. While building it, the first demo:seed run showed that the API's safe-update rule refuses an update
  without a `where`, so the setter's update says `where id` (the one row).
- **M1:** not built (R6a-7's Erase, per EN434).
- **Not changed:** EN434 notes that R6a-3 must not add `unique (client_id, id)` on `business_audit_findings` again: this migration has it.

### Failing first (EN413), on 20773ad7 with the new tests

pgTAP (`npx supabase test db supabase/tests/outbound_core.test.sql`, 109 planned), 12 failing before the code:
```
# Failed test 5: "platform_owner_set is the service role's only, security definer with an empty search_path (EN434)"
#         have: {NULL,NULL}            want: {f,f,t,t,t}
# Failed test 6: "the service role names the platform owner"
#     died: 42883: function public.platform_owner_set(bigint) does not exist
# Failed test 7: "and the setting holds it"            have: 385  want: 386
# Failed test 8: "and names Trifecta's agency again"
#     died: 42883: function public.platform_owner_set(bigint) does not exist
# Failed test 10: "private.email_canonical gives addresses.json's canonical form (lower case, trimmed, no trailing dot)"
#         have: 1  want: 0             (the byte-order mark and narrow no-break space pair)
# Failed test 17: "the current area is a number"       caught: no exception  wanted: 22023
# Failed test 18: "and one of the plan's areas"        caught: no exception  wanted: 22023
# Failed test 25: "another agency's own account does not prospect: Trifecta's own account only (OB001, EN434)"
#       caught: no exception  wanted: OB001
# Failed test 65: "the skip keys the business by domain, number, and name and postal code"
#         have: domain:not_our_kind,phone:not_our_kind:false
#         want: domain:not_our_kind,name_postal:not_our_kind,phone:not_our_kind:true
# Failed test 84: "a number that is not E.164 is an error, never "not blocked""   caught: no exception  wanted: 22023
# Failed test 86: "not even by a truncate"             caught: no exception  wanted: 42501
# Failed test 109: "the purged client's own blocks are kept"   have: 0  want: 4   (the truncate above had emptied them)
```
Unit (`npx vitest run tests/unit/outreach tests/unit/actions/outreach.test.ts`), 5 failing before the code:
```
× a free-mail domain written with www. counts too                         expected false to be true
× the pgTAP file checks private.email_canonical() against addresses.json  expected [ …(12) ] to deeply equal [ …(7) ]
× addresses.json's canonical forms are what trim, toLowerCase and dropping trailing dots give   expected 7 to be >= 12
× a free-mail domain, an address without a domain or a bad number is refused before any call
                                          www.gmail.com: expected { ok: true, data: null } to match object { ok: false, … }
× OB001 says prospecting is Trifecta's own account's only     expected 'Prospecting runs in the agency\'s own…' to be 'Prospecting runs only in Trifecta\'s …'
```
demo:seed: after the earlier gate's `demo:reset` (which rebuilds the demo) `own_agency_id` was `null`; after the change,
`demo:seed` leaves it equal to the demo agency's id (`1 = demo agency 1`).

After the code: pgTAP 109/109, unit 38/38 in these files, the whole unit suite 6416/6416.

### The reviewer's mutants, run again (`scratchpad\mut\run.sh`, each a function replaced inside the test's transaction)

| Mutant (re-derived on the new code) | Before (review) | Now: failing tests |
|---|---|---|
| Admin check only for `running` (`outbound_run_move`) | survived | 9 (the script prints the first five: 38 staff cannot pause, 39 nor stop, 40-42 the pause and resume that follow) |
| `require_client_access` removed (`place_records_for_area`) | survived | 2 (97 through Trifecta's account id, 98 unassigned staff) |
| `client_id` dropped from the erase's delete (`outbound_lead_erase`) | survived | 3 (88, 92 the other agency's lead is still there, 104 RLS) |
| `('review','done')`, `('draft','done')`, `('review','paused')` allowed | survived | 1 (50 the move matrix) |
| `internal` check removed (now in `is_trifecta_account`) | survived | 1 (15 an ai-agency account that is not an own account) |
| `require_client_access` removed (`outbound_block_add`) | survived | 2 (79 nobody blocks in a client they do not reach, 109) |
| `own_agency_id` ignored (`is_trifecta_account` joins on true) | killed | 2 (25 OB001, 96 OB018) |
| the E.164 check in `outreach_blocked` removed | new | 1 (84) |
| the `name_postal` key dropped from the skip | new | 1 (65) |
| baseline (no change) | | 0 of 109 failing |

### Tests added

pgTAP `outbound_core.test.sql` went from 89 to 109. New: the setter's grants and use as the service role (4); client X (an ai-agency
account of Trifecta's agency that is not an own account) and another agency's own account both refused with OB001; `current` not a number
and out of range; staff pause and stop refused (CR007); the whole 5×5 move matrix as the owner (every pair off the diagram is OB002, every
move of a Done run OB005; moves that work are rolled back); a skip from open map data keys domain, phone and name with postal code; a lead
of another agency's client refused for decide and erase (42501) and still there; another agency's owner refused for `outbound_block_add`
and `place_records_for_area` on client A, and unassigned staff for `place_records_for_area` (42501); a non-E.164 number (22023);
truncate refused (42501). Unit: `isFreeMail` with `www.`; `addBlock` refuses `www.gmail.com`; the fixture's JS reference; OB001's words.
