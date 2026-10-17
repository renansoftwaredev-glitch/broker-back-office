# Task 92-1 review: webhook hardening (C05, C06, C07, C79, C80, C81, "no oracle")

Reviewed: `a6ade600..032a0fbe` on `feat/lane2g` (`C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`), with the plan rows, the report and the package diff. The checkout was left as it was found: every mutation below was reverted with `git checkout -- <file>`, and `git status` shows only the untracked `.superpowers/.../design/built/33/` that was already there.

1. **Spec Compliance:** ❌. C05, C06, C07, C79, C80 and C81 are met as the plan words them. The dispatch's "no oracle" rule is not met: on `twilio/voice` the change adds a new oracle on a public identifier (I1).
   ⚠️ Not verified:
   - Whether a real Calendly retry of `invitee.created` after a cancel carries `status: "canceled"` (go-live click-through).
   - That Stripe "Edit destination" keeps the signing secret and sends later retries to the new URL. The doc's Resend step covers the case where it does not.
   - That no deployment with real money has an Authorize.net connection whose `hook_key` is null. I have no access to staging or production.
   - That hosting access logs hold the path keys. This is true of any path token and was not checked on Vercel.
   - I ran no e2e and did not re-run the full suites.

2. **Strengths**
   - **One answer for every target that is not live.** `nothingHere()` (Authorize.net, Calendly, Resend), `NOT_FOUND` (webhooks in) and `plain()`/`ok()`/`twiml()` (Twilio) all answer before any signature work. None of them counts or clears a streak. The tests loop every target × signed/forged/unsigned and check status, body and `Cache-Control`. The Calendly and webhooks-in tests also check that these posts never lock the address out.
   - **C07 is done in the shape R2-1 asks for.** Authorize.net and Resend now use `watched(..., false)`. Only the route's own answer after a matched signature clears "app" (`handled()`, and `matched && status === 200` for Resend). Mutations M1 and M10 show the tests catch a regression.
   - **C81 is narrow and still visible to health.** The `^DB_2[23][0-9A-Z]{3}$` pattern has a unit test that also checks the codes that must not match (40001, 40P01, 57014, P0001, CR020, `DB_unknown`). The `WeakSet` marks a 200 that hides a failure, so `watched()` still counts it under "app". The route tests force real SQLSTATEs through triggers and compare 40001 (500, retried) with 23514 (200).
   - **Stripe path key.** It is compared in constant time (`keyMatches`: sha256 of both, then `timingSafeEqual`) before the body is read. A missing or misshapen key answers 503, a wrong key 404, and neither is counted.
   - **Authorize.net `hook_key`.**
     - Made from 24 random bytes (192 bits), and the database enforces it as unique and of the right shape.
     - Kept on every reconnect (M11).
     - Connections made before Task 92 move to the new address on reconnect, and Disconnect removes the numbered webhook (M12). The fallback carries a `ponytail:` note saying when to drop it.
   - **C79 lease.**
     - It is taken in one conditional UPDATE, which two concurrent presses cannot both win under READ COMMITTED.
     - It is released compare-and-set on its own value, in `finally`.
     - It shares the poll's lease (`engine_claim_polls`/`engine_poll_done` use the same compare), so the daily check never runs halfway through a connect.
     - Each Calendly call is capped at 10 s (`http.ts:22`), so the 120 s lease is ample. M6a and M6b show the tests catch a regression.

3. **Issues**

   **Critical:** none.

   **Important**

   - **I1. `src/app/api/hooks/twilio/voice/[step]/route.ts:108`: a new existence oracle keyed on public phone numbers.**
     - **Before `032a0fbe`:** an unknown number, a number with calls off, and an AccountSid mismatch all answered 403. Only a Deleted client answered 200.
     - **Now:** an unknown number or one with calls off answers 200 plain TwiML (`:94`, `:96`). A number Trifecta manages, whose client is live and has a token, answers 403 at `:108` to any AccountSid, or to none.
     - **The probe:** anyone can POST `/api/hooks/twilio/voice/in` with `To=<any business's number>` and no signature. A 403 means "this business runs on Trifecta and is live". `/voice/status` skips the `voice_on` check, so it also reveals numbers used only for texts.
     - **Why it matters:** the targets are public and can be enumerated by number block, so this discloses Trifecta's client list and helps targeted phishing. It contradicts the task's own "no oracle" goal, and the report's residuals do not list it.
     - **Fix:**
       - Treat a mismatch as "not live": `if (account !== params.AccountSid) return plain(step);`. A code may be logged, but never a number.
       - Keep 403 only for a bad signature under the client's own AccountSid, which needs the client's AccountSid.
       - Make the same one-line change at `status/route.ts:54` (`return ok();`) and `inbound/route.ts:46` (`return twiml();`) so all three routes behave alike.
       - Change the old expectations at `tests/integration/connectors-twilio-voice.test.ts:271` and `:349` (and the matching status/inbound ones). Task 89 set them, so the controller should rule first.
       - Add a test that an unmanaged number and a managed number with a wrong AccountSid get the same status and body.

   **Minor**

   - **m1. `src/app/api/hooks/twilio/status/route.ts:54`: the report's AccountSid 403 probe.**
     - **Rating:** low.
     - **What it reveals:** the target is our sequential message id. `?m=N` with any AccountSid returns 403 when message N exists for a live client with Twilio set up, and 200 otherwise. That leaks the platform's message volume and its growth, but no client identity and no content. Forging a health alert still needs the client's AccountSid.
     - **Fix:** the same one-liner as I1, at no cost. Twilio retries status callbacks at most once, and a real callback always carries the right AccountSid.
     - **Inbound (`inbound/route.ts:46`):** keyed on a 128-bit Messaging Service SID that is not public, so it is negligible.
   - **m2. `hook_key` is not stored like the other secrets.** It sits in a plain column. `connections_select` (`supabase/migrations/20261011050735_send_gate.sql:580`) lets every member with access to the client read it through PostgREST, including assigned staff.
     - **Impact:** an insider could post forged Authorize.net refusals (health noise). They could also keep a Calendly address in the 120-refusals-per-minute lockout, which answers 503, and then Calendly disables the webhook after 24 hours. This lockout risk predates the task (Task 48).
     - **Logs:** no route logs the key. The path does reach hosting access logs, as with any path token.
     - **Fix (later migration):** take table-level `select` on `connections` away from `authenticated`. Grant a column list instead: the browser reads only `provider, status, last_error_code, scopes, account_ref`, plus `client_id` in HQ.
   - **m3. C81 on the money routes leaves no lasting trace.**
     - **What happens:** a SQLSTATE 22/23 on a Stripe or Authorize.net payment is answered 200. The provider's dashboard then shows the delivery as successful and never retries. The only traces are one log line and +1 on the "app" streak, and the next good delivery clears that streak. One payment can therefore go unrecorded with no alert.
     - **Is it still an improvement?** Yes. The old 500-forever ended with the provider switching the webhook off.
     - **Decision for Renan:** on money routes, raise a lasting alert when this happens, or keep the event id in a dead-letter list so it can be replayed. 92-4's C03 reconciliation covers Authorize.net only.
   - **m4. `docs/go-live.md:456-458`: migration steps.** See the section below. Three changes:
     - Add a release gate line (the Authorize.net count query).
     - Add a check after the Stripe edit: one delivery shows 200.
     - Say that on staging the Resend step is required, not optional: test mode retries only a few times.
   - **m5. Test gaps.** In the mutation run, M2, M13, M19 and M20 survived.
     - `tests/integration/payments-authorizenet.test.ts:411`: the "pending" fixture has no `account_ref`, so `!found.account_ref` already catches it. Removing the route's `status === "pending"` check (M2) changes nothing. In practice the check is redundant: a pending Authorize.net row never has `account_ref`. Fix the fixture or drop the check.
     - `src/app/api/hooks/calendly/[hookKey]/route.ts:65`: the "token gone from Vault" → `nothingHere()` path is untested (M13: changing it to `refuse()` passes).
     - `src/app/api/hooks/twilio/inbound/route.ts:50`: the `keyless` short-circuit is untested (M19). Without it, a keyless post falls through to `noteWebhook("twilio","app",false)` and clears the "app" streak, which breaks R2-1. The test only checks the client's own streak, which stays 0 either way. Fix: seed `twilio/app` = 1 and assert it stays 1.
     - The C81 wiring on `stripe/platform`, `stripe/connect` and `resend` has no route test. In M20, `failedInside` → `reply(500)` on the platform route passes `connectors-stripe-platform` and `release-safety`. A grep finds no 22/23 test for connect or resend either. Fix: one trigger-based test, for example on the Stripe connect route's `payments` insert.
   - **m6. First connect only: `calendly/[hookKey]/route.ts:54`, `authorizenet/[hookKey]/route.ts:66`.** A `pending` row now answers 200 and drops the post. Before, Calendly answered 401 and Authorize.net 500, and both retried. The window runs from the moment the provider's webhook exists to the "connected" update, which is under a second. Accept it, but note it.
   - **m7. `src/app/api/hooks/in/[publicId]/route.ts:120` with `:74`.** For an endpoint whose secret is gone, the route still writes `last_delivery_at` and `last_status = 404`, while the comment and the report say nothing is written. This is harmless, and arguably useful on the card. Fix the comment.
   - **m8. C79 does not cover Disconnect (an older race).** Suppose Connect runs in tab A and Disconnect in tab B at the same moment:
     - The connect's updates hit 0 rows, and nothing stops it.
     - It still makes a Calendly subscription and stores `conn_calendly_<client>` in Vault, with no row behind either.
     - It answers "Calendly connected".
     - The next connect cleans this up through `before`.
     - **Fix:** add `.select("id")` to the `named` update at `src/lib/actions/connections.ts:2012`, and stop with the busy words when it returns no row.

## No oracle: what still differs, per route

| Route | Same answer for unknown, pending, keyless, deleted? | Live target with a bad signature | Remaining differences, and whether they matter |
|---|---|---|---|
| authorizenet/[hookKey] | Yes: 200, empty | 401 | A live key answers 401 to an unsigned post; it needs the 192-bit key, so it does not matter. A key gone from Vault answers 401 unsigned and 200 when shaped (accepted residual; no app path creates it). |
| calendly/[hookKey] | Yes: 200, empty | 401 (counted toward the lockout) | Same as Authorize.net. The Vault-miss path is untested (m5). |
| resend/[publicId] | Yes: 200, empty | 401 | Needs the 144-bit public id. Does not matter. |
| in/[publicId] | Yes: 404 JSON | 401 | The keyless case writes `last_status` (m7). Not visible from outside. |
| stripe/platform, stripe/connect | No per-target lookup. A wrong key gets 404; none set up gets 503 | 400 (counted) | 503 vs 404 says only whether Stripe is set up. Does not matter. |
| twilio/inbound | Yes: 200 `<Response/>` | 403 | AccountSid mismatch → 403. Needs a 128-bit MG SID. Negligible. |
| twilio/status | Yes: 200, empty | 403 | AccountSid mismatch → 403 on a sequential id: message volume (m1, low). |
| twilio/voice/[step] | Yes: 200 plain TwiML | 403 | **AccountSid mismatch → 403, keyed on a public phone number: the client list (I1, Important, new in this commit).** |

Timing differs everywhere (one lookup vs. a Vault read and an HMAC), but only where the status code already differs, so it adds nothing.

## Path tokens

- **Entropy:**
  - `hook_key` is 24 random bytes as base64url (192 bits), enforced by the column check.
  - `STRIPE_WEBHOOK_PATH_KEY` is checked for shape only (32–128 of `[A-Za-z0-9_-]`). The doc says to make a 32-byte hex value (256 bits).
  - A typed low-entropy value would pass the check. This is a nit.
- **Comparison:**
  - Stripe compares in constant time (`keyMatches`).
  - Authorize.net and Calendly look the key up with an index equality on a random 192-bit value. Constant time is not meaningful there; this matches the Calendly precedent.
- **Logging:** never logged by the app. Routes log a code and the client id. Calendly's lockout key is kept in memory only.
- **Storage:** a plain column readable by members, not Vault (m2).

## Signatures before writes; forged and replayed posts

- Every route checks the signature (or Twilio's AccountSid and signature) before any database write or provider call.
- The cross-client lookups before that are reads only, as ruling 53 allows. Webhooks-in writing `last_status` for a live endpoint is the existing design.
- A forged post changes nothing and clears nothing. M1 and M10 show the tests catch that for Authorize.net and Resend; M19 shows Twilio inbound keyless is not covered.
- **Replays:** a captured, correctly signed Authorize.net notification can be replayed (no timestamp in the signature). It reaches `provider_event_seen` → `handled()`, writes nothing new, and clears the "app" streak. Doing it needs the 192-bit address and a captured body, so it is acceptable. Stripe, Calendly and Resend replays are bounded by their 3–5 minute windows.

## Deterministic failures (C81)

- SQLSTATE class 22/23 answers 200 with `{ code }` logged and does not loop.
- Contention (40001/40P01), timeouts, `PGRST*`, provider errors (`UNEXPECTED`) and custom `P0001`/`CR0xx` still answer 500, so the provider retries.
- This is on all nine routes:
  - Twilio inbound: empty TwiML.
  - Voice: the fallback's words, the same thing a 500 made Twilio play before.
  - Webhooks in: 200, and the card still shows 500.
- Calendly and webhooks-in are not wrapped in `watched()`, so their failures are never counted for health. This was already so.
- **Watch item:** 23505 inside a race between two deliveries of the same event is transient in nature. Every money function I know of uses `on conflict`, so I did not count it as a finding. See m3 for what money routes lack.

## Calendly

- **C79:** the lease cannot strand a key between two connects, and it is released on every outcome (`finally`, compare on its own value), including a thrown `failed(...)`. It does not cover Disconnect (m8, an older race).
- **C80:**
  - `p.status === "canceled"` skips a create, including a create that is a reschedule. This is exactly the fix the plan's C80 row asks for.
  - **Remaining risk:** if Calendly re-sends the original snapshot (`active`) on a retry, the fix does nothing. The go-live click-through checks this.
  - **Fallback if the click-through shows `active`:** a tombstone for a cancel of an id we never booked, so the later create is dropped.

## Migration path (Stripe and Authorize.net addresses)

**Stripe: no payment is lost, as long as the edit happens in the same sitting as the deploy.**
- Between the deploy and the edit, the old addresses answer 404.
- Live mode: Stripe retries a 404 for up to 3 days.
- Test mode (staging): Stripe retries only a few times over hours, so the doc's Resend step is what saves events there.
- Order:
  1. Set `STRIPE_WEBHOOK_PATH_KEY` for that deployment.
  2. Deploy.
  3. Edit both destinations straight away, test mode and live mode.
  4. Check that one delivery now shows 200 (resend a recent one). The doc lacks this step.
  5. Resend every delivery that failed since step 2.
- A grace route on the old addresses is not worth it. It would reopen the very hole C06 closes (forged signature posts counted toward the health alert), to save a window Stripe already covers.

**Authorize.net: yes, there is a window.**
- **What happens in it:** from the deploy to each client's reconnect, the numbered address answers 200. Authorize.net marks each notification delivered and never retries it, so the payment is not recorded. The invoice also stays open, so the invoice chaser keeps sending "past due" to a customer who paid. The doc covers this only with a hand comparison.
- **Who it affects today:** only staging sandbox accounts. Production has not launched, and every connection made after Task 92 has a key, so no real money is at risk now. A grace path is therefore **not worth building now**.
- **Safest order:**
  1. **Release gate (add to go-live.md).** On the target database, before the deploy, run `select count(*) from public.connections where provider = 'authorize_net' and hook_key is null`. It must be 0 on any deployment that takes real payments.
  2. **On staging:** deploy, then reconnect each sandbox client straight away, then do the hand comparison.
  3. **If the gate ever finds a real connection:** first add a grace path to `authorizenet/[hookKey]`:
     - accept `^[1-9][0-9]{0,17}$` only for an `authorize_net` connection whose `hook_key` is null;
     - check the signature with that connection's own key;
     - never call `noteWebhook` for refusals on that path, so the C06 health-forgery vector stays closed;
     - remove it together with the `anetHookUrlOf` fallback.

     That is about 10 lines plus one test, and the window disappears.

## Tests

**Baseline on the lane-2 stack:**
- Unit `tests/unit/monitoring/webhooks.test.ts` and `tests/unit/connectors/calendly.test.ts`: 8/8.
- Integration (NODE_OPTIONS=--max-old-space-size=4096), `payments-authorizenet`, `connectors-calendly`, `connectors-resend`, `hooks`, `connectors-stripe-platform`: 80/80.
- Integration `connectors-twilio-voice`, `connectors-twilio`, `connectors-twilio-inbound`: 76/76.
- `npm run demo:reset` was run afterwards. No e2e was run.

**Mutation spot-check** (each mutation reverted at once; tree clean at the end):

| # | Mutation | Result |
|---|---|---|
| M1 | Authorize.net `watched(..., false)` → default `clears` | killed (health test and one-answer test) |
| M2 | Authorize.net route: `status === "pending"` check removed | **survived** (m5: the fixture has no `account_ref`; the check is redundant) |
| M3 | `REPEATS` never matches | killed (2 unit tests) |
| M4 | `watched()` ignores `failedInside` | killed (unit) |
| M5 | C80 `status === "canceled"` removed | killed (unit) |
| M6a | Calendly lease condition (`.or(...)`) removed | killed |
| M6b | Calendly lease release removed | killed |
| M7 | Stripe path key always matches | killed |
| M9 | Calendly route: pending check removed | killed |
| M10 | Resend `watched(..., false)` → default | killed |
| M11 | Authorize.net `hook_key` not kept on reconnect | killed |
| M12 | Numbered address not moved on reconnect | killed |
| M13 | Calendly Vault miss → `refuse()` | **survived** (m5) |
| M15 | Twilio status keyless → 403 | killed |
| M16 | Webhooks-in no secret → 401 | killed |
| M17 | Calendly C81 wiring → `reply(500)` | killed |
| M19 | Twilio inbound `keyless` short-circuit removed | **survived** (m5: the "app" streak gets cleared) |
| M20 | Stripe platform C81 wiring → `reply(500)` | **survived** (m5; connect and resend have no 22/23 test either) |

4. **Assessment**

**Task quality:** Needs fixes

**Reasoning:** C05, C06, C07, C79, C80 and C81 are well built and mostly well tested. But the "no oracle" change on `twilio/voice` turns a uniform 403 into a 200/403 split keyed on public phone numbers, which discloses the client list. One-line fixes on voice (and, for consistency, status and inbound) and a ruling on the old Task 89 expectations are needed before the task can be trusted. The Minor test gaps should go in the same fix round.

---

## Re-review 1 (fix rounds 1 and 2: `032a0fbe..eee65a8a`, commits `39bb74ce` and `eee65a8a`; Rulings EN236 and EN240)

**Verdict: Open findings.** This round adds 1 Important and 4 Minor findings. Two of them (R1-I1 and R1-m2) come from gaps in my own round-one fix suggestions. The checkout is as I found it. Every source mutation was reverted with `git checkout`. The two database mutations were put back and checked: the column privileges match the pre-mutation listing, and `schema`, `rls` and `send_gate` pgTAP pass. Leftover checks: 0 `public.test_*` functions, 0 open problems, 0 orphan `conn_` secrets.

### Status of each round-one finding

| Finding | Status | Evidence |
|---|---|---|
| I1 (voice oracle), EN236 | **Answer fixed; a timing oracle remains (R1-I1)** | `voice/[step]/route.ts:109` and `status/route.ts:55` answer with `plain(step)` and `ok()`. `inbound/route.ts:46` answers `twiml()`. The new probe test compares status, headers and body byte for byte. Mutations R1–R3 killed. |
| m1 (status probe) | Answer fixed; same timing gap (R1-m1) | R2 killed |
| m2 (`hook_key` readable by members) | **Fixed** | Migration `20261016015223`: column grants, all 14 other columns. No path to members remains: `engine_claim_polls` is for the service role only, and no member `select *` exists. pgTAP 8/8. D2 killed. |
| m3, EN240 | **Fixed** (copy nit R1-m4) | See below. |
| m4 (go-live) | **Fixed** | `docs/go-live.md`: step 0 is the Authorize.net `hook_key is null` = 0 gate; step 2 adds "resend a recent delivery and see 200" with the meaning of 404/503/400; Resend is required on staging. |
| m5 (survivors M2, M13, M19, M20) | **Fixed: all four now killed** | The Stripe connect and Resend C81 wiring are covered too (M21, M22). |
| m6 | Accepted (controller) | — |
| m7 | **Fixed** | The comment is corrected and `hooks.test.ts` asserts `last_status = 404`. |
| m8 | **Partly fixed (R1-m2)** | The guard works for its window (M23 killed). The main window is still open. |

**EN240 check:**
- **Money failures:** a money webhook's deterministic failure still answers 200. It opens exactly one `payment_unrecorded:<provider>.<md5>` problem with words and "What to do", and alerts the owners once.
- **No duplicates:** a resend, or the same failure again, only refreshes `seen_at`, through the partial unique index and `on conflict`. Two concurrent first failures cannot both alert, because the second waits on the first's insert and then sees `alerted_at` set.
- **Stays open:** the `health_problems_keep_manual` trigger keeps the problem open against `health_check` (mutation D1, trigger disabled: 7 pgTAP failures). Only `health_problem_done` closes it: it is a definer with `search_path=''`, needs aal2 owner/admin, is audited, and has explicit grants.
- **Visible in HQ:** HQ Health shows it with Mark done. `hq.spec.ts` passed 10/10, including "a payment problem stays until Mark done".
- **Non-money failures:** a problem opens only past 3 per provider and code in the clock hour ([A], as reported).
- **No sensitive data in the row:** the row and the alert hold the provider name, the client's business name (≤80 characters), the code and the provider's event id (`evt_…` or Authorize.net's `notificationId`). There is no payload, card data or bank data. The `app_errors` row holds the route, name and code only. The integration test asserts no `cs_`/`pi_` ids.
- **No pre-authentication trigger:** I found no way to call `webhook_failure_record` before authentication. Every lookup before the signature is shape-checked, so no 22/23 can arise before it.

### Open findings

**Important**

- **R1-I1. `src/app/api/hooks/twilio/voice/[step]/route.ts:96-109`: the I1 oracle is still there, now as a timing difference.**
  - **The two paths:**
    - An unknown number, a number with calls off, or a Deleted client answers after **one** database round trip (`phone_numbers`).
    - A live client's number asked with another AccountSid answers after **two**: `phone_numbers`, then `messaging_settings` and `connections` in parallel (`:102-107`).
  - **Measured locally** (unsigned `in`, 60 interleaved requests each): median **5.56 ms vs 2.49 ms**, minimum 4.36 vs 2.15 ms. The distributions do not overlap.
  - **In production** the gap is one function-to-database round trip. Today that is tens of milliseconds: EN237 found functions in iad1 and the database in us-west-2. One or two requests per public phone number therefore reveal the client list, the exact exposure EN236 meant to remove. Even with the database in the same region, a targeted probe of a few hundred businesses stays practical by sampling.
  - **Fix:**
    - Read the AccountSid in the first lookup: embed `clients(name, deleted_at, messaging_settings(twilio_account_sid))` in the `phone_numbers` select. Do the same for `calls` on `recording`/`leg`.
    - Answer `plain(step)` for "no account" or a mismatch before any other query.
    - Read `connections.vault_secret_name` only after the AccountSid matches. That ordering needs the client's AccountSid, which is not public.
    - **Test:** a wall-clock test would flake. Count PostgREST requests (a `fetch` spy) for an unknown number and for a live number with a wrong AccountSid, and assert the counts are equal.
  - My round-one I1 fix suggestion only changed the answer, so this gap is partly mine.

**Minor**

- **R1-m1. `src/app/api/hooks/twilio/status/route.ts:47-55`: the same timing gap on `?m=<sequential id>`.** It reveals which message ids exist for live Twilio clients (message volume, low value). Fix the same way: embed the client's `messaging_settings(twilio_account_sid)` in the `messages` lookup. `inbound/route.ts` has no gap: its mismatch answers after the same single query as an unknown service.
- **R1-m2. `src/lib/actions/connections.ts:2012-2038`: m8 is only partly fixed.**
  - **What the guard covers:** the new guard (`:2015`) covers a Disconnect between the lease and the `named` update. That window is milliseconds.
  - **What it misses:**
    - The long window is the Calendly call (`addCalendlyWebhook`, `:2019`, 10 s or more), and `connection_disconnect` ignores the lease.
    - A Disconnect there deletes the row and the token. Then `connection_secret_store` (`:2033`) re-creates `conn_calendly_<client>` with no row behind it. The `connected` update (`:2035-2038`, no `.select`) changes 0 rows, and the connect answers "Calendly connected".
    - The result: the owner pressed Disconnect, but the Calendly token stays in Vault and the subscription stays live until the next connect.
  - **Severity:** it needs two people (or tabs) at the same moment, so Minor.
  - **Fix:**
    - **Either** Disconnect of Calendly refuses with the busy words while `poll_locked_until > now()`;
    - **or** connect re-checks after the store: `.select("id")` on `connected`; when no row comes back, remove the new webhook at Calendly, delete the stored secret, and answer busy. There is no `connection_secret_delete` RPC today.

    The m8 test also needs a trigger on the `hook_key`/`vault_secret_name` update, not only on the lease.
  - My round-one suggestion was too narrow.
- **R1-m3. `tests/integration/db.ts:45-56`: the new polling helper overruns the test timeout.**
  - `webhookFailureProblems(want)` polls 50 times, each a Supabase CLI process (about 0.5 s). So "at most 5 seconds" is really about 30 s.
  - On a red run the test hits vitest's 30 s timeout, and its `finally` never drops the `public.test_*` trigger function. `rls.test.sql` #75 then fails.
  - This happened to the implementer (their report) and again in my M24 run (`test_connect_fail_7689` on `payments`, which I dropped).
  - **Fix:** poll against a `Date.now() + 5000` deadline, or read through the admin PostgREST client.
- **R1-m4 (copy). `supabase/migrations/20261016023446_webhook_failure_alerts.sql:990-998`.** Every Stripe connect event gets "A payment notification … check the payment by hand", including subscription, dispute, invoice-closed and `account.application.deauthorized` events. Say "A Stripe notification … check what it names" for the connect route, or word it by event type. The platform route's "what to do" already says "subscription or payment".

**Observation (no action now).**
- **What I saw:**
  - `health_problems` has been platform-wide since Task 89: owners of any agency read it.
  - `health_problem_done` lets an owner or admin of any agency close any of the two by-hand problems.
  - Payment problems name the client.
- **Why no action now:** this is fine while one real agency exists (demo agencies are local only).
- **Carry:** if a second real agency is ever created (`hq.spec.ts` already covers a member of two agencies), scope both the policy and Mark done by agency.
- **Admins:** admins can mark a problem done but cannot see Health. The report raised this, and EN240 allows it.

### Tests run (lane-2 stack)

- Unit `tests/unit/monitoring/webhooks.test.ts`: 3/3.
- Integration (NODE_OPTIONS=--max-old-space-size=4096):
  - `payments-authorizenet`, `connectors-calendly`, `connectors-resend`, `hooks`, `connectors-stripe-platform`, `connectors-stripe-connect`: 101/101.
  - `connectors-twilio-voice`, `connectors-twilio`, `connectors-twilio-inbound`, `release-safety`: 84/84.
- pgTAP:
  - `webhook_failure_alerts` and `connections_hook_key`: 33/33.
  - `schema`, `rls`, `send_gate`: PASS (after the database mutations were put back).
- e2e `tests/e2e/hq.spec.ts`: 10/10, then `npm run demo:reset`.
- Timing probe: a temporary test appended to `connectors-twilio-voice.test.ts`, run once, then reverted.

### Mutation spot-check

| # | Mutation | Result |
|---|---|---|
| R1 | voice: mismatch → `refused()` | killed (2) |
| R2 | status: mismatch → `refused()` | killed |
| R3 | inbound: mismatch → `refused()` | killed (3) |
| M2 | Authorize.net route: pending check removed | **killed** (was a survivor) |
| M13 | Calendly Vault miss → `refuse()` | **killed** (was a survivor) |
| M19 | inbound `keyless` short-circuit removed | **killed** (was a survivor) |
| M20 | Stripe platform C81 → `reply(500)` | **killed** (was a survivor) |
| M21 | Stripe connect C81 → `reply(500)` | killed |
| M22 | Resend C81 → `reply(500)` | killed |
| M23 | m8 guard removed | killed |
| M24 | `failedInside` does not record (EN240) | killed (unit and connect integration; left a test trigger, now dropped) |
| M25 | Authorize.net failure without its notification id | killed |
| D1 | DB: `health_problems_keep_manual` disabled | killed (7 pgTAP tests); re-enabled |
| D2 | DB: table-wide `select` on `connections` granted back | killed (4 pgTAP tests); grants restored and checked |

---

## Re-review 2 (fix round 3: `eee65a8a..0ba813a6`, commit `0ba813a6`)

**Verdict: Open findings.** R1-I1 and R1-m1 to R1-m4 are all fixed and tested. This round adds one new Minor finding (R2-m1), which is not reachable today. The checkout is as I found it: every mutation was reverted with `git checkout`, and one database probe ran inside a block that raised an exception, so it was rolled back (checked afterwards). Leftovers at the end: 0 `public.test_*` functions, 0 open problems, 0 orphan `conn_` secrets.

### Scope items

| Item | Status | Evidence |
|---|---|---|
| R1-I1: Twilio voice timing | **Fixed** | See the first note below the table. |
| R1-m1: Twilio status timing | **Fixed** | `messages` lookup embeds the account (`status/route.ts:203-211`). Unknown message, Deleted, no AccountSid, no account and mismatch all answer `ok()` after it. Request-count test 1 against 1; with the order put back (N2) the test fails. |
| R1-m2: Calendly Connect/Disconnect race | **Fixed** (new latent issue R2-m1) | See the second note below the table. |
| R1-m3: polling helper and cleanup | **Fixed** | See the third note below the table. |
| R1-m4: Stripe words by kind | **Fixed** | See the fourth note below the table. |

- **R1-I1 (Twilio voice timing):**
  - **The code.** `phone_numbers` and `calls` now embed `clients(name, deleted_at, messaging_settings(twilio_account_sid))` (`voice/[step]/route.ts:308-323`). Unknown, calls-off (`:326`), Deleted, no-account and mismatched requests are all answered at `:332`, after that one request. The token's name is read only after a match.
  - **The test.** It counts PostgREST requests through a `fetch` spy: 1 against 1 for `in`, `status`, `after` and `recording`. With the old order put back (mutation N1) it fails.
  - **The timing, re-measured locally** with my probe (80 interleaved unsigned `in` requests): median 2.33 ms against 2.32 ms, minimum 2.06 against 2.07. Before this round it was 5.56 against 2.49. The gap is gone.
  - **Calls-off and Deleted** are not in the count test. The code answers them at `:326`/`:332`, after the same single query.
- **R1-m2 (Calendly Connect/Disconnect race):**
  - **One lease for both.** `calendlyLease` is shared by Connect and Disconnect.
  - **Disconnect.** It is refused with the busy words while a connect or the daily check holds the lease. Its `finally` releases only its own lease. Test passes; with the lease removed (N4) it fails.
  - **Connect after the Calendly call.** `connected` now has `.select("id")`. When no row comes back, the connect:
    - drops the stored token through `connection_secret_drop`;
    - removes the new webhook;
    - answers "Calendly was disconnected while it was being connected. Press Connect again."

    The race test uses a trigger on the `hook_key` update, as I asked. Without the cleanup branch (N3) it fails, and so it does without the drop (N5).
  - **Interleavings checked:** a Disconnect before the store, between the store and `connected` (its delete trigger removes the secret first), and after `connected`. None leaves a secret.
- **R1-m3 (polling helper and cleanup):**
  - `webhookFailures` and `webhookFailureProblems` now poll against a `Date.now()+5000` deadline (`db.ts:1610`, `:1649`).
  - Every Task 92 test trigger is registered with `trackTestTrigger`, and its file runs `dropTestTriggers()` in `afterEach`, which runs after a timeout too. I counted per file: `create trigger` equals `trackTestTrigger` in all 9 Task 92 files.
- **R1-m4 (Stripe words by kind):**
  - **The migration.** `20261016033709` drops the four-argument `webhook_failure_record` and re-creates it from its newest body. Only the `p_kind` argument and the words change, and the grants are restated. It adds the new `connection_secret_drop` and re-creates no other existing function. No SQL caller of the old signature exists.
  - **The mapping.** `stripeNoticeKind` maps checkout, payment intent, invoice paid/payment and refund events to payment; `customer.subscription.*` to subscription; `charge.dispute.*` to dispute; deauthorization to deauthorize; anything else to other.
  - **Tests:**
    - Unit test: always "payment" (N6) fails it.
    - pgTAP: 35/35 with the words of each kind.
    - Integration "Stripe disconnect notice": dropping the kind on the connect route (N7) fails it.

### Open finding

**Minor**

- **R2-m1. `supabase/migrations/20261016033709_webhook_alert_kinds.sql:781-790`: `connection_secret_drop` also accepts `conn_hook_<id>` names, so it can delete a live "Webhooks in" endpoint's secret.**
  - **Why:**
    - It uses `private.connection_secret_name_check`. That check accepts `conn_hook_<id>` for any endpoint of the client.
    - It deletes when "no connection names it", but endpoint secrets are named by `webhook_endpoints`, never by `connections`.
  - **Evidence:** a probe (as superuser, inside a DO block that raises at the end, so it rolled back) ran `connection_secret_drop(<client>, 'conn_hook_938')` on a demo endpoint. It returned `true` and left 0 secrets of that name. After the rollback the secret was still there.
  - **Why it is not reachable today:** the function is for the service role only, and its one caller passes `calendlySecretName(client)`.
  - **Why it still matters:** a later caller that passes another name would silently break a client's lead form, and the endpoint would then answer 404 (the "secret gone" one-answer path).
  - **Fix:** in `connection_secret_drop`, refuse `^conn_hook_` names with 22023, or narrow it to `'^conn_calendly_' || p_client_id || '$'`. Add one pgTAP line: `conn_hook_<id>` of the client's own endpoint is refused and the secret stays.

**Observation (outside Task 92, for 92-12).** `tests/integration/connectors-gbp.test.ts` and `tests/integration/invoices-run.test.ts` each create a `public.test_*` trigger that is not registered with `trackTestTrigger`. A timeout there can still leave one behind and fail `rls.test.sql` #75.

### No new oracle

- Voice and status now answer every non-live target after one identical lookup, and the measured gap is gone.
- Inbound was already a single query.
- The Calendly Disconnect busy answer is shown only to signed-in owners and admins, so it is not an outside oracle.
- I found no other route change.

### Tests run (lane-2 stack)

- Unit `tests/unit/monitoring/webhooks.test.ts`: 4/4.
- pgTAP:
  - `webhook_failure_alerts`, `connection_secret_drop`, `connections_hook_key`, `rls`, `schema`, `send_gate`: 284/284.
- Integration (NODE_OPTIONS=--max-old-space-size=4096):
  - `connectors-calendly`, `connectors-twilio-voice`, `connectors-twilio`, `connectors-twilio-inbound`, `connectors-stripe-connect`: 117/117.
  - `connectors-stripe-platform`, `payments-authorizenet`, `connectors-resend`, `hooks`, `release-safety`, `payments-subscriptions`: 90/90.
- e2e `tests/e2e/connections.spec.ts`: 13/13 (Calendly connect and Disconnect through the UI), then `npm run demo:reset`.
- Timing probe: a temporary test appended to `connectors-twilio-voice.test.ts`, run once, then reverted.

### Mutation spot-check

| # | Mutation | Result |
|---|---|---|
| N1 | voice: an extra query before the mismatch answer (old order) | killed (request-count test) |
| N2 | status: the same | killed |
| N3 | Calendly connect: no clean-up when `connected` returns no row | killed |
| N4 | Calendly Disconnect takes no lease | killed |
| N5 | Calendly connect: no `connection_secret_drop` | killed |
| N6 | `stripeNoticeKind` fallback returns "payment" | killed (unit) |
| N7 | Stripe connect route drops the kind | killed (integration "Stripe disconnect notice") |
