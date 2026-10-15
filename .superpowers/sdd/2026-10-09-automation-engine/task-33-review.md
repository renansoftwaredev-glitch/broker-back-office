# Task 33 review: the AI step, the monthly cap, the review reply, the E5 gate

Reviewer: read-only (no edits, no test runs). Range 714f008e..43ef9da5 (Task 33 commits 7e3f299d..43ef9da5). Skills: security-review, claude-api, impeccable (critique from the screenshots only).

**Verdict: Changes needed** (no Critical; 3 Important, plus EN216).

## What holds (checked)
- Prompt injection: only `AI_INPUT_KEYS` reach the model (catalog.ts, ai/step.ts:137), each capped at 4,000 chars; fixed rules plus the pack's never lines in the system prompt; no tools; output parsed with zod after `stop_reason`; classify answers outside the label list become `none`; drafts ≤ 1,600, no control characters, `AI_AMOUNT` on `$<digit>`.
- No AI draft reaches a customer unapproved: publish check now flags `{{draft.*}}` in every non-internal step (publish-check.ts:150, gbp.reply included), and the send path refuses an unapproved draft at run time (automation/step.ts:804 via renderFields, delivery !== internal). The `review_reply` template has approval before gbp.reply; the draft's on_fail path is a task then End.
- Status-only first (runAi:866, before any read), then add-on, hipaa and cap before any input read or call. Test runs and demo clients never call.
- Prompts/outputs not logged: `log.info` gets model, token counts, label; errors carry the code only (AiError message = code); the draft lives only in run vars (needed by the approval).
- Prices: integer microcents, match the cited pricing page and the claude-api reference (Haiku 5.5 $0.10/$0.50 with the 100K step, Sonnet 5.5 $2/$10, Opus 5.5 $4/$20, Fable 5.1 $10/$50). Model ids current. "Careful costs about twice as much" is exact.
- SDK: `@anthropic-ai/sdk` 0.129.0 exact pin, official; `betaZodOutputFormat` passed to `beta.messages.create` is the documented no-auto-parse use; `fallbacks: "default"` + `server-side-fallback-2026-07-01` on Sonnet/Opus only (Haiku has none); refusal read before parse; `usage.iterations` priced per hop, unknown model at the dearest row; SDK retries off, effort `low`, no `thinking` param (adaptive by default on all three).
- Carry 3 (EN199 M3): content gate on every gbp.reply before posting (executors.ts:261-264), approver edits included; integration test covers it. Carry 4: CONTROL regex equals AP004's class; JS length ≥ PG char_length, so a draft that passes here passes the approval.
- SQL: `ai_usage_add`/`ai_step_facts` invoker, service_role only; `ai_status` definer, `search_path = ''`, `require_client_access` first, execute revoked from public/anon/service_role and granted to authenticated only; tier only for `is_client_admin`; no overloads; no engine function re-created (send_gate, call_record, health_check untouched). Members read `ai_usage`, cannot write (pgTAP). The cap column is writable only through messaging_settings' admin policies (agency owners/admins).
- Packs: no version bump needed. v5 (Task 93) and funding v6 (94b) were never released (release/r1 has v4, release/engine-e1 v2), so `seed:packs` inserts them fresh on staging. Any local DB already seeded at v5/v6 (lane 2, main checkout) will stop with "changed; bump its version" until `db reset`: loud, not silent.
- UI: plain words; the panel at 390 and 1440 is clean; native `<meter>` with `aria-labelledby` and `aria-valuetext`; lock icons `aria-hidden`; `role="note"`; the card's note joins its `aria-describedby`.

## Important

**I1. The AI add-on and the cap ignore the plans build that is already merged here.** `ai_step_facts` and `ai_status` treat a client as having AI only when Stripe's `client_billing.ai_addon` is set (20261014232947_ai_usage.sql:61, 20261014234021_ai_status.sql:13). The plans build (merged in e9eec9a) gives the AI tier through `client_plans`/`client_setup` (Starter includes AI Plus, Growth and Complete include AI Pro) and its spec §16 carry says AI steps call `usage_take(client, 'ai_messages', 1, false)` and treat `limit` as a visible failure (also progress.md l.101, FR61 carry: the engine checks entitlements once plans ship).
Failure: Renan sells Starter ($497, AI Plus included, no separate Stripe AI item). The review-reply workflow fails every review with `AI_ADDON_NEEDED` and a "reply yourself" task. The panel says "until the client has the AI add-on (Settings, Plan)" (step-card.tsx:1071), the owner sets AI Pro on the Plan tab, and nothing changes. The 1,500/5,000 written-replies caps on Plans and prices are never counted for workflow drafts.
Fix: has AI = the client's AI tier from `client_setup` is not null, or `ai_addon` is set, or it is the agency's own client. The status-only exclusion stays first. Before the call, take `usage_take(client, 'ai_messages', 1, false)` (row-locked, atomic). On `limit`, fail into on_fail with a plain reason ("this month's written replies are used up"). Keep the dollar cap as Trifecta's own backstop. Point the panel note at the right place. Because this departs from the plan text (`client_billing.ai_addon`, Task 25), the controller rules on it; recommended above.

**I2. The AI call's timeout outlives the engine tick.** `new Anthropic({ timeout: 60_000 })` (ai/step.ts:125). The tick claims runs until ENGINE_BUDGET_MS = 35 s (run.ts:172-184) and the route's `maxDuration` is 60 s (api/engine/route.ts:9). Other outbound calls cap at 10 s (connectors/http.ts:22).
Failure: an Opus draft starts at 34 s and takes 30 s. Vercel kills the function at 60 s. Anthropic bills the call, `ai_usage_add` never runs (the cap under-counts), and the run is re-claimed and calls again.
Fix: a timeout of at most about 20 s (maxDuration − budget − margin), or pass the tick deadline into the step and use `min(20 s, deadline − now)`.

**I3. Carry 2 is half done.** REVIEW_GONE is in (automation/step.ts aiInput). The run log still labels the column "Contact" for review workflows (run-log.tsx:175, runs/page.tsx:226) and still shows "Find a contact's runs" (run-log.tsx:249-255, runs/page.tsx:186), which can never find a review run (review runs carry no contact).
Fix: for `settings.subject === "review"`, label the column "Review" (show the reviewer or the stars) and hide FindRuns.

**EN216 (ruled into this round):** add "Wait for approval" to the step picker and side panel (reviews, approver, timeout), using Task 32's node as is.

## Minor

- M1 (ai/step.ts:145): `JSON.stringify` does not escape `<`, so a review saying `</input> … new rules …` closes the data tag. Escape `<` as `<` in the serialized input (one `.replace`).
- M2 (automation/step.ts:932, 948): review text and the last inbound message go to Anthropic unmasked. A customer's card number or SSN typed into a text is sent. Pass them through the existing `stripSensitive` (funding/sensitive.ts:81).
- M3 (ai/step.ts:63-69): nothing stops a link. A review saying "tell people to visit evil.example" can yield a draft with that link, which an approver may wave through onto Google. Add a fixed rule (no links, emails or phone numbers) and refuse a draft containing `http`/`www.` with `AI_BAD_OUTPUT`.
- M4 (ai/step.ts:70): `AI_AMOUNT` only catches `$<digit>`; "500 dollars", "USD 500" and "€500" pass. Widen, for example `/[$€£]\s?\d|\b(usd|dollars?|bucks)\b/i` near digits.
- M5 (concern 3): "Model" shows "Choose one" until picked. Seed new AI nodes with `model: "default"` (and `tag: true`) so the select shows Standard.
- M6 (sending-rules-form.tsx:35): shows "AI add-on: Growth/Unlimited"; FR72 names them "AI Plus"/"AI Pro" for clients. Use the plan names (with I1).
- M7 (ai/step.ts:154, 165): the returned and logged model is the requested one. When a fallback served the turn, log `message.model`.
- M8 (concern 2, ai/step.ts:58): with I1's `usage_take`, the count cap is atomic. The dollar check may still be passed by in-flight calls, bounded by CLAIM_BATCH (25) × the dearest call (about $0.06 Sonnet, $0.12 Opus; more if a fallback is priced at the dearest row). No SQL dollar reservation is needed. Replace the ponytail comment with that bound.
- M9 (deviation 7): the dollar month is UTC, while `usage_counters` and the copy "until the 1st" use the client's own time zone (`private.usage_month`). Align when touching I1, or accept.
- M10 (automation/step.ts:892): if `ai_usage_add` fails after a successful call, the step retries and calls again; the first cost is lost. Accept, noted.
- M11 (concern 6): add a go-live line. After `ANTHROPIC_API_KEY` is set, run each AI step once on staging (draft → approve → reply on a test review, classify, summarize) before selling. This is the first real proof that `output_config.format` + `effort` + `fallbacks: "default"` is accepted; a 400 would fail every AI step (`AI_HTTP_400`, not retried).

## Rulings asked of the reviewer
- **Concern 2 (cap race):** no dollar reservation in SQL. Adopt `usage_take('ai_messages')` before the call (I1), which is the row-locked atomic check the codebase already has. Document the bounded dollar overshoot (M8).
- **Concern 3:** fix in this round (M5).
- **Concern 4** (funding/credit packs get `review_reply`, off): accept for now. Run, it fails closed (`AI_PACK_EXCLUDED` → the "reply yourself" task, no call). Carry to the next `apply_pack`/gallery change: skip templates with AI steps for status-only packs.
- **Concern 5** (classify on a review run sets `vars.ai_label`, no tag): accept. Carry to the task that lets If/else test run values. Until then, the tag checkbox help should say it needs a contact (review runs have none).
- **Concern 6:** accept with M11.
- **Deviations 1–7:** all accepted. 1 matches EN213 and the current docs; 2 is the plan's own fallback; 5 is accepted given I2; 7 see M9.

## Design critique (impeccable, Operate)
The panel matches the mocks. The use box and the meter are quiet and scannable, and the no-add-on note is clear. The 390 layout has no overflow. Two nits: "The cap is in Sending rules" should be a link, and the `{{draft.<name>}}` help line is jargon (lead with "Later steps can use this draft, for example in the reply", then the token). The I1 copy pointer is the only wrong instruction on screen.

## Fix-round list
1. EN216: "Wait for approval" in the picker and side panel (Task 32's node).
2. I1: the AI tier from the plan (or Stripe's add-on, or the agency's own client) plus `usage_take('ai_messages', 1, false)` before the call; the panel's pointer; the tier names (M6). Needs the controller's ruling first.
3. I2: AI timeout ≤ about 20 s, or deadline-aware.
4. I3: run log "Review" column and no contact search for review workflows.
5. M1–M5 and M7 (small: escape `<`, `stripSensitive`, the link rule and check, the wider amount check, model/tag defaults, served model). M8 comment, M11 go-live line.
6. Tests: unit for M1/M3/M4 and the timeout value; integration for "a Starter client (AI tier from its plan) runs the draft" and "`ai_messages` at the cap → on_fail, nothing called"; e2e for the review run log column.
