### Merge 92-5 as feat/lane2j = the Release 4 candidate (Ruling EN252)

Work in LANE 2: C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2, stack 563xx, app 3200. Lane 1 is busy with Task 92-9, so do not touch its checkout.

Never run `git add -A`. Never stage the skip-worktree files `supabase/config.toml` or `tests/unit/scripts/demo-safety.test.ts`.

**1. Branch.** Run `git fetch origin`, then `git switch -c feat/lane2j origin/feat/automation-engine`. The base must be 9e050c01; stop if it is anything else.

**2. Cherry-pick these 13 commits from feat/lane2i, in this order:**
- 54b4e3a0 75986af6 10c1fac0 496a16ee 335ec29e
- 3c3f75c3 bb52e45f b5d53088 d0f2fd88 6149fabd
- 33310e1e baa54628 3235776e

**3. Re-stamp the migration.** `20261016151735_invoice_carries.sql` sorts before feat's newest migration, `20261016161240_clients_with_contacts`.
- Make a new stamp with `npx supabase migration new invoice_carries`.
- Move the content in byte-for-byte and byte-compare it.
- Amend the cherry-pick that brought it in (75986af6's copy), so no commit holds the old stamp.

**4. Newest bodies.** Check that the migration re-creates no function that feat changed after 2caa3936 (the Merge 99 migrations and 92-8's fix round). It should only add an index and one new function. If it does re-create one, rebuild it from feat's newest body in a NEW migration.

**5. Conflicts.** Keep both sides. These are the likely ones:
- `settings/payments/page.tsx`, where C92's count meets Task 99's parallel reads;
- the invoice and estimate pages;
- `database.types.ts`;
- the e2e helpers.

**6. Full gate.** This is also the Release 4 candidate gate, so run every item once, on the lane-2 stack:
- db reset, then seed:packs, then demo:seed
- test:db
- unit
- int (NODE_OPTIONS=--max-old-space-size=4096)
- typecheck (delete a stale `.next/dev/types` first if it complains)
- lint
- `npm run build`
- gen:types (no diff)
- FULL e2e (never at the same time as unit)
- then run `tests/e2e/*loading*` ON ITS OWN, as the C133 check, and record the CPU load
- then demo:reset

Rerun a load flake once and name it.

**7. Push.** Run `git push -u origin feat/lane2j`. This is a lane branch, so it is allowed. Do not push feat or main.

**8. Report.** Write it to LEDGER\merge-92-5-report.md, with:
- the commit map (old to new);
- the stamp check;
- the conflicts and how they were resolved;
- the exact counts;
- the final sha of feat/lane2j.

Do not dispatch subagents. Send no cross-session messages.
