# Grant intelligence: progress ledger

Branch `claude/grant-intelligence-8d6ac1`, worktree `.claude/worktrees/grant-intelligence-8d6ac1`. Base f4ee0f35.
Spec: `docs/superpowers/specs/2026-11-13-grant-intelligence-design.md`. Plan: `docs/superpowers/plans/2026-11-13-grant-intelligence.md`.
Execution: subagent-driven-development (Renan's global rule for builds). Each task gets a fresh reviewer before the next starts.
API research notes: `C:\Users\Renan\AppData\Roaming\Claude\side-session-notes\local_ea775373-deb1-443f-8b15-56d58b8b09b5\grant-api-research-2026-11-13.md`.

## Rulings

- G1 (2026-11-13): Renan chose a grant customer = a company in the Trifecta Funding account with its own workspace (D1); staff-only access for Phases 1–2 (D2); Grants.gov + SAM.gov + staff-entered sources (D3); both Grants.gov backends, keyless legacy by default (D4).
- G2 (2026-11-13): spec sections 1–5 approved in chat; spec committed 651a5751.
- G3 (2026-11-13): Renan approved the spec with refinements R1–R7 (company-bound documents, completeness review before ELIGIBLE, status/eligibility/readiness apart, configurable retention, live verification gate, the whole Phase 3–4 vision, a Phase 3 plan for non-federal business grants). Folded in dc6972c1. He authorized live smoke tests of the free public APIs and said not to ask about ordinary technical decisions.
- G4 (2026-11-13): no company page exists in the CRM; the Grants card goes on the contact pages of the company's contacts (spec §3.3).
- G5 (2026-11-13): implementation not started. Renan: "Do not begin implementation, modify production, or push changes yet." Waiting for his go on the plan, and for `e2e.lock` (held by `release-1 R10.1 run2`) to clear before Task 0.

## Tasks

| # | Task | Status |
|---|---|---|
| 0 | Local environment | waiting (lock, go) |
| 1 | Workspaces, staff, isolation, notifications | — |
| 2 | Vault changes, company-bound documents | — |
| 3 | Facts, catalogue, profile | — |
| 4 | Retention policies | — |
| 5 | Job queue and worker | — |
| 6 | Document text | — |
| 7 | Document fact extraction | — |
| 8 | Module, menu, contact Grants card | — |
| 9 | Customers list, add, overview | — |
| 10 | Onboarding wizard, evidence library | — |
| 11 | Documents tab | — |
| 12 | Retention page | — |
| 13 | Grant data schema | — |
| 14 | Status and readiness | — |
| 15 | Grants.gov legacy connector (live field check) | — |
| 16 | Simpler connector, backend choice | — |
| 17 | SAM.gov connector | — |
| 18 | Sync jobs, daily schedule | — |
| 19 | Eligibility engine, benchmark v1 | — |
| 20 | Applications, checks, re-checks | — |
| 21 | Grant Finder, detail | — |
| 22 | Manual grants, review, requirement review | — |
| 23 | Application page, Find grants | — |
| 24 | Sources page, setup guide | — |
| 25 | E2E journey, seed | — |
| 26 | Live verification | — |

## Shared files this branch will touch (merge watch)

`vault_open` (latest migration's definition), vault class/mime/file-name checks, `src/lib/vault/files.ts`, the vault disposal selection, `src/lib/ai/step.ts`, `src/lib/funding/statement-scan.ts`, `src/lib/proposals/modules.ts` (+ every `lender_hub` list), `src/lib/nav.ts`, `src/lib/connectors/test-override.ts`, `vitest*.config.ts`, `playwright.config.ts`, `tests/e2e/global-setup.ts`, `src/lib/actions/common.ts`, `src/lib/audit/labels.ts`, the contact page.

## Lawyer packet items

- Grant record retention defaults, including 2 CFR 200.334 for federal awards (spec §4.3.2).

## Log
- G6 (2026-11-13): Renan approved the plan and authorized the build once the release-1 lock is free, with final requirements F1-F6 (no 500-employee default, the program's size standard or NAICS standard with affiliates, else NEEDS VERIFICATION; deadlines with stated time and zone, cited source default only, unknown shown as unknown; no unscanned-as-clean, DOCX through yauzl + saxes in an isolated worker; simulated and fixture data never shown as verified live; delete guards so no cascade removes protected documents; spec wording says planned, not built). Folded into spec and plan. Execution: subagent-driven development, no further approvals for ordinary technical decisions. Not started: lock still names release-1.
