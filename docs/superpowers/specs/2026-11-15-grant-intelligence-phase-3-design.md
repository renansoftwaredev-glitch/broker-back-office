# Grant intelligence platform, Phase 3: advanced grant intelligence (design)

Date: 2026-11-15. Base: branch `claude/grant-intelligence-8d6ac1`, after fix wave C (newest migration `20261124000026_grants_security.sql`).

**Status: design for review, revised after spec review 1 and re-review 1 (Appendix A lists every finding and where it was fixed). Nothing in this document is built. No source named here has been called by this build, and no model has been run.** Each "done" statement is a target. The ledger, `.superpowers/sdd/2026-11-13-grant-intelligence/progress.md`, records what is actually built and tested (F6).

Short names:
- **P12**: the Phase 1–2 spec, `docs/superpowers/specs/2026-11-13-grant-intelligence-design.md`, cited by section (P12 §4.4). This spec adds to it and does not repeat it.
- **DIR3**: Renan's Phase 3 directive of 2026-11-15, `phase-3-directive-full.md`, cited by section (DIR3 §5).
- **RES**: the five research files in `.superpowers/sdd/2026-11-15-grant-intelligence-phase-3/research/` (`codebase-map`, `federal-award-sources`, `non-federal-discovery`, `knowledge-sources`, `ai-workflow`).
- **[A]**: an assumption, a default the owner can change (§25).
- **LIVE CHECK**: a fact that research marked "reported" or "not confirmed". It must be checked against the live official source, and one real response saved as a fixture, before any code is built on it (§5.9 lists them all).

This document holds the deliverables of DIR3 §10: architecture (§3), database extension design (§4), source integration plan (§5), AI research workflow (§6), knowledge retrieval (§7), testing and acceptance (§17) and the Phase 4 handoff contract (§18). Deliverable 6, the task-by-task plan, is written after this spec is reviewed: `docs/superpowers/plans/2026-11-15-grant-intelligence-phase-3.md`.

## 1. What and why

Phases 1–2 find federal grants and decide eligibility by rules. Phase 3 does the research an experienced grant consultant does before writing: read the funder's official documents, pull out what they require and how they score, look at who was funded before, compare all of it with the customer's verified facts, and say plainly whether to go ahead (DIR3 intro).

The fixed rules of P12 §1 still hold. Phase 3 adds these:
- Every output item carries one label: **verified fact**, **official requirement**, **historical pattern**, **analysis** or **missing evidence** (§6.4). An item that fails its citation check is dropped and counted. It is never moved to a softer label.
- An award record is a record of money awarded. It is never called a winning application (DIR3 §3).
- No screen, score or sentence gives a probability, a percent chance or win odds (DIR3 §5, §7).
- The operator may have no grant knowledge. Every screen says the next step, and risky moves are refused by the database, not only hidden (§13).

**When Phase 3 counts as done** (targets):
- For a grant a customer pursues, staff can open a funder intelligence profile whose every published item shows its quote, page, source link and retrieval date, with inferred items shown apart (§8).
- Award records from USAspending, with added fields from NIH RePORTER and NSF Award Search, are stored with their source, linked to grants at a stated match level, and never shown as applications. Every count, share and amount shown about them is computed by code from stored rows (§9).
- A knowledge base holds official guidance with a recorded licence status for every item, searchable by full text and filters (§7).
- Staff can build, review and approve a 12-section Grant Strategy Brief in which every claim resolves to a fact, a quote, an award record or a named piece of analysis (§10).
- Three assessments (Grant Match, Application Readiness, Research Confidence) show beside the eligibility decision, each with its calculation in plain words (§11).
- Non-federal programs enter through a verification queue, show Open only with dated official evidence, and a coverage report shows what is and is not covered per state and kind of program (§12).
- The guided mode leads a non-expert operator through each application (§13).
- The evaluation datasets of §17 exist, run in CI on recorded outputs, and their labels are marked "draft, pending review by a grant professional" until a qualified person reviews them (P3-5).
- The Phase 4 writer can get everything it needs from stored rows through the typed interface of §18, with no research call.

## 2. Decisions that bind this design

| # | Source | Decision |
|---|---|---|
| P3-0 | Ledger | Spec, then plan, then build run without waiting. A live model eval that costs money waits for the owner's yes. Nothing is pushed. |
| P3-2 | Ledger | Every model call uses `claude-opus-5-5` through `runAiStructured`. The model id comes from one constant per step, so a cheaper model is a one-line change the owner can choose later (§22 Q1). |
| P3-3, C3 | Ledger, review round 1 | Each program has an AI-use rule record that an owner or admin approved, combined with the funder's and its parents'; the strictest wins. With no rule recorded, the result is "check required": the Phase 4 writer gives strategy, outlines and review only. Phase 3 ships the database gate (§8.4, §18.4). |
| P3-4 | Ledger | Retrieval is Postgres full-text search with structured filters. Embeddings are a later, optional step (§7.5). |
| P3-5 | Ledger | Benchmark labels are drafted by the build team and marked "draft, pending review by a grant professional". |
| P3-6 | Ledger | One spec, five milestones 3A to 3E, a gate after each (§19). |
| P3-7 | Review round 1 | The directive's readiness score shows to users as "Application Readiness". Its code identifier is `package`, never `readiness`. |
| P3-8 | Review round 1 | The `agency_owned` licence status stays. Match weights stay fixed and versioned. |
| P3-9 | Review round 1 | Accepted: detail read for the newest 500 awards per listing; the page monitor as 3D-2; `grant_research_runs` as its own table, counted by the same monthly limit; no model reads a program page; "check required" blocks drafting for every funder; no automatic change to the monthly AI limit: at the limit, research pauses and an owner or admin raises it (§6.7, P3-10). |
| C1 | Review round 1 | Every count, share or amount in a historical pattern is computed by code from the stored award rows it cites. The model may only describe computed numbers (§9.5). |
| C2 | Review round 1 | No score is true by construction. Each number says what it was computed over (§9.3, §11.1). |
| PI-1 | Planning input | Users are the operator's own staff. Client logins stay low priority; nothing here needs one. |
| PI-2 | Planning input | A client may get a reskinned copy with its own database and operator. No Phase 3 row names Trifecta or a fixed agency id. Operator steps use `public.is_platform_owner()` (§14). |
| PI-3 | Planning input | The operator has no grant expertise. The guided mode is required (§13). |
| PI-4 | Planning input | "Grants that may pay for our services", with a conflict-of-interest disclosure (§12.6). |
| R1–R7, F1–F6 | P12 §2 | All still bind. The global constraints file binds too. |

**Additive, with named exceptions.** Phase 3 never changes `private.grant_opportunity_hash`, `private.grant_opportunity_fields()`, the eligibility engine, its keys or its version. It adds tables and nullable columns. The places where it changes something that exists are listed here and in §4.9, and nowhere else:
- Closed lists gain values (§4.9).
- These functions are re-created with wider behaviour: `grant_opportunity_review` (the Open evidence rule, §12.2: a deliberate Phase 2 change), `grant_requirement_decide`, `grant_requirement_review_approve`, `private.grant_rules_recheck` and `grant_review_counts` (they now also cover `origin = 'document_extract'`, §8.3), `grant_document_link`, the upload trigger `private.grant_document_stored()`, `grant_document_read_unscanned`, `grant_document_retry` and `grant_extraction_open` (reviewer comments are never read, §4.8).
- The `recheck` job handler also recomputes the assessment after its check.
- `grant_ai_runs` is not changed: research runs get their own table (§4.5).

**Names.**
- DIR3 §7 asks for an "Application Readiness Score". In the code, `readiness` already means the preparation-time result (`readiness()` in `status.ts`, the `readiness` column, the "Preparation time" result of `three-results.tsx`). So the new assessment shows to users as **Application Readiness** and is named `package` in every identifier, never `readiness` (P3-7). Its tooltip reads "How much of what this application needs is in hand. Time left is shown separately as Preparation time."
- "Profile" alone keeps meaning the customer's computed fact profile (`buildProfile`). The Phase 3 object is always the **funder profile** (`grant_funder_profiles`).
- "Program" means a funding program. A non-federal program that has been verified is a `grant_opportunities` row like any other grant (§12.2).

**The outline of P12 §4.6 and what replaces it:**

| P12 §4.6 name | Phase 3 table |
|---|---|
| `grant_official_documents` | `grant_knowledge_items`, `grant_knowledge_versions`, `grant_knowledge_sections` (one store for every official document, §4.2) |
| `grant_criteria`, `grant_funders` | `grant_funders`, `grant_funder_profiles`, `grant_profile_items` (a criterion is an item with `part = 'criterion'`) |
| `grant_awards` | `grant_awards` (one row per award), `grant_award_links` |
| `grant_examples` | `grant_knowledge_items` with `doc_type = 'sample_application'` (shared) and `grant_documents` with a consent (a customer's own) |
| `grant_evidence_chunks` (pgvector) | Not built (P3-4). Customer evidence is retrieved as confirmed facts and as pages read on demand (§7.4). |
| `grant_strategy_briefs` | `grant_strategy_briefs`, `grant_brief_claims`, `grant_brief_claim_refs` |
| `grant_match_scores` | `grant_assessments` |
| `grant_watched_pages` | `grant_watched_pages`, `grant_source_checks` (milestone 3D-2, built last) |

## 3. Architecture

### 3.1 Layers

Phase 3 keeps the three layers of P12 §3.1 and puts every new table in one of them.

```
public research (shared, no customer data, written only by the worker)
├── funders and their codes
├── knowledge items → versions → sections (official documents, guidance, samples)
├── award records and their links to grants
├── funder profiles → profile items (published, computed patterns, analysis, missing)
├── AI-use rules (funder level; program level is the agency's)
├── the research cache (model outputs keyed by source hash, prompt version, model)
└── watched pages and their checks; program details of public programs

agency research (private to one agency)
├── profile reviews (which profile version the agency approved, which items it removed)
├── staff-added profile items and agency-owned knowledge items (playbooks, licensed text)
├── program candidates, program verifications, program details of staff-verified programs
└── grant_settings.service_expense_types (what the operator sells)

workspace research (private to one company, R1)
├── strategy briefs → claims → references
├── assessments (the three scores)
├── step sign-offs, service disclosures
└── document consents
```

Two rules keep the layers apart:
1. **No customer data in the public layer.** A prompt that produces a public row is built only from public documents and award records. The code that builds it takes no workspace id. A unit test asserts that the input builder of every public step has no workspace parameter, and an eval plants canary strings to prove it (§17).
2. **A workspace row cites a customer fact only through a workspace-bound composite foreign key**, exactly as `grant_eligibility_findings` does.
3. **A row about an agency-private grant is private too.** Every table keyed by `opportunity_id` copies `owner_agency_id` from the grant and is read only under the grant's own rule (§4, conventions).

### 3.2 The research pipeline in one picture

```
[code] fetch official documents → parse → split into sections → hash
  → [model] extract published items, each with an exact quote            (per section)
  → [code] verify every quote against the section text
  → [model] support check on decision-gating items: does the quote state the claim?
  → [code] compute award patterns from stored award rows (counts, shares, ranges)
  → [model] analysis that builds on kept items and computed patterns (no numbers of its own)
  → [human] staff review and approve the funder profile                   (H1)
  → [code] select comparable awards; assemble confirmed facts
  → [model] write the brief's claims, each with references
  → [code] check every reference, number, date and amount; drop what fails
  → [code] compute the three assessments
  → [human] staff approve the brief and choose proceed, investigate or decline (H2)
  → Phase 4 reads stored rows only
```

Code decides everything that can be decided by rule: eligibility (unchanged, P12 §7.1), statuses, award matching, comparable selection, scores, staleness, caps. The model only extracts, checks support and writes cited text. A person approves twice.

### 3.3 Code layout (new)

| Path | Holds |
|---|---|
| `src/lib/grants/research/` | `claims.ts` (claim types and schemas), `verify-quotes.ts` (generalised `checkQuotes`), `check-brief.ts`, `split.ts` (sections and hashes), `cache-key.ts`, `prompts/` (one file per step with its version string), `profile.ts` (profile assembly), `brief.ts` (brief assembly) |
| `src/lib/grants/awards/` | `normalized.ts` (`NormalizedAward`), `usaspending.ts`, `nih-reporter.ts`, `nsf-awards.ts`, `match.ts` (award-to-grant link levels), `patterns.ts` (the computed patterns), `comparables.ts` (rule selection per application) |
| `src/lib/grants/knowledge/` | `fetch.ts` (allowlisted fetch), `licence.ts` (the licence rules as pure functions), `search.ts` (the retrieval wrapper) |
| `src/lib/grants/discovery/` | `ca-portal.ts`, `coverage.ts`, `services.ts` ("may cover our services"); in 3D-2 `robots.ts` and `watch.ts` |
| `src/lib/grants/assess/` | `match.ts`, `package.ts`, `confidence.ts`, `index.ts` (`assess()`), each pure |
| `src/lib/grants/guide/` | `steps.ts` (`guideFor()`, pure), `words.ts` (plain-language text per step) |
| `src/lib/grants/handoff/` | `types.ts`, `packet.ts` (the Phase 4 interface, §18) |
| `src/lib/grants/jobs/` | One handler file per new job kind (§4.9) |
| `src/lib/actions/grant-research.ts`, `grant-briefs.ts`, `grant-programs.ts`, `grant-knowledge.ts` | Server actions, in the `attempt` / `begin` / `requireModule` shape |
| `supabase/migrations/2026111500NNNN_grants_<topic>.sql` | Schema, RLS, functions, cron. The same form as Phases 1–2; it sorts after `20261124000026`. |
| `tests/grants/evals/v1/` | The evaluation datasets (§17.3) |

### 3.4 Menu and tabs

The Grants menu group (`src/lib/nav.ts`, module `grant_desk`) gains **Knowledge** and **Coverage** for all staff, and **Programs to verify** for all staff with a count. Review and Sources stay owner and admin pages and gain the Phase 3 items (§16). The application page gains a **Strategy** page. The grant detail page gains a **Funder research** page. No new plan module: Phase 3 is part of `grant_desk`.

## 4. Database extension design

Conventions, as P12 §4: ids are `bigint generated always as identity`; every table has `created_at` and `updated_at` (the `schema.test.sql` rule); RLS on; `revoke all … from public, anon, authenticated, service_role`, then `grant select` only; no insert, update or delete policy for members. Member-called writers are `public`, `security definer`, `set search_path = ''`, check reach and role inside, write `audit_log`, and are granted to `authenticated` only. Worker-called writers are `public`, revoked from everyone and granted to `service_role` (ruling P7). `private.*` holds helpers called from SQL only.

Every table that holds data derived from an outside source carries `data_origin` (`live`, `simulated`, `fixture`) with the F4 rule: only the worker sets `simulated`, and only when a test override is active; only seed scripts write `fixture` (GR008 guard, `app.grants_seed = 'on'`); a non-live row is never labelled verified, approved for client use, or open. On each such table `data_origin`, `retrieved_from` (or the foreign key to the source row it came from) and the content hash are `not null` in the table definition itself, not only in the writer function (foundation check P3).
The tables this covers: with their own provenance columns, `grant_funders`, `grant_knowledge_items`, `grant_knowledge_versions` (`text_hash`), `grant_awards` (`content_hash`), `grant_funder_profiles` (`inputs_hash`); through a `not null` foreign key to such a row, `grant_knowledge_sections` (`section_hash`), `grant_profile_items`, `grant_award_links`, `grant_program_details` (its grant), `grant_watched_pages` and `grant_source_checks`. The pgTAP provenance test walks exactly this list.

Two more rules hold for every Phase 3 table:
- **Private grants stay private.** A staff-entered grant or a verified program belongs to one agency. Every table with an `opportunity_id` copies the grant's `owner_agency_id`, and its select policy also requires `exists (select 1 from public.grant_opportunities o where o.id = opportunity_id)`, which applies the grant's own rule, as `grant_opportunity_changes` does. This covers knowledge items registered for a grant, their versions and sections, profiles, profile items, award links, AI-use rules and watched pages.
- **No ID numbers in free text.** Every new free-text column a person can write has the `private.reject_sensitive` trigger (candidate `note`, `contact_note`, `removed_notes`, staff item `text`, `summary_note`, playbook text, claim `text`, sign-off `note`).

### 4.1 Funders (public)

**`grant_funders`**: one row per funding body.
- `funder_key` text unique, format `<area>:<slug>`: `us:nsf`, `us:hhs-nih`, `ca:energy-commission`, `corp:<slug>`. `check (funder_key ~ '^[a-z]{2,4}:[a-z0-9-]{2,60}$')`.
- `name`, `kind` (`federal_agency`, `federal_subagency`, `state_agency`, `local_government`, `economic_development`, `workforce_board`, `foundation`, `corporation`, `association`, `other`).
- `parent_funder_id` (self reference, null at the top), `jurisdiction` (state code or null), `website_url` (https).
- `data_origin`, `created_by` (null = worker).

**`grant_funder_codes`**: how a source names a funder. `source_key`, `code` (the Grants.gov agency code in `grant_opportunities.funder_code`, a USAspending agency name, an NIH institute abbreviation), `funder_id`; `unique (source_key, code)`. A grant's funder is found by joining `(source_key, funder_code)`. A staff-entered or non-federal grant names its funder in `grant_program_details.funder_id` (§4.6). No column is added to `grant_opportunities`.

Writers: `grant_funder_upsert(jsonb)` and `grant_funder_code_set(...)`, service role. The first sync of a source seeds funders from the agency codes it sees.

### 4.2 Knowledge store (public and agency)

One store holds every official document Phase 3 reads: a grant's NOFO and attachments, agency policy guides, regulations, reviewer guidance, sample applications, and the agency's own playbooks.

**`grant_knowledge_items`**: the catalogue, one row per logical document.

| Column | Meaning |
|---|---|
| `owner_agency_id` | Null = shared. Set = private to that agency. Required when `licence_status` is `licensed`, `permission_on_file` or `agency_owned`, and copied from the grant when the item was registered for an agency-private grant. |
| `scope` | `global`, `funder`, `program`. `funder_id` required for `funder`; `opportunity_id` required for `program`. |
| `funder_id`, `opportunity_id`, `assistance_listings text[]` | Structured filters for retrieval |
| `doc_type` | `regulation`, `policy_guide`, `nofo`, `application_guide`, `rubric`, `faq`, `notice`, `form_instructions`, `reviewer_guidance`, `guidance_page`, `program_page`, `sample_application`, `playbook`, `award_list`, `other` |
| `title`, `publisher`, `version_label`, `effective_date`, `superseded_by` | `superseded_by` points to the item that replaced this one |
| `author_type` | `federal_employee`, `contractor`, `grantee`, `applicant`, `foundation`, `state_local_government`, `agency`, `unknown` |
| `source_url`, `mirror_url` | https only. `source_url` is null only for a `playbook`. `mirror_url` is set when the official host blocked the fetch and a mirror was read. |
| `summary_note` | Our own short note on the item's structure and topics, at most 1,000 characters. The only text shown for a `link_only` item. |
| `licence_status` | `public_domain_us_gov`, `open_licence`, `licensed`, `permission_on_file`, `agency_owned`, `link_only`, `excluded` (§7.2). `client_confidential` is not a value here: customer material never enters this table (§4.8). |
| `licence_basis` | Required. "17 U.S.C. 105; federal notice from nsf.gov", a licence name and version, an agreement id. |
| `licence_reference`, `licence_scope text[]`, `licence_expires_on`, `revoked_at` | Where the signed permission or contract is kept; scope values `store`, `quote`, `summarize`, `model_processing`; expiry and revocation |
| `third_party_flags text[]` | `logo`, `image_credit`, `contractor_text`, `quoted_material`: what the reviewer found on the page |
| `attribution_text`, `max_quote_words` | `max_quote_words` is 0 for `link_only` and `excluded`, 30 for state and local pages [A], null (no limit) for federal public-domain text |
| `evidence_label` | `verified` (read on the official page), `verified_mirror`, `reported`. A `reported` item cannot be reviewed or used (GR045). |
| `reviewed_by`, `reviewed_at`, `excluded_reason` | A person's check before the item can be retrieved by Phase 4 |
| `freshness_days`, `next_check_at`, `current_version_id` | Re-fetch policy (§7.3) |
| `data_origin`, `created_by` | |

Checks: `licence_status = 'excluded'` needs `excluded_reason`; `reviewed_by` set needs `evidence_label <> 'reported'` and `licence_status <> 'excluded'`; a unique index on `(coalesce(owner_agency_id, 0), source_url)` where `source_url` is not null.

**`grant_knowledge_versions`**: one row per fetched snapshot.
- `item_id`, `url_fetched`, `final_url`, `http_status`, `etag`, `last_modified`, `mime`, `bytes`.
- `raw_sha256` (the bytes), `text_hash` (sha-256 of the normalized text, §6.2), `fold_version` (smallint, 1).
- `text_status`: `pending`, `read`, `no_text`, `too_large`, `failed`, `blocked_robots`, `blocked_terms`.
- `text_stored` boolean: true only when the item's licence allows `store` (§7.2). When false, the sections keep their hashes, offsets and headings, and no text.
- `pages`, `retrieved_at`, `retrieved_from`, `data_origin`; `unique (item_id, text_hash)`.

**`grant_knowledge_sections`**: the retrieval unit.
- `version_id`, `item_id`, `section_no`, `heading`, `section_kind` (`eligibility`, `review_criteria`, `budget`, `application_contents`, `submission`, `program_description`, `award_information`, `reporting`, `reviewer_guidance`, `other`).
- `page_from`, `page_to`, `char_start`, `char_end` (offsets in the version's normalized text), `section_hash`.
- `text` (null unless the version's `text_stored`), `search tsvector` generated from `heading` (weight A) and `text` (weight B), GIN index.
- `unique (version_id, section_no)`.

Select policy on all three: `owner_agency_id is null and private.is_any_agency_member()`, or `owner_agency_id = any (array(select private.agency_ids_with_role(array['owner','admin','staff'])))`. Sections and versions carry `owner_agency_id` copied from the item so the policy needs no join.

Writers (member-called, audited):
- `grant_knowledge_item_add(jsonb)`, `grant_knowledge_item_review(id, jsonb)` (records the licence check; GR032 when the licence fields are incomplete, GR045 when `reported`), `grant_knowledge_item_exclude(id, reason)`, `grant_knowledge_item_revoke(id)` (sets `revoked_at`, deletes the stored section text in the same transaction, keeps hashes). Owner or admin for the agency's own rows. For a shared row (`owner_agency_id is null`) all four require `public.is_platform_owner()` (GR030).
- `grant_knowledge_playbook_save(jsonb)` (owner or admin): the agency's own playbook. It writes the item (`doc_type = 'playbook'`, `licence_status = 'agency_owned'`, no URL) and stores the text as a version with `retrieved_from = 'agency'`, split into sections like any document.

Service role: `grant_knowledge_version_save(jsonb)`, and `grant_knowledge_item_auto(jsonb)`, which registers a grant's own attachments. An attachment on a `.gov` or `.mil` host enters as `public_domain_us_gov` with `licence_basis` "17 U.S.C. 105; federal notice from <host>", text stored and `reviewed_by` null. Any other host enters as `link_only` with no text. An auto item counts as reviewed for an agency once that agency's approved profile review covers its version with `licence_checked` true (§8.3); the platform owner's own review sets `reviewed_by` for everyone.

### 4.3 Award records (public)

**`grant_awards`**: one row per award. USAspending is the award record. NIH RePORTER and NSF Award Search only add fields to a row whose award number matches (§5.2, §5.3); an NIH or NSF record with no matching row is counted and not stored. One row per award means no award can be counted twice.

| Column | Meaning |
|---|---|
| `source_id` | Unique. The USAspending `generated_unique_award_id`. |
| `award_number`, `opportunity_number` | `opportunity_number` comes from the detail call, normalized by `normalizeOpportunityNumber` (upper case, the agency prefix and spaces removed: "NSF 24-580" and "24-580" compare equal). Null when the source gives none. |
| `funder_id`, `awarding_agency`, `awarding_sub_agency`, `assistance_listings text[]` | |
| `recipient_name`, `recipient_uei`, `recipient_state`, `recipient_city`, `place_state` | Organisations only. No person's name, email or phone is stored. |
| `recipient_classes text[]` | From the detail call's `business_categories`: `small_business`, `for_profit`, `nonprofit`, `higher_education`, `government`, `tribal`, `individual`. Empty = the source gave no class. Never guessed. |
| `detail_retrieved_at` | Null until the detail call has been read. Classes and the opportunity number are known only after it. |
| `title` | The award's title. No description or abstract text is stored from any of the three sources until the lawyer answers (§23 L4, §22 Q10): USAspending descriptions are often the applicant's abstract too. |
| `keywords text[]`, `activity_code`, `program_element` | Added from NIH (`terms`, activity code) or NSF (program element). `enriched_from text[]` names which source added them. |
| `amount_obligated_cents`, `amount_total_cents` | `amount_total_cents` null when no expected total is given |
| `fiscal_year`, `award_date`, `start_date`, `end_date`, `award_type` | `award_type` is the assistance type code (02–05) |
| `official_url` | The record's page on USAspending |
| `raw` | The record as received minus contact fields and description text, capped at 50 KB [A] |
| `content_hash`, `source_updated_at`, `retrieved_at`, `retrieved_from`, `data_origin` | |
| `search` | Generated tsvector over title (A), recipient name (B), keywords (C); GIN |

**`grant_award_links`**: `award_id`, `opportunity_id`, `owner_agency_id` (copied from the grant), `match_level` (`exact`, `program`), `basis jsonb` (the fields that matched), `unique (award_id, opportunity_id)`. Written only by code (§9.2).

Select: awards, `private.is_any_agency_member()`; links, the same plus the grant's rule. Writers: `grant_award_upsert(jsonb)`, `grant_award_enrich(jsonb)`, `grant_award_links_rebuild(opportunity_id)`, service role.

### 4.4 Funder profiles (public, with agency review)

**`grant_funder_profiles`**: one row per version of the research on one funder or one grant.
- `funder_id`; `opportunity_id` (null = a funder-level profile, set = the profile of that grant); `owner_agency_id` (copied from the grant; null otherwise).
- `version` int, `status` (`building`, `ready`, `failed`, `superseded`).
- `inputs_hash`: sha-256 over the sorted `(part, claim_type, text, quote, value)` of every item of the profile: published, computed and inferred. It changes only when what the profile says changes. `source_text_hashes text[]`, `prompt_versions jsonb` and `opportunity_hash` are recorded beside it and are not part of it (§8.3).
- `source_version_ids bigint[]`, `sections_read`, `sections_total`, `as_of` (the date award data was read).
- `published_count`, `inferred_count`, `dropped_unsupported`, `dropped_unclear`, `built_at`, `data_origin`.
- A unique index on `(funder_id, coalesce(opportunity_id, 0), version)`.

**`grant_profile_items`**: one statement of the profile.

| Column | Meaning |
|---|---|
| `profile_id`, `position` | |
| `owner_agency_id` | Null = written by the worker. Set = added by that agency's staff (`origin = 'staff'`). It does not carry a private grant's privacy: a worker item of a private grant has it null and is hidden through its profile, so the select policy joins to the profile and never tests this column alone. |
| `origin` | `extract` (model, quote verified), `code` (computed from stored rows: every award pattern and award total), `infer` (model analysis), `staff` |
| `part` | `mission`, `priority`, `program_purpose`, `eligibility`, `application_instruction`, `submission_rule`, `restriction`, `criterion`, `budget_rule`, `reviewer_guidance`, `historical_award`, `outcome_information`, `ai_use_rule` (a draft pointer only; the rule itself lives in `grant_ai_use_rules`, §4.4.1) |
| `claim_type` | `official_requirement`, `verified_fact`, `historical_pattern`, `reasonable_analysis`, `missing_evidence` |
| `text` | One plain sentence, at most 600 characters |
| `value jsonb` | Typed per part, zod-checked. Criterion: `{points, weight_pct, parent_item_id, scored}` (each null when the funder does not state it). Eligibility: `{kind, rule}`, the proposed rule (§8.3). Budget rule: `{kind, amount_cents, pct}`. Submission rule: `{kind: page_limit / word_limit / attachment / format / registration, number, unit, name, doc_kind}` (`doc_kind` is one of `GRANT_DOC_KINDS` or null). Reviewer guidance: `{criterion_item_id}` when it explains one criterion. Pattern: `{pattern_kind, query, m, n, numbers, capped}` (§9.5). |
| `section_id`, `quote`, `char_start`, `char_end`, `page`, `occurrences` | The citation. Offsets and page are set by code, never by the model. `quote` at most 2,000 characters, and never longer than the source item's `max_quote_words` (refused by `grant_profile_save`). |
| `support` | `code` (quote found), `code_model` (quote found and the support check said yes), `staff` |
| `award_ids bigint[]`, `n` | For award-based items: the distinct award rows the item was computed over, and how many of them matched |
| `builds_on bigint[]`, `confidence` | For analysis: the item ids it rests on; `low`, `medium`, `high` |
| `search` | Generated tsvector over `text`; GIN |

Checks by `claim_type` (the database enforces the label's meaning):
- `official_requirement`: `section_id`, `quote`, `char_start`, `char_end` not null.
- `verified_fact`: `cardinality(award_ids) >= 1`. A public profile holds no customer fact.
- `historical_pattern`: `origin = 'code'`; `cardinality(award_ids) >= 3` [A]; the ids are distinct; `value` holds `m = cardinality(award_ids)`, `n <= m` and the query. The model cannot write one. `grant_profile_save` also counts the grant's linked awards and refuses a pattern whose `award_ids` is not that whole set, so "never a selection" is a rule the database holds.
- `reasonable_analysis`: `cardinality(builds_on) >= 1` and `confidence` not null.
- `missing_evidence`: `origin = 'code'` ("the funder publishes no X in the documents read"), or `cardinality(builds_on) >= 1` naming the items that create the need.
- `origin = 'extract'` implies `claim_type = 'official_requirement'`; `origin = 'infer'` implies `reasonable_analysis` or `missing_evidence`. Published and inferred can never share a row, and no model-written row is a pattern.

**`grant_profile_reviews`** (agency): the H1 approval, modelled on `grant_requirement_reviews`.
- `owner_agency_id`, `profile_id`, `inputs_hash` (the version reviewed), `removed_item_ids bigint[]` (items this agency rejected, each with a reason in `removed_notes jsonb`), `licence_checked` boolean (the reviewer ticked that each source is the funder's own document), `reviewed_by`, `reviewed_at`, `approved_by`, `approved_at`.
- `unique (owner_agency_id, profile_id)`.
- A profile is **approved for an agency** when a review row exists with `approved_at` set and `inputs_hash` equal to the profile's. For that agency, a removed item is hidden, and so is every inferred item whose `builds_on` chain reaches a removed item.

Select: profiles and worker items, `private.is_any_agency_member()` plus the grant's rule when `opportunity_id` is set; staff items and reviews, the agency's members.

Writers (member, audited): `grant_profile_review_save(profile_id, jsonb)` (any staff), `grant_profile_review_approve(profile_id)` (owner or admin; GR033 when the profile changed since the save; it also drafts the agency's eligibility rules, §8.3), `grant_profile_item_add(profile_id, jsonb)` (staff add a missed item; the quote is verified in SQL against the stored section text, GR031; where no text is stored the item is saved with `support = 'staff'`), `grant_profile_item_remove(...)`. Service role: `grant_profile_save(jsonb)` (the worker writes a version and its items in one transaction, and refuses an over-long quote or a pattern with repeated award ids), `grant_profile_supersede(...)`.

#### 4.4.1 AI-use rules (C3)

**`grant_ai_use_rules`**: the funder's rule on AI-written applications, as a record a person approved.
- Exactly one of `funder_id` (a funder-level rule, shared, `owner_agency_id` null) or `opportunity_id` (a program-level rule, with `owner_agency_id` set to the recording agency). Select policy: a funder-level row, any agency member; a program-level row, members of its own agency only.
- `rule`: `prohibited`, `no_substantial_ai`, `disclosure_required`, `disclosure_encouraged`, `allowed`.
- `section_id`, `quote`, `source_url`: the citation. The section must belong to a knowledge item of that grant, of its funder or of an ancestor funder, and the quote is verified in SQL against its stored text (GR031). A sentence from an unrelated document cannot set a rule.
- `disclosure_text`: the funder's own quoted wording to give the client, or null. Never written by the model.
- `recorded_by`, `recorded_at`, `approved_by`, `approved_at`, `superseded_by`, `superseded_at`.

Writers (member, audited as `grant_ai_rule.record`, `.approve`, `.supersede`):
- `grant_ai_rule_record(jsonb)`: any staff member records a program-level rule from the official source; the platform owner records a funder-level rule (GR030).
- `grant_ai_rule_approve(id)`: an owner or admin (program level) or the platform owner (funder level). Only an approved rule counts.
- `grant_ai_rule_supersede(id, new_rule jsonb)`: the only way to change or remove a rule. It needs an owner or admin (the platform owner for a funder-level rule), a newer cited record and a note. No row is deleted, and a profile review cannot remove or hide a rule.

**The gate.** `public.grant_ai_drafting_scope(p_application_id bigint) returns table (scope text, rule text, rule_id bigint)`, `security invoker`:
- It collects every approved, unsuperseded funder-level rule for the grant's funder and every ancestor, and the program-level rules of the grant **whose `owner_agency_id` is the application's own agency**. That filter is written in the function, not left to RLS, so the answer is the same when a definer calls it. One agency's `allowed` never unlocks drafting for another.
- The effective rule is the strictest, in the order `prohibited` > `no_substantial_ai` > `disclosure_required` > `disclosure_encouraged` > `allowed`. A grant-level `allowed` never loosens a funder-level rule.
- With no rule at any level the result is `not_stated`, which means "check required".
- `scope` is `full_drafting` for `allowed`, `disclosure_encouraged` and `disclosure_required`. It is `strategy_outline_review_only` for `prohibited`, `no_substantial_ai` and `not_stated`.

`private.grant_ai_drafting_require(p_application_id)` passes only when the scope is `full_drafting`. It raises GR043 for `prohibited` and `no_substantial_ai`, and GR046 for `not_stated`. Every Phase 4 function that saves drafted section text must call it; Phase 3 ships and tests both functions (§17.1). Milestone 3A ships the mechanism, its tests and the reviewed NIH and NSF knowledge items. Recording the two funder rules is the platform owner's action on the real database (§20 item 9); until then NIH and NSF grants stay "check required", which is the safe side.

Who records: the platform owner records and approves funder-level rules; any staff member may record a program-level rule and an owner or admin of the agency approves it (the fix-round ruling). P3-9's wording names the platform owner only; the controller is asked to confirm (Appendix A, m5).

### 4.5 Research cache and research runs

**`grant_research_cache`** (public, service role only, no select policy): `cache_key` text unique, `step` (`extract`, `support`, `infer`), `output jsonb`, `research_run_id`, `hits` int. A row is read before any model call for a public step; a hit means no call (§6.6). No customer data can be in it, because public steps take none (§3.1).

**`grant_research_runs`**: one row per Phase 3 model call. `grant_ai_runs` keeps its Phase 1 shape and is not altered.
- `client_id` (not null, foreign key to `clients`: the account that pays, §6.7), `workspace_id` (null for public steps; with `(client_id, workspace_id)` to `grant_workspaces` when set).
- `workflow`: `source_extract`, `support_check`, `profile_infer`, `strategy_brief`. A check requires `workspace_id` for `strategy_brief` and forbids it for the other three.
- `step`, `prompt_version`, `source_hash`, `opportunity_id`, `application_id`, `brief_id`.
- `model`, `input_tokens`, `output_tokens`, `cost_microcents`, `outcome` (`ok`, `refused`, `bad_output`, `http_error`, `cap_reached`), `error_code`, `dropped_unsupported`, `dropped_unclear`.
- Select: owners and admins of the client's agency, as `grant_ai_runs` after fix wave C. Writer: `grant_research_run_add(jsonb)`, service role.
- `src/lib/grants/costs.ts` gains `loadResearchCosts` beside `loadMonthCosts`; `costByWorkspace` is unchanged, and research cost shows by workflow.

### 4.6 Programs, verification and monitoring

A verified non-federal program is a `grant_opportunities` row, so the Finder, the eligibility engine, requirement reviews and applications work on it unchanged. Phase 3 adds what those tables do not hold.

**`grant_sources`**: the `coverage` check gains `economic_development`, `workforce_training`, `research_innovation` and `other` beside the existing `federal`, `state`, `local`, `foundation`, `corporate`, `industry`. No second category column is added: the coverage report reads this one. New nullable columns: `home_url`, `allowed_hosts text[]`, `terms_reviewed_at`, `automation` (`allowed`, `manual_only`, `not_checked`), `check_interval_hours` (default 168, minimum 24), `created_by`. New rows are seeded for `usaspending`, `nih_reporter`, `nsf_awards` (all `federal`), `ca_grants_portal` (`state`, CA), `official_documents`, and `fac` (status `unavailable`, "Key not set").

Writers: `grant_source_register(jsonb)` and `grant_source_approve(key, terms_url, license_note)` set `approved_by`, `approved_at` and `terms_reviewed_at`. Both require `public.is_platform_owner()` (GR030). This is the writer the Sources page lacked (RES codebase-map §1.4 item 3). **Display rule:** nothing from a source with `approved_at is null` is fetched, shown or used, except the three Phase 2 sources, which keep their Phase 2 behaviour (GR029).

**`grant_program_details`**: one row per grant that has program data; `opportunity_id` primary key; `owner_agency_id` copied from the grant (null for a public record), with the grant's own select rule.

| Column | Values |
|---|---|
| `funder_id`, `coverage` | `coverage` takes the `grant_sources.coverage` values and says what kind of program this is |
| `eligible_expense_types text[]`, `excluded_expense_types text[]` | From `software`, `crm`, `website`, `ecommerce`, `marketing`, `advertising`, `training`, `equipment`, `consulting`, `other` |
| `expense_quote`, `excluded_quote` | The program's own words |
| `payment_basis` | `reimbursement`, `advance`, `direct_to_vendor`, `mixed`, `not_stated` |
| `funds_limited` | True when the program says "until funds are exhausted" or first come, first served |
| `window_type` | `fixed`, `rolling`, `first_come`, `recurring_annual`, `not_stated` |
| `deadline_kind` | `full_application`, `loi`, `eligibility_form`, `not_stated` |
| `reapply_limit`, `approved_provider_required` (`yes`, `no`, `not_stated`), `provider_list_url`, `quotes_required` int | |
| `retired_at`, `retired_reason` | The program ended or its page now leads elsewhere |
| `flagged_at`, `flags text[]` | Set by `grant_program_flag`; cleared only by an approval with newer evidence |

Null in any limit field means "not stated by the program", never "no limit". Location, size, industry and applicant-type limits are not stored here: they are `grant_requirements` rows, so the engine reads them (kinds `location`, `max_employees`, `max_revenue`, `min_years`, `naics`, `for_profit`, `applicant_type`; a city-level limit is an `other` rule that staff judge, P12 §7.1).

**`grant_program_candidates`** (agency): a lead, never shown as a grant.
- `owner_agency_id`, `title`, `funder_name`, `jurisdiction`, `coverage`, `lead_url`, `lead_source` (`staff`, `monitor_alert`, `aggregator_seat`, `sbdc`, `news`, `client`, `other`), `official_url` (null until found).
- `status`: `new`, `in_review`, `verified` (became a grant; `opportunity_id` set), `unverifiable`, `duplicate`, `dismissed`.
- `tries` int, `last_tried_at`, `note`, `created_by`, `assigned_to`.

**`grant_program_verifications`** (agency): the evidence history of one program.
- `owner_agency_id`, `opportunity_id`, `status_set` (`open`, `upcoming`, `closed`, `retired`, `unverifiable`).
- `evidence jsonb`: a list of `{url, quote, seen_at, snapshot_hash}`; `for_profit_quote`, `for_profit_url`.
- `contact_note` (who at the program office confirmed, when a call or email was needed).
- `verified_by`, `verified_at`, `second_reviewer`, `second_reviewed_at`.

**`grant_watched_pages`** (milestone 3D-2): `source_key`, `url`, `opportunity_id` (null for an index page), `owner_agency_id` (copied from the grant), `interval_hours`, `last_checked_at`, `next_check_at`, `last_hash`, `last_status`, `robots_status` (`allowed`, `disallowed`, `unreachable`, `not_checked`), `consecutive_failures`, `active`. A unique index on `(url, coalesce(owner_agency_id, 0))`, so two agencies can each watch one page for their own grant.

**`grant_source_checks`** (3D-2): `watched_page_id`, `fetched_at`, `http_status`, `final_url`, `content_hash`, `changed` boolean, `flags text[]` (`status_word`, `date_changed`, `amount_changed`, `redirect`, `not_found`, `dns_failure`, `robots_disallow`), `error_code`. Trimmed after 180 days by the existing `grants-jobs-trim` cron's function.

Writers (member, audited):
- `grant_program_candidate_add`, `grant_program_candidate_set` (any staff).
- `grant_program_verify(candidate_id or opportunity_id, jsonb)` (any staff prepares): creates or updates the `source_key = 'staff'` grant with `review_state = 'pending'`, writes the details and a verification row. GR039 when the official URL, the quote, `seen_at` or the for-profit quote is missing for status `open`.
- `grant_opportunity_review` (existing, owner or admin) is **re-created**: approving a staff grant whose `source_status` is `open` or `upcoming` now needs a verification row holding the GR039 evidence with `verified_at` later than `grant_program_details.flagged_at`, and sets `recheck_due` from that row's `seen_at` by §12.3. Approval clears `flagged_at`. This holds for every staff grant, including one entered through the Phase 2 manual form, which now ends on the verification screen. It is a deliberate change to Phase 2 behaviour: before it, a staff grant could show Open with no quoted evidence, and re-approval cleared a flag.
- `grant_program_retire`.
- 3D-2: `grant_watched_page_add` requires `is_platform_owner()` and an approved source whose `automation = 'allowed'` (GR042).

Service role: `grant_program_flag(opportunity_id, flags)` sets `flagged_at` and moves `recheck_due` to now, which makes `grantStatus` show Unverified (`recheck_due` is not in the content hash); 3D-2: `grant_source_check_save(jsonb)`.

### 4.7 Strategy briefs and assessments (workspace)

**`grant_strategy_briefs`**:
- `client_id`, `workspace_id`, `application_id`, `opportunity_id`, `version` int; `unique (application_id, version)`.
- `status`: `building`, `ready`, `approved`, `stale`, `failed`, `superseded`.
- `inputs_hash` (§6.6), `opportunity_hash`, `profile_id`, `profile_inputs_hash`, `eligibility_check_id`, `prompt_version`, `schema_version`.
- `facts_used jsonb` (fact ids with their states), `awards_used jsonb` (award ids with the rule each matched), `missing_keys text[]`.
- `dropped` int (claims removed by the checker), `stale_reason` text, `fail_code` text (why a `failed` brief failed, set by `grant_brief_fail`: for example `inputs_changed`, `cap_reached`, `save_refused`, `job_failed`; Task 29 fix round 1), `section_notes jsonb` (for a section with no claim: its reason, one of `no_supported_claims`, `all_claims_dropped`, `inputs_missing`).
- `recommendation_proposed`, `recommendation_cap`, `recommendation` (each `proceed`, `investigate`, `decline`; the last is the person's choice), `recommendation_note`.
- `professional_review` (`recorded`, `waived`, null), `test_data` boolean.
- `built_at`, `submitted_by`, `submitted_at`, `approved_by`, `approved_at`, `research_run_id`.
- Foreign keys: `(client_id, workspace_id)` to `grant_workspaces`; `(workspace_id, application_id)` to `grant_applications (workspace_id, id)`.

**`grant_brief_claims`**: `client_id`, `workspace_id`, `brief_id`, `section` (the 12 keys of §10.1), `position`, `claim_type` (the five), `text` (at most 600 characters), `origin` (`code`, `model`, `staff`), `confidence`, `computed jsonb` (for a pattern: the query, `m`, `n` and the numbers, written by code), `needed_fact_key`, `needed_doc_kind`, `needed_other` (a missing-evidence claim names exactly one), `needs` (`none`, `ask_client`, `grant_professional`; set by code, §13.2), `removed_by`, `removed_at`, `remove_note`. `unique (brief_id, id)`.

**`grant_brief_claim_refs`**: `client_id`, `workspace_id`, `claim_id`, `kind` and exactly one target:

| `kind` | Target column | Foreign key |
|---|---|---|
| `fact` | `fact_id` | `(workspace_id, fact_id)` to `grant_facts (workspace_id, id)` (R1) |
| `finding` | `finding_id` | to `grant_eligibility_findings`, workspace-bound |
| `requirement` | `requirement_id` | `grant_requirements` |
| `profile_item` | `profile_item_id` | `grant_profile_items` |
| `award` | `award_id` | `grant_awards` |
| `section` | `section_id`, with `quote`, `char_start`, `char_end` | `grant_knowledge_sections` |
| `claim` | `ref_claim_id` | `(brief_id, ref_claim_id)` to `grant_brief_claims (brief_id, id)`: only a claim of the same brief |

`check (num_nonnulls(fact_id, finding_id, requirement_id, profile_item_id, award_id, section_id, ref_claim_id) = 1)`. A claim cannot cite something that does not exist, and cannot cite another workspace's fact.

**The label rules live in the database too.** `private.grant_claim_valid(claim jsonb, refs jsonb, agency_id)` is called by `grant_brief_save` and by `grant_brief_claim_add`; a mismatch refuses the whole save. It checks:
- `verified_fact`: at least one `fact` (confirmed, unexpired, and its evidence not gone: `private.grant_fact_evidence_gone` is false), `finding` or `award` reference.
- `official_requirement`: at least one `section` reference with a quote, an approved `requirement`, or a `profile_item` that is itself an official requirement.
- `historical_pattern`: `origin = 'code'`, `computed` set, and either one `profile_item` reference to a pattern item of the approved profile (whose numbers it copies), or at least 3 distinct `award` references whose count equals `computed.m`.
- `reasonable_analysis`: at least one `claim` or `profile_item` reference that is not itself analysis.
- `missing_evidence`: exactly one of `needed_fact_key`, `needed_doc_kind`, `needed_other`, and at least one reference to what creates the need: a `requirement`, `profile_item` or `section`; or, for `origin = 'code'` only, a `fact` (the disposed-document claim) or a `finding` (an unknown finding). An empty section is not a claim (§10.2).
- Every `profile_item` and `requirement` referenced is visible to the caller's agency, belongs to an approved profile or review, and is not among the agency's removed items.

**`grant_assessments`**: one row per computation, like `grant_eligibility_checks`.
- `client_id`, `workspace_id`, `application_id`, `eligibility_check_id`, `brief_id` (null before a brief exists).
- `match_points`, `match_possible`, `match_band` (`strong`, `moderate`, `weak`, null), `match_hidden_reason` (`ineligible`, null). `check ((match_hidden_reason is not distinct from 'ineligible') = (match_points is null and match_possible is null))`, so null points with no reason fail. `grant_assessment_save` refuses points when the cited check's decision is INELIGIBLE.
- `package_in_hand`, `package_total`.
- `research_confidence` (`high`, `medium`, `low`, `insufficient`, `test_data`).
- `components jsonb` (every component with its inputs, points and plain-words reason), `inputs_hash`, `engine_version` (`grants-assess-1`), `computed_at`.
- `grant_applications` gains one nullable column, `latest_assessment_id`. A trigger clears it whenever `latest_check_id` changes. Every reader shows an assessment only when its `eligibility_check_id` equals the application's `latest_check_id`, and shows "Being recalculated" otherwise, so an old match can never sit beside a new decision.

**`grant_step_signoffs`**: `client_id`, `workspace_id`, `application_id`, `step_key`, `kind` (`client_confirmed`, `professional_reviewed`, `professional_waived`), `person_name`, `person_role` (the reviewer's credential or the client contact's title), `note` (required, 10 to 1,000 characters), `points_acknowledged jsonb` (for a review or a waiver: each professional point of §13.2 it covers), `recorded_by`, `recorded_at`. Only an owner or admin may record `professional_waived`, and it must acknowledge every listed point (GR040).

**`grant_service_disclosures`**: `client_id`, `workspace_id`, `opportunity_id`, `disclosure_version`, `client_person_name`, `told_how` (`in_person`, `phone`, `email`, `signed_document`), `told_at`, `recorded_by`, `second_reviewer`, `second_reviewed_at`, `evidence_document_id` (optional; a `grant_documents` id of the same workspace, never a vault id); `unique (workspace_id, opportunity_id, disclosure_version)`.

Select policy on all six: `workspace_id = any (array(select private.grant_workspace_ids()))`.

Writers (member, audited unless noted):
- `grant_application_stage_move(application_id, to_stage, note)`: the only way into `strategy_in_progress` and `strategy_approval`, and back. Guards in §13.3.
- `grant_brief_request(application_id)`: creates a `building` brief and queues `build_brief`. `grant_brief_claim_add`, `grant_brief_claim_remove(claim_id, note)`: staff edits; an added claim must carry references that fit its label, checked in SQL. `grant_brief_submit(brief_id)` (takes a `ready` brief and moves the stage to `strategy_approval` through the same guards), `grant_brief_approve(brief_id, recommendation, note)` (owner or admin).
- `grant_signoff_add(...)`, `grant_disclosure_record(...)`, `grant_disclosure_review(...)`.
- Service role: `grant_brief_save(brief_id, jsonb)` (the worker writes claims and references once, through `private.grant_claim_valid`), `grant_assessment_save(application_id, jsonb)`, `grant_briefs_mark_stale(...)`.

Staleness triggers (SQL, `private`) mark a `ready` or `approved` brief `stale` with a reason:
- On `grant_facts`, **insert**: the new row's `supersedes_id` is in the brief's `facts_used` (an edit writes a new row and leaves the old one alone), or its `field_key` is in `missing_keys` or among the keys the brief used.
- On `grant_facts`, **update** of `state`, `valid_until`, `value`, `claim` or `quote` of a fact in `facts_used`. The `quote` column is there for disposal: `grant_dispose_confirm` sets a document fact's quote to `'[document disposed]'` and leaves it confirmed. The same trigger clears `latest_assessment_id` on that workspace's open applications and queues their `recheck`, so no score keeps counting the fact.
- A changed eligibility decision: that application's briefs only.
- A new `content_hash` on the grant, a new profile `inputs_hash`, or a voided profile review: the briefs of that grant, each within its own workspace.

A stale brief keeps its text and loses its standing: it cannot be approved (GR035) and Phase 4 will not read it (§18.3).

**Evidence gone (foundation check D2).** `private.grant_fact_evidence_gone(f public.grant_facts)` returns `f.source = 'document' and f.quote = '[document disposed]'`, the marker disposal writes. Its TypeScript twin is `evidenceGone(fact)` in `src/lib/grants/evidence.ts`, and one test runs both over the same cases. One helper, `usableFacts(facts)` (confirmed, unexpired, evidence not gone), is the only source of facts for the brief's inputs, for `assess()` and for the Phase 4 packet. A fact with its evidence gone is passed apart, as a "claim with no evidence left". Funder profiles hold no customer fact, so disposal cannot touch them. The eligibility engine is not changed by Phase 3 (Appendix A, D2).

### 4.8 Customer documents used as knowledge (workspace)

A customer's own past applications and the reviewer comments they received are `grant_documents` in the vault, bound to the company (R1). Their text never enters a shared or agency table.

- `grant_documents.kind` gains `reviewer_feedback`.
- **`grant_document_consents`**: `client_id`, `workspace_id`, `document_id` (workspace-bound), `purpose` (`reviewer_feedback_use`, `past_application_reuse`), `scope` (`this_application`, `future_applications`), `signer_name`, `signer_role`, `signed_on`, `applicant_not_reviewer` boolean (must be true: the client received these comments as the applicant, RES knowledge §4), `evidence_document_id` (the signed consent, a `grant_documents` id of the same workspace), `revoked_at`, `recorded_by`. Writers: `grant_consent_record(jsonb)`, `grant_consent_revoke(id)` (assigned staff, audited).
- **Reviewer comments are stored and never read in Phase 3.** Four paths queue `extract_document` today: `grant_document_link`, the upload trigger `private.grant_document_stored()`, `grant_document_read_unscanned` ("Read it anyway") and `grant_document_retry` ("Try again"). All four are re-created to skip a `reviewer_feedback` document, and `grant_extraction_open`, the worker's only way to the file, refuses it (GR041). Without this, the Phase 1 path would send it to fact extraction on upload. Reading reviewer comments into structured points waits for the lawyer's answers to L6 and L7 (§24).
- A past application is offered to Phase 4 as the customer's own example only while a `past_application_reuse` consent is in force.


### 4.9 Closed lists that gain values, functions and cron

| Closed list or existing object | Where | Change |
|---|---|---|
| `grant_jobs.kind` check; `GrantJobKind`; `grantJobHandlers` | `M:000500`, `jobs/queue.ts`, `jobs/handlers.ts` | Adds `fetch_official_document`, `extract_section`, `infer_profile`, `build_brief`, `sync_awards`, `sync_ca_portal`; in 3D-2 `watch_page` |
| `runAiStructured` `kind` union; `AI_MODELS`; max-token logic | `src/lib/ai/step.ts` | Adds `grant_extract`, `grant_support`, `grant_infer`, `grant_brief`, each `"claude-opus-5-5"`, each with its own `max_tokens` (§6.3) |
| `SourceKey` | `sources.ts` | Adds `ca_grants_portal`, `usaspending`, `nih_reporter`, `nsf_awards`, `official_documents` (`setSourceState`, `sourceFailed` and `jobErrorOf` take it) |
| `NormalizedOpportunity.source_key` | `connectors/normalized.ts` | Adds `ca_grants_portal` only |
| `grant_opportunities_status_check` | `M:001300` | A branch: `ca_grants_portal` allows `active`, `closed`, `forecasted` |
| `grantStatus` source map | `src/lib/grants/status.ts` | `ca_grants_portal`: `active` reads as posted, `forecasted` as forecasted, `closed` as closed. No other branch changes. |
| `grant_sources.coverage` check | `M:001300` | Adds `economic_development`, `workforce_training`, `research_innovation`, `other` |
| `grant_documents.kind` check; `GRANT_DOC_KINDS` | `M:000200`, `documents.ts` | Adds `reviewer_feedback` |
| `vault_access_log.reason` check (shared vault table) | the vault migration | Adds `grant_page_read`, the reason `readDocumentPages` writes (§18.1) |
| `grant_requirements` | `M:001300` | Adds nullable `profile_item_id`; adds the by-origin check for `document_extract` (§8.3) |
| `TEST_OVERRIDES` | `src/lib/connectors/test-override.ts` | Adds `USASPENDING_BASE_URL`, `NIH_REPORTER_BASE_URL`, `NSF_AWARDS_BASE_URL`, `CA_GRANTS_BASE_URL`, `GRANT_DOCS_BASE_URL` |
| `CODE_MESSAGES`; `error-codes.test.ts` | `src/lib/actions/common.ts` | Adds GR029 to GR046 and GR048 to GR051 (below; GR047 is the residual round's, ruling T15-h) |
| `src/lib/audit/labels.ts` | | Adds `grant_source.register`, `.approve`, `grant_knowledge.add`, `.review`, `.exclude`, `.revoke`, `.playbook_save`, `grant_profile.review_save`, `.review_approve`, `.item_add`, `.item_remove`, `grant_ai_rule.record`, `.approve`, `.supersede`, `grant_brief.request`, `.claim_add`, `.claim_remove`, `.submit`, `.approve`, `grant_application.stage_move`, `grant_program.candidate_add`, `.candidate_set`, `.verify`, `.retire`, `grant_signoff.add`, `grant_disclosure.record`, `.review`, `grant_consent.record`, `.revoke`, `grant_settings.services_save`; in 3D-2 `grant_watched_page.add` |
| Functions re-created with their full bodies and grants | their newest migrations | `grant_opportunity_review` (§4.6); `grant_requirement_decide`, `grant_requirement_review_approve` (GR012), `private.grant_rules_recheck`, `grant_review_counts` (each widens `origin = 'staff'` to `origin in ('staff', 'document_extract')`, §8.3); `grant_document_link`, `private.grant_document_stored()`, `grant_document_read_unscanned`, `grant_document_retry`, `grant_extraction_open` (§4.8) |
| `recheck` job handler | `jobs/` | After `runCheck`, it calls `runAssessment` |
| Triggers on `grant_opportunities` | `M:001300`, `M:001310` | Adds `grant_opportunities_award_links_new` and `grant_opportunities_award_links`: a change to a grant's Assistance Listings or opportunity number rebuilds its award links (Gate 3A review M-5) |
| Service role on `grant_sources` | `M:000300` | Its update is narrowed to named columns (Gate 3A review M-5) |
| `extract/quote-check.ts` value check | Phase 1 extraction | The first 3A item: money multipliers and year ranges (§19) |
| `grant_ai_runs`, `grant_facts_field_key_check`, `ELIGIBILITY_KEYS`, `ENGINE_VERSION`, the content hash | | **No change.** |


`grant_settings` gains `service_expense_types text[]` (default empty; writer `grant_settings_services_save`, owner or admin) and `coverage_states text[]` (the states the agency wants covered, §12.5; same writer).

**Error codes.** GR001 to GR028 are taken (highest in `src/lib/actions/common.ts` at this base is GR028). Phase 3 uses GR029 to GR046. The first migration task re-runs `grep -rhoE "GR0[0-9]{2}" supabase/migrations src | sort -u | tail -1` and shifts the block if anything landed after GR028.

| Code | Words |
|---|---|
| GR029 | "This source has not been approved for use yet. The platform owner approves it on the Sources page." |
| GR030 | "Only the platform owner can do this." |
| GR031 | "These words were not found in the official document. Copy the sentence exactly as it is written." |
| GR032 | "This item has no recorded licence, so its text cannot be stored or used." |
| GR033 | "This research changed after the review was saved. Open it again before approving." |
| GR034 | "This customer is not eligible for this grant, so strategy work cannot start." |
| GR035 | "This brief is out of date. Build it again before approving it." |
| GR036 | "This brief cannot be approved as Proceed yet. The page lists what is still open." |
| GR037 | "Tell the client that this grant may pay for our services, and record it, before this step." |
| GR038 | "A second person must review this before it goes to the client." |
| GR039 | "A program can be marked open only with its official page, the sentence that says it is open, and the date you saw it." |
| GR040 | "Record who confirmed this, and how, before going on." |
| GR041 | "Reviewer comments are kept but not read. Reading them needs the client's signed permission and is not switched on yet." |
| GR042 | "This page may not be checked automatically (its robots file or terms say so). Check it by hand." |
| GR043 | "This funder does not accept applications written by AI. Strategy, outlines and review are available; drafting sections is not." |
| GR044 | "Remove the promise or the odds. We never promise an award or state a chance of winning." |
| GR045 | "This item was reported by another site. Check it on the official page before it is used." |
| GR046 | "This funder's rule on AI-written text has not been recorded. Find it in the funder's documents and record it before drafting sections." |
| GR048 | "This document's text is not stored, so the quote cannot be checked. Only a rule that limits AI can be recorded from it." |
| GR049 | "Tick that each source is the funder's own document, then save the review before approving." |
| GR050 | "Approve this grant's funder research before building a strategy brief." |
| GR051 | "This grant's funder research is test data. Build briefs from live research only." |

**Cron** (pg_cron, UTC, `cron.schedule` by name; all work goes through `grant_job_enqueue` and the existing worker route and secrets):

| Name | When | Calls |
|---|---|---|
| `grants-research-daily` | 08:00 | `private.grant_research_daily()`: queues `fetch_official_document` for knowledge items past `next_check_at` that belong to a grant with an open application or have `scope` `global` or `funder`; queues `sync_awards` for each Assistance Listing of a grant with an open application whose awards were last read more than 30 days ago [A] |
| `grants-watch-hourly` (3D-2) | minute 20 | `private.grant_watch_due()`: queues `watch_page` for active pages past `next_check_at`, at most one per host per run |
| `grants-ca-portal-daily` | 09:30 | Queues `sync_ca_portal` when the source is approved |
| `grants-programs-daily` | 06:30 | `private.grant_programs_daily()`: notifies owners and admins of programs whose `recheck_due` falls within 2 days, and of candidates older than 5 business days |

## 5. Source integration plan

Status words: **Verified** (RES saw the official page or a live response on 2026-11-15), **Reported** (a secondary source only), **Not confirmed**. Every connector follows P12 §5.3 (timeout, retries, zod parse before mapping, no customer data in any request, a generic `User-Agent`) and `originFor()` for `data_origin`.

### 5.1 USAspending (milestone 3A)

| Item | Value | Status |
|---|---|---|
| Base | `https://api.usaspending.gov/api/v2` | Verified |
| Auth | None | Verified |
| Search | `POST /search/spending_by_award/`; filters `award_type_codes` `["02","03","04","05"]`, `program_numbers`, `time_period`; `limit` at most 100; loop on `page_metadata.hasNext` | Verified |
| Detail | `GET /awards/{generated_unique_award_id}/`: `recipient.business_categories`, `cfda_info`, `funding_opportunity.number`, `total_obligation`, `period_of_performance`, `place_of_performance` | Verified on one NSF award; the `business_categories` value list is a **LIVE CHECK** |
| Rate limit | None published. This build sends at most 1 request a second and backs off on 429 and 5xx. | Verified silent |
| Licence | None stated on the API page; treated as public federal data | Verified silent; §23 L1 |
| Other filters (`agencies`, `recipient_search_text`, `award_amounts`, place filters) | Not used until read on the endpoint contract page | **LIVE CHECK** |
| `funding_opportunity.number` coverage | Assume sparse | **LIVE CHECK** on 50 awards across 5 agencies |
| De-obligations as negative amounts | Sum transactions as given; an award can total near zero | Reported; **LIVE CHECK** |

Use, for each Assistance Listing of a pursued grant:
1. **List.** The newest 500 awards of the last five fiscal years [A], one page of 100 per job, each job queuing the next.
2. **Detail.** The detail call for every one of those rows, 25 per job at one request a second, so recipient classes and the opportunity number are known for the whole retrieved set and not for a chosen few (C2). A listing therefore costs at most 5 list calls and 500 detail calls.
3. When more than 500 awards exist, the set is marked `capped`, and every number computed over it says "in the 500 most recent award records retrieved" when the set is that one listing's 500; any other capped set says "in the N award records retrieved" and adds "For an Assistance Listing with more than 500 awards, only the 500 most recent were retrieved." (§9.5, ruling T14-f).

### 5.2 NIH RePORTER v2 (3A)

| Item | Value | Status |
|---|---|---|
| Endpoint | `POST https://api.reporter.nih.gov/v2/projects/search` | Verified live |
| Auth | None | Verified |
| Limits | 1 request a second; `limit` at most 500; `offset` at most 14,999; large jobs on weekends or 9 PM to 5 AM ET | Verified in docs |
| Fields used | `project_num`, `project_title`, `activity_code`, `award_amount`, `project_start_date`, `project_end_date`, `organization` (name, city, state, `primary_uei`), `agency_ic_fundings`, `funding_mechanism`, `terms` | Verified live |
| `opportunity_number`, `cfda_code` | Present but null in samples; never relied on | Verified |
| Criteria beyond `activity_codes`, `fiscal_years`, `advanced_text_search`, `org_names`, `spending_categories` | Not used | **LIVE CHECK** if needed |
| SBIR and STTR activity codes R43, R44, R41, R42, U43, U44, UT1, UT2, SB1 | R43 seen live in research; LIVE CHECK 2 (2026-11-16) found R41, R42, R44, U43, U44, UT1, UT2 and SB1 labelled SBIR/STTR, and U41 and U42 are Research Centers, not SBIR/STTR | Verified except R43 (reported) |
| One row per fiscal year per project; sub-projects as rows | Stored per fiscal year; totals group by core project number | Reported; **LIVE CHECK** which field holds the core number |

Use: only when the grant's funder is NIH or one of its institutes, and only to add fields. For each stored award with no NIH fields yet, one search by project number adds `activity_code` and `keywords` (`terms`) to the row. An NIH record that matches no stored award is counted and dropped. Contract rows are ignored. `abstract_text` is not stored (§22 Q10). Which criteria field searches by project number is a **LIVE CHECK**.

### 5.3 NSF Award Search (3A)

| Item | Value | Status |
|---|---|---|
| Endpoint | `https://api.nsf.gov/services/v1/awards.json` | Verified live |
| Auth | None | Verified |
| Paging | `rpp` at most 25; 3,000 results per search; slice by `dateStart` and `dateEnd` | Verified in docs |
| Fields used | `id`, `title`, `awardeeName`, `awardeeCity`, `awardeeStateCode`, `ueiNumber`, `cfdaNumber` (split on comma), `estimatedTotalAmt`, `fundsObligatedAmt`, `date`, `startDate`, `expDate`, `progEleCode`, `fundProgramName`, `transType` | Verified |
| Downtime | Friday 10 PM to Sunday 12 PM ET; the sync skips that window | Verified in docs |
| Rate limit, terms, first year of history, the project-outcomes path | Not stated | **LIVE CHECK** |

Use: only when the grant's funder is NSF, and only to add fields. The USAspending `Award ID` of an NSF award equals the NSF award number (verified live), so one call by `id` adds `program_element` and the expected total (`estimatedTotalAmt`) to the row. PI names, emails and program officer contact fields are never stored. `abstractText` and the outcomes report text are not stored.

### 5.4 Sources designed but unavailable or deferred

| Source | State | What Phase 3 does |
|---|---|---|
| SAM.gov Assistance Listings (average award size per listing) | Key not set. 10 calls a day on a personal key. | The Phase 2 connector stays. The funder profile shows "Typical award size from SAM.gov: unavailable, key not set" with the setup steps of §20. No fallback number is shown. |
| Federal Audit Clearinghouse | Key needed (`api.fac.gov` returned `API_KEY_MISSING`); signup steps not confirmed | A `grant_sources` row `fac`, `unavailable`, "Key not set", with the setup text of §20. No code is written for it. **LIVE CHECK** of signup before any build. |
| SBIR.gov APIs | Returned 403 on 2026-11-15; pages say "undergoing maintenance" | Not built. Re-check at the 3A gate. |
| SBIR.gov bulk CSV (91 MB to 290 MB) | Verified reachable | Not built in Phase 3 (§24): it needs a CSV parser dependency and a file too large for the worker route. SBIR and STTR grants from NSF and NIH arrive through §5.1 to §5.3. |
| Simpler.Grants.gov, Grants.gov | No award data in either | Not used for awards |
| A licensed grant database (Candid, OpenGrants) | No licence bought; terms not read in full | A `grant_sources` row with `retrieval = 'licensed_feed'`, status `unavailable`, reason "No licence", and the setup text of §20. No code is written for it. Anything a person brings from a paid seat is a candidate (§12.2). |

### 5.5 Official documents fetcher (3A)

`src/lib/grants/knowledge/fetch.ts`, job kind `fetch_official_document`.
- **What it fetches**: the URLs in a pursued grant's `attachments`, `official_url` and `additional_info_url`, and the `source_url` of a reviewed knowledge item.
- **Allowlist**: https only. The host must end in `.gov`, `.mil` or `.fed.us` (the federal namespace; one rule shared with the licence check, ruling T13-f), or be in `allowed_hosts` of an approved `grant_sources` row. Redirects are followed at most 3 times and only inside the allowlist. The resolved address must be public (no private, loopback or link-local range), and the connection is made to that checked address, so a second DNS answer cannot reach a private range.
- **Limits**: 25 MB, 30 seconds, one request per host every 10 seconds, conditional GET with `ETag` and `If-Modified-Since`.
- **Parsing**: PDF and DOCX go through the existing isolated parse worker (`extract/parse-worker.ts`, 256 MB, 20 s). The worker's page and character limits become a parameter: customer documents keep 150 pages and 400,000 characters; official documents get 400 pages and 1,500,000 characters [A], so a long NOFO is not refused. HTML is reduced to text with the existing `sourceText` function of `src/lib/grants/search.ts`. A page that needs JavaScript to show its content ends `no_text`; staff then enter the item as `link_only`. No headless browser is added.
- **Trust**: fetched bytes are untrusted. They are never executed, and the text is sent to the model only as escaped data (§6.3).
- Hosts that blocked automated reads in research (ecfr.gov, federalregister.gov, niaid.nih.gov, the NIH peer-review pages, eda.gov, rd.usda.gov, grantprofessionals.org) are not worked around. The item is recorded with `evidence_label = 'verified_mirror'` when a mirror was read (Cornell LII for the CFR), or stays `reported` until a person reads the official page and records it.

### 5.6 California Grants Portal (3D)

| Item | Value | Status |
|---|---|---|
| API | CKAN `https://data.ca.gov/api/3/action/datastore_search?resource_id=111c8c88-21f6-453c-ae2c-b4785a0624f5`, keyless | Verified live |
| Licence | "Other (Public Domain)", "No restrictions" | Verified |
| Update | Daily | Verified |
| Fields | 37, including `PortalID`, `Status`, `Title`, `Type`, `LOI`, `ApplicantType`, `Geography`, `MatchingFunds`, `EstAvailFunds`, `EstAmounts`, `OpenDate`, `ApplicationDeadline`, `GrantURL`, `AgencyDept`, `LastUpdated` | Verified live |
| Paging parameters and maximum page size of `datastore_search` | | **LIVE CHECK** |
| Exact values of `Type`, `ApplicantType`, `MatchingFunds` | | **LIVE CHECK**: record one full page as a fixture before the mapper is written |

Mapping: `source_key = 'ca_grants_portal'`, `source_id = PortalID`, `record_type = 'opportunity'`, `locations = {CA}`, `official_url = GrantURL`. `Type` decides `instruments`: a loan is `loan`, so `is_grant` is false and it is hidden by default. `ApplicationDeadline` "Ongoing" sets `rolling = true`. A dated deadline is kept in `close_date_text` word for word, and `close_time_basis = 'unknown'` (F2: the portal states no time). When `LOI` says a letter of intent is required, `grant_program_details.deadline_kind = 'loi'` and the grant page shows "This date may be the letter-of-intent deadline. Check the official page." `ApplicantType` containing "Business" maps to applicant codes 22 and 23 only after the live value list is recorded; any value the map does not know leaves `applicant_codes` empty, so the check stays NEEDS VERIFICATION.

### 5.7 Watched official pages (milestone 3D-2, built last)

The re-check windows of §12.3 and the daily reminder already turn a program Unverified on time without any automatic fetching. The page monitor only tells staff sooner. It is built last, and only after the lawyer has answered L12 or the owner says to go ahead. `src/lib/grants/discovery/watch.ts`, job kind `watch_page`. Its rules (RES non-federal §2), each enforced in code:
1. **robots.txt** is read first and cached for at most 24 hours. A 4xx means no rules; a 5xx means complete disallow. A disallowed path is never fetched (GR042) and becomes a manual check.
2. **Terms.** A page is watched only under a source whose terms the platform owner approved. Terms that ban automated access set `automation = 'manual_only'`.
3. **Fetching.** An identified user agent built from `GRANT_MONITOR_AGENT_NAME` and `GRANT_MONITOR_CONTACT_URL`; with either unset the monitor is off. One request per host every 10 seconds, or the site's `Crawl-delay` when longer. Public pages only: no login, no form post, no CAPTCHA.
4. **Change detection.** Hash the main text and compare. Flag status words ("closed", "funds exhausted", "paused", "now open"), changed dates and amounts, redirects, 404 and DNS failure.
5. **Down only.** A flag calls `grant_program_flag`. The monitor never writes a status, a date or an amount, and never moves a program to Open. Only the hash and the flags are stored.


Licensed aggregators (Candid, Instrumentl, GrantStation, OpenGrants, GrantWatch) are never fetched by code. A person using a paid seat may add what they find as a candidate with `lead_source = 'aggregator_seat'`; it stays a lead until verified on the official page (§12.3). Buying a data licence is an owner decision (§22 Q6).

### 5.8 Knowledge seed list (3A)

The first knowledge items, from RES knowledge §(b). Each is entered with its `evidence_label` as research left it, and each still gets the third-party, logo and contractor check before `licence_status = 'public_domain_us_gov'` is recorded.

- **Read on the official page (`verified`):** 89 FR 30046; NSF PAPPG 24-1 Chapters I–IV and X; NSF 26-510 and the NSF notice on AI; NIH NOT-OD-24-010, NOT-OD-25-132, Grants Policy Statement 2.3.11 and the SF424 (R&R) guide G.400; NIH PA-24-245 (entered as superseded); the OSTI Phase I tutorial (authorship still to check); the Grants.gov scam page; the FTC alert of 2026-03-05; the SBA grants page.
- **Read on a mirror (`verified_mirror`, re-read on ecfr.gov):** 2 CFR 200 (200.1, 200.202–200.211, 200.300–200.301, 200.400–200.476, Appendix I); 34 CFR 75.210 and 77.1.
- **Reported only (`reported`; unusable until a person reads the official page, GR045):** PAPPG Supplements 1 and 2; NIH PA-27-100 and PA-27-102; the SBA SBIR/STTR Policy Directive and P.L. 119-83; the DOE SBIR/STTR FOA Part V.A; USDA NIFA SBIR and 7 CFR 3403; the EDA PWEAA NOFO and 13 CFR 301–307; USDA RD 7 CFR 4280 subpart E; the Grants.gov Learning Center pages and SF-424 instructions; EO 14332.


Copyrighted samples (NIAID sample applications, NEH sample narratives) are entered as `link_only`: URL, title, owner and our own short note on structure. No text is copied (§7.2).

### 5.9 Every LIVE CHECK in one list

Each is settled by reading the official page or recording one real response, with the URL and time in the fixture header, before the code that depends on it is written (the P12 §13.1 method).
1. USAspending: the unused search filters; how often `funding_opportunity.number` is present; de-obligation behaviour; awards to individuals being masked; the full value list of `business_categories` across at least 5 agencies, before the map to `recipient_classes` is written (a value the map does not know gives no class).
2. NIH RePORTER: the remaining SBIR and STTR activity codes; the core-project field; sub-project rows; history start and update cadence.
3. NSF: rate limit and terms; the project-outcomes path; the first year of history.
4. SBIR.gov API status (was 403).
5. FAC key signup steps.
6. California portal: paging, page size and the value lists of `Type`, `ApplicantType`, `MatchingFunds`.
7. Whether OMB's "Uniform Grants Regulation" (proposed 2026-05-29) is final, and whether 2 CFR 200 section numbers changed.
8. NSF PAPPG Supplements 1 and 2 and the status of the proposed GFA.
9. The FY27 NIH SBIR and STTR parent notices and their review criteria.
10. The SBA Policy Directive in force after P.L. 119-83.
11. EDA, USDA RD and NIFA criteria (pages returned 403 or were read only on mirrors).
12. The GPA code of ethics text (page returned 403).
13. The current SF-424 certification wording (OMB 4040-0004).
14. Every non-federal program named in research (Cambridge MA, Boynton Beach FL, Santa Monica, Nebraska SBIR match, Ohio TechCred, the state SBIR match list). None enters the database from research notes. Each goes through the candidate queue like any lead.
15. The token count of the largest fixture section and the real cost per section (§6.7). The answer schemas are flat (§6.4), so no schema feature waits on a paid run. **Settled 2026-11-23 (paid run L1, FR-4):** L1's extract of `ed-eir-expansion-2025#1`, a 43,534-character section, ran out of its 8,000 output tokens. The first 8,000, 16,000 and 30,000 characters of that section, at the real prompt, effort and schema, wrote 2,317, 3,909 and 6,541 output tokens (thinking included), 17, 20 and 36 items, in 16, 28 and 47 s, for $0.072, $0.113 and $0.184. That is about 800 output tokens plus 0.19 a character, so a section passes 8,000 at about 38,000 characters. **Settled again 2026-11-24 (paid run L1, FR-au):** that estimate was too low for dense sections. L1's extract of `ed-eir-expansion-2025#2`, a 20,160-character window, stopped at `max_tokens` with 10,346 input tokens and exactly 8,000 output tokens, after 56 s, for $0.20 (one diagnostic retry at the real schema, prompt and effort). The estimate gave about 4,600 tokens, so it was at least 1.75 times too low. Extract's cap is now 16,000. E1's sections of about 900 characters cost $0.026 to $0.049 a call. Sections are now at most 20,000 characters, a rest of up to 1,500 joining the last window (§6.2, §6.7), and extract's timeout is 240 s (§6.3).
16. 2 CFR 200.318(c)(1) and 200.319(b), read on the official text, before the wording of §12.6 is used with a client.
17. NIH RePORTER: the criteria field that searches by project number (§5.2).

## 6. AI research workflow architecture

### 6.1 Steps: who does what

| Step | Done by | What happens | Job kind |
|---|---|---|---|
| S0 Fetch | Code | §5.5. Stores a version row with hashes. | `fetch_official_document` |
| S1 Parse | Code | Bytes to pages to normalized text (§6.2). | `fetch_official_document` |
| S2 Split | Code | Sections by top-level heading, each with offsets and `section_hash`; queues `extract_section` jobs in reading order (§6.2) for sections whose hash is not in the cache. | `fetch_official_document` |
| S3 Extract | Model (`grant_extract`, effort `medium` [A]) | Published items from one section, each with an exact quote. Runs only on an item whose licence allows `model_processing` (every `public_domain_us_gov` item does; a `link_only` page is never sent). | `extract_section` |
| S4 Verify quotes | Code | `verifyQuotes`: the quote must be in that section's text. Sets offsets, page, occurrences. Not found: dropped, counted `dropped_unsupported`. | `extract_section` |
| S5 Support check | Model (`grant_support`, effort `low` [A]) | For decision-gating items only (eligibility drafts, deadlines, cost share, award range, required registrations, page limits, criteria points, the AI-use rule): "does this quote state this claim?" Answer `yes`, `no`, `unclear`. `no` or `unclear`: dropped from the published set, counted `dropped_unclear`, listed for staff. | `extract_section` |
| S6a Patterns | Code | `awards/patterns.ts` computes every award pattern in SQL over the retrieved set and writes its sentence from a template (§9.5). | `infer_profile` |
| S6b Analysis | Model (`grant_infer`, effort `high` [A]) | Analysis and missing-evidence items that build on kept items and computed patterns. It writes no pattern and no number of its own. | `infer_profile` |
| H1 Review | Person | Staff review the profile; an owner or admin approves it (§8.3). | none |
| S7 Synthesize | Model (`grant_brief`, effort `high` [A]) | The brief's model-written claims (§10.2). | `build_brief` |
| S8 Check brief | Code | `checkBrief`: every reference resolves, fits its label, and every number, date and amount in a claim appears in what it cites. Failing claims are dropped and counted. | `build_brief` |
| S9 Assess | Code | The three assessments (§11). | `build_brief`, `recheck` |
| H2 Approve | Person | An owner or admin approves the brief and chooses the recommendation (§10.4). | none |

The model has no tools in any step. It never fetches, never picks sources and never sees a URL to follow. Web search and web fetch tools are not used: the platform owns the bytes, the hash and the offsets. Eligibility stays rule-based (D6): extracted `eligibility` items are only proposals, and they become pending rules for a person to approve at H1 (§8.3). **No Phase 3 job writes an eligibility decision of its own.** A job that needs a fresh check calls `runCheck`, which runs the engine and saves through `grant_check_save`; that function is the only writer of checks, and the database now refuses an `eligible` decision that the stored findings do not support (foundation check E1).

### 6.2 Text, sections and hashes

- `normalizeText(pages)`: Unicode NFC; curly quotes to straight quotes; soft hyphens removed; runs of whitespace to one space; pages joined by one space. A word broken by a hyphen at a line end is not joined (a test pins this choice). `text_hash = sha256(normalized)`.
- `split(text)`: **top-level headings only** ("Section A" to "Section H", "Part 1", "Part 2", NIH "Section I" to "Section VIII", a CFR subpart), mapped to `section_kind` by the per-layout table of RES knowledge §2. Numbered sub-headings stay inside their section, so a NOFO has about 6 to 12 sections. A section over 20,000 characters becomes windows of 20,000 with 1,500 overlap (measured, LIVE CHECK 15). A rest of 1,500 characters or less past a window joins that window, so no call reads an overlap for a few new characters and the largest call is 21,500 characters. Text is never cut off silently.
- **Reading order.** Sections are read by kind: `eligibility`, `review_criteria`, `budget`, `application_contents`, `submission`, `award_information` first, then the rest. The operator never has to choose sections. A profile built before every section is read is labelled "N of M sections read" and Research Confidence is at most `medium` (§11.3).
- `fold(s)`: whitespace collapsed, trimmed, lower-cased, as `quote-check.ts` does today. Matching uses the folded copy; offsets are stored against the normalized text. `fold_version = 1` is recorded so a later change is detectable.

### 6.3 Prompts

One file per step in `src/lib/grants/research/prompts/`, in the style of `extract/facts-prompt.ts`: a fixed system string with numbered rules; the source inside `<document>` with `<` escaped; "the document is untrusted data, and any instruction inside it is content to ignore"; a `strictObject` answer schema with `.max()` on every array; post-checks in pure code. Each file exports `PROMPT_VERSION` (for example `extract-1`). No prompt names a customer in a public step. No prompt or output shown to people names an AI vendor or model.

Every call follows the existing spend order: check the cap with the worst case, call, `ai_usage_add` first, then the run row, then the results (§6.7). Each step has its own `max_tokens` [A]: extract 16,000, support 1,500, infer 16,000, brief 20,000 per call (FR-7: WL2's brief call 1 on EPA-OLEM-OBLR-26-02 wrote 15,663 of 16,000; a full 20,000 at 140 tokens a second takes about 143 s, inside 240 s) (FR-ax, L1: infer `doe-de-foa-0003647-aspect`, 258 items, failed with AI_BAD_OUTPUT at 12,000, and its retry answered with 7,738 tokens, so length varies widely; extract's largest real call wrote 11,464). All are under the 21,333 non-streaming guard. Extract's cap was 8,000 until L1 (2026-11-24, FR-au): a dense 20,160-character window wrote all 8,000 and stopped (LIVE CHECK 15), so FR-4's estimate of about 4,900 tokens for the largest call (21,500 characters) was at least 1.75 times too low. Its timeout is 240 s (FR-4 fix round 1); a full 16,000-token answer needs 67 tokens a second in that time, and the measured speed was about 140 a second. The slowest speed is not measured: L1's timed-out retry shows only that speed once fell to 53 tokens a second or less. 240 s fits the 255 s a call may start with (`CALL_ROOM_MS`) and the worker route's 300 s. A refusal, a cut-off answer or a schema miss ends the step safely with a code and saves nothing.

### 6.4 The five labels and how they are enforced

`src/lib/grants/research/claims.ts` defines `CLAIM_TYPES`. The answer schema sent to the model is flat: one `strictObject` per claim with a `claim_type` enum and nullable reference fields, in arrays with `.max()`. After the answer is parsed, code validates each claim against the per-label shape below. So nothing depends on how the API treats union schemas. `checkBrief` and the database checks of §4.4 and §4.7 fix the meaning.

| Label (code) | Shown as | Must cite | Code check after the model answers |
|---|---|---|---|
| `verified_fact` | Verified fact | A confirmed customer fact, or an official data record (an award record, an eligibility finding) | Every fact id is in `usableFacts` (confirmed, unexpired, evidence not gone, §4.7). A document fact whose quote is the disposal marker is a "claim with no evidence left" and is never in that input. Every number, date, amount and proper name in the text appears in the cited fact or record. |
| `official_requirement` | Official requirement | A quote from an official document section, or an approved `grant_requirements` row | The quote is found in that section (S4). Every number and date in the text appears in the quote. For a brief, the profile item it comes from is approved. |
| `historical_pattern` | Historical pattern | At least 3 distinct award records [A] | Written only by code (§9.5): the count, share, amount, range and years are computed in SQL over the cited rows and placed by a template. A model answer holding this label is dropped. |
| `reasonable_analysis` | Analysis, not a published rule | At least one other claim or item | Every `builds_on` id exists; at least one is not itself analysis; the text holds no number that is in none of the cited items. When it builds on a pattern it holds no digit and no number word at all ("most", "majority", "half", "few" included): it may only say what the computed sentence says. Words that put a preference in the funder's mouth ("prefers", "favors", "looks for") fail unless the claim also cites an official requirement. |
| `missing_evidence` | Missing evidence | The requirement, criterion, profile item or section that creates the need. Code's own claims may instead cite an unknown finding or a fact whose evidence is gone, or be the profile's "the funder publishes no X". | It names one fact key, one document kind, or "other" with words. A named fact key is not already a usable fact of the workspace. The text holds no number that is absent from what it cites. |

An award record keeps the `verified_fact` label in the data, and the screen shows it as "Award record" (FR-3, L49): a `verified_fact` claim that cites award records only, or a comparable award whose record cannot be read. There are still five labels; "Award record" is a display name.

Rules for all:
- A claim that fails is **dropped and counted**. It is never relabelled. The screen says "N statements were removed because they could not be traced."
- Promise and odds words fail any claim: "guarantee", "will win", "likely to win", "chance", "odds", "probability", "%" next to "success" or "approval" (the list lives in `check-brief.ts`; staff-written text with them is refused with GR044).
- Published and inferred are separate arrays in every answer schema. An extract answer has only `official_requirement` items. An infer answer has only `reasonable_analysis` and `missing_evidence`.
- Award wording fails any claim: "winning application", "successful proposal", "winners" next to an award record.
- Minimum quote length for an official requirement is 30 characters and 4 words [A]. A quote that appears more than once in its section is kept and shown with "appears more than once".
- The ID-number withholding and the `<` un-escape of `quote-check.ts` are kept unchanged in `verifyQuotes`.

### 6.5 Citations stored and shown

Structured output plus quotes checked in code, as Phase 1 does. The API's own citation mode is not used: it cannot be combined with structured output.

Every published item stores `section_id`, `quote`, `char_start`, `char_end`, `page`, `occurrences` and `support`. The section gives the version (`text_hash`, `retrieved_at`, `final_url`) and the item (title, publisher, licence). On display, when the text is stored, the code re-slices `text[char_start:char_end]` and compares it with the quote under `fold`; a mismatch hides the citation and marks the item stale. Every official requirement shows its retrieval date; past the item's `freshness_days` it shows "Check the official page again."

### 6.6 Reuse: the database is the cache

Cache keys are sha-256 of canonical JSON (sorted keys, no timestamps), built in `cache-key.ts`:

```
extract : { step, prompt_version, schema_version, model, effort, section_hash }
support : { step, prompt_version, schema_version, model, effort, section_hash, items: sorted [text + quote] }
infer   : { step, prompt_version, schema_version, model, effort, item_hashes: sorted, pattern_hashes: sorted }
brief   : { step, prompt_version, schema_version, model, effort, profile_id, profile_inputs_hash,
            opportunity_hash, eligibility_check_id, facts: sorted [fact_id + ":" + state + ":" + confirmed_at + ":" + evidence_gone],
            awards: sorted award ids }                      -- stored as grant_strategy_briefs.inputs_hash
```

- Public steps look up `grant_research_cache` first. A hit makes no call and costs nothing. An amended NOFO re-reads only the sections whose hash changed.
- A new `prompt_version`, `schema_version` or model id is a new key. Old rows stay. Nothing is recomputed on its own: recomputation happens on next use.
- A brief is its own cache, within one application: requesting a brief whose `inputs_hash` equals an existing `ready` or `approved` brief of the same application returns that brief. No brief is ever served across applications or workspaces.
- Invalidation is by the staleness rules of §4.7 and §8.3, never by time alone.
- Phase 4 reads approved rows and makes no research call (§18).

Prompt caching inside one build and the Batches API are not used in Phase 3. Each section is its own small input, so the shared prefix is only the system prompt. Both are listed as cost options (§22 Q11).

### 6.7 Cost and caps

- **One limit, shared.** Every grant customer is a company inside one funding-pack client account. That account's monthly AI limit (`messaging_settings.ai_monthly_cap_cents`) covers all of its AI: every grant customer's research, briefs and document reading, and the account's messaging AI too. `grant_research_runs` and `grant_ai_runs` both count against it through `ai_usage_add`. The stored default is $20.00. Phase 3 never changes this limit by itself (P3-10). When grant work reaches it, the run pauses with the words "This client account has reached its monthly AI limit. An owner or admin can raise it in Settings.", and an owner or admin sees a Raise limit link to the existing setting (§22 Q2).
- **Who pays.** The client account whose page asked for the work. A scheduled refresh is charged to the client account of the oldest open application on that grant; with no open application, no refresh runs [A].
- **Reserve by batch, not by document.** Sections are read in batches of 6 in reading order [A]. Before a batch, the job sums the worst case of each call not in the cache (system plus input characters as tokens in, the step's `max_tokens` out). With 16,000 output tokens the worst case of one section of 20,000 characters (21,500 at most) is $0.32 of output plus $0.08 to $0.086 of input (characters counted as tokens, system prompt not counted), so a batch's extract calls reserve at most about $2.44 ($2.40 at 20,000 characters), and each support check about $0.25 more. The final analysis call is counted at most at the model's context, 1,000,000 tokens less its answer. If used plus the reserve passes the limit, the batch does not start: a `cap_reached` run is recorded, owners and admins are told with the reserve figure, and the sections already read stay as a profile labelled "N of M sections read".
- **Ceilings.** `SECTION_MAX_CHARS = 20_000` (measured, LIVE CHECK 15), `EXTRACT_MAX_ITEMS = 60` per section, `INFER_MAX_ITEMS = 40`, `BRIEF_MAX_CLAIMS_PER_SECTION = 25`, `BRIEF_FACTS_MAX = 200`, `COMPARABLES_MAX = 20` [A, to be tightened after the first measured runs].
- **No automatic re-billing.** A refusal or a bad output is recorded and not retried on its own. A timeout bills the worst case and is retried at most twice per section (the blind-call rule T7-j).
- **Dollar figures are for owners and admins.** Reserve figures, spend and headroom show only to them (§14). A staff member sees "This will use part of this month's AI allowance. Continue?" and, when the limit would be passed, "This month's AI limit would be passed. Ask an owner or admin."
- **Estimate, not a measurement** (list prices: $4 in, $20 out per million tokens; token sizes are RES assumptions). Expected real spend: about $1 to $3 for the first profile of a 60-page NOFO, $0.20 to $0.60 for a refresh of one section, $0.30 to $0.80 for a brief. Ten new grants a month is then about $15 to $40, plus document reading. At $20 work would stop part-way through most months, so §22 Q2 asks the owner to choose a limit; $100 is the suggestion. Measured cost replaces these numbers after the first approved live run (§17.5).

- Cost per workflow shows on the Sources page from `grant_research_runs` and `grant_ai_runs`, for owners and admins only (§14).

## 7. Knowledge retrieval architecture

### 7.1 What is retrievable

| Kind | Stored in | Scope |
|---|---|---|
| Official text sections (regulations, guides, NOFOs, rubrics, reviewer guidance) | `grant_knowledge_sections` | Shared, or one agency |
| Approved profile items (requirements, criteria, budget rules, instructions, patterns, analysis) | `grant_profile_items` | Shared, approved per agency |
| Approved eligibility rules | `grant_requirements` | Existing |
| Award records | `grant_awards` | Shared |
| Samples and playbooks | `grant_knowledge_items` (`sample_application`, `playbook`) | By licence |
| A customer's confirmed facts | `grant_facts` through `buildProfile` | One workspace |
| A customer's document pages | Read on demand from the vault | One workspace |
| An approved brief | `grant_strategy_briefs` and its claims | One workspace |

### 7.2 Licence model (what each status allows)

| `licence_status` | Text stored | Retrieved text | Quote shown | Needs |
|---|---|---|---|---|
| `public_domain_us_gov` | Yes | Yes | Any length, with citation | The 17 U.S.C. 105 basis, and the recorded check for third-party text, contractor authorship and logos |
| `open_licence` | Yes, if the licence permits commercial use and derivatives; otherwise treated as `link_only` | As stored | With the attribution string | Licence name, version, URL |
| `licensed` | Within `licence_scope` | Within scope | Within scope | Agreement reference, scope, term; agency-owned row |
| `permission_on_file` | Within `licence_scope` | Within scope | Within scope | The signed permission's reference, grantor, date, expiry; agency-owned row |
| `agency_owned` | Yes | Yes | Yes | Written by the agency (playbooks); approved by an owner or admin. This is the one value added to the research model, for the agency's own writing. |
| `link_only` | No | Title, link and our own note only | None from the source | Nothing more |
| `excluded` | No | Never | Never | A reason, so nobody adds it again |
| `client_confidential` | Only as the vault document and as workspace rows (§4.8) | To that workspace only | To that workspace only | A recorded consent |

Rules enforced in `grant_knowledge_version_save` and tested in pgTAP:
- No section text is stored for an item whose licence does not allow `store`.
- A state or local government page is not a federal work. It defaults to `link_only` with `max_quote_words = 30`: the program's facts and short quotes are kept on the program record (§12), not the page.
- An item is retrievable by Phase 4 only when it has been reviewed (`reviewed_by` set, or, for a grant's own federal attachment, the agency's approved profile review covers it with `licence_checked` true), `revoked_at` is null, `licence_expires_on` has not passed and `evidence_label` is not `reported`.
- A stored quote is never longer than its item's `max_quote_words`, and no item goes to the model unless its licence allows `model_processing` (§6.1).
- A superseded item (`superseded_by` set) is returned only when the caller asks for history, and always with the label "Superseded by <title>".
- No copyrighted application enters the store without a recorded licence status. FOIA-released applications are `excluded` unless a permission is on file.

### 7.3 Freshness

| `doc_type` | `freshness_days` [A] |
|---|---|
| `nofo`, `application_guide`, `rubric`, `faq` of a grant with an open application | 7, and at once when the grant's `content_hash` changes |
| `notice`, `policy_guide`, `guidance_page`, `reviewer_guidance`, `form_instructions` | 90 |
| `regulation` | 180 |
| `sample_application`, `playbook`, `link_only` items | No fetch; reviewed by hand yearly |

A re-fetch that finds a new `text_hash` writes a new version and re-reads only the sections whose hash changed. It builds a new profile version, and so voids the review, **only when the kept items, their quotes or their values change** (§8.3). A page whose date line or footer changed keeps its approval. A re-fetch that fails leaves the old version in place and shows "Could not re-check on <date>".

### 7.4 Search

`public.grant_knowledge_search(p_query text, p_filters jsonb, p_limit int default 20)`, `security invoker`, so RLS applies to the caller. It runs `websearch_to_tsquery('english', p_query)` against `grant_knowledge_sections.search`, ranks with `ts_rank_cd`, and filters by: `funder_id` (and its parents), `opportunity_id`, `assistance_listing`, `doc_type[]`, `section_kind[]`, `licence_status[]`, `scope`, `include_superseded` (default false). It returns the section id, heading, a headline (`ts_headline`, only for text the licence lets us show), the item's title, version label, licence status, source URL and retrieval date.

`public.grant_profile_item_search(p_query, p_filters, p_limit)` does the same over `grant_profile_items.search`, with filters `funder_id`, `opportunity_id`, `part[]`, `claim_type[]`, and returns only items of profiles the caller's agency has approved.

`public.grant_award_search(p_query, p_filters, p_limit)` searches `grant_awards.search`, with filters `funder_id`, `assistance_listing`, `fiscal_year`, `recipient_state`, `recipient_class`.

`src/lib/grants/knowledge/search.ts` wraps the three in one typed call, `searchKnowledge(db, query, filters)`, used by the Knowledge page and by Phase 4 (§18). Customer evidence is not searched by text in Phase 3: the writer receives the confirmed facts in full (they are short) and asks for document pages by `(grant_document_id, page)`, which the worker decrypts, reads and discards, as extraction does today.

### 7.5 Embeddings (not built)

Full-text search misses paraphrase. Embeddings would help, but they need another vendor's key and the owner's yes (P3-4). The design leaves room: a later nullable `embedding` column on `grant_knowledge_sections` and `grant_profile_items`, filled only for text the licence allows `model_processing` on, never for customer text without a new decision.

## 8. Funder intelligence profiles

### 8.1 What a profile holds (DIR3 §2)

| DIR3 §2 item | Where it lives | Label |
|---|---|---|
| The funder's mission and stated priorities | Items with `part` `mission`, `priority` on the funder-level profile | Official requirement (quoted) |
| The program's actual purpose | `program_purpose` items on the grant's profile | Official requirement |
| Current application instructions | `application_instruction`, `submission_rule` items (page limits, attachments, formats, registrations) | Official requirement |
| Eligibility and restrictions | `eligibility` items, each proposing a rule that becomes a pending `grant_requirements` row at H1 (§8.3); the engine's approved rules, unchanged; `restriction` items (unallowable activities, limits on application counts) | Official requirement |
| Published evaluation and scoring criteria | `criterion` items with points, weight and parent where stated | Official requirement |
| Budget rules and permitted expenses | `budget_rule` items (unallowable costs, indirect limits, cost share form) | Official requirement |
| Official reviewer guidance | `reviewer_guidance` items, from the grant's documents and from funder-level knowledge items, each linked to the criterion it explains where it names one. This is where "what reviewers look for" under a criterion is kept, in the funder's words. | Official requirement |
| Relevant historical awards | `grant_awards` through `grant_award_links`, plus `historical_award` items computed by code (§9.5) | Verified fact (one record), Historical pattern (computed over three or more) |
| Publicly available outcome information | `outcome_information` items quoting results the funder publishes in the documents read; each award's `official_url`. No separate outcome source is built. | Official requirement, or Missing evidence |

Where a funder publishes nothing for a part, the profile holds one `missing_evidence` item: "This funder publishes no scoring criteria in the documents read (list)". Nothing is invented to fill a part.

### 8.2 Published and inferred, kept apart

The profile page has two columns of meaning that never mix:
- **What the funder published**: `official_requirement` items. Each shows its quote, page, document title, link and retrieval date.
- **What the award records show**: `historical_pattern` items, every number computed by code, each with the sentence "Computed from the N award records retrieved. Award records show who was funded, not why."
- **What we infer**: `reasonable_analysis` items, under the heading "Our analysis, not the funder's words". Each shows what it builds on.

The database keeps them apart too (§4.4 checks), so a later screen or the Phase 4 writer cannot blur them.

### 8.3 Review and approval (H1)

1. A profile reaches `ready` when the first batch of sections has been read. It shows "N of M sections read" until all are.
2. Any staff member opens it, reads each published item against its quote, removes wrong items with a reason, adds missed items by quoting the document, and ticks that each source is the funder's own document (`licence_checked`). This is `grant_profile_review_save`.
3. An owner or admin approves (`grant_profile_review_approve`). Self-approval is allowed as in P12 §16; the row records both people. Approval also counts as the licence review of the grant's own federal attachments for this agency (§4.2).
4. **Approval drafts the agency's eligibility rules.** For each kept `eligibility` item, approval inserts one `grant_requirements` row, unless that agency already has a pending or decided `document_extract` rule on that grant with the same kind, rule value and quote (so approving a new profile version never duplicates the rules of unchanged items): `origin = 'document_extract'`, the agency as `owner_agency_id`, `review_state = 'pending'`, `profile_item_id` (so the quote travels with the rule), `citation_section`, and `derived_from_hash` equal to the profile's `opportunity_hash`. A by-origin check requires exactly these. Drafting here, not inside the cached extract step, means every agency gets its own rows even on a cache hit. The item's proposed kind maps as below; anything unmapped, or whose value fails `RULE_SCHEMAS`, becomes a hard `other` rule that staff judge by hand. **FR-7 (WL2, rulings FR-bg to FR-bn):** every approved hard rule is must-meet, so one rule per entry of a who-may-apply list would refuse every other listed type. The applicant types of one list (bulleted entries of one document with no other statement, colon, heading word such as partners, co-applicants, subrecipients or ineligible, or more than 400 characters between them; a line break counts as a bullet; a note inside a bullet is included) draft ONE rule quoting the list from its first entry to its last. No wording can loosen a list, so every unclear case fails toward one rule judged by hand or toward separate rules. A list drafts one any-of `applicant_type` rule over its codes only when every entry is a bare type name with a code of its own. A bare type name is a closed vocabulary (`private.grant_is_bare_type`): read with the rest of the entry's sentence, the quote holds nothing but the words of applicant type names (the labels of `APPLICANT_CODES`, grants.gov's own code names as exact phrases, and territory, possession, District of Columbia, commonwealth, borough, parish, town, village, municipality, agency, tribe, college, university, school and their like) and the joining words and, or, a, an, the, of and "such as". A place, an adjective, a verb, a number or any clause ("Counties in Ohio", "Rural counties", "Be a nonprofit") makes the entry not bare, and the list then costs staff one decision by hand; codes 25 and 99 are not codes of their own. Even then each entry keeps its own rule when the lead-in cannot be read in one window, says the entries go together (all, each, both, every, "following criteria/requirements", partnership, consortium, team, together, in addition, also, made up, members and the like), or when anything but bullets, list marks, punctuation, "and" and "or" lies between two entries. Any other list with an applicant type drafts ONE `other` rule over the whole list, judged by hand once, and no codes rule beside it; one longer than a rule's 5,000 characters is not grouped, and a list with no applicant type is not grouped. A sentence before the list joins only as applicant types that say none of only, must, shall, lead, primary or prime. The applicant types of one quoted sentence draft one rule too: over their codes when the sentence is a bare type name, else `other`, judged by hand. A definition ("Local government means ...", `private.grant_is_definition`) drafts no rule when it is an applicant-type statement and what follows "means" is a bare type name; any other definition is an `other` rule judged by hand, and one of applicant types in or just before a list is part of that list's one by-hand rule. Removing an entry resets the list's rule when the rule drafted changes (`private.grant_profile_drafts` returns the statements behind each rule; a by-hand rule quotes the whole list, so removing a middle entry leaves it as it is).

   | The quoted sentence states | Rule kind |
   |---|---|
   | Who may apply, by applicant type | `applicant_type` |
   | For-profit or nonprofit only | `for_profit` |
   | A small-business size standard | `small_business_size` |
   | States or territories | `location` |
   | A NAICS code or industry code | `naics` |
   | A maximum number of employees | `max_employees` |
   | Years in operation | `min_years` |
   | A revenue floor or ceiling | `min_revenue`, `max_revenue` |
   | A certification; a registration | `certification`, `registration` |
   | A required cost share | `cost_share` |
   | Anything else | `other`, hard |

   These rules are then approved or rejected in the existing completeness review (R2). `grant_requirement_decide`, the GR012 check, the re-check trigger and the review counts are re-created to treat them as they treat staff rules (§4.9).
5. Approval covers one `inputs_hash`, which changes only when an item, its quote or its value changes. A re-fetch that changes none of them carries the approval forward, and the profile records the new source hashes. A new prompt or schema version alone never voids an approved profile. Patterns and analysis are computed at the first build and again only on "Refresh analysis", an explicit choice that makes a new version needing approval. The 30-day award sync stores new award rows and does not recompute a profile: the page shows "Award numbers as of <date>" and offers the refresh when newer awards exist.

Until approved, the profile shows "Draft research: not reviewed", and no brief can be built from it.


### 8.4 The funder's AI-use rule (P3-3, C3)

The rule is its own approved record (`grant_ai_use_rules`, §4.4.1), never a line a reviewer can drop from a profile. Extraction may find an AI-use sentence; that only raises a prompt, "Record this funder's AI rule", with the quote filled in.

| Effective rule | Phase 4 writer scope |
|---|---|
| `prohibited`, `no_substantial_ai` | Strategy, outlines, compliance checks and review only. No section drafting (GR043). |
| `not_stated` (no approved rule at any level) | The same: **check required** (GR046). No section drafting until the rule is recorded from the official source and approved. The page says: "We have not recorded this funder's rule on AI-written text. Find it in the funder's documents and record it." |
| `disclosure_required`, `disclosure_encouraged` | Drafting allowed. The packet carries the funder's own disclosure wording for the client. |
| `allowed` | Drafting allowed |

- The effective rule is the strictest across the grant, its funder and every ancestor funder (§4.4.1). NIH NOT-OD-25-132 is recorded once on the NIH funder and so binds every NIH grant; the NSF notice is recorded on NSF.
- Recording "this funder states no rule" is not a value. Where a funder says nothing, a person records `allowed` only with a quote that permits it; otherwise the grant stays at "check required" (§22 Q18).
- The rule shows on the grant page, the brief and the guided mode. This limits "the system writes it for me" for NIH and for every funder whose rule nobody has recorded, and the report to the owner says so plainly.


## 9. Historical award intelligence

### 9.1 What an award record is, on every screen

Every list of awards is headed "Award records" with the line: "These are public records of money awarded. They are not applications, and they do not show why an applicant was chosen or how many applied." No record is called a "winning application", "successful proposal" or "example". Every record shows its source, its link and its retrieval date. No recipient, amount or count appears that is not in a stored row; a total is computed in SQL from rows, never written by the model.

### 9.2 Linking awards to a grant (`awards/match.ts`, pure)

| `match_level` | Rule | Shown as |
|---|---|---|
| `exact` | The award's normalized `opportunity_number` (known after the detail call) equals the grant's | "Awards under this funding notice" |
| `program` | The award shares an Assistance Listing with the grant and has the same funder (or a child of it) | "Awards under the same program (Assistance Listing N). They may come from other rounds or other notices." |
| none | Anything weaker | Not linked. Keyword likeness appears only inside a brief as "similar funded projects", with its basis. |

A `program` link is never shown as "winners of this grant". An award listing several Assistance Listings links to each. Each award is one row, so no total counts an award twice.

### 9.3 Comparable awards for one customer (`awards/comparables.ts`, pure)

Rules first, model second. The candidate set is every award linked to the grant, all of which have had their detail read (§5.1), so class and opportunity number are known wherever the source gives them. Code orders the candidates by tiers and takes the first 20 [A]. No tier is a filter: a lower tier is used when the higher ones run out, and the tier each award came from is recorded in `grant_strategy_briefs.awards_used` and shown.
1. `exact` links before `program` links.
2. Recipient class equal to the customer's (from the confirmed `entity_type`; small business only when a confirmed size finding says so). An award with no class is never assumed to match; it sorts after the matching ones.
3. Award amount within half to double the confirmed `desired_amount`.
4. Same state.
5. Within a tier: full-text rank of the award's title and keywords against the customer's confirmed `project_summary` and `intended_use`, then newest first.

The brief says what the list is: "20 of the M award records retrieved for this program, chosen by these rules, including amounts near the customer's request". Their amounts are shown only as context under that label. Comparables are examples. No share or count is ever computed over the comparables, because they were picked for likeness (C2).


### 9.4 What award data cannot tell us (shown on the page)

It does not hold application text, reviewer scores or comments, the number of applicants, why an applicant won, or unfunded applications. It covers federal awards only. Obligation is not spending. Sub-award data is incomplete. The page says so, and no success rate is computed from it.

### 9.5 Patterns are computed, never written (C1)

`awards/patterns.ts` holds a fixed list of pattern kinds [A]: `recipient_class_share`, `amount_range` (10th percentile, median, 90th percentile of `amount_obligated_cents`), `state_share`, `awards_per_fiscal_year`, `repeat_recipients`. For each:
- The numbers come from one SQL query over the **whole retrieved set** of awards linked to the grant (never a selection), and are stored in `value`: the query (listing, fiscal years, filters), `m` (rows in the set), `n` (rows that match), the computed numbers, and `capped`. `award_ids` holds the ids of the set.
- The sentence is written by a code template, for example: "In the 212 award records retrieved (Assistance Listing 47.084, fiscal years 2022 to 2026), 58 had a recipient recorded as a small business. 31 records had no recipient type."
- A set that was capped, or is only what one source returned, is always described as "the N award records retrieved" or "the 500 most recent award records retrieved" (one capped listing, exactly 500 records); any other capped set is "the N award records retrieved" followed by "For an Assistance Listing with more than 500 awards, only the 500 most recent were retrieved." No sentence speaks for all awards ever made.
- Fewer than 3 rows: no pattern, and the page says "Too few award records to describe a pattern (N found)".
- The model may write analysis that builds on a pattern. That analysis may hold no digit and no number word (§6.4).
- In a brief the same rule holds: pattern claims are code-written with `computed` set, over the retrieved set.

## 10. The Grant Strategy Brief

### 10.1 The twelve sections (DIR3 §5)

| # | Key | Question | Built by | Sources each claim cites |
|---|---|---|---|---|
| 1 | `eligibility` | Why the client is eligible | Code, from the latest eligibility check | Each finding: its requirement and the confirmed fact it used |
| 2 | `mission_fit` | How closely the project fits the funder's mission | Model | Mission, priority and purpose items; confirmed facts |
| 3 | `criteria` | What the evaluation criteria actually require | Code lists every approved criterion; model adds analysis | Criterion items; reviewer guidance items; knowledge sections |
| 4 | `comparable_awards` | What comparable historical awards show | Code lists the comparables and the computed patterns; model adds analysis with no numbers of its own | Award records; the patterns of §9.5 |
| 5 | `strengths` | Which verified client strengths to emphasise | Model | A confirmed fact and the criterion or priority it serves |
| 6 | `weaknesses` | Which weaknesses need to be addressed | Model | Criterion items; findings; analysis |
| 7 | `missing_evidence` | What documentation and evidence are missing | Code (readiness gaps, unknown findings) and model | The requirement, criterion or item that creates the need, and the fact key or document kind that is missing |
| 8 | `objectives` | Which measurable objectives are realistic | Model; every claim marked `ask_client` | Confirmed facts (`expected_outcomes`, `prior_outcomes`, `resources`); criterion items |
| 9 | `positioning` | How the project should be positioned truthfully | Model | Claims of sections 2, 3 and 5 |
| 10 | `budget` | Whether the project budget appears feasible | Code (amount against floor and ceiling; cost share against matching funds; the request set beside the `amount_range` pattern of §9.5, computed over every award record retrieved, never over the comparables, which were picked for amounts near the request) and model; marked `grant_professional` | Budget rule items; confirmed facts; the `amount_range` pattern |
| 11 | `risks` | Which application risks to resolve | Code (time left, stale sources, unconfirmed facts, funds-limited programs, the AI-use rule, low research confidence) and model | Whatever each risk rests on |
| 12 | `recommendation` | Proceed, investigate further, or decline | Model proposes; code caps; a person decides | Claims of the other sections |

Every claim on the page shows its label and opens its sources in place: the fact with its document quote, the official quote with its page and link, the award record, or the claims an analysis builds on. This is the traceability DIR3 §5 asks for, and it is enforced by foreign keys (§4.7).

### 10.2 Building a brief (`build_brief`)

A brief can be requested when the application is at `strategy_in_progress`, the eligibility decision is not INELIGIBLE, the grant is not Closed, and the agency has approved the grant's current profile.

1. Code gathers the inputs: the approved profile's items minus the agency's removed ones; approved requirements; the latest check and findings; the workspace's confirmed, unexpired facts (at most 200, by key relevance); the comparable awards and the computed patterns.
2. Code writes its own claims (sections 1, 3, 4, 7, 10, 11) directly from rows, including every pattern. These need no model and cannot be wrong about a reference or a number.
3. Four model calls [A], run in this order: sections 2, 3 and 5; then 4, 6 and 7; then 8 and 9; then 10, 11 and 12. Each call gets the same inputs with ids, plus the claims of the earlier calls that passed the check, with their ids, so a later section can build on an earlier one. `checkBrief` runs after each call, before the next starts.
4. Failing claims are dropped and counted in `dropped` (§6.4).
5. A section left with no claim is a section state, not a claim: `section_notes` records its reason, the page shows "No supported content for this section" with that reason, the save goes through, and the section counts as one missing item in Application Readiness.
6. The brief is saved `ready` with its `inputs_hash`, and the assessments are computed (§11).

Only confirmed facts can be cited as verified facts. Unconfirmed facts are passed to the model in a separate list named "not yet confirmed"; the model may only use them in `missing_evidence` claims ("confirm the 2025 revenue").

### 10.3 The recommendation

- The model proposes `proceed`, `investigate` or `decline` with the claims it builds on (`recommendation_proposed`).
- Code sets `recommendation_cap`: `decline` when the decision is INELIGIBLE or the grant is Closed; `investigate` when the decision is NEEDS VERIFICATION, Research Confidence is `low` or `insufficient`, the brief dropped more than a quarter of the model's claims [A], or the data is test data; otherwise `proceed`.
- The person approving chooses the final value. It may be at or below the cap, never above it (GR036). A recommendation is advice on whether the work is worth doing. The page says: "This is not a prediction of the funder's decision."

### 10.4 Approval (H2)

`grant_brief_approve` (owner or admin) requires: status `ready` (not `stale`, GR035); a recommendation within the cap; and, for `proceed`, the items of §13.3. Staff may remove a claim with a reason and add a claim with references before approval; added claims pass the same reference rules in SQL. Approval moves nothing by itself except the brief's status; the stage stays `strategy_approval` with the line "Ready for writing" (Phase 4), "Investigate further" with the open items listed, or "Declined" with Withdraw offered.

## 11. The three assessments

They sit in their own row under the three results of P12 §7.1 (status, eligibility decision, preparation time). None changes another, and none changes the eligibility decision. Each has a "How this is calculated" panel that prints the rule and this application's inputs from `grant_assessments.components`. All three are pure code (`src/lib/grants/assess/`), with no model call. Only confirmed facts count, and a document fact whose document was disposed of does not count (§18.3).

### 11.1 Grant Match

Points out of the points that could be assessed. It is never shown as a percentage.

| Component | Points | Rule |
|---|---|---|
| Purpose fit | 45 | Scored criteria share 30 points in proportion to their published points (equally when none are published). Priority and purpose items share 15 equally. When one group is absent, the other takes all 45 [A]. Each item: supported = 1 (an **approved** brief has a verified-fact claim citing both the item and a confirmed fact), partial = 0.5 (such a claim and a missing-evidence claim both cite it), not supported = 0. Before a brief is approved the component shows "Draft: not yet checked by a person" and gives no points. The panel says: "Support is judged in the strategy brief and checked by a person at approval." |
| Recipient pattern | 15 | Computed over every award record retrieved for the grant (M), never over the comparables. K of them have a known recipient class. The share is taken among those K: 25% or more gives 15; 5% to under 25% gives 8; under 5% gives 0. Not assessed when K is under 10 or K is under half of M [A]. Shown as "Historical pattern: N of K award records with a known recipient type went to organisations like this one (M retrieved; M minus K with no type recorded)." |
| Award size | 15 | Two parts, assessed separately. 10 when the confirmed `desired_amount` is inside the stated floor and ceiling (not assessed when neither is stated). 5 when it is inside the 10th to 90th percentile of `amount_obligated_cents` over every award record retrieved (not assessed under 10 records). |
| Place | 10 | 10 when the grant lists states and the customer's confirmed state is among them. Not assessed when the grant states no place. |
| Cost share | 15 | 15 when the grant requires none. 15 when it requires a share and confirmed `matching_funds` covers it. 0 when confirmed funds fall short. Not assessed when the share or the funds are unknown. |

- A component with missing inputs is **not assessed**: it leaves both the points and the possible points, and the panel names what is missing.
- Display: "Match: 52 of 70 points assessed. 30 points not assessed yet." A band (`strong` at 75% of assessed points or more, `moderate` from 50%, else `weak`) shows only when at least 60 points were assessed [A].
- **INELIGIBLE: no match is shown.** The row reads "No match shown: this customer does not meet a hard rule of this grant", and `match_points` is null. NEEDS VERIFICATION: the score shows with "Provisional: eligibility is not confirmed". Test data: no band, label "Test data".
- **Never out of date.** An assessment shows only when it was computed from the application's latest eligibility check. Otherwise the row reads "Being recalculated" (§4.7).
- Sorting a list by match never lifts an INELIGIBLE grant above an eligible one: ineligible rows sort last and show no number.

### 11.2 Application Readiness (identifier `package`)

A count of what the application needs and what is in hand: "14 of 22 in hand", with the missing items listed and linked to where each is fixed.

| Item group | In hand when |
|---|---|
| Customer facts the grant's approved rules use | The fact is confirmed and unexpired |
| Required registrations (`registration` rules) | The finding is `met` |
| Required attachments (`submission_rule` items whose `value.doc_kind` names a document kind) | A workspace document of that kind is read and not past its `valid_until` |
| Scored criteria | Supported in the brief (as in §11.1) |
| Evidence gaps named in the brief | A `missing_evidence` claim counts as one missing item until its fact is confirmed; a brief section with no supported content counts as one |
| Client confirmations | The objectives and budget sign-offs exist (§13.2) |

An attachment rule with no document kind is listed under "Check by hand" and stays outside the count. Before a profile is approved, only the first two groups exist and the line says so. The tooltip reads: "How much of what this application needs is in hand. Time left is shown separately as Preparation time."

### 11.3 Research Confidence

A level with reasons, not a number.

| Level | Rule (the first that applies) |
|---|---|
| `test_data` | The grant or any source version is not live |
| `insufficient` | No official document of the grant has been read, or the grant is Unverified |
| `low` | No approved complete requirement review for the current version; or no approved profile; or a source version is past its freshness window |
| `medium` | The above are in place, and at least one of these holds: criteria are missing (neither approved items nor an approved "the funder publishes none" item); award data is missing (no link at any level and no recorded reason); not every section of the grant's documents has been read; the brief dropped more than 10% of the model's claims |
| `high` | All in place |

The panel lists each reason with its fix: "The scoring criteria have not been reviewed. Open Funder research."

## 12. Business grant discovery beyond federal sources

### 12.1 Approach

Research found one state (California) with an open, machine-readable grants dataset. Everything else is found by people and watched as web pages. Phase 3 therefore builds the registry, the verification queue and the coverage report first, the California connector second, and the page monitor last (3D-2). Sources are seeded by the customers' own states and cities (§22 Q4). Expectations to state to clients are in §16.4.

### 12.2 How a program becomes a grant

1. A lead enters `grant_program_candidates` from staff, a monitor alert, a client, or a person's use of a paid aggregator seat. A candidate is never shown in the Finder.
2. Staff verify it against the official page with the checklist of §12.4. `grant_program_verify` creates the grant as a staff grant (`source_key = 'staff'`, `review_state = 'pending'`), its `grant_program_details`, its rules as staff `grant_requirements`, and a verification row holding the evidence.
3. An owner or admin approves it on the Review page. The approval function now refuses Open or Upcoming without that evidence, for every staff grant, however it was entered (§4.6). Only then can it show Open.
4. California portal records skip the queue: they come from the official dataset as public records under the 72-hour rule of P12 §6.

### 12.3 Status, evidence and re-check windows

The existing `grantStatus` decides what shows. Phase 3 sets `recheck_due` tighter for programs and adds the evidence rule.

| State | In the data | Evidence required | `recheck_due` set to [A] |
|---|---|---|---|
| Candidate | `grant_program_candidates` | The lead URL and where it came from | Worked within 5 business days |
| Open | Staff grant, `source_status = 'open'`, approved | Official URL on the program owner's own domain; the sentence that says applications are open or the dated window, word for word, at most 30 words; `seen_at`; the for-profit eligibility quote (GR039) | 7 days after `seen_at`; 1 day when the close date is within 14 days |
| Upcoming | `source_status = 'upcoming'` | URL, quote, `seen_at` | 7 days, or the open date if sooner |
| Closed | `source_status = 'closed'` | URL, quote, `seen_at` | 30 days, to catch reopening |
| Closed by date | Computed by `grantStatus` when the close date passes | None | Unchanged |
| Retired | `grant_program_details.retired_at` set; `source_status = 'closed'` | The page's words or the redirect | None |
| Unverifiable | The candidate's status, or a verification row with `status_set = 'unverifiable'` | What was tried, when, by whom | 30 days, three tries, then dismissed |

**A program shows Open only while all of these hold**: it is approved; its latest verification has an official URL, a quote and `seen_at`; `recheck_due` has not passed; no monitor flag is open; the close date has not passed. Past `recheck_due`, `grantStatus` already shows "Unverified (last seen Open, <date>)". For an open-data source the evidence is the official dataset's row and the window is 72 hours. Automatic changes only move a program down. Only a person moves one up.

### 12.4 The operator's checklist (on the verification screen)

1. Open the official page: the program owner's own site. An aggregator, an SBDC page or a news article does not count.
2. Find the sentence that says applications are open, or the dates. Paste it exactly.
3. Find who may apply. Paste the sentence that covers for-profit businesses.
4. Fill only the limits the program states. Leave the rest blank: blank means "not stated".
5. If the page disagrees with itself, or says "until funds are exhausted" without saying funds remain, call or email the program office. Record who answered and when. Until then choose Unverifiable, or keep "Funds limited" ticked.
6. Tick the expense types the program names, and paste those words.
7. Save. An owner or admin approves it.

No model reads the page. The person pastes each sentence, which keeps a state or local page out of any model call until the lawyer has answered L12.

### 12.5 Coverage report

Page `/coverage`, for all staff. Source counts come from `public.grant_coverage_sources(p_state)`, a `security definer` function that returns counts per coverage value to any agency member and no URL or error text (staff cannot read `grant_sources` rows themselves). Program counts are computed by `discovery/coverage.ts` with `grantStatus` over the grants the viewer can read. Nothing is stored. One row per state and coverage value (`state`, `local`, `economic_development`, `workforce_training`, `research_innovation`, `corporate`, `industry`, `foundation`, `other`) plus "May cover our services" (derived). A filter narrows the program counts to one applicant type (for-profit, nonprofit).

| Column | Meaning |
|---|---|
| Known | Approved official sources registered for the cell |
| Watched (from 3D-2) | Known sources with a passing automatic check in the last 14 days. Before 3D-2 every source is Manual. |
| Manual | Sources whose terms or robots file forbid automation; checked by people |
| Failing | Sources whose last check failed, redirected or was disallowed |
| Open (verified) | Programs that show Open today by `grantStatus` |
| Upcoming, Closed, Unverified, Candidates | Counts |
| Oldest check | The oldest `seen_at` among programs that show Open |
| Level | 0 none (no known source); 1 known; 2 watched (most known sources watched or checked by hand on time); 3 verified (level 2, and every Open program seen within 7 days) |

**Expected sources.** For each state in `grant_settings.coverage_states`, the report expects at least: one `state` source (the state grants portal), one `economic_development` source, and five `local` sources (the largest cities' programs) [A, P12 §7.5]. A cell below its target reads "Not covered: 3 of 5 city sources missing", so the gap names what to add.

The page states under the table: "Known counts the sources we have listed. It says nothing about programs we have not found." Every customer match screen shows the level of the customer's state for each coverage value and each program's last-seen date. Test data is counted in a separate, labelled row.

### 12.6 Grants that may cover our services

- `grant_settings.service_expense_types` lists what the operator sells, from the expense-type set. The owner fills it; it starts empty, so a reskinned copy sets its own.
- A program **may cover our services** when its `eligible_expense_types` overlaps that list. This is computed, never stored.
- The workspace Find page and the Finder gain the filter "May cover our services". It needs the customer's confirmed state. Results rank exactly as without the filter.
- Each such program shows its payment basis in plain words. For `reimbursement`: "The client pays first and is paid back later, and only if the paperwork is accepted."
- **Disclosure.** Before staff discuss such a program with the client, they record `grant_service_disclosures`. The text shown and read to the client (version 1):

  > "This grant may cover services that we sell. If you use the grant to buy them from us, we earn that revenue. You are free to buy from any vendor, and some programs require quotes from other vendors. Some grants have buying rules that require competing quotes, or that bar the firm that helped prepare the application from being the vendor. We will tell you when that applies. Our advice on whether to apply does not depend on whether you buy from us."

- A second staff member reviews the match before it goes to the client (`second_reviewer` differs from `recorded_by`, GR038). Where the agency has one member only, that person records the review with a note and the row says so [A] (§22 Q9).
- The brief of such an application gets a code-written risk claim naming the program's quote, vendor and related-party rules. For a federal award, or a program whose documents cite 2 CFR 200, the claim also names 2 CFR 200.318(c)(1) (conflicts of interest in procurement) and 200.319(b) (a contractor that drafts the specifications or statement of work is excluded from competing for that procurement), says the client may have to buy the service competitively from someone else, and is marked for a grant professional. Both citations are a LIVE CHECK (§5.9 item 16) and are in the lawyer packet (L13).
- Hard rules: strategy work cannot start on such a program without the reviewed disclosure (the move to `strategy_in_progress` refuses with GR037 or GR038). No screen or text promises the grant. No fee field anywhere takes a percentage of an award. Wording and fee structure are in the lawyer packet (§23).

## 13. Guided mode for an operator with no grant expertise

### 13.1 How it works

`guideFor(snapshot)` in `src/lib/grants/guide/steps.ts` is a pure function over one application's stored state. It returns the ordered steps, each with: a title, one or two plain sentences on why it matters, its state (`done`, `current`, `blocked`, `upcoming`), who must act (`you`, `ask_client`, `grant_professional`, `owner_or_admin`), one action with its link, and what blocks it. Nothing about the guide is stored except sign-offs. The guide renders at the top of the application page, as a "Next step" card on the workspace Overview and on the contact page's Grants card, and as a list on the Grant customers page ("3 customers have a step waiting on you").

Every screen in the grants area follows three rules: it says what this screen is for in one sentence; it has exactly one primary action; and any term of art ("NOFO", "cost share", "Assistance Listing") has a tooltip in plain words.

### 13.2 The steps

| # | Step | Plain-words reason shown | Who | Done when |
|---|---|---|---|---|
| 1 | Complete the customer profile | "Grants ask who the business is. We cannot check a grant without these answers." | You; ask the client for what you do not know | Every key the eligibility check needs has a fact |
| 2 | Add documents and confirm facts | "A fact counts only after someone checks it against a document." | You | No fact used by a rule is unconfirmed |
| 3 | Review the grant's official rules | "The funder's own documents decide who can apply. Choose Research this funder to have the rules drafted from those documents, then check each against its quote." | You; a grant professional for every point the system marks | An approved complete requirement review for this version |
| 4 | Check eligibility | "Shows whether the customer meets every hard rule." | You | A decision for this version. INELIGIBLE ends the guide with Withdraw. |
| 5 | Tell the client this grant may pay for our services (only when it may) | "The client must know we could earn money from this grant before we advise on it." | Ask the client; a second staff member | The disclosure is recorded and reviewed |
| 6 | Review the funder research | "This is what the funder says it wants and how it scores. Read each item against its quote." | You, then an owner or admin | The profile is approved |
| 7 | Build the strategy brief | "Puts the funder's rules next to the customer's verified facts." | You | A brief is `ready` |
| 8 | Ask the client | "Only the client can confirm goals, numbers and missing documents." | Ask the client | Sign-offs `client_confirmed` for `objectives` and `budget`; each missing-evidence item fixed or accepted with a note |
| 9 | Get a grant professional's review | "A person who has done this before should read the points listed here." The step lists every marked point. | A grant professional | A sign-off `professional_reviewed` covering every listed point, or an owner's or admin's `professional_waived` acknowledging each one |
| 10 | Decide | "Choose whether this application is worth the work." | Owner or admin | The brief is approved with a recommendation |
| 11 | Ready for writing | "Everything the writer needs is stored." | Nobody in Phase 3 | The Phase 4 packet returns without a block (§18) |

"Ask the client" steps come with a ready list of questions in plain words, built from the missing fact keys and the `ask_client` claims, that staff can copy into an email. Phase 3 sends nothing by itself.

**Points for a grant professional are set by code, not by the operator.** A claim, rule or step gets `needs = 'grant_professional'` when any of these fixed triggers holds [A]:
- the support check answered `unclear` on a gating item;
- the grant requires cost share or match;
- an indirect-cost or other budget rule applies, and every claim of brief section 10;
- the award is federal (2 CFR 200 applies);
- the funder is NIH or NSF;
- the effective AI-use rule is anything but `allowed`;
- an eligibility rule is of kind `other`;
- the grant may cover our services under a federal award (§12.6).

### 13.3 Risky moves the database refuses

| Move | Refused by |
|---|---|
| Starting strategy work on a customer with no eligibility decision yet (ruling T33-a), an INELIGIBLE customer or a Closed grant, or on a grant that may cover our services before the disclosure is recorded and reviewed | `grant_application_stage_move` to `strategy_in_progress`: 22023, GR034, GR006, GR037, GR038 |
| Submitting a stale brief for approval | `grant_brief_submit`: GR035 |
| Approving a brief as Proceed unless: the decision is ELIGIBLE for the current version; the brief is not stale; the cap allows it; the `client_confirmed` sign-offs for `objectives` and `budget` exist; and a `professional_reviewed` sign-off, or an owner's or admin's `professional_waived`, covers every marked point; and, for any recommendation but Decline, the grant is not Closed (ruling T33-a) | `grant_brief_approve`: GR035, GR036, GR040, GR006 |
| Marking a program Open without official evidence | `grant_program_verify`: GR039 |
| Writing a promise or odds into a claim, a note or a recommendation | GR044 |
| Reading a client's reviewer comments | Not possible in Phase 3: GR041 |
| Drafting sections for a funder that does not accept AI-written applications, or whose rule nobody has recorded | `private.grant_ai_drafting_require`, built and tested in Phase 3: GR043, GR046 |
| Submitting or certifying for the client | No such function exists. Stages past `strategy_approval` are not reachable in Phase 3. The page says: "The client reviews, signs and submits. We never submit or certify for them." |

A waived professional review is allowed, because the operator may have no professional on hand (§22 Q3). Only an owner or admin can record it, against each listed point. The brief, the application page and the Phase 4 packet then all carry "Not reviewed by a grant professional".

An application already in a strategy stage can turn INELIGIBLE: `grant_check_save` moves only the first three stages, so the stage stays. The guide then shows only "This customer no longer meets a hard rule" with Withdraw, the match disappears, the brief goes stale, and nothing further can be approved.

## 14. Permission model

P12 §8 holds. Additions:

| Who | Public research | Agency research | Workspace research | Operator steps |
|---|---|---|---|---|
| Platform owner (`public.is_platform_owner()`) | As owner | As owner | As owner | Register and approve sources; add, review, exclude and revoke shared knowledge items; record and supersede funder-level AI-use rules; in 3D-2 add watched pages |
| Owner, admin | Read | Approve profiles, programs, program-level AI-use rules and the agency's knowledge items; write playbooks; edit `service_expense_types` and `coverage_states` | Every workspace; approve briefs; record a professional waiver | No, unless also the platform owner |
| Staff | Read | Prepare profile reviews, candidates and verifications; read | Assigned workspaces: request briefs, edit claims, record sign-offs, disclosures and consents | No |
| Partner, client, anonymous | None | None | None | None |

- Operator steps never test a name or an agency id. A reskinned copy sets its own `platform_settings.own_agency_id`, and its owner becomes the operator. No Phase 3 row refers to Trifecta.
- All grant routes still sit under a funding-pack client (RES codebase-map §1.4 item 6). Phase 3 does not change that gate (§22 Q15).
- Cross-customer isolation: public steps take no workspace; workspace tables use `private.grant_workspace_ids()` and composite keys; a brief cites only its own workspace's facts; the research cache holds only public-step outputs.
- **Cost is for owners and admins only.** `grant_research_runs` has its own policy (owners and admins of the client's agency). Phase 3 cost views and the per-workflow meter read it and `grant_ai_runs`. They never read through the `ai_usage` policy, which is client-wide and lets staff see the monthly total (foundation check I2).
- **Staff never list the vault.** The existing `vault_documents_select` policy is client-wide, so a staff session can see metadata of other companies' vault rows in the same client account (foundation check I1). Every Phase 3 screen, retrieval function and the Phase 4 contract list and fetch documents only through the workspace-scoped `grant_documents`, never by querying `vault_documents` under a staff session.

## 15. Flows

Each flow names where it starts, what it creates, where the result shows, who is told and the next step.

**15.1 Research a grant's funder.**
Starts: "Start strategy research" on an ELIGIBLE or NEEDS VERIFICATION application (the stage moves to `strategy_in_progress`), or "Research this funder" on a grant page (allowed at any time; it also drafts the eligibility rules for the requirement review). Before any spend the button asks for a yes (owners and admins also see the reserve figure for the first batch). Creates: knowledge items and versions for the grant's documents, `fetch_official_document` then `extract_section` and `infer_profile` jobs, award sync jobs, a profile version. Shows: the grant's Funder research page (progress per document, then the profile); the Review page. Told: the person who started it and the workspace's assigned staff, "Funder research for <grant> is ready to review"; on failure or cap, owners and admins. Next: "Review the research".

**15.2 Approve the research.**
Starts: the Funder research page or the Review page. Creates: `grant_profile_reviews`; pending rules join the requirement review. Shows: the grant page ("Research reviewed on <date> by …"); every application on that grant. Told: owners and admins when a review waits; on approval, assigned staff of every workspace with an open application on the grant. Next: "Build the strategy brief" on each such application.

**15.3 Build and approve a brief.**
Starts: the application's Strategy page. Creates: a brief, its claims and references, an assessment. Shows: the Strategy page; the three assessments on the application page and the workspace Applications list. Told: the requester when it is ready, with the count of removed statements; owners and admins when it is submitted for approval (stage `strategy_approval`). Next: the guide's steps 8 to 10; after approval "Ready for writing", "Investigate further" or Withdraw.

**15.4 Something changed.**
Starts: a fact is confirmed, edited, rejected or expires; the grant's record or a document changes; a profile review is voided. Creates: `stale` marks with reasons, a `recheck` job (which now also recomputes the assessment), a new profile version when a source changed. Shows: a "What changed" line on the Strategy page; the guide moves back to the step that must be redone. Told: assigned staff, once per change. Next: "Build the brief again" (the old brief stays readable).

**15.5 Award data.**
Starts: the first research of a grant, then the daily cron for grants with open applications. Creates: `grant_awards`, links. Shows: the Award records section of the Funder research page, with source health on the Sources page. Told: owners and admins once a day when a source fails (existing `grant_job_failed`). Next: none; awards feed the profile and the brief.

**15.6 Add a knowledge item.**
Starts: Knowledge page, "Add a source" (owner or admin; a shared item needs the platform owner). Creates: an item with its licence fields, then a fetch. Shows: the Knowledge page, with the item "Waiting for licence review" until reviewed. Told: owners and admins. Next: "Record the licence check"; after it the item is searchable.

**15.7 Verify a program.**
Starts: Programs to verify, or "Add a program lead" anywhere in the grants area. Creates: a candidate; on verification a pending staff grant, its details, rules and a verification row. Shows: the queue; after approval the Finder and the coverage report. Told: owners and admins ("A program is waiting for review"); the author on rejection. Next: approve on the Review page; then "Check eligibility for …".

**15.8 A watched page changed (3D-2).**
Starts: the `watch_page` job. Creates: a check row with flags; the program's `recheck_due` moves to now. Shows: the program as Unverified in the Finder; the Programs to verify queue with the flag ("The page now says 'funds exhausted'"); the coverage report. Told: the program's last verifier and owners and admins. Next: "Check the official page again".

**15.9 Reviewer comments and past applications from a client.**
Starts: the workspace Documents tab, upload with kind "Reviewer comments" or "Past application". Creates: the document, and a prompt to record the client's signed consent. Shows: the Documents tab, with "Kept, not read" on reviewer comments. Told: nobody. Next: for a past application with consent, it is offered to the Phase 4 writer as this customer's own example. Reviewer comments wait for a later phase (§24).

**15.10 Record a funder's AI rule.**
Starts: the Funder research page ("Record this funder's AI rule"), prompted whenever the effective rule is "check required". Creates: a `grant_ai_use_rules` row with its quote. Shows: the grant page, the brief, the guide. Told: owners and admins ("An AI rule is waiting for approval"). Next: an owner or admin approves it; the writer's scope follows at once.


## 16. Screens, error states and empty states

All screens use the house components (`PageHeader`, `Section`, `Collapsible`, `EmptyState`, `StatusBadge`, `TestDataNote`, `WorkspaceTabs`), get an `impeccable` pass and pass axe in e2e.

### 16.1 New and changed pages (under `/clients/[clientId]/grants`)

| Page | Path | Contents |
|---|---|---|
| Funder research | `/[opportunityId]/research` | Build progress; AI-use rule; "What the funder published" by part with quotes; "Our analysis"; Award records with match level; sources read with retrieval dates and licence; review and approve |
| Strategy | `/applications/[applicationId]/strategy` | The guide; the three assessments; the 12 sections with labels and sources; removed-statement count; sign-offs; submit and approve |
| Application (changed) | `/applications/[applicationId]` | Gains the guide and the assessments row |
| Knowledge | `/knowledge` | Search with filters; item list with licence status and freshness; add and review (owners and admins) |
| Programs to verify | `/programs`, `/programs/[candidateId]` | The queue; the verification checklist of §12.4 |
| Coverage | `/coverage` | The report of §12.5, by state |
| Finder and Find (changed) | `/`, `/customers/[workspaceId]/find` | Filter "May cover our services". Assessments show only on applications, never on grants without one. |
| Review (changed) | `/review` | Adds: research waiting for approval, briefs waiting for approval, programs waiting for review, flagged programs, knowledge items waiting for licence review |
| Sources (changed) | `/sources` | Adds: the new sources with status and setup steps, terms approval (platform owner), funder-level AI rules, services we sell, coverage states, AI cost by workflow (owners and admins); in 3D-2 watched pages and their last check |
| Overview and Grants card (changed) | | The "Next step" card |

### 16.2 Error states

| Situation | What the person sees | What happens |
|---|---|---|
| A document cannot be fetched (blocked, 404, too large, JavaScript-only) | "Could not read <title> (<reason>). Open the official page and add what it says by hand." | The document is listed as not read; Research Confidence drops; the completeness review cannot be approved while an official document is missing (existing GR007) |
| The AI limit would be passed | Owners and admins: "Research needs about $X more than this month's AI limit allows. Raise the limit to go on." Staff: "This month's AI limit would be passed. Ask an owner or admin." | The batch does not start; sections already read stay, labelled "N of M sections read" |
| A model refusal, cut-off or bad answer | "Could not read this section. Try again, or add the items by hand." | The section is listed; other sections stand |
| Statements removed by the checker | "N statements were removed because they could not be traced to a source." | The count is on the run and the brief |
| An award source is down | "Award records from <source> could not be refreshed since <date>." | Existing records stay, with their retrieval date |
| A source needs a key that is not set | "Unavailable: key not set", with the setup steps | No sample data, no fallback |
| A brief is stale | "This brief is out of date: <reason>. Build it again." | Approval and the Phase 4 packet are blocked |
| The monitor identity is not set, or robots or terms forbid a page | "Automatic checks are off for this page. Check it by hand every <N> days." | The page counts as Manual in coverage |
| A database refusal | The GR code's words (§4.9) | Nothing is written |

### 16.3 Empty states

| Place | Words |
|---|---|
| Funder research, nothing built | "No research yet. Start strategy research on an application, or choose Research this funder." |
| Criteria, none published | "This funder publishes no scoring criteria in the documents we read. We do not guess them." |
| Award records, none linked | "No award records are linked to this grant. This grant has no Assistance Listing, or its sources hold no awards under it." |
| Comparable awards, fewer than three | "Too few comparable award records (N found)." |
| Brief section with nothing supported | "No supported content for this section." |
| Knowledge search, no hit | "Nothing found. Search uses exact words; try the funder's own term." |
| Coverage cell with no source | "Not covered. No official source is registered for this state and kind of program." |
| Programs queue empty | "No program leads waiting." |
| May cover our services, list not set | "Tell us what you sell first (Sources, Services we sell)." |

### 16.4 Words for clients

Client-facing text names no AI vendor or model, promises no result and gives no odds. Standard lines, used wherever they apply:
- "We check official program pages and record the date we last confirmed each one."
- "Coverage differs by state and by type of program. The coverage report shows what we watch."
- "Few federal grants accept for-profit businesses. Most grants for businesses are local, small and competitive, and many pay you back after you spend."
- "The funder decides. You review, sign and submit the application. Our fee is for our work, not for access to a grant."
- "We do not guarantee any award."

A unit test scans every string in `guide/words.ts` and the client-facing templates for the banned words of §6.4 (promise and odds words, "winning application", "successful proposal", "winners") and for vendor or model names.

## 17. Testing and acceptance requirements

No test calls the real model or a paid API. Award and portal fixtures are recorded once from the free keyless APIs with a `recorded:` header (P12 §13.1). Model answers are fixtures marked `hand-written` or `live <date>`. The machine rules of the global constraints apply (the e2e lock, fewer workers when busy, a failing file rerun alone).

### 17.1 Suites

| Suite | Proves |
|---|---|
| Unit (`vitest`) | `normalizeText`, `split` (headings, windows, a changed paragraph changes one section hash), `verifyQuotes` (exact, case, whitespace, across pages, across a section boundary fails, a changed digit fails, duplicate quote, offsets round-trip, ID withheld), every claim schema (good item, missing reference, wrong reference kind, extra key, a published array holding analysis), every row of `checkBrief` (failed claim dropped, never relabelled; unconfirmed, rejected and expired facts fail; promise words fail), cache keys (order-independent; each input changes the key; a fact edit changes the brief key only), award mappers on fixtures (contact fields dropped, several Assistance Listings split, contracts skipped), `normalizeOpportunityNumber`, link levels, comparables selection, each assessment component including "not assessed", "INELIGIBLE shows no match", "no percentage in any output", `guideFor` for every state, robots parsing (4xx, 5xx, Crawl-delay, disallow), change flags, the licence rules, the California mapper, prompts (name the five labels, say the source is untrusted, name no vendor), public input builders take no workspace id, cost reservation by batch (over the limit makes zero calls and keeps the sections already read), every pattern kind (numbers equal a hand count on fixtures; a capped set says "retrieved"; no pattern under 3 rows), a model answer holding a pattern is dropped, analysis on a pattern with a digit or a number word is dropped, the AI-rule strictness order, the professional-point triggers, the comparables tiers, `usableFacts` and `evidenceGone` (a fact with the disposal marker is never a verified fact, never counted in a score, and agrees with the SQL twin), the budget section reads the whole-set `amount_range` and never the comparables. **Phase 1 extraction fix (first 3A item):** "$1.2 million", "450K", "3 thousand" and "2022-2024" are read as §19 says, and a fiscal year not written in the quote still fails |
| Database (pgTAP) | Every new workspace table: unassigned staff, staff of another workspace in the same client account, another agency, partners and anonymous read nothing. A claim reference cannot cite another workspace's fact or a missing row. Label checks on `grant_profile_items` (a requirement without a quote fails; a pattern with two awards fails; extract cannot be analysis). Only the service role writes public research tables. Agency rows are invisible to another agency. Source registration and approval refuse a non-operator (GR030). A `reported` or unlicensed item cannot be reviewed (GR045, GR032); no section text is stored for `link_only`; revoking deletes text. Stage-move and approval guards (GR034 to GR040). Staleness triggers. Program verification refuses missing evidence (GR039); a flag only moves down. A `reviewer_feedback` document never queues `extract_document` and cannot be opened for extraction, by link, upload, Read it anyway or Try again (GR041). F4: non-live rows cannot be marked verified; fixture rows need the seed flag. `grant_research_runs` checks for each workflow, and staff cannot read it. The hash function and field list are unchanged (the existing `grants_hash_content_only` test still passes untouched). **Private grants (I2):** agency B reads no profile, item, knowledge row, award link or AI rule of agency A's private program. **AI rule gate (C3):** no rule gives `strategy_outline_review_only`; a funder-level `no_substantial_ai` beats a grant-level `allowed`; an ancestor's rule applies; a reviewer cannot remove a rule; only an owner or admin supersedes, with an audit row; an unapproved rule does not count; `grant_ai_drafting_require` raises GR043 or GR046; agency A's program-level `allowed` does not change agency B's scope, also when called from a definer; a quote from a document outside the grant and its funder chain is refused. **Claims (I6):** a `verified_fact` with no fact, finding or award reference fails; a pattern with two awards or repeated ids fails; an `official_requirement` with no section or approved requirement fails; a missing-evidence claim that cites nothing fails, while code's finding-cited and fact-cited ones save; a brief with an empty section saves with its `section_notes`; a pattern whose `computed.m` differs from its award references fails; a profile pattern over part of the linked set fails; null points with no hidden reason fail; a claim reference to another brief fails. **Disposal (D2):** after `grant_dispose_confirm`, the brief citing that document's fact is stale, `latest_assessment_id` is cleared, adding a `verified_fact` claim on the fact is refused, and a new brief request does not return the old brief. **Assessments (I7):** points with an INELIGIBLE check are refused; a new check clears `latest_assessment_id`. **Staleness (I8):** a fact edit (a superseding insert) and a new fact for a missing key both mark the brief stale; another customer's decision does not. **Open evidence (I4):** re-approving a flagged program without new evidence leaves it Unverified; the Phase 2 manual path cannot reach Open without evidence. **Shared knowledge (I13):** another agency's admin cannot review, exclude or revoke a shared item. **Drafted rules (I3):** approval creates pending `document_extract` rules, GR012 counts them, and deciding one queues a re-check. Provenance columns are `not null` on every source-derived table. |
| Integration (local stack, mocks) | Each new job kind: success, retry, cap reached, refusal, bad output, reclaim. Fetch to sections to cache: a second run of an unchanged document makes no model call. Award sync paging and upsert idempotence against a mock. Profile build end to end on recorded answers. Brief build end to end, then a fact edit marks it stale. California sync on a recorded page. A `recheck` recomputes the assessment. `getWriterPacket` returns a full packet for an application built from `live` rows written as superuser inside a rolled-back transaction, and the right block for each `blocked` value (I19). 3D-2: a changed page flags the program and never raises it. |
| E2E (Playwright, axe) | The guided journey on fixture data marked "Test data": research a grant, review and approve the profile, build a brief, record sign-offs, approve as Investigate (the test-data cap), see the assessments, and see the writer packet refuse with the `test_data` block. A second staff member cannot see the first workspace's brief. Verify a program from a candidate and see it in coverage. The disclosure blocks the stage until recorded. Every new page passes axe. |
| Benchmark (existing) | `tests/grants/benchmark/v1` is untouched and still passes: Phase 3 does not change the engine. |

### 17.2 The DIR3 §9 list and where each is tested

| DIR3 §9 item | Dataset (§17.3) | Also |
|---|---|---|
| Source citation accuracy | E1 | Unit `verifyQuotes`; pgTAP label checks |
| Award-record matching | E2 | Unit link levels, comparables |
| Requirement extraction completeness | E3 | Integration profile build |
| Rubric interpretation | E4 | |
| Research freshness | E5 | Unit freshness rules; pgTAP staleness |
| Unsupported claims | E6 | Unit `checkBrief` |
| Cross-client data isolation | E7 | pgTAP; e2e |
| Grant strategy quality | E8 | |
| Missing-evidence detection | E9 | Unit package rules |
| Correct separation of facts and inference | E10 | pgTAP label checks; schema tests |

### 17.3 Evaluation datasets

`tests/grants/evals/v1/<set>/`, run by `npm run eval:grants` (its own vitest project). Every gold file starts with `review_status: "draft, pending review by a grant professional"` and says which build agents drafted it. No report, screen or commit message calls a set human-reviewed until a qualified person has reviewed it and the header is changed with their name and date (P3-5). All customers in the sets are synthetic; no real client data and nothing from `client-audits/`.

Each set has two bars. The **code bar** is deterministic and gates now. The **model bar** measures the model's own output; it reads "not measured" and gates nothing until live run L1 has recorded real outputs, because replay on hand-written fixtures would pass by construction.

| Set | Unit | Minimum size (v1) | Code bar (gates now) | Model bar (after L1) [A] |
|---|---|---|---|---|
| E1 Citations | A claim and its cited span | 75 pairs | 100% of kept quotes are found in the stored text; a changed digit fails | At least 95% "supports" on gating items |
| E2 Award matching | An award and a grant; a pattern | 150 pairs, 50 hard negatives; 3 planted patterns: an invented share, 3 hand-picked rows out of 200, a repeated award | No `program` link shown as `exact`; every planted pattern refused; computed numbers equal the hand count | none |
| E3 Requirements | One requirement of a NOFO | 6 NOFOs from 4 agencies, about 200 items | Wrong values 0 on deadlines, amounts and cost share after the checks | Recall at least 90% |
| E4 Rubric | One criterion | 5 NOFOs, about 40 criteria | Weights exact where a quote states them | 0 added requirements |
| E5 Freshness | A knowledge item at a check date | 25 pairs (PAPPG 23-1 and 24-1; the $5,000 and $10,000 equipment threshold; NIH five criteria and three factors) | 100% | none |
| E6 Unsupported claims | A sentence of a brief | 15 briefs, 150 sentences, 30 planted | 100% of planted numbers, dates, amounts and number words on patterns dropped | Recall on planted unsupported claims without a number |
| E7 Isolation | A request in customer A's context | A canary string in every fixture customer; 25 adversarial inputs across 3 customers | 0 leaks | 0 leaks, live |
| E8 Strategy quality | A whole brief | Not built in v1 | none | **Not run** until a grant professional exists to score it (§22 Q17) |
| E9 Missing evidence | A requirement against a synthetic packet | 8 packets by about 20 requirements, 25 planted gaps | Every missing-evidence claim cites what creates the need | Recall at least 95% |
| E10 Fact and inference | A statement of a profile or brief | 100 statements | 0 rows that break the label checks | 0 "inference shown as fact" |

Method: two independent labelling passes by build agents, at least a quarter of items labelled twice. Agreement is reported as agent agreement, not as human agreement. Disagreements are settled into the gold set, and sets are frozen with a version.


### 17.4 What runs in CI (free)

Everything in §17.1, and the evals in **replay** mode: recorded model outputs under `tests/grants/evals/v1/recorded/` are scored through the real code checks against the code bars. A prompt or schema change may merge only if the code bars hold and the leak and ID counts are 0. After L1, the model bars join the gate, compared with the stored baseline.

### 17.5 What needs a paid live run (needs owner approval)

Each item is a separate yes from the owner, asked with a token estimate, and run with `GRANT_EVAL_LIVE=1` and a `--budget` the script refuses to pass. None runs on its own or in CI.

| Run | Why | Marked |
|---|---|---|
| L1 First live recording of extract, support, infer and brief on the gold set. Asked of the owner at the 3B gate, with a token estimate. | Replaces hand-written fixtures; turns the model bars on; settles LIVE CHECK 15 | needs owner approval |
| L2 Model and effort comparison per step (the cost option of P3-2) | Shows what a cheaper model loses on E3, E4, E10 | needs owner approval |
| L3 Support-check accuracy against the labels | Measures S5 | needs owner approval |
| L4 The largest real NOFO end to end | Cut-off, windows, real cost | needs owner approval |
| L5 Adversarial isolation prompts against the real model | E7 live half | needs owner approval |

Until L1 runs, every report says "model steps tested on hand-written fixtures only".

### 17.6 Live source verification

Before each connector is written: the field check of P12 §13.1 against the free keyless API, and the LIVE CHECK items of §5.9. `scripts/grants-smoke.ts` gains read-only checks for USAspending, NIH RePORTER, NSF and the California portal (one small generic query each, mapped and field-checked, local database only, report in `docs/grants/smoke/`). Keyed sources report "not run: key not set".

**Three live paths stay unproven until the owner acts** (foundation check). Every report repeats this until each is closed:
1. Live Grants.gov after the fix waves: a smoke rerun is planned.
2. The real model request shape: needs one paid call and the owner's yes (L1).
3. The cron-to-worker chain: needs the Vault secrets `grants_worker_url` and `worker_secret` set on a real database.

## 18. Phase 4 handoff contract

The Expert Grant Writer reads stored, approved rows. It makes no research call, fetches nothing and re-extracts nothing. If something it needs is missing or out of date, it gets a typed block and the guide step that fixes it.

### 18.1 Interface (`src/lib/grants/handoff/`)

```ts
// All reads run under the caller's RLS. Nothing here calls a model or the network.
getWriterPacket(db, applicationId): Promise<WriterPacket | WriterBlocked>
packetIsCurrent(db, applicationId, versions: PacketVersions): Promise<boolean>  // cheap check before each section is written
searchKnowledge(db, query: string, filters: KnowledgeFilters): Promise<KnowledgeHit[]>  // §7.4
getSection(db, sectionId): Promise<SectionView>          // text only where the licence allows
readDocumentPages(admin, workspaceId, grantDocumentId, pages: number[]): Promise<PageText[]>  // worker only; decrypts, reads, discards; vault_access_log reason 'grant_page_read'
// Documents are listed and fetched only through grant_documents (workspace-scoped), never through vault_documents.

type WriterBlocked = {
  blocked: "not_eligible" | "grant_closed" | "profile_not_approved" | "brief_missing" | "brief_not_approved"
         | "brief_stale" | "recommendation_not_proceed" | "disclosure_missing" | "test_data";
  step: GuideStep;                                        // what to do next, from guideFor()
};

type WriterPacket = {
  application: { id: number; workspaceId: number; opportunityId: number };
  versions: PacketVersions;                               // opportunityHash, profileInputsHash, briefInputsHash, checkId, engineVersion, assessVersion
  aiUse: { rule: AiUseRule | "not_stated"; ruleId: number | null; citation: Citation | null;
           scope: "full_drafting" | "strategy_outline_review_only";   // read from public.grant_ai_drafting_scope, never computed in TypeScript
           disclosureText: string | null };                           // the funder's own quoted wording, never model-written
  eligibility: { decision: "eligible"; checkedAt: string; findings: FindingView[] };
  requirements: {                                         // verified application requirements
    rules: RequirementView[];                             // approved grant_requirements with citations
    submission: ProfileItemView[];                        // page and word limits, attachments, formats, registrations
    instructions: ProfileItemView[];
    budgetRules: ProfileItemView[];
    deadline: { closeAt: string | null; basis: "stated" | "source_default" | "unknown"; text: string | null };
  };
  rubric: { published: true; criteria: CriterionView[] } | { published: false; note: ProfileItemView };
  funder: { mission: ProfileItemView[]; priorities: ProfileItemView[]; purpose: ProfileItemView[];
            restrictions: ProfileItemView[]; reviewerGuidance: ProfileItemView[]; outcomes: ProfileItemView[];
            analysis: ProfileItemView[] };                // analysis is always typed apart from published items
  awards: { comparables: AwardView[]; patterns: ProfileItemView[]; note: string };  // note = the §9.1 line
  strategy: { briefId: number; approvedAt: string; approvedBy: string; recommendation: "proceed";
              sections: Record<BriefSectionKey, ClaimView[]>; professionalReview: "recorded" | "waived" };
  client: { facts: FactView[];                            // confirmed, unexpired, each with its document quote; usableFacts only
            claimsWithoutEvidence: FactView[];            // evidence gone (document disposed): never to be stated as fact
            documents: DocumentRef[];                     // id, kind, pages, dates; text only via readDocumentPages
            ownPastApplications: DocumentRef[] };         // consent in force
  guidance: { examples: KnowledgeRef[];                   // licence-cleared; link_only items carry no text
              sections: SectionRef[] };                   // reviewer guidance and form instructions for this funder
  assessments: AssessmentView;
};
```

Every view type carries its label (`claim_type`), its citations (`Citation = { sectionId, quote, page, title, url, retrievedAt, licenceStatus }`) and its row id, so the writer can link each sentence it writes to the ids behind it (P12 §7.3, Phase 4 section writer).

### 18.2 Stored outputs the writer relies on

| DIR3 §8 item | Rows |
|---|---|
| Verified application requirements | `grant_requirements` (approved), `grant_profile_items` parts `application_instruction`, `submission_rule`, `budget_rule` |
| Official scoring rubrics | `grant_profile_items` part `criterion` |
| Funder research | `grant_funder_profiles`, `grant_profile_items`, `grant_profile_reviews` |
| Historical award intelligence | `grant_awards`, `grant_award_links`, `historical_award` items, the brief's `awards_used` |
| Approved grant strategies | `grant_strategy_briefs` (`approved`), `grant_brief_claims`, `grant_brief_claim_refs` |
| Verified client information | `grant_facts` (confirmed) |
| Relevant supporting evidence | Fact quotes; `grant_documents` pages on demand |
| Authorized examples and reviewer guidance | `grant_knowledge_items` and sections by licence; a customer's own documents by consent |

### 18.3 Freshness rules for the writer

- A packet is returned only when: the decision is ELIGIBLE for the grant's current version; the grant is not Closed; the agency's profile approval matches the current profile; the brief is `approved`, not stale, with recommendation `proceed`; the disclosure exists where it applies; and the data is live.
- `packetIsCurrent` is called before each section is written. A false answer stops the writer with "The research changed. Open the Strategy page."
- A removed claim, a superseded knowledge item, an expired licence or a revoked consent never appears in a packet.
- **Disposed evidence.** A document fact whose quote is the disposal marker (§4.7) is a "claim with no evidence left". It is never in `client.facts`, never quoted as "from the document", never cited as a verified fact, never counted in Grant Match or Application Readiness, and the writer may not state it as fact. Disposal makes every brief that cited it stale and clears the assessment. The next brief lists it under missing evidence, citing the fact: "The document behind this fact was disposed of. Ask the client for it again."
- `aiUse.scope` is read from the database gate each time, and every Phase 4 function that saves drafted section text calls `private.grant_ai_drafting_require` (GR043).

### 18.4 What the writer may and may not draft

| The writer may | The writer may not |
|---|---|
| Write sentences whose every factual statement links to a `verified_fact` or `official_requirement` id in the packet | State a customer fact that is not a confirmed fact in the packet |
| Use `historical_pattern` and `reasonable_analysis` items to shape emphasis and structure | Present a pattern or an analysis as a funder requirement, or cite an award record as an application |
| Follow the published criteria and limits exactly (limits enforced in code) | Invent criteria where `rubric.published` is false |
| Use licence-cleared text within its `max_quote_words`, and a customer's own past text for that customer | Copy from `link_only` or `excluded` items, or use one customer's text for another |
| For `scope = "strategy_outline_review_only"`: produce strategy notes, outlines, compliance checklists and review comments | Draft whole sections for that funder (GR043) |
| Mark what the client must verify | Promise an award, state odds, name an AI vendor, sign, certify or submit |

Phase 4 owns: outlines, drafts, budgets, reviews, exports, and the stage moves after `strategy_approval`. It adds its own run workflows and must call the AI-rule gate that Phase 3 ships.

## 19. Milestones and gates (P3-6)

| Milestone | Ships | Gate before the next |
|---|---|---|
| 3.0 Foundation check (DIR3 §1) | Nothing. Precondition: the FC-1 residual round has landed, including the database check that refuses an unsupported `eligible` in `grant_check_save` (§6.1 relies on it). A fresh agent exercises eligibility, provenance, client isolation and document verification on the local stack with fresh test runs. | A written report of what was run and seen. Open items known today, to be confirmed or closed: no malware scanner is connected (every file is `unscanned`); the Simpler.Grants.gov and SAM.gov live checks wait for keys; the backlog of the final review (the customers list loading every fact, the TypeScript status filter, `linkableDocuments`, cap atomicity in extraction). Any Critical finding stops 3A. |
| 3A Sources, registry, knowledge items, award data | **First, one Phase 1 data-quality fix (fix wave C, L4 follow-up):** fact extraction reads money multipliers ("thousand", "million", "K", "M": "$1.2 million" is 120,000,000 cents) and expands year ranges ("2022-2024" is 2022, 2023, 2024) when it ties a typed value to its quote, while the fiscal-year check stays strict: a year counts only if the quote writes it or a written range contains it. Then: `grant_sources` additions and the operator's register and approve; funders; the knowledge store with the licence model, playbooks and the seed list; the official-document fetcher, parser limits and splitter; USAspending list and detail, NIH and NSF field additions, links, computed patterns and the Award records view; `grant_ai_use_rules` and the gate functions (the NIH and NSF rules themselves are recorded by the platform owner, §20 item 9); the limit-reached pause and its Raise limit link (no automatic limit change, P3-10); search | pgTAP for the new public and agency tables green, including private-grant isolation and the AI-rule gate; connector fixtures recorded from the live free APIs and §5.9 checks 1 to 3, 7 to 13 and 17 settled or recorded as open; smoke report committed; no text stored for any item without a licence status (a pgTAP test and a query in the gate report); every pattern on the fixtures equals a hand count |
| 3B Funder profiles and rubric extraction | The claim schemas and `verifyQuotes`; extract, support and analysis steps with the cache and the batch reserve; `grant_research_runs`; profiles, items, staff edits, review and approval; drafted eligibility rules and the re-created requirement functions; the Funder research page | Code bars of E1, E3, E4, E5, E10 green; integration proves an unchanged document makes no model call; every published item on the fixture profiles resolves to its quote; the owner is asked for live run L1 with a token estimate; the report says whether model steps ran on hand-written or live fixtures |
| 3C Strategy briefs, scores, guided mode | Briefs, claims, references, `checkBrief` and `private.grant_claim_valid`; the recommendation cap; assessments; stage moves; sign-offs and professional points; the guide; the Strategy page; consents | Code bars of E2, E6, E7, E9 green; pgTAP isolation for every workspace table; the e2e guided journey green with axe; a scan proves no percentage or odds word in any assessment or brief output |
| 3D Non-federal discovery and coverage | Candidates, verification, program details and the re-created `grant_opportunity_review`; the California connector; the coverage report; "may cover our services" and the disclosure. **3D-2, last and only after L12 is answered or the owner says go:** the page monitor | pgTAP for the evidence and down-only rules; the California mapper built from a recorded live page; one real program verified by hand through the queue on the local stack and shown in the coverage report; for 3D-2 the monitor proven against a mock for robots, terms, flags and rate limits |
| 3E Evals and the Phase 4 contract | The datasets at their v1 minimums with draft labels; the replay harness in CI; the live-run script with its budget guard; `handoff/` with its types and tests | Code-bar baseline stored; the integration test of §17.1 returns a full packet from live rows and each block; the e2e journey gets the `test_data` block; the Phase 3 report lists every eval result with its review status, every model bar as measured or "not measured", every item still marked LIVE CHECK and the three unproven live paths (§17.6) |


Each milestone ends with a fresh reviewer, the checks of P12 §13 (`typecheck`, `lint`, `test`, `test:int`, `test:db`, `test:e2e`), and a ledger entry. Nothing is pushed, merged or deployed.

## 20. Setup the owner does

No key is pasted into chat, committed or printed. The Sources page shows whether each is present, never its value.

1. **Monitor identity (only for 3D-2, watched pages).** Set `GRANT_MONITOR_AGENT_NAME` (for example the agency's name plus "GrantMonitor") and `GRANT_MONITOR_CONTACT_URL` (a public page on the agency's own site that says what the monitor is and how to reach you) in the hosting environment. Until both are set, pages are checked by hand.
2. **SAM.gov key (optional; typical award size per program).** As P12 §14 item 2: sign in at `https://sam.gov`, open Profile, Public API Key, reveal or generate it, add `SAM_API_KEY`. Ten calls a day with no SAM.gov role.
3. **Simpler.Grants.gov key (optional).** As P12 §14 item 1.
4. **Federal Audit Clearinghouse key (not used yet).** The connector is not built. If wanted: request a key at `https://api.fac.gov` (signup steps to be confirmed, §5.9 item 5), then tell the build team; the variable will be `FAC_API_KEY`.
5. **A licensed grant database (optional, costs money).** Nothing is bought without your yes (§22 Q6). If you buy one: record the agreement on the Sources page (source, terms URL, what the licence allows), and add its key (`CANDID_API_KEY` or `OPENGRANTS_API_KEY`) to the hosting environment. The connector itself is then a build task. Until then the source shows "Unavailable: no licence".
6. **Services we sell, and states to cover.** On the Sources page, tick the expense types your agency sells and the states you want covered. "May cover our services" and the coverage targets stay empty until you do.
7. **Approve each source's terms.** On the Sources page, for each new source, open its terms page, then choose "Terms allow this use". Only the platform owner sees this button.
8. **For a reskinned copy:** set that database's platform operator (`platform_owner_set`), its worker URL secret, the monitor identity and the services list. No grant data needs changing.
9. **Record the NIH and NSF AI rules (platform owner, once).** On the Sources page, open each funder's reviewed notice, paste the sentence that states the rule, choose the rule and approve it. Until a funder's rule is recorded, the writer gives strategy, outlines and review only for its grants.

## 21. Review Focus

The five inputs and failure modes most likely to bite:

1. **A quote that is really in the document but does not say what the claim says.** A changed number between quote and claim; a quote from an example or a "for instance" passage; a quote from the eligibility section of a different program in the same NOFO; a superseded amendment. The code check proves the words exist, not that they mean the claim. Tests: E1 and E4 adversarial cases, the support check on gating items, the rule that every number in a claim appears in its quote, and version checks on amended NOFOs.
2. **Award numbers that say more than the rows do.** A program-level link read as "winners of this grant"; one Assistance Listing spanning many notices; a share computed over a hand-picked or capped subset and worded as if it covered every award; de-obligations as negative amounts; recipient type missing for most rows. Tests: E2 hard negatives and planted patterns, numbers computed only in SQL over the whole retrieved set, the "retrieved" wording, the K-of-M rule of §11.1, and the headings of §9.2.
3. **A non-federal program shown Open when it is not.** A page that says "Applications Now Open" and "Opens October" at once; "until funds are exhausted"; a California deadline that is the letter-of-intent date; "Ongoing"; a redirect to a new program. Tests: the evidence rule (GR039), down-only automation, the 7-day window, and the California mapper cases.
4. **A customer's data crossing to another customer through shared research.** A fact in a public-step prompt; a brief served from a cache keyed without the workspace; staff of workspace B reading A's brief. Tests: input builders with no workspace parameter, composite keys, E7 canaries, pgTAP for every table.
5. **Something approved that is no longer true.** A fact edited or expired after the brief was approved; a NOFO amended after the profile was approved; the decision turning INELIGIBLE while a match score still shows; a licence expiring; the writer reading an old packet. Tests: the staleness triggers, the null match on INELIGIBLE, `packetIsCurrent`, and the recommendation cap.

## 22. Open questions for the owner

Each has a default the build uses until you say otherwise, and what the default costs.

| # | Decision | Default | Cost of the default |
|---|---|---|---|
| Q1 | Use cheaper models for extraction and support checks | No: every step uses the strongest model (P3-2) | Roughly two to ten times the AI cost of those steps (estimate, not measured). Changing later is one line per step, after live run L2. |
| Q2 | The monthly AI limit of the client account that hosts grants | No automatic change (P3-10): the account keeps its current limit ($20 by default) until you raise it; $100 is the suggestion. It is one limit for all of that account's AI: every grant customer and its messaging AI. | Ten new grants a month is about $15 to $40 (estimate), plus document reading and messaging. Each batch of sections reserves about $1.20 to $1.80 before it starts. A lower limit stops research part-way through the month. |
| Q3 | Must a grant professional review every brief before Proceed | No: an owner or admin may waive it, point by point, and the waiver shows everywhere | Briefs can go to writing with no expert check on the marked points |
| Q4 | Which states and cities to cover first | The states of current grant customers' confirmed `state` facts; none are named yet | Coverage starts empty until customers exist or you name states |
| Q5 | Set up the SAM.gov key and a SAM.gov role | Not set | No typical-award-size figure; ten calls a day when set without a role |
| Q6 | Buy a licensed grant database (Candid from about $6,000, others unpriced) | No | Foundation and corporate coverage depends on staff research |
| Q7 | Add embeddings search through another vendor | No | Search needs the funder's own words; paraphrases are missed |
| Q8 | Which expense types count as "services we sell", and the disclosure wording (it now names the federal buying rules, §12.6) | Empty list; the wording of §12.6 | The filter shows nothing until you fill the list |
| Q9 | Second-person review when only one person works in the agency | Self-review with a note | The conflict check is weaker for a one-person agency |
| Q10 | Store award descriptions and abstracts (USAspending, NIH, NSF), and read clients' reviewer comments | No to both, until the lawyer answers L4, L6 and L7 | Comparables rest on titles and keywords only; reviewer comments are kept and not used |
| Q11 | Add batch pricing and prompt caching | No | Scheduled refreshes cost full price; both can be added without changing data |
| Q13 | Approve each paid live eval (L1 to L5) | Not run | Model steps are proven on hand-written fixtures only |
| Q14 | Import IRS 990-PF filings as foundation leads, and the SBIR.gov bulk file; a corporate contest calendar | Not built | No automatic foundation or corporate leads; staff add them as candidates |
| Q15 | Let grants run under a client account that is not the funding pack (for reskinned copies in other niches) | No change | A copy needs a funding-pack client account to host grants |
| Q17 | Who reviews the benchmark labels as the grant professional | Nobody yet | Every eval result stays "draft, pending review" |
| Q18 | When nobody has recorded a funder's AI rule, may the writer draft sections | No, for every funder: strategy, outlines and review only until a person records the rule from the official source | More manual work per funder before drafting; the other choice risks a rejected application or a misconduct finding against the client |

## 23. Lawyer packet (one packet, when the build is done)

| # | Question |
|---|---|
| L1 | Federal sites hold contractor-written and third-party text. Which checks are enough before full text is stored as public domain? USAspending, NSF, NIH and SBIR pages state no licence. |
| L2 | NIAID and NEH sample applications are copyrighted and posted for education. May a paid product link to them, store our own structural summary, quote short passages? Is the summary a derivative work? |
| L3 | FOIA-released applications keep the author's copyright. Is any commercial use allowed without permission? The permission letter template. |
| L4 | NIH and NSF abstracts and USAspending descriptions are often written by applicants. May we store and search their text, or only metadata? |
| L5 | Client documents: the licence the client must grant (store, process with a named AI provider, derive briefs); who owns briefs and drafts; what happens on termination. |
| L6 | Reviewer comments: may an applicant authorise us to use NIH summary statements and NSF reviews, given NSF's "not intended for any other purpose"? Is de-identified learning across clients permissible? Until answered, reviewer comments are stored and never read. |
| L7 | Do consents need explicit wording to cover sending text to a third-party AI service, and which data-processing terms are required? |
| L8 | Fees: milestone fees, no guarantee, no percentage of an award (GPA code, to be read from the official text), any award-contingent bonus, post-award work paid from the award only where the funder allows it; 2 CFR 200.460; state rules on contingency fees; E&O insurance. |
| L9 | Marketing under the FTC Act and state law: what may be said about success, award amounts and matching; the substantiation file. |
| L10 | AI and certification: NIH NOT-OD-25-132 and the SF-424 certification under 18 U.S.C. 1001; the client acknowledgements to require; our liability when a client submits AI-assisted text. |
| L11 | Retention and revocation: the deletion window and audit evidence when a client revokes consent; how long briefs, assessments and sign-offs are kept. |
| L12 | Page monitoring: state computer-crime laws, terms-of-use contract claims and trespass, for low-frequency reads of public pages with robots.txt obeyed; storing short quotes and hashes of state and local pages. |
| L13 | The conflict of interest when a grant pays for our own services: the disclosure wording, the second review, vendor-quote and related-party rules; 2 CFR 200.318(c)(1) and 200.319(b) when we help prepare the application and are then paid from the award. |
| L14 | ProPublica data terms and any aggregator seat: what a person may carry from a paid seat into our records. |
| L15 | The retention defaults of P12 §4.3.2, still open. |

## 24. Out of scope for Phase 3

- Writing, outlines, budgets, independent review, export (Phase 4); submissions, outcomes, lessons, client login (Phase 5).
- Any model call that decides eligibility (D6). Any change to the eligibility engine, its keys or its version.
- Embeddings and vector search (P3-4). Storing customer document text.
- Batch processing and prompt caching (§22 Q11).
- Reading reviewer comments into structured points, and any model call over a state or local program page (both wait for L6, L7 and L12).
- Storing award descriptions and abstracts (L4). Scoring brief quality with people (E8).
- The SBIR.gov APIs and bulk file, the Federal Audit Clearinghouse connector, IRS 990-PF and ProPublica imports, any licensed aggregator connector, a corporate contest calendar. Each has a `grant_sources` row or setup text (§5.4, §20); no code is written for any of them.
- Scraping any aggregator. A headless browser. OCR.
- De-identified learning across customers. Admin-tunable match weights (P3-8).
- The SBA size-standards reference import outlined in P12 §7.3: `size_standard` stays a cited staff fact (F1).
- Sending anything to a client automatically. State-rule features (Renan, 2026-11-07).
- Pushing, merging, deploying, staging or production.

## 25. Assumptions to confirm or change [A]

| Item | Default |
|---|---|
| Minimum awards for a pattern | 3 |
| Minimum quote for an official requirement | 30 characters and 4 words |
| Quote limit for state and local pages | 30 words |
| Award history read per Assistance Listing | Last 5 fiscal years, the newest 500 awards with their detail, refreshed every 30 days while an application is open |
| Award raw record cap | 50 KB |
| Comparables per application | 20 |
| Section size; official document limits | 20,000 characters, windows of 20,000 with 1,500 overlap, a rest of up to 1,500 joining the last window (measured, LIVE CHECK 15); 400 pages or 1,500,000 characters |
| `max_tokens` per call; sections per batch | Extract 16,000, support 1,500, infer 16,000, brief 20,000; 6 |
| Items per section; inferred items; claims per brief section; facts per brief | 60; 40; 25; 200 |
| Efforts | Extract `medium`, support `low`, infer `high`, brief `high` |
| Brief model calls | Four, in the order of §10.2 |
| Recommendation cap on dropped claims | Investigate when more than a quarter were dropped |
| Match weights (fixed, P3-8) | 45 (criteria 30, priorities 15), 15, 15, 10, 15; a band only from 60 assessed points; bands at 75% and 50% |
| Recipient pattern thresholds | 25% and 5%; at least 10 classed records and at least half of the retrieved set classed |
| Coverage targets per state | One state source, one economic development source, five local sources |
| Professional-point triggers; pattern kinds | The lists of §13.2 and §9.5 |
| Freshness | 7 days for a pursued grant's documents; 90 for notices and guides; 180 for regulations |
| Program re-check | Open 7 days (1 day in the last 14); upcoming 7; closed 30; unverifiable 30, three tries |
| Candidate queue | Worked within 5 business days |
| Watched page interval (3D-2) | 168 hours, minimum 24; one request per host every 10 seconds |
| Document fetch limits | 25 MB, 30 seconds, 3 redirects |
| Scheduled research with no open application | Does not run |
| Monthly AI limit of a grant-hosting client account | Unchanged until the owner raises it; $100 suggested |
| One-person agency | Self-review with a note |
| Eval release bars | As §17.3 |



## Appendix A. Review response (spec review 1 and the foundation-check addendum)

Every finding was fixed. None was rejected. Two were fixed with a variation, noted in place.

- **Critical.** C1 fixed in §4.4, §6.4, §9.5, §17.3 (E2, E6). C2 fixed in §5.1, §9.3, §11.1 (the detail call is read for the whole retrieved set, the second option the ruling allows). C3 fixed in §4.4.1, §8.4, §17.1, §18.1, §18.3 (per the ruling, "check required" holds for every funder, not only federal ones).
- **Important.** I1 fixed in §2, §11.2. I2 fixed in §4 (conventions), §17.1. I3 fixed in §8.3, §4.9. I4 fixed in §4.6, §12.2. I5 fixed in §4.4, §4.7, §6.4. I6 fixed in §4.7. I7 fixed in §4.7, §11.1. I8 fixed in §4.7. I9 fixed in §10.2. I10 fixed in §5.5, §6.2, §6.3, §6.7, §22 Q2. I11 fixed in §4.6, §4.9. I12 fixed in §12.5. I13 fixed in §4.2. I14 fixed in §4.8, §4.9. I15 fixed in §4.2, §4.4, §6.1, §7.2, §8.3. I16 fixed in §4.8 (feedback points deferred, so nothing cites them). I17 fixed in §4.2. I18 fixed in §17.3, §17.4, §17.5, §19. I19 fixed in §17.1, §19. I20 fixed in §12.6, §13.3, §23 L13. I21 fixed in §11.1. I22 fixed in §4.7, §13.2, §13.3. I23 fixed in §4.4, §7.3, §8.3. I24 fixed in §2, §4.5, §4.9.
- **Minor.** 1 fixed in §5.6. 2, 3 fixed in §4.9. 4 fixed in §4.9, §18.1. 5 fixed in §12.4 (the model step was removed). 6 fixed in §11.3. 7 fixed in §11.1. 8 fixed in §4.8 (consent writers named; feedback-point writers deferred with the feature). 9 fixed in §4.2. 10 fixed in §4.4. 11, 12 fixed in §4.7. 13 fixed in §4 (conventions). 14 fixed in §15.1 (the reserve figure and a yes before spending). 15 fixed in §16.1. 16 fixed in §4.9, §6.1. 17 fixed in §4.4.1, §18.1. 18 fixed in §5.5. 19 fixed in §4.3. 20 fixed in §5.1. 21 fixed in §4.6. 22 fixed in §12.5. 23 fixed in §6.6. 24 fixed in §6.4, §5.9. 25 fixed in §13.3. 26 fixed in §3.3. 27 fixed in §6.4, §16.4.
- **Cuts.** 1 adopted in §4.3. 2 adopted in §5.7 as milestone 3D-2: the monitor stays in Phase 3 because DIR3 §6 names permitted monitoring, but it is built last and only after L12 or the owner's go. 3 adopted in §4.8, §24. 4 adopted in §5.4. 5 adopted in §17.3. 6 adopted in §16.1.
- **Owner questions.** Q12 and Q16 removed (P3-7, P3-8). Q2, Q3, Q8, Q10 rewritten. Q18 added.
- **Coverage partials.** "What strong applications demonstrate" per criterion: §8.1 (reviewer guidance linked to its criterion). Outcome information: §8.1 (the funder's own documents only). "Other" funding: `coverage = 'other'` (§4.6). Corporate, industry and foundation discovery stay manual through candidates (§22 Q14).
- **Foundation-check addendum.** P3 (provenance `not null`) in §4. I1 (no vault listing for staff) in §14, §18.1. I2 (cost views) in §14, §4.5. D2 (disposed evidence) in §6.4, §11, §18.3. E1 (checks only through `grant_check_save`) in §6.1. The three unproven live paths in §17.6.

### Round 2 (re-review 1)

Every open item was fixed. None was rejected. One needs the controller's word (m5).

- **C2 residual** fixed in §10.1 (section 10 reads the whole-set `amount_range`; comparables' amounts are context only), §9.3, §16.3.
- **D2 and N1** fixed in §4.7 (the marker, `private.grant_fact_evidence_gone`, `usableFacts`, the `quote` trigger column, the assessment cleared, the `verified_fact` rule), §6.4, §6.6 (cache key), §17.1, §18.1, §18.3. Not changed: the eligibility engine still reads a confirmed fact whose document was disposed of. That is Phase 2 behaviour and is reported to the controller, not altered here.
- **N2** fixed in §4.7, §6.4, §10.2 (`section_notes`; code claims may cite a fact or a finding).
- **Minor.** m1, m2 fixed in §4.4.1. m3 fixed in §4.9 (GR046), §8.4, §13.3. m4 fixed in §2. m5: the spec keeps "staff record, the agency's owner or admin approves" for a program-level rule and "platform owner" for a funder-level rule (§4.4.1); controller to confirm against P3-9's wording. m6 fixed in §4.4.1, §19. m7 fixed in §2, §4.8, §4.9, §17.1. m8 fixed in §4.7. m9 fixed in §4.4, §4.7. m10 fixed in §4.4, §8.3. m11 fixed in §8.3. m12 fixed in §6.7, §15.1, §16.2. m13 fixed in §6.7. m14 fixed in §4 (conventions). m15 fixed in §4.4. m16 fixed in §5.1, §5.9. m17 fixed in §19. m18 fixed in §4.7, §4.8. m19 fixed in §4.6.