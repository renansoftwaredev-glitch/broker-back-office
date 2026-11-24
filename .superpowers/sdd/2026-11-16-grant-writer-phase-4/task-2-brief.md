### Task 2: The contract schema, refs and fixtures (pure)

**Files:**
- Create: `src/lib/grants/writer/contract/packet-v1.ts`, `src/lib/grants/writer/contract/refs.ts`, `src/lib/grants/writer/contract/extras.ts`, `tests/fixtures/grants/writer/packets/{nsf-rubric-full,nih-review-only,state-no-rubric,cost-share-indirect,no-parts}.json`, `tests/fixtures/grants/writer/README.md`
- Test: `tests/unit/grants/writer/contract.test.ts`, `tests/unit/grants/writer/refs.test.ts`

**Interfaces:**
- Produces:
  - `CONTRACT_VERSION = "writer-packet/1"`; zod `WriterPacketV1` (contract §2.2, `.strict()` objects), `OpportunityHeaderV1` (contract §3), `WriterInputV1` (contract §4) and their inferred types; the view types `FactView`, `FindingView`, `RequirementView`, `ProfileItemView`, `CriterionView`, `AwardView`, `ClaimView`, `DocumentRef`, `KnowledgeRef`, `SectionRef`, `AssessmentView`, `Citation`.
  - `parseWriterInput(raw: unknown): { ok: true; input: WriterInputV1 } | { ok: false; code: "GR100"; issues: string[] }`.
  - `type RefKind = "fact" | "finding" | "requirement" | "item" | "claim" | "award" | "section" | "document"`; `type UsableFor = "fact" | "plan" | "basis_only" | "document"`; `type Ref = { key: string; kind: RefKind; claimType: string; label: string; text: string; textHash: string; usableFor: UsableFor }`.
  - `refsOf(input: WriterInputV1): Ref[]` (contract §5; `usableFor` by spec §8).
  - `namesOf(input: WriterInputV1): string[]` (grant title, funder name, applicant legal name).
  - `textHash(s: string): string` (sha-256 hex of NFC text).

- [ ] **Step 1: Write the failing tests.**
  - Every fixture parses; each has `origin: "fixture"`, the label and negative ids.
  - Planted breaks each return `ok: false`: `aiUse.scope` missing; an unknown `claim_type`; a `reasonable_analysis` item inside `requirements.instructions`; one fact id in both `client.facts` and `client.claimsWithoutEvidence`; `origin: "fixture"` without the label; `origin: "phase3"` with `dataOrigin: "fixture"`; `contractVersion: "writer-packet/2"`.
  - `refsOf`: one ref per distinct citable row; a row cited from two places is one ref; a pattern item is `basis_only`; a confirmed objectives claim is `plan`; a fact in `claimsWithoutEvidence` is absent; a `link_only` example is `document` with an empty `text`; `textHash` changes when one character of the text changes.
- [ ] **Step 2:** Run. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement.** Write the five fixtures by hand from spec §20's list (contract §9): synthetic customers, one canary string per customer in a `project_summary` fact (`CANARY-<fixture>-7f3a`).
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants-writer): writer-packet/1 contract schema, refs and labelled fixtures`

