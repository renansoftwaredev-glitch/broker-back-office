### Audit tool, Batch C: Task 0, Tasks 9, 10, 11, 12, 13 (LANE 2; Rulings EN359, EN365–EN367, EN374, EN379, EN385)

**Sources:**
- the spec and plan on feat: docs/superpowers/specs/2026-10-10-audit-tool-design.md and docs/superpowers/plans/2026-10-10-audit-tool.md;
- LEDGER\audit-plan-refresh.md, which overrides the plan where they differ: §0, the T9–T13 sections, §2 (outside facts), §3 (clash table), §4;
- Batch B's report, review, fix report and re-review (task-audit-b-*.md) and merge-audit-b-report.md, for the tables, functions, worker and screens as they landed. Newest bodies: `business_audit_claim` 20261024013922; `business_audit_start` and `business_audit_delete` 20261024011745.
- Carries C186 (members can store any finding sentence through `findings_replace` → close it in T10/T12: only sentences the report builder produces, or a checked list) and C187 (the 10 s refresh reloads the page; the live Google panel stays out of it → T9). C189: any page that starts an audit declares `maxDuration = 120`.

**Branch:** in Worktrees\lane2, `git fetch origin`, then `git switch -c feat/lane2-audit-c origin/feat/automation-engine`, then `npm ci`. The base must contain Audit Batch B AND Task R5a-3 (the Calendar page and Book on the deal page). Check `git log`; stop and report if R5a-3 is not there.

**Order, each seen failing first:**
- **Task 0 (EN366):** the proposal module list marks Workflows, Conversations and Payments live (they are built), with evidence lines in the report; the calendar module is already live (R5a-3). Tests use a registry fixture, never `MODULES`.
- **T9:** Google live data, the usage meter and the place step (refresh §T9: `pageSize`, the field masks, the Google logo by default and the text on narrow layouts, `PLACES_BASE_URL` mock, `perMinute` 10 a minute [A] per member on find and "Show Google data", demo agencies make no call). The live panel loads only on a click and on the printed report, never on the 10 s refresh (C187).
- **T10:** person checks (refresh §T10: the import test refuses every texting/calling module listed there; the test-call form says "Call from an ordinary phone, not the app's Call button"; `beginEvidenceUpload`). Close C186's member path here or in T12.
- **T11:** the assistant-answer check (refresh §T11, EN365): `ANSWER_MODEL` = Haiku 5.5 when its web search works, else the mid model; `web_search_20250305` (or `web_search_20260318` with `allowed_callers: ["direct"]`), `max_uses: 2`; cost from `usage.server_tool_use.web_search_requests` at $10 per 1,000 via a `WEB_SEARCH_MICROCENTS` constant and `ai_usage_add` on the own account; gate on the cap only. Citations shown on the internal page. Keep the audit code in its own files (R4c owns `prices.ts` and the Anthropic mock; touch them minimally). Check the current model ids and tool names in the claude-api docs before writing; do not guess.
- **T12:** the report builder and `auditFactsCheck` (refresh §T12; `usd`/`showValue` from `figure.ts`; no `KINDS` change).
- **T13:** the report page, print, review and freeze, and the deal section (refresh §T13: a new `(print)` group layout; print CSS as a page constant; the deal section beside `<ProposalSection`, not inside R5a-3's Book area).

**Rules:**
- Never read .env.local or .demo/login.md. Never read, open, copy or upload anything under `client-audits/` (Renan has not answered Q8).
- Never `git add -A`; stage by path. Never stage .superpowers/, supabase/config.toml or tests/unit/scripts/demo-safety.test.ts.
- Migrations only via `npx supabase migration new <name> </dev/null`; re-create functions from their NEWEST bodies, grants restated, no overloads, `search_path=''`, aal2.
- Client-facing text: no AI or tool names (EN374: a source whose URL names AI or a tool is dropped and its fact marked [A]); numbers sourced or [A]; nothing promises results; no GHL wording.
- Audits only in Trifecta's own account; a 404 elsewhere and for unassigned staff.
- WCAG 2.2 AA; no sideways scroll at 390. Mocks first for the report page (LEDGER\design\mocks\audit\report.html at 1440, 390 and letter print), then build to it.
- No live call to Google or Anthropic in tests: mocks only. The real-response fixtures wait for Renan's key (refresh V10).
- Packs bump one past feat's version if touched. Regenerate database.types.ts; never hand-merge it.

**Tests:** pgTAP for every SQL change; unit/int for every action, the meter, the answer cost, the report builder and the facts check; e2e for the place step, Show Google data, person checks, the report page and print, freeze, and the deal section; axe; 390. Screenshots in LEDGER\design\built\audit-c\.

**Gate:** the full gate under the lock C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock (wait if lane 1 holds it): db reset, seed:packs, demo:seed; test:db; unit; int; typecheck; lint; build; gen:types; FULL e2e; npm audit --omit=dev (0); demo:reset. A failure is a finding: CPU sample, the file alone once, evidence; never silently rerun.

**Report:** LEDGER\task-audit-c-report.md. Commit per task on feat/lane2-audit-c and push that lane branch (never feat, never main). Leave proposals unnumbered.
