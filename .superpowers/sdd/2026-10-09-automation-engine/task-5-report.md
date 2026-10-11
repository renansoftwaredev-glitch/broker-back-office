# Task 5 report: messaging tables and the send gate

Status: DONE_WITH_CONCERNS
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE 37b4ee2.
Commit: `094d285 feat(db): messages, connections, messaging settings, suppressions and the send gate with closed days and status-only texts` (7 files, staged by path; tree clean afterwards; not pushed).
Read first: task-5-brief.md, task-5-carries.md, dispatch-common.md, preflight.md (T5 rows, EF9, EF10, EF27, EF36, EF44 and the T5 conflict rows), progress.md, task-3-report.md, task-4-report.md, the plan's amendments, Global Constraints, Task 5 and Decisions, spec §5, and the shipped code it consumes (`consents`, `contacts`, `clients`, `opportunities`, `client_closed_days`, `workflows.trigger_kinds`, `private.audit_settings`, `require_client_access`, F's `sensitive_kind` v2 / `luhn` / `sensitive.ts`, the `ghl_token_store` / `delete_ghl_secret` pattern). supabase-postgres-best-practices guidance applied (RLS on every table, `= any(array(select ...))` policies, FK covering indexes, explicit grants, definers with `search_path = ''`, advisory lock in the secret store).

## Built

`supabase/migrations/20261010182040_send_gate.sql` (made with `npx supabase migration new send_gate`; EN13 re-stamps it before merge; nothing depends on the stamp):

- **`public.messages`**: every column of the brief; `channel`, `direction`, `status` not null; `contact_id` nullable (a staff notice, purpose `internal`, Task 21, has no contact), composite FK `(client_id, contact_id)` cascade; `unique (client_id, id)`, `unique (client_id, provider, provider_id)`; index `(client_id, contact_id, created_at desc)` (covers the FK; serves caps and `first_sms`). Members select; service role full.
- **Redaction (EN4, EN14, EF9, carry 1)**: trigger `redact_message` **before insert or update** (carry wording) on `messages`, function `private.redact_message()` (definer, postgres-owned, `search_path = ''`); on update it does nothing unless subject or body changed. `private.redact_text(text)`: `https?://\S*/d/[A-Za-z0-9_-]{43}` -> `[document link]`, the `/p/` twin -> `[proposal link]` (flags `gi`), then `private.mask_sensitive`. Links first: a token can hold a run of digits.
- **`private.mask_sensitive(text)`** (masks, never refuses; carry 8): returns the text unchanged when F's `private.sensitive_kind` finds nothing (so a clean body is stored byte for byte); otherwise rebuilds it in four linear passes with F's own patterns (copied from `sensitive_guard_v2`, the newest body; positions are not needed): dashed/spaced SSNs, then nine digits after an SSN label (label kept), then slashed dates set apart with a marker, then cards as whole digit runs not after `+`, network length + `private.luhn`. No-break spaces count as spaces inside the patterns and stay where no number is. Each hit becomes `[number removed]`. If `sensitive_kind` still finds a number afterwards (never seen), every digit becomes `#`. Helper `private.regexp_tokens(text, pattern, flags)` cuts a text at every match. sensitive_kind could not be reused as is: it answers yes/no, and masking needs the matches.
- **`public.connections`**: every column of the brief, `unique (client_id, provider)`, index `(connected_by)` (EF28). Added: `provider ~ '^[a-z][a-z0-9_]{0,39}$' and provider <> 'hook'`, and `vault_secret_name is null or = 'conn_' || provider || '_' || client_id` (see Deviations). Trigger `delete_connection_secret` (after delete; definer, postgres-owned) deletes `vault.secrets` by `old.vault_secret_name` (the `delete_ghl_secret` pattern). Members select; service role full.
- **`public.messaging_settings`**: every column, default and check of the brief verbatim (the two cross-column checks written as table checks), plus a shape check on `holds` (object, boolean `all`, numeric `workflows` array). Column grants exactly as the brief; select on `accessible_client_ids()`, insert/update policies on `admin_client_ids()`; trigger `audit_settings`. Service role full.
- **`private.sms_suppressions`**: as the brief, `lifted_at` included (EF36), PK `(client_id, phone_sha256)`, plus `octet_length(phone_sha256) = 32`. All privileges revoked from API roles. `private.phone_hash(text)` = `sha256(convert_to(p_phone, 'UTF8'))`.
- **`public.connection_secret_store(bigint, text, text) returns uuid` / `connection_secret_read(bigint, text) returns text`**: plpgsql definers, postgres-owned, service role only (EF44, carry 5). Both start with `private.connection_secret_name_check`: the client must exist, and the name must be `conn_<provider>_<client id>` or `conn_hook_<endpoint id>` of an endpoint of that client, else `22023` (so no GHL token or other client's secret is reachable). The `conn_hook_` branch refuses every name while `to_regclass('public.webhook_endpoints')` is null, then reads Task 11's table by late binding. Store: empty secret `22023`; `pg_advisory_xact_lock(hashtextextended('connection_secret_store:' || name, 0))`; create or update the Vault secret. Nothing is logged or audited.
- **The clocks**: `private.sms_open_at(zone, at, start, end, sunday_start)` (null when open; end excluded; next opening is `(local date + start) at time zone zone`; null inputs raise `22023`, so a missing zone or window can never read as "open"); `private.quiet_until(zone, phone, at, s messaging_settings)` (known zone; unknown zone: New York and Los Angeles iterated to agreement, at most 10 rounds; `+1907`/`+1808` with no zone raises `ZN001`); `private.closed_until(client, at)` (client's zone; non-yearly ranges by date, yearly ranges by their occurrence starting last year or this year, so Dec 31 - Jan 1 holds on both days; Feb 29 falls on Feb 28; repeated for adjacent or overlapping ranges, at most 400 rounds, then `22023`).
- **`private.status_only_sms(bigint)`** (sql, stable): `pack_key in ('funding', 'credit-repair')`, with the brief's comment as `comment on function` (keys only on `pack_key`, carry 2 / EN7).
- **`private.send_gate(...)`**: the brief's signature; gates 1, 2, 2a, 3, 4, 5, 6, 7 in order, first failure decides. Result built by `private.gate_result` = `{decision, reason?, until?, fallback?, first_sms}` (null keys dropped; `until` is timestamptz text in UTC, `2026-10-15 14:00:00+00`, fixed by the helper's own `set timezone = 'UTC'`; V8 parses it). Fallbacks: SMS `NO_CONSENT`/`OPTED_OUT` -> `email`; email `NO_CONSENT` -> `task`; email `OPTED_OUT` -> `none`; holds and text-back -> `task`; 2a and A2P -> `email`; `ZONE_NEEDED` holds 24 h with `task`. `ZN001` -> `ZONE_NEEDED`; any other exception -> hold `GATE_ERROR` 15 min (fail closed). Invoker, volatile, revoked from every API role (it runs inside definers).
- **`public.send_gate_preview(...)`**: definer, `require_client_access` first, then an explicit aal2 check (`42501`), then the gate at `now()` with `kind` null and `send_anyway` false; authenticated only.
- **`public.engine_closed_until(bigint, timestamptz)`**: definer wrapper, service role only.

Other files:
- `supabase/tests/send_gate.test.sql` (new, 84 tests): the brief's 42 assertions with their exact names and values, plus 42 (listed below).
- `supabase/tests/rls.test.sql`: one fixture row per client in `messages`, `connections`, `messaging_settings`; verbs `messages`, `connections` -> `SELECT`, `messaging_settings` -> `INSERT,SELECT,UPDATE`. Plan unchanged (77).
- `supabase/tests/schema.test.sql`: the three tables join the read-only branch; description string updated. Plan unchanged (32).
- `supabase/tests/access.test.sql`: the same three fixtures for A, B, C; `admin_only()` unchanged (staff read all three). Plan unchanged (36).
- `supabase/tests/sensitive_guard.test.sql` (not in the brief's list): +1 assertion, plan 38 -> 39: every case of F's shared case table through `private.mask_sensitive` equals F's `stripped` value with `[removed]` read as `[number removed]` (so SQL masking = TypeScript `stripSensitive`, case for case).
- `src/lib/database.types.ts`: regenerated, additive only (three tables, four functions).

## TDD evidence

- Step 3 (tests and guards first, no migration): `npx supabase db reset && npm run test:db` -> FAIL, 4 files: `access.test.sql:117` and `rls.test.sql:128` `relation "messages" does not exist`; `send_gate.test.sql:56` `relation "messaging_settings" does not exist`; `sensitive_guard.test.sql:362` `function private.mask_sensitive(text) does not exist`.
- First migration attempt failed to apply: PL/pgSQL ends an `elsif` condition at the first `then`, so a `case ... then` inside it broke (the same trap Task 3 met); the window start moved into a variable.
- First green: all 35 files passed. Then tests were added to kill surviving mutants (below) and for review-focus inputs the brief does not name (Sunday 11:59, Jan 1 inside the New Year range).
- Performance: the first masker (position-based overlay) took 2.5 s on a 94 KB body with 4,000 numbers (quadratic). Rewritten as linear token passes: 65 ms there, 133 ms on 208 KB with 8,000 hits, 23 ms on 176 KB of clean text. A `< 1 s` assertion now guards it.
- Mutations (each applied alone with `create or replace` in this worktree's DB, the file run, the original restored; then a fresh reset before the gate). All 19 caught:
  M1 consent tie broken by lowest id (14 fail) · M2 lifted suppressions still block (1) · M3 A2P provider ignored (1) · M4 20:00 counted as open (1) · M5 yearly range checked for this year only (1, the Jan 1 test) · M6 an edited body not re-redacted (1) · M7 redaction trigger as invoker (3) · M8 no deal check (1) · M9 secret name for any client (1) · M10 dashed SSNs skipped (shared table) · M11 a third status-only pack (1) · M12 no fail-closed handler (34, file dies at Mars/Base) · M13 unknown zone checked in New York only (2) · M14 proposal links kept (1) · M15 holds ignored (3) · M16 suppressions read across clients (15, after adding the cross-client test) · M17 no-break space not a space (shared table) · M18 dates not set apart (shared table) · M19 digits after `+` masked (1, after making that test reach the card step).

Tests added beyond the brief's 42: first_sms true before any text; Sunday 11:59 holds to 12:00; ZONE_NEEDED's exact result (24 h, task); OPTED_OUT text offers email; same captured_at -> higher id wins; no consent -> email fallback; a lifted suppression no longer blocks (EF36); a STOP to one client does not stop another's; marketing email without consent -> task; a client with no sending rules cannot text; an email opt-out blocks with fallback `none`; the hold names a task; a client-wide hold holds email too; a malformed hold is `23514`; Jan 1 inside the New Year range; an adjacent closed range carries the hold on; `engine_closed_until` as service role; GATE_ERROR holds 15 minutes; an owner narrows the window (lives_ok); nobody sets `a2p_status` through the API (`42501`); members do not write messages (`42501`); staff cannot change the sending rules (0 rows); preview refused without MFA; outbound proposal link + SSNs (dashed and labelled) masked in subject and body; inbound document link + card next to an expiry masked; a clean body stored byte for byte (phones, dates, amounts, a short `/d/` path, trailing spaces and newline, an em dash); an edited body redacted again; the engine's (service role) insert masked (definer proof); the 94 KB speed check; digits after `+` kept; secret functions and the wrapper service-role only; store and read back; another client's name, a GHL token name and a `conn_hook_` name refused (`22023`); deleting a connection deletes its secret (as service role, definer proof); a connection cannot name another client's secret (`23514`); the 13 private functions executable by no API role; both trigger functions postgres-owned definers with empty search_path; `send_gate_preview` a member definer with empty search_path.

## Counts (each run once, in this worktree, after the final reset)

| Check | Result |
|---|---|
| `npx supabase db reset && npm run seed:packs` | OK, 13 packs seeded |
| `npm run test:db` | 35 files, 2352 tests, PASS (2267 + 84 send_gate + 1 sensitive_guard) |
| `npm run gen:types` | additive diff: 3 tables, 4 functions |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm test` (unit) | 121 files, 3170 passed (3169 + 1: the pgTAP guard's case for the new file) |
| `npm run test:int` | 9 files, 58 passed |
| `npm run demo:seed` | run after the reset: 5 demo clients reseeded |
| e2e | not run: no page, route, action, layout or shared helper changed; the only `src/` change is generated types |

## Carries

| Carry | Result |
|---|---|
| 1 Redaction | Trigger before insert or update, definer, `search_path=''`, postgres-owned; `/d/` and `/p/` links replaced; SSNs and cards masked with F's patterns (agreement over the whole shared table); masks, never refuses. Tested outbound and inbound with each pattern, a clean body byte for byte, an edit, and a service-role insert. |
| 2 Status-only | `pack_key in ('funding','credit-repair')` only; no credit-repair table referenced. Gate 2a exactly as the brief's tests. |
| 3 EF36 | `lifted_at` exists; gate 4 skips lifted rows (tested, mutant M2). |
| 4 EF10 / EF27 | All four fixture clients back-dated; every helper declared (`gate`, `g`, `gu`, `ga`, `g2`, `gcall`, `gmail`, `gf`, `gfmail`, `gr`, `status_only_for_pack`), each with named `purpose`, `kind`, `send_anyway`. |
| 5 EF44 | Name rule as the brief; plpgsql late binding with a `to_regclass` guard; postgres-owned; service role only; nothing logged or audited. |
| 6 Closed days | Read from `client_closed_days` in `clients.timezone`; yearly across New Year tested on Dec 31, Jan 1 and with an adjacent range. |
| 7 Lock order | The gate locks nothing (no row locks, no workflow lock); the per-contact advisory lock stays with the caller (Task 7). The secret store takes one advisory lock per secret name. |
| 8 Funding guards | Nothing here writes deals, money or funding facts; sensitive text is masked, never refused with CR020. |
| 9 DB rules | `migration new`; definers `search_path=''`; preview checks client access and aal2; explicit grants and revokes; fixtures and verb/grant cases; FK indexes; no stamp dependency (EN13). |

## Deviations and choices where the brief was silent

1. **Helper calls are `pg_temp.g(...)`**, not `g(...)`: PostgreSQL never resolves an unqualified function in `pg_temp`, even with `pg_temp` on the search path (checked in this worktree's DB). Every brief assertion keeps its exact values and name.
2. **`sensitive_guard.test.sql` gained one assertion** (+1 plan) so the masker is proven against F's whole shared case table. It is F's file: a merge with `main` may meet a trivial conflict on its `plan(n)` line.
3. **The masker copies F's v2 regexes** (it needs the matches, `sensitive_kind` only answers yes/no). A future `sensitive_kind` v3 must be mirrored in `mask_sensitive`; the agreement test catches drift for every case the shared table holds.
4. **Constraints beyond the brief**: `connections.provider` format and `<> 'hook'` (else `conn_hook_<id>` could name both a connection's and an endpoint's secret); `connections.vault_secret_name` must be `conn_<provider>_<client id>` (so deleting a row can never delete another client's secret); `messaging_settings.holds` shape (else one bad value makes every message of the client `GATE_ERROR`); `sms_suppressions.phone_sha256` is 32 bytes.
5. **`messages.contact_id` nullable** (staff notices have no contact); `channel`, `direction`, `status` not null.
6. **Gate inputs**: a channel other than `sms`/`email` or a purpose other than `marketing`/`transactional` (so `internal`) raises inside the gate -> `GATE_ERROR`. Staff notices must not call the gate (Task 21 says they skip it).
7. **No `messaging_settings` row**: every field reads as unset: texts block `A2P_NOT_APPROVED` (or `SMS_PROVIDER_NOT_ALLOWED` for status-only clients); email is unaffected. No defaults are duplicated in the gate.
8. **Counsel holds apply to every message** (brief step 2 and spec §5 name no channel); tested for email.
9. **Caps**: window `(p_at - 24 h, p_at]` on `created_at`, outbound only, statuses as the brief; `CAP_CHASE` counts chase messages of any channel in the same 24 h ("already today" read with the caps' 24-hour rule); a cap of 0 with nothing counted holds 24 h at a time. `first_sms` counts outbound texts in those statuses at any time (failed or blocked ones do not count, so the STOP line still goes on the first text that actually leaves).
10. **Link patterns are case-insensitive** (an upper-case scheme still carries a live token).
11. **`until`** is PostgreSQL timestamptz text in UTC (the brief's tests compare `->> 'until'` to `'2026-10-15 14:00:00+00'`), pinned by the result helper's `set timezone = 'UTC'`; `new Date(...)` parses it.
12. **`closed_until`** stops after 400 rounds with `22023` (a client closed every day of the year) -> `GATE_ERROR`.
13. Commit trailer `Co-Authored-By: Claude Opus 5.5` as dispatch-common.md requires.

## Concerns for later tasks

1. **Task 15 wording vs gate 2.** The plan's Sending rules card says "Pause all texts for this client (counsel hold)", but `holds.all` holds every message (brief, spec). Either the card says "Pause all messages" or a ruling makes holds texts-only (a one-line gate change and a test). Needs a ruling before Task 15.
2. **Task 7**: take `pg_advisory_xact_lock(hashtextextended('send:' || contact_id, 0))` before calling `private.send_gate`, in a READ COMMITTED transaction (the gate is volatile, so its reads see what the previous lock holder committed); insert the `messages` row in the same transaction. The gate takes no row lock, so it adds nothing to the workflow-then-runs lock order.
3. **Task 9**: `GATE_ERROR` carries no fallback (the executor blocks into a task on the second one); `ZONE_NEEDED` is a hold with fallback `task` (make the one "Set this contact's time zone" task, then hold); `fallback: 'none'` means continue with no task.
4. **Task 28**: `sms_opt_out` should upsert (`on conflict (client_id, phone_sha256) do update set lifted_at = null, source = ...`) so a second STOP after a START re-suppresses; `sms_opt_in` sets `lifted_at`. Inbound texts inserted into `messages` are masked automatically.
5. **Task 11**: `webhook_endpoints` must have `id` and `client_id` (the name check reads them), and needs its own delete trigger for `conn_hook_<id>` secrets (the connections trigger does not cover endpoints).
6. **Tasks 20, 27, 29, 70**: a connection's `vault_secret_name` must be exactly `conn_<provider>_<client id>` (check constraint); provider `hook` is reserved.
7. **Task 10 retention**: the 13-month message purge must keep funding and credit-repair clients' messages 5 years (EN2).
8. **`audit_settings` on `messaging_settings`** records the whole row (holds, caps, window, and the Twilio subaccount and messaging service SIDs when the engine writes them). SIDs are identifiers, not secrets; flagging in case the audit rule is read literally (EN24 settled the same question for URLs).
9. EN13: re-stamp `20261010182040_send_gate.sql` before the merge, like the other engine migrations.

## Fix round 1

Commit: `61d759c fix(db): send gate counts every message, consents append-only, territories and odd zones hold, scheme-less links redacted` (4 files, staged by path; tree clean; not pushed). `094d285` and `20261010182040_send_gate.sql` are untouched. Rulings EN30 and EN31 applied.

### Changes

New migration `supabase/migrations/20261010185448_send_gate_fixes.sql` (made with `npx supabase migration new send_gate_fixes`). `send_gate`, `quiet_until`, `redact_text` and `delete_connection_secret` are re-created from their bodies in `20261010182040_send_gate.sql` (the newest; the `send_gate` block was copied by script and only the lines named below changed).

| Item | Where | Change |
|---|---|---|
| I1 | `:190` | Caps count every counted outbound message with `created_at > p_at - 24 h`, with no upper bound. A text another run committed after this transaction began (under the `send:` lock) now counts. |
| I2 (EN31) | `:18-35` | Drops policies `consents_update` and `consents_delete` and revokes update and delete on `public.consents` from authenticated. New `private.consents_captured_at_check()` (invoker, `search_path=''`, no API role) runs `before insert`: `captured_at > now() + 5 min` raises `23514` "A consent cannot be dated in the future". Deleting a contact still removes its consents: the FK cascade does not use the member's grant (tested). |
| I3 (EN30) | `:74` | With no known zone, a phone that is null, not `+1`, or `+1` 907, 808, 671, 670, 684, 340, 787 or 939 raises `ZN001`, which becomes `ZONE_NEEDED` (24 h, task). |
| m1 | `:71`, `:41-55` | `quiet_until` treats a zone as known only when it is a `pg_timezone_names` name other than `Factory`. Anything else (`PST`, `+10`, `UTC+5`, `Mars/Base`) counts as unknown, so the I3 rules apply. `private.check_contact_timezone()` runs `before insert or update of timezone on contacts` and refuses such a value with `23514`. It mirrors `check_client_timezone`, but uses `23514` like the column's own check, so Task 3's "a blank contact time zone is 23514" still holds. Null stays allowed. |
| m2 | `:155-158` | Before the suppression check, a text to a contact with no phone blocks with `NO_PHONE`, fallback `email`. |
| m3 | `:216-226` | Two more passes after the two scheme passes (flags `gi`): `[^[:space:]/]*(?:/|%2f)d(?:/|%2f)[A-Za-z0-9_-]{43}` becomes `[document link]`, and the `p` twin becomes `[proposal link]`. This catches links with no scheme and links with `%2F`-encoded slashes inside another link. The run stops at a slash, so a full link keeps its host. |
| m4 | `:231-246` | `delete_connection_secret()` (definer, postgres-owned). On delete it removes the secret named on the row or, if the row has no name, `conn_<provider>_<client id>`. On an update that clears or changes `vault_secret_name` it removes the old secret. The trigger is re-created as `after delete or update of vault_secret_name`. |
| m5 | `:84-86` | When New York and Los Angeles never agree within 10 rounds (an owner's window too narrow to overlap), the gate raises `ZN001` (`ZONE_NEEDED`) instead of `22023` (`GATE_ERROR`). |
| m8 | test only | Staff of the agency who are not assigned to the client get `42501` from `send_gate_preview`. See Notes 1. |

Tests: `supabase/tests/send_gate.test.sql` goes from 84 to 106 tests (22 new). New fixtures: S0 (`7777…`, staff with no assignment); contacts `guam` (+1 671), `pr` (+1 787) and `uk` (+44), all with no zone; and `np` (no phone).

| Lines | What is tested |
|---|---|
| `:160-166` | Guam, Puerto Rico and +44 numbers hold with `ZONE_NEEDED`. |
| `:167-168` | No phone blocks with `NO_PHONE` and an email fallback. |
| `:265-269` | "a counted message with created_at = p_at + 1 s still holds". The -1 h marketing text is set to failed, so only the +1 s text reaches the cap. |
| `:281-282` | `PST` and `UTC+5` are refused on a contact. |
| `:284-288` | A legacy `UTC+5` contact row counts as unknown. |
| `:304-306` | A window too narrow to overlap (weekday 18:30, Sunday 18:30) holds with `ZONE_NEEDED`. |
| `:318-322` | Unassigned staff cannot preview. |
| `:328-339` | As owner M: cannot turn a revoke into a grant, cannot delete a revoke, cannot insert a grant dated tomorrow, can record a revoke, can still delete a contact. The gate then blocks with `OPTED_OUT`. |
| `:376-380` | Scheme-less and `%2F`-encoded links keep no token. |
| `:381-382` | A long body of near-miss links is read in under a second. |
| `:410-418` | Clearing a connection's name deletes its secret; deleting a row with no name deletes its secret. |

The private-function grant check now also covers the two new trigger functions (15 functions × 3 roles = 45).

Other test changes:

- **GATE_ERROR fixture moved; test text unchanged.** A contact's bad zone now counts as unknown (m1), so it no longer makes the gate fail. The test now gives client A the zone `Mars/Base` instead, with `clients_timezone_check` disabled for that one update, standing for a client row from before the client zone check. The closed-day clock cannot read it, which is a real remaining fail-closed path.
- **`rls.test.sql`:** `consents` moves to the `INSERT,SELECT` verb branch.
- **`schema.test.sql`:** `consents` joins the `sync_jobs` / `proposal_versions` grant branch, with the description updated. Plan counts are unchanged in both files.

### Evidence

- **Red first.** I put in the new tests and guards, moved the fix migration out, and reset:
  - `send_gate` failed tests 13–16, 55, 58 and 59, then stopped at `:284` (`trigger "contacts_timezone_check" ... does not exist`).
  - `rls` failed test 68 (policy verbs).
  - `schema` failed test 29 (grant matrix).
- **First green run: 105/106.** The m5 test returned `QUIET_HOURS` because the 18:30 weekday window still overlapped on Sunday (Sunday still opened at 12:00). The code was right; the fixture now narrows Sunday too, and the run is 106/106.
- **Mutants.** Each was applied alone in this worktree's DB, the file run, and the original body restored; then a fresh reset. All 12 were caught (failing tests in brackets):

  | Mutant | Failing tests |
  |---|---|
  | F1 upper bound put back | 1 |
  | F2 future-dated grants allowed | 2 |
  | F3 territories get the overlap | 2 |
  | F4 other countries get the overlap | 1 |
  | F5 any zone the clock can read counts as known | 1 |
  | F6 contact zones unchecked | 2 |
  | F7 no `NO_PHONE` check | 1 |
  | F8 scheme-less pass off | 1 |
  | F9 a cleared name keeps the secret | 1 |
  | F10 a row with no name keeps the secret | 1 |
  | F11 a narrow window errors | 1 |
  | F12 members get update and delete on consents back | 2 |

- **Redaction timings** (psql, after the change). Time grows linearly with size; the earlier SSN and card inputs are unchanged.

  | Input | Size | Time |
  |---|---|---|
  | Near-miss links | 166 KB | 25 ms |
  | `'a'` × 200,000 | 200 KB | 24 ms |
  | `'ab/'` × 70,000 | 210 KB | 15 ms |
  | `'%2Fd%2F'` × 15,000 | 105 KB | 33 ms |
  | `'%2Fd%2F'` × 30,000 | 210 KB | 126 ms |
  | `'%2Fd%2F'` × 60,000 | 420 KB | 154 ms |
  | `https://` + `x/d/` × 30,000 | 120 KB | 11 ms |
  | 2,000 scheme-less links | 106 KB | 22 ms |
  | 2,000 full links with no spaces | – | 1 ms |
  | 200 links, each after 1,000 letters | – | 4 ms |

- **Zone lookup cost.** A `pg_timezone_names` lookup takes about 18 ms. It runs only for texts to contacts that have a zone, and on contact writes that set a zone.

### Commands and outputs (in the worktree, after a final reset)

| Command | Output |
|---|---|
| `npx supabase db reset && npm run seed:packs` | OK, 13 packs |
| `npm run test:db` | 35 files, 2374 tests, PASS (2352 + 22) |
| `npm run gen:types` | no change (no table, column or function signature changed) |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm test` | 121 files, 3170 passed |
| `npm run test:int` | 9 files, 58 passed |
| `npm run demo:seed` | OK, 5 demo clients (its consents are dated at or before now, so the new trigger lets them through) |
| e2e | Not run. No page, action or helper changed, and no app code updates or deletes consents (`tests/unit/actions/consents.test.ts` pins insert-only). |

### Notes and concerns

1. **m8 code: the test asserts 42501, not CR007.** `send_gate_preview` starts with `require_client_access` (per the brief). Staff of the agency who are not assigned to the client cannot reach it, and Global Constraints say "a member who cannot reach the client gets 42501". CR007 comes only from `require_client_admin`, for staff who do reach the client. If CR007 was meant, the preview would have to check agency membership before access, which no other definer does.
2. **Needs a ruling: other countries under +1.** Countries that share the +1 code (Canada, and Caribbean nations such as Jamaica 876, the Bahamas 242 and the Dominican Republic 809/829/849) still get the New York / Los Angeles overlap when their zone is unknown. That window is 13:00–21:00 Atlantic time, or 13:30–21:30 in Newfoundland. EN30 names only the US territories. If those area codes should also hold for a zone, the change is one list in `quiet_until`.
3. **Consents are now append-only for every member path.** A later "edit consent" screen must add a new row. Definers and the service role keep update and delete.
4. **Old contact rows are not re-checked.** Contact time zones written before this migration keep whatever they hold; only dev data exists. The gate treats any non-name as unknown either way.
5. **Carries unchanged.** The progress.md carries from the review (Tasks 7, 21, 24, 38) still stand; nothing here changes them. Never send from `messages.body`: it is the redacted copy.

### Follow-up: ruling EN33 (resolves note 2)

Commit: `ce93e4e fix(db): Canada and Caribbean numbers with no zone wait for one` (2 files, staged by path; tree clean; not pushed). `61d759c` and its migration are untouched.

- **New migration `supabase/migrations/20261010190656_send_gate_nanp.sql`** (made with `npx supabase migration new send_gate_nanp`).
  - New helper `private.zone_needed(p_phone) returns boolean` (sql, immutable, `search_path=''`, executable by no API role), at `:15-27`. It is true when the phone:
    - is missing, or is not `+1` followed by ten digits;
    - is in Alaska, Hawaii or a US territory (907, 808, 671, 670, 684, 340, 787, 939); or
    - is one of the 88 area codes NANPA assigns to a country other than the US.
  - **Source of the 88 codes.** NANPA's NPA database CSV, `https://reports.nanpa.com/public/npa_report.csv`, linked from `https://nanpa.com/reports/npa-reports`. The file's own date is 10/10/2026, read on 2026-10-10. I took every row whose `COUNTRY` is not `US`, whether in service or not and geographic or not: 67 Canada, plus Bahamas, Barbados, Anguilla, Antigua/Barbuda, British Virgin Islands, Cayman Islands, Bermuda, Grenada, Turks & Caicos, Jamaica (2), Montserrat, Sint Maarten, St. Lucia, Dominica, St. Vincent & Grenadines, Dominican Republic (3), Trinidad & Tobago, and St. Kitts & Nevis. The list was parsed from the saved CSV by a script, not typed by hand. The SQL comment cites the URL and both dates.
  - **Left out:** the four codes NANPA only *reserves* for Canada (644, 655, 677, 688). Their rows have no country and none is in service. The comment says to add a code when NANPA assigns it.
  - `private.quiet_until` is re-created from its body in `20261010185448_send_gate_fixes.sql`, at `:34-58`. Its only change: the phone test (`:45`) is now `private.zone_needed(p_phone)`, one list in one place.
- **Tests:** `send_gate.test.sql` goes from 106 to 109. New fixtures: contacts `ca` (+1 416), `jm` (+1 876) and `us2` (+1 312), all with no zone.
  - "an unknown zone with a Canadian number holds for a zone (EN33)"
  - "an unknown zone with a Jamaican number holds for a zone (EN33)"
  - "an unknown zone with a US mainland number still gets the shared window" (15:59Z holds to 16:00Z)
  - The private-function grant check now includes `zone_needed` (16 functions × 3 roles = 48).
- **Red first.** Against the database without the new migration: Canada and Jamaica failed (16, 17), and so did the function-list check (107). After a reset with the migration: 109/109.
- **Mutants** (each applied alone and then restored): all three were caught.
  - 416 dropped: the Canada test fails.
  - 876 dropped: the Jamaica test fails.
  - Every +1 number needs a zone: 4 fail (the two brief unknown-zone tests, the mainland test, and one more).
- **Commands, run after a reset:**

  | Command | Output |
  |---|---|
  | `npx supabase db reset && npm run seed:packs` | OK, 13 packs |
  | `npm run test:db` | 35 files, 2377 tests, PASS (2374 + 3) |
  | `npm run demo:seed` | OK |
  | `gen:types`, typecheck, lint, unit, integration, e2e | Not re-run: only a private SQL helper and a re-created private function changed. No public signature or TS file changed. |

- **Note.** The list must follow NANPA. A new area code assigned to another country is treated as a US mainland number until the list is updated. Canada adds overlays every year or so. Re-reading the CSV is a one-script job.

## Cleanup round 2

Commit: `1b4f0c2 fix(db): one fast zone-name check, abbreviations and Etc zones count as unknown` (2 files, staged by path; tree clean; not pushed). Earlier migrations are untouched. The re-review approved Task 5 with this cleanup.

### Changes

New migration `supabase/migrations/20261010191907_send_gate_zone_names.sql` (made with `npx supabase migration new send_gate_zone_names`).

- **m1+N1: `private.is_zone_name(p_zone) returns boolean`** (`:10-23`). It is plpgsql, stable, `search_path = ''`, postgres-owned, and executable by no API role. It returns false for:
  - null;
  - anything not shaped like a zone name (`^[A-Z][A-Za-z_]+/[A-Za-z0-9_+/-]+$`);
  - anything starting with `Etc/`;
  - anything `now() at time zone p_zone` cannot read (the exception block catches it).
  So EST, MST, HST, UTC, GMT, Zulu, the Etc/ zones, `PST`, `UTC+5`, `+10`, `Factory` and unknown names such as `Mars/Base` are not zone names. America/Chicago, America/Argentina/Buenos_Aires and Pacific/Kiritimati are.
- **`private.check_contact_timezone()`** is re-created from its body in `20261010185448_send_gate_fixes.sql` (`:27-36`). Its zone test is now `not private.is_zone_name(new.timezone)`. It is now **security definer**: members fire it, and the helper lives in `private`.
- **`private.quiet_until`** is re-created from its body in `20261010190656_send_gate_nanp.sql` (`:39-64`). The only change: the known-zone test (`:47`) is now `private.is_zone_name(p_zone)`.

### Tests (`send_gate.test.sql` 109 → 116)

| Line | What it checks |
|---|---|
| `:287` | Optional item: a message the gate does not take (purpose `internal`) holds with `GATE_ERROR`. This is input-driven, with no trigger switched off. The client-zone GATE_ERROR test stays as well, because it covers a real data failure. |
| `:300-301` | EST, UTC, Etc/GMT+5, GMT, Zulu and Mars/Base are not zone names. |
| `:302-303` | America/Chicago, America/Argentina/Buenos_Aires and Pacific/Kiritimati are. |
| `:304-308` | A legacy EST row (trigger off for that one update) on +1 212, checked at 00:30Z (20:30 in New York, summer time), holds with `QUIET_HOURS`. With EST read as a zone it would have opened at 19:30 EST. |
| `:309-320` | Speed check: 50 `quiet_until` calls with a known zone take under 250 ms. |
| `:327-328` (N2) | As owner M (authenticated, aal2), with the trigger running for a member: setting America/Argentina/Buenos_Aires works, and setting EST is refused with `23514`. |

The private-function grant check now includes `is_zone_name` (17 functions × 3 roles = 51). The postgres-owned-definer check now covers `check_contact_timezone` too (3 trigger functions).

### Evidence

- **Red first.** Against the database without the migration, the file died at `:301` with `function private.is_zone_name(text) does not exist`. Fresh reset with the migration: 116/116.
- **Timings** (psql, this worktree's DB):

  | Probe | Before | After |
  |---|---|---|
  | 50 `quiet_until` calls, known zone | 838 ms / 828 ms (about 17 ms per `pg_timezone_names` read) | 2.1 ms / 0.5 ms |
  | 10,000 `is_zone_name` calls | – | 29 ms (about 3 µs each) |

  A 10,000-contact import that sets zones now spends about 30 ms on the check, instead of about 3 minutes.
- **Mutants** (each applied alone, then restored): all 5 caught.
  - Z1 Etc/ allowed: the not-a-zone-name test fails.
  - Z2 no shape rule: 6 fail (PST and UTC+5 accepted on write, the legacy UTC+5 and EST gate tests, and others).
  - Z3 name not tried: Mars/Base passes, so the not-a-zone-name test fails.
  - Z4 `quiet_until` back on `pg_timezone_names`: the EST gate test and the 250 ms speed check fail.
  - Z5 the contact check as invoker: caught by the postgres-owned-definer catalog test.
- **N2 caveat.** In this pgTAP file the member test itself cannot fail on Z5. The fixture's superuser contact inserts fire the trigger first in the same transaction, and PL/pgSQL keeps the parsed expression for the session, so the member's call skips the schema lookup.
- **Fresh-transaction probe for N2.** I committed a probe owner, client and contact (`probe-t5`) in this worktree's DB, deleted them afterwards (0 left over), and then reset. Results:
  - Definer: a member's update in a new transaction sets America/Chicago.
  - Invoker mutant: the same update fails with `permission denied for schema private`.
  This is why the definer is needed and why the catalog test is the guard.

### Commands and outputs (after a final reset)

| Command | Output |
|---|---|
| `npx supabase db reset && npm run seed:packs` | OK, 13 packs |
| `npm run test:db` | 35 files, 2384 tests, PASS (2377 + 7) |
| `npm run demo:seed` | OK |
| `gen:types`, typecheck, lint, unit, integration, e2e | Not re-run: only private SQL functions changed; no public signature or TypeScript file changed. |

### Concerns

1. **The TypeScript `timeZone` validator accepts `UTC`.** It lives in `src/lib/actions/common.ts:166-167` and is `Intl.supportedValuesOf("timeZone")` plus `"UTC"`. The database now refuses `UTC`, and any non-Area/Location name, as a contact's zone, while clients still allow `UTC`. Whichever task builds the contact zone picker (Decision 4) needs a contact-specific list (the Intl list without `UTC`), or `dbFailure` will show a generic error.
2. **Single-name zones count as unknown.** Old link names with no slash (`Japan`, `GB`, `Navajo`, `Cuba`) are not zone names now. Intl's canonical list never offers them, so only old data could hold one, and the gate then applies the unknown-zone rules.
