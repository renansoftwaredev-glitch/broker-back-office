# Grant platform Phase 5: dependency map

Date: 2026-11-16. Companion to the Phase 5 spec (`2026-11-16-grant-operations-phase-5-design.md`) and the contracts (`2026-11-16-grant-platform-contracts-v1.md`). Task numbers refer to the plan (`docs/superpowers/plans/2026-11-16-grant-operations-phase-5.md`).

## 1. What Phase 5 builds on

| Foundation | From | State at 94131345 |
|---|---|---|
| Workspaces, staff assignment, `private.grant_workspace_ids()` | Phase 1 | Built, gate green |
| `grant_documents` (company-bound), the vault, "Use as grant evidence" | Phase 1 | Built |
| Retention policies, assignments and event dates (`final_financial_report`, `award_closeout`) | Phase 1 | Built |
| `grant_opportunities.close_at`, `close_tz`, `close_time_basis`, `data_origin` | Phase 2 | Built |
| `grant_applications` (13 stages), `grant_application_events`, eligibility checks | Phase 2 | Built |
| `private.grant_notify`, `private.audit`, `private.grant_reject_sensitive` | Phases 1–2 | Built |
| CRM tasks (`due_at`, `assignee_user_id`, `done_at`, `description`) | CRM core | Built |
| Document links and their reminder task | Funding pack | Built |
| The signing system (`signing_requests`, written documents, emails through the send gate) | Automation engine | Built (the plan's Task 8 checks the call it needs) |
| Audit labels, error-code table, nav, house components | CRM core | Built |

## 2. Components and when each can be built

| # | Component | Spec | Needs | Buildable | Plan task |
|---|---|---|---|---|---|
| 1 | Lead, `prep_track`, stage guard, codes, labels | §5.1, §5.8 | Phases 1–2 | **Now** | 1 |
| 2 | Milestones as CRM tasks, the date plan | §5.2 | 1 | **Now** | 2 |
| 3 | Daily reminders (cron) | §6 | 2, 4, 5 | **Now** | 5 |
| 4 | Document checklist, client requests by document link | §5.3 | 1 | **Now** | 3 |
| 5 | Versions, fingerprint, internal approval | §5.4 | 1, 4 | **Now** | 4 |
| 6 | Outside-track moves | §4.2, §5.9 | 1, 5 | **Now** | 6 |
| 7 | Client approval with written evidence | §5.5 | 5 | **Now** | 7 |
| 8 | Client approval by CRM e-signature | §5.5 | 7, the signing system | **Now**, if the code check passes (no shared-code change); else waits for Renan | 8 |
| 9 | Submissions and funder events | §5.6 | 7 | **Now** | 9 |
| 10 | Outcomes and closeout, retention dates | §5.7 | 9 | **Now** | 10 |
| 11 | Application page sections, "What happens next" | §9, §10 | 1–10 | **Now** | 11 |
| 12 | Board, Deadlines, My grant work, menu | §10 | 1–10 | **Now** | 12 |
| 13 | Analytics | §7 | 9, 10 | **Now** | 13 |
| 14 | Fixtures for Phase 3 and 4 interfaces, contract tests | C-2, C-4 | 4, 5 | **Now** | 14 |
| 15 | Stage 1 gate and report | §12 | all | **Now** | 15 |
| B1 | Checklist import from approved funder research | C-4 | Phase 3 milestone 3B merged (`grant_profile_items`) | **Needs Phase 3** | Bridge, after merge |
| B2 | Phase 5 steps inside Phase 3's guide | C-3, C-4 | Phase 3 milestone 3C merged (`guideFor`) | **Needs Phase 3** | Bridge |
| B3 | Application Readiness counts the Phase 5 checklist | C-4 | Phase 3 3C merged, Phase 3's agreement | **Needs Phase 3** (Phase 3's change) | Bridge, Phase 3 owns |
| B4 | Platform-track versions from real exports; `export_ref` foreign key | C-2, C-5 | Phase 4 exports merged | **Done** (2026-11-25) | Bridge |
| B5 | Analytics: strategy and writing time from Phase 3 and 4 rows | §7 | Phases 3 and 4 merged | **Done** (2026-11-25) | Bridge |

Everything Renan uses day to day in stage 1 (rows 1 to 13) works on the outside track without Phase 3 or 4. Rows B1 to B5 add to it later and change nothing already built.

## 3. Build order

```
Task 1 foundation
 ├── Task 2 milestones ─────────────────────────────┐
 └── Task 3 checklist ── Task 4 versions ───────────┴── Task 5 reminders
                              ├── Task 6 outside track
                              └── Task 7 approvals ── Task 8 e-signature
                                        └── Task 9 submissions ── Task 10 outcomes
Task 11 application page (after 10) ── Task 12 board and pages ── Task 13 analytics ── Task 14 fixtures ── Task 15 gate
```
Tasks 2 and 3 can run side by side (different files). Every other task waits for the one before it, because each migration builds on the previous one's tables.

## 4. Who depends on Phase 5

| Consumer | Uses | Contract | Breaks if Phase 5 |
|---|---|---|---|
| Phase 4 writer | `registerVersion` | C-2 | renames the action, its input or the version statuses |
| Phase 3 guide | `getOpsSnapshot`, `opsNextStep` | C-3 | removes or renames a snapshot field |
| Every phase's stage moves | `private.grant_ops_stage_guard` | C-1 | adds a refusal outside its own invariants |

## 5. Shared files touched (merge watch list)

| File | Phase 5 change | Also touched by |
|---|---|---|
| `src/lib/nav.ts` | Three Grants items | Phase 3 (Knowledge and others) |
| `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts` | Phase 5 labels in their own block | Phases 3, 4 |
| `src/lib/actions/common.ts` | GR501 to GR517 words in their own block | Phases 3, 4 |
| `supabase/tests/rls.test.sql`, `supabase/tests/schema.test.sql` | New tables in their own block | Phases 3, 4 |
| `src/app/(app)/clients/[clientId]/grants/applications/[applicationId]/page.tsx` | New sections | Phase 3 (Strategy link, assessments), Phase 4 (writer links) |
| `src/lib/database.types.ts` | Regenerated | Every phase |

The application page is the likeliest conflict. Phase 5 puts its sections in one new component, `ops-sections.tsx`, and adds a single line to the page, so a merge touches one line.
