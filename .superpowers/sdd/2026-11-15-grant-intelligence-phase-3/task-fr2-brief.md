# Final fix wave, part 2 (FR-2): the security review's findings (ruling FR-b)

The security review is security-review.md in this folder. Read its "## Low" section first; it gives file:line, the scenario and the fix for L-1 to L-5. The authority is spec §5.5 (fetcher) and §5.7 (watched pages) in docs/superpowers/specs/2026-11-15-grant-intelligence-phase-3-design.md. FR-1 has already landed: grep final-review fixes in `git log` for what changed.

## Changes

1. **L-1: the per-host gap across workers.**
   - Keep the next turn per host in the database. Add a service-role function `grant_host_turn(p_host text, p_gap_ms integer) returns integer`. It returns the milliseconds to wait and books the turn inside one transaction: `pg_advisory_xact_lock` on the host, or a `grant_host_turns` row taken `for update`.
   - `fetchOfficial`'s `nextTurn` and the watch job's per-host gap call it through the admin client. Keep the in-process gap as a first, cheap check only if it adds no wrong wait.
   - Update the admin-client-guard allowlist.
   - pgTAP: two calls in a row for one host give a wait near the gap. Integration: two parallel fetches to one mock host are at least the gap apart.
   - Remove the "shortcut: per-process host gap" comment once it no longer applies.
2. **L-2: robots and identity for scheduled official-document fetches.**
   - A scheduled `fetch_official_document`, one with no `requested_by`, reads robots first with `robotsVerdict` and the same robots read the watch job uses. Reuse the code; do not copy it.
   - A disallowed path is never requested. It records `text_status = 'blocked_robots'`.
   - Send `monitorAgent`'s identity when it is set. A person's one-off "Check again" stays as it is.
   - Tests against the docs mock.
3. **L-3: a manual-only source blocks its home page's host.** In both callers (fetch-official-document.ts and watch-page.ts), `blockedHosts` also gets the home page's host and its `www.` twin. Unit or integration case.
4. **L-4: no customer names in agency-wide notes.**
   - `grant_profile_item_remove`'s `removed_notes`, `grant_ai_rule_supersede`'s `superseded_note` and `grant_knowledge_item_add`'s `summary_note` go through the same check as GR055 (`private.grant_program_words_check`, or a sibling with its own words).
   - Re-create each writer whole.
   - pgTAP case for each.
5. **L-5: the customer-document facts prompt.**
   - Apply `escapeSource` to each page's text in `factsInput` (src/lib/grants/extract/facts-prompt.ts).
   - `checkQuotes` reads `&lt;` back, as `verifyQuotes` does.
   - Unit case: a forged `</document>` in a page does not close the wrapper.
6. **L-6: the build's copy of its inputs (ruling FR-f).** FR-1 added `build_inputs` on the brief row: a copy of what call 0 read (facts with values and quotes, research text, award records). Members read it through the briefs' select policy.
   - Move it out of member reach: a service-role-only table keyed by brief id (RLS on, no member policies), or an equivalent that members cannot select. Every reader and writer of `build_inputs` follows (grep it).
   - It never outlives the build: deleted at the save, at `grant_brief_fail`, and when a `build_brief` job dies (`private.grant_job_failed`). Disposing a customer document deletes any copy that quotes it, or the copy holds no quote text at all.
   - pgTAP: a member cannot read it; it is gone after save, fail and a dead job.

## Rules

- Migration: `20261115005300_grants_security_fixes.sql`. Re-create every changed function with its whole newest body: grep all migrations, including 005200. Keep its security setting, `search_path ''`, and its revokes and grants. Regenerate types.
- No test requests a real site. Use the mocks only.
- TDD: write each test first, and see it fail.
- Runs:
  - the changed pgTAP files, then the full `npm run test:db`;
  - integration for official-documents, watch and the extraction files you touch, at --maxWorkers=1;
  - e2e grants-sources and grants-knowledge alone, at 1 worker on 4792/4788;
  - the full `npm test` once (only P5's 2 may fail);
  - typecheck and lint.
- Never run the full e2e suite.
- Commit by path: `fix(grants): security review fixes (shared host gap, robots for scheduled fetches, manual-only home host, note name check, facts prompt escape, build inputs out of reach)`, then a blank line, then `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
