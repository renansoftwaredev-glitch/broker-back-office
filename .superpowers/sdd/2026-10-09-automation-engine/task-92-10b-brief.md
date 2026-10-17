### Task 92-10b: Builder words and small correctness (LANE 2)

**Why.** Renan finds the workflow builder confusing (memory "UX priority", 2026-10-14). Its words are the first fix.

**Branch.** In C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2 (563xx, app 3200), run `git fetch origin`, then `git switch -c feat/lane2m origin/feat/lane2l`. The base must be 65799a1c. Then db reset, seed:packs and demo:seed.

**Source of truth:** the rows in LEDGER\task-92-plan.md: C52, C78, C82, C83, C103, C105, C106, C109, C111, C112, C117 and C121. Read each row's cited review for its exact scenario. The parts table, about line 195, names the files:
- `src/lib/automation/{describe,catalog,step-picker,trigger-picker}.ts`
- `src/components/step-card.tsx`
- `src/lib/actions/workflows.ts` (the copy keys)
- the gallery words

**Rules:**
- **Plain words.** Say what happens, as the owner would ("When a text comes in", not "message.inbound"). Never use AI or tool names. Every string passes `claimProblems`.
- **Template wording.** If a change touches pack template wording, it must still pass Task 100's template lint. Bump the pack one past feat's version only if a pack definition changes.
- **Hands off:**
  - the engine SQL, `step.ts` and `run.ts` (lane 1's Conversations work touches the engine-tick call site next);
  - the conversations files, `nav.ts` and the shell reads;
  - workflow folders (`workflow-list.tsx`, `workflow-folders.tsx`), which belong to 92-10a.
- Never run `git add -A`. Never stage `supabase/config.toml` or `tests/unit/scripts/demo-safety.test.ts`.
- Use one commit per row or group.

**Screenshots.** Take before and after shots of the builder's step picker, trigger picker and one step card, at 1440 and 390, into LEDGER\design\built\92-10b\.

**Gate, run each once:**
- test:db
- unit
- int
- typecheck
- lint
- build
- the e2e specs for workflows, templates and design
- demo:reset

**Report:** LEDGER\task-92-10b-report.md, with a table of row | what changed (before → after words) | file:line, plus the commits and the counts. Push feat/lane2m when the gate is green.
