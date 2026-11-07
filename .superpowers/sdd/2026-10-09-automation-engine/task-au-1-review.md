# Task AU-1 review: Data and three states (fresh reviewer)

**Verdict: Approved after fixes.** 0 Critical, 2 Important, 11 Minor.

The code meets all four bars: (a) `reader = 1` reads and freezes as today; (b) no definer gives more access than a member has; (c) no automatic save overwrites or deletes a person's answer; (d) BA014 holds on insert and update. The fixes:
- one missing §16 case (I1), which is a test-only fix;
- one spec ruling on severity (I2).

**What I reviewed:** bdc7e776 and 787d1d23 on 8a7536ee, in the lane 1 worktree (`feat/automation-engine`; `origin/feat/lane1-au-1` = 787d1d23).

**What I read:**
- the brief, the plan (Global Constraints, Review Focus 2, Task AU-1) and the spec revision 4: §5.6, §8, §9.1–9.3, §13, §14, §16 and §18;
- the report and the package;
- the migration, every re-made function's newest earlier body, the TS and the tests.

**What I did:**
- reset lane 1's local db (553xx) once;
- did not take the e2e lock (lane 2 held it for C392);
- sent no messages;
- made no commits;
- deleted my scratch probes.

## Findings

### Critical

None.

### Important

**I1. "Yes on book online moves its booking-based twins" is untested; the mutant survives.**

- **Where:** `supabase/tests/business_audit_three_states.test.sql:326-337`. The `k2` block tests only No on book online. `k3` answers the twin directly.
- **What is missing:** no case answers **Yes** on book online while it is still to check, with an `unsure` twin whose `met_by` is `booking`.
- **Mutant E4:** `if v_f.key = 'no_online_booking' and not p_found then` (migration :529) survives with 90/90 passing.
- **Why it matters:**
  - Spec §16 names this case: "Yes or No moves only booking-based `unsure` twins (R-I2)".
  - The twin basis is one of AU-1's re-review focuses.
  - A regression would leave the twin "Still to check" after a person said Yes. That breaks the count and the tile (one answer is supposed to settle the twins, §8.2 and R-M9).
- **Fix:** add a `k4` block, Yes on `no_online_booking` (unsure, severity 3), with:
  - an unsure twin `no_consult_booking` with `met_by` `booking`, expected `ok:person:booking:open`, severity 1, and the same evidence id as book online's new person row;
  - a twin found by its own words, unchanged.

**I2. Severity after "It is not there" (concern 3): a gap a person checked ranks last.**

- **Where:** migration `:526` and `:531` (`severity = case when p_found then 1 else f.severity end`). An automatic Found has severity 1. "It is not there" turns it into a gap of severity 1, and its twins too.
- **Why it matters:**
  - `buildAuditReport` sorts gaps by severity and prints the first `REPORT_CAPS.lacks` = 6 (`report.ts:126`, `:31`). A gap a person confirmed (book online's registry severity is 3) can drop off page 1 behind a missing page title (severity 2).
  - Contract v2 orders by `severity desc` (`20261026035730_business_audit_light.sql:581`), so the lead engine's hook would never lead with it.
  - The spec's own reason in §8.1, "so a 'No' is ranked like the gap it becomes", covers "It is not there" just as much. The 9-argument signature in §13 cannot carry a severity, so this is a gap in the spec, not an implementer error.
  - Not reachable before AU-7 (the definer refuses `reader = 1`). So it does not block merging AU-1, but it needs a ruling before AU-5 freezes walk-through reports.
- **Fix, either way (controller or Renan rules):**
  - **(a) The shorter one, my pick.** Every `ok` row keeps its lack key's severity: `draftAs`, `people.ts` `finding()`, the start's Found, and Yes in the definer. Severity then means "how much this item matters", whatever its state. "It is not there" keeps `f.severity` with no new argument. Nothing ranks `ok` rows today: the contracts, the report and the counts read lacks only.
  - **(b) Add `p_severity`** (1–5, used only on No) to the definer, with the server supplying the registry or signal severity, and the same for each twin.

### Minor

- **m1. The confirm task's "any open `unsure`" condition is not pinned.** Mutant E16 (drop `f.kind = 'unsure'` at migration :262) survives: every `reader = 2` full-audit save would make the task. Add a check that a `reader = 2` full audit whose save leaves no `unsure` row gets no task (for example, Co keep at test :125-142).
- **m2. The twin move's scope is partly unpinned.** These mutants survive:
  - E5: the move ignores `status = 'open'` (a dismissed twin would move; :534);
  - E6: the confirm move ignores `check_key = 'industry'`;
  - E19: `p_unsure`'s twin outside `industry` (:233);
  - E20: `p_unsure`'s booking keys outside `booking` (:233).

  E6, E19 and E20 are harmless today: each key lives under one check. E5 is worth one fixture row: a dismissed booking-based twin in `k2`.
- **m3. Two bounds are unpinned.** E17 (a twin sentence outside 1–300) and E18 (a note over 300) survive. Add two `throws_ok`.
- **m4. The note is cut (concern 4).**
  - The zod schema (`business-audits.ts:336`) and the definer (:506) both accept a 300-character note.
  - The evidence note keeps "A person checked the page: yes. " (32 characters) plus the note, cut to 300 (:523).
  - So up to 32 characters of the person's own words are silently dropped. The spec (§8.2 "up to 300", §13 "plus the note") causes this.
  - Fix: cap the note at 268 in zod and the definer, or keep the answer word out of `note`.
- **m5. The definer moves only the twins named in `p_twins`** (:533-534), not "every open twin row with `met_by = 'booking'`" as §13 says. It is safe today because `confirmSentences` lists every twin of the audit's pack. Fail closed: raise 22023 when an open booking-based twin of the audit has no entry in `p_twins`.
- **m6. The confirm task's "once" is keyed by title and deal** (:265-268), as the test-text task's is. A later `reader = 2` audit of the same company on the same deal gets no confirm task while the earlier one exists, done or not. This is an inherited pattern; key it by the audit if that matters.
- **m7. Tied tests may come out in different orders.**
  - `itemInput` sorts tests by `placed_at` only (`load.ts:66`).
  - When two tests share `placed_at`, the stable sort keeps the input order. That order differs between `getAudit` (database order) and `listAudits` (embed order).
  - So the two can disagree on the order of tied tests. Add `id` to both selects as a tiebreak.
- **m8. A lane 2 test helper does not match `getAudit` (for AU-5's brief).**
  - `tests/unit/scripts/demo-data.test.ts:961`, whose `auditDetail` is described as "as getAudit shapes them", puts `ok` rows into `parts`.
  - `load.ts:251-253` keeps them in `found`.
  - It is harmless now (the report reads lacks and `tool_seen` only). AU-5 reads `found`, `unsure` and `items`, so lane 2 should fix the helper then.
- **m9. For AU-2's brief (concern 5):** `server.ts:119-127` `toRows` does not forward a draft's `met_by`. No AU-1 producer sets it, so nothing is lost now.
- **m10. Appended evidence can fail a whole save.** `p_unsure` (:230) and the confirm (:527, :532) append evidence ids. The column caps `cardinality(evidence_ids) <= 20` (`20261024010100:120`), and a breach fails the whole save with 23514. This is unlikely (a few ids a row); a note only.
- **m11. Two small points, both failing safe:**
  - An `ok` or `unsure` row naming another audit's evidence gets BA005's words "Every gap needs its evidence." (:43-47).
  - The visitor-item lists are written twice, `VISITOR_CHECKS`/`VISITOR_KEYS` (`business-audits.ts:340-341`) and the definer (:500), with no parity test. A drift fails closed: both must pass.

## 1. Every §13 row, as written

| §13 row | Verdict | Where |
|---|---|---|
| Kinds `lack, ok, info, unsure` | OK. The constraint is dropped and added again with the same name; existing rows validate. | migration :25-27 |
| `reader smallint not null default 1 check (1, 2)` | OK | :30 |
| `met_by` null or `'booking'` | OK | :28 |
| Evidence trigger, BA014 | OK. `ok`/`unsure` with no ids gives BA014; `lack` with no ids, or any foreign id, gives BA005. The trigger fires on update of `kind` or `evidence_ids` (`20261024010100:219`), so a kept `unsure` cannot lose its proof (test 4). Definer, `search_path ''`, revoked from every role. | :36-52 |
| `check_save`: `p_unsure` | Dropped and made again; one function left (test 18); service role only (test 19). | :147-149, :273-274 |
| (a) the delete touches automatic rows only | OK: `origin = 'automatic'`. Plus the guard on an open person row of the same key (concern 1). | :192-193, :204-206 |
| (b) `met_by` | OK: `f ->> 'met_by'` | :195, :199 |
| (c) keys, speed only, `reader = 2`, booking-based twins | OK: speed save, `done` and `reader = 2` only; at most 6 entries; keys limited to the three site keys plus the twins; a twin only beside book online; open, automatic `lack` rows only; booking keys under `booking`, twins under `industry` with `met_by` `booking`. Twins move only once book online actually moved in that save (stricter than the spec, and right: a Found or a person's answer is never touched). | :209-238 |
| (d) confirm task once | OK: full, `reader = 2`, any open `unsure`; due now, for `requested_by`, on the deal, with " (optional)"; the test text's not-exists pattern. | :258-269 |
| `private.business_audit_booking_twins()` | OK: immutable, private, revoked from every role. Parity: SQL = the `$booking_twins$` literal (pgTAP 11); literal = fixture and `BOOKING_TWINS` = fixture (unit). | :58-63 |
| The claim gate | OK: `speed` is due only while the audit's `booking` row is not `queued` or `running`. The lost-lease pass runs in an earlier statement, so a booking row just marked `failed` releases speed in the same call. The opt-out skip stays ungated, which is right. Concurrency: a booking row another worker holds shows as `queued` in this snapshot, so speed stays held. | :125-128 |
| The start's `ok` | OK: full audits only (a light audit returns at :408-410); one `person` evidence row with `recorded_by`; `ok`, severity 1, origin `person`, the gap's date format; no Places value (`values` `'[]'`, tests 48, 49). | :423-433 |
| `finding_confirm` grants | OK: revoked from `public, anon, authenticated`; granted to `service_role`; definer, `search_path ''` (tests 52, 53) | :538-539 |
| `client_ids_of` | OK: same as `business_audit_review`. A null client id falls through to `business_audit_open`, which says "Audit not found." | :485-487 |
| Lock order | OK: audit `for share`, then `business_audit_open`, then the finding `for update`. No deadlock with `check_save` (check row, then audit `for update`; it touches findings only after the audit lock) or with the freeze (audit `for update` first). Two confirms share the audit; when a direct twin answer and a book-online answer race, EvalPlanQual re-checks `met_by` = `booking`, so the direct answer wins. That is R2-I2's intent. | :488-493 |
| `business_audit_open`, `reader = 2` | OK | :489-492 |
| Visitor-item rule | OK: `unsure` (any origin), or an automatic `ok` in `booking`, `offers` or `industry`, or keyed `phone_not_on_site` or `no_privacy_policy`, with `p_found = false`; open only | :497-502 |
| 1–300 sentence, note ≤ 300 | OK (but see m4) | :503-508 |
| Storage path in the audit's folder | OK; the table check (`20261024010100:94-96`) also requires `<client>/<audit>/<uuid>.<ext>` | :509-511 |
| `recorded_by`, `met_by = null`, the twin move by basis | OK. Twins move only under `industry`, open, with `met_by` `booking`, keep `met_by`, get the same evidence id and origin `person`. See I2 and m5. | :521-535 |
| BA014 in `CODE_MESSAGES` | OK: right after BA013 (`common.ts:251-252`; unit test) | |
| Generated types | OK. I regenerated them from the reset db into a scratch file: zero diff against the committed file (ignoring CR). The change is `reader`, `met_by`, `p_unsure?` and `business_audit_finding_confirm`. | `database.types.ts` |

## 2. "Copied by script from the newest bodies": diffed

I extracted each re-made function from its newest earlier definition and diffed it against the AU-1 body:

| Function | Newest earlier body | Changes in the AU-1 body |
|---|---|---|
| `business_audit_claim` | `20261026035730_business_audit_light.sql` (no later redefinition) | only the gate's 4 lines; signature, `#variable_conflict`, the lost and opted-out passes, the pick and the grants are the same |
| `business_audit_check_save` | `20261026035730` | 10th argument; the 5 declares; the delete's `not (booking and after_hours_not_answered)` replaced by `origin = 'automatic'`; `met_by` in the insert; the person-key guard; the `p_unsure` block; the confirm-task block; comments. Grants restated for the 10-argument signature. Nothing else. |
| `private.business_audit_start_impl` | `20261026035730` | `create` becomes `create or replace`, plus the listing block. The light return, the "Not on Google" gap, the tasks, the activity and the grants are the same. |
| `private.business_audit_finding_evidence` | `20261024010100_business_audit_tables.sql` | `create or replace` plus the BA014 `if`; the BA005 test and the revoke are the same |

Every function keeps `search_path = ''`, and its definer status is unchanged (`start_impl` stays a non-definer, as before).

**Why the delete change is safe:** the old delete kept only `after_hours_not_answered` under `booking`. Every such row is origin `person`: the 20261026035730 backfill (:47-50) and `findings_replace` both write `person`, and `findings_replace` allows no other person key under `booking` (`v_person_booking`). So the new delete is the same on today's data. The only other worker check that holds person rows is `social` (`social_inactive`): the old code would have dropped those on a social retry, and the new code keeps them. That is §8.1's rule, and a retry before the person's entry is the only way in.

## 3. The TypeScript

**`checks.ts`**
- `DraftFinding.kind` adds `unsure`, and drafts gain `met_by?`.
- `draftAs` gives a lack key's `ok` form (severity 1) or its `unsure` form (the lack's severity), and throws for an information key. OK.

**`load.ts`**
- `itemInput` (:56-70) is the single function both callers use. They read the same columns: `getAudit` takes `result.texting` and `result.profiles` from its row, and `listAudits` reads `texting:result->texting` and `profiles:result->profiles`.
- Findings are sorted by id and tests by `placed_at` (m7).
- The list's embed (`business_audit_tests`, the JSON paths, `walk:report->walk`) resolves on the real PostgREST: I probed it on lane 1's stack and it answered `[]` with no PGRST error.
- `parts` now holds `lack` and `info` only. Before AU-1 no `ok` row could exist (FINDINGS had only lacks and information), so `parts` is unchanged for old data; `found` and `unsure` sit outside it.

**Pack fields and `BOOKING_TWINS`**
- The `name`, `stop` (a literal 1 to 5) and `book_what` fields, and `BOOK_WHAT_DEFAULT`, are all as §9.1 and §9.2 give them.
- `BOOKING_TWINS` is derived from the packs' `met_by`. OK.

**`people.ts` passes**
- Thresholds are today's:
  - a live answer, in hours and after hours (the latter on `booking`, which `findings_replace` allows);
  - a call back within 48 h (`<=`, the same `calledBack` as before);
  - a first text reply within 60 min (an auto-reply counts);
  - at least half the newest reviews replied (`replied < newest × share` is the gap, so the rest is Found);
  - a newest review not older than 90 days;
  - a newest post not older than 30 days.
- The lack conditions are byte-for-byte the old ones; only the else branches are new.
- A Found with no evidence id is dropped. OK.

**`answer-rules.ts` passes**
- Named in at least one answer: Found, with the naming answers' quote rows as proof.
- An FAQ: Found, with the home page as proof.
- The lack path is unchanged. OK.
- `match.ts` itself is untouched.

**`confirm.ts`**
- Pure.
- The path is cut at 100 characters, and no query or fragment is ever named.
- It gives null for code items, unknown keys and another pack's signals.
- Twins come only on book online: book online's Found words on Yes, the twin's own lack words on No. OK.

**`confirmAuditCheck`** (`business-audits.ts:349-382`)
- `begin`: zod first, then `getUser`.
- Then the finding is read through the member's session (RLS), then `openAudit` through RLS.
- It refuses `reader = 1`, a light or closed audit, a non-answerable finding and another audit's screenshot path.
- The page is the finding's first `page` evidence, else the audit's address.
- The sentences are built on the server, and the save goes through `scopedDb` with the service role.
- `admin-client-guard.test.ts` pins that the RLS read comes first, and the storage use stays inside the file's existing service-role allow-list entry. OK.

**`auditPictures`** (`:392-418`)
- zod caps the list at 100 ids, and an empty list makes no call.
- The RLS read comes first: speed screenshots only.
- It keeps the newest per audit and only paths under `${clientId}/${audit_id}/`, which is stricter than §13's `${clientId}/`.
- One `createSignedUrls` call for 600 s. OK.
- A light audit's picture can be signed if its id is passed, but the member can already read that row and sign it through `evidenceFileUrl`, so no access is gained.

## 4. The implementer's concerns 1–6

**1. The guard (`check_save` :204-206). Right and safe; the spec should take it.**
- Without the guard, a booking or industry save after a person's answer adds an automatic row of the same key. Under "Gap if any open Gap" (§9.2), that overturns a Found the person gave. This is the case Review Focus 2 and bar (c) exist for.
- **Safe:** the guard only skips an automatic row when an open **person** row of the same key sits in the same check. Every key that legitimately has several rows is either person-only (test calls, social networks, `after_hours_not_answered`) or automatic-only (`tool_seen`). So it never hides a legitimate automatic row.
- It has no effect on `reader = 1`: the confirm refuses those audits, so no person row exists there on a worker check's key.
- Mutant E1 (guard removed) is killed by test 81.
- **Spec amendment:** one sentence each in §8.1's `origin` bullet and §13 `check_save` (a): "and adds no automatic row of a key that has an open person row in that check".

**2. `AuditListRow.city`, `walkReady`, `walk`: fine.** §11.3 needs them, `load.ts` is lane 1's only, and `walk: unknown` is correct until AU-5 types it.

**3. Severity after "It is not there":** see I2.

**4. The cut note:** see m4.

**5. `toRows` and `met_by`:** see m9 (for AU-2).

**6. "Person and answer checks now store Found rows on every audit": confirmed, bar (a) holds.**

Every reader of `business_audit_findings` I checked reads lacks only, reads by id from a lacks-only source, or reads `parts`, which is lacks and information only.

*SQL readers:*
- contract v1 `business_audit_findings_for_company` (`20261024225552:35`, `kind = 'lack'`);
- contract v2 `private.business_audit_findings_v2` and `_for_worker` (`20261026035730:571`, `kind = 'lack'`), with all its callers: `outreach_gate:303`, `outreach_deliverability:1242`, `review_screens:708`, `outreach_replies:826`, `outreach_answers:447`, `outreach_send_later:390`, `health_privacy:825`, `receptionist_texts:283`;
- `business_audit_review` (`20261105150100:147-152`: BA005 and the gap count, lacks);
- `outreach_results_health:83` (finding ids taken from sent emails' facts, which come from v2);
- `outbound_pipeline:309` (lead signal id check; no caller passes a non-v2 id);
- `check_save`'s dismissed-twin check and `findings_replace`'s delete (writers).

*TS readers:*
- `load.ts` `listAudits` (gaps, `lack`) and `getAudit` (`parts`: `lack` and `info`);
- `report.ts:125-126`, which builds `lacks`, `needs`, `gains` and `evidence_page` from `parts`' lacks, and `save` from `tool_seen`;
- `freezeAuditReport` (`getAudit` → `buildAuditReport` → `business_audit_review`);
- the work view `[auditId]/page.tsx:145-156` (`parts`, `dismissed`);
- the print route (the frozen report);
- `for-proposal.ts:116-121` (the frozen report and `tool_seen`);
- `audit-section.tsx:43` (`lack`);
- `outreach/screens.ts:225-226` (`.eq("kind", "lack")`);
- `outreach/preview.ts:103` (`lack`);
- `outreach/fact-sheet.ts` (v2).

The demo seed gains `ok` rows with evidence. Its page and report are unchanged (the demo-data tests pass).

## 5. The edits to existing tests: each one follows from the spec

| Edit | Judgement |
|---|---|
| `business_audit_worker`: the 10-argument grant list | A direct consequence of the new signature. |
| `business_audit_worker`: the opt-out claim moved from `speed` to `answers` | `speed` is now gated by the booking rows the earlier claims hold, so `array['speed']` would return nothing. The assertion that matters, that an opted-out audit's claimed checks are skipped while the other audit's are returned, is kept on an ungated key. The opted-out pass itself is unchanged and still ungated. Not weakened. |
| `business_audit_light`: "7 checks" becomes "6, then 1" | The gate. The test now also saves the 6 and claims again, which is more coverage. |
| `business_audit_functions`: the members-only list excludes `business_audit_finding_confirm` | That definer is service role only by §13. The new file pins its grants and that it is a definer with an empty `search_path` (tests 52, 53). |
| `audit-worker.test.ts`: the worker runs again; 8+1, 6+1 | Follows §7.1. The redirect and robots-503 cases now assert more: the site checks `failed` after two tries, and speed's own `queued:<code>`. robots-503 changes the address list to a set because robots.txt is now read on each run; the point, that no page is fetched, still holds. |
| `audit-answers.test.ts`: Found | Stronger: "no `not_named_in_answers`" becomes exactly one `ok` row with 3 quote rows. |
| `load.test.ts`: the first list test changes `toEqual` to `toMatchObject` | Needed for the new fields; the new tests pin those fields. |
| `people.test.ts`, `match.test.ts`: `lacks(...)` and `.filter(lack)` | The old "no gap" assertions are kept as "no lack", and each new Found is pinned with its exact row. |

## 6. Tests

**Coverage against §16 (AU-1) and Review Focus 2.** Every case is present except:
- Yes on book online moving its twins (I1);
- the confirm task's `unsure` condition (m1);
- the note and twin-sentence bounds (m3);
- the dismissed-twin and check-scope details (m2).

Review Focus 2 is tests 77-81: a speed retry and a booking re-save after confirms. The person's Found keeps its words, origin `person` and `met_by` null; the person's gaps and the moved twin stay; and no automatic row of that key is added.

**Runs (lane 1 stack, after one `supabase db reset`):**

| Run | Result |
|---|---|
| pgTAP `business_audit_three_states.test.sql` alone | 90/90 pass |
| pgTAP, the three edited files (`business_audit_worker`, `business_audit_light`, `business_audit_functions`) | 134 tests, all pass |
| `tests/unit/business-audit/load.test.ts` alone | 10/10 pass |
| `tests/unit/business-audit/confirm.test.ts` alone | 6/6 pass |
| `tests/unit/business-audit/booking-twins.test.ts` alone | 2/2 pass |
| `tests/unit/actions/business-audits.test.ts` alone | 44/44 pass |
| `gen types` against the reset db | 0-line diff with the committed file |
| PostgREST probe of `listAudits`' select | resolves, no error |

**The implementer's 8 mutants: real; each reproduced with the same tests killing it.**

Each was run inside a copy of the pgTAP file's transaction (rolled back). Afterwards I checked that the db's function bodies are unchanged.

| Mutant | Killed by |
|---|---|
| M1 claim gate removed | 46, 47 |
| M2 origin-only delete removed | 14, 79, 80 |
| M3 `p_unsure` `reader = 2` | 38 |
| M4 confirm task `reader = 2` | 40 |
| M5 `finding_confirm` `reader = 2` | 58 |
| M6 `finding_confirm` moves every twin | 84, 88 |
| M7 `p_unsure` moves every twin | 26 |
| M8 `met_by` kept on a direct answer | 86, 88 |

**My own 20 mutants on the riskiest lines: 13 killed, 7 survived.**

| Mutant | Result |
|---|---|
| E1 `check_save` person-key guard removed | killed (81) |
| E2 "It is not there" on a person's Found | killed (59) |
| E3 "It is not there" on any item, code items included | killed (61) |
| **E4 Yes on book online leaves its twins** | **survived (I1)** |
| E5 the confirm's twin move ignores `open` | survived (m2) |
| E6 the confirm's twin move ignores `industry` | survived (m2) |
| E7 a `running` booking row no longer holds speed | killed (46, 47) |
| E8 `p_unsure` moves any automatic kind | killed (44) |
| E9 `p_unsure` moves twins without book online | killed (44) |
| E10 Yes keeps the `unsure` severity | killed (69) |
| E11 BA014 for `ok` only | killed (3, 4) |
| E12 no 1–300 sentence check | killed (64, by the column check's errcode) |
| E13 no storage-path check | killed (65, by the table check's errcode; the table check is the real guard) |
| E14 twins accepted on any key | killed (67-70, 80) |
| E15 a dismissed finding answered | killed (62) |
| **E16 confirm task with no `unsure` row** | **survived (m1)** |
| E17 twin sentence bounds unchecked | survived (m3) |
| E18 a note over 300 accepted | survived (m3) |
| E19 `p_unsure` twin outside `industry` | survived (m2) |
| E20 `p_unsure` booking key outside `booking` | survived (m2) |

I reasoned about the TS mutants rather than running them, to keep the worktree read-only:
- the `auditPictures` prefix filter would be killed by the `8/42/…` row in `business-audits.test.ts`;
- dropping the `itemInput` sort would be killed by the reversed findings in `load.test.ts`;
- moving the RLS read after the definer call would be caught by `admin-client-guard.test.ts`'s `before(...)` checks.

**Not run:** e2e; the whole pgTAP, unit and integration suites (the implementer ran them under the lock; I ran single files only).

## Verdict

**Approved after fixes.**
- **Before merge:** add I1's pgTAP case. m1–m3 are three or four lines each and are worth adding in the same pass.
- **For the controller:**
  - rule on I2 (keep the lack's severity on `ok` rows, my pick, or add `p_severity`), at the latest before AU-5;
  - take concern 1's guard into §8.1 and §13;
  - carry m8 into AU-5's brief and m9 into AU-2's.
- Everything else may wait.

---

# Re-check 1: fix round 1 (EN628, amended), 787d1d23..4a95eeb7

**Verdict: Approved.** 0 Critical, 0 Important, 2 Minor. Neither Minor blocks the merge gate.

**What I re-checked:** the report's "Fix round 1" section, `task-au-1-package-fix-1.diff`, EN628 in progress.md, and the spec's Revision 4.1 note. The backup `origin/feat/lane1-au-1` is at 4a95eeb7.

**What I did:**
- reset lane 1's db once so the edited migration applies from scratch;
- ran on lane 1's stack only;
- did not take the lock;
- made no commits and sent no messages;
- deleted my scratch probes.

## Findings

### Critical

None.

### Important

None.

### Minor

- **r1. The spec's guard wording is broader than the code.**
  - The Revision 4.1 note says no automatic finding goes in "beside an open `origin = 'person'` row of the same key **in the same audit**".
  - The code matches the key **in the same check** (migration :208-210, `p.check_key = v_check.check_key`), as its comment says.
  - The two are equal today: every lack key lives under one check (`FINDINGS[key].check`, and pack signals under `industry`).
  - Fix: let the spec say "in the same check", so a later key stored under two checks does not split them silently.
- **r2. For AU-2's brief.** The I2 rule says every `ok` row keeps its lack's severity. `draftAs` covers only `FindingKey`s; pack signals (twins included) are not in `FINDINGS`. So AU-2's site rules must give a signal's Found its signal's own `severity` (`industries.ts` `signalSchema.severity`), or a twin's "It is not there" ranks wrongly again. Nothing in AU-1 writes a signal Found, so this is a carry, not a defect.

## (1) I1 and I2 are closed

**I1**
- New `k4` case (test :366-384).
- Yes on book online that is still to check:
  - book online becomes `ok:person:-:open` at severity 3;
  - the booking-based `unsure` twin becomes `ok:person:booking:open` at severity 3, with the server's sentence and the same new evidence id;
  - the twin found by its own words keeps its kind, origin and sentence.
- My mutant E4 (`if v_f.key = 'no_online_booking' and not p_found then`, migration :532) is now **killed by test 96**.

**I2: every `ok` path keeps its lack's severity**

| Path | Change |
|---|---|
| `draftAs` | `checks.ts:142`: `severity: def.severity` |
| The person checks | `people.ts:84`: `severity: def.severity` for `ok` |
| The answer and FAQ Founds | they go through `draftAs`, now at 2 |
| The start's Found | migration :434: severity **2**, `profile_not_found`'s registry severity, the same as the "Not on Google" gap at :423 |
| The confirm function | :529-535 no longer sets `severity`, so Yes, No and "It is not there" keep the stored value, and so do twins |

No other `ok` writer exists in `src`, `scripts` or the migrations: I searched them.

**A "not there" gap now ranks like its lack.** Test 84 pins book online and its twin at 3 after "It is not there". `report.ts:126` sorts `allLacks` by the stored `severity`, and contract v2 orders by `n.severity desc` (`20261026035730:581`); both read the stored severity, so the stored 3 carries through.

**Mutants on the I2 lines, all killed:**
- N3: "It is not there" ranks the gap 1; killed by 84 and 91.
- N4: a moved twin ranks 1 on No; killed by 84.
- N5: the start's Found ranks 1; killed by 52.

**`reader = 1` is unaffected.** Nothing reads an `ok` row's severity on today's page, report or contracts. `getAudit` orders by severity and then id before `byCheck` filters by kind, so `parts`' lack and information rows keep their relative order.

## (2) The Minors

**Done, each with a pinning test:**

| Minor | Fix | Pinned by |
|---|---|---|
| m1 | no confirm task when nothing is still to check | test 19; E16 now killed |
| m2 | a dismissed twin is never moved, by `p_unsure` (`u2`) and by an answer (`k2`) | tests 47-48 and 93; E5 now killed by 93 |
| m3 | a twin's sentence is 1 to 300 characters | tests 72, 73; E17 now killed |
| m4 | the note is capped at 268 | see (3) |
| m7 | tests tied on `placed_at` are ordered by id | `load.ts:66`, and `listAudits` now selects the tests' `id` (:85); a unit test with tied rows in reversed order |
| m11 | BA014's words for foreign proof on an `ok` or `unsure` row | test 13; my mutant N1 killed |
| m11 | the visitor lists are written once, in `confirm.ts:23-25`, and imported by the action | a unit parity test that reads the definer's two literals from the migration |

**Left as they are, each with an acceptable reason:**
- **m5:** `confirmSentences` names every twin of the audit's pack, and twin rows exist only for that pack. Fail-closed checking fits AU-2, when twin rows first appear.
- **m6:** the task's "once" key is the test text's inherited pattern; keying it by the audit needs a schema change.
- **m10:** a few evidence ids per row against a cap of 20.
- **E6, E19, E20:** each key lives under one check. They still survive, as expected.
- **m8:** goes to AU-5's brief, as EN628 rules.
- **m9:** goes to AU-2's brief, as EN628 rules.

The diff goes no further than the named items: 13 files, all traceable to I1, I2, m1-m4, m7 or m11.

## (3) The 268-character note cap

- **zod:** `blankText(268)` (`business-audits.ts:337`). It trims, then checks the length, and its error reads "Use 268 characters or fewer".
- **Definer:** :512-514 checks the trimmed note for more than 268 characters and raises 22023 "Keep the note to 268 characters." Test 74 refuses 269 with that message; the unit test keeps a 268-character note whole.
- **The fixed words fit:**
  - "A person checked the page: yes. " is 32 characters (measured), so the longest note is 32 + 268 = 300;
  - the "no." form is 31 + 268 = 299;
  - so dropping the `left(…, 300)` cut (:526-527) is safe, and the evidence column's `char_length(note) <= 300` check still backs it.
- **No gap between the two checks:** zod counts UTF-16 units and Postgres counts code points, which are never more than the units. So any note zod accepts, the definer accepts.
- **Mutant E18** (limit 300 again) is now killed by test 74.

## (4) No new problem against the bar from the in-place edit

I diffed the edited migration's functions against round 0's (787d1d23):

| Function | Change in the edit |
|---|---|
| `business_audit_finding_evidence` | `v_foreign` is computed once. An `ok` or `unsure` row raises BA014 when its proof is empty or foreign; a `lack` raises BA005 when empty, and a `lack` or information row raises BA005 when its proof is foreign, as before. |
| `business_audit_start_impl` | the Found's severity becomes 2 |
| `business_audit_finding_confirm` | the note limit becomes 268; the `left(…, 300)` cut goes; no `severity` is set in either update; comments |

These did not change: `business_audit_claim`, `business_audit_check_save`, `business_audit_booking_twins`, the columns, every grant and revoke, every `search_path = ''`, and definer status.

| Bar | Holds because |
|---|---|
| (a) | `ok` severities are read nowhere today. The trigger change only changes the words for an already refused `ok` or `unsure` row; `lack` and information rows behave the same. My mutant N2 (BA005 ignores foreign proof on a lack) survives the three-states file but is killed by the existing `business_audits.test.sql` (tests 2, 3, 14). |
| (b) | no access change |
| (c) | `check_save` is untouched, and the confirm function no longer writes `severity` |
| (d) | stricter: foreign proof now fails an `ok` or `unsure` row under BA014 |

**Signatures unchanged:** generated types from the reset db show a 0-line diff against the committed file.

## (5) The mutants are real

**My round-0 survivors, rerun on the new bodies:**

| Mutant | Result |
|---|---|
| E4 Yes on book online leaves its twins | killed (96) |
| E5 the confirm's twin move ignores `open` | killed (93) |
| E16 confirm task with no `unsure` row | killed (19) |
| E17 twin sentence bounds unchecked | killed (72, 73) |
| E18 a note over 268 accepted | killed (74) |
| E6, E19, E20 (check scope) | still survive, as accepted |

**New mutants on the fix lines:** N1 killed (13), N2 killed (`business_audits.test.sql` 2, 3, 14), N3 killed (84, 91), N4 killed (84), N5 killed (52).

**The implementer's mutants:**
- I re-ran F1 (my E4) and F5, F6, F8 and F9 as my E16, E5, E17 and E18 above, with the same tests killing them; F4 and F10 overlap my N5 and N1. All killed.
- I did not rerun the TS mutants T1-T5. They would edit tracked source, and this review stays read-only. The unit tests they rely on are the ones above.

## Runs (lane 1, after the reset)

| Run | Result |
|---|---|
| pgTAP `business_audit_three_states.test.sql` | 103/103 pass |
| pgTAP, all 11 `business_audit*` files | 472 tests, all pass |
| `checks.test.ts` | 8/8 pass |
| `confirm.test.ts` | 7/7 pass |
| `load.test.ts` | 11/11 pass |
| `people.test.ts` | 15/15 pass |
| `match.test.ts` | 12/12 pass |
| `booking-twins.test.ts` | 2/2 pass |
| `actions/business-audits.test.ts` | 45/45 pass |
| `admin-client-guard.test.ts` | 32/32 pass |
| `scripts/demo-data.test.ts` | 121/121 pass |
| `gen types` | 0-line diff |

Each unit file was run alone. Not run: e2e, the whole unit suite and the integration files (the implementer ran them under the lock).

## Verdict

**Approved.** AU-1 may go to its merge gate.
- **r1:** a spec-wording fix for the controller.
- **r2:** joins m5 and m9 in AU-2's brief.
