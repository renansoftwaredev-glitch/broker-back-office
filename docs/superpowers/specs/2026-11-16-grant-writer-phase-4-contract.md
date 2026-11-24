# Grant platform: the Phase 3 to Phase 4 integration contract

Date: 2026-11-16. Contract version: **`writer-packet/1`**. Status: proposed by the Phase 4 session, for Renan's review and the Phase 3 session's agreement. Nothing here changes Phase 3's spec, plan or code.

Parties:
- **Provider**: Phase 3, Advanced Grant Intelligence. Worktree `.claude/worktrees/grant-intelligence-8d6ac1`, branch `claude/grant-intelligence-8d6ac1`. Spec `docs/superpowers/specs/2026-11-15-grant-intelligence-phase-3-design.md` (**P3**), §18 in particular.
- **Consumer**: Phase 4, the expert grant writer. Worktree `.claude/worktrees/grant-writer-p4`, branch `claude/grant-writer-p4`. Spec `docs/superpowers/specs/2026-11-16-grant-writer-phase-4-design.md` (**P4**).

## 1. Principles

1. **Phase 3's §18 interface is the contract, unchanged.** Phase 4 calls `getWriterPacket`, `packetIsCurrent`, `searchKnowledge`, `getSection` and `readDocumentPages` exactly as P3 §18.1 defines them, and the gate functions of P3 §4.4.1. Phase 4 asks for no change to make its first version work.
2. **Read-only extras come from Phase 2 tables** that already exist on both branches (§3). Phase 4 never writes a Phase 2 or Phase 3 table outside the stage column it owns (§7).
3. **Typed and versioned.** Phase 4 validates every packet against its own zod schema `WriterPacketV1` before use. A packet that fails validation is treated as blocked, never patched.
4. **Fail safe.** A missing field that Phase 4 needs, a failed validation, a `WriterBlocked` answer, a stale packet or a gate refusal stops the work with a stated code and the guide step that fixes it. Nothing falls back to a guess, a default value or fixture data.
5. **Fixtures are labelled and fenced.** Until Phase 3's Task 51 ships, Phase 4 runs on hand-written fixture packets that can never pass as live research (§9).

## 2. What Phase 3 provides (P3 §18)

### 2.1 Functions

```ts
// All reads run under the caller's RLS. Nothing here calls a model or the network. (P3 §18.1)
getWriterPacket(db, applicationId): Promise<WriterPacket | WriterBlocked>
packetIsCurrent(db, applicationId, versions: PacketVersions): Promise<boolean>
searchKnowledge(db, query: string, filters: KnowledgeFilters): Promise<KnowledgeHit[]>
getSection(db, sectionId): Promise<SectionView>          // text only where the licence allows
readDocumentPages(admin, workspaceId, grantDocumentId, pages: number[]): Promise<PageText[]>  // worker only
```

SQL, from P3 Task 15:
- `public.grant_ai_drafting_scope(p_application_id bigint) returns table (scope text, rule text, rule_id bigint)`.
- `private.grant_ai_drafting_require(p_application_id bigint)`: raises GR043 (`prohibited`, `no_substantial_ai`) or GR046 (`not_stated`); passes only for `full_drafting`.

### 2.2 The packet shape

As P3 §18.1, quoted here so both sides read one text. `WriterBlocked.blocked` is one of `not_eligible`, `grant_closed`, `profile_not_approved`, `brief_missing`, `brief_not_approved`, `brief_stale`, `recommendation_not_proceed`, `disclosure_missing`, `test_data`, with `step: GuideStep`.

`WriterPacket` holds: `application {id, workspaceId, opportunityId}`; `versions` (`opportunityHash`, `profileInputsHash`, `briefInputsHash`, `checkId`, `engineVersion`, `assessVersion`); `aiUse {rule, ruleId, citation, scope, disclosureText}`; `eligibility {decision: "eligible", checkedAt, findings}`; `requirements {rules, submission, instructions, budgetRules, deadline}`; `rubric` (`{published: true, criteria}` or `{published: false, note}`); `funder {mission, priorities, purpose, restrictions, reviewerGuidance, outcomes, analysis}`; `awards {comparables, patterns, note}`; `strategy {briefId, approvedAt, approvedBy, recommendation: "proceed", sections, professionalReview}`; `client {facts, claimsWithoutEvidence, documents, ownPastApplications}`; `guidance {examples, sections}`; `assessments`. Every view carries `claim_type`, its citations (`Citation = { sectionId, quote, page, title, url, retrievedAt, licenceStatus }`) and its row id.

### 2.3 Guarantees Phase 4 relies on

Each is a P3 rule; Phase 4 tests the ones it can see (§10).

| # | Guarantee | P3 |
|---|---|---|
| G1 | A packet is returned only when the decision is Eligible for the current version, the grant is not Closed, the agency's profile approval is current, the brief is approved, not stale, with recommendation Proceed, the disclosure exists where it applies, and the data is live. Otherwise `WriterBlocked`. | §18.3 |
| G2 | `client.facts` holds only `usableFacts` (confirmed, unexpired, evidence not gone). A fact whose document was disposed of is only in `claimsWithoutEvidence`. | §4.7, §18.3 |
| G3 | Published items, computed patterns and analysis are typed apart; `funder.analysis` holds only `reasonable_analysis`. | §8.2, §18.1 |
| G4 | Every `historical_pattern` number was computed by code over the whole retrieved set. | §9.5 |
| G5 | A removed claim, a superseded knowledge item, an expired licence and a revoked consent never appear. `link_only` examples carry no text. | §18.3, §7.2 |
| G6 | `aiUse.scope` is read from the database gate, never computed in TypeScript. | §18.1 |
| G7 | Documents are listed only through `grant_documents`, never through `vault_documents`. | §14 |
| G8 | Nothing in the handoff calls a model or the network. | §18.1 |

## 3. What Phase 4 reads itself (read-only extras)

The packet does not carry a few header fields the writer and the exports need. Phase 4 reads them under the member's session from Phase 2 tables, which exist on both branches and which Phase 3 does not change:

| Field | Source (read-only) | Used for |
|---|---|---|
| `opportunity.title`, `opportunityNumber`, `funderName`, `officialUrl` | `grant_opportunities` (Phase 2) | Cover page, checklist |
| `awardFloorCents`, `awardCeilingCents`, `costSharing` | `grant_opportunities` | Budget range and cost-share checks (P4 §12.3) |
| `closeAt`, `closeTz`, `closeTimeBasis`, `closeDateText` | `grant_opportunities` | The deadline line (F2); checked against the packet's `requirements.deadline` |
| `dataOrigin` | `grant_opportunities.data_origin` | A second check that the packet is live |
| `applicantName` | the confirmed `legal_name` fact in `client.facts` | Cover page |

Freshness and research confidence come from the packet itself: every `Citation.retrievedAt`, and `assessments` (Research Confidence level with its reasons). If a field above is null where Phase 4 needs it, the feature that needs it says "not stated by the funder" (ranges) or blocks with its own code (the applicant name blocks exports with GR105 until the fact is confirmed).

## 4. The normalized input: `WriterInputV1`

`src/lib/grants/writer/contract/packet-v1.ts` exports the zod schema and type:

```ts
type WriterInputV1 = {
  contractVersion: "writer-packet/1";
  origin: "phase3" | "fixture";
  dataOrigin: "live" | "fixture";              // "phase3" is always "live" (G1); "fixture" always "fixture"
  takenAt: string;                             // ISO time
  fixtureLabel?: "TEST DATA: hand-written stand-in for a Phase 3 packet";   // required when origin is "fixture"
  packet: WriterPacketV1;                      // the P3 §18.1 shape, validated
  opportunity: OpportunityHeaderV1;            // §3
};
```

`WriterPacketV1` mirrors P3 §18.1 field for field, with strict objects everywhere: an unknown field is a failed parse, and the input is blocked with GR100 until the schema adds the field (ruling T2-b; an unknown field means the provider moved ahead, see §6). The view types (`FindingView`, `RequirementView`, `ProfileItemView`, `CriterionView`, `AwardView`, `ClaimView`, `FactView`, `DocumentRef`, `KnowledgeRef`, `SectionRef`, `AssessmentView`) are defined with the fields Phase 4 reads; P3 Task 35 and Task 51 define the provider's. The integration test of §10.2 proves the two agree.

## 5. Ref keys

### 5.1 Format

Every citable item of an input gets one key, `<kind>:<id>`, where `id` is the provider's row id:

| Kind | From | Example |
|---|---|---|
| `fact` | `client.facts[].id` | `fact:123` |
| `finding` | `eligibility.findings[].id` | `finding:7` |
| `requirement` | `requirements.rules[].id` | `requirement:45` |
| `item` | every `ProfileItemView` (submission, instructions, budget rules, criteria, funder parts, patterns) | `item:678` |
| `claim` | every `ClaimView` in `strategy.sections` | `claim:901` |
| `award` | `awards.comparables[].id` | `award:11` |
| `section` | `guidance.sections[].id`, and `Citation.sectionId` of any item | `section:22` |
| `document` | `client.documents[].id`, `client.ownPastApplications[].id` | `document:3` |
| `section` (examples) | `guidance.examples[]`, as section refs with `usable_for = document` (ruling T2-a) | `section:30` |

A key is unique within an input. The same row cited from two places of the packet is one ref.

### 5.2 Text hash

`text_hash` = sha-256 of the NFC-normalized display text of the ref: a fact's value text and quote; an item's or claim's text and quote; an award's title, recipient, amount and date; a section's heading and stored text (or heading only where no text is stored). Rebasing (P4 §10.6) carries a cite only when its key and hash both match.

### 5.3 What each ref may support

The table of P4 §8. In short: confirmed facts, findings, approved requirements, official-requirement items, section quotes, single award records and verified-fact or official-requirement claims may support a factual sentence; confirmed objective and positioning claims may support a plan sentence; patterns, analysis and missing-evidence claims shape the plan only and are never cited by a narrative sentence; documents are read for structure and are never cited in submitted text; a fact with its evidence gone is not a ref.

## 6. Versioning rules

- The contract version is written into every Phase 4 input row (`contract_version`).
- **Additive change** (a new optional field, a new block value Phase 4 can map to a block): stays `writer-packet/1`. Phase 4's schema adds it as optional.
- **Breaking change** (a removed or renamed field, a changed meaning, a new required field, a new `claim_type`): becomes `writer-packet/2`. Phase 4 accepts only versions it lists; an input of an unlisted version is blocked with GR100 and the words "This research is in a newer format than the writer reads. Update the writer."
- A change is proposed by one session to the other by message, both agree, and Renan is told in the next report. The provider's spec and this file are updated in the same round. Phase 4 never edits Phase 3's files to make a change.

## 7. Ownership

| Object | Owner | The other side |
|---|---|---|
| Phase 3 tables, functions, `handoff/`, `guide/`, `check-brief.ts` | Phase 3 | Phase 4 reads through §2 only |
| Stages up to `strategy_approval` | Phase 3 (`grant_application_stage_move`) | Phase 4's function refuses them |
| Moves `strategy_approval` → `drafting` → `internal_review` → `client_review`, and back to `drafting` (platform track) | Phase 4 (`grant_writing_start`, `grant_writing_stage_move`) | Phase 3's function does not reach them (P3 §13.3). `client_review` ↔ `ready_to_submit` and every later stage are Phase 5's (§12). |
| `grant_writer_*`, `grant_proposal*`, `grant_section_*`, `grant_budget*`, `grant_review*`, `grant_export*`, `grant_writing_runs` | Phase 4 | Phase 3 never reads or writes them |
| `src/lib/grants/writer/**`, Phase 4 jobs, actions and pages | Phase 4 | Phase 3 never imports them |
| The application page link to Writing | Phase 4, at S3 only | One line in a Phase 3-touched file; agreed at S3 |

## 8. Gate and currency obligations

1. **AI gate.** Every Phase 4 SQL function that saves model-written text (section versions, model budget lines, applied review wording) calls `private.grant_ai_drafting_require(application_id)` first (P3 §18.3). Staff-written text does not call it. The release to the client re-asks the gate for every current model-authored version (P4 GR114), so a rule recorded after drafting still binds.
2. **Currency.** Phase 4 calls `packetIsCurrent(db, applicationId, input.versions)` on every Writing page load, before every model job, and before every approval. From S3, the SQL approval functions also call Phase 4's `private.grant_writer_input_current`, which reads, read-only: `grant_opportunities.content_hash`, `grant_applications.latest_check_id` and `eligibility_decision`, `grant_strategy_briefs.inputs_hash` and `status`, and the agency's `grant_profile_reviews.inputs_hash`. A test pins its answer equal to `packetIsCurrent` on every state of P3 §17.1's handoff test.
   Final merge (FR-5): a Phase 4 model call reads the packet only through Phase 3's grant strip (`GRANT_STRIP_KINDS`), as Phase 3's own kinds do, and `[removed]` is never saved. The refs, their text and their hashes are the stored ones; an award's amount is in cents there and in dollars in the model's view only.
3. **Requests to Phase 3 (optional, non-blocking).** Phase 4 works without each of these; if Phase 3 adds one, Phase 4 switches to it in one task:
   - A1: a public SQL function returning a packet's current versions, to replace Phase 4's read-only currency query.
   - A2: the promise, odds and award-wording word list exported from `check-brief.ts`, so both phases scan with one list.
   - A3: the §3 header fields inside the packet.
   - A4: Phase 3's never-read rule for documents (P3 Task 39, which re-creates the four extraction paths to skip `reviewer_feedback`) also lists `platform_export`, the kind Phase 4 uses for the stored client package. Phase 4's own trigger already refuses any `text_status` change on those rows, so this is a second lock, not a dependency.

## 9. Fixtures

- Location: `tests/fixtures/grants/writer/packets/<name>.json`. Each file holds a `WriterInputV1` with `origin: "fixture"`, `dataOrigin: "fixture"`, the `fixtureLabel`, and a first line comment field `"recorded": "hand-written <date> by the Phase 4 build"`.
- At least: an NSF-style grant with a published rubric and `full_drafting`; an NIH-style grant with `strategy_outline_review_only` (rule `no_substantial_ai`); a state program with no published rubric and `not_stated`; a grant with cost share and an indirect rule; a grant whose instructions name no parts. Every customer in them is synthetic, with a canary string per customer (W7).
- Ids in fixtures are negative numbers, so a fixture ref can never collide with a live row id.
- Fixtures enter the database only through `scripts/seed-grant-writer.ts` and `grant_writer_input_seed`, with `app.grants_seed = 'on'` (GR008). The fixture source is not importable from `src/app` or `src/lib/actions` (a lint rule test asserts no import path).
- What a fixture can never do: be taken through `grant_writer_input_take`; reach `client_review`; get a `client_release_approved` sign-off; produce a `client_package`; produce any page without the test-data mark (GR102, P4 §6.3).

## 10. Contract tests

### 10.1 From day one (Phase 4 alone)

- `tests/unit/grants/writer/contract.test.ts`: every fixture parses; each planted break fails (a missing `aiUse.scope`, an unknown `claim_type`, analysis inside a published list, a fact in both `facts` and `claimsWithoutEvidence`, a pattern cited as a requirement, a fixture without its label).
- `tests/unit/grants/writer/refs.test.ts`: `refsOf` gives one ref per citable item with the right kind, `usable_for` and hash; the same row cited twice is one ref.
- pgTAP: the refs SQL walk equals `refsOf` on every fixture; `grant_writer_input_take` refuses `phase3` with GR120 before S3; the seed path refuses without the flag (GR008).

### 10.2 At S3 (both phases merged)

- `tests/integration/grants/writer-contract.test.ts`: on the live rows of P3 Task 51's handoff test (written as superuser in `beforeAll`, deleted in `afterAll`), `getWriterPacket` output parses as `WriterPacketV1`; each of the nine blocks maps to GR100 with the provider's guide step; `refsOf` covers every id the packet holds; `private.grant_writer_input_current` equals `packetIsCurrent` after a fact edit, a new `content_hash`, a new profile version and a new check.
- A compile-time check in `src/lib/grants/writer/contract/compat.ts`: `const _ = (p: WriterPacket) => p satisfies z.input<typeof WriterPacketV1>`. A type drift fails `npm run typecheck`.

## 11. Shared resources and coordination

| Resource | Rule |
|---|---|
| Migrations | Phase 3: `2026111500NNNN_grants_<topic>.sql`. Phase 4: `2026112000NNNN_grants_writer_<topic>.sql`, NNNN = Phase 4 task × 100. Phase 5: `20261125NNNNNN`. Every Phase 4 file sorts after every Phase 3 file and before every Phase 5 file. A Phase 4 migration references a Phase 3 object only after the Phase 3 commit that creates it is merged into Phase 4's branch. Final merge (rulings M-c, M-d and EN1031): Phase 3's files are now `20261124100001` to `20261124100212` and Phase 4's `20261124100300` to `20261124100550`, each in its old order, still before Phase 5's `20261125000100`. |
| Error codes | Phase 3: GR029 to GR099. Phase 4: GR100 to GR149 (uses GR100 to GR120). Phase 5: GR500 to GR599. |
| Closed lists | Phase 4 re-creates `grant_jobs_kind_check` as Phase 3's full list (`watch_page` included) plus its own four kinds, and `grant_documents_kind_check` as Phase 1's nine kinds plus Phase 3's `reviewer_feedback` plus `platform_export` (the later migration re-adds the full union, Phase 5 C-6). Phase 3 tells Phase 4 if it adds a value to `grant_jobs.kind`, `grant_documents.kind` or `vault_access_log.reason` after its Task 2. A pgTAP test on Phase 4's side accepts every `GrantJobKind`. |
| Shared files | Phase 4 only appends lines to: `src/lib/grants/documents.ts` (`GRANT_DOC_KINDS`), `supabase/tests/rls.test.sql` and `supabase/tests/schema.test.sql` (table lists), `src/lib/ai/step.ts`, `src/lib/grants/jobs/queue.ts`, `src/lib/grants/jobs/handlers.ts`, `src/lib/actions/common.ts` (`CODE_MESSAGES`), `src/lib/audit/labels.ts` and its test, `src/lib/grants/costs.ts`, `src/lib/monitoring/app-routes.ts`, `tests/unit/grants/error-codes.test.ts`. Each append sits in its own block with a `// Phase 4` comment, so a merge conflict is a two-block union. |
| Generated types | `src/lib/database.types.ts` is regenerated with `npm run gen:types` after every merge, never hand-merged. |
| Local stack | Phase 3: 583xx, app 3580. Phase 4: API 59321, DB 59322, shadow 59320, Studio 59323, Inbucket 59324, analytics 59327, pooler 59329, app 3590, Docker project id `AI_CRM_Platform_GrantWriter`. Phase 5: 603xx, app 3600. Lane 1 is 553xx and 3100, lane 2 563xx and 3200, release-1 573xx. `supabase/config.toml` is local (skip-worktree) and never committed. |
| Machine lock | Full e2e runs take `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock` with the holder name `grant-writer <task> <UTC>`. Targeted e2e runs without it, with 1 worker. Integration never runs beside e2e. A failure is rerun alone; passing alone means a load flake. |
| Sync points | S1: Phase 3 Task 15 complete. S2: Phase 3 Gate 3C. S3: Phase 3 Task 51 complete. At each, Phase 4 merges Phase 3's branch into its own with a merge commit, regenerates types, runs the full gate and writes a ledger entry. Phase 4 sends Phase 3 a one-line note after each merge. |
| Messages | Short messages between the two sessions, for coordination only. Neither directs the other's work. |
| Delivery | No branch is pushed. Renan merges Phase 3, then Phase 4 (which already contains Phase 3), then Phase 5, when he chooses (Phase 5 C-7). |

## 12. Phase 5 contracts (v1.0): Phase 4's acknowledgement

Phase 5 (Grant Agency Automation and Application Management, branch `claude/grant-operations-p5`) published `docs/superpowers/specs/2026-11-16-grant-platform-contracts-v1.md`. Phase 4 builds against v1.0 as follows.

| Contract | Phase 4's position |
|---|---|
| C-1 Stage authority | Acknowledged. Phase 4 moves `strategy_approval` → `drafting` → `internal_review` → `client_review` on the platform track and never touches `ready_to_submit` or later. Request R-a (additive, v1.1): Phase 4 also owns `client_review` → `drafting` on the platform track, the "changes needed" path when the client asks for changes before approving. Request R-b: Phase 4 never writes `prep_track`; C-1 already reads null as the platform track. Phase 4 reads it as `to_jsonb(a) ->> 'prep_track'`, so its refusal of `outside` applications works before and after Phase 5's column exists. |
| C-2 Version handoff | Acknowledged. The client package is stored once as a workspace document (vault and `grant_documents`, company-bound, kind `platform_export`) when Phase 4 releases the application to `client_review`, and `grant_exports.grant_document_id` points to it. Because Phase 5 merges after Phase 4, Phase 4's branch has no `registerVersion` to call: Phase 5's bridge adds that call on release, and the `export_ref` foreign key to `public.grant_exports (id)`. Phase 4 never writes `grant_application_versions`. Phase 5's fixture `tests/fixtures/grants/phase4/export.json` should carry `purpose: "client_package"`. |
| C-5 What Phase 5 takes | Provided: `client_review` reached through Phase 4's moves; the export table `public.grant_exports`, key `id`; review rows in `grant_reviews` (one per round, with `points`, `points_possible`, `status`) for analytics. |
| C-6 Shared tables and lists | Acknowledged. Phase 4 adds no column to `grant_applications`. Its triggers are prefixed `grant_writer_`. It widens `grant_jobs.kind` and `grant_documents.kind` with the full union. It appends to the shared files in `// Phase 4` and `-- Phase 4` blocks. |
| C-7 Ranges and machine | Acknowledged: migrations `20261120NNNNNN`, codes GR100 to GR149, pgTAP `grants_p4_*`, Supabase 593xx, app 3590, Docker project id `AI_CRM_Platform_GrantWriter`. |
| C-8 Test data | Acknowledged. `data_origin` on Phase 4 rows comes from the input, never from a caller. Test-data rows show `TestDataNote`, and Phase 4's own test-data words start with "Test data:" where a row is listed. |
