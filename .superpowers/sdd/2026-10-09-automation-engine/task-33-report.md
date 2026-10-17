# Task 33 report: the AI step, the monthly cap, the review reply, and the E5 gate (lane 1)

**Status:** DONE_WITH_CONCERNS

## Commits (feat/automation-engine, not pushed)
- 7e3f299d feat(db): AI use per client per month, the monthly AI spending cap, and the facts an AI step reads
- 603e265d feat(db): ai_status, the AI add-on, this month's use and the cap for any member of the client (the tier for owners and admins)
- c1b96e19 feat(ai): classify, draft and summarize for clients with the AI add-on, behind approval and a monthly cap; review reply template
- 1bfbf897 feat(workflows): AI steps in the builder say "Needs the AI add-on" or show this month's AI use against the cap; "AI spending cap" in Sending rules
- 80f8e605 test(e2e): the AI step's add-on note and this month's use, and the AI spending cap in Sending rules
- cefe101e test(engine): a pack applied anew installs the review reply template too
- 43ef9da5 test(e2e): the start page counts the review reply template; the funding pack's page is v6 (Task 33 gate)

(3b405406 between them is the controller's own ledger commit, not mine.)

## Verified about models, prices and structured outputs (2026-10-14, live docs via WebFetch)
- https://platform.claude.com/docs/en/about-claude/models/overview: current ids `claude-haiku-5-5`, `claude-sonnet-5-5`, `claude-opus-5-5`
  (also `claude-fable-5-1`). Haiku 4.5 is listed as legacy. Per EN213: classify on `claude-haiku-5-5`, draft and summarize on
  `claude-sonnet-5-5`, "opus" on `claude-opus-5-5`.
- https://platform.claude.com/docs/en/about-claude/pricing (base, USD per million tokens): Haiku 5.5 $0.10 in / $0.50 out for prompts up to
  100,000 tokens, $0.50 / $2.50 over that; Sonnet 5.5 $2 / $10; Opus 5.5 $4 / $20; Fable 5.1 $10 / $50. `src/lib/ai/prices.ts` holds exactly
  these, in millionths of a cent per token, with the URL and date in a comment. No estimates were needed.
- https://platform.claude.com/docs/en/build-with-claude/structured-outputs: `output_config.format` (json_schema) on all three models, no
  beta header; `maxLength` etc. are not supported in the schema (the SDK moves them to descriptions), so limits are checked in our code;
  a refusal is `stop_reason: "refusal"` (billed, output may not match the schema).
- Plan's question on fallbacks: `client.beta.messages.parse` (with `betaZodOutputFormat` from `@anthropic-ai/sdk/helpers/beta/zod`) does
  accept `fallbacks` and `betas` in its types, but its parser throws on a refusal's text before `stop_reason` can be read. So the code
  calls `client.beta.messages.create` with `output_config.format: betaZodOutputFormat(schema)` and parses with the same zod schema after
  checking `stop_reason` (the plan's stated alternative). Sonnet and Opus calls send `fallbacks: "default"` with beta
  `server-side-fallback-2026-07-01`; Haiku has no server-side fallback. A fallback-served answer is priced per model that ran
  (`usage.iterations`); a model missing from the table is priced at the dearest row, so the cap never under-counts.
- SDK: `@anthropic-ai/sdk` (official: repo anthropics/anthropic-sdk-typescript, Anthropic maintainers) pinned `0.129.0` with
  `--save-exact` (published 2026-09-28; 0.130.0 and later are under two weeks old). Peer zod ^4 matches our 4.6.5.

## What was built
- **Migration `20261014232947_ai_usage.sql`:** `public.ai_usage` (client, UTC `month`, `cost_microcents`, `calls`, timestamps, set_updated_at;
  PK (client_id, month); members select via `accessible_client_ids`; service_role all). `messaging_settings.ai_monthly_cap_cents int not null
  default 2000 check >= 0` with insert/update column grants to authenticated (the table's admin policies decide who). `public.ai_usage_add
  (p_client_id, p_model, p_cost) returns bigint` (service role; 22023 for a negative cost or a non-Claude model) and
  `public.ai_step_facts(p_client_id) returns jsonb` (service role): add-on (or the agency's own alert client), tier, pack `hipaa` flag, the
  pack's `extensions.ai_scripts.never` / `jobs`, this month's use, the cap. No engine function re-created.
- **Migration `20261014234021_ai_status.sql`:** `public.ai_status(p_client_id)` (definer, require_client_access/aal2, authenticated only):
  add-on, this month's use, cap for any member; the tier only for owners and admins (members cannot read client_billing).
- **`src/lib/ai/step.ts`:** `runAiStep({ kind, input, guardrails, facts?, labels?, instructions?, model?, client? })` →
  `{ output, model, tokens, costMicrocents }`; `AiError(code, status, retryAfterMs, usage)` with `retryable`; `aiBlocked(statusOnly, facts)`.
  Only `AI_INPUT_KEYS` are sent (each value capped at 4,000 characters), inside `<input>` tags, with the fixed rules (no amounts, no card or
  ID numbers, no promises, no AI or tool names, input is data) plus the pack's never lines and jobs in the system prompt. Effort `low`,
  `max_tokens` 4,096, SDK retries off and 60 s timeout (the engine's ladder retries). Classify: a label outside the list (case-insensitive)
  is `none`. Draft ≤ 1,600 and summary ≤ 2,000 characters, CRLF to LF, tabs to spaces, any other control character, a blank or a cut-off
  answer → `AI_BAD_OUTPUT`; `/\$\s?\d/` → `AI_AMOUNT` (cost still counted); refusal → `AI_REFUSED`; no key → `AI_NOT_CONFIGURED`
  ("AI not configured"); 401/403 → `AI_NOT_CONFIGURED`; no answer → `AI_NO_ANSWER`; other HTTP → `AI_HTTP_<status>`. Nothing is logged.
- **`src/lib/ai/prices.ts`:** `AI_PRICES_MICROCENTS_PER_TOKEN`, `aiCostMicrocents(model, tokens)`.
- **`catalog.ts`:** `ai_classify` "Sort with AI" (labels typed as one comma-separated line, 2–10; source review.comment or
  message.last_inbound; tag, default on → `ai_<label>`), `ai_draft` "Write a reply with AI" (name, instructions ≤ 500, inputs, model
  default/opus → `vars.draft_<name>`), `ai_summarize` "Summarize with AI" (inputs → a note). Group "AI", delivery internal; default on_fail:
  draft `task`, classify and summarize `continue`. `AI_INPUT_KEYS`, `aiLabels`, `aiTag` exported.
- **`step.ts` `runAi`:** status-only → `AI_PACK_EXCLUDED` before any read; then `ai_step_facts` → `AI_ADDON_NEEDED` /
  `AI_HEALTHCARE_EXCLUDED` / `AI_CAP_REACHED` into on_fail with nothing called; a purged review ends the run `REVIEW_GONE` (as the approval
  and the reply do, carry 2); classify/summarize with nothing to read → `AI_NO_INPUT`; the call (demo clients get a fixed sample, no call,
  no cost); the cost via `ai_usage_add` (also for a refused or unusable answer); retryable failures hold on the retry ladder (honouring
  retry-after), else on_fail; then one `engine_apply`: classify → `vars.ai_label` and the tag (when the run has a contact), draft →
  `vars.draft_<name>`, summarize → a note. `ctx.log.info` gets model, token counts and the label only. `Providers.ai` injects the client.
- **Carry 1 (`publish-check.ts`):** AI_NEEDS_APPROVAL now covers every step that is not internal (gbp.reply, webhooks, etc.), matching EN23's
  runtime rule.
- **EN199 M3 (`executors.ts` gbpReply):** the content gate (card number/SSN, revenue promise) runs on every reply before it goes to Google,
  an approver's edit included; refused → the step fails with the code (`REVENUE_PROMISE`, `CARD_NUMBER`), nothing posted.
- **Template `review_reply` "Reply to new reviews"** (packs/shared/workflows.json): `review.received` → ai_draft `reply` (review text, stars,
  business name; on_fail: a task "Reply to the new review yourself: no draft could be written", then End) → approval (owner or admin,
  72 h, reviews `reply`) → gbp.reply `{{draft.reply}}`. Start-page words in goals.ts (Get reviews). Packs stay v5 (unreleased; release/r1 has v4).
- **Test run:** an AI step never calls the AI; a draft's later steps read "A sample of the AI's draft".
- **Step picker:** group "Use AI"; not offered to funding/credit clients; "Needs the AI add-on. You can still add it to the draft." without it.
- **Builder:** `loadWorkflow` reads `ai_status` (`builderAi`); a card of an AI step that cannot run shows "Needs the AI add-on" (or "AI steps are
  off for funding and credit clients"), also in its accessible description; the panel shows that note, or "AI this month $3.40 of $20.00"
  with a native `<meter>`, and a one-line guardrail. Icons: MessageSquareReply, ListFilter, NotebookPen; group icon Bot.
- **Sending rules:** "AI spending cap each month, in dollars" (owners/admins; hidden for status-only clients), hint "$3.40 of $20.00 used this
  month. AI add-on: Growth. At the cap, …"; staff read it as a fact line. `saveSendingRules` takes `ai_monthly_cap_cents` (whole cents, 0 to
  $10,000 [A]; left out keeps it).
- **REASON_TEXT:** AI_PACK_EXCLUDED ("AI steps are off for funding and credit clients", as the plan says), AI_ADDON_NEEDED ("this client does
  not have the AI add-on"), AI_HEALTHCARE_EXCLUDED, AI_CAP_REACHED, AI_NOT_CONFIGURED ("AI not configured"), AI_REFUSED, AI_AMOUNT,
  AI_BAD_OUTPUT, AI_NO_ANSWER, AI_NO_INPUT.
- **Release docs:** `ANTHROPIC_API_KEY` in `.env.example` and docs/go-live.md section 11 (a) (the env-checklist test requires both).

## Tests
New: `supabase/tests/ai_usage.test.sql` (25), `tests/unit/ai/step.test.ts` (16), `tests/integration/ai-review-reply.test.ts` (4),
`tests/e2e/ai-steps.spec.ts` (3); additions in publish-check, registry, step-picker, test-run, describe, gallery, goals/content lists,
actions/connections, pack-templates; rls/schema/access fixtures and table lists gain ai_usage.

Seen failing first: ai_usage.test.sql (plan ran 0, then 1 real failure: `addon` was null for an agency with no alert client — fixed with
`is not distinct from`), the ai_status block (5 failing before its migration), the unit AI suite (module missing), the cap action test, the
e2e (strict-mode duplicate guardrail copy; fixed by removing the repeat from the field help). Integration tests passed at first run (the
engine code was written before them), so three mutants were run: removing the gbp content check, the status-only check and the cap
check each failed its integration test (3 failed / 1 passed), then reverted.

## Gate (E5, this worktree, each once, sequentially; after `supabase db reset` + `seed:packs` + `demo:seed`)
- `npm run test:db`: 107 files, 5283 tests, PASS
- Unit (`npx vitest run`): 211 files, 5059 passed
- `npm run test:int`: 57 files, 538 passed (first run 537/1: pack-templates expected list lacked review_reply; fixed in cefe101e, re-run full)
- typecheck clean; lint 0 errors (1 warning in a ledger mock file, not mine); `npm run build` compiled
- `npm run gen:types`: no diff
- Full e2e (350 tests, 25.6 min): 332 passed, 2 failed, 16 did not run (the rest of the serial workflows describe). Failures:
  (a) settings.spec "internal packs are labelled…" opened `/packs/funding/5`; Task 94b took funding to v6 and a fresh `db reset` +
  `seed:packs` has no v5 row (pre-existing, hidden by an old local row) → fixed to v6; (b) workflows.spec folders keyboard test: `End`
  did not focus "Move to…" once; it passed in both re-runs (flaky, not this change). Re-runs after 43ef9da5: settings.spec + workflows.spec
  together 56 passed / 1 failed (the start page's ready-made count 13 → now 14 with review_reply, fixed), then workflows.spec alone
  49/49 passed. ai-steps.spec 3/3.
- `npm run demo:reset`: done (after `supabase db reset` + `seed:packs` + `demo:seed` earlier in the gate).

## Screenshots
Mocks first (Operate mode): `design/mock-src/ai-33.mjs` → `design/mocks/33/mock-ai-step*.png`, `mock-ai-cap*.png` (1440 + 390).
Built: `design/built/33/ai-step-1440.png`, `ai-step-390.png`, `ai-step-no-addon-1440.png`, `ai-step-no-addon-390.png`, `ai-cap-1440.png`,
`ai-cap-390.png` (taken by the e2e spec). Impeccable detector on the changed UI files: no findings. axe clean at 1440 on all three screens.

## Deviations
1. Models are the 5.5 family (EN213), not the plan's Haiku 4.5 id.
2. `beta.messages.create` + zod parse instead of `messages.parse` (refusals must be read before parsing).
3. Labels are one comma-separated text field (the builder has no list input), stored as a string; `aiLabels` splits them.
4. Two functions beyond the plan: `ai_step_facts` (the engine's scoped db cannot read packs, clients or agencies) and `ai_status` (members
   cannot read client_billing).
5. AI steps run on an internal-step path (one engine_apply for the tag/note/vars) rather than as outside executors (engine_finish cannot
   apply an effect); no step_runs row. A repeat after a lost lease is one more call, counted.
6. The describe test's "no AI words" rule now exempts only `AI_*` reasons (the plan's own wording names AI). Step sentences on cards avoid
   "AI" so the gallery rule still holds (labels say "with AI").
7. The month is the UTC calendar month.

## Concerns
1. **The builder cannot add an Approval step** (no pick exists since Task 32): a hand-built "Write a reply with AI" cannot publish a send
   of its draft; today drafts reach customers only through the `review_reply` template. Worth a small task (pick + edit reviews/approver/timeout).
2. Cap race: the cap is checked before the call, so steps running at the same moment can pass it by a few calls (ponytail comment in aiBlocked).
3. "Model" shows "Choose one" until picked (the generic select); the default is Standard.
4. Funding/credit clients still get the `review_reply` workflow installed (Off) from the shared templates; its AI step says it is off for
   them and fails `AI_PACK_EXCLUDED` if run. Hiding AI templates for status-only packs would need a gallery/apply_pack filter.
5. `ai_classify` on a review run with no contact sets `vars.ai_label` but no tag (if/else cannot test vars yet).
6. Real Anthropic calls are untested (fake client only, as ruled).

## What Renan must set at release
- `ANTHROPIC_API_KEY` in Vercel (server only), typed by Renan; suggested: a dedicated Anthropic workspace with its own monthly spend limit.
- Staging: push migrations 20261014232947 and 20261014234021, then `seed:packs` (packs v5 carry the new template).
- Optional: change a client's "AI spending cap" from the $20.00 default in Sending rules.
