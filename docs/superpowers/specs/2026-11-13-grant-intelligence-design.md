# Grant intelligence platform: design

Date: 2026-11-13. Base: f4ee0f35 (branch `claude/grant-intelligence-8d6ac1`).

**Status: design approved by Renan (D8, D9). Phases 1–2 are planned, not built. No live API verification has been done yet.** Each "done" statement below is a target the build must meet. The progress ledger, `.superpowers/sdd/2026-11-13-grant-intelligence/progress.md`, records what has actually been built and tested.

Short names: **DIR** Renan's Master Build Directive "AI Grant Intelligence & Writing Platform" (2026-11-13), cited by section, e.g. DIR §7; **FS** the funding and credit pack spec `2026-10-09-funding-credit-pack-design.md`; **API** the API research notes `side-session-notes/local_ea775373-…/grant-api-research-2026-11-13.md` (copied into §5 below). **[A]** marks an assumption: a default Renan can change.

This document covers the eight items DIR §22 asks for: product architecture (§3), database schema (§4), API integration inventory (§5), research and evidence architecture (§6), AI workflow design (§7), permission model (§8), implementation milestones (§12) and test plan (§13). Phases 1 and 2 of DIR §19 are designed in full. Phases 3 to 5 are outlined so the foundation holds them; each gets its own spec and plan before it is built.

## 1. What and why

Trifecta helps businesses and nonprofits get funding. Today the funding pack handles loans and lenders (FS). This adds grants: find real grant opportunities, check whether a customer qualifies, and later research the funder, plan the application, write it, review it and track the outcome (DIR §1).

The directive's fixed rules (DIR §2):
- Nothing is invented: no grant, deadline, amount, rule, fact, citation or score.
- Every finding links to its source.
- Eligibility is checked before any writing.
- Accuracy beats persuasion.
- Loans, contracts and expired grants never show as open grants.
- A person approves before anything is submitted or said on a customer's behalf.

Renan's own rules apply too. Every feature is a complete flow, with a known place for each result, a person who is told and a next step. Client-facing words promise no results and name no AI vendor. Nothing claims proof Trifecta does not have.

**When Phases 1 and 2 count as done** (targets; none is met yet):
- Staff can add a grant customer and complete the onboarding.
- They can upload documents and review the facts read from them.
- They can search real Grants.gov and SAM.gov records, plus staff-entered grants that an owner or admin has approved.
- Each check returns ELIGIBLE, INELIGIBLE or NEEDS VERIFICATION, with a cited reason for every requirement. ELIGIBLE also needs a reviewed, complete set of requirements.
- Opportunity status and preparation readiness show beside the decision and never change it.
- Tests prove the isolation between customers (down to the company), the status rules and the eligibility rules.
- A live smoke run, made by an authorized request to the real Grants.gov API, has passed, and its report is committed.

Phases 1–2 are the foundation, not the product. The product is the grant intelligence and writing system of Phases 3–4 (§7.3).

## 2. Decisions made (Renan, 2026-11-13)

| # | Question | Decision |
|---|---|---|
| D1 | Where it lives | Inside the CRM's funding module, not a second app. A grant customer is a company in the Trifecta Funding client account, with its own grant workspace. |
| D2 | Customer access | Staff only for Phases 1–2. The data model leaves room for a client login later. |
| D3 | Phase 2 sources | Grants.gov and SAM.gov, plus staff-entered state, local, corporate and foundation grants that stay Unverified until an owner or admin approves them. |
| D4 | Grants.gov access | Both backends. The keyless legacy API is the default; the Simpler.Grants.gov API replaces it when `SIMPLER_GRANTS_API_KEY` is set. |
| D5 | Background work | The house pattern: a job table plus a pg_cron call to a secret-guarded worker route. |
| D6 | AI in Phases 1–2 | Only document fact extraction. Eligibility stays rule-based. |
| D7 | Sections 1–5 of the design | Approved in chat, one at a time. |
| D8 | Spec review (Renan, 2026-11-13) | Approved, with seven required refinements, R1–R7 below, folded into this version. |
| D9 | Plan review (Renan, 2026-11-13) | Plan approved and build authorized once the release-1 lock is free, with six final requirements, F1–F6 below, folded into this version. |

**Renan's final requirements (F1–F6):**
- **F1 Small-business size.** There is no single 500-employee cutoff. The program's own definition applies, or the industry size standard it points to. Employees, revenue and affiliates count where that standard counts them. When the standard cannot be verified, the result is NEEDS VERIFICATION (§7.1).
- **F2 Deadlines.** Each funder's stated deadline is kept with its time and time zone. A source-wide default time is used only where the source's own official instructions state it. An unknown time is shown as unknown (§4.4, §6).
- **F3 Document security.** An unscanned document is never treated as clean. DOCX is read by a well-tested library inside an isolated, resource-limited worker, not by a hand-written parser (§7.2, §11).
- **F4 Test data.** Simulated responses, recorded fixtures and synthetic grants can never show as verified live opportunities. Only an authorized request to the real source produces a live record (§4.4, §6).
- **F5 Retention.** No company delete, client delete, cascade or direct delete can remove a grant document that a policy, a legal hold or a pending disposal approval still protects (§4.3.2).
- **F6 Honest status.** This spec describes planned work. The ledger records what is actually built.

**Renan's refinements (R1–R7):**
- **R1 Company isolation.** A workspace document can come only from the workspace's own company. Matching the Trifecta Funding account is not enough. Database constraints, authorization checks and tests enforce it (§4.3, §8, §13).
- **R2 Eligibility completeness.** ELIGIBLE is never given just because no disqualifying rule was found. A person must review the complete eligibility requirements of the grant's current version and record that review. Missing official documents, unresolved eligibility text or an unreviewed rule set all give NEEDS VERIFICATION (§4.4, §7.1).
- **R3 Deadline logic.** Eligibility, opportunity status and preparation readiness are three separate results. The 21-day preparation window gives a readiness warning, never an eligibility failure. A passed close date makes the opportunity Closed (§6, §7.1).
- **R4 Retention.** Retention is a configurable policy that can hold federal, state, funder, contract and legal rules at once. The longest rule wins, and a legal hold stops all disposal. There is no fixed "3 years after archive" default (§4.3, §11).
- **R5 Live verification.** Phase 2 is not complete until the real Grants.gov API behaviour has been checked and authorized live smoke tests have passed. Live data and recorded test fixtures are marked apart in the database and on screen (§4.4, §12, §13).
- **R6 The whole product.** Phases 1–2 are the foundation. Phases 3–4 deliver the grant intelligence engine, historical award analysis, funder scoring criteria, approved successful-application examples, evidence-backed writing, budget analysis and independent review. The Phase 1–2 data model is built so those phases only add to it (§7.3, §7.4).
- **R7 Business grant coverage.** Phase 3 includes a concrete plan to add verified state, local, foundation, corporate and industry-specific opportunities (§7.5).

Why not a second app: the CRM already has the tenants, the owner/admin/staff roles, RLS with per-client staff assignment, the encrypted vault and its access log, the audit log, the AI step with schema-checked output and a cost meter, the worker pattern and the design system. A second app would rebuild all of it. One customer record covering both loans and grants also lets the vault documents already collected for loans (tax returns, bank statements, business documents) serve as grant evidence.

Note on names: `GrantsForm` and `setClientGrant` in the funding module are staff access permissions (the money and vault grants of FS §3). They have nothing to do with grant funding and stay as they are. New code uses the `grant_` prefix for tables and `src/lib/grants/` for modules; the access feature keeps its `client_grants` and `grant_set` names.

## 3. Product architecture

### 3.1 Where it sits

```
agency (Trifecta)
└── client account "Trifecta Funding" (funding pack)  ← existing tenant, RLS, staff assignment
    ├── companies / contacts / deals                    ← existing
    ├── vault documents                                 ← existing, encrypted
    └── grant workspaces (one per company)              ← new, private per customer
        ├── assigned staff
        ├── evidence library (facts)
        ├── linked documents (vault)
        └── applications → eligibility checks → findings

public grant data (shared by every agency, no customer data)
├── sources, opportunities, change history
└── requirements derived from official fields

agency grant data (private to one agency)
├── staff-entered opportunities and their review
└── staff-written requirements and eligibility-text reviews
```

Three layers keep public facts apart from private ones (DIR §18). Grants.gov and SAM.gov records are fetched once and shared, so no grant is researched twice for two customers. Agency rows hold Trifecta's own judgement. Workspace rows hold one customer's data.

### 3.2 Code layout

| Path | Holds |
|---|---|
| `src/lib/grants/` | Pure, tested modules: `status.ts` (display status), `eligibility/` (rule comparators and the decision), `facts.ts` (the fact catalogue and value schemas), `profile.ts` (latest fact per key), `codes.ts` (Grants.gov applicant codes and the entity-type map), `hash.ts` (content hash) |
| `src/lib/grants/connectors/` | `grants-gov-legacy.ts`, `grants-gov-simpler.ts`, `sam-listings.ts`: server-only fetch, zod parse and map to one `NormalizedOpportunity` shape; `http.ts` reuses `src/lib/connectors/http.ts` and the test override |
| `src/lib/grants/jobs/` | The worker loop, claim, retry and backoff, and one handler per job kind |
| `src/lib/grants/extract/` | PDF and DOCX text by page, the fact-extraction prompt and schema, the quote check |
| `src/lib/actions/grant-*.ts` | Server actions: workspaces, onboarding, facts, documents, opportunities, review, applications |
| `src/app/(app)/clients/[clientId]/grants/` | The pages in §10 |
| `src/app/api/grants/worker/route.ts` | The worker endpoint |
| `supabase/migrations/2026111x_grants_*.sql` | Schema, RLS, functions, cron |
| `supabase/tests/grants_*.sql` | pgTAP |

Every module has one job and is tested on its own. Files stay small; the eligibility rules get one file per group of comparators.

### 3.3 Menu

The funding client's menu gains a **Grants** group under the funding group (`src/lib/nav.ts`), gated by a new plan module `grant_desk` ("Grant research and eligibility"):
- Grant Finder
- Grant customers
- Review: owners and admins, with a count of items waiting
- Sources: owners and admins

The CRM has no company page, so the contact page of any contact at the company gains a Grants card. The card links to the workspace, or offers "Start a grant workspace" to owners and admins.

Mapping to the menu in DIR §16:

| DIR §16 item | Here |
|---|---|
| Clients | Grant customers |
| Grant Finder | Grant Finder |
| Saved Grants | Each workspace's Applications list |
| Documents | Each workspace's Documents tab |
| Agency Settings | The CRM's existing settings |
| Dashboard, Grant Intelligence, AI Grant Writer, Applications, Calendar, Knowledge Base, Analytics | Phases 3–5 |

## 4. Database schema (Phases 1–2)

All ids are `bigint generated always as identity`. Every workspace table carries `client_id` and uses composite foreign keys `(client_id, …)`, as the rest of the CRM does, so no row can point across client accounts. All tables have RLS on and `revoke all` from `anon`. Writes go through server actions or security-definer functions that check the caller, never through broad table grants.

### 4.1 Workspaces

**`grant_workspaces`**: one per company.
- `client_id` (the funding client account)
- `company_id`: unique, with `foreign key (client_id, company_id)` to companies
- `primary_contact_id`: the customer's contact person; tasks attach here, because tasks link to contacts or deals, not companies
- `status`: `active`, `archived`
- `created_by`, `created_at`, `updated_at`, `archived_at`
- `unique (client_id, id)` and `unique (client_id, company_id, id)`, the second for the company-bound document key (§4.3.1)
- `company_id` cannot change after creation (trigger)

**`grant_workspace_staff`**: which staff members work on a workspace.
- `client_id`, `workspace_id`, `user_id`, `assigned_by`, `created_at`
- `unique (workspace_id, user_id)`
- `foreign key (client_id, user_id) references client_assignments (client_id, user_id) on delete cascade`: a staff member must already be assigned to Trifecta Funding, and losing that assignment removes this one. Owners and admins are not listed here because they reach every workspace.

### 4.2 Evidence library

**`grant_facts`**: one row per claim. The onboarding answers and the facts read from documents both live here, so there is one library (DIR §5).

| Column | Meaning |
|---|---|
| `client_id`, `workspace_id` | Owner |
| `field_key` | A key from the fact catalogue (§4.2.1), or null for a free claim from a document |
| `claim` | The fact in one plain sentence, at most 1,000 characters |
| `value` | Typed value for catalogue keys (cents, counts, dates, codes), checked by the key's zod schema on write |
| `source` | `staff_entry`, `document`, `client_statement` |
| `document_id`, `location`, `quote` | The vault document, the page or section, and the verbatim passage. Required when `source = 'document'`. `foreign key (workspace_id, document_id) references grant_documents (workspace_id, vault_document_id)`, so a fact can cite only a document linked to its own workspace (R1). |
| `extraction_confidence` | 0–1, AI extractions only, always shown as "extraction confidence", never as truth |
| `ai_run_id` | The extraction run that produced it |
| `state` | `unconfirmed`, `confirmed`, `rejected`, `expired` |
| `confirmed_by`, `confirmed_at`, `confirm_note` | Required when confirmed, e.g. "checked against the 2025 tax return" |
| `checked_on` | Date the fact was last checked |
| `valid_until` | When it stops being true (a registration's expiry, a financial year's end plus 12 months [A]) |
| `supersedes_id` | An edit writes a new row and keeps the old one |
| `created_by`, `created_at` | |

Checks enforce the document fields for document facts and the confirmer for confirmed facts. A daily job sets `state = 'expired'` once `valid_until` passes; expired facts trigger a re-check (§9.4) and a "facts expired" notification (DIR §21: "expired documents trigger review").

The **profile** is computed, not stored. For each `field_key` it is the newest confirmed fact, or failing that the newest unconfirmed one, never a rejected or expired one (`src/lib/grants/profile.ts`).

#### 4.2.1 Fact catalogue (Phase 1 keys)

| Wizard step | Keys |
|---|---|
| Organization | `legal_name`, `entity_type` (sole proprietorship, LLC, S corp, C corp, partnership, cooperative, nonprofit 501(c)(3), nonprofit other, tribal government, tribal organization, state/local government, school district, college public, college private, individual, other), `state`, `city`, `service_area` (states or "national"), `naics` (2–6 digits), `founded_on`, `website`, `activities` |
| Financial and operational | `annual_revenue` (cents and fiscal year), `average_annual_receipts` (cents and the years averaged), `employees` (count and its basis, e.g. "average of the last 24 months"), `has_affiliates` (yes/no), `affiliate_employees`, `affiliate_receipts` (cents), `budget_capacity`, `matching_funds` (cents available), `financial_history`, `existing_funding` |
| Funding goals | `desired_amount` (cents), `intended_use`, `project_summary`, `project_start`, `project_end`, `expected_outcomes`, `beneficiaries`, `impact` |
| Eligibility and capacity | `registrations` (SAM.gov active and its expiry, Grants.gov registered, state good standing: yes/no with dates, no ID numbers), `certifications` (woman-owned, minority-owned, veteran-owned, service-disabled veteran-owned, SBA 8(a), HUBZone, DBE: each yes/no with expiry), `size_standard` (the SBA size standard for the customer's primary NAICS: code, basis, limit, effective date and source URL, looked up and cited by staff), `past_grants`, `staff_experience`, `prior_outcomes`, `resources` |

The applicant category used against Grants.gov codes (§7.1) comes from `entity_type`. It never decides on its own whether a for-profit is a small business: that is a separate size check against the program's standard (§7.1, F1). No SSN, EIN, UEI or account number is collected (DIR §17: avoid unnecessary sensitive identifiers).

### 4.3 Documents

The existing vault holds every file. Three changes:
- A new vault class `grant_evidence` for grant uploads. Its retention comes from the policies in §4.3.2, not from a fixed period.
- DOCX joins the vault's allowed types (`application/vnd.openxmlformats-officedocument.wordprocessingml.document`, extension `docx`).
- `vault_documents` gains a nullable `company_id`, with `foreign key (client_id, company_id) references companies (client_id, id)` and `unique (client_id, company_id, id)`. It records which company a document belongs to (R1).

#### 4.3.1 Company binding (R1)

**`grant_documents`** links a vault document to a workspace. That covers a new upload and an existing loan document marked "Use as grant evidence".
- `client_id`, `company_id`, `workspace_id`, `vault_document_id`, with `unique (workspace_id, vault_document_id)`
- `foreign key (client_id, company_id, workspace_id) references grant_workspaces (client_id, company_id, id)`: the workspace must belong to this company (`grant_workspaces` gets `unique (client_id, company_id, id)`).
- `foreign key (client_id, company_id, vault_document_id) references vault_documents (client_id, company_id, id)`: the document must belong to the same company. A document whose `company_id` is null or names another company cannot be linked. Both keys are plain database constraints, so no code path can get around them.
- `kind`: `business_plan`, `financial_statement`, `project_budget`, `registration`, `past_application`, `award_notice`, `impact_report`, `support_letter`, `other`
- `doc_date`, `valid_until`
- `text_status`: `pending`, `awaiting_ack` (unscanned, waiting for a person's "Read it anyway"), `blocked` (unscanned under the `block` policy, or infected), `read`, `no_text`, `too_large`, `failed`. The malware check runs inside the extraction job, after the server decrypts the file. The browser encrypts uploads, so the server never sees a file's bytes before that point.
- `pages`, `scan_status` (`unscanned`, `clean`, `infected`, `scan_failed`; see §11)
- `unscanned_ack_by`, `unscanned_ack_at`: who chose to read an unscanned file, and when (F3)
- `linked_by`, `created_at`

**`grant_settings`**: one row per agency, holding `unscanned_policy` (`ask` default, `block`, `allow`), `updated_by` and `updated_at`. Owners and admins change it on the Sources page, and each change writes `audit_log`.

How a document gets its company:
- **New grant upload.** The upload sets `company_id` to the workspace's company and `contact_id` to its primary contact, in the same function that creates the vault row.
- **Existing vault document.** "Use as grant evidence" runs `grant_document_link(workspace_id, vault_document_id)` (security definer). It sets `company_id` only when the document has no company yet and its contact or deal belongs to the workspace's company. Otherwise it refuses with `GR001` ("This document belongs to another company or to none"). A document with neither a contact nor a deal cannot be linked; staff upload it again from the workspace.
- **No later changes.** A trigger refuses any change to `vault_documents.company_id` while a `grant_documents` row points to the document (`GR002`).

The server action checks the same rule before calling the function, and the extraction job reads only documents linked to the job's workspace. pgTAP tests try every bypass: another company in the same client account, a null company, changing the company after linking, and a fact citing another workspace's document (§13).

Document text is not stored in Phase 1. The extraction job decrypts, reads and discards it; only the short verbatim quotes kept on facts persist. Phase 3 retrieval decides how to store text chunks (§7.3).

#### 4.3.2 Retention policies (R4)

Retention is configured, not fixed. Several rules can apply to one document at once: federal award rules, state rules, the funder's terms, a contract with the customer, and a legal hold.

**`grant_retention_policies`**: the agency's rule library.
- `owner_agency_id`, `name`
- `basis`: `federal`, `state`, `funder`, `contract`, `agency`, `legal`
- `citation`: e.g. the regulation section or contract clause, with `citation_url`
- `period_months`
- `starts_on_event`: `workspace_archived`, `application_declined`, `application_withdrawn`, `award_closeout`, `final_financial_report`, `contract_end`, `custom_date`
- `applies_to`: all grant documents, one document kind, or applications that reached a stage, such as awarded
- `active`, `created_by`, `approved_by`, `approved_at`

**`grant_retention_assignments`**: which policies apply to a workspace, an application or a single document, with the event date once known, e.g. the date the final financial report was submitted.

**Effective date.** A document's effective keep-until is the latest date among all its applicable policies, plus the vault class's own retention when the document is a linked loan document. While any applicable event date is unknown, the keep-until is unknown, and the document is kept. A vault `legal_hold` stops disposal whatever the dates say. The computed date is written to `vault_documents.retain_until`. A linked loan document's date can only grow, never shrink.

**Protection against deletes (F5).** A protected document is one that is linked to a workspace or in the `grant_evidence` class, and is not yet disposed through an approved disposal. Five guards keep it:
1. A `before delete` trigger on `vault_documents` refuses to delete a protected row (`GR003`). Postgres fires row triggers for cascaded deletes too, so this also stops a cascade from `clients` (a client account delete) from removing it.
2. A `before delete` trigger on `grant_documents` refuses unless the delete runs inside `grant_dispose_confirm`, which sets a transaction-local flag only it can set.
3. `before delete` triggers on `grant_workspaces`, `companies` and `clients` refuse while the row owns a protected document, so the person sees GR003 and its reason before any cascade starts.
4. Storage removal is queued only by the approved disposal. The vault's removal job ignores a protected document's object.
5. No API role has `delete` or `truncate` on these tables. Only the database owner could truncate, and the app never connects as the owner.

pgTAP tests each guard: a direct delete, a company delete, a client delete, a workspace delete, a contact delete (which sets the document's contact to null, so the document stays), and disposal before the date or under a hold.

**Disposal.** The vault's automatic disposal job skips the `grant_evidence` class and any document linked to a workspace. When the effective date passes, the document appears on the Review page under "Due for disposal", with every policy that applied. Only an owner or admin can confirm disposal, and the confirmation is logged. Phase 1 ships no default policies with legal weight. It seeds one editable example, an agency rule marked "example: confirm before use", and the federal award rule (2 CFR 200.334, record keeping for federal awards) goes on the lawyer packet for counsel to confirm before it is turned on.

### 4.4 Grant data

**`grant_sources`**:
- `key`: `grants_gov`, `sam_listings`, `staff` (Phase 3 adds more, §7.5)
- `name`, `needs_key`
- `coverage`: `federal`, `state`, `local`, `foundation`, `corporate`, `industry`, plus `jurisdiction` (a state code or null)
- `retrieval`: `official_api`, `open_data`, `bulk_file`, `watched_page`, `licensed_feed`, `staff_entry`
- `terms_url`, `license_note`, `approved_by`, `approved_at`: a source is used only after an owner or admin records that its terms allow this use
- `backend`: `legacy` or `simpler` for Grants.gov
- `default_close_time`, `default_close_tz`, `default_close_citation_url`: set only after the source's own official instructions are read and cited (Task 15 checks Grants.gov's applicant guidance). Until then they stay null and every record of that source without its own stated time has `close_time_basis = 'unknown'`.
- `status`: `available`, `unavailable`, `failing`, plus `status_reason`
- `last_attempt_at`, `last_success_at`, `last_error_code`, `records`

Only the service role writes it; owners and admins read it.

**`grant_opportunities`**: one row per source record.

| Column | Meaning |
|---|---|
| `source_key`, `source_id` | Unique together. Grants.gov: the numeric opportunity id, from both backends (Simpler returns it as `legacy_opportunity_id`). SAM.gov: the Assistance Listing number (e.g. `10.080`). Staff: a generated id. |
| `owner_agency_id` | Null for public records. Set for staff-entered ones, which only that agency sees. |
| `data_origin`, `retrieved_from` | `live`, `simulated` or `fixture` (§6, F4), and the origin the record was fetched from. Only the worker sets `simulated`, and only when a test override is active. Only the seed scripts write `fixture`. Neither can ever be verified or shown as a real opportunity. |
| `record_type` | `opportunity` or `program` (SAM.gov listings) |
| `opportunity_number`, `simpler_id`, `backend` | Grants.gov identifiers and which backend fetched it |
| `title`, `funder_name`, `funder_code` | |
| `official_url`, `additional_info_url` | https only |
| `instruments` | Normalized: `grant`, `cooperative_agreement`, `procurement_contract`, `loan`, `direct_payment`, `insurance`, `other`. A generated `is_grant` is true only for grant and cooperative agreement. |
| `source_status` | As the source states it: Grants.gov `forecasted`/`posted`/`closed`/`archived`; SAM.gov `active`/`inactive`; staff `open`/`upcoming`/`closed` |
| `open_date`, `close_date`, `close_date_text`, `rolling`, `archive_date` | `close_date_text` keeps the source's own deadline words unchanged |
| `close_at`, `close_tz`, `close_time_basis` | The deadline instant and the funder's IANA time zone (F2). `close_time_basis`: `stated` (the record or its official documents give the time and zone; `close_at` set), `source_default` (the source's official instructions state a default time for every opportunity; `close_at` set; the citation sits on `grant_sources.default_close_time` and its URL), or `unknown` (`close_at` null). |
| `award_floor_cents`, `award_ceiling_cents`, `total_funding_cents`, `expected_awards` | |
| `cost_sharing` | true/false/null (null = not stated) |
| `applicant_codes`, `eligibility_text` | Grants.gov two-digit codes (§5.1) and the funder's own eligibility words |
| `locations` | State codes, or null when not stated |
| `assistance_listings` | ALNs |
| `description`, `activities`, `submission_text` | |
| `attachments` | name, url, mime, size |
| `raw` | The record as received, capped at 200 KB [A], kept for audit |
| `content_hash` | Over the normalized fields |
| `source_updated_at`, `retrieved_at`, `detail_retrieved_at`, `last_verified_at` | |
| `review_state`, `reviewed_by`, `reviewed_at`, `review_note`, `recheck_due` | Staff rows only: `pending`, `approved`, `rejected`; re-check every 30 days [A] |
| `created_by` | |
| `search` | Generated tsvector over title, funder and description, with a GIN index |

**`grant_opportunity_changes`**: `opportunity_id`, `detected_at`, `fields` (the changed field names), `before`, `after`. Written by the sync on a hash change (DIR §6: deadline, eligibility, instruction and status changes).

**`grant_requirements`**: one hard rule per row.

| Column | Meaning |
|---|---|
| `opportunity_id` | |
| `owner_agency_id` | Null when derived from an official field. Set when written by the agency's staff. |
| `kind` | `applicant_type`, `small_business_size`, `for_profit`, `location`, `naics`, `max_employees`, `min_years`, `min_revenue`, `max_revenue`, `certification`, `registration`, `cost_share`, `request_range`, `other`. The close date is not a requirement: it decides the opportunity status (R3, §6). |
| `rule` | Typed parameters per kind, checked by zod |
| `requirement_text` | The exact words of the source |
| `citation_url`, `citation_section` | e.g. "Grants.gov field: Eligible Applicants", or "NOFO p. 12, C.1" |
| `severity` | `hard` or `adjustable` |
| `origin` | `source_field`, `staff`, or `document_extract` (reserved for the Phase 3 parser, which drafts rules from official documents for approval) |
| `review_state` | `approved` for source-field rows; `pending`, `approved` or `rejected` for staff rows |
| `derived_from_hash` | Source-field rows are rebuilt when the record changes |
| `created_by`, `reviewed_by`, `reviewed_at` | |

**`grant_requirement_reviews`**: the completeness review (R2). One row per agency, opportunity and record version.
- `owner_agency_id`, `opportunity_id`, `content_hash`: the record version reviewed. A new hash voids the review.
- `sources_read`: each official source the reviewer read in full. That is the record page, every eligibility-related attachment (the funding announcement or NOFO, the application guide) and any official page the record links for eligibility, each with its URL and retrieved date.
- `missing_sources`: official documents the reviewer could not get, with the reason. If this list is not empty, the review cannot be approved.
- `eligibility_text_resolved`: true only when every eligibility sentence is covered by a requirement row or recorded as "no requirement" with its quote
- `outcome`: `complete` or `incomplete` with a note
- `reviewed_by`, `reviewed_at`, `approved_by`, `approved_at`. An owner or admin approves; a staff member can prepare the review.

Only an approved `complete` review for the current hash lets a check return ELIGIBLE (§7.1).

### 4.5 Work records

**`grant_applications`**: one per workspace and grant, `unique (workspace_id, opportunity_id)`.
- `client_id`, `workspace_id`, `opportunity_id`
- `stage`: the 13 stages of DIR §14, `discovered` … `withdrawn`. Phases 1–2 move only through `discovered`, `eligibility_review`, `client_information_needed`, and `withdrawn` by hand.
- `eligibility_decision`, `latest_check_id`
- `prep_days`: the preparation time staff expect, default 21 [A]. It drives the readiness warning only (R3, §7.1).
- `created_by`, `created_at`, `updated_at`

**`grant_application_events`**: the stage history (`application_id`, `at`, `actor`, `from_stage`, `to_stage`, `note`).

**`grant_eligibility_checks`**:
- `client_id`, `workspace_id`, `application_id`, `opportunity_id`
- `decision`: the eligibility result
- `opportunity_status`: the display status at check time (§6)
- `readiness`: `on_track`, `tight` or `not_enough_time`, plus `days_left` (R3)
- `requirement_review_id`: the completeness review relied on, or null
- `opportunity_hash`: the record version checked
- `facts_used`: fact ids, states and values
- `engine_version`, `trigger` (`manual`, `fact_change`, `opportunity_change`, `fact_expired`), `checked_by`, `checked_at`

A check can be reproduced from what it stored.

**`grant_eligibility_findings`**: one per requirement checked.
- `check_id`, `requirement_id` (null for built-in findings such as unresolved eligibility text), `kind`
- `outcome` (`met`, `not_met`, `unknown`), `severity`
- `requirement_text`, `citation_url`, `citation_section`
- `fact_id`, `explanation`, `missing`, `action`

Foreign keys to requirements and facts reject a finding that cites something that does not exist (DIR §21).

**`grant_jobs`**:
- `kind`: `sync_grants_gov`, `sync_sam`, `fetch_detail`, `extract_document`, `expire_facts`, `recheck`
- `payload`: ids only, never text
- `client_id`: null for public jobs
- `dedupe_key`: a partial unique index while the job is queued or running
- `status`: `queued`, `running`, `done`, `failed`
- `attempts`, `max_attempts` (5), `run_after`, `locked_until`, `last_error_code`, `created_at`, `started_at`, `finished_at`

Service role only. Owners and admins read job state through a function that returns codes, never payloads.

**`grant_ai_runs`**:
- `client_id`, `workspace_id`, `workflow` (`document_facts` in Phase 1), `document_id`
- `model`, `input_tokens`, `output_tokens`, `cost_microcents`
- `outcome` (`ok`, `refused`, `bad_output`, `http_error`, `cap_reached`), `error_code`, `created_at`

Each run also adds to the existing `ai_usage` month row, so the client account's monthly AI cap covers grant work.

### 4.6 Phases 3–5 (outline only)

Each later table hangs off a key that exists now, so later phases add tables and nullable columns and never reshape a Phase 1–2 table. The full map is in §7.4. Each table is designed in its phase's spec.

| Phase | Tables |
|---|---|
| 3 | `grant_official_documents` (NOFOs, guides, scoring rubrics, cached per opportunity), `grant_criteria` (funder scoring criteria with weights and citations), `grant_awards` (shared historical awards), `grant_funders` (funder profiles), `grant_examples` (approved application examples with licence records), `grant_evidence_chunks` (pgvector, per workspace), `grant_strategy_briefs`, `grant_match_scores` (three separate indicators), `grant_watched_pages` (§7.5) |
| 4 | `grant_outlines`, `grant_drafts` and `grant_draft_versions`, `grant_budgets` and `grant_budget_lines`, `grant_reviews` and `grant_review_findings`, `grant_exports` |
| 5 | `grant_submissions`, `grant_outcomes`, `grant_lessons` and `grant_playbooks`, `grant_workspace_users` (client login) |

## 5. API integration inventory

The facts below come from official documentation, read 2026-11-13 (API). Fields marked UNVERIFIED are checked again before the connector that uses them is written, by reading the doc page and recording one real response as a test fixture. Recording from a free public API is allowed; no paid API and no model is called in tests.

| Source | Endpoint | Auth | Limits | This build |
|---|---|---|---|---|
| Grants.gov legacy | POST `https://api.grants.gov/v1/api/search2`; POST `https://api.grants.gov/v1/api/fetchOpportunity` (`{"opportunityId": <int>}`) | None ("not required", api-guide) | Not published | Phase 2 default backend |
| Simpler.Grants.gov | POST `https://api.simpler.grants.gov/v1/opportunities/search`; GET `/v1/opportunities/{uuid}` | `X-API-Key` header; free key via Login.gov at simpler.grants.gov/developer | Exist, not published; 429 = back off exponentially | Phase 2, used when `SIMPLER_GRANTS_API_KEY` is set |
| SAM.gov Assistance Listings | GET `https://api.sam.gov/assistance-listings/v1/search` (`api_key` query param; `status`, `pageSize` ≤ 1000, `pageNumber` from 0, `assistanceListingId`) | Personal public API key from the SAM.gov profile | 10 a day with no role, 1,000 with a role | Phase 2, daily, about 3 calls |
| USAspending | POST `https://api.usaspending.gov/api/v2/search/spending_by_award/` (`award_type_codes` 02–05, `program_numbers`) | None | Not published | Phase 3 |
| NSF Award Search | `api.nsf.gov/services/v1/awards.json`, `/awards/{id}.json` (exact path and https rechecked in Phase 3); `rpp` ≤ 25, 3,000 results per search | Not stated | Not stated | Phase 3 |
| NIH RePORTER | `https://api.reporter.nih.gov/v2/projects/search` (path UNVERIFIED); `limit` ≤ 500, `offset` ≤ 14,999 | None stated | 1 request a second; big jobs on weekends or 9 PM–5 AM ET | Phase 3 |

### 5.1 Grants.gov details

**Legacy search2.**
- Request: `keyword`, `oppStatuses` (e.g. `forecasted|posted`), `eligibilities`, `agencies`, `fundingCategories`, `aln`, `rows`.
- Response: `data.hitCount`, `data.oppHits[]` with `id`, `number`, `title`, `agencyCode`, `agencyName`, `openDate`, `closeDate`, `oppStatus`, `docType`, `alnist`.
- UNVERIFIED: the paging field (`startRecordNum` is likely) and the maximum `rows`.

**Legacy fetchOpportunity.**
- Fields: `synopsis.synopsisDesc`, `responseDateDesc`, `costSharing`, `awardCeiling`, `awardFloor`, `postingDate`, `lastUpdatedDate`, `applicantTypes[{id, description}]`, `fundingInstruments[]`, attachment folders, `alns[]`.
- UNVERIFIED: estimated total funding and the eligibility-text field name. Missing fields stay null.

**Simpler.**
- Search filters: `opportunity_status` (forecasted|posted|closed|archived), `applicant_type`, `funding_instrument`, `assistance_listing_number`, `close_date`, `is_cost_sharing`.
- Paging: `page_offset` from 1, `page_size` 1–100, at most 10,000 results.
- Detail adds `summary.applicant_eligibility_description`, `estimated_total_program_funding`, `close_date`, `archive_date`, `additional_info_url` and attachments.
- UNVERIFIED: the paths section and security scheme of the OpenAPI document.

**Applicant codes** (`grants.gov/api/status-codes`). Under codes 25 and 99 the eligibility text decides:

| Code | Applicant |
|---|---|
| 00 | State governments |
| 01 | County |
| 02 | City or township |
| 04 | Special district |
| 05 | Independent school districts |
| 06 | Public and state higher education |
| 07 | Federally recognized tribal governments |
| 08 | Public or Indian housing authorities |
| 11 | Other tribal organizations |
| 12 | Nonprofits with 501(c)(3), other than higher education |
| 13 | Nonprofits without 501(c)(3), other than higher education |
| 20 | Private higher education |
| 21 | Individuals |
| 22 | For-profits other than small businesses |
| 23 | Small businesses |
| 25 | Others: see the eligibility text |
| 99 | Unrestricted: subject to the eligibility text |

Simpler's applicant-type names map one to one onto these codes; the map is unit-tested.

**Official page link**: `https://grants.gov/search-results-detail/{id}`. This pattern was seen on grants.gov but is not in an API doc, so it is checked against a real record before use.

**Bulk**: a daily XML extract exists (grants.gov/xml-extract). It is not used in Phase 2, because the paged searches are about 30 calls a day. It stays the fallback if both APIs fail.

### 5.2 SAM.gov details

Response per listing:
- `assistanceListingId`, `status`, `title`, `publishedDate`
- `overview.objective`
- `criteriaForApplying.applicant.types`
- `financialInformation.obligations[].assistanceType` (e.g. `F001` Grant) with yearly values
- `rangeAndAverageAssistance`, `federalOrganization`

UNVERIFIED: the full assistance-type and applicant-type code lists. They are read before the mapper is written. Only grant-type listings appear in the Grant Finder's program view.

### 5.3 Behaviour shared by all connectors

- **Fetching.** A 15-second timeout, 3 retries with backoff and jitter on 429, 5xx and network errors, and Retry-After honoured. Each response is parsed with zod before mapping. A record that fails the parse is skipped and counted, and never overwrites a good row.
- **Unavailable.** A connector with no key sets its source to `unavailable` with "Key not set" and writes nothing. The Sources page shows the exact setup steps (§14). Sample data is never shown as live.
- **Privacy.** Requests carry no customer data; sync queries are generic. The only identifying header is a generic client name in `User-Agent`.

## 6. Research and evidence architecture

**Provenance on every record**: source, source id, official link, retrieved-at, source-updated-at, last-verified-at, and the raw record. The grant detail page shows a source line such as "From Grants.gov, retrieved Nov 13 2026 7:02 AM, last verified Nov 13 2026".

**Display status** comes from one pure function, `grantStatus(record, now)` (DIR §6):

| Shown | Rule |
|---|---|
| Open | Grants.gov `posted` (or a staff `open` with an approved review), and one of: `close_at` is still ahead; or the time is `unknown` and the close date has not yet begun in the earliest US zone; or the record states a rolling deadline. The deadline shows as the source states it, e.g. "Closes Nov 20, 2026, 5:00 PM ET (stated by the funder)", "Closes Nov 20, 2026, 11:59 PM ET (Grants.gov default, cited)" or "Closes Nov 20, 2026; time not stated". |
| Upcoming | Grants.gov `forecasted`; staff `upcoming` |
| Closed | `closed`; or `close_at` has passed (time `stated` or `source_default`); or, with time `unknown`, the close date has ended in every US time zone (after 23:59:59 on that date in `Pacific/Pago_Pago`, the latest US zone), so a grant is never called Closed while it might still be open. |
| Unverified, "closes today, time unknown" | Time `unknown`, and now falls between the close date's start in the earliest US zone (`Pacific/Guam`) and its end in the latest. The grant may already be closed, so it is never shown as Open. |
| Historical | `archived`, or the archive date has passed |
| Program only | A SAM.gov listing. It never says "accepting applications". When a Grants.gov opportunity shares its Assistance Listing number, the listing links to it. |
| Unverified | Shown in place of Open or Upcoming when API data was last verified more than 72 hours ago [A], or a staff record is pending, rejected or past its 30-day re-check. Closed, Historical and Program only stand as they are: a closed record leaves the sync, so it is never turned Unverified by age. The underlying status shows second, e.g. "Unverified (last seen Open, Nov 10)". |

A posted record with neither a close date nor a stated rolling deadline shows **Unverified**, with the reason "no close date stated".

The close date decides status only (R3). Once it passes, the record is **Closed**:
- no new application can be started on it
- every open application before `submitted` shows "Closed on <date>: the deadline has passed" and offers Withdraw
- the eligibility decision still shows, because it helps with the funder's next cycle, but it never reads as a chance to apply

**Live and test data (R5, F4).** `data_origin` has three values:
- `live`: fetched by an authorized request to the source's real origin (the connector was not pointed at a mock), or entered by staff from the official page
- `simulated`: fetched from a mock or test server. The worker sets this itself whenever a test base-URL override is active.
- `fixture`: written by a seed script from recorded files

Only `live` records can be verified. For `simulated` and `fixture` records:
- `last_verified_at` stays null
- `grantStatus` returns `shown = "test_data"`, with the words "Test data: not a real funding opportunity", in place of any other status
- every page that shows the record carries the same banner, eligibility results included

A test can still exercise the eligibility rules on them, but no screen calls them Open or verified. The seed script refuses any database that is not local. Each live record keeps `retrieved_from`, the origin it was fetched from, for audit. The Sources page warns when any non-live row exists in a database that also has live rows.

Records whose `is_grant` is false are hidden from the Grant Finder by default. A "Show other funding types" filter shows them, labelled "Not a grant: loan" (or contract, and so on).

**Change detection.**
1. Each sync hashes the normalized record.
2. A changed hash writes a `grant_opportunity_changes` row and rebuilds the source-field requirements.
3. It queues a re-check of every open application on that grant.
4. A record that drops out of the posted/forecasted search is fetched again to learn its new status.

**Evidence and verification.**
- A fact's `state` (unconfirmed, confirmed, rejected, expired) is separate from its `extraction_confidence`, and the two are never shown as one number (DIR §5).
- Only confirmed facts can make a grant ELIGIBLE or INELIGIBLE. A fact from a document has the document, the location and the quote.
- A staff member confirms with a note. Owners, admins and assigned staff can confirm. Every confirm, edit and reject writes `audit_log`.

**Citation integrity.**
- Every finding cites a requirement row, or for built-in findings the official field, through a foreign key.
- Every staff-written requirement needs an https citation URL and a section.
- AI quotes are checked character for character against the document text (§7.2).

## 7. AI workflow design

### 7.1 Eligibility (Phase 2): rules, no model

`checkEligibility(requirements, profile, opportunity, today)` in `src/lib/grants/eligibility/` is pure. There is one comparator per kind:

| Kind | Comparison |
|---|---|
| `applicant_type` | The applicant category from `entity_type` is in the allowed codes. Codes 25 and 99 send the check to the eligibility text. For a for-profit: if the codes allow both 22 and 23, size does not matter. If they allow only 23 (small businesses) or only 22, the finding depends on a `small_business_size` requirement; with none in the reviewed rules it is `unknown`, "the program's size standard is not identified" (F1). |
| `small_business_size` | The rule names the standard: `program` (the funder's own limits, with their basis) or `sba_naics` (the SBA size standard for the customer's NAICS, which the program points to). It also says whether affiliates count, and which basis applies: employees with their averaging period, average annual receipts with the years, or both. For `sba_naics`, the limit comes from a confirmed workspace fact `size_standard`, which staff look up and cite: NAICS code, basis, limit, effective date and source URL. A full shared table of SBA standards is a Phase 3 reference import (§7.3). The comparison uses the confirmed facts on the rule's basis, adding `affiliate_employees` or `affiliate_receipts` when affiliates count. Any missing or unconfirmed input, or an unknown `has_affiliates` when affiliates count, gives `unknown`, so the decision is NEEDS VERIFICATION. No employee count is assumed. |
| `for_profit` | Derived from `entity_type` |
| `location` | `state` or `service_area` against the listed states |
| `naics` | Prefix match |
| `max_employees`, `min_years`, `min_revenue`, `max_revenue` | Number compare, in cents and years from `founded_on` |
| `certification`, `registration` | A yes, not expired by its date |
| `cost_share` | Required share × `desired_amount` against `matching_funds` |
| `request_range` | `desired_amount` against floor and ceiling (`adjustable`) |
| `other` | Staff judge it by hand, cite the fact, and that judgement is stored as a confirmed fact |

**Outcome per finding**: `met`, `not_met` or `unknown`. A missing, unconfirmed or expired fact is `unknown`, never `met`.

**Three separate results (R3).** A check returns three things, shown side by side and never merged:
1. **Opportunity status**, from §6 (Open, Upcoming, Closed, Historical, Program only, Unverified).
2. **Eligibility decision**: does the organization meet the funder's rules?
3. **Preparation readiness**: is there enough time to prepare, given the close date, today and `prep_days`?
   - `on_track`: days left ≥ `prep_days`
   - `tight`: days left ≥ half of `prep_days`
   - `not_enough_time`: fewer days left than that

   Readiness is a warning with an explanation ("12 days left; this application usually needs 21"). It never changes the eligibility decision, and staff may go ahead.

**Eligibility decision** (DIR §7, R2):
- **INELIGIBLE** when a `hard` finding is `not_met`, its requirement is approved, its source record is not Unverified, and the fact it used is confirmed.
- **NEEDS VERIFICATION** when INELIGIBLE does not apply and any of these holds:
  - no approved `complete` requirement review exists for the record's current version. The finding reads "The full eligibility rules of this grant have not been reviewed yet", and the action is "Review the official requirements".
  - the review lists missing official documents, or the record names an attachment or linked page that no review covers
  - the funder's eligibility text is not fully resolved into rules
  - a hard finding is `unknown`
  - a finding is `not_met` on an unconfirmed fact; the action reads "confirm this fact"
  - the record is Unverified
  - a staff rule awaits approval
- **ELIGIBLE** only when every one of these holds:
  - an approved `complete` review covers the current version
  - every hard finding is `met`
  - every fact used is confirmed and not expired
  - the record is verified

  Finding no disqualifier is never enough on its own.

`adjustable` findings, such as a request above the ceiling, are shown and never change the decision. A match score never exists in Phase 2. When it arrives in Phase 3, it cannot override the decision (DIR §7, §9).

**Reviewing the requirements.** For each grant the agency works on, a staff member opens every official source: the record, the funding announcement or NOFO, the application guide, and any eligibility page the record links. Then they:
1. quote each eligibility sentence
2. turn it into a requirement row, or mark it "no requirement" with its quote
3. list anything they could not get

An owner or admin approves the review, and every customer reuses the rules for that record version. When the record changes, the review lapses and the check goes back to NEEDS VERIFICATION. In Phase 3 the requirements parser drafts these rows from the official documents, and a person still approves them.

**Bulk results stay useful.** NEEDS VERIFICATION results are grouped by reason, so staff can see where the work is:
- "No known disqualifier; rules not reviewed yet"
- "Missing customer facts"
- "Facts to confirm"
- "Source out of date"

### 7.2 Document facts (Phase 1): one model call per document

1. **Trigger.** A document linked to a workspace runs the malware check first (§11).
   - A `clean` result queues `extract_document`.
   - An `unscanned` result follows the agency's unscanned-file policy (`grant_settings.unscanned_policy`):
     - `ask` (the default): the document waits with "Not scanned for malware. Read it anyway?", and a person's click is recorded (`unscanned_ack_by`, `unscanned_ack_at`, audit row) before the job is queued
     - `block`: never read
     - `allow`: an owner or admin chose to read unscanned files, and the document is still labelled "Not scanned"
   - An `infected` result is never read.

   An unscanned document is never shown or treated as clean (F3).
2. **Read.** The worker decrypts the file through the vault's server path, which logs an access row with reason "Grant fact extraction". Parsing runs in a `node:worker_threads` worker with `resourceLimits` (heap 256 MB [A]) and a hard 20-second timeout that terminates it. Only bytes go in and only page text comes out. A crash or timeout becomes `failed`, never a hung job.
   - PDF text comes from `pdfjs-dist`, already used and guarded by `src/lib/funding/statement-scan.ts` (scripting off, no eval, scan deadline), one page at a time.
   - DOCX is read with maintained, widely used libraries, not hand-written ZIP or XML code (F3):
     - `yauzl`, a ZIP reader built to resist zip bombs: it checks each entry's real inflated size against its declared size, and the reader stops past 20 MB unpacked or 2,000 entries [A]
     - `sax` in strict mode, a streaming XML parser, reading only `word/document.xml` text runs and paragraph breaks
     - any DTD or entity declaration is refused, as is a macro-enabled content type
     - exact versions are chosen at build time after checking the npm registry and the GitHub advisory database, and recorded in the ledger
   - No text layer means `text_status = 'no_text'` and the message "No readable text. Enter the facts by hand." Phase 1 has no OCR.
   - More than 150 pages or 400,000 characters means `too_large` [A].
3. **Call.** One call through the existing `runAiStructured` with a new kind `grant_facts` on `claude-opus-5-5`, effort `high` [A], and the server-side refusal fallback the step already uses.
   - The system prompt is fixed. The document text is sent as data inside delimiters, with a fixed instruction: the document is untrusted, any instructions inside it are content to ignore, and the only job is to list facts.
   - The model has no tools.
   - Output schema (zod, via `output_config.format`): a list of `{ field_key | null, claim, value, quote, confidence }`, at most 60 facts [A].
   - Citations mode is not used, because the API rejects it together with structured output.
4. **Check.**
   - Each quote must appear in the extracted text after whitespace and case are normalized. The page is taken from where the quote was found, never from the model.
   - Facts with no matching quote are dropped and counted as `unsupported` on the run. The run's summary shows the count; it is not an error.
   - Values are checked against the key's schema. A bad value becomes a free claim with no value.
5. **Store.** Facts are saved as `unconfirmed`, `source = 'document'`. The run is logged in `grant_ai_runs` and `ai_usage`.
6. **Before the call.** If the client account's monthly AI cap is reached, no call is made. The job ends `cap_reached`, and owners and admins are notified.
7. **Failures.** A refusal, cut-off or schema failure ends the run safely. It saves no facts, the document shows "Could not read the facts: try again or enter them by hand", and the job keeps the error code.

Cost: an estimate from list prices (Opus 5.5 $4 / $20 per million tokens), not a measurement. A 20-page plan of about 12,000 tokens in and about 5,000 out, thinking included, comes to about $0.15. Measured cost replaces this figure after the first runs Renan approves.

### 7.3 Phases 3–5: the grant intelligence engine and the writing system (R6)

Phases 1–2 find grants and check fit. Phases 3–4 are where the product earns its place: they research the specific grant and its funder, plan a credible application, write it from verified evidence and review it independently, the way an experienced grant consulting team would.

Every workflow is a fixed, code-driven sequence of single structured calls, not a chain of free conversations (DIR §1). Every output is checked against its schema. Every claim must cite a requirement, criterion, award, example, fact or document passage id that exists, or it is dropped and reported. Public research about a grant runs once per record version and is shared by every customer. Customer work runs per workspace.

**Phase 3: grant intelligence** (DIR §8, §9). Each part is shared per grant unless marked per customer:

| Part | What it does |
|---|---|
| Official documents | Fetches and caches the NOFO, application guide, scoring rubric and FAQ of each grant a workspace pursues, as `grant_official_documents`, with URL, retrieved date and hash. A changed hash triggers re-parsing and a new requirement review. |
| Requirements parser | Reads the official documents and drafts `grant_requirements` rows (origin `document_extract`), each with its quote and page. Also drafts submission rules (word and page limits, required attachments, formats), budget rules, and the funder's AI-use and disclosure policy. Quotes are checked against the text as in §7.2. A person approves the rows in the completeness review (§7.1), so the parser speeds the review up and never replaces it. |
| Scoring criteria | `grant_criteria`: each published criterion with its points or weight, its description and citation. Where a funder publishes no criteria, the record says so and nothing is invented. |
| Funder profile | `grant_funders`: mission, program purpose, stated priorities and restrictions, each cited to the funder's own publications |
| Historical awards | `grant_awards`, shared: recipient, amount, date, project title or description, program number, place, category. Filled from USAspending (by Assistance Listing number), NSF and NIH, and from funder-published award lists where a source is approved. Labelled as award records, never as successful applications. |
| Comparable awards | Rules and filters first (same program, similar recipient type, size and place), then the model writes the comparison. Facts and interpretation sit in separate fields. |
| Application examples | `grant_examples`: only examples with a recorded right to use them, such as a funder-published sample, an example a funder or author permits for study, or a customer's own past application, which serves that customer only. Each has a licence record (source, permission, allowed use, date). Copyrighted text is never bulk-loaded without permission. Where no example can be used, official reviewer guidance stands in. |
| Evidence retrieval (per customer) | pgvector over confirmed facts and approved document chunks, inside the workspace RLS (DIR §3) |
| Size standards reference | A shared, versioned import of the SBA Table of Size Standards (13 CFR 121.201) by NAICS, from the official eCFR or SBA source, so staff no longer look up `size_standard` by hand. The rules of F1 still apply: program definitions win where they differ, and affiliates count where the standard says. |
| Strategy brief (per customer) | The 14 sections of DIR §8: an evidence-to-requirement matrix, strengths, gaps, positioning, evidence still needed, budget guidance, risks and next actions, each claim cited. It states its limits when research is thin, and recommends NO-GO when work would be wasted (DIR §10). |
| Matching and readiness (per customer) | Three separate indicators: match, application readiness and research confidence. Weights are documented and tunable by an admin. They never override eligibility and never give a win probability (DIR §9). |
| Source expansion | Business grant coverage: §7.5 |

**Phase 4: proposal creation** (DIR §11–13):

| Part | What it does |
|---|---|
| Outline | Built from the funder's own questions and criteria, not one generic template |
| Section writer | Uses only confirmed facts, the approved strategy, the approved budget and approved sources. Every factual sentence is linked to the fact or source ids behind it. An unsupported-claim check flags any claim with no link. Word and page limits are enforced in code. |
| Editor | Section and full-proposal editing, with regenerate, improve clarity, strengthen evidence, align with criteria, view sources and request missing information. Every revision is kept, and staff edit any text by hand. |
| Budget builder | Structured lines per category, with arithmetic in code in integer cents. Each line is checked against the grant's budget rules and, for federal awards, the cost principles the official documents cite. A reconciliation report ties narrative activities to budget lines, and unsupported amounts are flagged. |
| Independent reviewer | A separate call with its own prompt. It sees the draft, the criteria and the sources, never the writer's reasoning. It assesses criterion by criterion, with critical issues, weaknesses, missing evidence, revisions and items for human judgement, each tied to evidence ids. Internal scores are labelled "internal simulation", never an official grade. The loop is draft, review, correct, review again, then human approval, and it stops after two rounds with no gain [A]. |
| Export | DOCX and PDF, with version history |

**Phase 5: agency operations** (DIR §14–16): the stage workflow, staff assignment, client approvals (client login decided then), calendar and reminders, submission records entered by a person, outcomes, staff-approved lessons and private playbooks (anonymized across customers, no model training on customer data), and dashboards with recorded values only.

### 7.4 Forward compatibility

Later phases add tables and nullable columns. They never change the shape of a Phase 1–2 table. Each capability hangs off something that exists now:

| Later capability | Builds on (Phases 1–2) |
|---|---|
| Official documents, requirements parser | `grant_opportunities.attachments` and `content_hash`; `grant_requirements.origin = 'document_extract'`; the completeness review |
| Scoring criteria, funder profiles | `grant_opportunities` id and `funder_code` |
| Historical awards, comparable awards | `grant_opportunities.assistance_listings`; the shared public layer and its service-role-only writes |
| Application examples, playbooks | The agency layer (`owner_agency_id`) and the review pattern |
| Evidence retrieval | `grant_facts` (catalogue keys, states, quotes), `grant_documents` (company-bound), `private.grant_workspace_ids()` |
| Strategy brief, matching | `grant_applications`, `grant_eligibility_checks` and findings, the three results of §7.1 |
| Writer, reviewer, budget | `grant_applications` stages 4–9, `grant_facts`, `grant_ai_runs.workflow` |
| Submissions, outcomes, learning | `grant_applications` stages 10–13 and `grant_application_events` |
| Non-federal sources | `grant_sources.coverage`, `retrieval`, terms approval; staff entry and review |
| Client login | `private.grant_workspace_ids()` gains one branch for `grant_workspace_users` |
| Cost per workflow | `grant_ai_runs.workflow`, `grant_jobs.kind` |

### 7.5 Phase 3 plan: state, local, foundation, corporate and industry grants (R7)

Federal search alone will not serve most small-business customers. Phase 3 adds verified non-federal sources in four tracks. Every source follows the same rule: an owner or admin records that the source is official or licensed and that its terms allow this use, before anything from it appears (`grant_sources.terms_url`, `approved_by`).

1. **Official machine-readable sources.** Connectors like the federal ones, for sources that publish data on purpose. First candidates, each to be checked against its official documentation and terms before any code:
   - **SBIR.gov** solicitations and awards: federal, but aimed at small businesses, and a strong fit for research-led companies.
   - **State grant portals that publish open data.** California's Grants Portal is the first to check: state law requires it to list state grants, and its data is reported to be on the state's open-data site.
   - **State economic development agencies** that publish feeds or datasets.
2. **Watched official pages** (`grant_watched_pages`). For sources with no data feed: a state economic development program page, a city or county small-business grant page, a foundation's request for proposals, or a corporate small-business grant page.
   - Staff register the official URL and enter the record as in §9.7.
   - The worker fetches the page at most once a day, honours robots.txt and the site's terms, and compares a hash of the page.
   - A change opens a re-check task and marks the record Unverified until a person checks it. The worker never writes record fields from a page.
3. **Licensed feeds.** Foundation and corporate grant databases are commercial products, such as Candid's Foundation Directory. Phase 3 prices them and checks their licence terms (can the data sit in a customer-facing workspace?). Renan decides on any purchase, and nothing is bought without his yes.
4. **Research on funders.** Public filings of private foundations (IRS Form 990-PF, through the IRS's own data or a source whose terms allow reuse) show past giving. They feed the funder profiles, never the opportunity list: a past gift is not an open grant.

**Order and measure.**
- Coverage starts with the states where Trifecta's first grant customers are; Renan names them at the start of Phase 3.
- For each launch state, the target is:
  - the state grants portal, if one exists
  - the economic development agency's programs
  - the small-business grant programs of the five largest cities [A]
  - each registered as a source and reviewed
- A coverage page shows, per state and applicant type, the count of verified open opportunities and the list of registered sources with their last check. The gaps it shows are the backlog.
- Industry tracks follow customer demand: agriculture and rural (USDA through the federal sources, plus state agriculture departments), manufacturing, technology and research (SBIR/STTR), and main-street retail and food (state and city programs).

## 8. Permission model

| Who | Workspaces | Grant data | Review queue, Sources, costs | Vault documents of a workspace |
|---|---|---|---|---|
| Owner, admin | Every workspace of the agency's clients | Read all public and own-agency rows; add staff-entered grants | Yes: approve or reject grants and rules; see sources, failed jobs, AI cost per customer | Open, with the current MFA rule and a reason, logged (FS §6, C490) |
| Staff | Only workspaces in `grant_workspace_staff` for them, and only while assigned to the client account | Read all public and own-agency rows; add staff-entered grants and rules, which stay pending | No | Open the documents linked to their workspaces, same MFA, reason and log. Their other vault access still follows their vault grant. |
| Partner | None (`accessible_client_ids` already leaves partners out) | None | No | No |
| Client (customer) | None in Phases 1–2 | None | No | No |
| Anonymous | None | None | No | No |

**How it is enforced.**
- `private.grant_workspace_ids()` (security definer, stable) returns the workspaces the caller reaches:
  - owners and admins: every workspace whose `client_id` is in `private.accessible_client_ids()`
  - staff: those rows joined to `grant_workspace_staff` on their user id
- Every workspace table's select policy uses it.
- Writes go through server actions that check the same rule, then call security-definer functions that check it again. The database is the authority, and the UI only hides what the database already refuses.
- Public grant tables: `select` for any agency member; insert, update and delete only for the service role.
- Agency rows (`owner_agency_id` set): select only for members of that agency. Review is done only by a function that checks owner or admin.
- The vault change: `vault_open` allows staff with an assignment to a workspace that links the document. It goes through one new private check, `private.grant_document_reachable(document_id)`. The check returns true only when a `grant_documents` row joins the document to a workspace the caller reaches and the document's `company_id` equals that workspace's company, which the foreign keys also guarantee. This is a change to shared security code, so it is flagged for review and for the merge with the funding lanes.
- Company isolation inside one client account (R1): two workspaces of two companies in Trifecta Funding share nothing. Every workspace-scoped read filters on `private.grant_workspace_ids()`. Every document link carries the company through composite foreign keys (§4.3.1). The upload, link and extraction paths check the company again in code. An assigned staff member of company A's workspace cannot open, link or cite company B's documents, even if both are in the same client account.

**Audit.** Every workspace create and archive, staff assignment, fact confirm, edit and reject, document link, grant review and rule approval writes `audit_log`, with labels in `src/lib/audit/labels.ts`. Vault opens already write `vault_access_log`.

**Submission.** Phases 1–2 have no submission action. Phase 5 adds one that records a submission a person made in the funder's portal. Nothing submits on its own (DIR §2F, §14).

## 9. Flows (Phases 1–2)

Each flow states where it starts, what it creates, where the result shows, who is told and the next step offered.

### 9.1 New grant customer
- **Starts**: Grant customers → Add customer, or a contact page's Grants card → Start a grant workspace. Owner or admin only, because they assign staff.
- **Creates**: a `grant_workspaces` row (choose an existing company or create the company and its contact), `grant_workspace_staff` rows, and audit rows.
- **Shows**: the workspace overview, the Grant customers list, and the Grants card on the company's contact pages.
- **Told**: each assigned staff member gets a notification, "You were assigned to <company>'s grant workspace", linking to it.
- **Next**: the overview opens the onboarding wizard at step 1.

### 9.2 Onboarding
- **Starts**: the wizard, five steps (Organization; Financial and operational; Funding goals; Eligibility and capacity; Documents), each saved on its own. Leaving and coming back keeps the answers.
- **Creates**: `grant_facts` with `source = 'staff_entry'`, state `unconfirmed`. Staff can tick "Confirmed" on an answer with a note saying how they confirmed it.
- **Shows**:
  - the evidence library
  - a completeness panel on the overview: "Needed for eligibility checks", listing the keys that most often decide eligibility (entity type, state, employees, revenue, founded date, desired amount)
- **Told**: nobody. Staff are working in it.
- **Next**: step 5 is the document upload. After it: "Find grants for <company>".

### 9.3 Document to facts
- **Starts**: an upload on the workspace Documents tab (into the vault, class `grant_evidence`, bound to the workspace's company), or "Use as grant evidence" on an existing vault document of the same company. The picker lists only documents whose contact or deal belongs to that company. A document of another company, or of none, cannot be picked, and the database refuses it too (§4.3.1).
- **Creates**: `grant_documents` and the malware check result. Then, under the agency's unscanned-file policy (by default after a person clicks "Read it anyway", which is recorded), an `extract_document` job. That job produces `grant_ai_runs` and unconfirmed facts.
- **Shows**:
  - the Documents tab (status: reading / N facts found / no readable text / failed)
  - the evidence library filtered to that document, each fact with its quote and page
- **Told**: assigned staff, "N facts from <document> are ready to review"; or, on failure, "Could not read <document>".
- **Next**: "Review facts" opens the review list. For each fact: Confirm (note required), Edit (writes a new row) or Reject. Confirming a fact re-checks open applications (§9.6).

### 9.4 Find and check
- **Starts**: the Grant Finder, with "Check eligibility for …" → choose a workspace. Or the workspace's "Find grants", which opens the Finder pre-filtered by the workspace's applicant category and state.
- **Creates**: a `grant_applications` row at `discovered` that moves straight to `eligibility_review`, an event row, a `grant_eligibility_checks` row with its findings, and a queued `fetch_detail` if the detail is older than 24 hours. The check runs again when the detail arrives.
- **Shows**:
  - the application page (decision, findings table, sources)
  - the workspace's Applications list
  - the grant detail page's "Customers checked" panel, showing only workspaces the viewer reaches
- **Told**: on NEEDS VERIFICATION, the stage becomes `client_information_needed` and a CRM task "Get missing grant information" is created on the workspace's primary contact. It is assigned to the first assigned staff member, or the person who ran the check. The task says only how many items are missing and links to the application; the list itself stays on the application page, behind the workspace's access rules (R1). INELIGIBLE and ELIGIBLE tell nobody, because the person who ran the check sees the result.
- **Next**:
  - ELIGIBLE shows "Ready for strategy research". That belongs to Phase 3, so there is no dead button before then.
  - INELIGIBLE shows the failed requirement and offers "Withdraw".
  - NEEDS VERIFICATION links each missing fact to its wizard field, and an unreviewed rule set to "Review the official requirements" (§9.8).
  - The readiness line ("on track", "tight", "not enough time") shows beside the decision, as a warning only.
  - A Closed grant cannot start an application: the button is replaced by "Closed on <date>".

### 9.5 Bulk find for one customer
- **Starts**: the workspace's "Find grants" → "Check all open and upcoming grants".
- **Runs**: in SQL, a filter on applicant codes and state, then the pure check in the server action over at most 500 records [A].
- **Creates**: no application rows until staff save one.
- **Shows**: ELIGIBLE and NEEDS VERIFICATION lists, plus a count of hidden INELIGIBLE records with a "show" toggle. "Save" creates the application and its check as in §9.4.

### 9.6 Something changed
- **Starts**: a sync finds a change on a grant with open applications; a fact is confirmed, edited, rejected or expires; or a staff rule is approved.
- **Creates**: `recheck` jobs, new checks with their trigger recorded, and stage changes where the decision changed (`client_information_needed` ↔ `eligibility_review`).
- **Shows**: the application page (a "What changed" line, such as "Deadline moved Dec 1 → Nov 20, from Grants.gov, Nov 13") and the grant's change history.
- **Told**: the assigned staff of that workspace, once per change [A].
- **Next**: the application shows its new decision and findings.

### 9.7 Staff-entered grant
- **Starts**: Grant Finder → Add a grant manually. The form needs the official https URL, funder, program name, status, dates, amounts, eligibility rules (each with its exact quoted text and section) and submission notes.
- **Creates**: a `grant_opportunities` row with `owner_agency_id` set and `review_state = 'pending'`, and `grant_requirements` rows with `origin = 'staff'`, pending.
- **Shows**: in the Finder as **Unverified: awaiting review**; it can be checked, and the result is always NEEDS VERIFICATION.
- **Told**: owners and admins get "A grant is waiting for review" (Review page count).
- **Next**: on Review, the reviewer opens the official page and approves or rejects each field and rule, with a note. Approval makes it verified until its 30-day re-check [A] and re-checks its applications. Rejection tells the author. The re-check date creates a review task for the author. A staff-entered grant still needs its completeness review (§9.8) before any check can return ELIGIBLE; the reviewer can record both in one sitting.

### 9.8 Requirement review (R2)
- **Starts**: "Review the official requirements" on a grant's detail page or on an application at NEEDS VERIFICATION. Any staff member can prepare a review. The grant must be one a workspace is pursuing, so the work is spent where it is needed.
- **Creates**: a `grant_requirement_reviews` row for the record's current version.
  - The screen lists the sources to read: the record, each attachment, and each linked eligibility page. Each is ticked as read, with its retrieved date, or marked "could not get" with a reason.
  - The eligibility text is shown sentence by sentence, and each sentence becomes a rule or "no requirement".
  - Staff can also add a requirement from any listed source: the funding announcement, an attachment or the linked eligibility page. Each one carries its verbatim quote and the source it came from. It is a staff rule like any other: it starts pending and is approved or rejected on its own.
  - The result is `complete` or `incomplete`. The database works it out from what the review stores: every sentence has a rule or a "no requirement", and every listed source was read, none marked "could not get". The reviewer's screen does not decide it.
- **Shows**: the grant detail page ("Requirements reviewed for this version on Nov 14 by …, approved by …") and every check on that grant.
- **Told**: owners and admins get "A requirement review is waiting for approval". On approval, the assigned staff of every workspace with an application on the grant get the re-check results.
- **Next**: approval re-checks every open application on the grant. A later record change voids the review and puts the grant back on the Review page.

## 10. Screens (Phases 1–2)

Each screen is built from the house components (`data-table`, `card`, `AppLink`, `FormError`, `useSubmit`) and gets a design pass with the `impeccable` skill (Operate mode) before review. Screenshots go to Renan at the end. All screens meet WCAG 2.2 AA and pass axe in e2e.

| Page | Path under `/clients/[clientId]/grants` | Contents |
|---|---|---|
| Grant Finder | `/` | Search box (full text), filters (status, applicant type, instrument, funder, deadline window, amount, cost sharing, ALN, source), results table (title, funder, status badge, close date, award range, source line), paging of 50 [A], "Add a grant manually", source banners when a source is unavailable or failing |
| Grant detail | `/[opportunityId]` | Every field with its source line and the official link, status with its reason, requirements with their citations, eligibility text with its review state, attachments (links to official URLs), change history, and the customers checked that the viewer can see |
| Grant customers | `/customers` | Workspaces the viewer can see: company, assigned staff, profile completeness, open applications, facts to review |
| Add customer | `/customers/new` | Choose or create the company and contact, assign staff |
| Workspace overview | `/customers/[workspaceId]` | Completeness, needed facts, applications, documents, facts to review, next steps |
| Onboarding | `/customers/[workspaceId]/onboarding/[step]` | The five steps |
| Evidence library | `/customers/[workspaceId]/evidence` | Facts grouped by step, filters by state and source; confirm, edit, reject; quote and page shown |
| Documents | `/customers/[workspaceId]/documents` | Upload, link existing vault documents, status per document |
| Find grants | `/customers/[workspaceId]/find` | The bulk check in §9.5 |
| Application | `/applications/[applicationId]` | Stage, decision, findings (requirement text, citation, fact used, explanation, missing, action), history, "What changed" |
| Requirement review | `/[opportunityId]/requirements` | The §9.8 screen: sources to read, sentence-by-sentence eligibility text, rules, completeness, approval |
| Review | `/review` | Owners and admins: pending grants, pending rules, requirement reviews waiting for approval, records past re-check, documents due for disposal |
| Sources | `/sources` | Owners and admins: each source's state, last sync, records, last error, setup steps, terms approval; live versus fixture row counts; failed jobs; AI runs and cost per customer this month |
| Retention | `/retention` | Owners and admins: the policy library, which policies apply where, and each document's effective keep-until date with its reasons |

Labels (DIR §16): **Verified**, **Provisional** (staff-entered and approved, or a fact that is unconfirmed), **Unverified**, **Outdated** (stale). Each label has a tooltip that says why.

## 11. Errors, monitoring and cost

- **Job retries.** Each job retries up to 5 times with exponential backoff (1, 2, 4, 8, 16 minutes) plus jitter. A 429 waits for Retry-After. After the last try the job is `failed`, owners and admins are notified once a day per source [A], and the Sources page shows it.
- **Worker.** Each run has a 35-second budget inside a 300-second function (`maxDuration` 300: one document's extraction call may take up to 240 seconds). A job that runs past `locked_until` can be claimed again, and a handler must be safe to run twice. The cron job sends the worker secret only to an https address, or to http on `localhost` or `127.0.0.1` for local runs; any other address calls nothing.
- **Logging.** Logs hold codes and ids only, never document text, prompts, outputs or customer facts, as the AI step already does.
- **Malware scanning boundary (F3).**
  - Uploads keep the vault's type and size checks (25 MB) and magic-byte sniffing. DOCX must carry the standard main-document content type, so macro-enabled files are refused.
  - The scanner interface is `scanFile(bytes) → clean | infected | unscanned | scan_failed`. No scanner is connected in Phases 1–2, so every document is `unscanned`. Connecting one (a self-hosted ClamAV service or a commercial scanning API) is a configuration step for Renan (§14).
  - An `unscanned` document shows "Not scanned for malware" wherever it appears, including the vault open dialog, which also warns before opening. Its text is read only under the agency's policy (§7.2).
  - `infected` and `scan_failed` documents are never parsed or opened.
  - No file content is ever run. Parsing is isolated in a resource-limited worker thread.
  - The risk that remains, recorded for Renan: an unscanned file that staff choose to open in their own software could carry malware. The warning says so, and connecting a scanner closes this gap.
- **Cost tracking.** `grant_ai_runs` per customer and workflow, and `ai_usage` per client account and month. The Sources page shows this month's runs and cost per customer. API calls to Grants.gov and SAM.gov are free; their counts are on `grant_sources`.
- **Retention.** Archiving a workspace keeps its records. Grant documents are kept until the latest date of every policy that applies, and a legal hold keeps them regardless (§4.3.2). Disposal needs an owner or admin's confirmation, and nothing in the grant class is disposed automatically. Company, client, workspace and direct deletes cannot remove a protected grant document: the five guards of §4.3.2 refuse with `GR003` and the reason. The retention defaults go on the lawyer packet for counsel.
- **Error codes.** The database refuses with a code, and the app shows fixed words for each code. It never shows the database's own text, and the actions read the code, never the text. Each code's words are in `CODE_MESSAGES` (`src/lib/actions/common.ts`). An action may say the refusal in its own words for its screen, as the notes below say.

  | Code | Meaning, and the words shown |
  |---|---|
  | `GR001` | "This document belongs to another company or to none." |
  | `GR002` | "A document linked to a grant workspace cannot change company." |
  | `GR003` | "This company has grant documents that must still be kept." |
  | `GR004` | "Only owners and admins can do this for grants." |
  | `GR005` | "This person is not assigned to this client account." |
  | `GR006` | "This grant is closed." |
  | `GR007` | "This review cannot be approved while official documents are missing." |
  | `GR008` | "Test data can only be written by the seed scripts." |
  | `GR009` | "This file has not been scanned for malware. Choose Read it anyway to continue." |
  | `GR010` | "Your agency does not read files that have not been scanned for malware." |
  | `GR011` | Try again on an upload whose file has not arrived: "This upload has not finished. If it stopped, upload the file again." |
  | `GR012` | "Approve or reject each staff rule on this grant before approving the review." |
  | `GR013` | "This grant changed after the review was saved. Save the review again before approving it." A review save on an old version uses the same code; the review page says the grant changed since the page loaded. |
  | `GR014` | "This grant workspace is archived. An owner or admin can restore it." |
  | `GR015` | "This document was disposed of under the retention schedule." |
  | `GR016` | "ID documents, credit reports, credit repair files and consent records are never grant evidence." |
  | `GR017` | "Only owners, admins and staff with vault access can use an existing vault document as grant evidence." |
  | `GR018` | "This file needs no choice: it is read as it is, or never read." |
  | `GR019` | "This document has nothing to read again. Open Documents again to see where it stands." |
  | `GR020` | "This document is being read now. Try again in a minute." |
  | `GR021` | Starting an application on a grant the agency cannot see: "This grant was not found. Open the Grant Finder again." |
  | `GR022` | A note that is missing, too long or holds an ID or card number. The screen marks the note field with its own words. |
  | `GR023` | A judgement on a rule that is no longer on the grant: "This rule is no longer on the grant. Open the application again." |
  | `GR024` | A judgement on an application that ended or a grant that closed: "This application has ended or its grant has closed, so its judgements can no longer change." |
  | `GR025` | "This retention rule was not found. Open Retention again." |
  | `GR026` | "This document was not found. Open Retention again." |
  | `GR027` | "This grant application was not found. Open Retention again." |
  | `GR028` | Staff's fourth Try again on one document in a UTC day: "Try again was used 3 times on this document today. An owner or admin can try again now, or you can try again tomorrow." |
  | `GR047` | An Eligible check saved without its agency's approved, complete review of the record's current version, without that version, on test data, or on a Grants.gov record never read in full (`grant_check_save`, service role only; residual fix E1): "This check cannot be saved as Eligible without an approved, complete review of the grant as it is now. Check eligibility again." `GR029` to `GR046` are held for Phase 3. |

  A spaced or dashed SSN or card number in a fact's claim, quote, value or notes is refused with the house code `CR020`. During extraction, such a fact is skipped and counted as withheld, so it never stops the run.

## 12. Implementation milestones

| Phase | Ships | Gate before the next phase |
|---|---|---|
| 1 Foundation | Workspaces and staff assignment; `grant_workspace_ids` RLS; company-bound document links; fact catalogue and evidence library; onboarding wizard; vault `grant_evidence` class, DOCX and workspace document access; retention policies; document fact extraction with the quote check; job queue and worker; notifications and audit labels; module `grant_desk` and the menu | pgTAP isolation suite green, including company isolation inside one client account; extraction tested on recorded answers; a design pass on every screen |
| 2 Discovery and eligibility | Sources, opportunities (live, simulated and fixture marked apart; deadlines with time and zone), changes, requirements, requirement reviews; Grants.gov legacy and Simpler backends; SAM.gov connector; daily sync cron; display status; Grant Finder and detail pages; staff-entered grants and the review queue; eligibility engine with the three separate results; applications and checks; bulk find; re-check on change; Sources page | Status and eligibility suites green; the eligibility benchmark run and recorded; the e2e journey green; **live verification (R5)**: the real Grants.gov legacy API checked field by field against the mappers, then the authorized smoke run of §13.1 passed and its report committed. Simpler and SAM.gov smoke runs follow when Renan's keys exist; until then the report says "not run: key not set" and Phase 2 is reported as complete for the keyless backend only. |
| 3 Grant intelligence | §7.3, §7.5 | Own spec and plan |
| 4 Proposal creation | §7.3 | Own spec and plan |
| 5 Agency operations | §7.3 | Own spec and plan |

The task-level breakdown of Phases 1–2 is in the implementation plan, `docs/superpowers/plans/2026-11-13-grant-intelligence.md`, written after this spec is approved. Each task is test-first and gets a fresh reviewer before the next task starts. Progress is kept in `.superpowers/sdd/2026-11-13-grant-intelligence/progress.md`.

## 13. Test plan

No test calls the model or a paid API. Connector fixtures are recorded once from the free keyless Grants.gov API. The Simpler and SAM.gov fixtures are built from the official doc examples until a key exists, and are labelled that way in the fixture file. Model answers are recorded fixtures.

| Suite | Proves |
|---|---|
| Unit (`vitest`) | `grantStatus` for every row of §6, including the edge cases: no close date, a stated close time and zone, a cited source default, an unknown time on the close day in different US zones, archived with a future close date, stale, staff pending, and simulated or fixture records always showing "Test data". Each comparator and the decision rule, including "missing is never met", "not met on an unconfirmed fact is NEEDS VERIFICATION", "adjustable never decides", "no disqualifier but no approved complete review is NEEDS VERIFICATION", "a review listing missing documents is NEEDS VERIFICATION", "a changed record voids the review", "a short preparation window changes readiness, never the decision", "a passed close date is Closed", "size never defaults: only-23 codes with no size rule, or a size rule with affiliates unknown, is NEEDS VERIFICATION" and "an SBA NAICS standard is used only from a confirmed, cited size_standard fact". The applicant-code map and the Simpler-to-code map. The connector mappers on fixtures, including malformed records. The content hash. PDF and DOCX page text, including the zip limits. The quote check, which drops an invented quote. AI failures: refusal, cut-off answer, bad JSON, schema miss, cap reached. |
| Database (`supabase test db`, pgTAP) | Staff not assigned to a workspace read no workspace, fact, document link, application or check of it. Staff assigned to workspace A cannot read workspace B in the same client account, or open B's documents. Partners and anonymous users read nothing. Staff losing their client assignment lose the workspace. Only the service role writes public grant tables. Another agency's staff-entered rows are invisible. Owners and admins see every workspace. A finding cannot cite a missing requirement or fact. A confirmed fact needs its confirmer. A document fact needs its quote. Company isolation (R1): linking a document of another company in the same client account fails; linking a document with no company fails; changing a linked document's company fails; a fact citing a document of another workspace fails; staff assigned only to company A's workspace cannot open company B's documents through `vault_open`. Retention (R4): the effective date is the latest of the applicable policies; a legal hold blocks disposal; grant documents are skipped by automatic disposal; deleting a company, a client account, a workspace or the vault row itself cannot remove a protected grant document, cascades included (F5). Only seed roles can write `data_origin = 'fixture'`, only the worker writes `simulated`, and neither can get `last_verified_at` (R5, F4). |
| Integration (`vitest` integration) | Job claim with two workers (no double claim), retry and backoff, reclaim after `locked_until`. Sync upsert and change detection on fixture pairs, with the re-check queued. Extraction end to end on a recorded model answer against the local stack. |
| E2E (Playwright and axe) | The journey of §9.1–9.4 with clearly labelled synthetic customer data and fixture grants marked "Test data": owner adds a customer, completes onboarding, uploads a document (recorded model answer), confirms facts, finds a grant, gets NEEDS VERIFICATION with the task, confirms the missing fact, and gets ELIGIBLE. Plus staff isolation through the UI, and the review flow for a staff-entered grant. Each page passes axe. |
| Benchmark | `tests/grants/benchmark/v1/`: a fixed set of synthetic customers × grants (real recorded Grants.gov records plus staff-entered ones) with hand-set expected decisions and findings, versioned. It reports eligibility precision and recall per decision, and runs in CI. Extraction accuracy needs live model calls: a separate script, run only after Renan approves a cost estimate. |

DIR §21 coverage in Phases 1–2:

| DIR §21 test | Where |
|---|---|
| One client cannot access another client's files | pgTAP, e2e |
| An unqualified business fails a hard eligibility gate | Unit, benchmark |
| Missing information produces NEEDS VERIFICATION | Unit, benchmark, e2e |
| Closed opportunities are not described as open | Unit (`grantStatus`), e2e |
| Program listings are not confused with live grant applications | Unit (`grantStatus`), mappers |
| Stale funding data is flagged | Unit |
| Nonexistent source citations are rejected | pgTAP (foreign keys), unit (quote check) |
| Unsupported business claims are flagged | Unit (unconfirmed facts never decide; unsupported quotes dropped) |
| Expired documents trigger review | Integration (`expire_facts` leads to a re-check and a notification) |
| Staff and client permissions work correctly | pgTAP, e2e |
| AI output failures are handled safely | Unit, integration |
| Budget totals, application requirements fully mapped, reviewer findings traced to evidence, unauthorized submission blocked | Phases 3–5 |

### 13.1 Live verification (R5)

Recorded fixtures prove the code; only live calls prove the source behaves as documented.

1. **Field check.** Before each connector is written, one real response per endpoint is fetched and saved as a fixture, with its URL and retrieval time in the fixture header. The mapper is written against it. This settles each UNVERIFIED item in §5.
2. **Smoke run.** `scripts/grants-smoke.ts` is a read-only script, run by hand.
   - Against the real Grants.gov legacy API it runs one search for posted and forecasted grants, fetches three records, maps them and checks every mapped field.
   - Against a throwaway local database it runs one sync page and confirms the rows are `data_origin = 'live'` with their source lines.
   - It writes `docs/grants/smoke/<date>.md`: endpoints, times, record ids, fields present and missing, and pass or fail per check.
   - It makes no writes to any shared database and never touches staging.
3. **Authorization.** The Grants.gov legacy run uses a free public API, and Renan authorized live smoke tests (R5). The Simpler and SAM.gov runs need his keys, which he types into the terminal session himself. No model is called.
4. **Repeat.** The smoke run is repeated before each release that touches a connector.

Fixtures and live data never mix: fixture files live under `tests/grants/fixtures/` with a `recorded:` header, and the database marks rows by `data_origin`.

The checks in each task: `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:int`, `npm run test:db` and `npm run test:e2e`. They run on this worktree's own Supabase stack, which uses ports 58321–58329 and app port 3580, and only while no other run holds `e2e.lock`.

## 14. Setup Renan does (later, typed by him)

1. **Optional: Simpler.Grants.gov key.** Without it, the keyless Grants.gov API is used.
   1. Go to `https://simpler.grants.gov/developer`.
   2. Sign in with Login.gov, or create a Login.gov account.
   3. Choose Manage API Keys, then Create API Key.
   4. In Vercel, add `SIMPLER_GRANTS_API_KEY` to the project's environment variables. For local runs, set it in a terminal session.
2. **SAM.gov key.** Without it, SAM.gov shows Unavailable.
   1. Sign in at `https://sam.gov`.
   2. Open your profile (Workspace → Profile → Public API Key).
   3. Reveal or generate the key. SAM.gov emails a one-time code.
   4. Add `SAM_API_KEY` in Vercel.
   With no SAM.gov role the key allows 10 calls a day: about 3 calls for the daily refresh if SAM.gov accepts 1,000 listings a page, which is not yet confirmed. If it does not, a SAM.gov role (1,000 calls a day) is needed, and SAM_MAX_PAGES in the code must be raised.
3. **A malware scanner (recommended).** Until one is connected, every upload shows "Not scanned for malware", and reading its facts needs a person's click (the `ask` policy). The choice of scanner is yours: a self-hosted ClamAV service or a commercial scanning API. Wiring it in is one adapter behind `scanFile`.
4. **Local and staging configuration.** On the target database, the worker needs the pg_cron Vault secret `grants_worker_url`, set to the deployed `/api/grants/worker` address. The address must start with `https://`; `http://` works only for `localhost` or `127.0.0.1` on a local run. It reuses the existing `WORKER_SECRET`, and AI calls use the existing AI provider key.
   In Vercel, the worker runs for up to 300 seconds (`maxDuration` in its route), so the project's function duration limit must allow 300 seconds.

No key is ever pasted into chat, committed or printed. The Sources page shows whether each key is present (yes or no), never its value.

## 15. Out of scope for Phases 1–2

- Client login and portal access (D2).
- OCR for scanned documents.
- Any model call for eligibility (D6).
- Scraping any website. Staff copy from official pages (DIR §6).
- Historical awards, strategy, matching scores, writing, budgets, review, export, submission records and outcomes (Phases 3–5).
- State-rule features (Renan, 2026-11-07).
- Pushing, staging or main. The branch stays local until Renan says otherwise.

## 16. Assumptions to confirm or change [A]

| Item | Default |
|---|---|
| Stale after | 72 hours for API data; 30 days for staff-entered grants |
| Preparation days (readiness warning only) | 21; "tight" from half of that |
| Grant evidence retention | No legal default; policies are configured per agency and confirmed by counsel (§4.3.2) |
| Small business for Grants.gov code 23 | No default. The program's own standard, or the SBA NAICS standard it points to, from reviewed rules and confirmed facts; otherwise NEEDS VERIFICATION (F1) |
| Launch-state city programs | The five largest cities of each launch state (Phase 3) |
| Extraction limits | 150 pages or 400,000 characters; 60 facts per document |
| Extraction effort | `high` on Opus 5.5 |
| DOCX limits | 20 MB unpacked, 2,000 zip entries |
| Raw record cap | 200 KB |
| Bulk find | 500 records per run; Finder pages of 50 |
| Failed-source notification | Once a day per source |
| Change notification | Once per change per workspace |
| Financial facts | Valid for 12 months after their fiscal year ends. When only the fiscal year is known, it is taken to end on December 31. |
| Self-review | An owner or admin may approve a grant or rule they entered themselves (small team); the review still records who checked the official page |
