# Task 33 fix round 1 report (EN216, EN217/I1, I2, I3, M1–M5, M7, M8, M11, design nits)

**Status:** DONE_WITH_CONCERNS

## Commits (feat/automation-engine, not pushed)
- 8a6fcdb5 feat(db): a client has AI from its plan's tier, Stripe's add-on or as the agency's own client; the AI month is the client's own; tier names for owners and admins
- 03aaa64a fix(ai): AI from the plan counted against its written replies before each call, a 20-second call, escaped and masked inputs, no links, wider amount check, the served model
- 351b9f8f feat(workflows): "Wait for approval" in the step picker and side panel; the run log names review runs by review; AI notes point at the plan with AI Plus and AI Pro, links to the plan and Sending rules

## What changed
- **EN217 / I1 (migration `20261015010906_ai_plan_tier.sql`):** `ai_usage_add`, `ai_step_facts` and `ai_status` re-created from their newest
  bodies (20261014232947, 20261014234021), same signatures, no overloads, grants restated. Having AI = `private.client_setup`'s `ai_tier`
  (the client's own tier, else its plan's: Starter AI Plus, Growth/Complete AI Pro) is not null, OR `client_billing.ai_addon` is set, OR the
  agency's own client. `ai_step_facts` adds `plan_counts` (a plan tier or an own account). `ai_status.tier` is now the tier's name as the
  agency sells it (saved name in `agency_offer.addons.ai.<tier>.name`, else the default "AI Plus"/"AI Pro"), owners/admins only. Both
  facts functions and `ai_usage_add` are definers now (they call `private.client_setup` / `private.usage_month`, which no API role may
  execute); still service-role only. M9: the dollar month is `private.usage_month` (the client's zone), like usage_counters.
  send_gate, call_record and health_check untouched.
- **EN217 in the engine (`step.ts` runAi):** status-only and hipaa stay first; when `plan_counts`, `usage_take(client, 'ai_messages', 1,
  false)` (row-locked) runs just before the call; `limit` → `AI_REPLIES_USED_UP` ("this month's written replies are used up") into
  on_fail, nothing called. Stripe's add-on alone and the agency's own client are not counted on a plan (their plan cap would be 0); the
  dollar cap holds them. `AI_ADDON_NEEDED` now reads "this client has no AI on its plan and no AI add-on".
- **I2:** `AI_TIMEOUT_MS = 20_000` (exported; unit test asserts ≤ 20 s and ENGINE_BUDGET_MS + it < the route's 60 s).
- **I3:** `loadRunLog` returns `workflow.reviews`; for a review workflow the runs table and the steps table say "Review" (cells already
  named the review, Task 31b) and "Find a contact's runs" is hidden.
- **EN216:** "Wait for approval" in the picker (Wait or decide; "Often next" after a draft) and its side panel: "Drafts to review" (each
  "Write a reply with AI" name in the workflow, ticked), "Who approves" (any owner or admin, or one team member), "Wait at most (hours)"
  1–168 with the words that nothing is sent on timeout, its own steps run, then the workflow ends (Task 32 carry 1, engine unchanged). A
  new one starts at 72 hours, owner or admin, no draft ticked. Task 32's node as is.
- **M1:** the input JSON escapes `<` as `<`. **M2:** review text and the last inbound message pass `stripSensitive` before the call.
  **M3:** fixed rule "Never write a link, an email address or a phone number."; a draft or note with `http(s)://` or `www.` →
  `AI_BAD_OUTPUT`. **M4:** `AI_AMOUNT` also catches €/£, "500 dollars", "USD 500", "40 bucks" (never stars or hours). **M5:** a new
  "Write a reply with AI" starts with `model: "default"` and `inputs: []`, "Sort with AI" with `tag: true`; the template now stores
  `"model": "default"` (packs stay v5, unreleased) so its select shows Standard. **M7:** the returned and logged model is `message.model`
  (the one that served). **M8:** the ponytail comment replaced by the bound (one tick's claims × the dearest call).
- **Design nits:** "Sending rules" in the use box and "plan" in the note are links; the draft-name help leads with "Later steps can use this
  draft…". The card and picker say "Needs AI Plus or AI Pro" (on the plan, or the AI add-on); Sending rules says "AI tier: AI Plus".
- Carry (concern 5) applied: the tag box's help says only a run with a contact gets the tag.

## Tests
- pgTAP `ai_usage.test.sql` 25 → 27: a Starter client has AI (AI Plus, `plan_counts`), Stripe-only is not counted, the row's month is the
  client's own (client A in Pacific/Kiritimati), `ai_status` gives "AI Plus" by name. Seen failing first: 4 failures before the migration
  (facts without `plan_counts`, Starter without AI, tier key instead of name), then 2 (the name read through `offer_setup`, which strips
  names) before the fix.
- Unit `tests/unit/ai/step.test.ts` +5 (M1, M3, M4, M7, I2): all 5 failed first. step-picker: approval offered and first after a draft.
- Integration `ai-review-reply.test.ts` +2: a Starter client runs the draft and counts 1 written reply; at 1,500 the step goes to on_fail
  (`AI_REPLIES_USED_UP`, the template's task, nothing called, nothing counted). Mutant: removing the `limit` check fails the second.
- E2E `ai-steps.spec.ts` 3 → 5: plan pointer and links, Starter shows use, the approval panel and picker, the review run log column and no
  contact search, the cap with "AI tier: AI Plus". First run: axe target-size on a flow "+" sitting under the sticky header when scrolled to
  the approval (axe now runs from the top); a full-page capture of a scrolled builder drew the header mid-page (viewport capture now).

## Gate (E5; after `supabase db reset` + `seed:packs` + `demo:seed`, the template changed; each once, unit and e2e never together)
- `npm run test:db`: 107 files, 5285 tests, PASS
- Unit: 211 files, 5064 passed
- `npm run test:int`: 57 files, 540 passed
- typecheck clean; lint 0 errors (1 warning in a ledger mock, not mine); build compiled; `gen:types` no diff
- Full e2e: 352 passed (27.8 min), 0 failed
- `npm run demo:reset`: done

## Screenshots (re-shot, `design/built/33/`)
ai-step-1440/390 (Starter, use box with the Sending rules link), ai-step-no-addon-1440/390 (plan pointer), approval-panel-1440/390,
review-run-log-1440, ai-cap-1440/390. Impeccable detector on the changed UI files: no findings.

## Deviations
1. Stripe's add-on alone and the agency's own client are not run through `usage_take` (client_setup gives them no tier, so its cap would be 0
   and every call would be refused); they are held by the dollar cap only. Making the Stripe add-on a tier inside `client_setup` would cover
   them, but it changes the modules and fee of every client; left to the controller.
2. A retried call (no answer, 5xx) takes another written reply; Anthropic bills each try too.
3. The card keeps Task 32's label "Wait for an approval"; the picker title is "Wait for approval" as ruled.

## Concerns
- The approval step can now be added anywhere; an approval with no draft ticked is valid (a send of an unticked draft is still refused at
  publish, AI_NEEDS_APPROVAL).

## Release (what Renan must do)
- `ANTHROPIC_API_KEY` in Vercel (server only), typed by Renan; a dedicated Anthropic workspace with its own spend limit is suggested.
- Staging: push migrations 20261014232947, 20261014234021, 20261015010906, then `seed:packs` (packs v5 carry the template).
- **M11 go-live check:** after the key is set, run each AI step once on staging before selling (a test review: draft → approve → reply on
  Google; "Sort with AI"; "Summarize with AI"). It is the first real proof that `output_config.format` + `effort` + `fallbacks: "default"` is
  accepted; a 400 would fail every AI step (`AI_HTTP_400`, not retried).
