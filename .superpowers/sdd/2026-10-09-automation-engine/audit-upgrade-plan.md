# Audit upgrade Implementation Plan (AU-1 to AU-7)

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan
> task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the business audit stops reporting false gaps and false passes on sites built with GHL, Wix, Squarespace and the like, and its
screens become the walk-through Renan picked (look C).

**Architecture:**
- Three states per item, stored as the finding's `kind`: `ok` is Found, `lack` is Gap, the new `unsure` is still to check. They sit on
  the existing check keys, with a `reader` version on each audit, so old audits keep today's page.
- Lane 1 builds the data shape, the reading rules and the speed test's request lists. Lane 2 builds the work view, the report cover, the
  show view, the list and the demo.
- AU-7 switches new audits to the walk-through last.

**Tech Stack:** Next.js 16 (App Router; read `node_modules/next/dist/docs/` first, AGENTS.md), Supabase Postgres with pgTAP, parse5,
Vitest, Playwright with axe.

**Spec:** `LEDGER\audit-upgrade-spec.md` revision 4 (approved by Renan 2026-11-06). The spec decides; this plan sets the order, the
interfaces between tasks, the failing-first tests and the gates. Each implementer reads its task here, the spec sections it names and §15
(words). Research: `LEDGER\audit-accuracy-research.md`. Mockup: `LEDGER\design\mock-audit-c.html`.

## Global Constraints

- The file split in spec §18 holds: no file in both lanes, except the two named one-time exceptions (AU-1's edits to lane 2 files
  before lane 2 starts; AU-7's edit of AU-1's "default is 1" pgTAP case).
- One migration in AU-1, `npx supabase migration new business_audit_three_states`, sorting after the newest on feat. It is never edited
  after commit. Definers use `search_path = ''` and explicit grants. AU-7 adds a one-line migration of its own.
- `reader` keeps default 1 until AU-7. Every `reader = 1` audit keeps today's page, so feat stays releasable between tasks.
- Spec §3 rules 1, 4, 5, 6, 7 and 8 bind. Text a prospect reads never names AI, a tool or a vendor; every number is a fact or labelled;
  no promises; fixed sentences only.
- §7: Google Places values are never stored. Live Google data shows on screen only, never in print or a frozen report.
- The reader's SSRF guard and robots rules are unchanged. Inline script text is read as text, never run.
- The one prospect-facing word for waiting items: "Still to check". The tile rule: Strong 0 gaps, Needs work 1, Has gaps 2 or more; a
  stop with nothing answered reads "Still to check".
- "Show to prospect" opens only once the report is frozen. The cover keeps a "What fixes it" line under each top gap and one "What you
  could save" line.
- WCAG 2.2 AA; 390 px with no overflow; the cover is one US Letter page and two pages in all.
- No real site's HTML in the repo. Fixtures are synthetic.
- The SDD extras apply to every dispatch:
  - lock EN493;
  - EN525 on any open failure;
  - never `git add -A`;
  - never stage `.superpowers/`, supabase/config.toml or a line-endings-only `database.types.ts`;
  - never read .env.local, .demo/login.md or client-audits/;
  - commit with `git commit -F`, ending with the Co-Authored-By line;
  - push only the task's own backup branch.

## Review Focus

1. **A page with two forms** (a newsletter box in the footer and a real contact form in the body). The real one counts; the newsletter
   never does. Test in AU-2: `parse` fixture `two-forms-footer-newsletter.html`, giving contact found, quoting the body form.
2. **A finding answered by a person, then the audit's checks run again** (a retry of `speed`). The person's answer is never overwritten
   or deleted. Test in AU-1 (pgTAP): `check_save` after a confirm keeps the `origin = 'person'` row and its `met_by` null.
3. **A frozen report opened after a later edit of the pack's words or prices.** The cover reads `report.walk` as frozen, never live
   pack data. Test in AU-5: change a pack fixture after freezing; the cover is unchanged.
4. **Staff not assigned to the client open the show view's URL.** They get a 404, the same as for the work view. Test in AU-6: e2e as a
   second, unassigned staff member.
5. **A site whose home page answers but whose contact page is closed by robots.txt.** The speed test never sends that page to Google,
   and its item reads "Still to check", not Gap. Test in AU-3: integration, with the robots mock closing `/contact`.

---

### Task AU-1: Data and three states (lane 1, M, re-review yes)

**Files:** spec §18 lane 1 list for AU-1 (the migration, `checks.ts`, `load.ts`, `industries.ts`, `people.ts`, `answer-rules.ts`,
`confirm.ts`, `src/lib/actions/business-audits.ts`, `common.ts`, `database.types.ts`, pgTAP
`supabase/tests/business_audit_three_states.test.sql`, unit tests, `tests/fixtures/business-audit/booking-twins.json`), plus the named
one-time edits to lane 2 files (§18).

**Interfaces:**
- **Produces, SQL:**
  - kinds `lack | ok | info | unsure`;
  - `business_audits.reader smallint` (1 or 2, default 1);
  - `business_audit_findings.met_by` (null or 'booking');
  - `public.business_audit_check_save(..., p_unsure jsonb default '[]')`;
  - `public.business_audit_finding_confirm(p_client_id bigint, p_audit_id bigint, p_finding_id bigint, p_found boolean, p_sentence text, p_twins jsonb, p_user_id uuid, p_note text, p_storage_path text) returns void`;
  - `private.business_audit_booking_twins()`;
  - BA014 "Every check needs its proof.".
- **Produces, TS:**
  - `DraftFinding["kind"]` with `ok` and `unsure`, and `met_by` on a draft;
  - `AuditItemInput`, filled by both `getAudit` and `listAudits`;
  - `AuditDetail.found`, `unsure`, `picture`, `walkReady`, `builder`, `requestPages` and `items`;
  - the pack fields `stop`, `name` and `book_what`;
  - `BOOKING_TWINS`;
  - the action `confirmAuditCheck`;
  - the action `auditPictures({ clientId, auditIds })`, at most 100 ids, signed for 600 s;
  - the pure `confirm.ts` answer sentences.

- [ ] Before dispatch, the controller checks that no task in flight edits `business_audit_check_save`, `business_audit_claim` or
  `business_audit_start_impl`.
- [ ] Write the failing tests first.
  - **pgTAP, every AU-1 case in spec §16:**
    - `unsure` is allowed; BA014 is raised for `ok` or `unsure` without evidence; `reader` defaults to 1; `met_by` takes null or
      'booking' only; the twins function equals the fixture;
    - `check_save` keeps person rows; `p_unsure` is limited by key, by origin, to a speed save, to `reader = 2` and to booking-based
      twins;
    - the confirm task is made only on a `reader = 2` audit, and only once; the claim gate works for each booking status;
    - the start makes an `ok` for a chosen listing;
    - `finding_confirm`: its grants and 42501; it refuses a closed, light or `reader = 1` audit and an answered finding, and allows "It
      is not there" only on a visitor item; twins move by their basis; a direct answer clears `met_by`; contracts v1 and v2 still
      return lacks only;
    - plus Review Focus 2.
  - **Unit:** `load` fills the same `AuditItemInput` for `getAudit` and `listAudits`; the `people`, `answer-rules` and `confirm` passes
    at and around their thresholds; the parity between `BOOKING_TWINS` and the fixture.
- [ ] Run them and see each one fail for the right reason. Record the counts.
- [ ] Write the migration and the TS to spec §8 and §13. Regenerate the types (`npm run gen:types`; only this migration's change).
- [ ] Make the one-time lane 2 edits: `demo-data.ts:1777` kind type, the five typed fixtures, and `demo-data.test.ts:1017` made unique
  per key and kind.
- [ ] Run the tests green: test:db for the new file, the whole unit suite once under the lock, typecheck and lint.
- [ ] Mutants, each killed:
  - the claim gate;
  - the origin-only delete;
  - the `reader = 2` gates;
  - the twin move by basis;
  - clearing `met_by` on a direct answer.
- [ ] Commit, push `origin/feat/lane1-au-1`, write `LEDGER\task-au-1-report.md`, then a review and a merge gate.

### Task AU-2: Smarter reading (lane 1, L, re-review yes)

**Files:** `parse.ts`, `fingerprints.ts`, `site-rules.ts`, `server.ts` (the `reader` read only), `tests/fixtures/business-audit/**`,
`scripts/audit-accuracy.ts`, and their unit tests. Spec §5, §6, §7.1, §12.

**Interfaces:**
- **Consumes:** AU-1's kinds, `met_by`, `reader` and `BOOKING_TWINS`.
- **Produces:**
  - `detect` with its signature unchanged, and `detectRequests(requests)` beside it;
  - `SiteInput.reader?: 1 | 2` (default 1);
  - the booking row result `{ texting, builder: { key, label, url } | null, request_pages: string[] }`;
  - the fingerprint shape with host-plus-path `url_patterns`, more than one kind, and a source of `vendor` with url or `observed`
    citing RS, where maybe entries have `tool: null`.

- [ ] Write the failing tests, from spec §16 for `parse`, `fingerprints` and `site-rules`:
  - every §12.2 fixture and every form-rule case;
  - sign-up decided by wording, only with no phone or message field;
  - code hits matched past the 200th URL; the caps; a 1 MB script read within a linear bound;
  - RS's 9 false-gap shapes give no Gap; the 3 form false-pass shapes and the 2 "members" shapes give no Found;
  - the maybe rule: `unsure` on `reader: 2`, today's `lack` on `reader: 1` or none;
  - plus Review Focus 1.
- [ ] Run them and see them fail.
- [ ] Implement to spec §5 and §6.
- [ ] Run the tests green: the unit suite under the lock, typecheck and lint.
- [ ] Run `scripts/audit-accuracy.ts` on `Worktrees\audit-research\` with `truth-overrides.json`. The required result is **0 false gaps
  and 0 false passes** on the 10 lack kinds; give the still-to-check count. Paste the output into the report.
- [ ] Mutants, each killed: the form rule, the sign-up wording and its phone-or-message limit, the downgrade's key list, the maybe rule
  on `reader = 1`.
- [ ] Commit, push `origin/feat/lane1-au-2`, write the report, then a review and a merge gate.

### Task AU-3: The speed test's requests (lane 1, M, re-review yes)

**Files:** `speed.ts`, `server.ts`, `tests/integration/audit-worker.test.ts`, `audit-answers.test.ts`, `audit-google.test.ts`, and
their unit tests. Spec §7.

**Interfaces:**
- **Consumes:** AU-1's `p_unsure` and AU-2's `detectRequests`, `request_pages` and fingerprints.
- **Produces:** the speed row result, with today's values plus `request_paths` and
  `pages: [{ url, outcome: "done" | "timeout" | "robots" | "failed", hosts, paths }]`.

- [ ] Write the failing tests.
  - **Integration, with mock Google:**
    - the speed check is claimed only after the booking row;
    - no second home read;
    - page runs on the contact and booking pages;
    - a robots-closed page is never sent to Google (Review Focus 5);
    - a host seen only in the requests turns a gap and its twin into still to check;
    - no Places value is stored; no query string is stored.
  - **Unit:** `request_paths` only for `url_patterns` matches; the page-run outcomes; the time guard within 45 s per check; a partial
    home read still runs.
- [ ] Run them and see them fail.
- [ ] Implement to spec §7.
- [ ] Run the tests green: the audit integration files under the lock (NODE_OPTIONS=--max-old-space-size=4096), unit, typecheck and
  lint.
- [ ] Re-run `scripts/audit-accuracy.ts` with the rendered request lists standing in for Google's: still 0 and 0.
- [ ] Commit, push `origin/feat/lane1-au-3`, write the report, then a review and a merge gate.

### Task AU-4: Work view (lane 2, L, re-review no; starts once AU-1 merges, merges after AU-2)

**Files:** new `src/lib/business-audit/walk.ts`, `words.ts`, `src/components/business-audit/**`, the work-view page under
`src/app/(app)/clients/[clientId]/business-audits/[auditId]/`, and new e2e files. Spec §9, §10, §11.1, §11.6, §15.

**Interfaces:**
- **Consumes:** AU-1's `AuditDetail` fields, `AuditItemInput`, the pack fields, `confirmAuditCheck` and `auditPictures`.
- **Produces:**
  - `STOPS`;
  - `stopOf(findingKey, pack)`;
  - `itemStates(items: AuditItemInput, pack)`, the one count function;
  - `tileLevel`;
  - `headline`;
  - `walkPart(audit, pack)`, with the drawing inputs;
  - the five drawing components;
  - `FINDING_KIND` for `ok` and `unsure`;
  - `CHECK_STATUS.person`, which reads "Still to check".

- [ ] Write the failing tests.
  - **Unit (`walk`):** every `FINDINGS` key and pack signal has a stop; each lack key belongs to exactly one item; `itemStates`
    handles several findings, test items and dismissed ones; the headline; the tile rule at 0, 1 and 2 gaps and with nothing answered;
    list-row counts equal the headline.
  - **Words:** `claimProblems` and `TOOL_WORDS` on every stop sentence, title and question.
- [ ] Run them and see them fail.
- [ ] Build to the mockup C and spec §11.1:
  - the top band with the picture and the headline;
  - the to-do strip (twins left out while book online is still to check);
  - the five stops, with Confirm, "It is not there" and Dismiss in place;
  - the person-check forms in their stops;
  - Also noted, Dismissed, and How each check ran;
  - C389: one render per Dismiss or Open again.
- [ ] Write the e2e: a still-to-check item from a LiveSite script on site-mock pages, with `reader = 2` set through `localQuery`; the
  tiles and the strip; answer the item; log a call; dismiss with one render; axe; 390 px.
- [ ] Run your specs green under the lock, plus the unit suite once, typecheck and lint.
- [ ] Take screenshots at 1440 and 390 into `LEDGER\design\built\au-4\`.
- [ ] Commit, push `origin/feat/lane2-au-4`, write the report, then a review and a merge gate.

### Task AU-5: Report cover and facts check (lane 2, M, re-review yes)

**Files:** `report.ts`, `review.ts`, the cover components, `src/app/(print)/**` (`LiveStrip` out of print),
`tests/integration/audit-readiness.test.ts`, and the audit e2e files' changes. Spec §8.4, §11.4, §11.5.

**Interfaces:**
- **Consumes:** AU-4's `walkPart`, `itemStates`, `headline` and `tileLevel`.
- **Produces:** `report.walk`, the frozen walk part that AU-6's list reads for frozen rows, and the cover.

- [ ] Write the failing tests.
  - **Unit:** the walk part; the cover's caps; no live strip; `not_checked` from skipped and failed rows only, on walk reports only;
    person-answer sources.
  - **`auditFactsCheck` refuses:** a count that does not add up; a wrong level; a still-to-check item printed as a gap; an unlabelled
    rating; a summed gain; a vendor word.
  - **Review Focus 3.**
- [ ] Run them and see them fail.
- [ ] Implement:
  - the cover on screen and in print, with the picture, the "What fixes it" lines and one "What you could save" line;
  - money at stake only from `computeEstimate`, never added together;
  - the still-to-check warning at freeze.
- [ ] Write the e2e: freeze with one item still to check; the cover prints at full caps, page 1 is one Letter page and there are two
  pages in all; no live strip; page 2 is unchanged; axe.
- [ ] Run the tests green under the lock, then typecheck and lint.
- [ ] Take screenshots into `LEDGER\design\built\au-5\`, including the printed Letter PDF.
- [ ] Commit, push `origin/feat/lane2-au-5`, write the report, then a review and a merge gate.

### Task AU-6: Show to prospect and the list (lane 2, M, re-review no)

**Files:** the `(print)` show route, the list page and its row components, the costs line, and e2e. Spec §11.2, §11.3.

**Interfaces:**
- **Consumes:** AU-5's `report.walk`, AU-4's `itemStates` and AU-1's `auditPictures` and `listAudits`.
- **Produces:** the show route, frozen audits only.

- [ ] Write the failing tests.
  - **E2E:** the show view gives a 404 before freezing and opens after; it hides costs, tool names and dismissed items; an unassigned
    staff member gets a 404 (Review Focus 4); the list row shows the bar, the gap count and the next step; axe on both screens; 390 px.
  - **Unit:** list rows on `itemStates`; frozen rows read `report.walk`.
- [ ] Run them and see them fail.
- [ ] Implement to spec §11.2 and §11.3. Make the costs panel quieter.
- [ ] Run the tests green under the lock, then typecheck and lint.
- [ ] Take screenshots into `LEDGER\design\built\au-6\`.
- [ ] Commit, push `origin/feat/lane2-au-6`, write the report, then a review and a merge gate.

### Task AU-7: Demo and the switch (lane 2, S, re-review no; needs AU-2 to AU-6 merged)

**Files:** `scripts/demo-data.ts`, `seed-demo.ts`, `demo-audit.json`, `demo-audit-hvac.json`, `docs/demo.md`, the demo e2e files,
AU-7's one-line migration, `supabase/tests/business_audit_reader_default.test.sql`, and the named update of AU-1's "default is 1" case.

- [ ] Write the failing tests.
  - **pgTAP:** the default is 2 for new rows; rows made before the migration read 1.
  - **Unit:** every seeded `ok` and `unsure` row has evidence (BA014).
  - **E2E:** the demo prospects show Found, Gap and one still-to-check item, a frozen cover and page 2.
- [ ] Run them and see them fail.
- [ ] Implement: the demo prospects (Lumen Aesthetics and the HVAC prospect) at `reader = 2`, the migration, and `docs/demo.md` in plain
  words.
- [ ] Run the tests green, then the full merge gate.
- [ ] Commit, push `origin/feat/lane2-au-7`, write the report, then the merge.

## Order and gates

- Lane 1: AU-1, AU-2, AU-3. Lane 2: AU-4 after AU-1 merges, then AU-5, AU-6 and AU-7.
- Each task: an implementer brief (`task-au-N-brief.md` from this plan and the spec), the implementer, a package diff and a fresh review.
  Tasks marked re-review then get fix rounds and a scoped re-check. Each task then runs the full merge gate (EN501 list) and the
  controller fast-forwards feat.
- Nothing goes to main or staging until Renan says so (EN383). Spec §22's staging steps are his, needed only to see live speed runs and
  pictures on staging.
