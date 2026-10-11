### Task 12: Webhooks out and the SSRF guard

**Files:**
- Create: `src/lib/automation/net.ts`, `src/lib/connectors/webhooks/send.ts`, `tests/unit/automation/net.test.ts`, `tests/integration/hooks-out.test.ts`
- Modify: `src/lib/connectors/webhooks/spec.ts`, `src/lib/automation/catalog.ts`, `src/lib/automation/executors.ts`, `src/lib/automation/run.ts` (default `post = safePost`), `tests/unit/automation/registry.test.ts`

**Used by:** action "Send a webhook" (hand-off to Zapier, Make, n8n or any tool; recipes in Task 45).

**Interfaces:**
- Consumes: `signStandardWebhook` (Task 11), `ProviderError` (Task 8), `connection_secret_read`.
- Produces (`net.ts`):
  - `isBlockedAddress(ip: string): boolean` with Node's `net.BlockList` (stdlib): IPv4 `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.0.0.0/24`, `192.0.2.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `198.51.100.0/24`, `203.0.113.0/24`, `224.0.0.0/4`, `240.0.0.0/4`; IPv6 `::/96` (unspecified, loopback and IPv4-compatible), `100::/64`, `2001:db8::/32`, `64:ff9b::/96`, `fc00::/7`, `fe80::/10`, `ff00::/8`. An IPv4-mapped address (`::ffff:a.b.c.d` or `::ffff:hhhh:hhhh`) is converted to IPv4 first. Anything `net.isIP` rejects is blocked.
  - `type SafePost = (url: string, body: string, headers: Record<string, string>) => Promise<{ status: number }>`.
  - `createSafePost(opts?: { lookup?: typeof dns.lookup; request?: typeof https.request; timeoutMs?: number /* 10_000 */; maxBytes?: number /* 65_536 */ }): SafePost` and `safePost = createSafePost()`. Rules (spec §11): `https:` and port 443 only, else `ProviderError("WEBHOOK_URL_REFUSED", 400, false, null)`; a literal IP host is checked directly (Node calls no lookup for it); otherwise `https.request` gets `lookup` = a guard that resolves with `dns.lookup(host, { all: true })`, refuses (`WEBHOOK_ADDRESS_REFUSED`, 400) when any address is blocked, and hands back exactly the checked address(es), honouring `options.all` (Node's happy-eyeballs asks for all), so the socket connects to a checked address and a rebinding answer cannot swap it; `servername` = the host for TLS; no redirect is followed (a 3xx is a status like any other); the body is read up to `maxBytes`, then the response is destroyed; only the status is returned; timeout → `WEBHOOK_TIMEOUT` (reached).
- Produces (action): `webhook.send` "Send a webhook", group `Hand-off`, delivery `same_id_resend`, `defaultOnFail: "stop"`, params `{ endpoint_id: number; fields: WebhookField[] }` where `WEBHOOK_FIELDS = ["contact.first_name", "contact.last_name", "contact.email", "contact.phone", "contact.tags", "contact.source", "opportunity.name", "opportunity.value_cents", "opportunity.stage_key", "invoice.number", "invoice.total_cents", "invoice.status"]` (contact data leaves only by an owner's explicit choice). Executor (`send.ts`): body `{ "type": "trifecta.workflow.step", "timestamp": <iso>, "data": { <chosen fields> } }`; headers `webhook-id` = the step key (the same id on a resend, so the receiver dedupes), `webhook-timestamp`, `webhook-signature` with the endpoint's Vault secret; 2xx → done; 3xx and 4xx → permanent (`WEBHOOK_HTTP_<status>`); 5xx → transient. Each attempt writes the endpoint's `last_delivery_at` and `last_status` (0 when no answer came), through `scopedDb`.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/automation/net.test.ts
test.each(["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "240.0.0.1",
  "255.255.255.255", "::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2001:db8::1", "not-an-ip"])
  ("isBlockedAddress refuses %s", (ip) => expect(isBlockedAddress(ip)).toBe(true));
test.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "100.128.0.1", "2606:4700:4700::1111"])("isBlockedAddress allows %s", (ip) => expect(isBlockedAddress(ip)).toBe(false));
test("a literal private address is refused without a lookup", async () => {
  const lookup = vi.fn();
  await expect(createSafePost({ lookup })("https://[::ffff:10.0.0.1]/hook", "{}", {})).rejects.toMatchObject({ code: "WEBHOOK_ADDRESS_REFUSED" });
  expect(lookup).not.toHaveBeenCalled();
});
test.each(["http://hooks.example.com/x", "https://hooks.example.com:8443/x"])("%s is refused", ...)
test("a host that resolves to 169.254.169.254 is refused", ...)
test("a host with one private address among public ones is refused", ...)
test("the socket connects to the address that was checked", ...)  // fake request: call options.lookup → gets 93.184.216.34 (from the fake dns, called once)
test("a redirect is not followed", ...)                             // fake response 302 with Location → { status: 302 }, request called once
test("the response is read up to 64 KB", ...)                       // fake streams 10 MB → bytes read <= 65_536, response destroyed
test("a request that hangs times out after 10 s", ...)              // vi.useFakeTimers
// tests/integration/hooks-out.test.ts
test("an outbound webhook step posts only the chosen fields, signed, with the step key as webhook-id", ...) // deps.post fake; verifyStandardWebhook with the endpoint secret passes
test("a resend after a lost outcome uses the same webhook-id", ...)
test("a delivery records its time and status on the endpoint", ...)          // post answers 503 → last_status 503; then 200 → 200
// tests/unit/automation/registry.test.ts (added; GHL row Q5: a connector brings its own steps)
test("webhook.send appears in the step list with the fields from its spec", () => expect(listActions().find((a) => a.kind === "webhook.send")?.fields.map((f) => f.key)).toEqual(["endpoint_id", "fields"]));
test("an SSRF target is refused and the run follows on_fail", ...)  // real safePost; endpoint url https://127.0.0.1/hook → run failed WEBHOOK_ADDRESS_REFUSED, no request made
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation/net.test.ts tests/unit/automation/registry.test.ts` and `npm run test:int -- tests/integration/hooks-out.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/net.ts src/lib/connectors/webhooks/send.ts src/lib/connectors/webhooks/spec.ts src/lib/automation/catalog.ts src/lib/automation/executors.ts src/lib/automation/run.ts tests/unit/automation/net.test.ts tests/unit/automation/registry.test.ts tests/integration/hooks-out.test.ts`, then `git commit -m "feat(hooks): signed outbound webhooks behind an SSRF guard pinned to the checked address"`.

---

