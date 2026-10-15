# Task 33 re-review 1 (fix round 1: 8a6fcdb5, 03aaa64a, 351b9f8f on 43ef9da5)

Read-only. Read: task-33-fix-1-report.md, the three commits' diffs, EN216/EN217/EN218, the re-shot screenshots (approval-panel-390, review-run-log-1440 and others).

**Verdict: Approved.** Every fix-round item is addressed and nothing new is broken. Three Minor items remain; none blocks.

## Fix-round items
- **EN216, "Wait for approval":** in the picker under Wait or decide, and "Often next" after a draft (step-picker.ts:27, 129). It is Task 32's node as is (step-card.tsx `newStep`: owner or admin, 72 h, no draft ticked, empty on_timeout). The panel offers "Drafts to review" (the workflow's draft names plus any stale ticked name, so it can be unticked), "Who approves" and "Wait at most (hours)" 1–168, which matches the schema bounds (definition.ts:245).
  - **Task 32 carry 1** still holds at both stages; the engine is unchanged.
  - **Publish time:** APPROVAL_TIMEOUT_SENDS and APPROVAL_TIMEOUT_JOINS (publish-check.ts:124, 132).
  - **Run time:** the timeout task goes to the first on_timeout step, else it stops with APPROVAL_TIMEOUT (automation/step.ts:662-667), and a go_to out of it is stopped (automation/step.ts:377).
  - The hint tells the user this in plain words.
- **EN217 / I1, AI from the plan tier, Stripe's ai_addon or the agency's own client** (20261015010906_ai_plan_tier.sql:41, 71). `plan_counts` is true only for a plan tier or an internal account (sql:43), so Stripe-only and agency-own clients are held by the dollar cap only (EN218).
  - **Order in runAi:** status-only, then hipaa and the dollar cap, then inputs, then `usage_take('ai_messages', 1, false)` (automation/step.ts:885-887), then the call.
  - On `limit`, the step fails AI_REPLIES_USED_UP into on_fail with nothing called. On a DB error it throws DbError (it stalls; nothing is skipped).
  - Demo clients skip the take. The integration test covers 1,500 → on_fail with nothing counted, and a mutant check was done.
- **SQL hygiene:**
  - The three functions are re-created from their only (newest) bodies (Task 33's own two migrations): same signatures, no overloads, `search_path = ''`, grants restated.
  - `ai_usage_add` and `ai_step_facts` are now definers, needed for `private.client_setup` and `private.usage_month`, and stay service_role only. `ai_status` stays authenticated only, with `require_client_access` first and the tier name for `is_client_admin` only.
  - send_gate, call_record and health_check are untouched.
- **M9, the month in the client's zone:** `private.usage_month` is used in all three functions (sql:20, 55, 85). The pgTAP case uses Pacific/Kiritimati.
- **I2, the 20 s timeout:** `AI_TIMEOUT_MS = 20_000` (ai/step.ts:24, 135). A unit test pins it, and 35 s + 20 s is under the route's 60 s.
- **I3, the review run log:** `loadRunLog` sets `workflow.reviews` (load.ts:706). The runs and steps tables say "Review" (run-log.tsx:178, runs/page.tsx:228), and FindRuns is hidden (runs/page.tsx:188). The screenshot confirms it.
- **M1–M5, M7, M8:**
  - **M1:** `<` is escaped (ai/step.ts:149).
  - **M2:** `stripSensitive` runs on the review text and the last inbound message.
  - **M3:** the fixed rule is added, and a link fails with AI_BAD_OUTPUT.
  - **M4:** the wider amount regex (ai/step.ts:78).
  - **M5:** new AI nodes are seeded with their defaults, and the template stores `model: "default"`. Packs stay v5 (unreleased), which is fine.
  - **M7:** `message.model` is logged and priced.
  - **M8:** the bound is now written in the comment.
  - **M11:** the line is in the report's release list.
  - **Design nits:** done (links, draft-name help).
- **Gate per the report:** test:db 5285, unit 5064, int 540, full e2e 352/352, gen:types with no diff.

## Rulings on the report concerns
- **Concern 2 (a retried call takes another written reply): accept.** Retries happen only on no answer, 408/409/429 or 5xx, and the ladder caps a step at 7 tries in 72 h (errors.ts:100). So the worst case is 7 replies per step on a rare failure, and Anthropic may bill some of those tries. Over-counting favours the cost guard; no change.
- **Concern 4 (an approval saved with no draft ticked): accept.** The node allows empty `reviews` (Task 32's schema), and the result is a plain "a person says go" gate. Safety is unchanged: a send of an unticked draft is refused at publish (AI_NEEDS_APPROVAL) and at run time (DRAFT_NOT_APPROVED, automation/step.ts:804).
- **Deviation 1 / EN218:** agreed. Concern 3 (the card label) is already carried to Task 92.

## Minor (not blocking; take them in Task 92's copy pass or the next touch)
- **m1 (step-card.tsx:1080):** the "plan" link goes to Settings, Plan, which is a 404 for staff (plan/page.tsx:20, canManageBilling). Staff see the AI note in the builder. Render the link only for those who can manage billing, and plain words otherwise.
- **m2 (automation/step.ts:885):** `usage_take` runs before `runAiStep`'s key check. With no `ANTHROPIC_API_KEY`, each AI step takes a written reply and then fails AI_NOT_CONFIGURED; a non-retryable 4xx also keeps the reply. Check that a key or provider exists before taking, or accept it (before the key exists only).
- **m3 (ai/step.ts:78):** `pounds?` also matches weight ("lost 10 pounds"), so a summary can fail AI_AMOUNT. Drop `pounds?` (the `£` sign and `gbp` still catch money) or accept it.
