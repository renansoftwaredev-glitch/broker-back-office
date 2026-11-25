# Grant platform, Phase 5: agency automation and application management (design)

Date: 2026-11-16. Branch `claude/grant-operations-p5`, worktree `.claude/worktrees/grant-operations-p5`. Base: 94131345, the Phases 1–2 commit whose gate rerun passed (Phase 3 started from the same commit).

**Status: Renan said on 2026-11-16 (relayed by the starting session) to build with best judgement and review in the morning. The defaults of §17 are in use and stay changeable.** Every "does" below is a target. The ledger, `.superpowers/sdd/2026-11-16-grant-operations-phase-5/progress.md`, records what is actually built and tested (F6).

Companion documents:
- Plan: `docs/superpowers/plans/2026-11-16-grant-operations-phase-5.md`
- Dependency map: `docs/superpowers/specs/2026-11-16-grant-operations-phase-5-dependencies.md`
- Integration contracts (versioned): `docs/superpowers/specs/2026-11-16-grant-platform-contracts-v1.md`

Short names: **P12** the Phases 1–2 spec (`2026-11-13-grant-intelligence-design.md`), **P3** the Phase 3 spec (`2026-11-15-grant-intelligence-phase-3-design.md`, on the Phase 3 branch), **DIR** Renan's Master Build Directive, **C-n** a contract in the contracts document. **[A]** marks an assumption Renan can change.

## 1. What and why

Phases 1–2 find grants and check fit. Phase 3 researches the grant and plans the application. Phase 4 writes it. Phase 5 runs the agency around all of that: who works on which application, what is due when, what the client still owes, what the client approved, what was submitted, and what came back.

Renan knows nothing about grants. So the system must say, on every application, what happens next and who does it. It must also make the risky steps impossible to skip: no submission without the client's written approval of that exact version, and no award figure without the funder's notice.

**When the first build stage counts as done** (targets):
1. Every application has a lead, dated milestones and CRM tasks, and reminders arrive before each funder deadline and each milestone.
2. Each application has a document checklist that shows what is missing, requested, received, accepted or expiring before the deadline.
3. A final application file can be registered as a numbered version, approved inside the agency, then approved by the client in writing. The approval names that exact file.
4. A submission can be recorded only for an approved version. Funder messages and status changes are recorded against it.
5. Awards, declines, amounts, reviewer feedback and closeout are recorded, each with the funder's notice attached.
6. An agency board, a deadlines list, a "My grant work" page and an analytics page show recorded numbers only.
7. pgTAP, unit, integration and e2e tests prove isolation, the approval rules and every stage guard. Every writer leaves an audit row.

## 2. Rules that bind this design

| # | Rule |
|---|---|
| P12 R1–R7, F1–F6 | All bind. Most relevant here: company isolation (R1), deadlines kept with time and zone (F2), test data never shown as live (F4), retention guards (F5), honest status (F6). |
| P3 decisions | Bind where Phase 5 touches the same rows. P3 §13.3 is kept: nothing submits or certifies for the client. |
| DIR fixed rules | Nothing is invented. A person approves before anything is submitted. Eligibility is checked before any writing. |
| Owner rules | Plain words for a non-expert. Every feature is a full flow (where the result lands, who is told, the next step). Client-facing words promise no results and name no AI tool or vendor. Analytics show recorded numbers only. The CRM is for Trifecta's own use. |
| Session rules | Do not disturb Phase 3 or Phase 4. Reuse the CRM's tasks, pipelines and deals, notifications, the send gate and demo guard, authorizations and consents, the document vault and links, and the audit log. Do not fork them. Nothing is pushed, merged or deployed. |

**Additive only.** Phase 5 adds tables, nullable columns, triggers and functions. It changes no Phases 1–2 function body. It adds no value to any closed list that Phase 3 widens (P3 §4.9): not `grant_jobs.kind`, not `grant_documents.kind`, not `vault_access_log.reason`, not the vault classes. Where it needs a new kind of thing, it uses a new table (C-6).

## 3. Decisions in this design (for Renan to confirm)

| # | Decision | Why |
|---|---|---|
| D5-1 | The application's existing `stage` (13 stages, P12 §4.5) stays the one pipeline. Phase 5 does not create a CRM pipeline or deal per application. | The stages are guarded by the database. A free-drag deal board would offer moves the database refuses, and two copies of the stage would drift apart. The board reuses the house layout, not the deal tables. |
| D5-2 | Milestones are CRM tasks. A milestone row only adds the application and its kind. The task holds the title, due time, assignee and done state. | One source of truth for due dates. Staff already see tasks in the CRM task list. |
| D5-3 | Client approval needs written evidence: an e-signature through the CRM's own signing system, or an uploaded signed form or saved email. Phone and in-person approvals can be noted but never count as approval. [A] | "Explicit authorization" needs proof that names the version. |
| D5-4 | The client (their authorized representative) presses Submit in the funder's portal. Trifecta records the submission. Agency staff never submit or certify. [A] | P3 §13.3 already says so on screen. Changing it is Renan's call (§17 Q1). |
| D5-5 | An application can be prepared outside the platform (a hand-written file uploaded as a version). This "outside track" works now, before Phase 4 exists. It needs an ELIGIBLE decision on the grant's current version and an owner's or admin's start. [A] | Trifecta can run real applications through Phase 5 now. Phase 4's writer becomes the default track once it ships. |
| D5-6 | A version is pinned to one stored vault file. Its fingerprint is the SHA-256 of the stored (encrypted) object, computed on the server. | The browser encrypts uploads, so the server cannot hash the readable file without decrypting it. Decrypting would need a new vault access reason, a closed list Phase 3 also changes. The stored object never changes, so its hash pins the exact file. |
| D5-7 | Phase 5 sends no message to a client by itself. It reuses the document link (which has its own reminder task) and the signing system's emails, which already pass the send gate. Reminders go to staff. [A] | No new send path to keep compliant. Automatic client reminders can come later through the automation engine (§17 Q4). |
| D5-8 | Reviewer feedback is typed by staff as a short summary. Phase 5 never sends it to a model. | P3 keeps reviewer comments unread by AI until consent wording is settled (P3 GR041, lawyer packet L7). |

## 4. Architecture

### 4.1 Where it sits

```
grant workspace (one per company, Phase 1)
└── grant application (one per workspace and grant, Phase 2)      ← stage is the pipeline
    ├── lead (Phase 5)                     ← an assigned staff member, or an owner or admin
    ├── milestones → CRM tasks (Phase 5)   ← due dates, assignees, done state live on the task
    ├── document checklist (Phase 5)       ← items, each fulfilled by a workspace document
    │      └── client requests → existing document links (/d/)
    ├── versions (Phase 5)                 ← one stored file each, fingerprinted
    │      ├── internal approval (owner or admin)
    │      └── client approvals (written evidence, or CRM e-signature)
    ├── submissions (Phase 5)              ← only for a client-approved version
    │      └── funder events (messages, status changes, follow-ups)
    ├── outcomes (Phase 5)                 ← award or decline, with the notice
    └── closeout (Phase 5)                 ← final report and closeout dates → retention events
```

Phase 3 hangs strategy briefs and assessments on the same application. Phase 4 hangs drafts, budgets, reviews and exports on it. Phase 5 meets Phase 4 at one point: a finished export becomes a Phase 5 version (C-2).

### 4.2 Stage ownership

The 13 stages exist since Phase 2. Each phase moves only its own stages (C-1):

| From → to | Owner | Function |
|---|---|---|
| discovered ↔ eligibility_review ↔ client_information_needed | Phase 2 | `grant_check_save` |
| any open stage → withdrawn | Phase 2 | `grant_application_withdraw` |
| → strategy_in_progress → strategy_approval | Phase 3 | `grant_application_stage_move` |
| strategy_approval → drafting → internal_review → client_review (platform track) | Phase 4 | Phase 4's functions |
| eligibility_review or client_information_needed → drafting → client_review (outside track) | Phase 5 | `grant_application_outside_move` |
| client_review → ready_to_submit, and back | Phase 5 | `grant_client_approval_record`, version triggers |
| ready_to_submit → submitted, and back on a technical rejection | Phase 5 | `grant_submission_record`, `grant_funder_event_record` |
| submitted → awarded, declined or withdrawn | Phase 5 | `grant_outcome_record` |

One trigger, `private.grant_ops_stage_guard`, enforces Phase 5's invariants whoever moves the stage (§6.8). It never encodes another phase's moves.

### 4.3 Code layout (new)

| Path | Holds |
|---|---|
| `src/lib/grants/ops/` | Pure, tested modules: `contract.ts` (the C-3 types), `milestones.ts` (the milestone plan from a deadline), `checklist.ts` (item status), `approval.ts` (the approval statement and fingerprint display), `deadlines.ts` (reminder thresholds), `analytics.ts` (shaping the analytics rows), `fingerprint.ts` (hashing a stored object), `snapshot.ts` and `next-step.ts` (the C-3 read model), `words.ts` (fixed words) |
| `src/lib/grants/ops/sources/` | `checklist-source.ts`: the adapter for importing checklist items. Phase 5 ships the manual source and a test fixture source; Phase 3's source comes in a bridge task (C-4) |
| `src/lib/actions/grant-ops.ts` | Lead, milestones, outside-track moves |
| `src/lib/actions/grant-checklist.ts` | Checklist items, client requests |
| `src/lib/actions/grant-versions.ts` | Versions, fingerprints, internal and client approvals |
| `src/lib/actions/grant-submissions.ts` | Submissions, funder events, outcomes, closeout |
| `src/app/(app)/clients/[clientId]/grants/board/` | Agency board and deadlines |
| `src/app/(app)/clients/[clientId]/grants/my-work/` | My grant work |
| `src/app/(app)/clients/[clientId]/grants/analytics/` | Analytics (owners and admins) |
| `src/app/(app)/clients/[clientId]/grants/applications/[applicationId]/` | New sections on the existing application page |
| `supabase/migrations/20261125NNNN00_grants_ops_*.sql` | Schema, functions, cron (C-7) |
| `supabase/tests/grants_p5_*.test.sql` | pgTAP |

### 4.4 Menu

The Grants group gains three items, all gated by the existing `grant_desk` module (no new module):
- **Applications**: the board, with a Deadlines tab
- **My grant work**
- **Grant analytics**: owners and admins only

## 5. Database design

Conventions are P12's and P3's: `bigint generated always as identity` ids, `client_id` and `workspace_id` on every workspace table, composite foreign keys, RLS on, `revoke all` then `grant select` to `authenticated`, no member write policy, writers are `security definer` with `search_path = ''`, every writer audits through `private.audit`. Every free-text column a person writes has the `private.grant_reject_sensitive` trigger. Select policy on every new table: `workspace_id = any (array(select private.grant_workspace_ids()))`.

**Test data (F4).** Every Phase 5 table that hangs off an application has `test_data boolean not null`. It is set by the writer from the grant's `data_origin` (true unless `live`), never taken from the caller. Screens show `TestDataNote`. Analytics never count it.

### 5.1 Additions to `grant_applications` (nullable columns)

- `lead_user_id uuid`: the person responsible. Must be an owner or admin of the agency, or a member of `grant_workspace_staff` for this workspace (GR501). When that staff row is deleted, a trigger clears the lead and tells the owners and admins.
- `prep_track text check (prep_track in ('platform', 'outside'))`: null until writing starts. `outside` is set only by `grant_application_outside_move`. Once set it never changes.

### 5.2 `grant_milestones`

| Column | Meaning |
|---|---|
| `client_id`, `workspace_id`, `application_id` | Owner; `(workspace_id, application_id)` to `grant_applications (workspace_id, id)` |
| `task_id` | `(client_id, task_id)` to `tasks (client_id, id) on delete cascade`. The task holds title, `due_at`, assignee and `done_at`. |
| `kind` | `internal`, `client_documents`, `client_approval`, `submit_by`, `follow_up`, `report_due` |
| `due_tz` | The IANA zone the date was entered in (F2) |
| `planned_from_close_at` | The funder deadline a planned milestone was computed from, or null for one added by hand |
| `offset_days` | For planned milestones: days before the deadline |
| `test_data`, `created_by`, `created_at`, `updated_at` | |

Task titles carry no grant or company name: tasks are readable by every member of the client account, so workspace data stays out of them (the P12 rule for the missing-information task). Title form: "Grant milestone: client documents due". The task's contact is the workspace's primary contact. The task description holds only the link to the application page.

**The milestone plan** [A]. "Plan the dates" makes these from the funder's deadline, each a task for the lead:

| Milestone | Days before the deadline |
|---|---|
| Client documents due | 14 |
| Internal review done | 7 |
| Client approval received | 4 |
| Submit by (leaves time for portal problems) | 2 |

A date that falls in the past is not created; the page lists it as "Too late to plan". With an unknown deadline time (`close_time_basis = 'unknown'`), the plan uses the deadline date at 09:00 in the funder's zone and says so. With no deadline at all (rolling), nothing is planned (GR502) and staff add dates by hand.

### 5.3 `grant_package_items` (the document checklist)

| Column | Meaning |
|---|---|
| `client_id`, `workspace_id`, `application_id` | |
| `title` | What the funder asks for, in plain words, at most 200 characters |
| `kind` | `attachment`, `form`, `letter`, `registration`, `budget`, `narrative`, `other` |
| `required` | true or false |
| `source` | `staff`, `funder_research` (Phase 3 bridge), `fixture` (tests only, needs the seed flag) |
| `citation_url`, `citation_quote` | Where the funder asks for it. Optional for staff items; required for `funder_research` items |
| `grant_document_id` | The document that fulfils it: `(workspace_id, grant_document_id)` to `grant_documents (workspace_id, vault_document_id)`, so only this workspace's documents (R1) |
| `request_link_id` | The document link that asked the client for it, if any |
| `accepted_by`, `accepted_at` | A person checked the document fits the item |
| `waived_by`, `waived_note` | Owner or admin only: "the funder does not need this from us" with a reason |
| `test_data`, `created_by`, `created_at`, `updated_at` | |

Status is computed, never stored (`checklist.ts` and its SQL twin `private.grant_package_item_status`):
- `missing`: no document and no open request
- `requested`: no document, the client link is open
- `received`: a document is attached, not yet accepted
- `accepted`: accepted, and its `valid_until` (from `grant_documents`) is empty or after the funder deadline
- `expires_before_deadline`: accepted, but `valid_until` is before the deadline
- `expired`: `valid_until` has passed
- `waived`

The application shows "6 of 9 required items ready". "Ready" means `accepted` or `waived`.

**Asking the client.** "Ask the client" builds one document link through the existing `document_link_create` for the workspace's primary contact, with one request per selected item. The link keeps its own reminder task ("Documents still missing: N of M"). When the client uploads, staff use the existing "Use as grant evidence" step, which binds the file to the company (R1), then attach it to the item.

### 5.4 `grant_application_versions`

| Column | Meaning |
|---|---|
| `client_id`, `workspace_id`, `application_id`, `version_no` | `unique (application_id, version_no)` |
| `source` | `outside_upload` or `platform_export` (Phase 4, C-2) |
| `export_ref` | The released client package's `grant_exports.id` (bigint, foreign key, one version per export; bridge B4); null for an upload |
| `grant_document_id` | The stored file, workspace-bound as in §5.3 |
| `fingerprint` | SHA-256 hex of the stored object; null while being computed |
| `byte_size`, `file_name` | As stored |
| `status` | `fingerprinting`, `registered`, `internal_approved`, `superseded`, `withdrawn` |
| `internal_approved_by`, `internal_approved_at`, `internal_note` | Owner or admin; the note is required when the checklist is not complete (GR516) |
| `test_data`, `created_by`, `created_at`, `updated_at` | |

Rules:
- Registering a new version supersedes every older one of the same application. An approval of a superseded version no longer counts.
- If the application was `ready_to_submit`, a new version moves it back to `client_review` with an event: "A new version replaced the approved one."
- The fingerprint is written only by the service role (`grant_version_fingerprint_set`), after the server action downloads the stored object, hashes it and discards it. No plaintext is read, so no vault access reason is added.
- Only the newest version that is not superseded or withdrawn is "current".

### 5.5 `grant_client_approvals` (append-only)

| Column | Meaning |
|---|---|
| `client_id`, `workspace_id`, `application_id`, `version_id` | |
| `decision` | `approved`, `changes_requested`, `revoked` |
| `revokes_id` | For `revoked`: the approval it ends |
| `approver_contact_id` | A contact whose `company_id` is the workspace's company (GR507) |
| `approver_name`, `approver_title` | As the approver gave them |
| `authority_confirmed` | The approver stated they can approve for the company. Must be true for `approved` |
| `method` | `e_signature`, `signed_document`, `email`, `phone`, `in_person`. Only the first three can carry `approved` (D5-3) |
| `evidence_document_id` | Required for `signed_document` and `email`: a workspace document (the signed form, the email saved as PDF) |
| `signing_request_id` | Required for `e_signature`: `(client_id, signing_request_id)` to `signing_requests (client_id, id)`; that request must be `signed` |
| `fingerprint_approved` | Copied from the version at recording time; must equal it |
| `statement_version` | The version of the approval wording shown (`APPROVAL_STATEMENT_VERSION`) |
| `client_decided_at` | When the client approved (from the evidence), with time zone |
| `note`, `test_data`, `recorded_by`, `recorded_at`, `created_at`, `updated_at` | |

No role can update or delete a row; a revocation is a new row. An approval is **in force** when it is `approved`, not revoked, and its version is current. `private.grant_version_approved(version_id)` answers that, and both the stage guard and the submission writer call it.

**The approval statement** (fixed words, `approval.ts`, version `p5-approval-1`) [A], shown on the page, used as the e-signature text, and printable as the form to sign:

> I have read version {N} of our application to {funder} for "{grant title}" (file {file name}, {pages} pages, fingerprint {first 12 characters}). I approve it for submission on behalf of {company}. I am authorized to approve it. To the best of my knowledge the information in it is true. I understand that {agency name} helps prepare the application, does not submit or certify it for us, and does not promise any result.

Recording `approved` on a version while the application is at `client_review` moves it to `ready_to_submit` with an event. `changes_requested` keeps it at `client_review` and opens a task for the lead.

**E-signature path.** "Send for e-signature" creates a written signing document with the statement through the CRM's existing signing functions, addressed to the approver contact. The signing system's own emails pass the send gate and its demo checks. When the request is `signed`, the page offers "Record the signed approval", which records `method = 'e_signature'` with the request id. The plan's task starts with a code check that the existing signing functions accept this without any change to shared signing code; if they do not, the task stops and Renan is asked (P12 rule: no change to shared services without review).

### 5.6 `grant_submissions` and `grant_funder_events`

**`grant_submissions`**:

| Column | Meaning |
|---|---|
| `client_id`, `workspace_id`, `application_id`, `version_id` | The version must have an approval in force (GR505) |
| `approval_id` | The approval relied on |
| `submitted_at`, `submitted_tz` | When the funder's portal accepted it, as the receipt shows |
| `submitted_by_party` | `client` only in this design (D5-4) |
| `submitted_by_name` | The client's representative who submitted |
| `channel` | `grants_gov`, `funder_portal`, `email`, `mail`, `other` |
| `confirmation_number` | The funder's tracking number, at most 100 characters, sensitive guard on |
| `confirmation_document_id` | The receipt or confirmation email, a workspace document. A confirmation number or a receipt is required (GR508) |
| `requested_cents` | The amount the application asks for, as written in the version. Null when not stated; analytics then list it as "amount not recorded" |
| `deadline_at` | The grant's `close_at` at recording time (null when unknown) |
| `on_time` | Generated: `submitted_at <= deadline_at`, null when `deadline_at` is null |
| `supersedes_id` | A corrected resubmission before the deadline points to the one it replaces |
| `note`, `test_data`, `recorded_by`, `recorded_at`, `created_at`, `updated_at` | |

Recording a submission moves the stage `ready_to_submit → submitted` with an event, and closes the "Submit by" milestone task.

**`grant_funder_events`**: everything the funder says after submission.

| Column | Meaning |
|---|---|
| `client_id`, `workspace_id`, `application_id`, `submission_id` | |
| `kind` | `received`, `validated`, `rejected_technical`, `under_review`, `information_requested`, `interview_or_site_visit`, `other` |
| `occurred_at`, `occurred_tz`, `channel` (`portal`, `email`, `letter`, `phone`, `meeting`) | |
| `summary` | At most 1,000 characters, typed by staff, sensitive guard on |
| `document_id` | The message saved as a workspace document, optional |
| `follow_up_due_at`, `follow_up_milestone_id` | A date set here creates a `follow_up` milestone (task) for the lead |
| `test_data`, `recorded_by`, `recorded_at`, `created_at`, `updated_at` | |

A `rejected_technical` event (for example a Grants.gov validation error) moves the stage back to `ready_to_submit` with an event, so the client can fix and resubmit. The approval stays in force if the version is unchanged.

Awards and declines are outcomes (§5.7), not events.

### 5.7 `grant_outcomes` (append-only) and `grant_closeouts`

**`grant_outcomes`**:

| Column | Meaning |
|---|---|
| `client_id`, `workspace_id`, `application_id`, `submission_id` | |
| `decision` | `awarded`, `declined`, `withdrawn` (the client withdrew after submitting) |
| `decided_on` | The date on the notice |
| `notice_document_id` | The award letter, decline letter or email, a workspace document. Required for `awarded` and `declined` (GR510) |
| `amount_awarded_cents` | Required and above 0 for `awarded` (GR511); null otherwise |
| `award_number`, `period_start`, `period_end` | As the notice gives them |
| `match_required_cents` | Cost share the award requires, if stated |
| `feedback_summary` | Reviewer feedback in staff's words, at most 4,000 characters, sensitive guard on, never sent to a model (D5-8) |
| `feedback_score_text` | A score exactly as the funder wrote it ("82 of 100"), at most 100 characters. Never turned into a number |
| `feedback_document_id` | The reviewer comments file, optional |
| `supersedes_id`, `correction_note` | A correction is a new row; only owners and admins correct |
| `test_data`, `recorded_by`, `recorded_at`, `created_at`, `updated_at` | |

The newest row that nothing supersedes is the outcome. Recording it moves `submitted` to `awarded`, `declined` or `withdrawn`. For an award, it offers "Add reporting dates" (milestones of kind `report_due`).

**`grant_closeouts`**: one per awarded application.
- `final_report_on`, `closed_out_on`, `closeout_document_id` (the funder's closeout letter, optional), `note`, `recorded_by`, `recorded_at`.
- Writing `final_report_on` or `closed_out_on` sets the event dates on the application's retention assignments for the events `final_financial_report` and `award_closeout` (P12 §4.3.2), through the existing retention functions. The keep-until date is then recomputed by the existing rules. A legal hold still stops disposal.
- The stage stays `awarded`. Screens show "Closed out on {date}".

### 5.8 Stage guard (`private.grant_ops_stage_guard`, before update of `stage`)

It refuses, whoever the caller is:
- entering `ready_to_submit` without an approval in force for the current version (GR505);
- entering `submitted` without a submission row for the current version written in the same transaction (GR509);
- entering `awarded`, `declined` or `withdrawn` from `submitted` without an outcome row (GR510);
- leaving `submitted` for `ready_to_submit` except through a `rejected_technical` event (GR509);
- entering `strategy_in_progress` or `strategy_approval` when `prep_track = 'outside'` (GR512).

Moves the trigger does not mention pass unchanged, so Phases 2–4 keep their own rules.

### 5.9 Functions (writers)

Member writers (`authenticated`, definer, audited). Reach is `private.grant_workspace_ids()`; "owner or admin" is the agency role check of P12 §8.

| Function | Who | Does |
|---|---|---|
| `grant_application_lead_set(app, user)` | Owner or admin; staff may take an application with no lead in their workspace | Sets the lead; tells the new lead |
| `grant_milestone_add(app, kind, title, due_at, due_tz, assignee)` | Assigned staff, owner, admin | Creates the task and the milestone |
| `grant_milestone_plan(app)` | Same | The plan of §5.2; returns what it made and what was too late |
| `grant_application_outside_move(app, to_stage, note)` | Start: owner or admin. Later moves: assigned staff | Outside track: eligibility stages → `drafting` (needs ELIGIBLE on the current check, or test data; grant not Closed, GR006, GR513), `drafting → client_review` (needs the current version approved inside the agency, GR518) |
| `grant_package_item_add / _set / _accept / _waive` | Assigned staff; waive: owner or admin | Checklist |
| `grant_package_request(app, item_ids, expires_days)` | Assigned staff | One document link for the primary contact |
| `grant_version_begin(app, grant_document_id, source, export_ref)` | Assigned staff | A version in `fingerprinting`; supersedes older ones |
| `grant_version_internal_approve(version, note)` | Owner or admin | Needs `registered` and a fingerprint (GR503); checklist complete or a note (GR516); refused while the latest eligibility decision is INELIGIBLE (GR513). The client approval and submission writers refuse on INELIGIBLE too. |
| `grant_version_withdraw(version, note)` | Assigned staff | |
| `grant_client_approval_record(jsonb)` | Assigned staff | §5.5 rules; moves to `ready_to_submit` |
| `grant_client_approval_revoke(approval, note)` | Assigned staff | New `revoked` row; moves back to `client_review` |
| `grant_submission_record(jsonb)` | Assigned staff | §5.6; moves to `submitted` |
| `grant_funder_event_record(jsonb)` | Assigned staff | §5.6 |
| `grant_outcome_record(jsonb)` | Assigned staff; corrections owner or admin | §5.7; moves to the outcome stage |
| `grant_closeout_record(jsonb)` | Owner or admin | §5.7; sets retention event dates |

Service-role functions: `grant_version_fingerprint_set(version, fingerprint, byte_size)`, `grant_ops_daily(now)` (cron).

Read functions (invoker, RLS decides): `grant_ops_board(client_id)`, `grant_ops_my_work(client_id)`, `grant_ops_deadlines(client_id, from, to)`, `grant_ops_analytics(client_id, from, to)`.

### 5.10 Error codes (GR500 to GR599, C-7)

| Code | Words |
|---|---|
| GR501 | "Choose a person who works on this customer's grants." |
| GR502 | "This grant has no fixed deadline, so dates cannot be planned from it. Add each date by hand." |
| GR503 | "This file is still being checked. Try again in a minute." |
| GR504 | "A newer version replaced this one. Use the newest version." |
| GR505 | "The client must approve this exact version in writing before it can be submitted." |
| GR506 | "Attach the client's written approval: the signed form, or their email saved as a PDF." |
| GR507 | "The person approving must be a contact at this customer's company." |
| GR508 | "Enter the funder's confirmation number or attach the receipt." |
| GR509 | "This application has not been submitted yet." |
| GR510 | "Attach the funder's notice (the award or decline letter or email)." |
| GR511 | "Enter the amount awarded." |
| GR512 | "This application is being prepared outside the platform, so the strategy steps do not apply." |
| GR513 | "This customer must be eligible for the grant as it is now before writing starts. Check eligibility again." |
| GR514 | "The approver must confirm they can approve for the company." |
| GR515 | "Only a signed form, a saved email or an e-signature counts as approval." |
| GR516 | "Some required documents are not ready. Add a note saying why it can go ahead anyway." |
| GR517 | "A closeout needs the award recorded first." |
| GR518 | "Approve this version inside the agency first." |
| GR519 | "The follow-up date is before the client submitted the application. Choose a date after the submission." (stage 2, T9 M3) |

Existing codes reused: GR004 (owners and admins only), GR005 (not assigned), GR006 (grant closed), GR008 (test data only from seed scripts), GR014 (workspace archived), 42501 (no reach).

## 6. Deadline automation

**Cron** `grants-ops-daily`, 12:00 UTC (about 07:00 or 08:00 US Eastern) [A], calls `grant_ops_daily(now())`. All notices go through `private.grant_notify`, whose key makes each one arrive once. The function takes `now` so tests can move time.

| What | Who is told | When [A] | Key (one notice per) |
|---|---|---|---|
| Funder deadline of an application not yet submitted | Lead and the workspace's assigned staff | 14, 7, 3 and 1 days before, and on the day | application, deadline instant, threshold. A changed deadline gets new notices. |
| Funder deadline changed after dates were planned | Lead | The day the change is seen | application, new deadline |
| Milestone task due | Task assignee | 2 days before and on the day | task, threshold |
| Milestone task overdue | Task assignee; the lead too after 3 days | On the first day overdue, then weekly | task, week |
| Required checklist item missing or requested, deadline within 14 days | Lead | Once a week | application, week |
| Accepted document expires before the deadline | Lead | Once | item, document |
| Version waiting for internal approval more than 2 days | Owners and admins | Once | version |
| Client approval waiting more than 3 days after the version was approved inside the agency | Lead | Once, then weekly | version, week |
| Funder follow-up date | Follow-up task assignee | As a milestone | as a milestone |
| Award report due | Report task assignee | As a milestone | as a milestone |

Notice texts name the grant and the customer; notices are private to one person. Each links to the application page. Nothing is sent to the client (D5-7).

## 7. Analytics (owners and admins)

Every figure is a count, sum or date difference of recorded rows. Each shows what it counts and over how many records. Test data is excluded and the page says how many test records were left out. Nothing is projected, scored or predicted.

| Panel | Figures | Rows used |
|---|---|---|
| Staff workload | Per lead: open applications; open milestone tasks; overdue tasks; funder deadlines in the next 14 days | `grant_applications`, `grant_milestones` + `tasks` |
| Throughput | Applications that entered each stage per month; median days between two stages, with the count it is computed over ("median 12 days, 7 applications"). A median over fewer than 3 shows the values instead [A] | `grant_application_events` |
| Deadline compliance | Submissions on time, late, and deadline unknown; milestone tasks done by their due time, late, and still open | `grant_submissions.on_time`, `tasks.due_at`, `tasks.done_at` |
| Submitted funding | Sum of `requested_cents` of the newest submission of each application, by month and by funder; the count of submissions with no amount recorded | `grant_submissions` |
| Actual awards | Count awarded, declined and withdrawn; sum of `amount_awarded_cents`; "awarded N of M decided" (a count, never called a rate or a chance) | `grant_outcomes` |

Filters: period (this month, last 3 months, this year, all time) and lead. Staff do not see this page; they see their own numbers on "My grant work".

## 8. Permission model

P12 §8 and P3 §14 hold. Phase 5 adds:

| Who | Phase 5 workspace rows | Writers |
|---|---|---|
| Owner, admin | Every workspace of their agency | All; only they start the outside track, approve versions inside the agency, waive checklist items, correct outcomes, record closeouts, see analytics |
| Staff | Only workspaces they are assigned to | Milestones, checklist, versions, client approvals, submissions, funder events, outcomes on those workspaces; may take an unassigned application |
| Partner, client, anonymous | None | None |

Isolation:
- Every Phase 5 table is workspace-bound with composite keys. Every document reference is `(workspace_id, grant_document_id)` to `grant_documents`, so no row can cite another company's file (R1).
- Board, deadlines and analytics read under the caller's RLS. Staff never see another workspace's application on any of them.
- Phase 5 never lists `vault_documents` under a staff session (P3 §14).
- CRM tasks are client-wide, so milestone tasks carry no workspace data (§5.2).
- Signing requests are client-wide too. The e-signature title is generic ("Grant application approval"). The signer's name and email are already visible to members on the contact. [A]

**Audit labels** (`src/lib/audit/labels.ts`): `grant_application.lead_set`, `.outside_move`; `grant_milestone.add`, `.plan`; `grant_package_item.add`, `.set`, `.accept`, `.waive`, `.request`; `grant_version.begin`, `.fingerprint`, `.internal_approve`, `.withdraw`; `grant_client_approval.record`, `.revoke`; `grant_submission.record`; `grant_funder_event.record`; `grant_outcome.record`, `.correct`; `grant_closeout.record`.

## 9. Flows

Each flow says where it starts, what it creates, where the result shows, who is told and the next step.

**9.1 Take on an application.** Starts: the application page, "Choose a lead". Creates: the lead. Shows: the page header and the board card. Told: the new lead. Next: "Plan the dates".

**9.2 Plan the dates.** Starts: "Plan the dates" (needs a funder deadline). Creates: four milestone tasks. Shows: the Team and dates section, My grant work, the CRM task list, Deadlines. Told: the assignees, through the daily reminders. Next: the checklist.

**9.3 Build the checklist.** Starts: "Add what the funder asks for". Creates: items with the funder's words and the link. Shows: the Documents checklist section, "N of M ready". Told: nobody. Next: "Ask the client" for missing items, or attach workspace documents.

**9.4 Ask the client for documents.** Starts: "Ask the client", items ticked. Creates: one document link with its reminder task. Shows: the items as Requested; the link on the contact's Documents tab. Told: the client gets the link the way the CRM already sends it (staff send it; the send gate applies). Next: when files arrive, "Use as grant evidence", then attach and accept.

**9.5 Prepare outside the platform** (until Phase 4, and later by choice). Starts: an owner or admin chooses "Prepare it outside the platform" on an ELIGIBLE application. Creates: `prep_track = 'outside'`, stage `drafting`, an event. Shows: the stage; the Versions section. Told: the lead. Next: "Upload the final file".

**9.6 Register a version.** Starts: "Upload the final file" (outside track) or Phase 4's "Send to client review" (platform track, C-2). Creates: a version, fingerprint computed in seconds. Shows: Versions, with number, file, fingerprint and status. Told: owners and admins ("Version N is waiting for your approval"). Next: internal approval.

**9.7 Approve inside the agency.** Starts: an owner or admin, "Approve for the client". Creates: `internal_approved`. If the checklist is not complete, a note is required. Shows: Versions; the outside track moves to `client_review`. Told: the lead. Next: get the client's approval.

**9.8 Client approval.** Starts: "Send for e-signature" or "Record a written approval". Creates: an approval row, or a signing request first. Shows: Versions, "Approved by {name}, {title}, on {date}, method {method}", with the evidence link. Told: the lead. The stage moves to `ready_to_submit`. Next: "The client submits it in the funder's portal. Record the submission when they have."

**9.9 Record the submission.** Starts: "Record the submission". Creates: the submission, the event, the done "Submit by" task. Shows: the Submission section with on-time or late, the board column Submitted. Told: owners and admins. Next: "Record what the funder says".

**9.10 Funder news.** Starts: "Record a funder update". Creates: an event, and a follow-up task when a date is set. Shows: the Funder updates list. Told: the follow-up assignee. Next: the follow-up, or "Record the decision".

**9.11 Decision.** Starts: "Record the decision", notice attached. Creates: the outcome; the stage moves. Shows: the Outcome section, analytics. Told: owners, admins and the lead. Next: for an award, "Add reporting dates"; for a decline, "Save the reviewer feedback".

**9.12 Closeout.** Starts: an owner or admin, "Record closeout". Creates: the closeout; retention event dates. Shows: "Closed out on {date}"; the retention page's recomputed keep-until. Told: nobody. Next: none; the application is finished.

## 10. Screens

All under `/clients/[clientId]/grants/`, funding clients only (`notFound()` otherwise), module `grant_desk`. House components only. Each page says in one sentence what it is for, has one primary action, gives every term a tooltip, passes axe, and gets an `impeccable` pass (Operate mode). Test-data rows carry `TestDataNote`.

| Page | Path | Shows |
|---|---|---|
| Board | `/board` | Columns: Finding and checking (discovered, eligibility_review, client_information_needed), Strategy, Writing, Client review, Ready to submit, Submitted, Decided. Withdrawn behind a toggle. Card: customer, grant, funder deadline with zone, lead, next milestone, checklist "N of M ready". Filters: lead, deadline within 7, 14 or 30 days. No drag and drop: moves happen on the application page, where each guard explains itself. |
| Deadlines | `/board/deadlines` | The next 60 days, by week: funder deadlines and milestone tasks, each with its application |
| My grant work | `/my-work` | My milestone tasks by due date, applications I lead, approvals waiting on me (owners and admins), overdue first |
| Analytics | `/analytics` | §7 |
| Application page, new sections | `/applications/[applicationId]` | "What happens next" line from `opsNextStep()`; Team and dates; Documents checklist; Versions and client approval; Submission; Funder updates; Outcome and closeout |

Empty states: "No applications yet. Start one from the Grant Finder." "No dates planned. Plan the dates from the funder's deadline." "Nothing waiting on you." Error states reuse the code words of §5.10.

Fixed words: "The client reviews, signs and submits. We never submit or certify for them." (P3) on Versions and Submission. "These are the amounts recorded from funder notices. They do not predict future awards." on the awards panel.

## 11. Integration with Phases 3 and 4

The full contracts are in the contracts document. In short:
- **Phase 3.** Phase 5 never writes the strategy stages and never re-creates a Phase 3 function. After Phase 3 merges, a bridge task imports checklist items from approved `submission_rule` profile items (C-4) and adds Phase 5's next steps to Phase 3's guide. Until then the checklist is filled by hand, and tests use a fixture source marked test data.
- **Phase 4.** Phase 4 moves the platform track to `client_review` and calls Phase 5's `registerVersion` for the export the client will review (C-2). Phase 5 runs approval, submission and outcome on it. Until Phase 4 merges, tests use a seed-only fixture export marked test data. A fixture version can never be submitted as live: its `test_data` is true and analytics leave it out.

## 12. Testing

| Suite | Covers |
|---|---|
| pgTAP (`grants_p5_*`) | Five-role read test on every new table (unassigned staff, staff of another workspace in the same client account, another agency, a partner, anonymous: 0 rows). Every guard of §5.8 from every caller, the service role included. Approval rules: wrong company contact, `phone` as approval, missing evidence, fingerprint mismatch, superseded version, revoked approval. Submission without approval; outcome without notice or amount. Append-only tables refuse update and delete for every role. `test_data` cannot be set by the caller. Cross-workspace document references fail (23503). Reminders with a moved `now`: each notice once, a changed deadline gives new ones. Analytics equal hand counts on a fixed data set, with test data excluded. Retention dates set by closeout. |
| Unit | `milestonePlan` (past dates, unknown time, rolling, zones and daylight saving), `checklistStatus` (every status, expiry exactly at the deadline), `approvalStatement` (every placeholder, no promise or vendor word), `deadlineThresholds`, `opsNextStep`, analytics shaping, the error-code table |
| Integration | The fingerprint action: hash of a stored object equals a hash computed in the test; a missing object leaves `fingerprinting` and says so; the e-signature path against the local signing functions |
| E2E (Playwright, axe) | The outside-track journey on fixture data marked "Test data": lead, plan dates, checklist, ask the client, register a version, approve inside, record a written approval, record a submission, a funder update, an award, a closeout. A second staff member of another workspace sees none of it on the board, deadlines or the application URL. Analytics show the test record left out. |

Gate (as P12 §13): `typecheck`, `lint`, `test`, `test:int`, `test:db`, `test:e2e`, under the machine-wide e2e lock.

## 13. Build order

Buildable now, on the Phases 1–2 foundation: everything in §5 to §10 for the outside track. Needs Phase 3: the checklist import and the guide steps. Needs Phase 4: platform-track versions in real use (the interface is built and tested with a fixture now). The dependency map has the full table and order.

## 14. Out of scope for Phase 5 stage 1

- Client login (P12 D2, P3 PI-1).
- Agency staff submitting in a funder's portal (D5-4, §17 Q1).
- Automatic messages to clients (D5-7, §17 Q4).
- Lessons learned and private playbooks from outcomes (P12 §7.3 lists them for Phase 5; Phase 3 already ships agency playbooks). Proposed as stage 2 after outcomes have real rows.
- Reading reviewer feedback with a model (D5-8).
- A fee or invoice per award. P3 forbids any fee field that takes a percentage of an award.
- Calendar sync (ICS feeds) to outside calendars.
- Pushing, merging or deploying.

## 15. Risks

| Risk | Guard |
|---|---|
| A merge of Phases 3, 4 and 5 conflicts in shared list files | Each phase appends in its own marked block; `database.types.ts` is regenerated, never hand-merged (C-7) |
| Phase 4 designs its own client-approval step | The contract offers Phase 5's; Phase 4's session has been told (§16) |
| The stored-object hash differs from what the client opened | The stored object is write-once (checked in the plan's first version task); the statement also names file name and pages |
| Staff record an approval the client did not give | Evidence is required and audited; e-signature is offered first |
| Wrong award figures in analytics | Notice document required; corrections by owners and admins only, kept as history |

## 16. Coordination done

- Phase 4 session (`local_0c9c4221-…`): sent the stage-ownership proposal and the version handoff (2026-11-16). Phase 4 reserved migrations `20261120NNNNNN` and codes GR100 to GR149 itself, so Phase 5 moved to `20261125NNNNNN` and keeps GR500 to GR599 (C-7).
- Phase 3 session (`local_95e7ed6a-…`): replied 2026-11-16: no collision; Phase 3 moves only the strategy stages and stays below GR100; it also edits `nav.ts`, `labels.ts` and the rls and schema lists (small merge conflicts expected).
- Ports for this worktree: Supabase 603xx, app 3600 [A], unless Phase 4 replies with a clash.

## 17. Questions for Renan

| # | Question | Default if no answer |
|---|---|---|
| Q1 | Should Trifecta staff ever press Submit in a funder's portal for a client, with the client's written approval? | No. The client submits. |
| Q2 | Is an approval by email (saved as a PDF) enough, or must every approval be an e-signature? | Email, signed form or e-signature all count. |
| Q3 | Are the milestone offsets right (documents 14 days before, internal review 7, client approval 4, submit 2)? | As listed. |
| Q4 | Should clients get automatic reminder emails for missing documents and approvals, through the automation engine? | Not in stage 1; staff send the link. |
| Q5 | Should the outside track exist (applications written by hand and uploaded), or should every application wait for the Phase 4 writer? | It exists, started by an owner or admin. |
| Q6 | Who sees analytics: owners and admins only, or every staff member? | Owners and admins. |
