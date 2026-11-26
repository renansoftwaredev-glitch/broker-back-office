# Fix round 1 for B4, B5 and B6

Work in this worktree, branch `claude/grant-operations-p5`, at its tip (the merge of merge/grant-p3 7a896fe81). Two fresh reviews found no Critical, 2 + 8 Important and 5 + 12 Minor. Every one below is ruled FIX unless it says otherwise. Read first: `task-b4-b5-b6-brief.md`, the design `docs/superpowers/specs/2026-11-24-grant-operations-phase-5-bridges-b4-b5.md`, `review-b456-security.md` (full text of S-findings), `task-b4-b5-b6-report.md`. Failing test first for each (pgTAP, unit, integration or e2e as fits), then the smallest change. New migrations only: `20261125004300` and up. Re-create a function whole from its newest body and change only the named lines; keep its grants.

Renan's rule that binds all of it: the operator knows nothing about grants. At every state there is exactly one next step, it can be done by the person it names, at the place it links to, and the database allows it. No two pages disagree.

"app dir" = `src/app/(app)/clients/[clientId]/grants/applications/[applicationId]/`.

## From the security review
- **S I-1** `grant_brief_submit`: a brief already submitted is refused (22023, the same words style as today's) while the application is being written. pgTAP line.
- **S I-2** The releaser's note is reused as the internal approval note only when the release sign-off's `recorded_by` is the caller. Otherwise the registration passes no note, the approval asks the presser in their own words (GR516 when the checklist is incomplete, the existing "Approve for the client" step), and the page says the package is a version and what is next. Integration test: owner A releases with the registration failing, admin B presses.
- **S M-1** `grant_version_begin` refuses `platform_export` for anyone who is not an owner or admin (GR004). `grants_ops_bridge_releases.test.sql:205` changes.
- **S M-2 and spec M4** A document of kind `platform_export` is never the client's written approval (GR506 in `grant_client_approval_release()`), and the disclosure's evidence list (`app dir/page.tsx:91-93`) leaves it out. If the disclosure's own database function takes evidence too, it refuses it there as well.
- **S M-3** A request for the client's e-signature of an old version is refused (GR504, its words) before anything is sent, when the newest consumed client package has no version and is newer than the version.
- **S M-4 and spec I7** The name and the fingerprint in the approval statement are those of the file the client gets. The download of a released client package is served under the version's `file_name`; for a platform export the statement shows the first 12 characters of `grant_exports.content_hash` (the hash of the file the client holds), and the version line on the page shows the same name and the same characters. Make `file_name` a name a person can recognise (the customer or application title and "client package", with the version number), the same everywhere. Nothing of this is live, so the statement version stays `p5-approval-1`.
- S M-5 (lock order, predates): carry C617, leave.

## From the spec review
- **I1** A closed grant at drafting or internal review: on the platform track the one step is Withdraw (with the guide's words for a closed grant), never "Build the brief again" or "Check eligibility again". `s.closed` leaves `recheck`, `rebuild` and `again`. The Writing page agrees.
- **I2** Needs verification at the writing stages: the step must lead somewhere that ends it. When what the latest check lists needs a person (a judgement to confirm again, a fact to confirm or fill in, a rule waiting for approval, a stale source), the step says so, names who can do it, and links to that place (`#findings-heading`, or the profile or review page that the finding already links). "Check eligibility again" is the step only when a new check can change the answer (the inputs changed after the latest check and no check is queued). While a check is queued the step says it is running. The Strategy page's status line and `W.held.not_eligible` take their words from the guide's current step, so they never differ. Look at what Phase 3's findings panel already says per finding before writing anything new.
- **I3** Platform track, client review, the newest released package's version withdrawn: the step is "Change the text and release it again" with `rewriteHref`, never "Upload the final file" (an upload stays possible lower on the page, B4-f).
- **I4** For a platform export the client's decision time is compared with the release (`grant_exports.consumed_at`), cut to the minute, in the database and in the action: a decision in the same minute or later is taken. The refusal names that time in the client's time zone and says "before this package was released". Check the e-signature path's rule the same way. An uploaded file keeps its rule, cut to the minute too if a person can hit it.
- **I5** Own words for a platform export whose fingerprint fails: what happened, "Check again" first, and if the file is gone "Send the writing back to drafting and release it again" with the link. Never "Upload the final file".
- **I6** The Plan, Budget, Section and Review pages use the Writing page's `changed` words and way (one shared helper), so no page offers "Take the new research" when Phase 3 holds it back; from submitted on nothing is shown (B6-d), and at client review and ready to submit only B6-d's notes.
- **I8** The full journey: no write as the database owner stands in for a button. Facts are changed through the Facts form, and needs verification comes from a real edit (a fact left to expire or a judgement by hand). New browser coverage, in this spec or a second one that reuses `live-journey.ts`: the pending registration and its button (make the storage or the rpc fail with a mock or a trigger in a test-only way that leaves no production switch), changes asked for and the second release, a withdrawn version, and B6 at internal review. Keep each spec's clean-up.
- **M1** "Share it with the client" and "Waiting for the client's written approval" show only at client review.
- **M2** No step numbers on the Strategy page's and the short lists' writing steps (or the same list as the application page); the titles equal.
- **M3** "Something the brief rests on changed" (with the true reason the Strategy page gives, if it is at hand) in place of "A fact changed".
- **M5** In an archived workspace the Versions section says it is archived, not that an owner is needed.
- **M6** The Release page's "an owner or admin uses it on the application page" only while the button exists.
- **M7** `grant_ops_daily` reminds the owners and admins of a released package that is no version after a day, with a link to the application; My grant work lists it as theirs. Re-create from the newest body.
- **M8** The notes respect the track, and with an ineligible decision at client review there is one instruction.
- **M9** The approval notice's words fit the stage: at internal review it says to send the writing back to drafting first, then take the new research (look at what Phase 4's take path really needs there).
- **M10** Assertions that cannot fail are made to fail on a wrong answer; B5's browser figures use entries on different days (set by the seed, as `seed-grants-ops.ts` does); the refused take (GR100) check is back.
- **M11** `DOC_KIND_LABELS.platform_export` is "Client package" (true for a released and an unreleased one); Documents, Retention and Versions use that name.
- **M12** "1 section." and the badge of a released section says it is released.

Also: spec D "every page of the flow" at 1280 px and 390 px with axe for the new states; screenshots to `screens/`.

Update the design document (B4-c, B4-k, B6-c, B6-d and new rows for what changed) and the contracts document where C-2 changes.

## Checks at the end
`npx supabase db reset`, seeds (packs, demo, grants, grant-writer, grants-ops), `test:db` (all), typecheck, lint, `npm test`, `npm run test:int -- --maxWorkers=2`, `eval:grants`, `npm run build`, every grant e2e spec at 1 worker (`tests/e2e/grants*`, `tests/e2e/grants/**`) after a fresh reset and seeds, in ONE run on the final code tip. A failure that passes alone is a load flake: name it. The two demo-safety port unit tests are the baseline here. The outreach pgTAP date bomb is fixed in the merge.

Rules: stack AI_CRM_Platform_GrantOps (603xx), app 3600, mock ports 4880-4891 as `task-merge-p4-report.md` names them; MAILPIT_URL=http://127.0.0.1:60324; NODE_OPTIONS=--max-old-space-size=8192. Never the full e2e suite, never the e2e lock, never `next upgrade` (its notice is information only). No paid or live calls. Never read `.env.local` or `.demo/login.md`. Never push, stash, force, `git add -A`, kill a process you did not start, or touch another worktree or stack. Do not edit progress.md. No subagents. Long commands go in the background with a log file. Skills first: karpathy-guidelines, test-driven-development, systematic-debugging, supabase-postgres-best-practices, verification-before-completion, accessibility. This is NOT the Next.js you know: read `node_modules/next/dist/docs/` for what you touch.

Commits by path, in small logical steps, messages `fix(grants-ops): ...`, each ending with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

Return: status; commits; a table of each finding with what was done and the test that fails without it; decisions you made with their cost if wrong; runs with counts and each failure named; concerns. You cannot write report files; the controller saves your text.
