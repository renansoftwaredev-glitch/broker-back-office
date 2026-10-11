# Task 75 carries (binding, on top of task-75-brief.md)

Read `task-1-report.md`, `task-9-report.md`, `task-13-report.md`, `task-14-report.md`, `task-73-report.md`, `task-74-report.md` (with fix rounds).

1. **Same path again, deterministically:** the path a contact takes is a pure function of (workflow, node, contact) — a stable hash, not `Math.random()` — so a re-entry, a retry, a test run and a moved run all take the same path; document the hash and test the distribution (e.g. 10,000 ids within ±2% of each percentage) and stability.
2. **Moved runs (Task 74 lesson):** a run moved onto a split whose paths changed takes the path the hash gives for the NEW node shape; history says so; no NaN/undefined paths.
3. **Exactly once:** the split decision is an internal step through `engine_apply none` with a `branch`-style history line (Task 73 shape); a retried step takes the same path and writes one line.
4. **Counts:** `splitCounts` reads `enrollment_events` with an index-friendly query (no per-run loop); test runs never count (`not test`); counts per path on the card in plain words; staff see counts only for clients they reach (RLS).
5. **Publish check `SPLIT_TOTAL`:** 2–5 paths, whole-number percentages totalling exactly 100; plain-words error.
6. **simulateRun** uses the same hash so the test shows the path the contact would really take.
7. Rules: dispatch-common.md; Next.js 16 guides before the step card; accessibility of the percentage inputs (labels, error focus).

## Rides along (Task 74 re-review optional cleanups)
8. Move `duration` from `test-run.ts` into `describe.ts` (both test-run.ts and step-card.tsx import describe.ts) so the builder's client bundle no longer pulls test-run.ts, content.ts and funding helpers. Confirm with `npx next build` that the workflow builder route shrinks.
9. `src/components/step-card.tsx` ~:66: show the EN71 help line only when the workflow subject is neither "opportunity" nor "client".
