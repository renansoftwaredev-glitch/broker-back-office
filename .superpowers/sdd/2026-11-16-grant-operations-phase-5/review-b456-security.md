# Security review: B4, B5, B6 (35aee4c06..7e1aae0bc), fresh opus reviewer, 2026-11-25

Critical: none. Important: 2. Minor: 5. Probes ran in begin/rollback on the GrantOps stack.

## Important

**I-1. A submitted brief can be submitted again without limit while the application is being written.** `20261125004200_grants_brief_while_writing.sql:124-132`. The replaced body stopped a second submission because the stage had moved. At drafting and internal review nothing moves, so that stop is gone. Any assigned staff member can overwrite `submitted_by` and `submitted_at` and reopen the admins' notice. Probe: staff AS submitted, a second staff member called `grant_brief_submit` three times; `submitted_by` became the second person, 4 `grant_brief.submit` audit rows, the admin's notice had `repeats = 4`. At `strategy_approval` the same call gave 22023. Fix: after the stage check, `if private.grant_brief_while_writing(v_app) and v_brief.submitted_at is not null then raise … errcode '22023'`. One pgTAP line.

**I-2. "Use the released package" records one person's words as another person's approval.** `src/lib/actions/grant-versions.ts:118-121`, `src/lib/grants/ops/version-file.ts:87-90`. The button sends the releaser's note as the presser's internal approval note. The note also satisfies GR516 (incomplete checklist), so the presser is never asked why it may go ahead. B4-b says the approval is by the same person. The integration test only has the same owner press it. How: owner A releases with a note and registration fails; admin B presses the button; the version has `internal_approved_by = B` with A's note. Found by reading. Fix: reuse the note only when the release sign-off's `recorded_by` is the caller; otherwise pass null, so GR516 asks B through "Approve for the client".

## Minor

**M-1. The owner-or-admin rule on using the released package is on one of two doors, and the other tells nobody.** `20261125004000:138-147` (role), `:213` (notice). `grant_version_begin(…, 'platform_export', …)` takes the package from staff, the notice is skipped, staff cannot approve (GR004). Probe: GR004 from `grant_version_from_release`, then the sibling call registered it with 0 notices and superseded an admin-approved manual file. Fix: refuse `platform_export` in `grant_version_begin` unless `is_client_admin`, and change `grants_ops_bridge_releases.test.sql:205`.

**M-2. A package made here is accepted as the client's written approval.** `20261125000810_grants_ops_esign_fix.sql:242` (GR506 looks only at registered versions' files); page filter `ops-sections.tsx:99`. Probe: staff called `grant_client_approval_record` with a stored, never released package; accepted, the application moved to `ready_to_submit`. The page also lists packages as disclosure evidence: `applications/[applicationId]/page.tsx:91-93`. Fix: in `grant_client_approval_release()` also refuse evidence whose `grant_documents.kind = 'platform_export'` (GR506). Filter that page list.

**M-3. Between a second release and its registration, the old version can still be emailed for e-signature.** `src/lib/actions/grant-versions.ts:277-293`. Only the recording is refused (GR504), and the page hides the button. A tab left open on version 1 sends its request after release 2 whose registration failed. Fix: refuse before sending (GR504) when the newest consumed client package has no version and is newer than `version.created_at`.

**M-4. The approval statement names a file the client never holds.** `approval.ts:23`, `src/app/api/grants/exports/[exportId]/route.ts:86`, `fingerprint.ts:12`. The statement says `grant-package-N.zip` and the hash of the sealed vault object. The client receives `<title>-client-package.zip`, whose own hash is `grant_exports.content_hash`. Fix: serve the download under the version's `file_name`, and print the first 12 characters of `content_hash` for a platform export.

**M-5. Lock order (predates B6).** A fact edit locks the brief, then the application (`grant_facts_briefs_stale`, then `grant_assessments_recheck`). `grant_brief_submit` and `grant_brief_approve` lock the application, then the brief. Crossing, one side fails with 40P01 and "Please try again". No wrong state.

## Checked and found right
All 7 re-created bodies compared line by line (no change outside the design except an added `service_role` revoke on `grant_version_begin`, which tightens it). Reach and grants, `search_path ''`, no dynamic SQL, anon, service_role and aal1 refused. Export identity. Approval rights on every path. Lock order of releases, withdrawal, registration and client approval the same (by reading). Skipping "Take the new research" is refused at release, client package and the move to internal review (probed table of `grant_writer_input_current`). B6 gates kept; rebuild bounded by staleness or an admin's Investigate, the monthly cap and the AI switches. Service role reads through `scopedDb` and `checkPath`. Notices, logs, inputs, pages. Deletion and purge.

Not checked: live two-session races, Storage behaviour, the app in a browser, e2e.

## Controller rulings (2026-11-25)
I-1, I-2, M-1, M-2, M-3, M-4: fix now, as proposed. M-5: carry C617 (predates this work, fails closed with "Please try again").
