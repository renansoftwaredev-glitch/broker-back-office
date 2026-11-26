# Fix round 7 report (B4, B5, B6), fresh opus builder, 2026-11-26

Status: done. All six rulings fixed, each test written first and seen failing. Final run on `b4bc666ed` passed except the 2 baseline unit failures. Nothing pushed, tree clean. Processes all ended on their own; ports free. (The PC shut off after this report; commits survived.)

## Commits (4dfa57b7f..b4bc666ed, 6)
80bea1bec m-4 `nameless: read.nameless ?? null`. 8251829a3 m-2 adjustable words for a grant with no codes and only an adjustable who-may-apply rule (shared words object). 3aa7b7c8e m-1 DB: migration 20261125005100_grants_ops_bridge_fixes_7.sql re-creates `private.grant_job_failed` whole from 20261124100206 with `ids_changed` words; pgTAP grants_ops_bridge_fixes_7. 9050e64f0 m-1 list: ERROR_WORDS "the source's listings match none of its stored records", CODE_NEXT "Ask the platform team to check this source's reader.". d8c7ec7cf I-1, m-1, m-3, m-5: runSucceeded compares with records created before `grant_sources.last_run_started_at` (this run's start when null), fails `JobError("ids_changed", false)`; portal page 0 empty while records stored is read again once through `totalChanged`; tests; two admin-client guard entries. b4bc666ed design rows.

## Rulings and tests
| Ruling | Test | Seen failing |
|---|---|---|
| I-1 | int sync.test.ts SAM.gov and California "a run that lists none of the records stored before its last success fails, and so does the next day's" (twice; second still fails; `grant_record_reads.gone` false on an old record; SAM uses "10.0800") | mutant (this run's start) gives second run `done`; `readsGone(old)` true |
| m-1 | unit sources-page "a run whose ids changed…"; pgTAP fixes_7 #1-2; the integration tests expect ids_changed | before: "Nothing to do: the next daily sync tries again." / "The next daily sync tries again." / `shape` |
| m-2 | unit decide "with no codes and only an adjustable rule on who may apply…" | before: "No approved rule of this grant says who may apply", WHO_MAY_APPLY |
| m-3 | int California "an empty dataset … read again once" (one retry an hour later, retry stays failed, 404 not retried) | before: "The next daily sync reads it again." |
| m-4 | unit findings recordRead with `nameless: undefined` | before: `nameless: undefined` |
| m-5 | int SAM.gov "a total that changes after page 1…" (retry run with dedupe key cleared; once-only check before the words check) | with `retried` check removed, a queued `sync_sam:2026-11-26:retry` job appears |

## Decisions (cost if wrong)
- I-1 uses `last_run_started_at` as briefed. Gap: on the run right after a source's first-ever success, every stored record was created by that success, so nothing is compared and an id change that one day is missed. `last_success_at` (when the last success ended) closes it with the same one-line change.
- I-1 words say "stored before its last successful run" ("before it" when no start recorded).
- m-1 same notice words for every agency.
- m-3 portal only; SAM.gov empty answer stays failed, not retried.
- m-2 ENGINE_VERSION not bumped (nothing reads it at runtime; stored checks show outdated through findingsSignature).
- m-5 the test clears the retry job's dedupe key (test only).

## Runs on b4bc666ed (final-r7.sh)
db reset 0; seed:packs 0. test:db 405 files, 19,859 PASS. Seeds 0. typecheck 0; lint 0. npm test 15,025 pass, 2 fail (baseline demo-safety: "expected 60321 to be 54321"; "expected 'Refusing to run: NEXT_PUBLIC_SUPABASE…' to contain 'npx supabase start'"). test:int grants 2 workers: 31 files, 370 pass. build 0. e2e 1 worker (grants-sources, grants-research, grants-drafted-rules, grants/release-loops, grants/full-journey): 34 pass in 18.6 min. No load flakes.

## Concerns
1. The I-1 gap the day after a source's first success.
2. Stack reset twice; 20261125005100 applied with `migration up` during development before the final reset.
3. No live calls changed; SAM.gov and CKAN still unverified live.

## Controller ruling (2026-11-26)
Concern 1: compare with `last_success_at` (controller fixes it, with a test for the first-success-then-renumber day).
