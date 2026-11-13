# Task DS-2 report: demo data, types and the prospect loader (lane 2)

Branch `feat/lane2-ds-2` from `origin/feat/automation-engine` at cd3c3b0a (worktree `Worktrees\lane2`; feat/lane2-qf7 untouched at
dac41680). Backup: `origin/feat/lane2-ds-2`. Local database only (lane 2 stack, 563xx); nothing staging or linked.

## Commits

- `e0d92c2e` feat(demo): DS-2 demo line data: prospects, typed chat begin, line save, session end, message take (8 files: the migration,
  pgTAP, trades.ts, prospect.ts, the trades test, CODE_MESSAGES, the allow lines, generated types).
- `5d0c4a35` test(demo): DS-2 gate: the engine's code scan knows DM codes are CODE_MESSAGES, never a run's reason
  (tests/unit/automation/describe.test.ts: DM joins WF, BK, RC and BA in `isNotReason`; the gate's first unit run found it).

Head `5d0c4a35` = backup `origin/feat/lane2-ds-2` (new branch, plain push). Package: `task-ds-2-package.diff` (cd3c3b0a..5d0c4a35, 9 files,
867 insertions, 4 deletions). The migration was applied to the lane 2 local database only and not edited after its commit.

## What was built, function by function

All seven functions are new (none re-created). The bodies they call are used unchanged, from their newest migrations: `call_record`
(20261103003543_receptionist_fields.sql), `import_contacts` (20261029045056_import_contacts_lead.sql), `private.receptionist_live`
(20261104180214_receptionist_booking.sql), `private.receptionist_note` (20261103003543_receptionist_fields.sql), `private.mask_sensitive`
(20261015204456_sensitive_guards.sql), `private.client_ids_of` (20261012170749_client_trash.sql), `private.require_client_access`
(20261009064258_client_assignments.sql) with `private.accessible_client_ids` and `private.agency_ids_with_role` (20261111145000_qf3_live_session.sql).
Source: `supabase/migrations/20261113064139_demo_line.sql`.

| Object | Who | What it does |
|---|---|---|
| `public.demo_prospects` | owners read; definers write | D-d's columns. `trade` is trades.ts's six; fee cents 0 to 100,000 with its label, both or neither; `urgent_words` at most 20 phrases of 1 to 60 characters with no control character; E.164 phones; one live per agency (`demo_prospects_one_live`, partial unique on `agency_id where live`); index on `agency_id`; `set_updated_at`. RLS select: owner of the agency (aal2, live session) and the client reachable (so a client in Deleted drops out). Grants: select to authenticated and service_role, no write grant to any API role. |
| `receptionist_sessions.brain` | service role reads | jsonb object, at most 60,000 characters, nullable. Members keep their column list, so no member grant. Dropped (null) at the end. |
| `demo_prospect_save(client, business_name, business_phone, website, trade, area, fee_cents, fee_label, urgent_words, on_call_phone, timezone, calendar_id)` → id | authenticated | `require_client_access` first (MFA, live session, Deleted reads as not found, 42501); owners of the client's agency only (DM001); a client marked as Trifecta's own, never in an `is_demo` agency (22023); a real time zone (22023); a calendar of this client, active, personal / round robin / service menu (P0002). Under a per-agency lock: upserts the row (phrases trimmed, blanks dropped; empty text made null). With a calendar (Save): upserts `receptionist_settings` (insert status draft; template_key hvac / plumbing / roofing else `generic`; allowed_calendars = [that calendar]; allowed_fields = contact first and last name; on_call = [the owner]; message_to = the owner; status never changed on update) and makes the row the agency's live one. |
| `demo_prospect_live(client)` → id | authenticated | Same gate (42501, DM001); the client's prospect (DM002); under the same lock, the others in the agency not live, this one live. Takes the client id, not the prospect id, so `require_client_access` comes first. |
| `demo_chat_begin(client, first_name)` → {session, gen, call, contact} | service role | Client in Deleted: null, nothing written (EN100). No prospect row, or the agency is `is_demo`: DM002. First name of letters (receptionist name rule) or "Demo caller" (22023 otherwise). Under import_contacts' per-client lock: the first of +1 610 555-0100 to 0199 no contact of the client holds (DM004 when all 100 are held); the contact by `import_contacts` (first name, that number, source "Typed demo", lead, no email; engine.bulk restored after, as receptionist_book does). The call by `call_record` (provider demo, a random provider_call_id, in, `answered: true` in its first write, `contact_new: true`, started now), then `handled_by = 'receptionist'`. The session: live, caller hash of the number, unverified, a random key hash, `key_used_at` and `notice_sent_at` now, `socket_gen` 1, no socket. |
| `receptionist_text_save(client, session, gen, turns, brain)` | service role | `private.receptionist_live` (this client's live session, not ended, at that generation, not Deleted: RC023; funding or health: RC001); the turns through `private.receptionist_turns`; the brain state (its column check). |
| `receptionist_session_end(client, session, gen, end)` → call id or null | service role | Client in Deleted or a session already ended: null (once). Else `receptionist_live` (RC023). `end` holds outcome (default answered; the session and call checks keep it to RECEPTIONIST_OUTCOMES), next, handover_reason, life_safety, turns (else the stored ones), actions (else the stored ones), ai_cost_microcents. Seconds from the session's start, by the database. Writes the session (ended_at, seconds, outcome, next, reason, life_safety, masked turns, actions, cost, brain null), the call's outcome and duration_seconds, and one `call_transcripts` row (origin receptionist, done, source_ref null, "Caller: …" / "Receptionist: …" lines, at most 60,000 characters, on conflict nothing). No engine_emit (RXa-5). |
| `receptionist_message_take(client, session, gen, value)` → task id | service role | `receptionist_live` (RC023). The task for `message_to` while `client_ids_of(message_to)` holds the client, else the agency's first owner (created_at, id); on the session's contact; title "Call back {first name, or the caller}: left a message with the receptionist"; engine key `receptionist_message:<session>`, so a second is refused (DM003). The value (whitespace made single spaces, masked, at most 300 characters) as a note on the contact naming the call. The action `{tool: take_message, ok, at, ids: {task_id}}` appended while the session holds under 15. |
| `private.receptionist_turns(turns)` | no API role | 22023 unless a list of `{who: caller or receptionist, text: string}`; each text's whitespace and control characters made single spaces, trimmed, `mask_sensitive`. |

Codes in `CODE_MESSAGES` (src/lib/actions/common.ts): DM001 "Only an agency owner can set up the demo line.", DM002 "This client has no demo
line.", DM003 "This call already took a message.", DM004 "This demo has used its 100 chats. Start a new prospect for more."

TypeScript: `src/lib/demo/trades.ts` (`TRADES`, `TRADE_FACTS`: label, pack, gas, urgent, nouns, per §3), `src/lib/demo/prospect.ts`
(`Prospect = Tables<"demo_prospects">`, `loadProspect(supabase, id)` through the member's session, null when not found or not an owner),
`tests/unit/admin-client-guard.test.ts` allows `src/lib/demo/**` and `src/lib/actions/demo-*.ts` with its reviewed comment,
`src/lib/database.types.ts` regenerated.

## Tests

- `supabase/tests/demo_line.test.sql`: 90 tests. Grants, RLS, definers and search_path; the brain column (no member grant, 60,000, object);
  the AI tier on an internal client; save and live owner-only (staff, admin, no MFA, another agency's owner refused), never on a client that
  is not own or in the demo workspace, bad zone, calendar, phrases, phone and trade refused and nothing written; step 1 then Save, Edit in
  place, the generic template, the switch, Make live, the one-live index; who reads; begin refusals (no prospect, demo workspace, Deleted,
  bad name), its contact, call, session, no call.missed, no consent, the timeline, the next free numbers; text save (masked, one line each,
  old generation, other client, bad turns); message take (task, note masked, action, DM003, old generation, message_to, the first owner);
  end (call id, session, call, transcript, again null and unchanged, text save after, old generation, bad outcome writes nothing, a gas end
  with life_safety); DM004 at the 101st chat, nothing written, a freed number taken again.
- `tests/unit/demo/trades.test.ts`: 5 tests (the six trades and the migration's list, each pack exists in `loadAllPacks()`, gas only HVAC
  and plumbing, §3's urgent words fit the row's check, labels and nouns).

Failing first (before any implementation): `npx supabase test db supabase/tests/demo_line.test.sql` → `relation "demo_prospects" does not
exist`, 0 of 90 ran, Result FAIL. `npx vitest run tests/unit/demo/trades.test.ts` → failed to load `@/lib/demo/trades`, no tests ran.
First runs after the implementation found test faults only (format() prints booleans as t/f; a volatile call in a WHERE ran once per row)
and one migration fault fixed before commit: the phrase check joined with "|" let a phrase hold "|" and split; it now joins with a line
feed and refuses control characters.

### Mutants (one per rule; each in the test's own transaction, rolled back; all killed)

| # | Rule | Mutant | Result |
|---|---|---|---|
| 1 | owner gate | DM001 check removed from demo_prospect_save | killed: tests 13, 14 (staff, admin), 26, 29 fail |
| 2 | one live | save no longer clears the agency's other live row | killed: tests 36-38, 44-46 fail (23505 on the second Save) |
| 3 | the gen check | text save checks the session's own generation instead of the one given | killed: test 63 fails |
| 4 | idempotent end | the ended-session return removed | killed: the second end raises RC023, the file stops at 79 of 90 |
| 5 | the 100-chat limit | numbers 100 to 200 | killed: tests 88, 89 fail |
| 6 | the grants | demo_chat_begin granted to authenticated | killed: test 5 fails |

## Gate

Lock `e2e.lock` taken 2026-11-13T07:49:06Z as `lane2 DS-2 gate 2026-11-13T07:49:06Z` by a background waiter (VALORANT at about 4 cores
when it started and at 07:34Z; gone at 07:49Z, 0 % of a core), released 07:58:02Z after checking the holder line. The waiter and its monitors are stopped.

| step | at | result |
|---|---|---|
| test:db: demo_line and every receptionist, call and client file (18 files) | e0d92c2e | **1249 tests, PASS** (demo_line 90/90; receptionist booking, data, fields, gaps, knowledge, route, texts; call_abroad, call_destinations, call_transcripts, calls, calls_browser, calls_outbound; client_billing, client_grants, client_messages, client_trash) |
| whole unit suite (`npm test`), first run | e0d92c2e | 458 files, 10423 passed, **1 failed**: describe.test.ts "every code the engine's source can write has words" read DM001-DM004 in the migration as run reasons. Fixed in the test (5d0c4a35) |
| whole unit suite, after the fix | 5d0c4a35 | 458 files, **10424 passed** of 10424, 64.8 s (trades 5/5, admin-client-guard 33/33) |
| receptionist integration files (booking, data, fields, knowledge, texts, voice) | 5d0c4a35 | 6 files, **43 passed** of 43, 156 s |
| typecheck, `.next` cleared | 5d0c4a35 | exit 0 |
| lint | 5d0c4a35 | exit 0: 0 errors, 2 warnings (both `.superpowers/.../design/mock-src/`, not DS-2 files) |
| gen:types | 5d0c4a35 | run again: no change from the commit; the commit's types diff (47+, 3-) holds only demo_prospects, receptionist_sessions.brain and the six public functions |

No e2e ran, so no .png was rewritten (C420). No open failure.

## Concerns

1. `client_plan_set` accepts an internal client: yes. Its newest body (20261022200537_calendars.sql:1352) has no internal check; for an own
   account it only skips the fee. pgTAP test 11 runs `client_internal_set` then `client_plan_set(…, 'growth' AI tier)` as the owner, and test
   12 shows `ai_step_facts(client).addon` true with tier growth. So DS-2's definers do not set `ai_tier` themselves.
2. `tasks` has no body column, so the message's masked words go on the contact's timeline as a note naming the call (the task sits on the
   same contact). RXa-4 may want a body column.
3. `receptionist_session_end` keeps the stored actions when `end` has no `actions` key (so message take's action stays); a driver that sends
   `actions` replaces them and must include it.
4. `demo_chat_begin` answers null for a client in Deleted (EN100, as call_record), not an error: DS-3 must treat null as "not available".
5. The brain state is dropped at the end (it may hold the caller's address); resuming an ended chat is not possible, as D-f intends.
6. The three line, end and message functions are general receptionist functions (the spec names them so); they do not check that the
   call's provider is demo. Voice (RXa-5, RXa-4) re-creates end and message take.
7. Generated types mark every rpc argument non-null; DS-4 passes empty optional values as `null as unknown as string` (the codebase's
   pattern) or `""` (save turns blank text into null).
8. The 100-chat count is the numbers held by the client's contacts: deleting a demo contact frees its number.
