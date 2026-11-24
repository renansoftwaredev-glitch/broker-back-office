# FR-3 fix round 1 (ruling FR-af)

Read the review first: fr3-review.md in this folder. FIX BASE is faf31b51d. Renan sees these screens next. Each item below puts a false or contradictory line on screen, or a seeded one on a screenshot.

## Changes

1. **M-1.** A re-check queued by the system (`trigger: "manual"`, `checked_by: null`; see jobs/recheck.ts:25, grant-applications.ts:71 and :90, build-brief.ts:218) never reads "A former team member".
   - Name a person only when `checked_by` was set and that user is gone.
   - Otherwise use neutral true words, such as "Run again after a failed check" or "Run again before the brief", whichever fits the trigger. Carry the reason in the job payload if needed.
   - Unit case, RED first.
2. **M-2.** `needsAttention` (sources.ts:119) leaves out `fac`, as it leaves out `licensed_database`. Its card says "Nothing to do for now". Update the T3-a unit case.
3. **M-3.** "Verified fact" never shows on an award record. Fix all three of these:
   - `claimLabel` also keys on `section === "comparable_awards"`, so a claim whose award row cannot be read still gets the award label;
   - claim-row.tsx:93's "Builds on (...)" uses the cited claim's own display label;
   - `CLAIM_TIPS.verified_fact` no longer says "or an award record".
   Unit cases, RED first.
4. **M-4.** `clientQuestions` drops a gap claim whose `needed_fact_key` is already in `missingFactKeys`, so a question is never asked twice. Fix the unit test at guide-words.test.ts:3424 that pins the duplicate, RED first.
5. **M-5.** grants-journey.spec.ts:2861 and :2884 each assert their one deadline phrase. Each test knows whether a rules-review deadline exists.
6. **M-6. Make the seeded data self-consistent.** In tests/e2e/grants-strategy.spec.ts (and any spec or seed behind t37-strategy, t37-application and t37-approve), the hand-seeded rows must agree with one another, as real code would make them:
   - cost share: the assessment's component and the brief's `professional_points` agree;
   - the organization type reads "LLC", as `claimFor` and ENTITY_WORDS build it, never "An LLC";
   - the package counts: `inHand + missing = total`, with as many `package_missing` rows as `missing`.

   This changes test data only. The code is already right (review, "The data-contradiction concern"). Keep every assertion meaningful: update each one to the new consistent values, never loosen it.
7. **The review's out-of-scope notes:**
   - **(a)** Add one line to spec §6.4, near line 692 of docs/superpowers/specs/2026-11-15-grant-intelligence-phase-3-design.md: an award record keeps the `verified_fact` label in the data, and the screen shows it as "Award record" (FR-3, L49). There are still five labels; "Award record" is a display name.
   - **(b)** Check L8's "found by staff". If any coverage cell can count programs from a data feed with no registered source (the California portal, say), word it truthfully for that source. Otherwise, say in the report why it cannot happen.
   - **(c)** Move the L48 note next to the recommendation it qualifies, in the house layout.

## Rules

- No SQL is expected. If any is needed, it goes in a new migration `20261115005400_grants_screen_fixes.sql` with the whole-function rule.
- Words name no AI vendor, promise nothing and give no odds. Never write "winning", "winners", "successful proposal" or "successful application".
- Runs:
  - the changed unit files, then the full `npm test` once (only P5's 2 may fail);
  - grants integration at --maxWorkers=1, if any server code changed;
  - typecheck and lint;
  - then, in one playwright run at 1 worker on ANTHROPIC_MOCK_PORT=4792 OFFICIAL_DOCS_MOCK_PORT=4788 RESEND_MOCK_PORT=4796: grants-strategy, grants-guided-journey, grants-journey, grants-sources, grants-coverage and grants-applications. This retakes their screenshots.
- Never run the full e2e suite. Never touch the e2e lock. Never run `next upgrade`; rerun the same command if the webServer stops on its notice.
- Commit by path: `fix(grants): screen fix round 1 (true re-check words, one attention count, award labels, no question twice, consistent seed)`, then a blank line, then `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Append "## Fix round 1" to task-fr3-report.md. List each item with its file:line, its RED and GREEN lines, the run counts and the screenshots retaken.
