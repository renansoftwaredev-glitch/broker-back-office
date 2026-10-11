# Task 12 report: webhooks out and the SSRF guard

Status: DONE_WITH_CONCERNS. All checks pass. The concerns are three judgement calls that need a nod (carry 1's timeout reading, the
status-only refusal point, nested `data`) and follow-ups for Tasks 13, 14, 15 and 24.
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE c12c60d.
Commit: `877c5c5 feat(hooks): signed outbound webhooks behind an SSRF guard pinned to the checked address`. 16 files, staged by path. The tree is clean afterwards. Not pushed.
Read first:
- task-12-brief.md, task-12-carries.md, dispatch-common.md;
- the task 8, 9 and 11 reports with every fix round; progress.md (EN10, EN13, EN14, EN40, EN43, EN45, EN45b, EN46);
- the plan's Global Constraints, connector rules and Review Focus 5, and spec §4.3, §4.5 and §11;
- the shipped code: `errors.ts`, `http.ts`, `step.ts`, `run.ts`, `executors.ts`, `catalog.ts`, `registry.ts`, `webhooks.ts`, `scoped-db.ts`, `effects.ts`, `publish-check.ts`;
- `20261011005114_webhook_endpoints.sql`, the newest `redact_text` (`20261010185448_send_gate_fixes.sql`) and the newest `engine_hold` (`20261010213747_engine_steps_lease.sql`).
No route, page or action changed, so no `node_modules/next/dist/docs` guide applied.

## Built, file by file

### `src/lib/automation/net.ts` (new; no `server-only`: run.ts uses it, and the route and tests import run.ts)
- `type SafePost = (url, body, headers) => Promise<{ status: number; retryAfterMs?: number | null }>`. It moved here from run.ts, and `retryAfterMs` was added (see Deviation 2).
- `isBlockedAddress(ip)` uses a `net.BlockList` built from the brief's ranges, verbatim:
  - IPv4: 0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.0.0/24, 192.0.2/24, 192.168/16, 198.18/15, 198.51.100/24, 203.0.113/24, 224/4, 240/4.
  - IPv6: ::/96, 100::/64, 2001:db8::/32, 64:ff9b::/96, fc00::/7, fe80::/10, ff00::/8.
  - IPv6 is first put in canonical form by the URL parser, which always writes a mapped address as `::ffff:hhhh:hhhh`. A mapped address is then converted to dotted IPv4 and checked as IPv4.
  - These are refused: anything `net.isIP` rejects, an address with a zone id (`%`), and anything that throws.
- `type SafePostOptions`, `createSafePost(opts?)` and `safePost = createSafePost()`. Defaults: `timeoutMs` 10_000 for the whole call, `maxBytes` 65_536. `lookup` and `request` default to `dns.lookup` and `https.request`, read at call time. In order:
  1. A URL that does not parse, is not `https:`, or has any explicit port other than the default → `ProviderError("WEBHOOK_URL_REFUSED", 400, false, null)`.
  2. An IP-literal host (brackets stripped) is checked directly, with no lookup → `WEBHOOK_ADDRESS_REFUSED` (400, not reached). An allowed literal connects as it is, with no `lookup` and no `servername`.
  3. Otherwise `https.request` gets these options: `hostname`, port 443, `path` (the path and query), POST, the given headers plus `content-length`, `agent: false` (a socket of its own), `servername` = the host, and `lookup` = a guard.
  4. The guard calls `lookup(host, { all: true })`. It refuses with `WEBHOOK_ADDRESS_REFUSED` when the answer is empty or any address is blocked. Otherwise it hands back exactly those addresses (`options.all`), or the first one in Node's `(err, address, family)` form.
  5. No redirect is followed: a 3xx is returned as a status.
  6. The body is read until 64 KB, then `res.pause()` and `res.destroy()`. Without the pause, one more chunk got through; the test caught it.
  7. The call resolves `{ status, retryAfterMs }`, with Retry-After through Task 8's `retryAfterMs` clamp.
  8. The timer → `WEBHOOK_TIMEOUT` (status null, reached).
  9. Errors before an answer:
     - `notSent` codes (ENOTFOUND, EAI_AGAIN, ECONNREFUSED, ENETUNREACH, EHOSTUNREACH) → `WEBHOOK_UNREACHABLE` (not reached);
     - anything else → `WEBHOOK_NETWORK` (reached);
     - a guard refusal → `WEBHOOK_ADDRESS_REFUSED`;
     - `request()` throwing synchronously → `WEBHOOK_NETWORK`, not reached.
     An error after the status came still resolves with the status. Every rejection is a `ProviderError` whose message is its code.

### `src/lib/connectors/webhooks/send.ts` (new, `server-only`)
`sendWebhook(ctx, node, key)` is the Executor. In order:
1. For a status-only client (`ctx.statusOnly`), a ticked field in `STATUS_ONLY_REFUSED` fails the step → `WEBHOOK_FIELD_NOT_ALLOWED`.
2. The endpoint is read through `ctx.db` (scopedDb, the run's client). Missing, inbound, or no URL → `WEBHOOK_ENDPOINT_MISSING`. Switched off → `WEBHOOK_ENDPOINT_OFF`.
3. `connection_secret_read('conn_hook_<id>')`. Null → `WEBHOOK_SECRET_MISSING`. All of these refusals are `ProviderError(code, 400, false, null)`, so they are permanent and nothing was sent.
4. The values are read:
   - the contact's first/last name, email, phone, tags and source;
   - for a deal's run, its own deal: name, value_cents and `pipeline_stages(key)`;
   - `invoice.*` are null until Task 24 (`ponytail:`).
5. Each ticked value goes through `redact`, Task 5's `redact_text` in TypeScript: the same four link patterns in the same order (`[document link]`, `[proposal link]`), then F's `stripSensitive`.
6. Body: `{"type":"trifecta.workflow.step","timestamp":<ctx.now ISO>,"data":{<object>:{<key>:value}}}`. Headers: `content-type: application/json`, `webhook-id` = the step key, `webhook-timestamp` = `floor(ctx.now/1000)`, and `webhook-signature` from `signStandardWebhook` with the Vault secret.
7. `ctx.post(...)`. Every attempt writes `last_delivery_at` (wall clock) and `last_status` (the status, or 0 when post threw) through `ctx.db.update`. A failed write is logged `{ code: DB_x, runId, endpointId }` and never changes the outcome.
8. 2xx → `{ status: "done" }` (no vars, no providerRef). Anything else → `ProviderError("WEBHOOK_HTTP_<status>", status, true, retryAfterMs)`.

### `src/lib/connectors/webhooks/spec.ts`
- `WEBHOOK_FIELDS` (the brief's 12, verbatim, `as const`) and `type WebhookField`.
- `STATUS_ONLY_REFUSED = ["invoice.total_cents"]`.
- `webhookActions`:
  - `defineAction({ kind: "webhook.send", connector: "webhooks", group: "Hand-off", label: "Send a webhook", delivery: "same_id_resend", defaultOnFail: "stop" })`.
  - Params: `z.strictObject({ endpoint_id, fields: z.array(z.enum(WEBHOOK_FIELDS)) })`, with the Task 11 `endpointId` schema and plain-word errors. An empty list is allowed, as a ping.
  - Form fields: `endpoint_id` (input `endpoint`) and `fields` (input `checkbox`, options = the list).
  - `describe`: "Send N value(s) to a webhook", or "Send a webhook with no values".

### Wiring
- `catalog.ts`: `ACTIONS = [...coreActions, ...webhookActions]`.
- `executors.ts`: `EXECUTORS = { "webhook.send": sendWebhook }` (carry 7). Task 9 routes outside non-message steps through `runOutside` → `executorFor`, which is where the executor is registered. step.ts needed no other change.
- `run.ts`: `post = safePost` by default. `noPost` / `WEBHOOK_NOT_BUILT` and the `ProviderError` import are removed, and `SafePost` is imported from net.ts.
- `step.ts`: imports `SafePost` from `./net` (one line).
- `tests/integration/engine.test.ts`: the same one-line import move.

### `src/lib/automation/errors.ts` (`classify`; see Deviation 1)
- `PERMANENT_CODES` gains `WEBHOOK_HTTP_401` and `WEBHOOK_HTTP_403`. It is now checked first ("whatever the status", as its comment always said), so these are permanent rather than `auth`.
- The permanent range is 300–499. A redirect is never followed, and fetch follows the others itself.
- New rule after `!reached`: `status === null && delivery === "same_id_resend"` → `unknown` (carry 1).
- 429 (rate_limit) and 408/425 (EN40, transient) are unchanged.

### `src/lib/connectors/http.ts`
`notSent` and `retryAfterMs` are exported. There is no other change: the Task 8 helpers are reused rather than copied.

### `supabase/migrations/20261011015312_webhook_delivery_status.sql` (made with `npx supabase migration new webhook_delivery_status`)
The `webhook_endpoints_last_status_check` constraint is re-made as `last_status is null or last_status = 0 or last_status between 100 and 999`. The old check (100–599) refused the brief's "0 when no answer came". Node accepts any three-digit status, so a 6xx is kept as sent. Grants are unchanged. EN13 is noted in the header.

## Carries

| Carry | How it is met | Test |
|---|---|---|
| 1 Executor contract | `begin` / `finish` as for any outside step (`runOutside`). Each case: <ul><li>A crash with the step run `started` re-runs the executor with the same key.</li><li>5xx goes on the ladder with the same key.</li><li>A timeout, or a reset after the request left, gives `WEBHOOK_TIMEOUT` / `WEBHOOK_NETWORK` → classify `unknown` → `engine_finish unknown`, and the run goes on. It is never re-sent automatically (see concern 1).</li><li>Codes all match `^[A-Z0-9_]{1,64}$`, and step.ts maps anything else to UNEXPECTED.</li><li>`reached` is false only for URL/address refusals, `notSent` codes and a synchronous `request()` throw.</li></ul> | int "a resend after a lost outcome uses the same webhook-id"; "a delivery records…" (503 → ladder, same id); "a webhook that got no answer is recorded unknown and never sent again"; unit classify rows |
| 2 SSRF | Each rule is enforced as follows: <ul><li>No redirects: https.request follows none.</li><li>The socket gets only the checked addresses from one lookup, with `agent: false`.</li><li>Mapped and NAT64 forms are blocked.</li><li>A literal never calls lookup.</li><li>The body read is capped at 64 KB.</li><li>Every error is a `ProviderError` whose message is the code: no URL, query, header or body.</li></ul> | unit net.test.ts (60); int SSRF test (spies on `https.request` and `dns.lookup`, never called) |
| 3 Data that leaves | <ul><li>Only ticked `WEBHOOK_FIELDS` leave, and the list is closed: the schema refuses anything else.</li><li>Every value is redacted.</li><li>Status-only clients: **refused when the step runs**, with `WEBHOOK_FIELD_NOT_ALLOWED`, before any read or post. The run follows on_fail, by default stopping as failed, and the code shows on the run. See concern 2.</li><li>The list has no pay-link field.</li></ul> | registry "its data comes only from the fixed list…"; int first test (card masked, `/d/` link replaced, unticked values absent); int funding test |
| 4 Secrets | <ul><li>The secret is read via `connection_secret_read` through scopedDb (the run's client) for one call.</li><li>It is never logged, returned or put in vars or detail.</li><li>The executor returns no vars.</li></ul> | int first test: the vars, history, step runs and logs hold no secret, URL or contact value |
| 5 Endpoint status | <ul><li>Only `last_delivery_at` and `last_status` are written.</li><li>The `set_updated_at` trigger also bumps `updated_at`. That trigger is unchanged (Task 15's carry).</li></ul> | int "a delivery records its time and status" (url and name unchanged) |
| 6 Retry-After | <ul><li>`safePost` returns Task 8's clamped `retryAfterMs`.</li><li>send.ts puts it on the `ProviderError`.</li><li>Task 9's rate-limit hold applies `max(retryAfter ?? 1 min, 30 s)`, with the attempt unchanged.</li></ul> | unit (120 s; 72 h clamp; junk → null); int 429 → `RATE_LIMIT`, `next_run_at = now + 120 s`, attempt 0 |
| 7 EXECUTORS | Registered in `EXECUTORS` (above). | int tests run through the real engine |
| 8 Demo events | `npm run demo:reset` was run after the integration runs: 289 queued (counted with a query). | — |
| 9 Rules | <ul><li>The migration was made with `migration new`, and EN13 is noted.</li><li>No new function or grant.</li><li>Codes only in logs; files staged by path.</li></ul> | test:db |

## TDD evidence

- **Red, with the new tests written first:**
  - unit `net.test.ts` could not import `@/lib/automation/net`;
  - `errors.test.ts`: 7 failed (302, 304, 401, 403, the two `unknown` rows, the constant);
  - `registry.test.ts`: 8 failed (labels, delivery rule, the 3 new tests, the 2 samples, "every action has a sample");
  - integration `hooks-out.test.ts`: 9 of 9 failed;
  - pgTAP `webhook_endpoints.test.sql`: test 28 failed (`last_status = 0` refused by the old check).
- **First green runs:** errors and the integration file passed at once.
  - In net.test.ts, the two body tests timed out. My fake attached its byte counter when the response was made, so it drained the stream before the post listened. The fix was in the test: the response is now made when the answer comes.
  - After that, the 64 KB test failed for real: 69,632 bytes were delivered, one chunk after `destroy()`. The code gained `res.pause()`.
- **Mutants:** each was applied alone, the file run, and the original restored (backups compared with `diff`).
  - net.ts, against net.test.ts:

    | Mutant | Failing tests |
    |---|---|
    | no check of the DNS answer | 2 |
    | socket handed a second lookup's answer | 2 |
    | no literal check | 1 |
    | any port | 2 |
    | no read cap | 1 |
    | no pause | 1 |
    | no mapped conversion | 0 (survives) |

    The mapped-conversion mutant survives because Node's `BlockList` also maps `::ffff:` forms itself (documented in Node's `blockList.check` example). The explicit conversion is the brief's rule and stays as a second layer.
  - send.ts and errors.ts, against hooks-out.test.ts:

    | Mutant | Failing tests |
    |---|---|
    | random webhook-id | 3 |
    | no redaction | 1 |
    | no status-only refusal | 1 |
    | status not recorded | 5 |
    | every value read sent | 2 |
    | timeout retried (no `unknown` rule) | 1 |
    | 401 back to `auth` | 1 |
    | disabled endpoint posted | 1 |

## Counts (in this worktree)

| Check | Result |
|---|---|
| `npx supabase migration up --local` | applied `20261011015312_webhook_delivery_status.sql` (no reset, so no demo:seed needed) |
| `npm run gen:types` | no change (a check constraint only) |
| `npm test` | 129 files, 3517 passed (3441 + net 60 + errors 11 + registry 5) |
| `npm run test:int` | 13 files, 131 passed (122 + hooks-out 9) |
| `npm run test:db` | 41 files, 2803 tests, PASS (2801 + 2) |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm run demo:reset` | run after the integration runs: 289 demo events queued (counted) |
| e2e | not run: no page, route, layout, proxy or e2e helper changed |

Per file: `net.test.ts` 60, `errors.test.ts` 41 (30 + 11), `registry.test.ts` 80 (75 + 5), `hooks-out.test.ts` 9, `webhook_endpoints.test.sql` 43 (41 + 2).

The integration tests (`tests/integration/hooks-out.test.ts`):
1. an outbound webhook step posts only the chosen fields, signed, with the step key as webhook-id;
2. a deal's run sends the deal's name, value and stage;
3. a resend after a lost outcome uses the same webhook-id;
4. a delivery records its time and status on the endpoint;
5. an SSRF target is refused and the run follows on_fail (default stop, and a `continue` variant with `https://[::ffff:169.254.169.254]/latest`);
6. a webhook that got no answer is recorded unknown and never sent again;
7. a 401 or a redirect fails the step at once; a 429 waits for Retry-After;
8. a funding client's webhook never carries an invoice total;
9. another client's endpoint, an inbound one or a switched-off one is never posted to.

## Deviations (and why)

1. **`errors.ts` / `errors.test.ts` changed.** They are not in the brief's file list. The brief says "3xx and 4xx → permanent". Task 8's `classify` sent a 3xx to transient, and 401/403 to `auth`. `auth` would mark a `webhooks` connection invalid that does not exist, and hold the run for 72 h with no reconnect to resume it. The fix:
   - the two webhook codes are added to `PERMANENT_CODES`, which is now checked first;
   - the permanent range is widened to 3xx;
   - the carry-1 `unknown` rule is added.

   These changes left the existing classify rows passing, including `X_HTTP_401` → auth. 429 stays `rate_limit` (carry 6) and 408/425 stay transient (EN40), so "4xx → permanent" holds except where those rulings say otherwise.
2. **`SafePost` returns `retryAfterMs` too.** It is optional in the type, so the existing fakes still type-check. Carry 6 needs the Retry-After, and the brief's `{ status }` alone cannot carry it. It is a clamped number from a header, not the body, and only the status is stored.
3. **A migration** for `last_status` 0, with 2 pgTAP assertions. The brief's "0 when no answer came" broke the Task 11 check.
4. **`http.ts` exports `notSent` and `retryAfterMs`**, which are reused rather than copied.
5. **The SSRF integration test lives in `hooks-out.test.ts`, not `registry.test.ts`.** The brief lists it under registry.test.ts, but it runs the engine against the database (plan Review Focus 5 calls it an integration test). The registry file got the brief's step-list test.
6. **`data` is nested** (`data.contact.first_name`), not flat dotted keys. Zapier, Make and n8n field pickers read nested JSON naturally. The brief's `{ <chosen fields> }` allows either. Flat keys are a two-line change if wanted.
7. **Codes added:**
   - `WEBHOOK_FIELD_NOT_ALLOWED`, `WEBHOOK_ENDPOINT_MISSING`, `WEBHOOK_ENDPOINT_OFF`, `WEBHOOK_SECRET_MISSING`: 400, not reached, so permanent;
   - `WEBHOOK_UNREACHABLE`: not reached, so the ladder;
   - `WEBHOOK_NETWORK`: reached, so unknown;
   - besides the brief's own codes.
8. **Opportunity values come from the run's own deal only** (`subject_type = 'opportunity'`), as `add_stage_checklist` does. A contact's run sends `opportunity.*` as null.
9. **`last_delivery_at` is the wall clock**, as the inbound route uses. The body's `timestamp` and `webhook-timestamp` are `ctx.now`, the step's clock.
10. **The URL's user info (`https://user:pass@…`) is ignored.** The request is built from the host and path, so credentials in a URL are never sent. Custom auth is B14 "later".

## Concerns for later tasks

1. **Carry 1 versus spec §4.5. Needs a nod.** I followed the carry: a webhook that left and got no answer (timeout, reset) is `unknown` and never re-sent automatically. Spec §4.5 lists "timeout on an idempotent call" as transient, and §4.3 says a webhook's lost outcome is "re-sent with the same webhook-id". The carry's reading is safer for receivers that do not dedupe on `webhook-id` (a Zapier catch hook starts a Zap per request). A crash's lost outcome and a 5xx are still re-sent with the same id. To retry timeouts instead, delete one line in `classify` (`status === null && delivery === "same_id_resend"`) and flip two test rows and one integration test.
2. **The status-only refusal happens when the step runs, not at publish.** The publish check (`publishErrors(def)`) has no client, so it cannot know the pack. **Task 13** should refuse, or hide, `STATUS_ONLY_REFUSED` fields in the builder and its publish action for `isStatusOnly(client.pack_key)` clients. The run-time refusal stays as the backstop. Nothing leaves either way.
3. **Task 14:** `REASON_TEXT` / `REASON_WORDS` need words for the codes above and `WEBHOOK_HTTP_<status>`. Today an on_fail task title says "Step "Send a webhook" did not run: it could not be done."
4. **Task 15:**
   - the Connections card should read `last_status` 0 as "no answer";
   - it should show the outbound endpoint's status line;
   - a status write bumps `updated_at` (set_updated_at; carry 5 says do not change the trigger here);
   - Task 11's concern 7 stands: nothing audits a change of an outbound `url` (an id-and-column-names-only update audit).
5. **Task 24** fills `invoice.number`, `invoice.total_cents` and `invoice.status` from the run's invoice. Until then they are sent as null.
6. **A 503 with Retry-After uses the ladder, not the header.** Task 9 applies Retry-After only to 429. Spec §4.5 names 429 only, so that is consistent. If a receiver's 503 Retry-After should count too, it is one line in `providerFailed`.
7. **A receiver that always answers 429 holds the run indefinitely.** Each hold is at least 30 s and Task 9 counts no attempt. That is engine behaviour for every provider, not specific to webhooks.
8. **TLS failures** (a bad certificate at the receiver) are `WEBHOOK_NETWORK` (reached), so `unknown`, and the run goes on. Nothing was sent, but only the `notSent` connect codes count as not reached, by Task 8's rule. The endpoint shows status 0.
9. **EN13:** `20261011015312_webhook_delivery_status.sql` is re-stamped before the merge, like the other engine migrations.
10. No dev server or background process was started. The worktree's own Supabase (553xx) stays up as it was.

## Fix round 1

Commit: `0084b19 fix(hooks): an answer beats the timer, same-id resend after a timeout, DB errors per EN43, more blocked prefixes`. 9 files, staged by path. The tree is clean. Not pushed. `877c5c5` is untouched. No SQL changed, so `test:db` was not re-run. Ruling EN53 applied.

### Changes

| Item | Where | Change |
|---|---|---|
| 1 EN53 | `errors.ts` `classify` | The round-0 rule `status === null && delivery === "same_id_resend" → unknown` is removed. For `same_id_resend`, a timeout or a reset is `transient` through the delivery rule (`unclear`), whatever `reached` says. It is re-sent on the ladder with the same webhook-id. `at_most_once` is unchanged: X_TIMEOUT and X_NETWORK are still `unknown`. The comment cites spec 4.3 and 4.5 and EN53. This supersedes round-0 concern 1. |
| 2 Answer beats the timer | `net.ts` | The timer now settles with `answer ? resolve(answer) : reject(WEBHOOK_TIMEOUT)`. `settle` pauses and destroys the response (kept as `res`) and the request in every path. So a 200 whose body never ends returns `{ status: 200 }`, and `send.ts` records 200, not 0. |
| 3 DB errors per EN43 | `step.ts` `executorFailure` (in `runExecutor`'s catch, used for every executor) | A `DbError` from an executor's own reads is sorted by SQLSTATE: <ul><li>classes 42, XX and 0A re-throw (a stall: the step stays begun, `guarded` re-throws while it is open, and the lease runs out);</li><li>classes 40, 53, 57, 58 and 55P03 → `ProviderError("DB_<state>", null, false, null)` → transient, on the ladder;</li><li>anything else → `ProviderError("DB_<state>", 400, false, null)` → permanent, with `engine_finish failed DB_<state>` and then on_fail;</li><li>a DbError with no SQLSTATE → `ProviderError(failureCode(error), null, false, null)`.</li></ul> The SQLSTATE now shows in the step run, the hold detail and the logs, instead of `UNEXPECTED`. `send.ts` still throws `DbError` from its reads (the contact, the deal, the endpoint, the secret); its status write after the post never throws. |
| 4 | `net.ts` | A synchronous `request()` throw → `ProviderError("WEBHOOK_REQUEST_INVALID", 400, false, null)`: permanent, nothing sent. |
| 5 | `send.ts` (`redact` exported), `tests/unit/connectors/webhooks-send.test.ts` (new) | A unit table: `/d/` and `/p/` links with and without a scheme, any case, deeper in a path, `%2F` and `%2f`, an SSN, a card, a token one character short (kept), a phone and an email (kept), lists, numbers and null. **Twin check:** the same strings run through the local `private.redact_text` give identical results. The only difference is the mask word: SQL writes `[number removed]` and F's TypeScript `stripSensitive` writes `[removed]`, as before. |
| 6 | `net.ts` | `64:ff9b:1::/48` (RFC 8215 local-use NAT64) and `2002::/16` (6to4) added to the block list. |
| 7 `reached` | `net.ts` | `connected` is set on the socket's `secureConnect` (`req.on("socket")`). A timeout before it (in the DNS, TCP or TLS phase) gives `WEBHOOK_TIMEOUT` with `reached: false`. A non-`notSent` error before it (a TLS failure such as `CERT_HAS_EXPIRED`) gives `WEBHOOK_NETWORK` with `reached: false`. After it, both are `reached: true`. EN53 no longer depends on this; it is kept accurate for the record and for any future at-most-once user. |

### Tests (red first)

- **`net.test.ts`** (60 → 68). The fake request now emits `socket`, then `secureConnect` when it connects, as Node does. New:
  - five blocked addresses (`64:ff9b:1::a00:1`, `64:ff9b:1:ffff::1`, `2002:7f00:1::1`, `2002:c0a8:101::1`, `2002::`);
  - "an answer beats the timer: a body that never ends keeps its status" (fake timers, 10 s: `{ status: 200 }`, the response destroyed);
  - "a request Node refuses to build is refused for good, with nothing sent";
  - "a failure before the TLS handshake finished was never reached".
  
  Extended: "a lookup that hangs" now expects `reached: false`. The allowed neighbours `64:ff9b:2::1`, `2003::1` and `2001:4860:4860::8888` are checked.
- **`errors.test.ts`** (41 → 43): `WEBHOOK_TIMEOUT` and `WEBHOOK_NETWORK` on `same_id_resend` are now `transient`, plus a not-reached timeout. `X_NETWORK` on `at_most_once` stays `unknown`.
- **`step.test.ts`** (34 → 38). The stub returns an outbound endpoint row. New tests, "an executor's own database reads follow EN43":
  - the webhook's secret read with 40001 → `engine_hold TRANSIENT`, attempt 1, detail `DB_40001`, release;
  - 22023 → `engine_finish failed DB_22023`, then on_fail continue;
  - XX000 → rejects with only `engine_begin` and the read made;
  - any executor's `DbError` 57014 holds, and 42883 rejects.
- **`webhooks-send.test.ts`** (new, 13).
- **`hooks-out.test.ts`** (9 → 10):
  - "a webhook that got no answer is recorded unknown…" became **"a webhook that got no answer goes again with the same webhook-id (EN53)"**: the timeout gives TRANSIENT with attempt 1 and `last_status` 0; then 200 completes the run, with two posts carrying the same webhook-id, one step run done and `last_status` 200.
  - New: **"an answer whose body never ends still counts, and the endpoint keeps its real status"**: the real `createSafePost` runs over a fake lookup and request (no network) with `timeoutMs` 200. The run completes, `last_status` is 200 and the body is destroyed.
- **Red evidence.** I swapped in the `877c5c5` versions of `net.ts`, `errors.ts` and `step.ts`:
  - 15 unit tests failed: the 2 classify rows, the 5 prefixes, the hung lookup's `reached`, the timer, the invalid request, the TLS `reached`, and the 4 EN43 executor tests;
  - the 2 changed or new integration tests failed;
  - everything else passed.
  
  The files were restored afterwards. The redaction table pins behaviour that already held: it covers code that existed, with `redact` now exported.

### Commands and outputs (in the worktree)

| Command | Output |
|---|---|
| `npm test` | 130 files, 3544 passed (3517 + net 8 + errors 2 + step 4 + webhooks-send 13) |
| `npm run test:int` | 13 files, 132 passed (hooks-out 10) |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm run demo:reset` | run after the integration runs: 289 demo events queued (counted) |
| `npm run test:db` | not run: no SQL changed |

### Concerns now

- Round-0 concern 1 is resolved by EN53.
- Concerns 2–9 stand: the publish-time refusal for status-only clients (Task 13); words for the codes (Task 14), now including `WEBHOOK_REQUEST_INVALID` and `DB_<state>`; Task 15's display; Task 24's invoice values; Retry-After on a 503; a receiver that always answers 429; EN13.
- Round-0 concern 8 (TLS failures read as reached) is resolved by item 7.
- No background process was started.
