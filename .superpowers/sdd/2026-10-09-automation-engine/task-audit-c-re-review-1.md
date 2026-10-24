### Audit tool, Batch C: re-review 1 (fix round 1)

**Scope.** I read the "Fix round 1" section of task-audit-c-report.md, ruling EN397, and task-audit-c-fix-package.diff (dbe73abe..5f4528e1, 14 commits). I checked them against task-audit-c-review.md (I1–I3, M1–M13) and EN396 (4) and (7). Lane 2 is unchanged: it is still on feat/lane2-audit-c at 5f4528e1, and nothing was written there.

**Verdict: Needs fixes. 0 Critical, 1 Important (R-I1, a regression the fix round introduced), 4 Minor.**

## 1. Spec Compliance: ✅

The three Important findings of the review are fixed:
- I1 (EN396 (4));
- I2 (EN396 (7) and spec §6);
- I3.

Each has a test that fails without its fix. M1–M13 are fixed; C194 (the logo) stays with Renan, as EN396 (1) and EN397 allow.

⚠️ **Not verified by me:**
- typecheck, lint, gen:types and the e2e spec. I relied on the implementer's runs: two runs of 11/11 under the lock.
- staging data for the new place-ID check. There is no linked access. Section 3 explains why no stored row should fail.

**What I ran, all on 563xx and lane 2 only:**
- focused unit tests: 38 files, 582/582;
- pgTAP business_audit_usage and _functions: 80/80;
- integration audit-answers, audit-worker and audit-google: 21/21;
- 9 mutants through the scratchpad vitest config (the worktree is never touched);
- one writing SQL probe through psql, inside an explicit `begin … rollback` that also raises at its end. I parse-checked it first with a run that raises before doing anything.

## 2. Fixes checked

**I1: dates in the account's time zone. Fixed.**
- **The worker** reads the time zones in one service-role read, `clients.select("id, timezone").in("id", ids)`. `ids` holds only the clients just claimed. The read is pinned in `AUDIT_WORKER_DIRECT_CALLS` as `from clients`.
- **Each sentence** gets `zoneOf(c.client_id)`: the answer sentence, the FAQ gap, the site rules, the speed findings and the certificate sentence. No zone crosses to another client.
- **The report** takes `checked_on` with `localDate` in the account's zone, gives its source dates as words in that zone, and gives catalog dates as words.
- **Tests:**
  - zones.test pins the four pure functions at 02:00Z, which is still the previous day in Chicago;
  - report.test pins `checked_on` and the source dates;
  - the integration test picks a zone whose day differs from UTC's at the moment it runs (Kiritimati or GMT+12), so a UTC date fails it at any hour.
- **The printed page** (design/built/audit-c/report-letter.png) shows only word dates in the account's day.

**I2: savings units. Fixed.**
- `save_total` adds only flat prices, or holds one per-seat price; otherwise it is null.
- The price cell prints `price_label`: the unit, the billing, the basis words and the check date.
- The glance says "per seat" when the counted price is per seat.
- `auditFactsCheck` refuses a total over mixed units and a total that is not the sum of the counted prices.
- My mutant "units ignored" was killed. The e2e has a priced HubSpot row showing "per seat".

**I3: gain sources and the Assumption label. Fixed.**
- A gain cites the sources of its sourced factors, and only those. The orphan Zenoti line is gone from Sources.
- A factor whose source EN374 drops makes its gain an Assumption, hidden until the reviewer shows it.
- The headline reads "(estimate, assumption)" when its gain is one.
- `auditFactsCheck` refuses an Estimate that cites nothing, and a source number out of range.
- My mutants "drop ignored" and "no-source check removed" were both killed.

**Minor findings: all fixed.**
- **M1:** only `end_turn` with non-empty text counts as an answer. A refusal, a cut-off or paused turn, an empty answer or blank text is AI_NO_ANSWER, and its spend is kept. Five cases are pinned.
- **M2:** each request's timeout comes from the time the worker has left. AI_NO_TIME is raised when less than 10 s is left, and nothing is asked.
- **M3:** `AnswerError` carries the model that answered, including after a fall back to Sonnet.
- **M4:** `liveMissing` explains the missing live part to staff, as `data-print-hide` with `role="status"`.
- **M5:** the place ID is checked in three places: a zod regex, a table check, and the existing `placeLive` guard, now pinned by google.test.
- **M7.** Its tests passed against the existing code, which is expected, because M7 was a test gap and not a bug. They are real: I killed both mutants myself.
  - **Mutant G**, `evidencePath` taking any client (`^[0-9]+/`), fails the new "8/41" case.
  - **Removing `openAudit`** from `beginEvidenceUpload` fails the upload test.
  - **Correction to my first review:** my G mutant there was malformed. In the template literal, `^\d+/` became `^d+/`. The conclusion still held: the old test had only the wrong-audit case, which a correct G mutant passes.
- **M8 and M9:** mutants H (the headline as a sum) and J (the 48-hour window ignored) are now killed. I ran both.
- **M10:** `paperCut` keeps a closing "on Oct 24, 2026." or "(read …)." whole; the built page shows it on L4.
- **M11:** the scroll box is `role="region"`, `aria-label="Tools and prices"`, `tabIndex={0}`. The e2e runs axe at 390 px with a priced row.
- **M12:** the e2e checks `/report` is a 404 for staff of the agency who are not assigned to the account.
- **M13:** the comment is fixed.

**Migration `20261024192104_business_audit_place_id_check`.**
- The check is `place_id is null or (place_id ~ '^[A-Za-z0-9_-]+$' and char_length(place_id) <= 300)`. Length is checked apart because a Postgres regex repeat stops at 255.
- It is present in the lane 2 DB, which holds 0 audits.
- Stored data cannot fail it: before Batch C no form sent a place ID (Task 8 had no place step). Only a direct RPC call could have stored one.
- Before the staging push, one select is cheap insurance: `select count(*) from business_audits where place_id is not null and place_id !~ '^[A-Za-z0-9_-]+$'`.

**Migration `20261024192246_business_audit_person_finding_checks`.**
- Re-created from the newest body (20261024155425); the diff is only the M6 lines.
- It stays service role only, with grants restated, one signature, and `search_path=""`.
- The findings_replace part is correct, but it causes the regression below.

## 3. Issues

### Critical
None.

### Important

**R-I1 (regression from M6): the worker's booking save now deletes a person's after-hours gap.**
- **Cause:** M6 stores `after_hours_not_answered` under `check_key = 'booking'`. When the worker saves its booking check as done, `business_audit_check_save` deletes every open finding of that check (`20261024010300_business_audit_worker.sql:103-104`), and that now includes the person's gap.
- **Proof, by probe** (psql on lane 2's DB, `begin … rollback`, ended by a raise):
  - a person's after-hours gap is written through `business_audit_findings_replace('response', …)`;
  - then the worker's `business_audit_check_save` runs for the booking check (done, no findings);
  - result: `before_worker_save=1 after_worker_save=0`.
  - The script is at `C:\Users\Renan\AppData\Local\Temp\claude\C--Users-Renan--claude-spares-spare-GrgiN1\c779e422-3cb0-4a44-bf97-bd5ab7386f82\scratchpad\probe_m6.sql`.
- **When it happens:** the person checks show while automated checks still wait or run. So the gap is lost whenever a test call is logged before the booking check saves:
  - the worker is behind (2 audits a run, or the cron is late);
  - the booking check failed once and was requeued;
  - an audit started after hours is called at once.
- **Why it matters:** the gap is severity 4, the person is not told, and the report omits it. Before M6 the gap lived under `response`, where the worker never deletes.
- **Fix:** a new migration re-creating `business_audit_check_save` from its newest body (20261024010300).
  - Its delete keeps the person-made booking gap: `and f.key <> all (array['after_hours_not_answered'])`, the same list as `v_person_booking`.
  - Restate the grants.
  - Add a pgTAP pin that replays the probe: the gap survives the worker's booking save.
- **Alternative:** store the gap under `response` again, and group and order it by `FINDINGS[key].check` in `load.ts`/`report.ts`.

### Minor

- **R-M1, `report.ts` `sameUnit` and `audit-report.tsx:119`. Units are split only by `per_user`.**
  - "per location" and "per sub-account (location)" rows count as flat, so a future verified per-location price would be added to flat ones. Today none can be counted: the HighLevel per-location rows lose their sources (EN374), and Birdeye's are third-party figures.
  - The glance's "priced per seat and per plan" is untrue when the two counted tools are both per seat.
  - **Fix:** treat any per-unit price as its own unit (seat, user, location). Word the glance plainly: "priced in different units: see What you could save".
- **R-M2, `server.ts`, the zone read. A failed read leaves the claimed checks stuck.**
  - On an error it throws after the claims, so the claimed checks sit locked until the next claim marks them CHECK_LOST. That is a final failure, with no requeue.
  - **Fix:** on that error, save the claimed checks as `failed("DB_<code>")` so `check_save` requeues them once, rather than throwing.
- **R-M3, `report.ts`, the save price citation. An unverified price is cited as if verified.**
  - A price whose catalog basis is not verified (T, VS or unverified) is still `kind: "sourced"` and cites the vendor page: "$20 [5]" for HubSpot Starter, whose own label says "not verified on the vendor page".
  - The basis words are printed, so the reader is told. But the citation points to a page our catalog says does not confirm the number. This is not new in the fix round.
  - **Fix:** cite only `isProposalSource` rows; label the rest by their basis words, without a source number.
- **R-M4, `answers.ts:299,306`. Nit: the first question's timeout is tight.** It is `floor(min(60 s, time left) / 2)`, so 30 s even with 80 s left. A client-side timeout may leave spend at Anthropic that we never count. `min(60 s, time left / 2)` gives 40 s at no risk to the route.

## 4. Assessment

**Task quality:** Needs fixes

**Reasoning:** Every finding of the review is fixed and pinned by tests that fail without the fix. Every figure and date on the printed report is now true, labelled and sourced. One fix (M6) opened a silent loss of a severity-4 person gap when the worker saves the booking check after the call is logged, which a rolled-back probe confirms. One small migration and a pgTAP pin close it.
