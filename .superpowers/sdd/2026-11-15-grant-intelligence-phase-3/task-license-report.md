# Task: US spelling "license" on every screen

Method: TypeScript AST pass. Only string literals, template text, JSX text and regex literals were edited. Comments, identifiers, import paths, object keys, enum values (`open_licence`), `*_licence*` names and file names were left alone.

## Files changed
- src: grants pages (knowledge, review, research), components/grants (licence-review-form, profile-review-form, source-approve-form, sources-read, research-progress, knowledge-item-form, ...), lib/actions (common.ts CODE_MESSAGES, grant-knowledge.ts, grant-research.ts), lib/audit/labels.ts, lib/grants (data, coverage, packet, types, words, ai-rule, setup-steps, ...).
- docs/grants/setup.md lines 27-28 (the setup test compares them with setup-steps.ts).
- tests: e2e grants-knowledge/research/review/sources; unit grants and actions tests; integration grants test titles.
- Full list: `git show --stat` of the commit.

## SQL
No SQL changed. Client-visible "licence" sits in the newest body of 9 grants functions (more than 5):
grant_knowledge_item_add, grant_knowledge_item_review, grant_knowledge_playbook_save, grant_knowledge_version_save, grant_knowledge_seed (private), grant_research_daily (private), grant_ai_rule_cite (private), grant_profile_save, grant_profile_item_add.
Non-grants: state_setting_save (20261111145200) and the outreach functions.
Also data rows: 'No licence' (grant_sources licensed_database, 20261115000300) and the seeded knowledge notes.
Tests that assert SQL-made words keep "licence": the notification text in e2e grants-knowledge, the migration text in ai-rule-checking.test.ts.

## Runs
- npm test: 12820 passed, 2 failed (the 2 demo-safety tests only).
- typecheck (8 GB heap) and eslint: clean.
- Stack started, db reset, seed:packs, demo:seed, seed:grants run; pgTAP not run (no SQL changed).
- Grants integration (--maxWorkers=1): 17 files, 229 tests passed.
- e2e (1 worker, grants-knowledge, -research, -review, -sources): 33 passed. The webServer stopped twice on a Next.js upgrade notice and was rerun; no upgrade was run.
- Stack stopped.

## Left as "licence" on purpose
- The grant source reason 'No licence' (table data from 20261115000300) and the setup text, docs and tests that quote it exactly.
- Notification and refusal texts made by the 9 SQL functions above.
