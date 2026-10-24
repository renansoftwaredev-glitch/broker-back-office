### Audit tool, Batch D: Tasks 14, 15, 16 — the final batch (LANE 2; Rulings EN359, EN365–EN367, EN374, EN396–EN402)

**Sources:**
- the spec and plan on feat (docs/superpowers/specs/2026-10-10-audit-tool-design.md, docs/superpowers/plans/2026-10-10-audit-tool.md);
- LEDGER\audit-plan-refresh.md (overrides the plan): §0, the T14, T15 and T16 sections, §2 (prices and free amounts, [R]), §3, §4;
- the Batch C reports, reviews and merge (task-audit-c-*.md, merge-audit-c-report.md) for the report builder, `auditFactsCheck`, the frozen report and the deal section as they landed.

**Branch:** in Worktrees\lane2, `git fetch origin`, `git switch -c feat/lane2-audit-d origin/feat/automation-engine` (a4755f3f or later — must contain Audit C), `npm ci`. Lane 1's R5b-2 (the public booking page; it edits scripts/demo-data.ts, docs/demo.md and redact_text/health_check) may land on feat while you build: rebase onto it before your gate if it has.

**Order, each seen failing first:**
- **T14, the proposal feed:** `for-proposal.ts`; `buildProposal`'s input gains `audit`; `found` lives in the frozen proposal snapshot, rendered only by `proposal-view.tsx`; the prospect page needs no audit read. `src/lib/actions/proposals.ts` is on the service-role allow-list: load the audit with the member's RLS client BEFORE any admin call and pin that order in admin-client-guard.test.ts. Only figures that passed `auditFactsCheck` and a frozen (reviewed) audit feed a proposal.
- **T15, the 2e finding contract, retention and the cost panel:** follow the vault removal pattern (`private.audit_evidence_removals` filled by the 13-month expiry, a `clients` after-delete trigger, and an orphan pass over `audit-evidence/<client>/<audit>/…`; the worker's daily pass removes listed objects through the Storage API and drops them via `scopedDb`); leave the vault code untouched. Closes Batch B's "deleted audit files stay in Storage until Task 15" (fix the Delete dialog words to match, M9 of Batch B). The cost panel uses the [R] free amounts and prices from refresh §2, labelled with their check date; the AI and search spend from `ai_usage` on the own account. The 2e finding contract per the plan (stable keys, versioned).
- **T16, the demo prospect and the final gate:** the demo seed writes one reviewed audit from a JSON fixture (G6), no live services; `docs/demo.md` explains it. Lane 2 never stages `tests/unit/scripts/demo-safety.test.ts` or `supabase/config.toml`; if demo-safety must change, say so in the report and the controller does it on feat.

**Rules:**
- Never read .env.local or .demo/login.md. Never read, open, copy or upload anything under `client-audits/`.
- Never `git add -A`; stage by path. Never stage .superpowers/, supabase/config.toml or tests/unit/scripts/demo-safety.test.ts.
- Migrations only via `npx supabase migration new <name> </dev/null`; re-create functions from their NEWEST bodies (check feat: R5b-1's 20261024120147 re-created `private.health_check`; R5b-2 may re-create it again), grants restated, no overloads, `search_path=''`, aal2.
- Client-facing text: no AI or tool names (EN374); every number sourced or [A]; nothing promises results; no GHL wording.
- Audits only in Trifecta's own account; the proposal feed never leaks one client's audit into another's proposal.
- WCAG 2.2 AA; no sideways scroll at 390.
- No live calls to Google, Anthropic or Storage outside the local stack in tests.

**Tests:** pgTAP for every SQL change (removals list fills on expiry, client delete and orphans; RLS; grants); unit/int for the feed (order pin, frozen-only, facts-checked only), the daily removal pass (idempotent, a Storage error keeps the row), the cost panel math; e2e for a proposal built from an audit and seen by the prospect, the cost panel, and the demo audit; axe; 390. Screenshots in LEDGER\design\built\audit-d\.

**Gate:** the full gate under the lock C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock (wait if lane 1 holds it; never a full suite without it): db reset, seed:packs, demo:seed; test:db; unit; int; typecheck; lint; build; gen:types; FULL e2e; npm audit --omit=dev (0); demo:reset. A failure is a finding: CPU sample, the file alone once, evidence; never silently rerun.

**Report:** LEDGER\task-audit-d-report.md. Commit per task on feat/lane2-audit-d and push that lane branch (never feat, never main). Leave proposals unnumbered.
