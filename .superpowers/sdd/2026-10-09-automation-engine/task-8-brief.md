### Task 8: Error classes, retry ladder, provider fetch and the content gate

**Files:**
- Create: `src/lib/automation/errors.ts`, `src/lib/connectors/http.ts`, `src/lib/automation/content.ts`, `tests/unit/automation/errors.test.ts`, `tests/unit/connectors/http.test.ts`, `tests/unit/automation/content.test.ts`

**Interfaces:**
- Consumes: `Delivery` (Task 1); F's `claimProblems(text: string, ctx?: ClaimContext): string[]` (`src/lib/funding/claims.ts`).
- Produces (`errors.ts`):
  - `class ProviderError extends Error { constructor(readonly code: string, readonly status: number | null, readonly reached: boolean, readonly retryAfterMs: number | null) }`; `message === code`.
  - `type FailureClass = "permanent" | "auth" | "rate_limit" | "transient" | "unknown"`; `PERMANENT_CODES = new Set(["TWILIO_21610"])` (tasks add codes).
  - `classify(error: unknown, delivery: Delivery): FailureClass`: 401/403 → `auth`; 429 → `rate_limit`; other 4xx or a code in `PERMANENT_CODES` → `permanent`; `reached === false` → `transient`; 5xx, timeout or any non-`ProviderError` → `unknown` when `delivery === "at_most_once"`, else `transient` (spec §4.5 table).
  - `RETRY_LADDER_MS = [60_000, 300_000, 1_800_000, 7_200_000, 28_800_000, 86_400_000]`, `RETRY_TOTAL_MS = 72 * 3_600_000`, `AUTH_WAIT_MS = 72 * 3_600_000`, `GATE_ERROR_HOLD_MS = 15 * 60_000` (all [A], spec §4.5, §5).
  - `retryDelayMs(attempt: number, firstFailedAt: number | null, now: number, random: () => number = Math.random): number | null`: full jitter `max(1_000, floor(random() * RETRY_LADDER_MS[attempt]))`; null when `attempt >= 6` or the delay would pass 72 h since the first failure.
- Produces (`http.ts`): `providerFetch(provider: string, url: string, init: RequestInit, opts?: { timeoutMs?: number /* 10_000 */; deadline?: number; mapError?: (status: number, body: unknown) => string | null; fetchImpl?: typeof fetch }): Promise<Response>`. Non-2xx: read at most 16 KB of the body, `code = mapError?.(…) ?? \`${PROVIDER}_HTTP_${status}\``, throw `ProviderError(code, status, true, retryAfter)` (`Retry-After` seconds or HTTP date). Timeout → `${PROVIDER}_TIMEOUT` (reached). A connection error before any response (`ECONNREFUSED`, `ENOTFOUND`) → `${PROVIDER}_UNREACHABLE`, `reached: false`. Nothing from the URL query, headers or body goes into the error.
- Produces (`content.ts`): `STATUS_ONLY_PACKS = ["funding", "credit-repair"] as const` (the TypeScript twin of `private.status_only_sms`, Task 5) and `isStatusOnly(packKey: string | null): boolean`; `contentCheck(text: string, opts: { channel: "sms" | "email"; purpose: "marketing" | "transactional" | "internal"; firstSms: boolean; businessName: string }): { ok: true; text: string } | { ok: false; code: "CARD_NUMBER" | "REG_Z_TERM" | "REVENUE_PROMISE" }`, on the **rendered** text; and `clientCopyProblem(authored: string): "CLIENT_COPY_CLAIM" | null`, on the step's **own** text with its placeholders unfilled (EF7) (spec §5 gate 8):
  - `clientCopyProblem` (run for a status-only client's customer messages): any `claimProblems(authored)` → `CLIENT_COPY_CLAIM` (F rules 11–12: no claims, no "AI", tool or CRM names). It never sees rendered output, so a contact or business whose name is a tool word ("Claude") never blocks a message (F Task 3 review ruling); F's own templates are checked with F's `messageProblems(template, values)` instead (Task 72).
  - A first SMS gets `"<business name>: "` in front when the name is missing, and `" Reply STOP to opt out."` at the end when no `reply stop` is present (Twilio policy, CH §2).
  - `hasCardNumber(text)` = F's `findSensitive(text) !== null` (`src/lib/funding/sensitive.ts`: a card number that passes Luhn, or an SSN) → `CARD_NUMBER`; no second Luhn or pattern is written here (EF31).
  - Marketing only: `REG_Z_TERMS` [A] (12 CFR 1026.24, CH §9): an amount per month (`/\$\s?\d[\d,.]*\s*(\/|per|a)\s*mo(nth)?\b/i`), a number of payments, "down payment", "finance charge", "months financing" → `REG_Z_TERM`.
  - Every purpose: `REVENUE_PROMISES` [A] (CW rule 4): "guaranteed" or "guarantee" near revenue, jobs, leads, sales or savings; "double your"; "we will make you" → `REVENUE_PROMISE`.
  - The pack's `ai_scripts.never` lines are instructions, not phrases: they go to the AI step as guardrails (Task 33), not into this text filter (decision below).

- [ ] **Step 1: Write the failing tests.**

```ts
// errors.test.ts
test.each([
  [new ProviderError("X_HTTP_401", 401, true, null), "same_id_resend", "auth"],
  [new ProviderError("X_HTTP_429", 429, true, 5_000), "at_most_once", "rate_limit"],
  [new ProviderError("TWILIO_21610", 400, true, null), "at_most_once", "permanent"],
  [new ProviderError("X_HTTP_503", 503, true, null), "at_most_once", "unknown"],   // a 5xx on a send gives unknown
  [new ProviderError("X_HTTP_503", 503, true, null), "same_id_resend", "transient"],
  [new ProviderError("X_UNREACHABLE", null, false, null), "at_most_once", "transient"],
  [new Error("boom"), "at_most_once", "unknown"],
  [new Error("boom"), "idempotent_key", "transient"],
])("classify %o on %s is %s", (error, delivery, expected) => expect(classify(error, delivery as Delivery)).toBe(expected));
test("the ladder with full jitter: top of each rung, a 1 s floor, and no seventh try", () => {
  expect(RETRY_LADDER_MS.map((_, i) => retryDelayMs(i, 0, 0, () => 0.999999))).toEqual([59_999, 299_999, 1_799_999, 7_199_999, 28_799_999, 86_399_999]);
  expect(retryDelayMs(0, 0, 0, () => 0)).toBe(1_000);
  expect(retryDelayMs(6, 0, 0, () => 0.5)).toBeNull();
});
test("no retry is scheduled past 72 hours from the first failure", () => expect(retryDelayMs(5, 0, 50 * 3_600_000, () => 1)).toBeNull());
// http.test.ts (fetchImpl fakes)
test("a 500 becomes <PROVIDER>_HTTP_500 and the error holds no URL, header or body", async () => {
  const fake = async () => new Response(JSON.stringify({ to: "+12125550123", auth: "Bearer sk_live_x" }), { status: 500 });
  const error = await providerFetch("acme", "https://api.test/x?phone=%2B1212", { headers: { authorization: "Bearer sk_live_x" } }, { fetchImpl: fake }).catch((e) => e);
  expect(error).toMatchObject({ code: "ACME_HTTP_500", status: 500, reached: true });
  for (const leak of ["+1212", "sk_live_x", "api.test"]) expect(String(error) + JSON.stringify(error)).not.toContain(leak);
});
test("Retry-After 7 is 7000 ms; an HTTP date works too", ...)
test("a timeout is reached; ECONNREFUSED is not", ...)
test("mapError turns a provider body into its code", ...)  // { code: 21610 } → "TWILIO_21610"
// content.test.ts
test("a first SMS gets the business name and Reply STOP once", () => {
  expect(contentCheck("Hi Ana, we got your request.", { channel: "sms", purpose: "transactional", firstSms: true, businessName: "Northside" })).toEqual({ ok: true, text: "Northside: Hi Ana, we got your request. Reply STOP to opt out." });
  expect(contentCheck("Northside here. Reply STOP to opt out.", { ...sms, firstSms: true }).ok && /STOP.*STOP/.test(...)).toBe(false);
});
test.each(["4111 1111 1111 1111", "4111-1111-1111-1111", "123-45-6789"])("card number or SSN %s blocks", ...)
test.each(["4111 1111 1111 1112", "+1 (212) 555-0123", "Invoice 1234567890123"])("%s is not a card number", ...)  // Luhn fails / too short
test("Reg Z terms block marketing and pass transactional", ...)   // "Only $99/mo with 0 down payment"
test("revenue promises block every purpose", ...)                 // "We guarantee 20 more jobs"
test("a step whose own text names AI or the CRM is CLIENT_COPY_CLAIM; placeholders alone are not", () => {
  expect(clientCopyProblem("Our AI will call you about your file.")).toBe("CLIENT_COPY_CLAIM");
  expect(clientCopyProblem("Hi {{contact.first_name}}, {{business.name}} has an update on your file.")).toBeNull();
});
test("STATUS_ONLY_PACKS is exactly funding and credit-repair", () => expect([...STATUS_ONLY_PACKS].sort()).toEqual(["credit-repair", "funding"]));
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation tests/unit/connectors`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same and `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/errors.ts src/lib/connectors/http.ts src/lib/automation/content.ts tests/unit/automation/errors.test.ts tests/unit/connectors/http.test.ts tests/unit/automation/content.test.ts`, then `git commit -m "feat(engine): error classes, retry ladder with jitter, provider fetch that logs codes only, content gate"`.

---

