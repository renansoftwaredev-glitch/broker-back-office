# Task 21 carries (binding, on top of task-21-brief.md)

Read `task-21-verify.md` (Google's and the RFCs' own pages) before writing any Gmail-facing code: where it differs from the brief, the verify file wins. Read `task-5-report.md`, `task-7-report.md`, `task-8-report.md`, `task-9-report.md`, `task-10-report.md`, `task-15-report.md`, `task-19-report.md`, `task-20-report.md` (with fix rounds) for exact shipped names: `engine_begin` (purpose branches), `executorFailure`, `EXECUTORS`, `Providers`, `providerFetch`/`mapError`, `PERMANENT_CODES`, `ScopedDb`, `googleAccessToken`, `GOOGLE_SCOPES`, `EMAIL_SENDERS_BUILT` and the "arrives with a later update" words (Task 20 fix round), `CONNECTOR_CARDS`, `appUrl`, the proxy exclusions for `/u/` and `/r/`, `EXECUTOR_SAMPLES` in `tests/integration/demo.test.ts`.

1. **Gmail becomes a built email sender.** Add `gmail` to `EMAIL_SENDERS_BUILT` (Task 20 M1), so a client with Google connected with the Gmail scope is Ready for email. Remove the "Sending email through Gmail arrives with a later update" words for Gmail (Calendar keeps its "later update" until Task 22). Before each send, check that the connection's stored scopes include `gmail.send` (Task 20 carry). If not, hold with `CONNECTION_INVALID` and plain words: "Connect Google again and allow sending email."
2. **At-most-once executors (carry from Task 9 review).** Before `internal_notice` joins `EXECUTORS`, `executorFailure` must know the delivery. Pass `spec.delivery` through. A `DbError` thrown after a send may have left is treated as reached (`unknown`, never re-sent), not as a retryable failure. Test both orders.
3. **Internal notices (carry from Task 7).** `engine_begin` with purpose `internal` never runs the send gate, the counsel hold or quiet hours. It sends only to members of the client's agency who can reach the client, and only to the address it read. Test that an internal notice is never held. With no email provider, the task is created alone.
4. **The /u/ unsubscribe is the contact's own act (carry from Task 5).** After a link unsubscribe, a member re-granting email marketing must not silently undo it. Either only the contact can undo it (by a new consent the contact gives), or the member's override is audited (`private.audit`, ids only) and the contact's page shows "Unsubscribed by link on <date>" beside it. Pick one, state it in the report, and test it.
5. **Ruling EN95: stored bodies do not keep link tokens.** EN14 redacts `/d/` and `/p/` tokens in stored message bodies. The same applies to `/u/`, `/r/` (and later `/e/`). The stored copy reads `[unsubscribe link]` / `[review link]`; the email that goes out carries the real link. A link token is a bearer capability, and history needs no live one. Test it.
6. **Link tokens.** `LINK_TOKEN_SECRET` is read at call time. If it is missing or shorter than 32 bytes, fail closed: the step fails with `LINK_SECRET_MISSING`, the public routes answer the same 404 text as a bad token, and nothing is logged beyond the code. Tag comparison is constant-time, and the payload is ids only (`c`, `k`, `m`). Tests use a test-only secret; never read `.env.local`.
7. **Public routes.** `/u/` and `/r/` answer `Cache-Control: no-store` and `X-Robots-Tag: noindex`. No contact data appears in the URL or the page beyond the business name. The page works without JavaScript and needs no sign-in, with one sentence and one button. `POST /u/` accepts the RFC 8058 one-click body (as the verify file states it) and the page's own form, and repeating it is harmless (idempotent). `/r/` redirects only to an `https://` `review_url` and dedupes `link.clicked` per token per local day. Add the e2e spec `public-links.spec.ts`.
8. **Sending through Gmail.** `buildMime` writes UTF-8 bodies with an RFC 2047 subject, then base64url for `raw`. From is the connected account (or a verified send-as alias, if the verify file says it may be). Map errors through one `mapError`:
   - 401 means auth: invalid connection, the run held, and the card says "Google stopped this connection. Connect again."
   - The rate-limit codes the verify file lists become `RATE_LIMIT` (the retry ladder, bounded per EN93).
   - Invalid recipients become a permanent failure with plain words.
   - Nothing from Google's body or any address goes into a log or a stored error.
9. **Alerts.**
   - `engine_due_alerts` and `engine_alert_sent` are service-role definers: `search_path=''`, revoked from public, anon and authenticated, granted to service_role.
   - `agency_set_alert_client` is for an owner of that client's agency only (CR007 for others, then aal2), and is audited.
   - The `alert_client_id` FK has its index (EF28).
   - Owner and admin emails are read through the auth admin API in the engine route only (ruling 53 allow-list) and never logged.
   - At most one alert per failing workflow per day [A].
   - The alert's words name the workflow and the client and link to the run log with `appUrl`. They contain no contact data.
10. **Demo (GLOBAL CARRY).** Add the Gmail sender and `internal_notice` to `EXECUTOR_SAMPLES` in `tests/integration/demo.test.ts`, proving a demo agency never reaches Gmail (EN85).
11. **Status-only clients.** For funding and credit-repair clients:
    - a marketing email to their customers follows the existing gate rules (F rule 14, EN7);
    - the authored text passes `clientCopyProblem` / `messageProblems` before any placeholder fills (EF7);
    - no funding offer appears in client campaigns (the funding offer policy).

    Test one funding client's marketing email blocked as the gate already rules.
12. **Integration mock** `tests/integration/mocks/gmail.ts`: the real `users.messages.send` path and body as the verify file states. It answers 404 for anything else, listens on port 0, and its base URL is read at call time.
13. **Rules:** dispatch-common.md and cloud-context.md. Create the migration with `npx supabase migration new`, add the pgTAP guard block, and re-create any function you change from its NEWEST body with its grants restated. Back-date fixture clients. Every new public table or function goes into the grant and RLS guards. Run `npm run demo:reset` after the matcher and e2e. This task lands on `feat/automation-engine` only (staging stays on the E1 release).
