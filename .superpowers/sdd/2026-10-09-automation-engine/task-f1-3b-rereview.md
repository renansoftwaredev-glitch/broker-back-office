# Task F1-3b re-review 1 (fix round 1, EN716; b55f80d1..b76556b3)

Read: the report's "Fix round 1 (EN716)" section and `task-f1-3b-package-fix-1.diff`; every changed file in full (the new migration
`20261109080316_funding_f1_statements_fix.sql`, `src/lib/actions/statements.ts`, `src/lib/vault/access-log.ts`, the new pgTAP file
`supabase/tests/funding_statements_fix.test.sql`, the integration and access-log test changes). I compared both re-created functions with
the first migration's bodies line by line. The local branch head is 976b8b3d, which only adds ledger commits after b76556b3: no code
file differs.

## Verdict

**Ready to merge.** I1, M1 and M2 are closed as EN716 rules. The race test's new check works. The fix adds no new problem, and nothing
from the first review regressed. M3 and M4 (and concern 1's C404 items) went to F1-6b as C455 to C457. They are not reopened here.

## Findings

None new. None still open.

## Each item

- **I1, closed.**
  - "Already read" is now the last answer. The re-created `statement_read_request` matches the first body exactly, except that the
    live-read check (22023) moved after FN007 (migration :50-54). Order now: PL001, FN004, NO_ACCESS or STEP_UP (logged), FN005, FN007,
    then "already read". `create or replace` keeps the definer and `search_path ''`, and the grants are restated (authenticated only;
    checked in the local database).
  - The action asks first. `readStatementAgain` passes the earlier read's id to `request` (statements.ts:84). Only an error with code
    22023 and exactly the "already read" message discards that read, then requests once more without the id, so there is no loop
    (:35-38). A stale code returns `stepUp`. FN004, FN005, FN007 and PL001 come back as their own words, and nothing is discarded. If the
    second request also says "already read" (someone else queued the file in between), the person gets those words and the file still
    has a live read.
  - Every refusal leaves the earlier read, its periods and its flags. pgTAP checks this after each of STEP_UP (with the file's live read
    present), FN005, FN007 and PL001. It also checks that "already read" itself discards nothing. The integration test checks the same
    through the action, on a doctored fixture so that the read has flags.
  - A failed earlier read is queued at once: pgTAP's s2 case shows `failed,queued`.
  - Faking STEP_UP in the integration test is sound. The proxy answers STEP_UP only for `statement_read_request`, and the discard still
    goes to the real definer. So the mutant "discard first" deletes the read and fails the test (the report's 1/9). The database half,
    that a stale code gets STEP_UP even while the file has a live read, is pgTAP's first I1 case. Together they cover the rule. A real
    stale code cannot be made through GoTrue in a test, so a fake is the right tool here.
- **M1, closed.** `machine_read: "Statement read"`. The unit test checks the words, the reason "Review" and that `claimProblems` finds
  nothing. The person still shows as the actor.
- **M2, closed.** `private.statement_reads_due()` is `stable` (it reads tables and `now()`, so not immutable), `security definer`, has
  `search_path ''` and is owned by postgres. No API role can execute it (pgTAP, and checked locally). Its rule is the claim's: a queued
  read past its retry time of a client not in Deleted, or a run whose lease ran out. It also skips a lost run of a client in Deleted.
  The claim would only re-queue that read, which then could not be claimed anyway, so leaving it alone is right. On restore it is due
  again. `call_statement_worker` matches its first body except that it calls the helper. The cron job's command is unchanged.
- **The race test's "waited more than 1 s".** It works. With the lock, the confirm waits out most of the 6-second hold. A confirm that
  starts after the hold now usually returns well under 1 s and fails loudly, instead of passing quietly. One small gap remains: on a
  machine so slow that the action's own work before its call takes more than about 5 s, it could still pass without proving the wait.
  pgTAP's static `locks_deal` checks still catch a removed lock, so this needs no change.
- **No regressions.** The two re-created functions differ from their first bodies only where stated. No other SQL, grant, policy or
  worker code changed.

## The remaining race (the implementer's concern)

I agree with accepting it. After "already read", the discard and the second request are two calls a few milliseconds apart. A refusal
can only appear in that gap in three ways:
- another run's `ai_usage_add` crosses the monthly limit at that moment;
- the person's code turns exactly 5 minutes old at that moment;
- someone queues the same file, which leaves a live read and loses nothing.

In the first two cases the cost is one summary that can be read again once the block is lifted (about $0.35 for a typical file), and
the confirmed numbers in the deal's fields stay. Closing the gap needs a new definer outside §18.3's list, so it is a spec change for a
millisecond window. Not worth it now. If F1-6b ever offers Read again on several files at once, revisit it then.

## Tests run here

Unit at the head (976b8b3d, same code as b76556b3): `access-log`, `statement-server`, `statement-server-scan`, `figures-waiting` and
`admin-client-guard`: 5 files, **64/64 passed**. Read-only SQL on the lane 1 stack (55322): the three functions' volatility, definer flag,
`search_path`, owner and execute grants for anon, authenticated and service_role.

## Not checked

No pgTAP, integration, e2e, typecheck or lint run here, and I did not re-apply the mutants. I relied on the report: fix pgTAP 22/22,
`funding_statements` 110/110, the 24 test:db files 1,653/1,653, integration 99/99, whole unit 9,941 with the two known scan-memory load
flakes (C451) passing 27/27 alone.
