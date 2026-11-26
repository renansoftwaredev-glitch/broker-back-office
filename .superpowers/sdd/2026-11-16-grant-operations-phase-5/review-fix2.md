# Combined re-review of fix round 2 (e95b95bd6..a0218f5bf), fresh opus reviewer, 2026-11-25

Critical: none. Important: 2. Minor: 9. Read at a0218f5bf only; ran nothing.

## Important
**I1. M-g sends the disclosure step from the Strategy page to the wrong place (regression of this round).** `src/lib/grants/ops/guide.ts:39`, `strategy/page.tsx:114`, `applications/[applicationId]/page.tsx:153`. The disclosure step's link is the application page (`guide/steps.ts:75`, `disclosure: app`); `fromAnotherPage` turns every such link into `#application-actions` (Withdraw and Check eligibility). The application page's own list sends it to `#disclosure`. Fix: one shared anchor map `{ disclosure: "#disclosure", "*": "#application-actions" }` used by `page.tsx:153` and `fromAnotherPage` (which then needs the step's key); disclosure case in the unit test.

**I2. "Review this grant record" links to a page with no review control.** `findings.ts:30`, `:57`; grant page `grants/[opportunityId]/page.tsx:117-129`. A staff-entered grant whose re-check fell due (Open or Upcoming: 7 days after its official page was seen, `review/page.tsx:226`) is reachable while written. The grant page shows only the review state and "Check its official page". The decision control is only in the queue on the Review page (`manual-grant-form.tsx:288`, `/grants/review`); an Open or Upcoming grant first needs staff to check its official page again on its verification screen. Fix: link `/clients/X/grants/review#rechecks` (it shows the decision or "Waiting for staff to check its official page again" with the link to the verification screen).

## Minor
- **m1** "Find the close date on the official page" and "Check the closing time on the official page" (`decide.ts:14-15`) end only when the agency's approved requirement review records a deadline (`status.ts:28-31`); that is on the requirements page, approved by an owner or admin. The step names "you" and links the grant page (one hop away, "Open the requirement review" at `:242`). Fix: link the requirements page, owner or admin.
- **m2** `decide.ts:67` gives a kind `applicant_type` finding the action "Refresh the record from its source": no link (`findingWay` null), no who; reading the record again builds no rule, so the words are wrong.
- **m3** `findings-table.tsx:30` still says "out of date: confirm it again" beside "Record a new judgement". Fix: "out of date: record a new judgement".
- **m4** `grant-versions.ts:129` maps every 22023 to "This package is not the one released last, or the application is no longer at client review", false for the new refusal. Fix: the DB's own words when hint is `package` and the cause is the newer upload.
- **m5** `grant_version_begin` (`20261125004300:101-110`) looks for its own version only after `grant_release_export`: after a newer upload, asking again for the release's own version is refused, while `grant_version_from_release` returns it. No UI sends platform_export to grant_version_begin, but the action accepts it (`grant-versions.ts:78`). Fix: lookup first, in a later migration.
- **m6** download fallback name for a package that is no version (`api/grants/exports/[exportId]/route.ts:89`) uses the grant title only.
- **m7** the client's file name carries the CRM company name (`20261125004400:52-54`), not the applicant's legal name the package itself uses; internal notes in a company name would reach the client. Product call, not a leak (only the application's own workspace).
- **m8** `writing-check.test.ts:209` marks every queued or running public job on the shared stack as failed, never restores; with 2 workers another file's job can fail. Fix: only this record's `fetch_detail` job, or restore in `finally`.
- **m9** no test reaches `withdrawnSource` in `snapshot.ts:106` or the `upload_withdrawn` mapping in `ops-sections.tsx:130`; `fromAnotherPage` test has no disclosure case.

## Status
Fully done: M-a, M-b, M-c, M-d (m6, m7 noted), M-e (m9), M-f (m4), M-h, M-i, M-k. Partial: I-A (I2, m1, m2, plus round 3's parts), M-g (I1), M-j (m3).

## Checked and right
`grant_version_add`, `grant_release_export`, `grant_client_approval_record` bodies: only named lines differ; `grant_package_name` only as named; grants, revokes, `search_path ''`, no dynamic SQL, no table/policy/RLS change. Package name `[A-Za-z0-9-]` plus suffix, at most about 105 characters, letter map equals `asciiName` for all 16 letters, never null, seen only by workspace reach and the customer's own contacts. M-f refusal cannot block a real release; one live version at a time; `grant_package_waiting` same rule; after the upload is withdrawn the release is usable again. M-b only writer of evidence. M-c both hashes, C-2 1.4. M-h React `cache` per request (docs `01-app/01-getting-started/06-fetching-data.md:604`), keyed by caller's client, no cross-user reach. M-i identical query, same rows under RLS. New tests fail without their fixes.

Not checked: vitest, pgTAP, e2e; React cache at runtime; Release page rendering; dev error page; verification-screen-to-Review flow; whether a requirement review must be approved again after its deadline changes.

## Controller rulings (2026-11-25)
All into fix round 3 (sent to the round 3 builder). m7: the file name uses the applicant's legal name the package itself uses (the company name only when no legal name is on file).
