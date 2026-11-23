# FR-3 report: screen fixes from the screenshot review

BASE b91952c62. Brief: task-fr3-brief.md. Findings: screens-review.md (by line), live-check-14-report.md (L51).
Status: DONE_WITH_CONCERNS. Commits, runs and concerns are at the end.

No SQL changed: no migration, no new GR code (L26's refusal already exists as GR039 and GR056), no type regeneration.

## Important findings

| Line | Verdict | Where | What changed |
|---|---|---|---|
| L7 | Fixed | src/components/grants/workspace-tabs.tsx:21 | The tab row scrolls itself so the current page's tab is in view on load. Only the row moves, never the page. WorkspaceTabs has one user: the workspace layout (customers/[workspaceId]/layout.tsx), so every workspace page gets it. |
| L8 | Fixed | src/lib/grants/discovery/coverage.ts:64 | A kind of program with no official source but programs or leads now says both: "No official source registered; 1 program and 1 lead found by staff." A kind with nothing found keeps spec §16.3's NO_SOURCE. The test-data row already carries the house "Test data" tag (TestDataTag), so it was left as is. |
| L9 | Fixed (screenshot only) | tests/e2e/grants-drafted-rules.spec.ts:50 | Its `shot` was the only grant screenshot helper without the overlay rule. It now passes `style: "nextjs-portal { display: none !important; }"`, the element name taken from node_modules/next/dist/compiled/next-devtools/index.js (and already used by the other 14 grant specs). next.config is untouched. |
| L10 | Fixed at extraction, plus display | src/lib/grants/research/split.ts:81, src/components/grants/research-progress.tsx:111 | The stored heading is now the designation plus the title only: a standard NOFO/NIH title when the text opens with one ("Section G. Federal Awarding Agency Contacts"), else the run of capitalized and joining words, stopped by a full stop, less a sentence's opening word ("The", "Nothing"), never ending on punctuation or a joining word. The warning also strips trailing punctuation from a heading stored before this fix, so it never shows ".:". |
| L11 | Fixed | src/lib/grants/status.ts:121, src/components/grants/three-results.tsx:28, applications/[applicationId]/page.tsx | Data check: the engine (eligibility/decide.ts:104) never saves NEEDS VERIFICATION without reasons; the shot's check was saved by the spec with `reasons: []`. Real data could still show it (a hand-saved or older check), and the old words pointed at findings that say nothing. Now, with no reason recorded, the page names each finding not settled with what is missing and its next step, from the check's own findings; with none, "This check recorded no reason, and every finding below is met. Next: choose Check eligibility again." |
| L12 | Fixed: two different counts, each named | src/lib/grants/guide/words.ts:100, src/lib/grants/assess/index.ts:53 | They count different things. The guide counts the strategy brief's missing items still open (openGapIds); Application Readiness counts every item of the application not in hand (facts, registrations, attachments, criteria, gaps, confirmations; assess/run.ts:208). The guide now says "2 missing items in the strategy brief still open." and Readiness "1 item not in hand yet, listed in How this is calculated." |
| L13 | Fixed: both kept, each names its deadline | src/lib/grants/status.ts:115 | Preparation time counts to the rules review's deadline, else the grant record's close date (readiness, effectiveDeadline); the brief's risk counts to the earliest date in the funder's statement (research/brief.ts:524) and already says so. Preparation time now reads "947 days left to the close date on the grant's record; this application usually needs 21 days" (or "to the deadline recorded in the rules review"). One source on both pages was not taken: it would change the readiness that runCheck stores with every check. |
| L14 | Fixed: one fact for both | src/lib/grants/assess/match.ts:129, research/brief.ts:312, assess/run.ts:171 | Data check: the shot's contradiction is seeded (the spec writes the assessment's cost share component and the brief's professional_points separately; grants-strategy.spec.ts:111 and :247). In code the two read the same approved rules and field, but in two places. They now share `costShareRequired(approvedRules, recordCostSharing)`, with a test that the point and the match part never disagree. The seeded rows still disagree on the retake; the test data was not changed (brief: never change data to hide a finding). |

## Minor findings

| Line | Verdict | Where |
|---|---|---|
| L16 | Fixed: the label and its hint are one text that wraps under the box (find page, and the same two labels in finder-filters) | customers/[workspaceId]/find/page.tsx:92, src/components/grants/finder-filters.tsx:53 |
| L17 | Fixed: each group to verify says so, as the summary counts it: "To verify: the grant's record needs a check (6)", "To verify: no known disqualifier; rules not reviewed yet". source_stale also covers a record whose applicant codes have no rule (decide.ts:57), so the heading names the record, not "not checked recently" | find/page.tsx:35 |
| L18 | Fixed: Level, Known, Watched, Manual, Failing and Leads headings are TermTips with one line each; Level says what raises it. The find page's coverage list states the same Level line. The legend's Watched and Checked sources lines were out of date (they said only a data feed counts; a watched page read within 14 days counts since Task 50) and now share the tooltips' words | coverage.ts:15, coverage/page.tsx:43 |
| L19 | Ruled (retake covers it) | |
| L20 | Spelling ruled. Fixed: the line now says whose job it is and where: "Nothing to do for your agency: the platform owner records the licence check of a shared document, on this page." No link was added: the check of a shared document is recorded only on this page, by the platform owner, who sees "Record the licence check" on the item itself; an agency admin has no page to be sent to | knowledge/page.tsx:253 |
| L21 | Fixed: every member who cannot record the check sees who does and where (staff: "An owner or admin of your agency records its licence check, on this page." or the platform owner's line) | knowledge/page.tsx:253 |
| L22 | Fixed: "Not stored: its licence lets us link to it only." (or "it is excluded") | knowledge/page.tsx:240 |
| L23 | Fixed: a flagged program leads with "Needs a new check: its page was flagged as changed on <date>: <what>. Check it again below and save." | programs/grant/[opportunityId]/page.tsx:54 |
| L24 | Fixed: with no check recorded: "Next: check its official page below and save." | programs/grant/[opportunityId]/page.tsx:66 |
| L25 | Fixed: "Review" is a link for owners and admins; staff (who get the 404 on Review) read "An owner or admin then approves it." | programs/page.tsx:129 |
| L26 | Fixed: the server already refuses (GR039 Open, GR056 Upcoming), so no new code. Approve is off for an Open or Upcoming grant with no check, focusable, dimmed, described by "Approve opens once staff record a check of its official page."; Reject still works | program-words.ts:53, manual-grant-form.tsx:218, review/page.tsx:108, data.ts (source_status read) |
| L27 | Fixed: "No grant document is due for disposal." (the list is the client account's; the page is in that account) | review/page.tsx:288 |
| L28 | Fixed: "What waits for an owner or admin to approve, check or decide. Each section says what to do." | review/page.tsx:99 |
| L29 | Fixed: "Missing items are listed only after every section is read." | research-progress.tsx:90 |
| L30 | Fixed: "Our check could not match this to the quote" (label, tip and the line above the list) | profile-items.tsx:22 |
| L31 | Fixed in part. A document still waiting for its licence check now shows its fetch state, as the Knowledge page does, not "Not stored" from the licence it was registered with. Not a defect in the other part: quotes of a waiting document appear in draft research by design; approving the research is its licence review (spec §8.3 step 3, researchState's licence tick), and the review form asks for that tick | sources-read.tsx:38 |
| L32 | Fixed: when every pattern opens with the same "In the N award records retrieved (...)," that opening shows once above the list, each pattern keeps only its finding, and "Computed from the N award records retrieved..." shows once under it (both lists: Patterns in these records, What the award records show) | awards/patterns.ts:100, award-records.tsx:78, profile-items.tsx |
| L33 | Fixed: "Typical award size is not available yet: SAM.gov is not connected." with the existing setup link | award-records.tsx |
| L34 | Fixed: when a grant rule is in force that the viewer may replace, only Replace this rule shows; Record stays for staff and for a grant whose rule in force is the funder's | ai-rule-panel.tsx:114 |
| L35 | Fixed: the header names what it counts: "2 sources need attention: Federal Audit Clearinghouse, SAM.gov Assistance Listings". attentionCount was folded into the named predicate needsAttention | sources.ts:119, sources/page.tsx:174 |
| L36 | Fixed: "Approved <date> (no terms page recorded)" | sources/page.tsx:131 |
| L37 | Fixed: every job kind is named (extract_section, infer_profile, build_brief, sync_ca_portal were "A grant job"), the cause is in words (source_not_approved and test_set_aside added) and each line says what to do. The research kinds reuse FR-1 M-1's next steps. The code stays at the end of the meta line for support ("code http_500") | sources.ts:129 |
| L38 | Fixed: the "Recorded" message clears as soon as the form is used again (it stays right after a save, true, beside the new rule under Waiting for approval) | ai-rule-form.tsx:67 |
| L39 | Fixed: "Not synced yet" says when it is first read, or that nothing is read until its terms are approved; the Clearinghouse says "Nothing to do for now: no connector is built yet. For later:" before its setup link | sources/page.tsx:34, setup-steps.ts:124 |
| L40 | Fixed: the steps sit, kept whole, under a closed "For whoever runs the deployment"; a source's "Setup step N" link still lands on its step (the browser opens a details element it is sent into) | sources/page.tsx:353 |
| L41 | Fixed with L13: "needs 21 days" | status.ts:115 |
| L42 | Fixed: on a phone the two cells read "Missing: Nothing" and "Next step: None" (or the step) | findings-table.tsx:79 |
| L43 | Fixed: a check whose trigger is manual and whose person is gone says "A former team member", never "The automatic re-check". The shot's check was saved by the spec with trigger manual and no checked_by | applications/[applicationId]/page.tsx:119 |
| L44 | Not a defect | Spec §11.1 sets the display: "Points out of the points that could be assessed ... Display: 'Match: 52 of 70 points assessed. 30 points not assessed yet.'" The screen's "Match: 25 of 25 points assessed. 75 points not assessed yet." is that display, and a band shows only from 60 assessed points, so no "fit" word appears. Unchanged. |
| L45 | Not a defect (test data) | Real claims are "Type of organization: LLC" (wizard.ts:263 claimFor with ENTITY_WORDS) and the comparator's explanation is "this customer's type is LLC" (comparators.ts:58). "An LLC" is the spec's seeded claim and seeded finding text (grants-strategy.spec.ts:187, :242). |
| L46 | Title ruled. Fixed: the "Ask the client" tag is dropped where it repeats the step's title, and the intro no longer repeats "the one marked Do this now" (the step's own tag stays: it is the current-step marker) | guide-steps.tsx:53 |
| L47 | Fixed: the questions list only what is open: missing items still open (openGapIds, the guide's own count), and objectives or budget claims until the client confirms that step | guide/words.ts:87, strategy/page.tsx:122 |
| L48 | Fixed with a line, not staleness | Spec §4.7 lists what stales a brief (fact insert or update, a changed decision, a new content hash, inputs hash or voided profile review); a sign-off, which is what accepting a missing item records, is not among them. So no migration. Under the brief: "Built before the client accepted going without this: <item> The brief's words may still ask for it." I did not write the brief's "build it again to include it": an acceptance is per build (signoffs since built_at, `evidence:<claim id>`), so a rebuilt brief would list the item as missing again. See concern 2. |
| L49 | Fixed | claims.ts:21 and :32, claim-row.tsx | A statement that rests on award records only shows the label "Award record" with its own tip; the stored claim_type stays verified_fact, so the database and the JS twin are unchanged. Amounts without separators read "$40,000". Real comparable-award text already uses formatDollars; the shot's "$40000" is seeded text (grants-strategy.spec.ts:268). |
| L50 | Fixed: punctuation that opens on a term ("(Assistance Listing") is kept on one line with it, so no line ends on a lone "(" | term-tip.tsx:44 |
| L51 | Fixed: every quote field says "Up to 30 words. Paste the part that says this." before anything is typed (the sentence, who may apply, funds, what it pays for, what it does not); GR054's words say the same in CODE_MESSAGES. The 30-word limit itself is unchanged | program-verify-form.tsx:30, actions/common.ts |

## RED and GREEN

RED (before any change to src): 10 unit files, `Tests 22 failed | 197 passed (219)`. The failing cases, by finding:
- L10 split.test.ts: 3 ("a heading label is the section's title only", the cross-reference case now asserting the title, the 70-character cut).
- L11, L13 status.test.ts: unsettledWords x2, preparationWords x1.
- L12 guide-words.test.ts openItemsWords, assess.test.ts notInHandWords.
- L14 assess.test.ts costShareRequired x2 (the cases, and the point and the match part never disagree).
- L26 program-words.test.ts approveOff.
- L48 strategy-state.test.ts acceptedSinceBuilt.
- L49 claims.test.ts claimLabel, dollarsWithCommas.
- L47 guide-words.test.ts clientQuestions x2; L32 award-patterns.test.ts patternScope x2; L37, L35 sources-page.test.ts failureWords x2, needsAttention; L8 coverage.test.ts.

GREEN: the same files, and application-page, research-progress, error-codes and setup-steps: 14 files, 265 passed.

After the first e2e run, two follow-ups (second commit):
- L7: the coverage-find-phone retake still cut the tab. The shot loads at desktop width and then narrows the window, so the tab is now also brought into view on a window resize (a phone turned, a window narrowed).
- L37: the California Grants Portal's too_many_pages showed SAM.gov's next step. The page cap's next step is now keyed by sync, with a unit case.

## Runs

| Run | Command | Result |
|---|---|---|
| Unit, RED | `npx vitest run` on the 10 unit files above | 22 failed, 197 passed (219) |
| Unit, GREEN | the same 10, plus application-page, research-progress, error-codes, setup-steps | 14 files, 265 passed |
| Unit, all | `npm test` (once) | 568 files: 567 passed, 1 failed. Tests: 12,814 passed, 2 failed, both in tests/unit/scripts/demo-safety.test.ts (P5's 2) |
| Unit, follow-up | `npx vitest run tests/unit/grants/sources-page.test.ts` | 23 passed |
| Integration | `npx vitest run --config vitest.integration.config.ts tests/integration/grants --maxWorkers=1` | 17 files, 229 passed |
| Typecheck | `NODE_OPTIONS=--max-old-space-size=8192 npm run typecheck`, and `tsc --noEmit` again after the follow-up | clean |
| Lint | `npx eslint` on every changed .ts and .tsx file | clean |
| pgTAP | not run: no SQL changed | |
| e2e, the one run | `ANTHROPIC_MOCK_PORT=4792 OFFICIAL_DOCS_MOCK_PORT=4788 RESEND_MOCK_PORT=4796 npx playwright test tests/e2e/grants-*.spec.ts tests/e2e/design.spec.ts tests/e2e/navigation.spec.ts --workers=1` | 176 tests: 140 passed, 3 failed, 33 did not run (29.1 min). Failed: design:375 and navigation:47 (allowed: the overlay baseline; the 33 not run are the tests behind them and behind the third), and grants-applications:282, a region name this task changed (L17) that I had missed in the spec |
| e2e, rerun alone | `... npx playwright test tests/e2e/grants-applications.spec.ts --workers=1` (spec fixed) | 7 passed (3.7 min) |
| e2e, retake | `... npx playwright test tests/e2e/grants-coverage.spec.ts tests/e2e/grants-research.spec.ts --workers=1` (after the follow-up) | 17 passed (4.5 min) |

The webServer stopped on its Next.js upgrade notice three times before any test ran. Each time I reran the same command. No `next upgrade` was run, and those stops are not counted as runs. The e2e lock was not touched.

## Screenshots refreshed

Phase 3 folder (screens/, 44 files, each with its -phone twin unless noted): coverage, coverage-find (retaken after the L7 follow-up), drafted-rules, review-drafted-rule, knowledge, knowledge-2 (desktop only), knowledge-search, program-verify-gr039 (desktop only), program-verify-lead, program-verify-manual, program-verify-flagged, programs-queue, programs-queue-empty, programs-review, research, research-approved, research-draft, research-paused, research-rule, sources-ai-rules (retaken after the L37 follow-up), t37-application, t37-approve, t37-strategy. The live-check-14-* files are untouched.

Phase 2 folder (2026-11-13-grant-intelligence/screens, 94 files), refreshed by the same run: add-customer, application, application-closed, application-judgement, applications, customers, customers-open-applications, documents, documents-consent, evidence, evidence-document, evidence-history, find-grants, finder, grant-detail, grant-detail-ca-loi, journey-* (14), manual-grant, next-step-applications, next-step-customers, next-step-overview, onboarding, overview, requirement-review, retention, retention-stage, review-briefs-knowledge, review-judgements, review-queue, sources, sources-agency, sources-approve, sources-watch-stopped, sources-watched.

I checked these retakes by eye:
- coverage and coverage-find-phone (L7, L8, L16, L17, L18);
- drafted-rules-phone (L9: no indicator);
- t37-application (L11, L12, L13, L41, L46);
- t37-approve-phone (L26 on programs-review-phone, L47, L48, L49, L50);
- research-draft (L10, L29);
- sources-ai-rules (L35 to L40).

## Commits

- 67da4f925 fix(grants): screen fixes from the screenshot review (one deadline, one missing count, true labels, plain words)
- faf31b51d fix(grants): screen fixes from the screenshot review (the current tab after a resize, the California page cap's own next step)

## Concerns

1. **The seeded contradictions stay on the retakes.** I did not change the test data (brief rule), so these still show:
   - **L14:** t37-strategy and t37-approve still list "The grant requires cost share or a match" beside the seeded "The grant requires no cost share". The spec writes professional_points and the assessment's components separately. The code now derives both from costShareRequired.
   - **L45:** "An LLC" is the spec's seeded claim and finding text.
   - **L12:** "14 of 22 in hand" beside "1 item not in hand yet" is a seeded package_missing of one row.

   A reviewer reading only the pictures may flag these again.
2. **L48 wording.** I wrote "The brief's words may still ask for it", not the brief's "build it again to include it". An acceptance is recorded per build (sign-offs since built_at, keyed `evidence:<claim id>`), so a rebuilt brief lists the item as missing again, and that line would send Renan into a loop. If staleness is wanted instead, §4.7 must change first: that is a spec decision, not a fix.
3. **L20 has no link.** The licence check of a shared document is recorded only on Knowledge, by the platform owner, who already sees "Record the licence check" on the item. For an agency admin there is no page to link, so the line instead says it is not their job and where it happens.
4. **L13 keeps two deadlines, each named.** One shared source would change the readiness that runCheck stores with every check, and the brief allowed this option. If Renan wants one number, the earliest of the reviewed, record and statement deadlines would need a change in check-service as well as the pages.
5. **GR054's raise text in the database is unchanged.** The operator reads CODE_MESSAGES.GR054, now "...can be up to 30 words. Paste the part that says this." The database still raises the old sentence, which pgTAP grants_p3_programs asserts. I left it to avoid a migration for an internal string; a later SQL task can align it.
6. **L40 relies on the browser.** It relies on the browser opening a closed `<details>` when a "Setup step N" link points into it. Chromium does this, and the e2e click-through passed. A browser that does not lands on the closed disclosure, one click away.
7. **L10's fallback is a heuristic.** A title outside the standard NOFO and NIH list is the run of capitalized words. A body sentence that opens with several capitalized words can still leak into a label, and a lone first word is kept. Headings already stored are not re-split; only their trailing punctuation is stripped on display. New splits change the heading text in the extract prompt's input, but nothing stored is re-read.
8. **Files I did not touch.** .superpowers/.../progress.md and docs/grants/phase-3-report.md were modified in this worktree by someone else while I worked. I did not stage them.

## Fix round 1

Brief: task-fr3-fix1-brief.md. Review: fr3-review.md. FIX BASE faf31b51d. Commit: e4123acbf. No SQL changed and nothing was pushed. progress.md and docs/grants/phase-3-report.md were not touched.

### Items

| Item | Where | What changed |
|---|---|---|
| M-1 | src/lib/grants/status.ts:124 (triggerWords), applications/[applicationId]/page.tsx:115 and the Findings meta line | checked_by has no foreign key: null means the worker, never a person ("null: the worker", 20261114002000). A "manual" check with no person is the worker running again a first check or an assessment that could not finish (grant-applications.ts:71 and :90, build-brief.ts:218). It now reads "run again automatically after a step could not finish", both in the history and in the Findings line. The history's by-line is back to `who(checked_by)`: "The automatic re-check" for the worker, the email for a person, "A former team member" only for a recorded person who is no longer on the team. One phrase fits all three paths, so nothing was added to the job payload. |
| M-2 | src/lib/grants/sources.ts:121 | needsAttention leaves out `fac` as it leaves out `licensed_database`. The header no longer names the Clearinghouse beside its "Nothing to do for now" card. The T3-a unit case now expects ["sam_listings", "nih_reporter"] and that fac is not counted. |
| M-3 | src/lib/grants/research/claims.ts:27, src/components/grants/claim-row.tsx (CLAIM_TIPS, "Builds on"), src/lib/grants/data.ts:1677 | claimLabel takes the claim's section. A verified fact whose every source is an award, or a comparable_awards statement with no readable source, is "Award record". One in that section that cites a customer fact stays "Verified fact". "Builds on (...)" now uses the cited claim's own display label: the claim source carries the cited claim's section and its references' kinds (award or other). CLAIM_TIPS.verified_fact reads "Rests on a confirmed fact of the customer or a finding of the eligibility check." |
| M-4 | src/lib/grants/guide/words.ts:88 (clientQuestions), strategy/page.tsx (claims passed with neededFactKey) | A missing item whose needed_fact_key is already asked as a missing fact is left out. The unit test that pinned the duplicate now expects one question. |
| M-5 | tests/e2e/grants-journey.spec.ts:549, :624 | Neither journey review records a deadline (the review form's deadline fields are never filled, and the cleanup at :189 deletes the spec's reviews), so each asserts "days left to the close date on the grant's record" alone. |
| M-6 | tests/e2e/grants-strategy.spec.ts:44, :119, the seed block | The seed now agrees with itself, as real code would make it. (1) The grant has `cost_sharing: false`, so the assessment's "The grant requires no cost share" (15 of 15) holds. professional_points are the ones professionalPoints gives this seed: budget_rule (the ceiling is a budget_rule statement), federal_award (grants_gov), and ai_rule_not_allowed (the grant's AI rule has source_changed_at, so it is not in force). There is no cost_share point, and POINTS lists the three texts. (2) The entity_type facts read "Type of organization: LLC", as claimFor builds it. The finding and the brief's eligibility claim say "this customer's type is LLC", as comparators.ts:58 does. The same fact text was fixed in the grants-applications, grants-coverage and grants-guided-journey seeds. (3) Package: 18 in hand of 22, with 4 package_missing rows: the objectives and budget confirmations and the brief's two open missing items, so the guide's 2 sit inside Readiness's 4. Every assertion was moved to the new values, none loosened: "18 of 22 in hand" plus "4 items not in hand yet, listed in How this is calculated.", the three POINTS, and the L48 note asserted inside the brief region. |
| 7a | docs/superpowers/specs/2026-11-15-grant-intelligence-phase-3-design.md:698 | One line under the §6.4 table: an award record keeps `verified_fact` in the data and shows as "Award record" (FR-3, L49). There are still five labels; "Award record" is a display name. |
| 7b | (no change) | L8's "found by staff" cannot be false for a data feed. Coverage programs are grant_program_details rows (data.ts:682). The only feed that writes them is the California portal, and every row it writes has coverage "state" and locations ["CA"] (discovery/ca-portal.ts:94, :100). Its grant_sources row is jurisdiction CA, coverage state (20261115000300:43). Its sync runs only once the source is approved (private.grant_source_usable, 20261115004500:192), and no function clears approved_at. So a live California row always sits in a cell where grant_coverage_sources counts that approved source, known ≥ 1, and the "No official source registered; … found by staff" words never apply to it. Test-data rows are counted apart. |
| 7c | src/components/grants/brief-sections.tsx:121, strategy/page.tsx | The L48 line now sits in the brief's "Proceed, investigate further, or decline" section, under its statements and above "Proposed in the brief", as a warning-toned line (the house style of the "Not reviewed by a grant professional" line). It is no longer a box under the whole brief. |

### RED and GREEN

- RED: 5 unit files (status, sources-page, claims, guide-words, the new claim-row), `Tests 7 failed | 101 passed (108)`:
  - triggerWords is not a function (M-1);
  - the T3-a case still counted fac (M-2);
  - claimLabel with an empty source list in comparable_awards, Builds on (Award record), the unreadable comparable award, and the tip (M-3);
  - clientQuestions asked the employee count twice (M-4).
- GREEN: the same 5 files, 108 passed.

### Runs

| Run | Command | Result |
|---|---|---|
| Unit, all | `npm test` (once) | 569 files: 568 passed, 1 failed. Tests: 12,820 passed, 2 failed (demo-safety, P5's 2) |
| Integration (data.ts changed) | `npx vitest run --config vitest.integration.config.ts tests/integration/grants --maxWorkers=1` | 17 files, 229 passed |
| Typecheck | `NODE_OPTIONS=--max-old-space-size=8192 npm run typecheck` | clean |
| Lint | `npx eslint` on every changed .ts and .tsx file and the new test | clean |
| e2e, one run | `ANTHROPIC_MOCK_PORT=4792 OFFICIAL_DOCS_MOCK_PORT=4788 RESEND_MOCK_PORT=4796 npx playwright test tests/e2e/grants-strategy.spec.ts tests/e2e/grants-guided-journey.spec.ts tests/e2e/grants-journey.spec.ts tests/e2e/grants-sources.spec.ts tests/e2e/grants-coverage.spec.ts tests/e2e/grants-applications.spec.ts --workers=1` | 51 passed (11.2 min) |

The webServer stopped once on the Next.js upgrade notice before any test ran. I reran the same command; no `next upgrade` was run. A first integration launch had a 175 s cap I put on it by mistake, so I stopped it before it finished and reran it without the cap; only the full run is counted. Another session's integration run (the release-1 worktree) was running on the same local database at the time. I left it alone, and mine passed whole.

### Screenshots retaken

- Phase 3 folder (10 files, each with its -phone twin): t37-application, t37-strategy, t37-approve, coverage, coverage-find.
- Phase 2 folder (48 files): application, application-closed, application-judgement, applications, find-grants, journey-* (14), sources, sources-agency, sources-approve, sources-watch-stopped, sources-watched.

I checked by eye: t37-approve-phone (the L48 line under the recommendation) and t37-application-phone (Readiness "18 of 22 in hand" with "4 items not in hand yet", cost share 15 of 15, and the Findings line "run again automatically after a step could not finish").

### Concerns

1. **The t37 shots now read "run again automatically after a step could not finish".** The strategy seed saves its checks with `trigger: "manual"` and no person, which is exactly what the worker's re-check saves. That is the true reading of that data. A seed meant to stand for a person's check would need a checked_by.
2. **M-6 went further than the three named items.** I also set professional_points to what real code gives this seed (budget_rule, federal_award, ai_rule_not_allowed), not only to drop cost_share. So t37-strategy and t37-approve now list three points.
3. **One seed outside the run was left alone.** grants-review.spec.ts still seeds "An LLC". It is not in this round's run list and none of the t37 screens use it.

### Follow-up (ruling FR-ag)

- Commit 3a33969e9. The strategy spec's `check` helper (tests/e2e/grants-strategy.spec.ts:105) now saves `checked_by` as staff S1, using the spec's own lookup `(select id from auth.users where email = '${s1Email}')`, the one its seed already uses for v_s1. It keeps `trigger: 'manual'`. Every seeded check goes through this helper.
- The spec had no assertion on the history words, so no assertion changed.
- The t37-application retake now reads "Checked … (run by a person)" in Findings, and "Checked: Needs verification (run by a person)" with "e2e-grant-strategy-s1@example.com" in History. That settles concern 1 above.
- Run: `ANTHROPIC_MOCK_PORT=4792 OFFICIAL_DOCS_MOCK_PORT=4788 RESEND_MOCK_PORT=4796 npx playwright test tests/e2e/grants-strategy.spec.ts --workers=1` gave 13 passed (4.6 min). The webServer first stopped on the Next.js upgrade notice; I reran the same command and ran no upgrade.
- Retaken: t37-application, t37-strategy, t37-approve, each with its -phone twin.
