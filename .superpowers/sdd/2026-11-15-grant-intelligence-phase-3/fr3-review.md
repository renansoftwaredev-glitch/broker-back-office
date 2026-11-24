# FR-3 review (b91952c62..faf31b51d)

Read: task-fr3-brief.md, screens-review.md, task-fr3-report.md, the review diff, spec §4.7, §6.4, §9.1, §11.1, and the retakes t37-application, t37-approve, coverage-find-phone, programs-review, research-draft and sources-ai-rules (the top, rule and failed-jobs crops). No test was run. Nothing in the tree was changed.

### Finding Verdicts

- L7 ADDRESSED: src/components/grants/workspace-tabs.tsx:21. The component has one user, the workspace layout. On coverage-find-phone the "Find grants" tab is now fully in view.
- L8 ADDRESSED: src/lib/grants/discovery/coverage.ts:64, with a unit case. The test-data row already carried TestDataTag.
- L9 ADDRESSED: tests/e2e/grants-drafted-rules.spec.ts:50 (`nextjs-portal` style). next.config is untouched.
- L10 ADDRESSED: src/lib/grants/research/split.ts:81 (labelOf/titleOf) and research-progress.tsx:111 (strips a trailing ".:"). The unit cases fail on the old code. The research-draft retake reads "Section G. Federal Awarding Agency Contacts: Could not read this section…".
- L11 ADDRESSED: src/lib/grants/status.ts:121 (unsettledWords) and three-results.tsx:28. The words come from the check's own findings. The unit cases are new. The retake shows the no-reason line with its next step.
- L12 ADDRESSED: guide/words.ts:100 and assess/index.ts:53. The two counts now name different things. In the real code the guide's open gaps are a subset of Readiness's not-in-hand items (assess/run.ts evidence_gaps uses openGapIds), so with real data the readiness number is never lower than the guide's.
- L13 RULED: status.ts:115. Two deadlines are kept, and each says which deadline it counts to.
- L14 ADDRESSED: assess/match.ts:129, research/brief.ts:312, assess/run.ts:171. Before the fix, both places already applied the same rule inline: the brief reads approved rules from source_field or approved_hash, which is the engine's `approved`. So this is a refactor plus a guard test, and the contradiction on the retake comes from the seed (see below).
- L16 ADDRESSED: find/page.tsx:92 and finder-filters.tsx:53. It wraps on phone.
- L17 ADDRESSED: find/page.tsx:35. The e2e region names were updated to the new words, not loosened.
- L18 ADDRESSED: coverage.ts:15 and coverage/page.tsx:43.
- L19 RULED.
- L20 ADDRESSED (no link, accepted): knowledge/page.tsx:253.
- L21 ADDRESSED: knowledge/page.tsx:253.
- L22 ADDRESSED: knowledge/page.tsx:240, with an e2e assertion.
- L23 ADDRESSED: programs/grant/[opportunityId]/page.tsx:54.
- L24 ADDRESSED: same file, :66.
- L25 ADDRESSED: programs/page.tsx:129. Review is a link for admins only, because staff get a 404 there.
- L26 ADDRESSED: program-words.ts:53, review/page.tsx:108, manual-grant-form.tsx:218 and data.ts (`source_status` read). I checked that Approve cannot pass a program with no check. Review's "Grants waiting" list is exactly the pending grants without grant_program_details (data.ts:515). grant_program_verify always inserts details (20261115004410:264). private.grant_program_evidence (004360:29) refuses only a staff grant marked open or upcoming. So `approveOff(source_status)` matches the server exactly, and GR039/GR056 still refuse on the server. The button stays focusable and is described by its reason. The unit case is new. The programs-review retake shows Approve dimmed with the reason under it.
- L27 ADDRESSED: review/page.tsx:288.
- L28 ADDRESSED: review/page.tsx:99.
- L29 ADDRESSED: research-progress.tsx:90.
- L30 ADDRESSED: profile-items.tsx:22.
- L31 ADDRESSED: sources-read.tsx:38. The retake shows "Not fetched yet" for the official page.
- L32 ADDRESSED: awards/patterns.ts:100 and award-records.tsx:78, with unit and e2e coverage.
- L33 ADDRESSED: award-records.tsx.
- L34 ADDRESSED: ai-rule-panel.tsx:114.
- L35 ADDRESSED as asked ("name the two"): sources.ts:119 and sources/page.tsx:174. See M-2.
- L36 ADDRESSED: sources/page.tsx:131.
- L37 ADDRESSED: sources.ts:129 (failureWords), with unit cases covering each kind and code. The retake shows the plain cause, the next step and the code at the end.
- L38 ADDRESSED: ai-rule-form.tsx:67. The words stay right after a save, which is true.
- L39 ADDRESSED: sources/page.tsx:34 and setup-steps.ts:124.
- L40 ADDRESSED: sources/page.tsx:353. Links like "Setup step N" and the malware card's "setup step 3" rely on the browser opening a closed `<details>`; Chromium does.
- L41 ADDRESSED: status.ts:115 ("needs 21 days").
- L42 ADDRESSED: findings-table.tsx:79.
- L43 ADDRESSED, with a new false statement: applications/[applicationId]/page.tsx:119. See M-1.
- L44 RULED (not a defect), and the claim holds. Spec §11.1 line 979 gives the display "Match: 52 of 70 points assessed. 30 points not assessed yet." The retake shows "Match: 25 of 25 points assessed. 75 points not assessed yet. Provisional…", with no band.
- L45 RULED (test data). See the data section below.
- L46 ADDRESSED as ruled: guide-steps.tsx:53.
- L47 ADDRESSED: guide/words.ts:87 and strategy/page.tsx:122. The t37-approve retake lists only "Confirm the number of employees on the latest payroll." See M-4.
- L48 ADDRESSED (wording accepted): strategy-state.ts (acceptedSinceBuilt) and strategy/page.tsx:232. The unit case is new, and the retake shows the line.
- L49 ADDRESSED for the screen: claims.ts:21/:32 and claim-row.tsx:119. The retake shows "Award record" and "$40,000". The stored claim_type stays verified_fact. See M-3 for the paths that can still show "Verified fact".
- L50 ADDRESSED: term-tip.tsx:44.
- L51 ADDRESSED: program-verify-form.tsx:30 and CODE_MESSAGES.GR054. The database text is unchanged (accepted).

Tests for the logic changes (L10–L14, L26, L48, L49): each has a unit case against a new or changed function, so each fails on the old code. L14's "never disagree" test guards an equivalence that already held before the fix. L44 has no change, so it has no test.

Words: no AI vendor names appear in the diff. It has no promises or odds, and none of "winning", "winners", "successful proposal" or "successful application".

### The data-contradiction concern

- **L14 cost share. Data only.** On real data the screen is consistent, so this is not Important. The seed writes the assessment's cost_share component by hand ("The grant requires no cost share", grants-strategy.spec.ts:111) and, separately, the brief's `professional_points` `["cost_share", …]` (:247). The seeded grant has no `cost_sharing` set and no cost_share rule, so real code would give neither of the two. In real code, both run through costShareRequired over the same approved rules and the grant's field. If those inputs change, the grant's content hash or check changes and the brief goes stale, and the strategy page hides a stale brief's points. On t37-approve the assessments row reads "Being recalculated", so the contradiction shows only on t37-strategy.
- **L45 "An LLC". Data only.** Real fact claims come from claimFor (wizard.ts:262), "Type of organization: LLC" built from ENTITY_WORDS. The engine's explanations say "this customer's type is LLC" (comparators.ts:58). "An LLC" is the seed's claim and explanation text (grants-strategy.spec.ts:187, :242, :252).
- **"14 of 22" against "1 item not in hand yet". Data only.** packageCount (assess/package.ts) derives `missing` from the same items as `inHand` and `total`, so real data gives inHand + missing = total ("14 of 22" would come with "8 items not in hand yet"). The seed stores 14/22 with a one-row `package_missing` (:114, :118).

All three screens report their stored data truly. The contradictions are in the seed. One process point remains: Renan will see these retakes, and he cannot tell seeded nonsense from a defect. Before the walk-through, either make the strategy spec's seed self-consistent (this fixes no finding, because the code was already right) or put a caption on t37-strategy, t37-application and t37-approve saying these numbers are hand-seeded (M-6).

### New Breakage in the Fix Diff

- **M-1 (Minor). L43 now names a person who may not exist.** The recheck job saves `trigger: "manual"` with `checked_by: null` (jobs/recheck.ts:25). Three paths queue such a manual re-check: grant-applications.ts:71 and :90 (the first check or the assessment failed) and build-brief.ts:218. Those checks now read "A former team member", which is false. The old text, "The automatic re-check", was also wrong, so this is no worse in kind, but it is a new specific falsehood. Fix: say who ran it only when checked_by was set and the user is gone, for example by keeping the actor in the job payload, or use neutral words such as "Run again after a failed check".
- **M-2 (Minor). Sources header against the Clearinghouse card.** The header says "2 sources need attention: Federal Audit Clearinghouse, SAM.gov…", while the Clearinghouse card now says "Nothing to do for now: no connector is built yet." That is two opposite statements on one screen. needsAttention should leave out `fac` as it leaves out `licensed_database` (sources.ts:119), and the T3-a unit case would change with it.
- **M-3 (Minor). L49 edges where "Verified fact" still shows on an award record.**
  - claimLabel needs at least one source, and every source of kind award. A comparable_awards claim whose award row is not readable (data.ts:1833 drops it) has no sources, so it falls back to "Verified fact". Keying on `section === "comparable_awards"` as well would close this.
  - claim-row.tsx:93 prints "Builds on (Verified fact)" for an analysis that cites a comparable-award claim.
  - CLAIM_TIPS.verified_fact still says "…or an award record".
- **M-4 (Minor). L47 can ask the same thing twice.** clientQuestions now adds open missing-evidence claims next to the missing-fact questions. A gap with needed_fact_key "employees" yields both "Please tell us: Number of employees." and "Confirm the number of employees…". The unit test at guide-words.test.ts:3424 pins this duplicate. Fix: drop a gap claim whose needed_fact_key is already in missingFactKeys.
- **M-5 (Minor, test).** grants-journey.spec.ts:2861/:2884 now accept either deadline phrase. This is a small loosening. Each of those tests knows whether a rules-review deadline exists, so each should assert its one phrase. grants-programs.spec.ts no longer drives the GR039 refusal through the UI. The refusal stays covered in pgTAP, and the new assertions are stronger for the button, so this is acceptable.
- **M-6 (Minor, process).** The seeded contradictions above stay on the screenshots that go to the owner.
- Shared components:
  - workspace-tabs.tsx has one user. Its resize listener only scrolls when the active tab is out of view.
  - Termed (term-tip.tsx) is used widely. The change keeps the term's opening punctuation with the term in a nowrap span. A long token right before a term, such as a URL, could now overflow on a phone. I did not see this on the reviewed retakes.
  - `Patterns` now backs both award-pattern lists, and both e2e specs were updated.
  - GrantDecision's new prop defaults to null, so its other callers are unchanged.

### Out-of-Scope Observations

- Spec §6.4 (line 692) defines `verified_fact` as covering "an official data record (an award record…)" and speaks of five labels. The screen now shows a sixth display label, "Award record". The spec needs a line saying this so it does not contradict the screen.
- L8's words say "found by staff". If a coverage cell ever counts programs from a data feed (for example the California portal) with no registered source, those words would be wrong. I did not verify this.
- The L48 note sits under the whole brief, far from the "Investigate further: get the letter of support…" recommendation it qualifies.

### Verdict

**APPROVE with minor follow-ups.** Every Important finding (L7–L14) is fixed, or is ruled with evidence that holds. L26 matches the server's refusal exactly, and the words are clean. The three seeded contradictions are in the data only. Open: Important 0, Minor 6 (M-1 to M-6). M-1 and M-2 are worth fixing before Renan's walk-through, because each puts a false or contradictory line on screen.
