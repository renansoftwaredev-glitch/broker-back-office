# Task AU-1 report: Data and three states (lane 1)

REPORT: AU-1 implementer: Data and three states: DONE (ready for review; not merged)

- **Branch:** `feat/automation-engine` in `C:\Users\Renan\Desktop\AI CRM Platform Automations`, on top of 8a7536ee (contains origin feat 8a7536ee; `npm ci` done).
- **Backup pushed:** `origin/feat/lane1-au-1` at 787d1d23 (a new branch, fast-forward; nothing pushed to feat, main or staging).
- **Package:** `LEDGER\task-au-1-package.diff` (2,788 lines; 32 files, +1,784 / -108; `.superpowers` and `.claude` left out).

## Commits

| Hash | Subject |
|---|---|
| bdc7e776 | feat(audit): AU-1 three states data: migration business_audit_three_states, BA014, the claim gate and the person's answer |
| 787d1d23 | feat(audit): AU-1 three states in TS: drafts, AuditItemInput, pack words, passes, confirm.ts, confirmAuditCheck and auditPictures |

## The migration: `20261106200535_business_audit_three_states.sql`

It sorts after feat's newest, `20261105150100`. Made with `npx supabase migration new business_audit_three_states`. It has not been edited since its commit. The re-created functions were copied by script from their newest bodies in `20261026035730_business_audit_light.sql`, with only the named changes, so nothing else in them moved.

- **Kinds.** The kind check is dropped and added again as `lack | ok | info | unsure`.
- **New columns.**
  - `business_audits.reader smallint not null default 1 check (reader in (1, 2))`.
  - `business_audit_findings.met_by text check (met_by is null or met_by = 'booking')`.
- **Evidence trigger** (`private.business_audit_finding_evidence`). An `ok` or `unsure` row with no evidence raises **BA014** "Every check needs its proof.". BA005 is unchanged: a gap with no evidence, or any id that is not evidence of the finding's own audit.
- **`private.business_audit_booking_twins()`** is new. It is immutable and nobody can execute it directly.
- **`business_audit_claim`** keeps its signature and gains one condition: a `speed` row is due only when its audit's `booking` row is not `queued` or `running`.
- **`business_audit_check_save`** is dropped and made again with `p_unsure jsonb default '[]'`. Only one function of that name is left, with the service role only.
  - (a) The delete removes only the check's open rows with `origin = 'automatic'`. One addition the spec did not name: no automatic row is inserted beside an open **person** row of the same key in the same check (see Concerns 1).
  - (b) The insert carries `met_by` from each finding.
  - (c) `p_unsure` applies only on a `done` speed save of a `reader = 2` audit. It refuses with 22023: a non-array or more than 6 entries; any key outside `no_web_form`, `no_online_booking`, `no_chat_or_text` and the twins; a twin without `no_online_booking` in the same list. It changes only open `lack` rows with `origin = 'automatic'`. Booking keys are changed under `booking`. Twins are changed under `industry`, only where `met_by = 'booking'`, and only when a book-online row actually moved in the same save. Each moved row gets `kind = 'unsure'`, the entry's sentence, `measured_at` set to the first new evidence's `captured_at` (else now), and the new evidence ids appended.
  - (d) A full `reader = 2` audit that has any open `unsure` row after the save gets the confirm task once: "Audit: confirm what the site reader could not see ({company})". It is due now, for `requested_by`, on the deal, with " (optional)" when `tasks_optional` is set. This is the test-text task's pattern.
- **`private.business_audit_start_impl`** keeps its signature. When a listing is chosen, it adds one `person` evidence row ("Chose the business's listing from Google's search results", `recorded_by`) and one `profile_not_found` row: `ok`, severity 1, origin `person`, "We found your business's Google listing when we searched on {Mon D, YYYY}." It stores no Places value beyond `place_id`. Light audits return before this step.
- **`public.business_audit_finding_confirm(...)`** is new, with the spec's 9-argument signature and the service role only.
  - **Access and audit:** `client_ids_of(p_user_id)`, else 42501. The audit is held `for share`, then `business_audit_open` (light or closed is refused), then `reader = 2`, else 22023 "Run this audit again to use this check.".
  - **Finding:** it is taken `for update`. It must be open and either `unsure`, or an automatic `ok` on a visitor item (check `booking`, `offers` or `industry`, or key `phone_not_on_site` or `no_privacy_policy`) with `p_found = false`. Anything else gets 22023 "This check is answered already."; a finding that is not there gets 22023 "Finding not found.".
  - **Input checks:** the sentence must be 1–300 characters and the note at most 300. The storage path must be in `<client>/<audit>/`. `p_twins` must hold twin keys only, only for `no_online_booking`, each with a 1–300 character sentence.
  - **What it writes:**
    - One `person` evidence row: "A person checked the page: yes." or "…: no.", plus the note, cut to 300 characters.
    - The finding: kind `ok` (severity 1) or `lack` (its severity kept), the sentence, `origin = 'person'`, `measured_at = now()`, `met_by = null`, the evidence appended.
    - On `no_online_booking`, each open `industry` twin with `met_by = 'booking'` moves to the same kind. It gets its own sentence from `p_twins`, the same evidence and `origin = 'person'`, and keeps `met_by = 'booking'`. Twins with `met_by` null are left alone.
- **RLS:** unchanged. **New indexes:** none.

## Against each §13 row

| §13 row | Built |
|---|---|
| kinds, `reader`, `met_by` | the three column changes above |
| evidence trigger, BA014 | the trigger above; BA014 in `CODE_MESSAGES` right after BA013 (`common.ts`) |
| `business_audit_check_save` with `p_unsure` | (a) to (d) above, plus the guard on keys with a person row (Concerns 1) |
| `private.business_audit_booking_twins()` | the SQL list; `tests/fixtures/business-audit/booking-twins.json`; a pgTAP check against the `$booking_twins$` literal; a unit test that the fixture equals `BOOKING_TWINS` and the literal |
| `business_audit_claim` gate | the condition above |
| `private.business_audit_start_impl` | the `ok` row for a chosen listing |
| `business_audit_finding_confirm` | the definer above |
| `checks.ts` | `DraftFinding.kind` adds `unsure`; `met_by?: "booking"`; `draftAs(kind, key, …)` gives a lack key's `ok` form (severity 1) or `unsure` form (the lack's severity); it throws for an info key |
| `load.ts` | `AuditFinding` gains `kind` `unsure`, `origin` and `metBy`. `AuditDetail` gains `found`, `unsure` (both by check, kept out of `parts`), `picture` (the newest speed screenshot), `walkReady`, `builder`, `requestPages` and `items`. `AuditItemInput` is filled by one shared `itemInput` from the same columns for `getAudit` and `listAudits`: findings in id order, tests in placed order. `AuditListRow` also gains `city`, `walkReady`, `items` and `walk` (the frozen `report->walk`) (Concerns 2) |
| `industries.ts` | Each signal gains `name` and `stop` (a literal from 1 to 5), using the spec's table. Each pack gains `book_what`. `BOOK_WHAT_DEFAULT` is "book an appointment". `BOOKING_TWINS` is built from the packs' `met_by`: `["no_consult_booking", "no_free_consultation_path"]` |
| `people.ts` passes | `ok` rows on the lack key, at today's thresholds: a call answered live (in hours, and after hours on the booking check); a call back within 48 h; a first text reply within 60 min (an auto-reply counts, as today); replies on at least half of the newest reviews; a newest review not older than 90 days; a newest post not older than 30 days. A Found with no evidence id is dropped (BA014), as a gap is |
| `answer-rules.ts` passes | Named in at least one answer gives an `ok` row whose proof is the naming answers' quote rows. A home page with an FAQ gives an `ok` row whose proof is the home page |
| `confirm.ts` (new, pure) | `confirmSentences({ key, found, page, at, zone, pack })` gives the answer's sentence ("We found {what} on {your home page / your page /path} when we looked on {day}." or "When we looked at … on {day}, we did not find {what}.") and, for book online, its twins' sentences. It gives null for code items, unknown keys and another pack's signals. The path is cut at 100 characters; a query or fragment is never named |
| `confirmAuditCheck` | zod first. The finding and the audit are read through the member's session (row-level security, `openAudit`). It refuses: reader 1; anything but an open `unsure` row or an automatic `ok` visitor item answered No; another audit's screenshot path. The page is the finding's first `page` evidence, else the home page. Sentences are built on the server, then the definer is called through `scopedDb`, and the action calls `refresh()` |
| `auditPictures({ clientId, auditIds })` | At most 100 ids (an empty list makes no call). It reads the speed screenshot rows through the member's session, keeps the newest per audit whose path starts with `${clientId}/${auditId}/`, signs them in one `createSignedUrls` call for 600 s, and returns `{ auditId, evidenceId, capturedAt, url }[]`. It stays inside the file's existing service-role allow-list entry; `admin-client-guard.test.ts` pins the new storage use after its RLS read |
| generated types | `npm run gen:types`: the diff is only `reader`, `met_by`, `p_unsure` and `business_audit_finding_confirm` (17 lines). A second run after the commit gives a zero diff |

## Tests (exact counts)

| Run | Result |
|---|---|
| pgTAP `business_audit_three_states.test.sql` | 90 / 90 pass |
| pgTAP, every `business_audit*` file (11 files, the new one included), one run | 459 tests, all pass |
| pgTAP, other files that touch audits (`schema`, `rls`, `access`, `outbound_pipeline`, `review_screens`, `audit_team`), one file at a time | all pass |
| Whole unit suite (`npx vitest run`), once under the lock | 391 files, 9,346 tests, all pass |
| Audit integration (`tests/integration/audit-*.test.ts`: worker, answers, google, readiness), under the lock, `NODE_OPTIONS=--max-old-space-size=4096` | 4 files, 31 tests, all pass |
| `tests/integration/outreach-pipeline.test.ts` (it runs the audit worker for light audits, so the gate reaches it), under the lock | 21 / 21 pass |
| `npm run typecheck` | clean (exit 0) |
| `npm run lint` | 0 errors; 2 warnings, both already there and both in ledger mock files (`.superpowers/.../design/mock-src/98-batch1.mjs`, `partners.mjs`), none in AU-1 files |

**Lock (EN493):** taken with noclobber and a holder line, held for the whole unit suite, the integration files and the pgTAP set, then removed. It was mine; no other lock existed. Outside the lock I ran single files only.

## Failing first (recorded before any production code)

| File | Before the code |
|---|---|
| pgTAP `business_audit_three_states.test.sql` | planned 90, ran 0: `ERROR: column "met_by" does not exist` (90/90 failed) |
| `confirm.test.ts` | the file failed: module `@/lib/business-audit/confirm` missing |
| `booking-twins.test.ts` | 1 failed, 1 passed (2) |
| `industries.test.ts` | 8 failed, 11 passed (19) |
| `checks.test.ts` | 1 failed, 7 passed (8) |
| `people.test.ts` | 5 failed, 10 passed (15) |
| `match.test.ts` (answer-rules) | 2 failed, 10 passed (12) |
| `load.test.ts` | 5 failed, 5 passed (10) |
| `tests/unit/actions/business-audits.test.ts` | 8 failed, 36 passed (44) |
| `admin-client-guard.test.ts` | 1 failed, 31 passed (32) |

The existing pgTAP files the migration broke were then fixed on purpose:
- `business_audit_worker`: the 9-argument signature in its grant list; the opt-out claim of `speed`, now held by the gate.
- `business_audit_light`: its one claim of all 9 keys, which now gives 6.
- `business_audit_functions`: its list of members-only functions, which must exclude the new service-role definer.

## Mutants (each killed)

Each mutant re-created one function inside a copy of the AU-1 pgTAP file, within its rolled-back transaction. The copies are deleted and nothing from them is in the repo.

| Mutant | Killed by (pgTAP test number) |
|---|---|
| M1 the claim gate removed | 46, 47 |
| M2 origin-only delete removed (deletes every open row of the check) | 14, 79, 80 (Review Focus 2 among them) |
| M3 `reader = 2` gate on `p_unsure` removed | 38 |
| M4 `reader = 2` gate on the confirm task removed | 40 |
| M5 `reader = 2` gate in `finding_confirm` removed | 58 |
| M6 twin move by basis: `finding_confirm` moves every twin | 84, 88 |
| M7 twin move by basis: `p_unsure` moves every twin | 26 |
| M8 `met_by` kept on a direct answer | 86, 88 |

8 of 8 killed.

## The one-time edits to lane 2 files (spec §18, the first stated exception)

- `scripts/demo-data.ts:1777`: `DemoAuditFinding.kind` becomes `DraftFinding["kind"]`.
- The typed fixtures gain the new required fields. On `AuditFinding`: `origin`, `metBy`. On `AuditDetail`: `found`, `unsure`, `picture`, `walkReady`, `builder`, `requestPages`, `items`. Files: `tests/unit/business-audit/report.test.ts`, `report-readiness.test.ts`, `readiness-page.test.ts`, `for-proposal.test.ts`, and `tests/unit/scripts/demo-data.test.ts` (whose `auditDetail` takes each finding's own origin).
- `demo-data.test.ts`, around line 1017: the check "one finding of each kind" is now unique per key and kind. The demo's answered call now adds an `ok` `call_not_answered` row beside Lumen's `rang_out` gap.

No other lane 2 file was touched.

## Lane 1 files edited beyond the §13 list, all forced by the migration

- `tests/integration/audit-worker.test.ts`: the worker is run again (2 or 3 runs) wherever a test expected the speed check in the same run. The claim counts are now 8 then 1 for a full audit, and 6 then 1 for a light one. The redirect and robots-503 cases now expect the site checks `failed` after two tries, and the speed check's own refusal `queued:<code>` on its first try. The robots-503 case checks the set of addresses asked (robots.txt only).
- `tests/integration/audit-answers.test.ts`: "named in an answer is no gap" now reads the item's `ok` row (3 quote rows as proof).
- `tests/unit/admin-client-guard.test.ts`: one more pinned storage use (`auditPictures`). It also checks that `auditPictures` and `confirmAuditCheck` read through row-level security before they reach the service role.

## Concerns

1. **The extra guard in `check_save`.** An automatic finding is not inserted when an open **person** row of the same key exists in that check. The spec names only the origin-only delete. Without the guard, a booking re-save after a confirm would add an automatic gap beside the person's Found. Under "Gap if any open Gap", that would overturn the answer (bar c). pgTAP test 81 pins it. The reviewer may want it named in the spec.
2. **`AuditListRow` gains `city`, `walkReady` and `walk`** (the frozen `report->walk`, typed `unknown`) beside `items`. §11.3 needs them for AU-6, and `load.ts` is lane 1 only, so lane 2 could not add them later. `walk` stays raw until AU-5 defines `WalkPart`.
3. **Severity on "It is not there".** The definer's signature has no severity, so an automatic Found (severity 1) answered "It is not there" becomes a gap with severity 1. It then ranks last among the report's gaps. An `unsure` answered No keeps the lack's severity, as specified.
4. **The note can be cut.** The evidence note holds "A person checked the page: yes." plus the person's note within the column's 300 characters, so a note near 300 is cut at the end (a `ponytail:` comment marks it).
5. **For AU-2.** `server.ts` `toRows` does not yet forward a draft's `met_by` to `p_findings`. The SQL reads it, but no AU-1 producer writes `met_by`, so nothing is lost now. AU-2's twin rows need that one field added to `toRows`.
6. **The gate's cost.** The speed check now runs on the worker's next run (about a minute after the site checks), as §7.1 accepts. The person checks now also store `ok` rows on `reader = 1` audits. Today's page, report and contracts read `parts` and gaps only, so they show the same. The demo seed's audit gains `ok` rows (with evidence), and its page and report are unchanged.
7. **Not run:** e2e (not in the AU-1 gate); the whole pgTAP suite (only the `business_audit*` files and the six others listed); the integration suite beyond the audit files and `outreach-pipeline`.

**Open failures (EN525):** none.

## Fix round 1 (ruling EN628; review `task-au-1-review.md`: Approved after fixes, 0 Critical, 2 Important, 11 Minor)

REPORT: AU-1 implementer: AU-1 fix round 1: DONE (ready for re-review; not merged)

- **Commit:** 4a95eeb7 fix(audit): AU-1 fix round 1 (EN628): Found keeps its gap's severity, Yes moves the twins pinned, note fits the proof, small pins
- **Backup:** `origin/feat/lane1-au-1` moved 787d1d23 to 4a95eeb7 (fast-forward, not forced). Nothing was pushed to feat, main or staging.
- **Package:** `LEDGER\task-au-1-package-fix-1.diff` (787d1d23..HEAD; 558 lines; 13 files, +150 / -55).
- **The migration was edited in place, as ruled** (it is not pushed to any shared database). Lane 1's local database was reset once so the edited file applies from scratch. Its name and signatures did not change, and gen:types shows a 0-line diff.
- **Superseded:** this round replaces the severities stated above ("severity 1" on `ok` rows, the start's Found and Yes in the definer), concern 3 and concern 4.

### What changed

| Finding | Change | Test, written first |
|---|---|---|
| **I1** | Test only; the code was already right. New `k4` case: Yes on book online that is still to check. Book online becomes `ok:person:-:open` with severity 3. The booking-based `unsure` twin becomes `ok:person:booking:open` with severity 3, the server's sentence and the same new evidence id. The twin found by its own words is unchanged (kind, origin and sentence). | pgTAP 94–97 |
| **I2** (ruling) | Every `ok` row keeps the severity of the lack it stands for:<br>• `draftAs` (`checks.ts`) and `people.ts` `finding()` use the lack's severity for `ok`;<br>• the start's Found for a chosen listing is severity 2 (`profile_not_found`'s, as the "Not on Google" gap);<br>• the definer no longer changes a finding's or a twin's severity on any answer, so "It is not there" keeps the stored lack severity.<br>No `p_severity` argument. | pgTAP 52 (start), 76 (Yes keeps 2), 84 ("It is not there" ranks like the gap: book online and its twin at 3), 95–96 (Yes keeps 3); unit `checks.test.ts` (draftAs `ok` = 3 for book online), `people.test.ts` (each person-check Found at its lack's 4, the registry test), `match.test.ts` (the answers and FAQ Founds at 2) |
| **m1** | Test only. A walk-through audit (Co keep) whose saves leave nothing still to check gets no confirm task. | pgTAP 19 |
| **m2** | Test only: a dismissed twin is never moved; the code already held ("open" is `status = 'open'`, so not dismissed). Pinned both ways: by `p_unsure` (new audit `u2`: book online moves, the dismissed twin stays `lack:automatic:booking:dismissed`) and by an answer on book online (a dismissed twin in `k2` stays `unsure:automatic:dismissed`). | pgTAP 47–48, 93 |
| **m3** | Test only. A twin's sentence must be 1 to 300 characters (`''` and 301 characters are refused with 22023). | pgTAP 72, 73 |
| **m4** | The person's note is now at most **268** characters:<br>• in `confirmAuditCheck`'s zod, whose error reads "Use 268 characters or fewer";<br>• in the definer, whose 22023 reads "Keep the note to 268 characters.".<br>"A person checked the page: yes. " is 32 characters, so the evidence note always fits its 300 whole. The `left(…, 300)` cut and its `ponytail:` comment are gone. | unit: 269 refused, 268 kept whole; pgTAP 74: 269 refused with that message |
| **m7** | Tests logged at the same moment are ordered by `placed_at`, then `id`, in `itemInput`. `listAudits` now selects the tests' `id`. | unit `load.test.ts`: tied tests in reversed order give the same `items` from both readers |
| **m11 (BA005 wording)** | An `ok` or `unsure` row with missing **or foreign** evidence now gets BA014 "Every check needs its proof.". `lack` and `info` keep BA005 as before. | pgTAP 13 |
| **m11 (visitor list)** | The visitor items are written once in TS: `VISITOR_CHECKS`, `VISITOR_KEYS` and `isVisitorItem` in `confirm.ts`; the action imports them. A unit test reads the definer's two lists from the migration and holds them equal to the TS lists. | unit `confirm.test.ts` |

### Left as they are, with the reason

- **m5** (the definer moves only the twins named in `p_twins`): safe today. `confirmSentences` names every twin of the audit's pack, and an audit holds twin rows only of its own pack. Fail-closed checking can come with AU-2's twin rows if wanted.
- **m6** (the task's "once" is keyed by title and deal): the test text's inherited pattern. Keying it by the audit needs a column or a task link, which is beyond a small fix.
- **m8** (`demo-data.test.ts`'s `auditDetail` puts `ok` rows into `parts`): AU-5's, as ruled. It is harmless now: the report reads lacks and `tool_seen` only.
- **m9** (`toRows` does not forward `met_by`): AU-2's, as ruled.
- **m10** (an appended evidence id can exceed the 20-id cap): a few ids a row; a note only.
- **E6, E19, E20** (twin and booking keys outside their checks): harmless, because each key lives under one check.
- **Concern 1's guard** was accepted; the controller takes it into the spec.

### Tests (exact counts)

| Run | Result |
|---|---|
| pgTAP `business_audit_three_states.test.sql` | 103 / 103 pass (90 before) |
| pgTAP, every `business_audit*` file, under the lock | 11 files, 472 tests, all pass |
| Whole unit suite, once under the lock | 391 files, 9,349 tests, all pass |
| Audit integration files (worker, answers, google, readiness), under the lock, `NODE_OPTIONS=--max-old-space-size=4096` | 4 files, 31 tests, all pass |
| `npm run typecheck` | clean (exit 0) |
| `npm run lint` | 0 errors; the same 2 warnings, already there, in ledger mock files |
| gen:types | 0-line diff |

**Lock:** taken with noclobber and a holder line, held for the pgTAP set, the unit suite and the integration files, then removed (mine). Outside the lock I ran single files only.

### Failing first (before the fix code)

| File | Before the fix code |
|---|---|
| pgTAP three-states (103) | 9 failed: 13 (BA014 words); 52 (the start's severity); 74 (the 268 note), which cascaded into 75–77 and 88 because the 269-character note was accepted and answered the item; 95–96 (Yes ranked 1). The I1, m1, m2 and m3 cases passed already, since they pin code that was right; their mutants below prove them. |
| `checks.test.ts` | 1 failed, 7 passed (8) |
| `people.test.ts` | 4 failed, 11 passed (15) |
| `match.test.ts` | 2 failed, 10 passed (12) |
| `actions/business-audits.test.ts` | 1 failed, 44 passed (45) |
| `load.test.ts` | 1 failed, 10 passed (11) |
| `confirm.test.ts` | 1 failed, 6 passed (7) |

### Mutants: one per fix, each killed (15 of 15)

The SQL mutants ran inside a rolled-back copy of the pgTAP file. Each TS mutant edited one source file, ran one unit file and put the file back byte for byte; the worktree's diff was unchanged afterwards.

| Mutant | Killed by |
|---|---|
| F1 (I1, the reviewer's E4) `if v_f.key = 'no_online_booking' and not p_found` | pgTAP 96 |
| F2 (I2) Yes ranks the Found 1 again | pgTAP 76, 95 |
| F3 (I2) a moved twin ranks 1 on Yes | pgTAP 96 |
| F4 (I2) the start's Found ranks 1 | pgTAP 52 |
| F5 (m1, the reviewer's E16) the confirm task with no `unsure` condition | pgTAP 19 |
| F6 (m2, the reviewer's E5) the confirm's twin move ignores `open` | pgTAP 93 |
| F7 (m2) `p_unsure`'s move ignores `open` | pgTAP 46, 48 |
| F8 (m3, the reviewer's E17) the twin sentence's bounds unchecked | pgTAP 72, 73 |
| F9 (m4, the reviewer's E18) a note over 268 accepted | pgTAP 74 |
| F10 (m11) foreign proof on an `ok` row reads BA005 | pgTAP 13 |
| T1 (I2) `draftAs` ranks a Found 1 | `checks.test.ts` (1 failed) |
| T2 (I2) a person check's Found ranks 1 | `people.test.ts` (4 failed) |
| T3 (m4) the zod note takes 300 again | `actions/business-audits.test.ts` (1 failed) |
| T4 (m7) no `id` tiebreak for tied tests | `load.test.ts` (1 failed) |
| T5 (m11) the TS visitor list drifts from the definer's | `confirm.test.ts` (1 failed) |

**The first round's 8 mutants, rerun on the new bodies:** 8 of 8 still killed. The test numbers moved with the 13 new cases:
- M1: 50, 51
- M2: 15, 87, 88
- M3: 40
- M4: 42
- M5: 62
- M6: 92, 97, 101
- M7: 28
- M8: 99, 101

**Not edited, as ruled:** `toRows` (AU-2) and `demo-data.test.ts`'s helper (AU-5).

**Open failures (EN525):** none.
