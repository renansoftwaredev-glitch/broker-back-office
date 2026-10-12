# Task 19 scoped re-review, fix round 1 (db100ed..3e56ae6)

Scope: the six findings under verification (I1/EN91, M2–M6; M1 is deferred by the controller) and the named risks.

How I checked:
- I read `review-db100ed..3e56ae6.diff` once.
- I ran read-only SQL selects against the seeded demo (the report says `demo:reset` ran twice after 3e56ae6).
- I ran `npx vitest run tests/unit/scripts/demo-data.test.ts`: 96/96, no stray output.
- I did not run `demo.test.ts` (it drains the matcher queue). M3 is verified by reading the code.

## Finding Verdicts

| # | Finding | Verdict | Where |
|---|---|---|---|
| 1 | I1 / EN91: Speed to lead runs start from "New lead" with no webhook endpoint, from hand-entered leads | **ADDRESSED** | scripts/seed-demo.ts:701 (endpoint by owner), :716-718 (delivery), :818 (cause), :1030-1035 (list check); scripts/demo-data.ts:1069, :1463 (`webLeadRuns`) |
| 2 | M2: docs imply the demo ticks on its own | **ADDRESSED** | docs/demo.md:66 |
| 3 | M3: demo.test.ts ticks with the default console logger | **ADDRESSED** | tests/integration/demo.test.ts:81 (`engineTick`), afterEach codes/ids check, :219 |
| 4 | M4: wrong zone comment | **ADDRESSED** | tests/integration/demo.test.ts:66 |
| 5 | M5: `workflow_problems: runs.length` | **ADDRESSED** | tests/unit/scripts/demo-data.test.ts:499 |
| 6 | M6: repeated `spec.deals.some(...)` in the loop | **ADDRESSED** | scripts/demo-data.ts:1234, :1260 |

### Evidence

**1. I1 / EN91.**
- **Endpoints (database):** Northside and Clearflow each have one "Website form" endpoint, made through `owner.session.rpc("webhook_endpoint_create", …p_direction "in", p_lead_source true)`, the aal2 definer path. Each is in, lead source, enabled, auth `standard`, with a Vault secret name, `last_status` 200, and one `webhook…` audit row. No other demo client has an endpoint.
- **Delivered leads:** Northside has 3 and Clearflow 1. Each has source "Website form", no owner, no import mark and no location.
- **Runs:** every Speed to lead run's `caused_by_event_id` is its own lead's `lead.received` event, with match `{source: webhook, created: true, endpoint_id}`.
- **EN39:** every such event predates the workflow's `enabled_at`. The matcher skips them without an `error_code` (engine_match_events sets one only on an exception, 20261011201030:248). So `hq_engine_problems` never counts them as set aside once something drains the queue.
- **Workflows list check:** it applies `workflowNeeds` with `connected` holding "webhooks" exactly when the client has an endpoint, which is load.ts:72's own rule. No other need line mentions a webhook, so the `/webhook/i` filter catches only `CONNECTOR_WORDS.webhooks`.
- **Unit test (:413):** it proves the rule both ways, asking for a webhook without one and not with one. It also pins the delivered leads' shape and that they come last in the plan.

**2. M2.** The docs now say: "Locally nothing runs it on a schedule: it runs when `/api/engine` is called, or right after a webhook delivers a lead". This is accurate: the inbound route calls `kickEngine()`, which runs `runEngine` in-process through `after()` (kick.ts:12-23).

**3. M3.**
- `EngineDeps.log` is `Pick<Console, "error">` (run.ts:38). Every tick in the file now goes through the capturing logger.
- afterEach requires every line to be `engine: …` with only code/runId/nodeId/clientId keys and no address, number or text.
- The no-consent test asserts the exact NO_CONSENT line.
- Nothing on the tick path calls `console` directly (the only direct calls are in gallery.ts and kick.ts, neither reached).

**4. M4.** The new figure (at most 4 h, São Paulo to London in British summer time) is right. Every other pair, including the wrap from Auckland to Honolulu and Sydney to Auckland around the DST changes, is 3 h or less.

**5–6. M5 and M6.** Both are as specified.

## Named-risk checks

- **webhook_delivery as the route calls it.**
  - The seed calls it with the service-role client (`db.rpc`), which is the only role granted execute (revoked from public, anon and authenticated; 20261011122555:138-139). It is called with the client's own id and endpoint, as the route does after `scopedDb`.
  - `engine.bulk`, the lead mark and the one `lead.received` event are all inside `webhook_delivery`, which the seed does not touch. `p_consents: []`, so no consent is invented.
  - The seed does not check a signature: it has no request and is a trusted local caller, the same position as the route after its check. That is acceptable.
  - The secret `webhook_endpoint_create` returns is dropped. It is not printed, logged, written to `.demo/login.md` (`writeLogin` is unchanged) or stored outside Vault (only `vault_secret_name` is kept, by the definer).
  - One deviation: the row skips `prepareImportRows` (see New Breakage, Minor).
- **Endpoints through the owner's aal2 session:** yes (seed-demo.ts:701). Only the route-side `last_delivery_at`/`last_status` are written with the service role (seed-demo.ts:~727), as the route itself writes them.
- **List check uses the list's own rule:** yes (`workflowNeeds`, needs.ts; `connected` as load.ts:72).
- **Contact counts in docs:** the database has Northside 31, Clearflow 25, Summit 30, Hartley 24, Trifecta 26, Funding 26. That matches "24 to 31 contacts", Northside "31 contacts (three of them web leads…)" and Clearflow "25 contacts".

## New Breakage in the Fix Diff

- **Minor: the seed's web-lead row skips `prepareImportRows`** (scripts/seed-demo.ts:716).
  - The route passes every row through `prepareImportRows([...], defs)` (EF19: trims, validates the email, normalizes the phone, strips sensitive numbers) and then adds `missing_required: []` (route.ts:151-161). The seed hands `webhook_delivery` a hand-built row.
  - The stored contacts are the same today: the seed's data is synthetic and already clean (E.164 phone, lower-case email, no custom fields, no sensitive numbers), and `import_contacts`' `reject_sensitive` is still the backstop.
  - But the comment at :694 claims the route's path, and a future change to the cleaning (or a web lead with custom fields) would drift unseen.
  - Fix: `const [row] = prepareImportRows([{ first_name, last_name, email, phone, source }], []).rows;` then `p_row: { ...row, missing_required: [] }`.

No other breakage:
- The web-lead guard in `seedClient` (:226 and the pointer check) prevents an orphaned pointer.
- `contactIds[i]` is filled at stage 0b, before stage 1 or 3 reads it.
- Unit 96/96, and Northside still has no HQ flags.

## Out-of-Scope Observations

- The `p_url`/`p_preset`/`p_field_list: null as unknown as …` casts (seed-demo.ts:~704-708) work around optional RPC args. Omitting them would be cleaner. Cosmetic.
- The demo endpoints have `preset` null, while the route reads `endpoint.preset ?? "generic"`. I did not check whether the Webhooks page stores "generic" explicitly. If it does, the demo's endpoint differs in that one column. This is not visible as far as I can tell.
- M1 (no committed engine-fidelity test) stays deferred by the controller.

**All six findings addressed.** One Minor in the fix diff (the `prepareImportRows` skip), with nothing broken.
