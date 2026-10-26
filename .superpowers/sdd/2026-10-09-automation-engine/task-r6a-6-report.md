# Task R6a-6 report: dialer test calls, phone blocks, the do-not-call registry and the state call settings (lane 1)

Status: **DONE_WITH_CONCERNS** (concerns at the end). Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch
`feat/automation-engine`, BASE 6692e30e, rebased under the lock onto origin 8a446a0e (R6a-3) before the gate. Stack: Supabase 553xx, app
3100. Committed locally, not pushed. No subagents, no reports to other sessions. `.env.local`, `.demo/login.md` and `client-audits/` not
read; the uncommitted ledger files and the plan were left as they were (the rebase's autostash put them back untouched).

## Commits (on 8a446a0e)

| Commit | Subject |
|---|---|
| e26f101c | test(int): C184 the suggestion edit picks its new time inside the contact's open hours |
| 83c61dea | feat(outreach): R6a-6 dialer test calls, phone blocks, the do-not-call registry and the Texas and Florida call settings in call_start |
| 409a28de | fix(outreach): R6a-6 after the rebase onto R6a-3: a test call on a lead with a light audit logs its fact only |
| e64fd816 | test(outreach): R6a-6 gate fix: the registry's deletes in their own guarded block (pgtap-guard) |

## C184 (its own commit, first)

`tests/integration/reply-suggest.test.ts` "editing a suggestion sent later" moved the text two hours on. `openZone()` puts the contact
where it is 12:00-18:59 now; from about 11 PM Chicago that is Honolulu at 18:xx, two hours on is 20:xx, inside the quiet hours (09:00-20:00),
so the edit got its quiet-hours answer, nothing was saved and "edited" never came. The edit now moves the text half an hour on (at most
19:29 at the contact); the first time stays an hour on (at most 19:59). Quiet hours unchanged.

Seen failing first, with the test's clock pinned to 23:30 Chicago (`vi.useFakeTimers({ toFake: ["Date"] })` at the next 23:30 Chicago,
2026-10-27T04:30Z). Pinning before the fixture fails differently (the database refuses a consent dated in the future: `23514 A consent
cannot be dated in the future`), so the pin went right after `thread()`, with the contact's zone set to what `openZone()` gives at 23:30
Chicago (Pacific/Honolulu): `AssertionError: expected 'suggested' to be 'edited'` at the last assertion. With the fix: passes pinned and
unpinned. The committed test carries no pin. In the gate: `reply-suggest.test.ts` alone 7/7, and 7/7 inside the full int run.

## What was built

### Migration `supabase/migrations/20261026070325_outreach_calls.sql` (`npx supabase migration new outreach_calls </dev/null`)

Sorts after feat's newest (`20261026035730_business_audit_light`): no re-stamp (EN13).

- `calls.purpose` (`test` | `sales`, null otherwise); `calls_outcome_choice` gains `do_not_call`; `business_audit_tests.call_id` (composite
  key to calls, set null on delete, unique per call: the index serves the key).
- **`call_start`** (newest body `20261022144221_call_abroad.sql`, checked at dispatch: no later migration re-creates it). The 6-argument
  signature is dropped and the 7-argument one (`p_purpose text default null`) created in the same migration: one overload; grants restated
  (members, never anon). New, after the existing CL checks and in this order:
  - 22023 for a purpose other than test or sales, and for a **test call to a contact that is not a lead of a prospecting run** (a test call
    is never recorded, so it is no way around a number's recording elsewhere);
  - **OB013** a number with a phone block (`private.outreach_blocked`: the client's own or the platform's), whatever the call is for;
  - a prospect (a lead of a prospecting run) called with no purpose is a **sales** call, so no Call button elsewhere skips a rule;
  - **OB017** a test call, **OB016** a sales call, to a Texas prospect while `state_settings.texas_prospecting` is off;
  - **OB019** every sales call to a Florida prospect while `florida_sales_calls` is off, booked or not (EN425, EN428 C1);
  - **OB023** a test or sales call outside 8 a.m. to 9 p.m. in the contact's zone (no zone: a continental US number must be inside the
    hours in both New York and Los Angeles, the quiet hours' rule; any other number with no zone is refused); Call anyway never passes it;
  - **OB022** a sales call whose area code has no list downloaded in the last 31 days; **OB021** a sales call to a number on the list.
  - A prospect is in Texas or Florida when its number's area code is (NANPA list below), its contact's address state is (`TX`/`Texas`,
    `FL`/`Florida`), or a place record of its lead is.
  - The call keeps its purpose. The existing quiet-hours and closed-day questions still apply after these.
- **`call_connect`** (newest body `20261022144221_call_abroad.sql`, same signature, grants restated): `record_calls` is false for a test
  call, so the Dial has no `record` and the contact hears no notice. **Voicemail drop:** the dialer has none (searched: no machine detection
  or drop in `src/`), so a test call leaves none; nothing to switch off.
- **`call_outcome_set`** (newest body `20261017212339_calls_outbound.sql`; dropped and created with the same arguments because it now
  returns jsonb; grants restated): the sixth outcome `do_not_call` ("Do not call" in the engine event too) writes a **client phone block
  through `private.outreach_block_write`** (source `do_not_call`; never deleted, changing the outcome keeps it). A test call's outcome:
  the lead's fact `test_call` (`{call_id, outcome, placed_at}`, source `person`, replaced when the outcome changes), and, when the lead's
  audit is a **full** audit running or in review, `business_audit_test_log` (no answer `rang_out`, left voicemail `voicemail`, a wrong number
  removes the row, anything else `answered_live`) with `call_id` on the row; a later change within 15 minutes updates the same row. Returns
  `{client_id, audit_id}` when the audit's rows changed, else null.
- The registry (no API grant on any of the three): `private.dnc_imports`, `private.dnc_numbers` (`phone10`, per upload), `private.dnc_lists`
  (one per area code: download date, count). People's functions (reach, owner CR007, Trifecta's own account OB001, definer, empty search
  path): `dnc_import_start(client, downloaded_on)` (no later than today, no more than 31 days ago; drops uploads left unfinished a day),
  `dnc_import_add(client, import, numbers[])` (1 to 50,000 ten-digit numbers), `dnc_import_finish(client, import)` (each area code of the
  upload gets its list; that area code's numbers from any other upload go), `dnc_list_status(client)` (any member of Trifecta's own account;
  null for every other account).
- The jobs' definers (service role only): `dnc_check(p_today)` (`{soon, stale}`; alerts each owner of Trifecta's own account once per list
  and stage through `notification_add`, link Settings, Phone numbers), `outreach_callback_watch()` (missed dialer test calls on open audits
  with no answer yet, with the line's last 10 digits, the client's zone and the calls in from that line since the test),
  `outreach_callback_set(client, test, reply_at, checked_until)` (once; writes the lead's `call_back` fact).

### TypeScript

- `src/lib/outreach/callback-watch.ts`: `callbackWatchEndsAt(placedAt)` (+48 clock hours, `CALLBACK_WINDOW_HOURS` reused),
  `callBack(calls, lead)`, `classifyCallback(calls, lead, now = new Date())` (the interface's two arguments plus an optional clock).
- `src/lib/outreach/dnc.ts`: `parseDncFile` (any line whose digits are one US 10-digit number, or 11 with the leading 1; each once; skipped
  lines counted), `DNC_CHUNK = 50_000` (about 650 kB as JSON, under the 1 MB server action body limit read in
  `node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/serverActions.md`), `dncChunks`, `DNC_MAX_AGE_DAYS = 31`.
- `src/lib/outreach/jobs/callback.ts` (every 15 minutes) and `jobs/dnc.ts` (once an hour, at minute 5; alerts are keyed once per list, so
  looking hourly tells nobody twice), registered in `jobs/index.ts`.
- `src/lib/business-audit/rebuild.ts`: a person check's findings rebuilt through scopedDb (the audit actions' own rebuild stays as it was).
- `src/lib/actions/calls.ts`: `startCall` takes `purpose`; `setCallOutcome` rebuilds the audit's findings (scopedDb) after
  `call_outcome_set` returns an audit; `startDncImport`, `addDncNumbers`, `finishDncImport`.
- `src/lib/calls/words.ts`: the sixth outcome, `DO_NOT_CALL_WORDS`, `testCallScript({first, company, trade, city})` (the spec's script).
  `src/lib/automation/registry.ts`: the outcome's words for "After a call".
- `src/lib/actions/common.ts`: OB013, OB016, OB019 (the spec's words), OB021, OB022, OB023.
- **The dialer component** (`src/components/calls.tsx`): `CallButton` takes `purpose` and `script` (shown as "What to say: ..." with "Test
  calls are not recorded and leave no voicemail." when the purpose is test); `CallOutcome` asks before Do not call ("Never call this number
  again from this business? This cannot be undone." / "Yes, do not call" / Cancel, focus handled). The lead drawer's Test call button and
  watch panel are R6a-7's (EN428 C14).
- `src/components/dnc-lists.tsx` and Settings, Phone numbers: in Trifecta's own account only, the lists (area code, count, download date,
  "Counts until ..." or "Too old: sales calls to this area code are stopped.") and, for an owner, the upload (file read in the browser,
  "Downloaded on", sent in parts).
- `tests/unit/admin-client-guard.test.ts`: pins `callback.ts: rpc outreach_callback_watch` and `dnc.ts: rpc dnc_check`; a new test pins that
  `setCallOutcome` reaches the service role once, after the member's own `call_outcome_set`.

## Decisions (for review)

1. **Codes the spec left open:** OB021 (registered number), OB022 (no current list), OB023 (calling hours). The spec numbers OB001-OB020 and
   gives no code for the registry or the hours. Words: OB021 "This number is on the national do-not-call list, so it is not called for sales.
   It can still be emailed."; OB022 "Sales calls to this area code wait for a do-not-call list downloaded in the last 31 days. An owner uploads
   it in Settings, Phone numbers."; OB023 "Prospecting calls go out from 8 a.m. to 9 p.m. where the business is. If its time zone is missing,
   set it on the contact."
2. **A Texas test call is OB017**, not allowed: the spec says Texas test calls are not offered and EN416's default is no Texas prospecting
   of any kind, test calls included; call_start enforces what the screen would hide.
3. **A prospect called with no purpose is a sales call** (so the thread's Call back cannot skip OB019 or the registry); a test call must
   name its purpose and is for a prospect only.
4. **Blocks apply to every call** in the client, ordinary CRM calls included (the block is the client's; the outcome is offered on every
   call).
5. **"Do not call ends every task for that business"** (spec) is not built: phone-only and Phone first tasks do not exist yet; their task
   should close them on the block.
6. **Light audits** (R6a-3 merged during this task): a light audit takes no additions, so a test call on a lead whose audit is light writes
   the lead's fact only (commit 409a28de). See concern 1.
7. **Staleness by UTC's date** (`current_date - 31`): UTC is never behind the US, so a list stops counting a few hours early at worst,
   never late. The download date is the owner's (the safe harbor counts from when the list was obtained); the upload refuses a date in the
   future or over 31 days old.
8. **The registry is the platform's**, written only by an owner of Trifecta's own account; the area codes covered are those in the file.
9. `business_audit_test_log` also makes its "Audit: check for a call back" task for a missed test call (its existing behaviour); the
   callback job now answers the same question by itself.

## Verify-first (outside facts)

| Fact | Source | Used |
|---|---|---|
| Texas and Florida area codes | NANPA NPA report, https://reports.nanpa.com/public/npa_report.csv, file date 10/26/2026, read 2026-10-26: every row with LOCATION TX (29: 210 214 254 281 325 346 361 409 430 432 469 512 621 682 713 726 737 806 817 830 832 903 915 936 940 945 956 972 979) or FL (23: 239 305 321 324 352 386 407 448 561 645 656 689 727 728 754 772 786 813 850 863 904 941 954), all general purpose and in service | `private.area_code_state` |
| Server action body limit 1 MB | `node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/serverActions.md` | `DNC_CHUNK` |
| The registry download's file layout | **Not verified**: https://telemarketing.donotcall.gov/faqs.aspx shows only the sign-in; the layout sits behind the SAN's login. A search found only third-party notes (flat text or XML, zipped) | the parser takes any line with one 10-digit number (or 11 with the leading 1); XML is not read |
| 47 CFR 64.1200(c), 31 days, 8 a.m.-9 p.m. | the spec's Phone table (read 2026-10-25) | OB022, OB023 |

## Newest-body pins (EN428 C24), checked at dispatch and again after the rebase

`call_start` and `call_connect`: `20261022144221_call_abroad.sql`. `call_outcome_set`: `20261017212339_calls_outbound.sql`. Called, not
re-created: `private.outreach_block_write`, `outreach_blocked`, `is_trifecta_account`, `require_own_account` (20261025192817_outbound_core),
`business_audit_test_log` (20261024010200), `private.business_audit_open` and `business_audit_findings_replace` (now
20261026035730_business_audit_light: light audits refused, hence 409a28de), `notification_add` (20261013094433), `private.zone_needed`
(20261011050737), `private.is_zone_name` (20261011050738), `private.send_gate`, `quiet_until` (unchanged).

## Tests and failing-first evidence

| Test | Seen failing first | Then |
|---|---|---|
| `tests/unit/outreach/callback-watch.test.ts` ("callback watch is 48 clock hours across DST": a test call Sat Oct 31 2026 10:00 CDT ends Mon Nov 2 15:00Z, 9:00 CST, not 10:00) | `Cannot find package '@/lib/outreach/callback-watch'` | 3/3 |
| `tests/unit/outreach/calls.test.ts` (codes' words, the script, the file parser on `tests/fixtures/outreach/dnc-sample.txt`, chunks, the jobs' timing) | `Cannot find package '@/lib/outreach/dnc'` | 9/9 |
| `tests/unit/calls/words.test.ts` six outcomes | failed on the five-outcome list | pass |
| `supabase/tests/outreach_calls.test.sql` (77) | Bad plan, test 1: one call_start had 6 arguments, `call_start(... text)` did not exist; later the prospect-only test call: `caught: no exception, wanted: 22023`; after the rebase the light-audit case died: `A light check takes no additions; run a full check.` | 77/77 |
| `call_abroad`, `call_destinations`, `calls_browser`, `calls_outbound` pgTAP | the old 6-argument signature in their grant checks | pass |
| admin-client-guard, describe (reason scan), jobs registry, pgtap-guard | each failed once the code existed (the two new rpc uses; OB codes and TEXAS/FLORIDA in the migration; the registry's keys; the registry deletes inside the agencies guard block) | pass |
| `tests/integration/outreach-calls.test.ts` (4) | **written after the code** (deviation). Mutants: the findings rebuild removed from setCallOutcome kills test 1; the watch's end never reached kills test 2 | 4/4 |
| `tests/e2e/calls-dialer.spec.ts` (2 new: Do not call asks first, Cancel gives focus back, then the number is refused with OB013's words and nothing rings; the do-not-call upload in Trifecta's own account, none in a client account; axe, 390 px) and `calls-out.spec.ts` (six outcome buttons) | written after the code | pass (below) |

pgTAP covers: one call_start with p_purpose, grants of every new function, no API grant on the registry tables; 22023 for a bad purpose and a
non-prospect test call; OB016 by area code, address state and place record, and for a prospect called with no purpose; OB017; OB019 for an
unbooked and a booked Florida prospect (a discovery appointment) and with no purpose; a Florida test call starts and is kept as a test; a
test call is never recorded though the number records; OB022 with no list; a non-prospect called as before; upload refused for an admin
(CR007), another account (OB001), a future date, a date over 31 days, a bad number; the upload's area codes and counts; OB021; a sales call
that rings; OB022 at 32 days, still counted on day 31; a new list replaces its area code only; OB023 for test and sales (Call anyway too); a
non-prospect still gets the quiet-hours question; Florida and Texas turned on with a document allow the calls; Do not call writes one client
phone block through the writer, another client is not blocked, OB013 for every purpose, the event's words; a test call's outcome writes the
audit test (evidence, placed_by, call_id), the fact, changes the same row, a wrong number removes it, a sales call logs nothing, a light audit
takes nothing but the fact is written; the watch, its calls in, the call back once, the fact, watched no more; `dnc_check` soon/stale and
each owner told once, no admin.

## Gate

Lock `Worktrees\e2e.lock` ("lane 1 Task R6a-6 (outreach calls) gate"): waited while lane 2 held it (R6a-3 merge gate, from 02:43:51), taken
atomically at 03:53:45, released at 04:30:39. Rebased onto 8a446a0e under the lock (package-lock.json unchanged, no npm install).

| Step | Result |
|---|---|
| db reset, seed:packs, demo:seed | ok (after the rebase; 14 new pack versions) |
| test:db | 171 files, **8428/8428** PASS |
| unit | first run 6665/6666 (pgtap-guard: the registry deletes sat in the agencies guard block; fixed in e64fd816); rerun **6666/6666** (319 files) |
| int (verbose: `LEDGER\task-r6a-6-int.log`) | 93 files, **952/952** (1,335 s) |
| typecheck | pass |
| lint | 0 errors, 2 warnings (the two existing `.superpowers` mock-src files) |
| build | pass |
| gen:types | no diff (after the commits) |
| e2e `calls-out.spec.ts` | 1/1 |
| e2e `calls-dialer.spec.ts` | first run: the existing test "the thread header's Call <first name>" failed axe once (`color-contrast: #_r_0_`, as the top bar's "Make a call" panel opened; that test and component are untouched here), and the serial file skipped the rest; rerun **7/7**, the two new tests included |
| `reply-suggest.test.ts` alone (C184) | 7/7 |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | ok |

## What needs the real SAN and the voice number (Renan-first items 6 and 8; nothing here created an account or entered a key)

- **The SAN** (national registry subscription, the first five area codes free): until an owner uploads a list per area code, every sales
  call refuses with OB022, so Phone first and phone-only sales calls stay off, as the spec wants. With it: download the area codes'
  full lists (text format, unzipped), upload them in Trifecta's own account at Settings, Phone numbers with the download date, and again
  within 31 days (the hourly check alerts the owners 3 days before and once on the day it stops counting). Check the first real file once:
  the parser's layout is unverified (above); a file whose lines are not one 10-digit number each would be counted as skipped lines.
- **The voice number** for Trifecta's own account (R4b): test calls ring through it; until it exists, test calls are logged by hand with the
  audit tool's form (the spec's fallback). The callback job sees only calls in to that number.
- **`platform_settings.own_agency_id`** must name Trifecta's agency on staging and production (R6a-1's go-live step): it decides who uploads
  lists and who gets the alerts.
- State documents (Renan-first 12, 13): Texas and Florida sales calls stay refused (OB016, OB019) until an owner turns the setting on with
  the registration, licence or counsel's letter.

## Concerns

1. **Test calls on light-audit leads leave no audit row.** R6a-3's light audits refuse additions, and R6a-5's pipeline gives leads light
   audits, so a dialer test call there writes the lead's `test_call` fact and the callback job has nothing to watch (it watches audit rows).
   Strength-4 evidence then needs either a full audit for the lead (R6a-7's Test call could start one) or the tiers reading the lead's facts.
   For the controller or R6a-5/R6a-7 to decide.
2. **The registry file's layout is unverified** (behind the SAN's login); see Verify-first.
3. Spec item not built: "Do not call ends every task for that business" (decision 5).
4. The calls-dialer axe failure seen once on an untouched test did not repeat; it may be a timing flake of the dialer panel's opening.

## Fix round 1 (review `task-r6a-6-review.md`: Spec ❌, Quality: changes needed; Rulings EN442, EN443)

Status: **DONE**, merged (see `merge-r6a-6-report.md`). The migration was never pushed and was edited in place.

### Commits

| Commit | Subject |
|---|---|
| d20ab89d | test(int): R6a-6 review M5: reply-suggest's open zone stops at 17:59 |
| d6fc6302 | fix(outreach): R6a-6 fix round 1 (EN443): every contact of a prospect is one, call_connect checks again, full do-not-call lists, the watch on the lead's facts |
| 2933274b | test(e2e): calls-dialer scans with the shared axe, which waits for running animations |

### What changed

- **C1 (EN443), who is a prospect.** `private.contact_leads(client, contact)` gives the prospecting-run leads a contact matches. A lead
  matches when it is:
  - the contact's own lead;
  - a lead of the contact's company, or of a company with the same domain;
  - a lead whose contact or place record has the contact's number (the last 10 digits);
  - a lead with the contact's address, or whose company domain is the address's domain (never a free-mail domain).

  `private.is_prospect` covers Trifecta's own account only. A contact is a prospect when a lead matches, or when the seen ledger holds its
  number or its company's or address's domain, so an expired lead still counts. A **customer** is exempt: a won deal (its own or its
  company's) or a paid invoice.
  - Every call to a prospect is a sales call unless `p_purpose = 'test'`.
  - `private.prospect_in` now also reads the matched leads: their place records' state, and their own contacts' area code and address
    state.
  - The purpose rules (Texas, Florida, calling hours, the registry) are one function, `private.call_purpose_rules`, used at Call and at
    connect.
- **I1 (EN442), the callback job.**
  - The `test_call` fact now carries `phone10`, the number called.
  - `outreach_callback_watch()` reads the facts (`lead_id`, `call_id`, `placed_at`, `phone10`, zone, calls in), for light and full audits
    alike.
  - `outreach_callback_set(client, lead, call, reply_at, checked_until)` writes the `call_back` fact once per call (unique index
    `lead_facts_call_back_once`). It updates the full audit's row only when one exists, and returns that audit.
  - `outreach_callback_rebuilds()` and `outreach_callback_rebuilt(client, call)` keep a findings rebuild listed until it is done.
- **I2, call_connect.**
  - `calls.to_e164` keeps the number `call_start` checked.
  - `call_connect` returns null when the call is more than 2 minutes [A] old, when the contact's phone no longer equals that number, on a
    block, or when the purpose's rules refuse now. It dials only the checked number.
  - `call_abroad.test.sql` changed: a number changed while the cell rang is no longer dialled.
- **I3, a full list only.**
  - In the browser, one line that is not a number refuses the file, naming the line (`dncBadLineWords`).
  - `dnc_import_check(client, import)` refuses and drops the whole upload when any area code's new list is under 90% [A] of the one
    before; the old lists stay. The words give both counts (`dncShortWords`). The form's hint asks for the full list, not a list of changes.
- **I4, mutant-proof tests.** `private.call_hours_open` is tested at fixed times:
  - Chicago at 07:59, 08:00, 20:59 and 21:00, on Saturday Oct 31 and Monday Nov 2 (either side of the clock change);
  - no zone, a 404 number, at 10:30, 11:30 and 21:30 New York;
  - an invalid zone;
  - 808, 907 and 416 with no zone.

  A win-back lead called with no purpose stays an ordinary call. The reviewer's three mutants were run again, each inside the test's
  transaction:

  | Mutant | Now |
  |---|---|
  | A: no zone means open | tests 9 and 10 fail |
  | B: hours 07:00 to 22:00 | tests 8 and 9 fail |
  | I: a lead of any run kind | the run dies at the win-back call with `ERROR: no current do-not-call list` (OB022) |

- **M1, the main line.** A test call goes only to a published main line: a matched lead's place-record phone, or a lead fact from the
  site (`source_kind = 'site'`, `value.phone`). **R6a-5 must write the site's phone as such a fact** (or as the place record's phone) for
  site-only leads.
- **M2, the number called.** Do not call blocks `calls.to_e164`, the number called. Calls made before this column existed fall back to
  the contact's phone.
- **M4, one failure per row.** Each row of the callback job is isolated: a failure is logged with its code only, counted in `failed`, and
  the job goes on. A failed rebuild stays listed and is retried by the next run.
- **M5, the open zone.** `openZone()` in reply-suggest is capped at hour 17.
- **M7, one area code per call.** `dnc_import_finish(client, import, area_code)` saves one area code per call. It refuses an area code the
  check did not list, and a short list (re-checked). The upload is marked done once every one of its area codes has its list.
- **M3:** carried, not built (EN442). **M6:** done by the controller.
- **The calls-dialer axe failure, found.** The spec had its own `axe`, which scanned straight away. The "Make a call" popover opens with a
  100 ms fade-in and zoom (`data-open:animate-in fade-in-0 zoom-in-95`), so under load axe read the heading (`#_r_0_`, its `useId`) halfway
  through the fade. The spec now uses the shared `axe` in `tests/e2e/helpers.ts` (Task C171), which waits for running animations first.

### Failing first (EN413)

**pgTAP** (`outreach_calls.test.sql`, 119 planned), run against the round-0 code:
- **The first run**:
  - tests 3-4 failed: the new functions (`dnc_import_check`, `dnc_import_finish(…, text)`, the new callback signatures) did not exist;
  - test 22 failed: a second contact of the Florida business, `caught: no exception, wanted: OB019`;
  - the next calls then died on CL008, the ringing call the old code had let through.
- **A scratch copy that ended stray calls first** (deleted after the run):
  - tests 22-25, C1:
    - a second contact of the business;
    - a duplicate of the main line;
    - the lead's address;
    - an expired lead.

    Each `caught: no exception, wanted: OB019`.
  - test 31, M1: the owner's cell on a lead's contact, `caught: no exception, wanted: 22023`.
  - test 35, I2: a call 3 minutes old was connected (`have: {"to": "+14045550179", …}`, `want: NULL`).
  - test 36, I2: the call moved to `connecting`.
  - test 38, I2: a changed phone was dialled (`have: {"to": "+14045550198"…}`).
  - test 41, I2: a number blocked after Call was dialled.
  - tests 44, 45 and 47, M2: the block was on the contact's new number, not the one called.
  - test 52, I1: the fact had no `phone10`.

  Then the copy died at the new watch's `w.lead_id` (I1). The registry section was never reached, because the old code has no
  `dnc_import_check` (I3, M7).

**Unit**, against the round-0 code:
- `calls.test.ts`: `TypeError: dncShortWords is not a function`; the parser's new `bad` field was `expected undefined to deeply equal [ 3 ]`.
- `callback-job.test.ts`: both tests failed. The old job's report has no `rebuilt` or `failed` field, and it has no per-row isolation.

**Integration:** `outreach-calls.test.ts`'s new case (the owner's cell as a second contact) first returned OB022 where OB019 was wanted. The
lead had no place record, so its state was unknown; `prospect_in` now also reads the matched leads' own contacts.

**M5:** the 18:59:59 window could not be pinned. The database's own clock refuses a consent dated in the future and a send time in the
past, and the only instant that day where `openZone()` picks a zone at 18:59:59 (Honolulu, 04:59:59Z) was four hours past. The arithmetic is
in the commit.

### Tests now

| Suite | Count |
|---|---|
| pgTAP `outreach_calls` | 119/119 |
| `call_abroad` | pass |
| unit (new `callback-job.test.ts`) | 2 |
| unit `calls.test.ts` | 13 |
| integration `outreach-calls` | 4/4: a light-audit lead in the job, a second contact refused OB019, a short list refused in words |
| e2e calls-dialer | malformed file refused with its words and focus, then the full file |

Full gate counts are in `merge-r6a-6-report.md`.

### Concerns

1. **R6a-5 and R6a-7 must give each lead a main line**: a place record with its phone, or a site fact `{kind: 'phone', value: {phone},
   source_kind: 'site'}`. Otherwise its test calls are refused with 22023.
2. **Tell R6d (the review's note):** a prospect who asks to be called back is a sales call. It needs a current list for the area code
   (OB022), calling hours and, in Florida, the setting.
3. **The 2-minute connect window [A].** The phone path normally takes about 35 seconds (25 seconds of ringing plus 8 for the press of 1).
   A person who answers their cell slowly still connects.
4. **Wider matching, fails safe.** The customer exemption reads won deals and paid invoices only. A customer recorded another way (for
   example, a partly paid invoice) is treated as a prospect.
