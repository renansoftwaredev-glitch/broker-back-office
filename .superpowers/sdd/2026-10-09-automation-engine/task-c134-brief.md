### Task C134: Every invoice and estimate send works from the claimed row (LANE 2)

**Why.** Money correctness. Task 92-5 (Ruling EN250) made the invoice editor's Send claim the draft and send the claimed row. Three other sends still use the row they read first, so a save in between can send an older amount or lose a coupon's use. The rows are in LEDGER\task-92-plan.md C134; the scenarios are in LEDGER\task-92-5-review.md (concerns 1 and 3; R-2, R-3, R-5) and task-92-5-report.md.

**Branch.** In `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2` (563xx, app 3200), run `git fetch origin && git switch -c feat/lane2q origin/feat/lane2p`. The base is 71731496; stop if it is anything else. Then db reset, seed:packs and demo:seed.

**Do:**
1. **Mark as sent** (`markSent` in `src/lib/actions/payments.ts`):
   - claim the draft as Send does (`claimDraft`), and mark the claimed row;
   - a draft claimed by another send is refused with the `triedWords` sense ("This invoice is being sent … Send it again to finish it."), not "Only a Manual invoice…" (R-5).
2. **`sendEstimate`:** claim, then send the claimed row's amount, lines and expiry.
3. **The engine's repeating send** (`src/lib/payments/send.ts:~185`) and the accepted estimate's invoice (`src/lib/payments/estimates.ts:~88`):
   - `hostInvoice` must host the claimed row, never its caller's read;
   - add the test R-2 asks for: a save lands between the caller's read and the claim, and Stripe (the mock) gets the claimed row's amount;
   - mutation-check it: make `hostInvoice` send the caller's read, and the test must fail.
4. **R-3:** free the stray coupon uses at the point of no return (where `letGo` becomes false: before `makeInstallments` or `hostInvoice`, and before `markSent` for Manual), not right after the claim. A refused send then leaves another tab's just-recorded use alone. Write a test for the scenario in R-3.
5. Every path keeps exactly-once:
   - one provider invoice per claim;
   - a lost answer ends as "sending, unknown", never a second invoice;
   - Stripe idempotency keys unchanged.

**Hands off:**
- the engine's `step.ts`/`run.ts` (lane 1 Conversations edits the tick);
- the send gate's rules;
- the conversations files.
`send.ts` and `estimates.ts` are in scope.

**Rules:**
- Money correctness first. Use TDD: write each scenario as a failing test, then fix it.
- SQL only if needed. Use `npx supabase migration new … </dev/null`, newest bodies and restated grants; no overloads.
- Plain words. No AI or tool names.
- Never `git add -A`. Never stage `supabase/config.toml`, `tests/unit/scripts/demo-safety.test.ts` or `.superpowers/`.
- EN268: check `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock` before any Playwright run. Create it for runs of more than one spec, and never run while another holds it.

**Gate, run each once:**
- test:db
- unit
- int (verbose reporter to a file)
- typecheck
- lint
- build
- gen:types (no diff unless SQL changed)
- the e2e specs for invoices, estimates, payments and signing, under the lock
- demo:reset

**Report:** LEDGER\task-c134-report.md, with a table of path | before | after | test, the mutations, the commits and the counts. Push feat/lane2q when green.
