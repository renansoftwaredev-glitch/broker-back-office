### Task C174: carries batch 2 — C170, C169, C173 (LANE 2)

**Branch.** In C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2 (563xx, app 3200), run `git fetch origin`, then `git switch -c feat/lane2-c174 origin/feat/lane2-c171m`. The base is 9c6230e7, which is C171 on feat 891d641d. Lane 1 is rebasing R4c-2 onto that same base, so both lanes merge cleanly.

**Read:** the ledger lines for C166's re-review 1 (C170), R4b-4's re-reviews 1 and 2 (C169, n4) and C171 (C173) in LEDGER\progress.md; LEDGER\task-c166-re-review-1.md; LEDGER\task-r4b-4-re-review-1.md and -2.md; LEDGER\task-c171-report.md.

**1. C170: Remove and Void take the lease.**
- Today Remove and Void check the 15-minute claim lease (EN347) but do not take it. A Send can claim between that check and the provider void, which leaves a voided link. Nothing is charged.
- Fix: Remove and Void take the lease themselves, through the same claim function the five send paths use (`invoice_claim`), before any provider call, and release it after. A live lease held by a Send refuses with the existing "This is being sent right now. Try again in a minute."
- Re-create functions from their NEWEST bodies (grep every migration).
- Tests: pgTAP for each order, Send then Void and Void then Send; integration for the void path against the Stripe mock.

**2. C169: international calls switch, and forwarding numbers.**
- Calls go only to US and Canada geographic numbers and US territories (EN350, EN353). The refused-code list lives in `words.ts`, mirrored in SQL and enforced in `call_start` and `call_connect`.
- **(a) Forwarding numbers.** Every number in `forward_to` must pass the same destination check when it is saved (n4: today any country is accepted, so a forward could ring a premium or foreign number). Existing rows that fail stay stored but are skipped at ring time, with a Health or settings note saying which number is refused and why.
- **(b) A per-client switch:** "Allow calls to other countries", off by default, owners only, audited.
  - When on, `call_start` allows non-+1 numbers. Premium and N11 numbers are refused always, even with the switch on.
  - Its help line says the client's own Twilio account pays for these calls and that Twilio's Geo Permissions must also allow the country.
  - Lawyer packet: none needed.
- Tests: pgTAP for the refused forward on save, the skip at ring time, the switch on and off, and premium refused even when on. Unit tests for the words. e2e for the switch on Settings → Phone numbers (or wherever the per-number call settings live), at 1440 and 390, with axe.

**3. C173: foreign browser errors.**
- A browser error whose stack has no `/_next/` frame, and none of the app's own origin frames, is coded as "foreign" (extensions, injected scripts). It is kept but left out of the app-error counts and Health.
- Write the rule and a unit test. Keep C153 open until the staging read-only SQL in task-c171-report.md shows no app frame.

**Rules:**
- Migrations only via `npx supabase migration new <name> </dev/null`.
- Never run `git add -A`.
- Never stage `supabase/config.toml` or `tests/unit/scripts/demo-safety.test.ts`.
- No AI or tool names in client text, and every string passes claimProblems.
- Do not touch the conversations Auto-pilot files R4c-2 changed (lane 1).
- **The lock (EN268/EN292).** While another lane holds C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock, run focused tests only, with no Playwright. Then take the lock for the full gate:
  - db reset, then seed:packs, then demo:seed
  - test:db
  - unit
  - int
  - typecheck
  - lint
  - build
  - gen:types (no diff)
  - the FULL e2e suite
  - demo:reset
  - Delete the lock after, even on failure.
  - A failure is a finding: sample the CPU, run the failed file alone once, and report; never silently rerun.

**Report:** LEDGER\task-c174-report.md, with each carry, its files and lines, its tests (seen failing first), the gate counts and any concerns. Push feat/lane2-c174 when the gate is green.
