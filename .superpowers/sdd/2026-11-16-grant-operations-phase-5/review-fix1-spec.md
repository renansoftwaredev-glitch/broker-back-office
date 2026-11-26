# Spec re-review of fix round 1 (a92c67127..279ac978f), fresh opus reviewer, 2026-11-25

Critical: none. Important: 1. Minor: 11. Fully done: S I-1, S I-2, S M-1, S M-3, I1, I3, I4, I5, I6, M1, M2, M3, M5 to M12. I8 done as specs (the final run was not all green; writer-editor:370 and writer-review:360 were a Next dev error page under axe, "not obviously load"). Partial: I2 (I-A, M-a), S M-2 (M-b), S M-4 (M-c, M-d).

## Important
**I-A. A grant record that needs checking again is a dead end while written.** `src/lib/grants/findings.ts:21-31`, `:51-52`. Drafting or internal review, Needs verification, finding kind `source` ("Refresh the record from its source", "Review this grant record", "Find the close date"): the step names an owner or admin and links "See what the check lists"; the findings table has no link for it (`findingWay` null); no page has a control with those words. Really done on the grant's page: a live Grants.gov record is read again when the page opens and the detail is over a day old (`detailDue` + `after()`); a staff record is reviewed there by an owner or admin (`grant_opportunity_review`, GR004 for others). `tests/integration/grants/writing-check.test.ts:174` locks in the current behaviour. Fix: grant page in `links`; for kind `source` return `{ label: f.action, href: <grant page>, whole: true }`; who "you" for `stale`, owner or admin for "Review this grant record". Not proven: that opening the grant page always refreshes `last_verified_at`.

## Minor
- **M-a** `findings.ts:14` `rulePending` matches only "Approve or reject this rule"; the size-standard finding says "Approve or reject the size standard rule" (comparators.ts:125), so the guide names "you". Fix: test `f.cause === "rule_pending"`.
- **M-b** (= security m1) a package can be evidence of a "changes requested" record (`20261125004000:258` trigger only on approved). Fix in `grant_client_approval_record` evidence block (`4300:281`).
- **M-c** (= security m3) `fingerprint_approved` (`4300:294`) is the sealed file's hash; the statement names `content_hash`. Fix: C-2 says so, or `content_hash` in the approval's audit row.
- **M-d** (= security m4, plus) `grant_package_name` (`4300:18-26`) turns ß, æ, ø, ł into "-" where `asciiName` maps them; the comment is wrong; the name uses the grant title only, so two customers' packages for one grant share a name (the brief asked for the customer or application title).
- **M-e** `next-step.ts:100`, `versions-section.tsx:105` say "The version the release made was withdrawn" also when the withdrawn current version was a hand upload made after the release. Fix: read the withdrawn version's source.
- **M-f** (with security m2) `versions-section.tsx:75` shows "Use the released package" whenever `released` is set, also `next: false` after a newer hand upload; pressing it replaces that upload (against B4-f). The Release page names the button too; My grant work and the reminder leave it out (B4-o). Fix: only when `released.next`; Release page `use` = "none" then.
- **M-g** Strategy page: Withdraw and Check eligibility again link the top of the application page in the guide list (`strategy/page.tsx:122-123`) and `#application-actions` in the status line (`:162`). Fix: map `href === appHref` to `withdraw` in the same map.
- **M-h** the engine runs about three times per page for a written application not Eligible (`writingChecks` from the page, from `inputCurrent → packetIsCurrent → stateOf`, from `phase3Ready → getWriterPacket`, `packet.ts:142`); `packetIsCurrent` never uses `check`.
- **M-i** `runCheck` reads at most 20 requirement reviews (`check-service.ts:213`); `writing-check.ts:46` reads all. Fix: `.limit(20)`.
- **M-j** internal review, nothing held back: the note says "Take the new research to go on" but links "Send back to drafting" (`writer/guide/steps.ts:71`). "Confirm the judgement again" leads to a panel that records a new judgement; no confirm button for an outdated one (`judgement-panel.tsx:62`).
- **M-k** `release-loops.spec.ts:41` creates the test-only function without `revoke execute ... from public`; a killed run can fail `function_grants` until the next run.

## Decisions
"Could the check answer differently": right, within B6-g (caveats M-h, M-i). Who acts on a stopped step: right. Package name: partly (M-d). The rest fine.

Not checked: e2e, full suites, screenshots, axe, integration, local DB queries, speed.

## Controller rulings (2026-11-25)
All fixed in fix round 2 (`task-b456-fix-2-brief.md`), with the security re-review's m1 to m4.
