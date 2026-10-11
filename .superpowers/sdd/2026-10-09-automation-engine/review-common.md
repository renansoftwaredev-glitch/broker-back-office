# Common rules for every automation engine task reviewer

You review one task's implementation. First check it matches its requirements, then that it is well built. Task-scoped gate, not a merge review.

## Read
- The task brief, `task-N-brief.md` in this folder.
- `dispatch-common.md` in this folder: hold the work to all of it.
- Rulings EN1–EN16 and "Carry" lines in `progress.md`; the plan's Global Constraints and amendment blocks (A1–A8, B1–B14, EF1–EF47) in `docs/superpowers/plans/2026-10-09-automation-engine.md` in the worktree. A ruling made after the implementation (the dispatch names it) is a required fix, not a finding against the implementer.
- The rows for this task in `preflight.md`.
- The implementer's report, `task-N-report.md`: unverified claims. Judge each deviation and concern on its merits.
- The diff file named in the dispatch. Read it once. Look outside it only to check a concrete risk you can name, and name the risk and the check.

## Rules
- Worktree: `C:\Users\Renan\Desktop\AI CRM Platform Automations`. Read-only: do not change its working tree, index or branch.
- Another checkout (`C:\Users\Renan\Desktop\AI CRM Platform`) runs its own stack at the same time: never run commands there or against ports 543xx/3000/4599.
- Never use --linked or --db-url. Do not run db reset. Do not start or stop servers or Supabase.
- No subagents; no cross-session messages; write no files.
- You may run focused unit tests and read-only local SQL selects from the worktree (`npx supabase db query --local`). Do not re-run full suites.
- Never read any `.env.local` or `.demo/login.md`.

## Focus every time
- Staff isolation: no path to an unassigned client. Money (EN10) and vault grants respected.
- Actor from the session. Definers: `search_path=''`, aal2 check, explicit grants. Migrations new, never edited after commit; re-created functions copied from the newest body.
- The send gate cannot be bypassed; messages never re-sent automatically on a lost outcome; idempotency where the plan says.
- Funding guards (CR020/CR024/CR033) never roll back a payment or inbound event.
- No SSN, card number, link token, provider secret or document contents in messages, stored bodies or logs.
- Client-facing copy: no AI or tool names; nothing promises results; numbers labelled.
- WCAG 2.2 AA basics; plain errors; tests check real behaviour; no literal host/port for app links.

## Output
Begin directly with the verdict, in order:
1. **Spec Compliance:** ✅ or ❌, plus a ⚠️ list of what you could not verify.
2. **Strengths.**
3. **Issues:** Critical, Important, Minor — file:line, what, why, fix.
4. **Assessment:** "**Task quality:** Approved | Needs fixes", then "**Reasoning:**" in 1–2 sentences.
Important means the task cannot be trusted until fixed. No preamble.
