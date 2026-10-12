# Task 21 report: email through Gmail, unsubscribe and review links, staff notices, the daily "Workflow failing" alert

Status: DONE_WITH_CONCERNS (all built and green; concerns are product calls and hand-offs, below). Checkout `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch feat/automation-engine, BASE 08f8d87.
Commits (staged by path, one trailer, not pushed; the controller's ledger commits landed in between):
- 4c4ac83 test(engine): widen the stale-timestamp margin in the webhooks-in test to 10 s
- fe61827 feat(email): Gmail sender, signed link tokens, alert and notice SQL, link tokens kept out of stored bodies
- a9101ae feat(email): Gmail sending, one-click unsubscribe, tracked review links, staff notices and daily failing alerts
- bfd7b40 fix(email): plain words for the agency alerts card (copy only; connections + public-links e2e re-run: 11 passed)

## Built, file by file

### SQL: `supabase/migrations/20261012201958_email_and_alerts.sql` (made with `npx supabase migration new email_and_alerts`)
- `agencies.alert_client_id bigint references clients on delete set null` + `agencies_alert_client_id_idx` (EF28).
- `public.agency_set_alert_client(p_client_id)`: definer, `search_path=''`; `require_client_access` (42501), then owner of that client's
  agency only (staff and admins CR007, "Only the agency owner can choose where agency alerts come from."), then aal2; audited
  `agency.alert_client_set` (object agencies, before/after alert_client_id ids only, the owner as actor). Execute: authenticated.
- `private.engine_problems()`: the stalled-run / set-aside body of `hq_engine_problems` (newest: 20261011204017) without the access
  filter; no API role executes it. `public.hq_engine_problems()` re-created (same signature, grants restated) as that list filtered to
  `accessible_client_ids()` — same answers as before (pgTAP pins owner / other agency / no MFA).
- `public.engine_due_alerts()`: service role only; per workflow not in the trash of agencies that chose an alert client and are not demo,
  not alerted today in the client's own date: failed + loop-paused runs, RUNS_PER_DAY refusals (24 h), stopped schedules and
  `private.engine_problems()` (the per-workflow sources of `workflow_problems`, EN61); at most 100.
- `public.engine_alert_sent(p_client_id, p_workflow_id)`: service role; `alerted_on` = the client's local date (Deviation 1).
- `public.engine_owners_and_admins(p_client_id)`: service role; owners and admins of the client's agency (Deviation 2).
- `private.redact_text` re-created from its newest body (20261011050736) + `/u/` and `/r/` tokens → `[unsubscribe link]` / `[review
  link]` (EN95), with and without scheme and with %2F; grants restated.
- `private.consents_unsubscribe_guard()` + trigger `unsubscribe_guard` (before insert on consents; security invoker so `current_user`
  tells a member from the engine): carry 4, option "only the contact can undo it" — a member (`authenticated`) cannot insert a granted
  email-marketing consent while a link unsubscribe (`source 'unsubscribe_link'`) has no later grant; EN005 in words in CODE_MESSAGES.
  Revokes and other channels/purposes stay the member's. A later grant can only come through the service role (a form/webhook).
- `supabase/tests/email_and_alerts.test.sql` (new, 45): FK/index/on-delete; agency_set_alert_client (staff, admin CR007; other agency,
  no MFA 42501; audit rows); engine_due_alerts (problem count, healthy/trashed/demo excluded, once a day, yesterday due again, no alert
  client none); engine_alert_sent (local date, other client's id changes nothing); engine_owners_and_admins; definers/search_path/grants;
  hq_engine_problems per caller; stored bodies redacted; the consents guard (member refused, other consents allowed, revoke allowed, a
  later member revoke does not open the door, the contact's own sign-up through the service role does).

### TypeScript
- `src/lib/automation/links.ts`: `linkToken(kind, {c,k,m?}, secret = LINK_TOKEN_SECRET)` — base64url JSON of ids only, ".", base64url
  HMAC-SHA256 over `"<kind>.<payload>"` (so a token of one kind never works as another); refuses anything but ids; throws
  `LINK_SECRET_MISSING` when the secret is missing or under 32 bytes (read at call time). `readLinkToken(token, kind)`: shape check,
  `timingSafeEqual`, ids-only check after the tag; null for everything else, including no secret.
- `src/lib/automation/redact.ts`: the same /u/ and /r/ patterns as SQL.
- `src/lib/connectors/email.ts`: `EmailSender` (moved from run.ts), `emailSenderFor(db, settings)` (gmail → `gmailSender(db)`, else null).
- `src/lib/connectors/google/gmail.ts`: `buildMime` (From/To/Subject/Date/Message-ID once each, RFC 2047 B-words of whole characters
  ≤ 75 chars folded so no header line passes 78, UTF-8 body in base64 with CRLF and 76-char lines, base64url without padding; refuses CR/LF,
  a second address, a header it writes itself or a non-ASCII/long extra header). `gmailSender(db)`: reads the Google connection (status,
  scopes, account_ref) → `GOOGLE_NOT_CONNECTED` / `GMAIL_SCOPE_MISSING` / `GOOGLE_EMAIL_MISSING` (401, not reached → CONNECTION_INVALID
  hold, connection marked); From = `account_ref` only (EN96); `GMAIL_BAD_MESSAGE` if the message cannot be built; `MESSAGE_TOO_LARGE`
  over 1,000,000 encoded bytes (EN97, permanent, before sending); per mailbox one send at a time and at most 60 in any minute
  (`GMAIL_RATE_LIMIT`, 429, not reached); `googleAccessToken(db)`; POST `/gmail/v1/users/me/messages/send` `{raw}` through
  `providerFetch("gmail")` with `gmailError` (by reason: 429 and 403 rate/userRate → `GMAIL_RATE_LIMIT`, 403 dailyLimitExceeded →
  `GMAIL_DAILY_LIMIT` — both re-thrown as 429 so they climb the ladder, never "auth"; 403 domainPolicy → `GMAIL_DOMAIN_POLICY`; 400
  "Invalid To header" → `GMAIL_BAD_RECIPIENT`; else `GMAIL_HTTP_<status>`). A database read before the send is not reached
  (`DB_<state>`). No Google words, address or token in any error.
- `errors.ts` PERMANENT_CODES += GMAIL_DOMAIN_POLICY, GMAIL_BAD_RECIPIENT, GMAIL_BAD_MESSAGE, GMAIL_HTTP_403, MESSAGE_TOO_LARGE.
- `oauth.ts`: `googleUrl` exported; every connect asks also for `openid email` (EN96); `exchangeGoogleCode` returns `email` = the
  verified address from the ID token's claims (not stored, not logged; signature not re-checked: direct from Google's token endpoint
  over TLS, OIDC Core 3.1.3.7).
- Callback route: stores `account_ref` = that address; with Gmail granted and no sender chosen, makes Gmail the client's email sender
  (new settings row, or `email_provider is null` only) (Deviation 7).
- `placeholders.ts`: `links?` on the context; `review.link` ("Tracked review link", needs `review_url`) and `unsubscribe.link`.
  `needs.ts`: `EMAIL_SENDERS_BUILT = {gmail}`; `review.link` counts as the `business.review_link` gap.
- `step.ts`: the email sender is the one handed in (tests) else `emailSenderFor(ctx.db, settings)`; placeholder links made only when a
  text uses them (APP_URL_MISSING / LINK_SECRET_MISSING fail the step closed); marketing email gets `\n\nUnsubscribe: <link>` and
  `List-Unsubscribe: <link>` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click` before engine_begin (stored copy redacted by the
  trigger); `GMAIL_DAILY_LIMIT` holds until the next local midnight of the client (max with the rung), same bounded ladder (past it:
  RATE_LIMIT dead letter); `runOutside` gives engine_begin an executor's email (`EXECUTOR_SENDS`), keeps the addresses it answered and
  the connection a failure marks; `executorFailure(error, delivery, sent)` (carry 2): once `sent`, an at-most-once failure (a DbError
  included) is reached → unknown.
- `executors.ts`: `ExecutorStep`, `Executor(ctx, node, key, step)`, `internal_notice` (prepare: owners_and_admins via
  `engine_owners_and_admins` or the one member; no sender → task alone; subject `Notice from the workflow "<name>"`, body with the app link
  to the contact / deal / run log, no contact data; executor: task first, `engine_key notice:<step key>`, assigned to the one member,
  then one email per address engine_begin checked; `sent` set after the first accepted).
- `run.ts`: `EmailSender` from its new home; `alertEmails?` dep; after the rounds, `alerts()`: `engine_due_alerts` (ruling 53 list),
  alert client's sender, owners/admins, `engine_alert_sent` before sending (at most one a day), subject
  `Workflow failing: "<workflow>" for <client>`, body with the problem count and the run log link (`appUrl`); one alert never fails the
  tick; logs codes and ids.
- Engine route: `memberEmails` (auth admin `getUserById`, never logged) as `alertEmails`; the kick passes none (no alerts in a kick).
- `src/app/(public)/u/[token]/route.ts`: GET page (one h1 sentence "Stop marketing email from <business>?", one POST button, no JS, no
  sign-in), POST (button or RFC 8058 body, form-urlencoded or multipart; token decides) → revoked email marketing consent `source
  unsubscribe_link`, evidence says one-click or page; idempotent (no new row while the newest is already a link unsubscribe); 200 "You are
  unsubscribed.", never a redirect; bad/other-kind token, gone contact or no secret → 404 "This link is no longer active."; no-store,
  noindex.
- `src/app/(public)/r/[token]/route.ts`: `link.clicked` (source link, external id `<token>:<client local date>`, contact subject) then 302
  to an https `review_url`; else the same 404; a gone contact still redirects with no event.
- Timeline (EF20): `timelineMessages(supabase, activities)` in `src/lib/data/load.ts` (member's RLS client); `Timeline` shows the email's
  subject or the text's first 80 characters · status in words; a missing message "Message older than 13 months". Contact and deal pages
  load it.
- Connections: Google card says Gmail sends, Google's limits as Google states them, bounces go to the inbox; INVALID_WORDS for
  GMAIL_HTTP_401 / GMAIL_SCOPE_MISSING ("Connect Google again and allow sending email.") / GOOGLE_EMAIL_MISSING; "Agency alerts" section
  with "Use this client's email for agency alerts" (agency owner only; `chooseAlertClient` action with the member's session).
- Builder help (send_email body): marketing gets an unsubscribe line; "Sent" means accepted; bounces come back to the connected inbox.
  Test run shows `[review link]` / `[unsubscribe link]`.
- Words: REASON_TEXT for every new code; CODE_MESSAGES EN005.
- Clients↔agencies embeds name `clients_agency_id_fkey` (Deviation 4).

### Tests
- Unit: `tests/unit/automation/links.test.ts` (5), `tests/unit/connectors/gmail.test.ts` (9), step.test.ts (+8), placeholders (+1 and
  keys), needs (+1, M1 test updated), google-oauth (+1, scope and card), connections/errors/describe/load/workflows/admin-guard updates.
- Integration: `tests/integration/connectors-gmail.test.ts` (10: the brief's six by name + daily limit, staff notice never held / task
  alone, funding client blocked, no link secret); `tests/integration/mocks/gmail.ts` (Gmail's real path and body on the Google mock's
  server; 401 for an unknown token; 404 otherwise; port 0; GOOGLE_BASE_URL at call time); google mock: `route`, `accountEmail`, ID token;
  demo.test.ts (+1 Gmail never reached; internal_notice in EXECUTOR_SAMPLES); connectors-google.test.ts (scope, audit rows).
- e2e: `tests/e2e/public-links.spec.ts` (the brief's test; JS off, no session, headers, one sentence + one button, URL holds only the
  token, POST in place, axe, bad tokens 404); playwright.config.ts gives the app a per-run LINK_TOKEN_SECRET; users.ts helpers.

## TDD evidence
- RED: links + gmail unit files failed on import (no module); pgTAP email_and_alerts failed (functions missing, 9/45 then plan
  abort); step.test.ts +8 failed (8 failed / 73 passed) before step/executors changes.
- GREEN: links 5/5, gmail 9/9, pgTAP 45/45, step 81/81.
- Order honesty: the OAuth openid-email change was written before its unit test update; the integration file and the e2e spec were
  written after the engine wiring and the routes (first run: 9/10, the one failure a fixture bug of mine; e2e passed first run).
- Found while testing: `agencies.alert_client_id` made every clients↔agencies embed ambiguous (PGRST201) — the Task 20 reconnect test
  stalled the step with `DB_PGRST201` until the embeds named their foreign key.

## Deviations (and why)
1. `engine_alert_sent(p_client_id, p_workflow_id)`: p_client_id added so the call goes through scopedDb (every engine query filters
   client_id); the brief's signature had the workflow only.
2. `engine_owners_and_admins(p_client_id)` added (service role): needed to resolve "owners_and_admins" for the notice and the alert.
3. `private.engine_problems()` + hq_engine_problems re-created on it: hq_engine_problems filters to the caller's clients, which is
   empty for the service role, so the alert could not count stalled runs and set-aside events otherwise.
4. Four clients↔agencies embeds now say `agencies!clients_agency_id_fkey(...)` (proposals.ts, automation/load.ts, run.ts,
   data/load.ts): the brief's FK is a second relationship and PostgREST refuses the plain embed.
5. Gmail 5xx stays `unknown` (never re-sent) per the spec's verbatim Global Constraint (§4.3) instead of carry 17's "retryable":
   Google gives no idempotency key, so a resend could double the email.
6. Gmail's rate-limit codes are `GMAIL_RATE_LIMIT` / `GMAIL_DAILY_LIMIT` on the step; the hold reason is `RATE_LIMIT` (carry 17) or
   `GMAIL_DAILY_LIMIT` (held to the next local day).
7. "The send executor sets email_provider = 'gmail' …": done at connect (the callback), the simplest reading; it writes a
   `settings.messaging_settings.insert` audit row with the System actor.
8. EN96's account address is kept in the existing `connections.account_ref` (no new column).
9. One-click headers go on every marketing email, also on an http APP_URL in dev (carry 14 "ALL marketing email").
10. The alert is marked sent before it goes (at most one a day; a failure loses that day's email, the HQ flag still shows). Alerts run
    from the cron route only (the kick has no auth admin reads).
11. `/e/` redaction is left to Task 36 (no `/e/` token is minted yet).
12. Extra files beyond the brief's list: errors.ts, describe.ts, redact.ts, needs.ts, oauth.ts, spec.ts, step.ts, data/load.ts,
    actions/common.ts, actions/connections.ts, actions/workflows.ts, actions/proposals.ts, automation/load.ts, google-connect.tsx, the
    callback route, the engine route, the connections/contact/deal pages, playwright.config.ts, tests/e2e/users.ts, connections.spec.ts,
    mocks/google.ts, admin-client-guard.test.ts (ENGINE_DIRECT_CALLS += engine_due_alerts and the route's auth admin read).
13. The flaky hooks test (carry): margin widened from 1 s to 10 s in its own commit.

## Concerns for later tasks / for Renan
- **Renan**: set `LINK_TOKEN_SECRET` (32+ random bytes) in Vercel; APP_URL https in production. Google Cloud consent screen: the app now
  also asks for `openid` and `email` (non-sensitive) — list them in Data access if the console asks. After the first real Gmail send,
  "Show original": check DKIM passes and that `list-unsubscribe` and `list-unsubscribe-post` are in the DKIM `h=` (carry 20). Google
  connections made before this task have no account address: they hold with "Connect Google again." (none on staging).
- The daily alert repeats every day while a workflow has any problem; failed runs count forever in the HQ flag, so one old failed run
  sends an email daily until someone deals with it. Product call.
- The per-mailbox 60-a-minute / one-at-a-time limit is per server instance (ponytail); Google's own 429 then climbs the ladder.
- A Gmail auth problem (scope missing, account missing, token refused) marks the whole Google connection invalid: Calendar (Task 22)
  stops too until the owner reconnects.
- GHL sync writes consents as the service role, so a GHL-side re-grant can end a link unsubscribe (the guard only stops members).
- Bounces are not handled (gmail.send cannot read them; carry 18).
- Task 81 adds fromName / replyTo to EmailSender; Task 82 extends internal_notice (this `{ to }` form stays valid); Task 53/58 add their
  senders to `emailSenderFor` and EMAIL_SENDERS_BUILT.

## Gate (one run each, after a9101ae; bfd7b40 is a copy-only change re-checked as noted)

| Step | Result |
|---|---|
| `npm run test:db` | 61 files, 3544 tests, PASS (3499 + 45) |
| `npm test` | 157 files, 4186 passed |
| `npm run test:int` | 24 files, 204 passed (193 + 10 Gmail + 1 demo) |
| `npm run typecheck` / `npm run lint` | clean / clean (also after bfd7b40) |
| `npm run gen:types` | no diff after the migration's types were committed in fe61827 |
| `npm run build` | success; /u/[token] and /r/[token] listed as dynamic routes |
| whole e2e (`npx playwright test`; shared playwright.config.ts and users.ts changed) | 255 passed (14.2 m) |
| after bfd7b40: `npx playwright test tests/e2e/connections.spec.ts tests/e2e/public-links.spec.ts` | 11 passed |
| `npm run demo:reset` | 0 (after the e2e) |

No database reset was needed (the migration was applied with `npx supabase migration up --local`). Nothing left running.

## Fix round 1 (review I1, I2, M3, M4, M7)

Status: DONE. Kept the previous fixer's uncommitted RED tests (all fit the rulings); one changed (M3 stream, below).
Commits (staged by path, not pushed):
- 7174e61 fix(email): /u/ reads at most 4096 bytes of a POST body, chunked or not (review M3) — also carries the round's integration tests (M4, I1), red until their fixes landed
- 00c6643 fix(email): the review link's dedupe key is the token's sha256, never the token (review M4)
- ef1cb5c fix(email): the daily alert is a once-a-day claim, keeps to the tick budget, and skipped rows never block the window (review I1, I2, M7) — one commit: the three share the new migration and the pgTAP file

### Memory runaway (cause of the earlier sessions' crashes)
The previous fixer's M3 test posted an endless `ReadableStream` (64 KB per pull, forever). Against the unfixed route, `request.text()` read it
forever: one vitest worker reached 48 GB. Fix: the test stream now closes after 64 chunks (4 MB), so the old unbounded read finishes and
fails the assertion (`expected 65 to be less than or equal to 2`) instead of eating memory. Every integration run in this round used
`NODE_OPTIONS=--max-old-space-size=4096`. The killed/crashed runs left four "Integration …" agencies behind (no afterAll), which broke the
e2e global setup ("More than one agency exists"); `npx supabase db reset` then `npm run demo:seed` cleared them.

### Per finding
- **I1** — new migration `20261012214944_email_alerts_fixes.sql`: `engine_alert_sent(p_client_id, p_workflow_id)` dropped and re-created
  `returns boolean` (`with claimed as (update … where … and (alerted_on is null or alerted_on < client's local today) returning 1) select
  exists(…)`), grants restated (service_role only). `run.ts` `alerts()`: claims before sending and sends only when the claim is `true`;
  `if (Date.now() >= deadline) break` before each alert. Types regenerated (`Returns: boolean`).
  Tests: pgTAP "the first mark of the day claims the alert" / "a second mark the same day claims nothing" / "another client's workflow
  cannot be claimed through this id"; integration "a failing workflow sends its owners one alert a day" (two overlapping engine-route
  ticks via Promise.all send 2 emails, not 4) and "the alert phase starts no new alert once the tick's budget is spent".
- **I2** — `engine_due_alerts` re-created from its newest body with `join messaging_settings s on s.client_id = a.alert_client_id and
  s.email_provider is not null`; grants restated. `alerts()` claims (marks) a row it skips for no sender, a demo alert client or no
  owner/admin address, then moves on. Test: pgTAP "an alert client with no email sender gives no rows". The no-address mark has no
  dedicated test.
- **M3** — `/u/` POST: `head(request, 4096)` reads the body through its reader until 4096 bytes or the end, then cancels the rest; the
  Content-Length shortcut is gone (one path). The evidence words (one-click vs page) stay. Test: integration one-click test, a 4 MB
  chunked POST with no Content-Length answers 200 "You are unsubscribed." with at most 2 pulls.
- **M4** — `/r/` external id = `sha256hex(token) + ":" + local date` (ruling overrides the brief's format). Test: integration review-link
  test asserts the stored `["link", "<sha256>:<date>"]` and that the raw token appears nowhere in `private.automation_events` rows
  (new `Fixture.automationEventRows` in tests/integration/db.ts).
- **M7** — `private.consents_unsubscribe_guard()` re-created from its newest body: first check, `current_user = 'authenticated' and
  new.source = 'unsubscribe_link'` → 42501 "Only the unsubscribe link in an email can record this."; grants restated. Test: pgTAP "a
  member cannot record a link unsubscribe: only the link records it" (as authenticated).
- **Recorded, no code:** Gmail 5xx stays `unknown` and is never re-sent — controller ruling, overrides carry 17.

### RED
- `npx supabase test db supabase/tests/email_and_alerts.test.sql`: aborted at line 104 `function is(void, boolean, unknown) does not
  exist` (12 of 49 ran). A temporary copy with the I1 checks neutralised (deleted after) reached the rest: failed "an alert client with no
  email sender gives no rows" (I2) and "a member cannot record a link unsubscribe" + "the link unsubscribe row stays" (M7).
- `NODE_OPTIONS=--max-old-space-size=4096 npx vitest run --config vitest.integration.config.ts tests/integration/connectors-gmail.test.ts`:
  4 failed / 7 passed — one-click (`expected 65 to be less than or equal to 2`), review link (external id was the raw token), one alert a
  day (4 sends, expected 2), budget (2 alerts started, expected 1).

### GREEN and gate (after ef1cb5c)
| Step | Result |
|---|---|
| pgTAP email_and_alerts | 49/49 |
| connectors-gmail.test.ts (capped) | 11/11 |
| `npm run test:db` | 61 files, 3548 tests, PASS |
| `npm test` (capped) | 157 files, 4186 passed |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npm run gen:types` | no diff after ef1cb5c |
| `npm run test:int` (capped) | 24 files, 205 passed |
| `npx playwright test tests/e2e/public-links.spec.ts` | 1 passed (after db reset + demo:seed) |
| `npm run demo:reset` | 0 |

Database reset once (leftover fixture agencies, above); `npm run demo:seed` run after it.
