# Grant Phase 5 bridges B1 and B2 (design and plan)

Date: 2026-11-24. Branch `claude/grant-operations-p5`, after the local merge of `merge/grant-p3` (53ec87a8b: origin/main 55646c6 plus Phase 3).
Source rows: dependency map B1 and B2 (`2026-11-16-grant-operations-phase-5-dependencies.md`), contracts C-3 and C-4 (`2026-11-16-grant-platform-contracts-v1.md`).
B3 is Phase 3's change by the map and Phase 3 is final, so it is not in this document (see "Left out"). B4 and B5 wait for Phase 4.

Renan's rules that bind here: decide from facts and log each decision; design for an operator who knows nothing about grants; every feature is a
whole flow (where results land, who is told, what comes next); client-facing words promise nothing and name no tool (FC32).

## B1. Checklist items from the funder's approved research

### What exists

- Phase 5's `grant_package_items` already accepts `source = 'funder_research'`, and a check requires `citation_url` and `citation_quote` for it.
  No writer sets that source yet. `grant_package_item_add` always writes `source = 'staff'`.
- `src/lib/grants/ops/sources/checklist-source.ts` defines `ChecklistSource` (C-4), `StaffChecklistSource` and `FixtureChecklistSource`. Nothing
  calls them yet.
- Phase 3 stores the funder's rules as `grant_profile_items` of a profile (`grant_funder_profiles`). A submission rule is `part = 'submission_rule'`,
  `claim_type = 'official_requirement'`, with `value` = `{ kind: page_limit | word_limit | attachment | format | registration, number, unit, name,
  doc_kind }`. Its `quote` is the funder's words and `section_id` points at `grant_knowledge_sections`, whose `item_id` is the
  `grant_knowledge_items` row with the official `source_url`. `grant_profile_current(opportunity_id)` gives the current profile;
  `grant_profile_approved_for(profile_id, agency_id)` says whether this agency approved it; `grant_profile_visible_items(profile_id, agency_id)`
  gives the rows that agency sees. A profile's `data_origin` is `live`, `simulated` or `fixture`.

### Decisions

- **B1-a. Only `attachment` and `registration` rules become checklist items.** A page limit, word limit or format is a rule about the written
  application, not something to gather from the client. Kind map: `registration` rule to `registration`; attachment with `doc_kind` `project_budget`
  to `budget`, `support_letter` to `letter`, any other to `attachment`. Title: `value.name` when set, else the item's `text`, cut to 200
  characters. Required: true (an official requirement). Cost if wrong: staff add a page-limit reminder by hand.
- **B1-b. Only the current profile, approved by this agency, and only rules with a quote and an `https` source URL.** Anything else cannot meet the
  citation check, and unapproved research is not something we show the client. Refused with GR520 when the profile is missing or not approved.
- **B1-c. Test research never feeds a live application.** A profile whose `data_origin` is not `live` is refused for an application that is not
  test data (GR521), as Phase 3 refuses briefs from test research (GR051). Items on a test application carry `test_data`.
- **B1-d. Each rule is added once per application.** New nullable column `grant_package_items.profile_item_id` (foreign key to
  `grant_profile_items`, `on delete set null`), a unique index on `(application_id, profile_item_id)` where it is set, and a check that only
  `funder_research` rows carry it. Adding again skips rules already there. Cost if wrong: none; a rule removed from research keeps its item.
- **B1-e. The database builds the item from the rule; the caller only picks rule ids.** Staff cannot pass a made-up quote as the funder's. One
  private function lists the candidates; a public read and a public writer both use it, so they cannot drift.
- **B1-f. The FC32 check stays in the action (decision D-5).** The action reads the candidates, keeps the ones whose title passes
  `claimProblems`, and passes only those ids. The action's result names how many were left out and says to add them by hand in plain words.
- **B1-g. Who may do it:** anyone who reaches the workspace, the same as `grant_package_item_add`. Audited as `grant_package_item.import`, one row
  per call with the count.

### Database (migration `20261125003000_grants_ops_bridge_checklist.sql`)

- Column, check and unique index of B1-d.
- `private.grant_research_checklist(p_application_id bigint)`: rows `(profile_item_id, title, kind, citation_url, citation_quote, added boolean)`
  for the application's current approved profile, under the rules of B1-a and B1-b. No access check of its own (private; callers check).
- `public.grant_package_research_items(p_application_id bigint)`: security definer; 42501 unless the application is in
  `private.grant_workspace_ids()`; GR520 / GR521 as above; returns the private function's rows. Granted to authenticated.
- `public.grant_package_items_from_research(p_application_id bigint, p_profile_item_ids bigint[])` returns integer (rows added): same reach,
  GR014 for an archived workspace (as `grant_package_item_add`), GR520 / GR521; inserts the chosen candidates not yet added with
  `source = 'funder_research'`, `required = true`, the application's `test_data`; audits once; returns the count. Granted to authenticated.
- New codes, words in `CODE_MESSAGES`:
  - GR520 "Approve this grant's funder research before adding its rules to the checklist."
  - GR521 "This grant's funder research is test data. Add the funder's rules to a live application by hand."
- Rows in `supabase/tests/function_grants.test.sql` for both public functions, with their reasons.
- pgTAP file `supabase/tests/grants_ops_bridge_checklist.test.sql`: reach (another agency gets 42501), GR520 with no approved profile, GR521,
  the kind map, title from `name` then `text`, only attachment and registration, a rule without quote or URL left out, added once (second call
  adds 0 and `added` is true), `test_data` follows the application, the audit row.

### App

- `FunderResearchChecklistSource` in `checklist-source.ts`: `kind = "funder_research"`, `items()` calls `grant_package_research_items`. The C-4
  item shape gains `ref: number | null` (the profile item id; null for staff and fixture items). Adding a field is a minor change (C-3/C-4
  guarantee); record it as contract C-4 1.1.
- Action `addResearchItems(applicationId)` in `src/lib/actions/grant-checklist.ts`: reach and `requireModule` as the file's other actions; read
  candidates through the source; drop `added` ones; FC32 filter (B1-f); call the writer; return `{ added, leftOut }`; revalidate the page.
- Documents checklist (`checklist-section.tsx` and its loader in `ops-sections.tsx`): when candidates not yet added exist, a block "From the
  funder's research" lists each title with its quote and a link to the official page, and one button "Add N to the checklist". The status line
  after it says how many were added and, when some were left out, why. Items with `source = 'funder_research'` show "From the funder's research"
  and their citation link. With no approved research the block is absent (no error on the page).
- Flow: staff open the application, see the funder's required documents listed from approved research, add them in one press; they land as
  required checklist items, which the existing "Ask the client" link, reminders and readiness counts already use. Nobody is notified by the
  import itself. Next step: the ops guide moves past "Build the checklist" once a required item exists.

### Tests

- Unit: the action (FC32 filter, counts, codes) with mocked db, as the file's other action tests do.
- e2e: new `tests/e2e/grants-ops-research-checklist.spec.ts`, 1 worker: an application whose grant has approved research with an attachment rule
  shows the block, Add puts the item in the checklist with its citation, and the block is gone after. Build the research fixture the way Phase 3's
  specs do (`grants-research.spec.ts`, `grants-guided-journey.spec.ts`), marked test data.

## B2. Phase 5's next step inside Phase 3's guide

### What exists

- The application page shows Phase 3's `GuideSteps` (from `guideFor(snapshot)`) near the top, and Phase 5's own "What happens next" panel in
  `ops-sections.tsx` from `opsNextStep()`. Two next-step answers on one page.
- `guideFor` knows nothing of Phase 5's preparation track. On the outside track (`grant_applications.prep_track = 'outside'`) the strategy steps
  do not apply (the database refuses strategy stages with GR512), yet the guide still lists research, brief, ask client, professional review,
  decide and writing.
- The customer's Applications list (`src/lib/grants/data.ts` around line 1602) shows each workspace's next step from `guideFor` too.

### Decisions

- **B2-a. One function composes the two:** `withOpsSteps(guide: GuideStep[], track: "platform" | "outside" | null, ops: OpsStep | null)` in
  `src/lib/grants/ops/guide.ts`, pure. Phase 3's `guideFor` stays as it is except one type: `GuideStep.key` becomes `GuideStepKey | "ops"`.
- **B2-b. Outside track: keep only Phase 3's steps that still apply** (`profile`, `documents`, `rules`, `eligibility`, `disclosure`). Eligibility
  still gates writing there (GR513). Cost if wrong: an outside-track operator misses a strategy step the agency wanted; they can still open Strategy.
- **B2-c. Phase 5's step is appended as one last step, key `ops`,** with its title, why, who and blocked-by words, and action
  `{ label: "Go to <section>", href: ops.href }` (an anchor on the application page). State: `upcoming` while an earlier step is not done;
  otherwise `blocked` when it has `blockedBy`, else `current`. No step is appended when `opsNextStep` returns null (ended or closed out).
- **B2-d. The standalone step leaves Phase 5's panel.** In "What happens next" the step block is replaced by one line pointing at the steps at the
  top of the page. The panel keeps its intro, the test-data line and the ended-state sentences (declined, withdrawn, closed out), which the guide
  does not say.
- **B2-e. The Applications list applies the same track filter** (`withOpsSteps(guide, track, null)`), so an outside-track application is never
  told to build research or a brief. Phase 5's step is not computed per row there (it needs a snapshot per application); the board already shows
  each application's next milestone. Cost if wrong: the list's "next" for an outside-track application stops at eligibility.
- **B2-f. The Strategy page is left as it is:** it is Phase 3's strategy work, and an outside-track application has no strategy stage.

### App

- `src/lib/grants/guide/steps.ts`: the one type change of B2-a.
- New `src/lib/grants/ops/guide.ts`: `withOpsSteps` and the section names it uses (reuse the `SECTION` words `ops-sections.tsx` already has; move
  them to `src/lib/grants/ops/words.ts` if they are not there, and import them in both places).
- Application page: read the application's `prep_track` and compute `opsNextStep(await getOpsSnapshot(supabase, app.id), stage, role)`, then
  `GuideSteps steps={withOpsSteps(guideFor(snapshot), track, step)}`. The snapshot is read again inside `OpsSections`; that double read is a
  shortcut, noted in a code comment.
- `ops-sections.tsx`: B2-d.
- `data.ts` Applications list: B2-e (select `prep_track` with the application rows).

### Tests

- Unit `tests/unit/grants/ops-guide.test.ts`: outside track drops the strategy steps; ops appended as current after all done, blocked with
  `blockedBy`, upcoming before; null ops appends nothing; platform track keeps all of Phase 3's steps.
- e2e: update `grants-ops-journey.spec.ts` where it reads "What happens next" to read the guide's `ops` step instead, and assert an outside-track
  application's guide lists no research or brief step.

## After the Phase 4 merge (2026-11-24)

Phase 4 adds the writing between Phase 3's strategy and Phase 5's client approval, so B2's one appended step no longer read as one flow: it asked for
"Upload the final file" while the application was being written here. `withOpsSteps(guide, { track, stage, base, writer }, ops)` now composes three
guides; the outside track (B2-b, B2-g) is unchanged.

- **M-1. On the platform track (no track yet counts as it) Phase 4's writing guide follows Phase 3's steps as three steps:** "Write the application"
  (its steps 12 to 15), "Our own review" (16 to 18) and "Release to the client" (19). Each says Phase 4's own current step, its reason, its stop
  and its link. Phase 4's step 20 is the last line until the release. Cost if wrong: one list in `ops/guide.ts`.
- **M-2. Phase 3's "Ready for writing" goes once Phase 4 offers Start writing,** so it is not said twice. A block on live writing (the grant closed, say)
  stays in Phase 3's words. Test data's own block does not stop its writing (its seeded research), and its release says GR102.
- **M-3. The lead, the dates and the checklist come before the writing.** An empty checklist stops leading once the writing starts, so a grant that asks
  for no document never holds the writing. Cost if wrong: the operator is asked for the checklist only before the writing.
- **M-4. From the release on, every earlier step reads done** (as Phase 4's own guide says) and Phase 5's step is current. Replaces the "after submission"
  fix of B2: a grant that closes while the client submits no longer hides "Record the submission".
- **M-5. `opsNextStep` gives nothing on the platform track between the preparation and the release** (C-3, words only): the file is written, reviewed and
  released here first. Its two "writing has not started" refusals go. So the outside start and the upload are never opened as the next step there
  (the outside track cannot be undone); both stay where they were, closed. Cost if wrong: an operator opens them by hand.
- **M-6. A strategy approved as Decline keeps Phase 3's guide alone,** which ends with Withdraw.

## Left out, with reasons

- B3 (readiness counts the Phase 5 checklist): the dependency map gives it to Phase 3, Phase 3 is final, and C-4 calls it a proposal, not a
  requirement. Raised with the controller instead of built here.
- B4 and B5: wait for Phase 4 to join `merge/grant-p3`.

## Plan

Two workers in parallel, on disjoint files. The controller reads every diff. `ops-sections.tsx` belongs to T-B1; T-B2 hands its B2-d change
back and the controller applies it after T-B1.

| Task | Worker | Files |
| --- | --- | --- |
| T-B1 | opus, medium | migration `20261125003000_grants_ops_bridge_checklist.sql`; `grants_ops_bridge_checklist.test.sql`; `function_grants.test.sql`; `src/lib/actions/common.ts` (GR520, GR521); `tests/unit/grants/error-codes.test.ts`; `src/lib/audit/labels.ts` and `tests/unit/audit/labels.test.ts` (`grant_package_item.import`); `src/lib/database.types.ts` (regenerate); `checklist-source.ts`; `src/lib/actions/grant-checklist.ts` and its unit test; `checklist-section.tsx`; `ops-sections.tsx` (the loader and props only); new e2e `grants-ops-research-checklist.spec.ts`. |
| T-B2 | opus, medium | `src/lib/grants/guide/steps.ts` (type only); new `src/lib/grants/ops/guide.ts`; `src/lib/grants/ops/words.ts` if the section names move; application `page.tsx`; `src/lib/grants/data.ts`; new unit `tests/unit/grants/ops-guide.test.ts`; `tests/e2e/grants-ops-journey.spec.ts`. It hands back the `ops-sections.tsx` change of B2-d. |
| T-C | controller | `ops-sections.tsx` (T-B2's hand-back), contract C-4 1.1 note, ledger, then the checks: typecheck, lint, unit, test:db, the Phase 5 and Phase 3 guide e2e specs at 1 worker. |

Only T-B1 uses the database (one stack, port 60322). T-B2 does not reset it.
