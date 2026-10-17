### Merge 92-9: put Task 92-9 on top of feat/lane2j, so feat moves forward (Ruling EN252)

Work in lane 1: C:\Users\Renan\Desktop\AI CRM Platform Automations, on branch feat/automation-engine. Its 6 commits after 9e050c01 are unpushed:
- f8664605
- 9a79f7f9
- 005c9b6a
- cdc8b6cb
- be8f8303

Check the exact list with `git log 9e050c01..HEAD`. origin/feat/lane2j (d077a605) is 9e050c01 plus Task 92-5. Release 4 (release/r4) was cut from it.

1. **Rebase.** Run `git fetch origin`, then `git rebase --onto origin/feat/lane2j 9e050c01 feat/automation-engine`. Resolve conflicts by keeping both sides. `database.types.ts` is the likely one; regenerate it with gen:types after the db reset rather than hand-merging.
2. **Re-stamp the migrations, keeping their order.** 92-9's migrations are:
   - `20261016173943_deadline_audit_and_hq_setup`
   - `20261016182500_deadline_done_closes_task`
   - `20261016192803_deadline_job_locks_acting_lines`
   - plus any fix-round migration

   The first one sorts before lane2j's `20261016175539_invoice_carries`. Re-stamp ALL of them with `npx supabase migration new <same name>`, in their original order, so they sort after 175539 and stay in sequence. Keep the content byte-for-byte and byte-compare it. Amend each commit so no commit holds an old stamp; an interactive rebase is not available, so use `git rebase --exec` or redo the commits with cherry-pick.
3. **Newest bodies.** Check that 92-9 re-creates no function that 92-5's migration changed. 92-5 only added an index and `coupon_uses`, so there should be no clash.
4. **Gate, run each once:**
   - db reset, then seed:packs, then demo:seed
   - test:db
   - unit
   - int
   - typecheck
   - lint
   - build
   - gen:types (no diff)
   - the e2e specs for funding-hq, deadlines, hq, invoices, payments and estimates
   - demo:reset
5. **Push.** Run `git push origin feat/automation-engine`. It must be a fast-forward from origin's 9e050c01. Never force.
6. **Report.** Write it to LEDGER\merge-92-9-report.md, with the commit map, the stamp map, the conflicts and the counts.
