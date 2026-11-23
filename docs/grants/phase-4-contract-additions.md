# Phase 4 contract additions (Phase 3 Task 51)

What the Phase 3 packet (`src/lib/grants/handoff/types.ts`, `getWriterPacket`) sends beyond spec §18.1, or in a different form from the
`writer-packet/1` schema. Phase 4 parses strictly, so each row below needs a schema change at sync S3.

## Requested by Phase 4

| # | Field | Type | Meaning | Example |
|---|---|---|---|---|
| A5 | `requirements.instructions[].value` | `{ name: string } \| null` | The narrative part the instruction names, never empty. value is null until Phase 3 stores instruction names; keep your fallback. | `{ "name": "Project Narrative" }` |
| A6 | `requirements.budgetRules[].value.kind` | `string` | Free text, as the research stored it. There is no fixed list. | `"cost_share"` |
| A7 | `requirements.submission[].requirementFindingId` | `number \| null` | On every submission rule. For a registration, it is the id of the one met registration finding (`eligibility.findings[].id`) whose rule is the registration the item names (SAM.gov, Grants.gov or state good standing). It is `null` for other kinds, when no met finding matches, or when the item names more than one registration. | `48213` |
| A8 | `aiUse.disclosures` | `{ ruleId: number; text: string \| null; licence: { licenceStatus: string; maxQuoteWords: number \| null; url: string \| null } }[]` | Every fresh disclosure rule that applies (ruling T51-b), in id order, not only the gate's rule. A stale rule is left out. Each has the funder's wording, cut to its own source document's licence (`null` when quoting is banned), and that licence with its link. `aiUse.disclosureText` is every non-null `text` here, in this order, joined by a blank line, or `null` when there is none. | `[{ "ruleId": 12, "text": "Say which AI tools helped.", "licence": { "licenceStatus": "public_domain_us_gov", "maxQuoteWords": null, "url": "https://www.grants.gov/.../nofo" } }]` |
| A8 | `requirements.deadline.textLicence` | `{ licenceStatus: string; maxQuoteWords: number \| null; url: string \| null } \| null` | The licence of the record `deadline.text` quotes: the agency's reviewed deadline page, else the grant record. A federal host is public domain. Any other host is `link_only` with 30 words. It is `null` when there is no text. | `{ "licenceStatus": "link_only", "maxQuoteWords": 30, "url": "https://www.grants.ca.gov/..." }` |

A8 cutting: each `disclosures[].text` and `deadline.text` never holds more than its licence allows. They come whole, cut to `maxQuoteWords` words and
ending in `" …"`, or `null` when quoting is banned. The link stays in the licence object.

## Other differences from `writer-packet/1`

| Field | Phase 3 sends | Why |
|---|---|---|
| `strategy.sections[*][].needs` | adds `"agency"` | The agency's own work, never the client's (ruling T42b-a). |
| `strategy.sections[*][].refs[].kind` | adds `"program"` | A claim that cites the grant's program details (Task 43a). |
| `client.claimsWithoutEvidence[].claim_type` | `"missing_evidence"` | A fact whose document was disposed of is never a verified fact (spec §18.3). `client.facts[]` stays `"verified_fact"`. |
| `guidance.examples[]` | adds `itemId: number`, and `sectionId` may be `null` | A `link_only` example is never fetched, so it has no section. It is sent as its item: title, link and our note, with `text: null`. |
| `guidance.examples[].url` | may be `null` | A playbook has no address. |
| `strategy.professionalReview` | may be `null` | The brief listed no professional points, so none was needed. |
| `strategy.approvedBy` | the approver's user id | — |
| `assessments` | may be `null` | The assessment of the current check is still being recalculated. |
| `rubric.criteria[].value`, `requirements.submission[].value`, `requirements.budgetRules[].value` | may be `null` | The research stored no typed value for that statement. |
| `WriterBlocked.blocked` | `"brief_not_approved"` also for an approved brief whose application moved back to strategy work | Ruling T51-b: an approved brief is in force only from `strategy_approval` on. No new value. |
| `requirements.deadline.basis` | `"stated"` when the agency's reviewed deadline is used | Otherwise it is the grant record's `close_time_basis`. |
