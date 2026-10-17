### Merge R4a-1: put the approved inbox commits on top of feat/lane2l, so feat moves forward as a fast-forward (Ruling EN252 pattern)

Work in lane 1: C:\Users\Renan\Desktop\AI CRM Platform Automations, on branch feat/automation-engine.
- Its unpushed commits after 93f2ed20 are R4a-1: 295ed131 … 701e906c. Check the list with `git log --oneline 93f2ed20..HEAD`; there should be 15.
- origin/feat/lane2l (65799a1c) is 93f2ed20 plus Task 92-12 and one guard-test fix.

1. **Rebase.** Run `git fetch origin`, then `git rebase --onto origin/feat/lane2l 93f2ed20 feat/automation-engine`. Keep both sides of any conflict. Likely ones:
   - `tests/e2e/helpers.ts` and the specs;
   - Playwright's global setup (92-12's warm-up must also warm `/clients/[id]/conversations`, which it does automatically from `page.tsx` files);
   - `database.types.ts`: regenerate it.
2. **Re-stamp.** `20261016222251_conversations.sql` sorts before lane2l's `20261017014903_redact_text_cap`. Re-stamp it with `npx supabase migration new conversations`, keep it byte-identical, byte-compare it, and amend the commit that added it. Any later R4a-1 commit that edits that file must then edit the new name. The simplest way is to squash-free rebase with `--exec`, or redo with cherry-picks. Explain what you did.
3. **Newest bodies.** Check that no function R4a-1 re-creates (if any) was changed by 92-12's redact migration.
4. **Gate, run each once:**
   - db reset, then seed:packs, then demo:seed
   - test:db
   - unit
   - int
   - typecheck
   - lint
   - build
   - gen:types (no diff)
   - the FULL e2e suite (with the warm-up): it must pass on the first run, and a failure is a finding
   - demo:reset
5. **Push.** Run `git push origin feat/automation-engine`. It must be a fast-forward from origin's 93f2ed20. Never force.
6. **Report.** Write it to LEDGER\merge-r4a-1-report.md, with the commit map, the stamp map, the conflicts, the counts and the final sha.
