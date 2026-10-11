# Task 12 carries (binding, on top of task-12-brief.md)

Read `task-8-report.md`, `task-9-report.md` and `task-11-report.md` (with fix rounds) for exact names (`ProviderError`, `classify`, `providerFetch`, `runEngine` deps, `step.ts` send paths, `EXECUTORS`, `signStandardWebhook`, `webhook_endpoints` columns).

1. **Executor contract (Task 9, EN43/EN45/EN45b):** the webhook step runs through the same begin/finish path as other outside steps: a send whose outcome is unknown (timeout, reset after the request was written) is recorded `unknown`, never retried automatically under a NEW id; a retry of the same step re-sends with the SAME `webhook-id` (the step key) — that is what `same_id_resend` means. Codes passed to finish match `^[A-Z0-9_]{1,64}$` (map anything else to UNEXPECTED). `reached` is false only when no byte of the request left (refused URL/address, DNS failure before connect).
2. **SSRF:** no redirect is followed; the socket connects only to the checked address (DNS rebinding); IPv4-mapped IPv6 and NAT64 forms are blocked; a literal IP host never calls lookup; the response body read is capped; any error message never contains the URL's query, headers or body.
3. **Data that leaves (owner's explicit choice only):** only the chosen `WEBHOOK_FIELDS` are sent. For a status-only client (funding, credit-repair; `isStatusOnly`), never send `invoice.total_cents` or any pay link (EN10) — refuse those fields at publish/parse for such clients or drop them with a history note; say which. No SSN, card, vault field or `/d/` `/p/` token can be a field. Values pass the Task 5 redaction before sending.
4. **Secrets:** the endpoint secret is read only through `connection_secret_read` (scopedDb, the endpoint's own client); never logged; never stored in run vars or step detail.
5. **Endpoint status:** a delivery writes `last_delivery_at` / `last_status` on the endpoint without touching anything else (Task 15 carry: status writes bump `updated_at` — note it, do not change the trigger here).
6. **Retry-After** honoured through Task 8's clamp (finite, ≤ 72 h, 30 s floor on rate-limit holds per Task 9).
7. **EXECUTORS:** Task 9 left `EXECUTORS` empty and routed sends through `step.ts`; register the webhook action where the current code expects outside steps — follow the newest code, not the plan's older wording; say what you did.
8. **Demo events:** after any integration run that matches events, `npm run demo:reset`.
9. Rules: dispatch-common.md; no migration expected (if one is needed: `npx supabase migration new <name>`, newest bodies, grants); EN13.
