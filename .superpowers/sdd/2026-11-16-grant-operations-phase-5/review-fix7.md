# Final review of fix round 7 (4dfa57b7f..2b600ecab), fresh opus reviewer, 2026-11-26

Critical: none. Important: none. Minor: 4.

- **m-A** while the empty-page retry waits, the card says "It is read again in about an hour." (`sources.ts:103`), the failed-job list "Nothing to do: the next daily sync tries again." (`sources.ts:202-204`), the notice "...and the next daily sync tries again." (`20261125005100:112`). Both waiting steps end on their own (at most an hour). Fix: own `failureWords` for `sync_ca_portal:shape` and `sync_sam:shape`.
- **m-B** the card counts records stored up to the end of the last success; words say "stored before its last successful run". Fix: "stored up to its last successful run".
- **m-C** the m-3 test's once-only check cannot fail by itself (retry keeps its dedupe key); the status-reason check still catches the mutant. Fix: clear `dedupe_key`, as the SAM.gov test does.
- **m-D** design doc (`...bridges-b4-b5.md:186-193`) and `admin-client-guard.test.ts:922` describe `last_run_started_at` and the closed gap.

Checked and right: `runSucceeded` with `last_success_at`: no realistic healthy-source `ids_changed` (own-run records counted and relisted; a legitimately dropped record leaves others seen; records only from failed runs use this run's start or count 0; first run after deploy marks before the check; Grants.gov never calls it); a fully renumbered source cannot succeed on any day; partly renumbered sources still pass (round 6 limit). Empty-page retry bounded; 404 not retried. Migration 20261125005100 equals 20261124100206 except the two `ids_changed` branches; definer, `search_path ''`, no dynamic SQL, same revoke; local md5 matches. m-1 words agree, no "Nothing to do" for `ids_changed`. m-2, m-4, m-5 right; tests fail without fixes; 101 unit pass.

Not checked: integration and pgTAP runs (read only), live SAM.gov and CKAN, clock skew (can only lower the count), duplicates left once the reader is fixed (round 6).

## Controller (2026-11-26)
All four fixed by the controller in ab046d5b6 (unit sources-page, integration sync 30/30, lint, typecheck; admin-client-guard timed out once beside another file, alone 39/39). Phase 5 review loop closed.
