# Phase 4 contract additions (Phase 3 Task 51)

What the Phase 3 packet (`src/lib/grants/handoff/types.ts`, `getWriterPacket`) sends beyond spec §18.1, or in a different form from the
`writer-packet/1` schema. Phase 4 parses strictly, so every row needs a schema change at sync S3, except the rows marked "information only".

## Requested by Phase 4

| # | Field | Type | Meaning | Example |
|---|---|---|---|---|
| A5 | `requirements.instructions[].value` | `{ name: string } \| null` | The narrative part the instruction names, never empty. value is null until Phase 3 stores instruction names; keep your fallback. | `{ "name": "Project Narrative" }` |
| A6 | `requirements.budgetRules[].value.kind` | `string` | Free text, as the research stored it. There is no fixed list. | `"cost_share"` |
| A7 | `requirements.submission[].requirementFindingId` | `number \| null` | On every submission rule. For a registration, it is the id of the one met registration finding (`eligibility.findings[].id`) whose rule is the registration the item names (SAM.gov, Grants.gov or state good standing). It is `null` for other kinds, when no met finding matches, or when the item names more than one registration. | `48213` |
| A8 | `aiUse.disclosures` | `{ ruleId: number; text: string \| null; licence: { licenceStatus: string; maxQuoteWords: number \| null; url: string \| null } }[]` | Every fresh disclosure rule that applies (ruling T51-b), in id order, not only the gate's rule. A stale rule is left out. Each has the funder's wording, cut to its own source document's licence (`null` when quoting or model processing is banned), and that licence with its link. `aiUse.disclosureText` is every non-null `text` here, in this order, joined by a blank line, or `null` when there is none. | `[{ "ruleId": 12, "text": "Say which AI tools helped.", "licence": { "licenceStatus": "public_domain_us_gov", "maxQuoteWords": null, "url": "https://www.grants.gov/.../nofo" } }]` |
| A8 | `requirements.deadline.textLicence` | `{ licenceStatus: string; maxQuoteWords: number \| null; url: string \| null } \| null` | The licence of the record `deadline.text` quotes: the agency's reviewed deadline page, else the grant record. A federal host is `public_domain_us_gov`, quoted whole. Any other host is `program_record` with 30 words: a short quote kept on the program record (spec §7.2), not the source page's `link_only` (ruling T51-e). It is `null` when there is no text. | `{ "licenceStatus": "program_record", "maxQuoteWords": 30, "url": "https://www.grants.ca.gov/..." }` |

A8 cutting: each `disclosures[].text` and `deadline.text` never holds more than its licence allows. It comes whole, cut to `maxQuoteWords`
words with `"…"` joined to the last word (so it holds at most `maxQuoteWords` whitespace-separated tokens), or `null` when quoting is banned.
The link stays in the licence object.

## Other differences from `writer-packet/1`

| Field | Phase 3 sends | Why |
|---|---|---|
| `funder.reviewerGuidance[].value.criterion_item_id` | `number \| null` | `null` when the guidance explains no single criterion: a true value, the common case. Example: `{ "criterion_item_id": null }`. |
| `aiUse.disclosureText` | may be longer than 2,000 characters | Each rule's wording is at most 2,000 characters; two or more joined can pass your `words(2000)` cap. |
| `strategy.sections[*][].needs` | adds `"agency"` | The agency's own work, never the client's (ruling T42b-a). |
| `strategy.sections[*][].refs[].kind` | adds `"program"` | A claim that cites the grant's program details (Task 43a). |
| `client.claimsWithoutEvidence[].claim_type` | `"missing_evidence"` | A fact whose document was disposed of is never a verified fact (spec §18.3). `client.facts[]` stays `"verified_fact"`. |
| `guidance.examples[]` | adds `itemId: number`, and `sectionId` may be `null` | A `link_only` example is never fetched, so it has no section. It is sent as its item: title, link and our note, with `text: null`. |
| `guidance.examples[].text`, `guidance.sections[].text`, `getSection().text` | `null` unless the licence allows both quoting and `model_processing` | Spec §7.2: no item goes to the model without `model_processing`. The link is kept. |
| `guidance.examples[].maxQuoteWords`, `guidance.sections[].maxQuoteWords` | the usable limit: `0` where quoting or model processing is banned, `null` for no limit | Section text comes whole; `maxQuoteWords` bounds what the writer may print from it (spec §18.4). |
| `strategy.professionalReview` | may be `null` | The brief listed no professional points, so none was needed. |
| `assessments` | may be `null` | The assessment of the current check is still being recalculated. |
| `rubric.criteria[].value`, `requirements.submission[].value`, `requirements.budgetRules[].value` | may be `null` | The research stored no typed value for that statement, or a budget rule stored no kind. |
| `requirements.submission[].value.unit`, `.name`; `requirements.budgetRules[].value.pct` | never `""`; `pct` only 0 to 100, else `null` | Phase 3 sends `null` for an empty unit or name and for a share out of range. A budget rule with an empty kind has a `null` value. |
| `WriterBlocked.blocked` | `"brief_not_approved"` for an approved brief whose application is not between `strategy_approval` and `ready_to_submit` | Rulings T51-b and T51-d (M-8): moved back to strategy work, or submitted, awarded, declined or withdrawn. No new value. |
| `WriterBlocked.blocked` | `"profile_not_approved"`, with the research step, for research that states neither criteria nor that none are published | Ruling T51-d (M-9): a typed block, never an error. |
| `getSection(db, sectionId, applicationId)` | a third argument | The section is returned only when the application's agency may retrieve its item (not superseded, reviewed, licence in term), as `grant_packet_flags` reads it on the database's `current_date`. Only the cut of its text to the licence uses the client's day (ruling FR-l, correcting T51-d M-3). For a few hours at a day boundary the two dates can differ; check the section again on your side. |
| `getSection(db, sectionId, applicationId)` | not retrievable for a section of an older version of its item | A section of an older version of its item (the item was fetched again) comes back as not retrievable; load the packet again for the current sections. |
| `citation` on a statement (`rubric.criteria[]`, `requirements.*[]`, `funder.*[]`) | may be `null` where a quote was stored | Its stored quote is cut to its document's licence as it is today (M-3, ruling FR-j). When the licence now withholds the quote (ended, revoked, no quoting or no `model_processing`), the citation is `null`, so the statement has no source to cite. A cut quote keeps its citation. |
| `readDocumentPages` | refuses a file the scan rule does not let be read | Extraction's rule: never an infected or failed scan (42501); an unscanned file under the agency's block rule (GR010), or under ask until someone chose Read it anyway (GR009). `client.documents` lists only files that pass. |
| `guidance.examples[]`, `guidance.sections[]` | can hold fewer items than the agency stored | An item whose licence is `excluded` is left out entirely, not sent as a link with `text: null` (spec: never cited, retrieved or quoted; ruling FR-k). |
| `guidance.examples[].url` | may be `null` | Information only (you already allow it): a playbook has no address. |
| `strategy.approvedBy` | the approver's user id | Information only (a string, as you read it). |
| `requirements.deadline.basis` | `"stated"` when the agency's reviewed deadline is used | Information only (in your enum). Otherwise it is the grant record's `close_time_basis`. |

## Before each section is written

Call `packetIsCurrent`, and also read `aiUse` again (the gate, `grant_ai_drafting_scope`) and each section through `getSection`. A new or
stale disclosure rule, or a guidance item superseded or its licence ended, changes none of the six `PacketVersions` and blocks nothing, so
`packetIsCurrent` alone does not see it (ruling T51-d M-5).

## Phase 3's own flags (not in the packet)

`public.grant_packet_flags` returns two keys beyond the four of spec §18.1, for the packet's own use: `disclosure_rule_ids` (every fresh
disclosure rule, T51-b) and `stored_document_ids` (the workspace's documents whose file is stored, T51-d M-2). Phase 4 reads
`disclosure_rule_ids` in its currency check (A10, ruling FR-u), so renaming or reshaping that key is a contract change. Phase 4 does not
read `stored_document_ids`.
