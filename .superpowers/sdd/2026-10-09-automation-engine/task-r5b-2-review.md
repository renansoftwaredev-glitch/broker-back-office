# Task R5b-2 review: the public booking page (package 86175a56..07271f74, 7 commits)

1. **Spec Compliance:** ❌. One in-band oracle on matched vs new bookers (I1, Amendment 4), and the zone change is not keyboard-safe (I2, WCAG). Everything else in the brief is built: the `/b/` route and its headers, anti-spam, the partial lead, consent, contact matching, Settings, Booking spike and the not-available page. EN398 (9) is still open (R1).
   ⚠️ Not verified:
   - The duplicate robots line in a real browser. No server was up on 3100, and Playwright was not allowed. Judged from Next's streaming-metadata docs and the e2e helper.
   - The full gate counts. I re-ran only focused tests.
   - 16 of the 18 screenshots. I opened pick-375 and details-375; both match the mock.
   - Real Twilio/Resend delivery of the confirmation link. The SMS path has no test.
   - Vercel overwriting `x-forwarded-for`.

## Evidence (this review, lane 1 stack 553xx only, nothing written outside this file)

- pgTAP `booking_page.test.sql` alone: **73/73**.
- Unit (words, admin-client-guard, proxy-matcher, next-config, calendar-list, calendar-wizard, actions/calendars): **149/149** in 7 files.
- Int `booking-page.test.ts` alone: **7/7**.
- Grants on the new definers, read from the local DB: service_role only; `search_path=""`; one signature each.
- `private.health_check` compared with its 20261024120147 body: it only adds the counter trim, the `page` CTE and the `booking_spike` branch. Every earlier problem is kept, and the revoke is restated.
- `calendar_save` is re-created from its only earlier body (20261022200537).
- The `engine_contact_created` WHEN clause comes from 20261015185740 plus the new mark.
- The calendars `audit_settings` column list is 20261023021619's plus the four new columns.
- `calendar_slots_for` gives the service role "Fully booked", never "Busy in Google Calendar".
- SQL mutants: each was applied inside the pgTAP file's own `begin … rollback`. A sanity mutant (`booking_confirm_use` always false) was killed, which shows the mutants really ran.
  - Survived: (MA) "no message" dropped from the Confirm new bookers check; (MB) `booking_lead_made` dropped from the booking path; (MC) `a.status = 'booked'` dropped from `booking_confirm_use`; (MD) the spike's "at least 10" dropped. See m2.
- Oracle probe, in a rolled-back transaction with this file's fixtures: a booker named "Pat 4111 1111 1111 1111" gets different answers:
  - **CR020** when the phone matches Pat.
  - **Booked** on an unknown phone. The new contact keeps the card number in its name (3/3 probe assertions).

## Strengths

- Every public read and write goes through 6 service-role definers plus `calendar_slots_service`. They take the link's parts or a resolved calendar and decide everything themselves.
  - One file, `src/lib/booking/server.ts`, holds the service role. Its uses are pinned in `admin-client-guard.test.ts`, which also asserts the order take → `busyBeforeBooking` → book.
  - The int test proves no freeBusy request happens before the per-IP count.
- The no-oracle GET is solid. 7 variants return the same null in pgTAP, and 4 variants give the same 404 page in e2e. The answer to a POST is built before the matching and depends only on the visitor's own input. The confirmation link is sent in `after()`, so no booker waits on it or can time it.
- Anti-spam follows the brief:
  - The honeypot answers "booked", and nothing is stored or counted.
  - The load stamp is an HMAC per calendar with its own label under `LINK_TOKEN_SECRET`. It fails closed, allows 3 s to 12 h, and is checked on the server.
  - Counters are in the database and store a sha256 of the IP, not the IP. A refused try is not counted.
  - Per-calendar caps count bookings, not attempts.
- The confirm token follows the house pattern: `newLinkToken`, sha256 only, 43 characters. GET changes nothing and the button POSTs. It is single-use and expires at the visit or after 14 days. The stored message masks it as "[confirmation link]".
- A partial lead's `contact.created` waits for the booking, so no workflow can message someone who only typed a phone. A matched contact is never tagged or changed. The booking closes the lead's task and emits the event once.
- Consent rows have full evidence (wording sha256 of the exact words shown, IP, user agent, time, appointment). Status-only (funding) clients get offers by email only. Without the box, reminders really do go by email; the int test drives the HVAC template through the engine.
- Headers are well reasoned:
  - `same-origin` instead of `no-referrer`. The Fetch spec serialises Origin as null for a same-origin POST under no-referrer, so EN398 (5) holds.
  - `/b/confirm/` keeps `noindex, nofollow`; `no-store`, frame-ancestors 'none' and DENY are kept.
- The page is accessible and matches the approved mock. The date grid uses a roving tabindex with arrows, Home and End, and full-day names. There is one h1, the step heading takes focus on step changes, a polite status line reports changes, the 44 px time buttons have `aria-pressed`, and the two consent boxes start unticked. axe runs at each step at 1440 and 375, and nothing scrolls sideways.
- Price is shown from integer cents ($1,089 and $89.50 tested). Copy passes `claimProblems` and names no tool.

## Issues

### Required (ruled after the build)

**R1 (EN398 (9)): `/b/confirm/<token>` is not redacted.** Today a pasted confirmation link would be kept as is.
- **Where:**
  - `src/lib/automation/redact.ts:20-36` (the LINKS table).
  - `private.redact_text`, newest body `supabase/migrations/20261017014903_redact_text_cap.sql:7-29`.
- **Fix:**
  - Add the scheme pattern and the bare pattern (`/` or `%(25)*2f`) for `b/confirm/[A-Za-z0-9_-]{43}`, e.g. "[confirmation link]", to both twins in the same order.
  - Make the SQL change a new migration with `create or replace` from the 20261017014903 body, grant restated.
  - Add the twin tests (unit and pgTAP).
  - Reserve the same for `/b/t/` in R5b-3.

### Critical

None.

### Important

**I1: matched and new bookers get different answers when a typed field holds a card or SSN shape (Amendment 4, "no oracle").**
- **Where:**
  - `supabase/migrations/20261024120147_google_busy.sql:440`: `appointment_book` writes "Booked with details that differ: name <typed>, email <typed>" into `activities`, and `activities.body` has `reject_sensitive`.
  - `contacts` guards only `custom`, so a new booker's name is stored unchecked.
  - `src/lib/booking/server.ts:264` maps CR020 to "Leave out card, bank and Social Security numbers…".
- **Effect:** with a card-shaped name and a target phone or email, the visitor learns in one request whether that person is a contact of the business. CR020 rolls the booking back, so the matched case leaves no trace on the target's record; only the per-IP counter grows.
- **Proof:** the probe above.
- **Fix:**
  - Refuse sensitive shapes in name, email, address, notes and answers for every booker before any match. In TS, use `findSensitive(fold(text))` from `@/lib/funding/sensitive`, as `redact.ts` does, and return `BOOKING_WORDS.sensitive`. Repeat the check at the top of `booking_page_book` (`private.mask_sensitive(x) <> x` → CR020), so the answer never depends on the match.
  - In `leadOnPage`, drop such a lead silently.
  - Add a pgTAP and int test: a matched booker and a new booker with a card-shaped name both get CR020, and nothing is stored.
  - This also keeps card numbers out of contact names on this new unauthenticated write path.

**I2: changing the time zone, or the month, re-mounts the page and drops keyboard focus.** The zone select changes the page on each keystroke (WCAG 2.2 3.2.2 On Input (A), 2.4.3 Focus Order).
- **Where:**
  - `src/components/booking/booking-flow.tsx:290`: `onChange` calls `go({ tz })`.
  - `:46`: `<Flow key={month|zone}>` re-mounts with `zoneOpen=false`.
  - `:217`/`:220`: the month arrows do the same.
- **Effect:**
  - On Windows (Chrome and Edge), a closed `<select>` fires `change` on every Up/Down arrow and on type-ahead. Each keystroke navigates, the select disappears and focus falls to `<body>`.
  - A keyboard-only visitor can move one zone per round trip through roughly 400 zones, unless they know Alt+Down.
  - After Previous/Next month, focus is lost the same way.
  - The e2e changes the zone with `selectOption`, so it cannot catch this.
- **Fix:**
  - Apply the zone with an explicit button, e.g. a small read-only GET form with a "Show times" button, which dispatch-common allows; or apply it on Enter or blur.
  - After a zone or month change, return focus to the control that was used (the "change" button or the month arrow).
  - Add a keyboard-only e2e step: open change, ArrowDown twice, apply, confirm focus is kept and the zone changed.

### Minor

**m1: out-of-band membership oracle (spec-level; ruling recommended).** Messages for a matched booking go to the matched record's stored address:
- the pack's `appointment.booked` confirmation and reminders;
- the Confirm new bookers link, whose "no other history" test is also judged on the matched record (`booking_page.sql:472-476`).

A visitor who types a known phone with their own email never hears back, while an unknown phone gets the messages at the typed address. Each probe costs a real booking that lands on the target's record with "Booked with details that differ", visible to staff and limited to 10 an hour per IP. The cause is Amendment 4's "match by phone or email". Options to rule on:
- (a) match only when the typed phone and email agree with the record, otherwise a new contact with a "possible duplicate" note;
- (b) accept it as a lawyer-packet item next to EN398 (1).

**m2: surviving mutants and test gaps.** Each was run against the full pgTAP file; I1's test belongs here too.
- **MA** (`booking_page.sql:474`): drop "and no message" from Confirm new bookers. No test books a contact who has a message but no appointment.
- **MB** (`:433`): drop `booking_lead_made` on the booking path. A matched contact with empty fields would be filled and get a second `contact.created`, which could start new-lead workflows on an existing customer. Test 35 covers only the lead path, and Pat has every field.
- **MC** (`:521`): drop `a.status = 'booked'`. A link could confirm a cancelled appointment.
- **MD** (`:676`): drop the "at least 10" spike floor.
- The SMS confirmation path has no test (int covers email only), and nothing tests the text fallback.

**m3: `sendConfirm` falls back to email on any text failure** (`server.ts:316`).
- A `SEND_UNKNOWN` text, which may have gone, is followed by an email, so the booker may get two links. This ignores `OneOffResult.emailInstead`, the rule other callers follow (HOLD_EMAIL_OK, `fallback === 'email'`).
- When neither goes, the token is lost: the booker can never confirm, and staff see nothing. Partner referrals record `confirm_sent_at` for exactly this.
- **Fix:** fall back only when `emailInstead`. Record that the link went (or not) on `booking_confirms`.

**m4: a ticked box writes `granted` even when the channel's newest row is `revoked`** (`booking_page.sql:460-470`).
- The send gate reads the newest row, so a visitor using a known contact's phone and email re-subscribes them after STOP or after the unsubscribe link.
- The house rule for third-party paths is `private.referral_consent` (20261014205813): "an opt-out is never undone by a referral". The unsubscribe guard binds only members; forms through the service role may re-grant.
- For SMS, Twilio's own STOP block (21610 → `recordCarrierOptOut`) still protects the person. For email marketing nothing does.
- EN398 (1) accepted new rows from matched bookers. Name this case explicitly in the lawyer packet, or apply the referral rule to the marketing box.

**m5 (EN398 (8) checked): the duplicate robots line is harmless.**
- The server sends one line: the layout's `noindex, nofollow`, replaced by the page's line when the page is listed.
- In Next 16, async `generateMetadata` is streamed into `<body>` for browsers and Googlebot (docs: generate-metadata, "Streaming metadata"). The `router.replace('?tz=…')` after zone detection renders the metadata again beside the first.
- Both lines come from the same resolved metadata, so their words are always identical. Google combines robots lines (the most restrictive wins), so nothing changes.
- HTML-limited bots get the line in `<head>`; Bingbot, Yandex, Baidu, DuckDuckBot and Applebot are in Next's list.
- Residual: a non-JS crawler outside that list sees the default `noindex` only in `<body>`. That is acceptable for a page meant to be public.
- The e2e helper deduplicates with `new Set` and still fails if the two lines differ, which is the right assertion.
- No fix needed. Optional: detect the zone without a navigation (it would also cut one render).

**m6: client slug edge cases.**
- Two clients with the same name created at the same instant both pick the plain slug, and the second fails with 23505. Nothing retries.
- Because the trigger is a definer, an agency admin can learn whether any client on the platform (any agency) has a given slug. Low risk while there is one agency (C191 context).
- `booking_slug` is writable by owners and admins through the table's UPDATE grant without any UI. Format, reserved words and uniqueness are enforced and the change is audited, so this is fine; it is just undocumented.

**m7: a lead-made contact can stay marked with an open task forever.**
- **Where:** `booking_page.sql:430-436`.
- **Case:** the lead was saved on one field (say phone P), and the booking types P plus an email that an older contact holds. The booking matches the older contact (order by id), and the lead contact never loses "Started a booking".

**m8: honeypot autofill.** A real visitor whose browser or password manager fills `website` gets "You're booked" and nothing is stored (`server.ts` honeypot branch, `booking-flow.tsx` hidden field). The risk is low, but the loss is silent. Consider a field name that no autofill targets.

**m9: process.** The migration was written before its pgTAP file, and the unit and int tests after the code. This was disclosed in the report, and the mutation table partly makes up for it.

## R5b-1 round 2 (commit 53ae7c7c, no earlier reviewer)

`clients.calendar_google_busy` (default on) is sound and narrow.
- It is changed only through the clients update policy (admins of the client) or the service-role `engine_busy_switch_off`, and `audit_settings` on clients records every update.
- `private.google_busy_on` now also needs the switch. The slot engine, `engine_busy_people` and the poll all go through it, so off reads and subtracts nothing.
- `google_busy_broken` filters on the switch, so off raises no Health problem and sends no email. The worse case (permission stripped, then the token revoked) stays open, as EN394 R2 asked.
- `storeGoogleConnection` turns the switch off when busy times were asked for and are missing from the granted scopes. That covers the same account and any other account alike, which is the safer reading. The call goes through `scopedDb` to a service-role-only definer with an empty `search_path`.
- The switch only ever goes off automatically. A later reconnect that grants busy again leaves it off until an owner finds Preferences. Settings says so plainly, so this is minor UX, not a defect (optional: turn it back on when the scope is granted again).
- No other finding. Tests: pgTAP +12, unit, int and e2e, per the commit; not re-run here beyond what R5b-2's runs touch.

## Assessment

**Task quality:** Needs fixes

**Reasoning:** The page, its anti-spam, consent, lead and service-role confinement are carefully built and well tested. But the public surface still has a cheap matched-vs-new oracle through CR020 (I1) and a keyboard focus/On Input failure on the zone and month controls (I2). Together with the ruled redaction fix (R1), these need a fix round. m1 and m4 need a ruling, not code.

Counts: Critical 0 · Important 2 · Minor 9 · Required 1 (EN398 (9)).
