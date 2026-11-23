# FR-1 fix round 1

Read the re-review first: fr1-re-review.md in this folder. The rulings are in progress.md, under FR-d to FR-l. This file is the list of what to do. FIX BASE is c40ad98dd.

## Changes

1. **I-4, the Withdraw half.** An approved Decline offers Withdraw whatever the packet block is. Use the re-review's line: `const declined = s.brief.state === "approved" && s.brief.recommendation === "decline" && BRIEF_IN_FORCE.includes(s.stage);` in src/lib/grants/guide/steps.ts. Add unit cases for a Decline on a closed grant, on a needs_verification application and on test data.
2. **The rebuild loop (re-review New Breakage 1).** `grant_brief_reuse` never returns an approved brief: reuse takes `ready` only. If spec §10 names a reason to reuse an approved brief, skip only the same application's approved briefs instead, and say so in the report. Test, RED first: an Investigate approval, then a re-check that changes nothing, then a rebuild. The rebuild makes a new build and ends `ready`.
3. **FR-d: no paid work lost to a lost approval or quote.** At the save, after the paid calls, these become stale reasons, as `fact_not_usable` did:
   - `requirement_not_approved`
   - `profile_item_not_approved`
   - `section_not_in_research`
   - `section_quote_licence`
   - `section_quote_not_found`

   The brief is saved and marked stale, with words that name what changed. A stale brief still cannot be approved or reused. Tests, RED first: one integration or pgTAP case per reason class.
4. **FR-h: narrow the I-2 trigger.** It stales only ready and approved briefs whose effective rule now differs from the rule the brief read (`ai_rule` in its key). Resolve "now" with `grant_ai_drafting_scope`, as the save does. The key per change stays. pgTAP, RED first: a rule change that does not alter an application's effective rule leaves that brief ready, and one that alters it stales it.
5. **Notice length (re-review Minor 2).** In the stale notice and the M-1 failure words, cut the grant title to 60 characters. Name at most two changed parts, then "and other inputs". Every notice keeps its next step within grant_notify's 300 characters. pgTAP case with a 100-character title and four parts.
6. **A dead build_brief job (re-review out-of-scope, M-1 early return).** When a `build_brief` job dies in `private.grant_job_failed` and its brief is still `building`, the brief fails as `grant_brief_fail` fails it, and the same people are told. Today nobody is told and the brief stays building. pgTAP case.
7. **Prompts.** The award-phrase lists in src/lib/grants/prompts/brief.ts, extract.ts and infer.ts name the new banned wording, so the model does not write claims the checker drops. Keep each prompt's version or hash rule, if it has one.
8. **FR-j and FR-l: docs/grants/phase-4-contract-additions.md.**
   - Add: a statement whose quote the licence now withholds reaches the packet with citation null (M-3).
   - Correct the getSection line. Retrievability comes from `grant_packet_flags` on `current_date`. Only the text cut uses the client's day.
9. **FR-k: narrow four types in src/lib/grants/handoff/types.ts** to what packet.ts sends:
   - `licenceStatus` on Citation, KnowledgeRef and SectionRef (lines 14, 87, 93): the six licence values. Reuse the existing union if one exists.
   - The `funder.*` lists, `funder.analysis`, `awards.patterns` and `rubric.note` (lines 129 to 137): each list's item type holds its one part, with its claim_type and its value type.
   - `client.facts[].claim_type` (line 76): `"verified_fact"`.
   - `ClaimView.neededDocKind` (line 68): a `GRANT_DOC_KINDS` value, or null.

   Fix every call site that typecheck flags. Do not widen anything back.

## Rules

- New migration: `20261115005210_grants_final_fixes_2.sql`. Do not edit 005200: other phases may have read it. Re-create each changed function whole, from its newest body (now 005200 for most of them). Keep its security setting, `search_path ''`, revokes and grants. Regenerate types if the schema changes.
- New words name no AI vendor, promise nothing and give no odds. Never "winning", "winners" or "successful proposal".
- TDD: RED first for 1 to 6.
- Runs:
  - the changed pgTAP files, then the full `npm run test:db` after a clean reset and the three seeds;
  - grants integration at --maxWorkers=1;
  - `npm run eval:grants`;
  - e2e alone at 1 worker on ANTHROPIC_MOCK_PORT=4792 OFFICIAL_DOCS_MOCK_PORT=4788: grants-strategy and grants-guided-journey;
  - the full `npm test` once (only P5's 2 may fail);
  - typecheck with NODE_OPTIONS=--max-old-space-size=8192, and lint.
- Never the full e2e suite. Never `next upgrade`.
- Commit by path: `fix(grants): final review fix round 1 (no rebuild loop, Withdraw on any Decline, approvals lost mid-build kept as stale, narrower rule trigger, packet types)`, then a blank line, then `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Append a "## Fix round 1" section to task-fr1-report.md: each item with file:line, its RED and GREEN lines, the run counts and any concern.
