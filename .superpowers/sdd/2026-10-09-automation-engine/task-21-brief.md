### Task 21: Email through Gmail, unsubscribe and review links, staff notices, the daily failing alert

**Renan first:** `LINK_TOKEN_SECRET` (32+ random bytes) in Vercel and `.env.local`.

**Verify first:** https://developers.google.com/workspace/gmail/api/guides/sending: `users.messages.send` takes a base64url RFC 2822 message in `raw`; https://developers.google.com/workspace/gmail/api/reference/quota: `messages.send` 100 units, 6,000 units per minute per user; https://support.google.com/a/answer/81126 (sender guidelines): one-click unsubscribe with `List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058) for marketing mail.

**Used by:** action "Send email" in every email template; "Notify the team"; the daily "Workflow failing" email to owners and admins (spec §9); `/u/` unsubscribe records consent; `/r/` emits `link.clicked` for the review request goal.

**Files:**
- Create: `src/lib/connectors/email.ts`, `src/lib/connectors/google/gmail.ts`, `src/lib/automation/links.ts`, `src/app/(public)/u/[token]/route.ts`, `src/app/(public)/r/[token]/route.ts`, `supabase/migrations/<stamp>_email_and_alerts.sql`, `supabase/tests/email_and_alerts.test.sql`, `tests/unit/connectors/gmail.test.ts`, `tests/unit/automation/links.test.ts`, `tests/integration/connectors-gmail.test.ts`, `tests/e2e/public-links.spec.ts`
- Modify: `src/components/contact-sections.tsx` (`Timeline`) and the contact and deal page loaders (EF20), `src/lib/automation/{catalog,executors,providers,run,placeholders}.ts`, `src/components/connections-panel.tsx` ("Use this client's email for agency alerts"), `tests/integration/engine-fixture.ts` (import `EmailSender` from its new home), `src/lib/database.types.ts`

**Interfaces:**
- Produces:
  - `src/lib/connectors/email.ts`: `type EmailSender = { send(input: { clientId: number; to: string; subject: string; body: string; headers?: Record<string, string> }): Promise<{ providerId: string }> }`; `emailSenderFor(db: ScopedDb, settings: Tables<"messaging_settings">): EmailSender | null` (`gmail` here; Tasks 53 and 58 add `microsoft` and `resend`). The send executor sets `messaging_settings.email_provider = 'gmail'` when Google connects with the Gmail scope and no provider was chosen.
  - `gmail.ts`: `buildMime(input: { from: string; to: string; subject: string; body: string; headers?: Record<string, string> }): string` (UTF-8, RFC 2047 subject, base64url), `gmailSender(db): EmailSender`; errors → `GMAIL_HTTP_<status>`, 401 → auth.
  - `links.ts`: `linkToken(kind: "u" | "r" | "e", payload: { c: number; k: number; m?: number }, secret = process.env.LINK_TOKEN_SECRET): string` (base64url JSON of ids only, then `.` and an HMAC-SHA256 tag); `readLinkToken(token: string, kind): { c: number; k: number; m?: number } | null` (constant-time; a wrong kind or tag is null).
  - Placeholders: `review.link` (the tracked link `appUrl("/r/<token>")`; requires `clients.review_url`) and `unsubscribe.link` (`appUrl("/u/<token>")`); both fail closed with `APP_URL_MISSING` when `APP_URL` is unset (EF14).
  - Marketing email gets `List-Unsubscribe: <appUrl("/u/<token>")>`, `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, and the footer line "Unsubscribe: <link>" (CH §6).
  - `GET /u/[token]`: a minimal no-store, `X-Robots-Tag: noindex` HTML page "Stop marketing email from <business name>?" with a POST button; `POST /u/[token]` (also the RFC 8058 one-click POST): inserts a `revoked` email marketing consent (`source 'unsubscribe_link'`), answers 200 "You are unsubscribed." Idempotent.
  - `GET /r/[token]`: emits `link.clicked` (source `link`, external id `<token>:<local date>`), then 302 to `clients.review_url` (https only), else 404 text "This link is no longer active."
  - Timeline (EF20): an `sms` or `email` activity whose body is `{"message_id": n}` shows that message's subject (email) or first 80 characters (text) and its status in words, read with the member's RLS client; a message removed by retention shows "Message older than 13 months".
  - `internal_notice` executor: a task, plus an email (purpose `internal`, no consent gate, no quiet hours) to the chosen members (`to: "owners_and_admins" | { user_id }`) through the client's email provider; with no provider, the task alone. Task 82 adds in-app and text channels, the assigned person and a message; this `{ to }` form stays valid there.
  - SQL: `agencies.alert_client_id bigint` (FK to clients, set null; index `(alert_client_id)`, EF28) and `public.agency_set_alert_client(p_client_id bigint) returns void` (definer, an owner of that client's agency); `public.engine_due_alerts() returns table (client_id bigint, workflow_id bigint, workflow_name text, problems int, alert_client_id bigint)` (service role; workflows with problems and `alerted_on < today`), `public.engine_alert_sent(p_workflow_id bigint) returns void`. `runEngine` runs alerts once per tick when due: one email per failing workflow per day [A] to the agency's owners and admins (emails read with the auth admin API, never logged), sent through the alert client's email provider; no alert client or no provider → skipped (the HQ flag still shows).
- **Usability acceptance:** the unsubscribe page is one sentence and one button, works without JavaScript, and needs no sign-in.

- [ ] **Step 1: Write the failing tests.**

```ts
// gmail.test.ts
test("buildMime encodes a non-ASCII subject and base64url-encodes the message", ...)
test("marketing mail carries List-Unsubscribe and List-Unsubscribe-Post", ...)
// links.test.ts
test("a token round-trips and carries ids only", () => expect(readLinkToken(linkToken("u", { c: 7, k: 42 }, S), "u")).toEqual({ c: 7, k: 42 }));
test("a tampered tag, a wrong kind or a wrong secret is null", ...)
// connectors-gmail.test.ts (mock Gmail)
test("speed-to-lead from a signed webhook: email within the kick", ...)        // spec §13: `after` from next/server mocked to run its callback at once; POST to the hook → the kick's tick → the mock Gmail received one send
test("one-click unsubscribe revokes marketing email consent and the next marketing email is blocked", ...)
test("the review link records a click, redirects, and ends a review request on its goal", ...)
test("a failing workflow sends its owners one alert a day", ...)
test("a revoked Google token marks the connection invalid and holds the step", ...)
test("an email activity shows the message's subject and status on the timeline", ...)   // EF20
// public-links.spec.ts
test("the unsubscribe page names the business, has one button, and the URL holds only the token", ...)
```

- [ ] **Step 2: Run** the unit, integration and e2e files above, and `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces; `/u/` and `/r/` are already excluded from the proxy (Task 10).
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(email): Gmail sending, one-click unsubscribe, tracked review links, staff notices and daily failing alerts"`.

---

