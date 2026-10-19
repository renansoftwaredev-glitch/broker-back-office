# Task R4b-4 review: top-bar dialer, Call in every thread header, Settings > Phone numbers (EN344, EN345, EN349)

**Verdict: Needs fixes.** 0 Critical, 1 Important, 8 Minor, 4 Nits.

- Scope: package 867da391..9a7f2d3e (task-r4b-4-package.diff, ledger excluded), the brief, the report, EN344/EN345/EN349, and the R4b-1/R4b-2 review
  lines. I also read the newest `call_start` (20261018012623), `audit_settings`, scopedDb, the phone_numbers grants (20261013022932),
  `createContact`, `callReadiness`, `attachTwilioNumbers`, `attachNumber`, the mocks and the built screenshots.
- Static review only. `e2e.lock` was held the whole time ("lane 2 C167 implementer (feat/lane2-c166) 2026-10-19T22:06:23Z"), so I ran no
  unit, pgTAP or integration tests. The gate counts are the implementer's.

## What holds

### Toll fraud
- `call_start` is unchanged (newest body is still 20261018012623) and still takes a contact id only.
- `dialNumber` (src/lib/actions/calls.ts) works only through the member's own session:
  - it reads the client under RLS (`notFound` for a client the member does not reach);
  - it finds the contact by E.164 within that client;
  - it makes a contact only through `createContact` (RLS insert, custom field rules), and only after the yes (`create`).
- A typed number is never sent to Twilio. It always becomes the client's own contact first.
- A member cannot make contacts in another client.
- The dialer adds no new way to mass-create contacts. `createContact` already lets any member do it, and `dialNumber` creates at most one
  contact per call.

### No oracle
- PN001 is one refusal for a missing id, another client's number, and aal1 (`private.phone_number_reached`).
- CR007 comes only after the number is found in the member's own client, where staff can already read it.
- `dialNumber` returns `notFound` for an unreached client.

### Buy path
- Owners and admins only, checked on the server (`twilioAdmin` → `requireClientAdmin`, plus the pack check).
- The price shown is Twilio's Pricing API `current_price`. It is read again and compared before the buy.
- Concurrent buys: the claim is a single conditional UPDATE through scopedDb, so it is client-scoped. Under READ COMMITTED a second
  concurrent UPDATE re-checks the WHERE after the first commits and matches 0 rows, so the second buyer gets BUY_BUSY.
- The release matches its own `claimedAt`, so a lapsed first buyer never releases a second buyer's claim.
- Timing: each Twilio call is capped at 10 s (http.ts), so the worst path (lookup + buy + record + attach) is about 40 s, well inside 2 min.
- A retry after "bought but not recorded" is handled:
  - the lookup finds the number;
  - `known` by `provider_ref` skips a second record;
  - attach is re-run.
- What reaches the browser: `{ numbers: [{ e164, place }], monthly_price }` and `{ e164 }`. No SID, token or account SID. Logs carry the
  client id and code only, and the integration test asserts no token and no typed number in the logs.

### Default-number migration
- New columns with checks.
- `phone_numbers_one_default`: a partial unique index, one default per client.
- The first-in trigger:
  - a row-level BEFORE trigger sees the earlier rows of the same multi-row insert;
  - it re-reads after the advisory lock under READ COMMITTED.
- The AFTER-delete trigger runs after the whole statement, so a Disconnect promotes no number.
- The backfill uses `distinct on` with `created_at, id` and is idempotent.
- Definer functions use `search_path = ''`. Grants are restated (revoke from public, anon, service_role; grant to authenticated). The private
  helpers are revoked from every API role.
- No function is re-created, so there are no overloads. `send_gate`, `call_record` and `health_check` are untouched.
- RLS is unchanged: authenticated has select only on phone_numbers (20261013022932:42-46), so `is_default` and `label` change only through the
  definer functions.

### Which number a send uses
- Before: `startCall` and the composer fell back to the lowest-sorting E.164 (`order("e164")`; composer.tsx:108 `numbers[0]`).
- After: they fall back to the default.
- Unchanged: the thread's last number, the contact's last texted number, and workflow texts (no From).

### Settings moved from Connections without loss
- Phone numbers selects the same nine call-setting columns plus hipaa, and renders the same `NumberCallSettings`. Connections keeps billing,
  the missed-call line and "Manage phone numbers".
- Find a number moved; it is not duplicated.

### Words per role (`missingWords`)
- Cell: the My calls link for everyone.
- Number: owners and admins get the Phone numbers link; staff get "Ask an owner…" with no link.
- The layout's `admin` (agency owner/admin, `canManageBilling(roles, agency_id)`) matches `requireClientAdmin` and `is_client_admin`.

### Consent
- `dialNumber` passes only phone and source.
- `call_start` writes calls and activities only.
- The only call-time consent insert (calls_outbound.sql, around line 262) is for an inbound missed call.
- So a dialer-made contact has no consent, and a call never records one. Matches EN349.

### Accessibility
- Popover with focus into the field (or into the panel when something is missing). Escape returns focus (e2e).
- Real keypad buttons with names ("1"…"0", "Plus", "Delete the last digit").
- The question takes focus on "Add and call".
- The no-phone Call is aria-disabled, with a tooltip and an `aria-describedby`.
- Call buttons are named "Call Ann (484) 555-0123" (label in name).
- Refusals use `role="alert"`; CallButton's missing words go in its `role="status"`.
- The 390 screenshots (dialer keypad, thread, numbers buy) show no sideways scroll, and the rows wrap.

## Findings

### Important

**I-1. The dialer accepts NANP numbers outside the US and Canada, including premium-rate numbers, while its words say "a US or Canada
number". Toll fraud.** `src/lib/calls/words.ts:46-52`
- `dialE164` accepts any `[2-9]XX [2-9]XXXXXX`. That includes:
  - 900 and 976 (premium rate);
  - the Caribbean and Pacific NANP countries, such as 809/829/849, 876, 284, 473, 649, 664, 268, 767, 869, 758, 784, 868, 721, 441, 345,
    242, 246, 671, 670, 684;
  - N11 "area codes" (211…911).
- Failure scenario: a staff member, or a stolen session, types (876) 555-0123 or (900) 555-0199.
  - "Add and call" makes the contact, and `call_start` dials it from the client's own Twilio, billed to the client.
  - Those are the classic one-ring and premium-rate toll-fraud destinations. The refusal words ("Enter a US or Canada number") tell the person
    this cannot happen.
- Fix:
  - refuse 900, 976, the N11 codes and the non-US/CA NANP area codes in `dialE164`, with one listed constant;
  - add unit cases (876, 809, 900, 911).
- The contact page's Call (any E.164, `call_start` has no destination rule) is older than this task. Carry, not this round: a destination rule
  in `call_start` (US/CA only unless the owner allows more). That needs a ruling.

### Minor

**m1. A buy that timed out while Twilio was still selling, then retried, is told "Twilio did not sell this number. Find another one."**
`src/lib/actions/connections.ts:796-803`
- Failure scenario:
  1. The buy POST passes the 10 s budget (reached, so BUY_UNSURE) and Twilio completes it a moment later.
  2. The owner presses Choose, then Yes again before the number is listed.
  3. The lookup finds nothing, so the code buys again. Twilio refuses: the number is now the account's (4xx), and the person reads "Find another
     one".
- Result: the first number is billed monthly but not recorded, and the owner is invited to buy a second.
- Fix: on a 4xx from `buyNumber`, call `ownedNumber` once more. If it is there, go on to record and attach it.
- Integration case: the mock answers the buy with a 4xx after a sale that was not seen.

**m2. A buy can take a number that was already in the account, ignores "elsewhere", and records it as bought in the app.**
`src/lib/actions/connections.ts:791, 817`
- The UI search never offers owned numbers. But a crafted `buyTwilioNumber({ e164: <a number already in the account, held by another
  Messaging Service or app> })`:
  - takes the `ownedNumber` path;
  - records it with `bought_in_app = true`;
  - skips the `NUMBER_WARNING`/elsewhere check that `attachTwilioNumbers` does;
  - ignores `attachNumber`'s `"elsewhere"`;
  - answers "It texts for this business now", which is false.
- Owner/admin and own account only, so not a cross-tenant issue.
- Fix:
  - treat `attachNumber(...) === "elsewhere"` as a refusal ("This number texts for another service in the Twilio account");
  - accept the `ownedNumber` path only when the claim's own earlier attempt could have bought it. Simplest: refuse when the found number
    already has an `sms_url`, `sms_application_sid` or another service.

**m3. The buy claim writes two audit rows with no actor per buy, and bumps `messaging_settings.updated_at`.**
`src/lib/actions/connections.ts:783, 826`
- `audit_settings` fires on every `messaging_settings` update that changes more than `updated_at`. Every buy logs
  `settings.messaging_settings.update` twice (claim, then release), from the service role.
- Failure scenario: an owner reading the audit trail sees two "messaging settings changed" entries by nobody around each purchase.
- Fix: either keep the claim out of the audit (e.g. a `private.number_buy_claims(client_id pk, claimed_at)` table, service role only), or
  accept it and say so (deviation 8).
- My preference is the small private table. No `audit_settings` re-create is needed.

**m4. Funding and credit-repair clients get a top-bar phone button whose words link to a page that says it is not for them.**
`src/app/(app)/clients/[clientId]/layout.tsx:26`, `src/lib/calls/words.ts:60`
- Status-only clients never have Twilio numbers, so `missing = "number"` on every page. Owners read "Connect a phone number in Settings, Phone
  numbers". That page is hidden in the menu and says "texts through GoHighLevel".
- R4b-1 had this gap on the contact page only. The top bar puts it on every page of those clients.
- Fix: pass `statusOnly` into `missingWords` and give words with no link, e.g. "Calls are not set up for this business."
  - Alternative: leave `TopBarDialer` out for `isStatusOnly(pack_key)`.
  - Either way, the thread and contact Call use the same words.

**m5. AddNumber loses focus, and its retry words do not match the buttons.** `src/components/phone-numbers.tsx:178, 190, 251`
- After "Yes, buy it", or after Cancel, `setChosen(null)` removes the focused button, so focus falls to `<body>`.
- BUY_UNSURE says "Press Buy again". There is no Buy button: the person must press Choose, then "Yes, buy it".
- Fix:
  - return focus to the chosen row's Choose button (or the status line);
  - change BUY_UNSURE to "…Choose the number and press Yes, buy it again…" (connections.ts:758).

**m6. Nothing is announced for dialer results or keypad entry.** `src/components/dialer.tsx:158, 169, 187`
- Search results ("No contact matches.", or N contacts) arrive with no live region.
- A keypad press changes the field while focus stays on the key, so the typed number and the "Call (484) 555-0123" button that appears are
  silent for screen-reader users.
- Fix: one polite live region, e.g. "3 contacts found" / "No contact matches" / "(484) 555-0123, ready to call".

**m7. The search does not ask for voice capability.** `src/lib/connectors/twilio/numbers.ts:109`
- The page sells numbers this business "texts and calls from", but the search sends only `SmsEnabled=true`.
- Fix: add `VoiceEnabled: "true"`, and assert it on the mock request.

**m8. A double "Add and call" can make two contacts with the same phone.** `src/lib/actions/calls.ts` (`dialNumber`)
- No unique phone, and two concurrent `create: true` calls both miss `find()`. The report flags this.
- Accept for now (aria-disabled plus the client re-render).
- If wanted: `pg_advisory_xact_lock` per client+phone in a tiny definer function. Not needed this round.

### Nits
- n1. `phone_numbers_default.sql:89`: the comment says "locked", but `phone_number_reached` takes no row lock. `phone_number_default_set` takes
  the advisory lock after it, which is fine. Fix the comment.
- n2. A label of only tabs or newlines passes the column check: `btrim` trims spaces only. Zod trims first, so only a direct RPC can store one.
  `btrim(p_label, E' \t\r\n')` if you touch it.
- n3. EN344's words say "a green phone button". The built one is a ghost button ("Call" from 1024 px). The brief said to use our own design.
  Flag it for Renan; it is a design choice, not a defect.
- n4. `TopBarDialer`'s `useSyncExternalStore` has a no-op subscribe. If the top bar's slot node were ever re-mounted without this component
  re-rendering, the button would vanish. Today the slot is static JSX in a persistent layout, so no action.

## Deviations (rulings)
1. e2e written after the UI: **accepted.** pgTAP, unit and integration were seen red first, and the e2e found three real faults.
2. A bought number's voice address is left until Take calls here: **accepted.** It is identical to `attachTwilioNumbers`, which is what
   "exactly as connected numbers are" means. The success words say to turn it on.
3. Keypad has + instead of * and #: **accepted.**
4. Label and default actions take only the number id: **accepted.** The definer resolves the client, and PN001 is uniform.
5. Names only on the Phone numbers page: **accepted**, as a carry (EN349's last proposal).
6. Local numbers only: **accepted.**
7. No plan gate: **accepted.** `callReadiness` has none to show.
8. The claim is a column: **accepted with m3.**
9. `noSidewaysScroll` polls: **accepted.**

## Concerns (rulings)
- **Backfill oldest vs lowest-sorting: accepted as briefed.**
  - What changes: only clients with two or more numbers whose oldest is not the lowest-sorting one, and only for a new conversation's starting
    number and a call to a never-texted contact.
  - What does not: every thread, last-texted pick and workflow text.
  - Keep the go-live count. If staging shows such clients, the owner can press Make default.
- **Funding and credit-repair words: m4.**
- **Double Add and call: m8.** Accepted.
- **aria-disabled no-phone Call: accepted.** It keeps the tooltip reachable by keyboard and is described.

## EN349 proposals
- Default as the fallback for calls and new conversations; workflow texts keep the Messaging Service pick: **agree.**
- The buy is once-only through the 2 min claim plus an account lookup: **agree, with m1 and m2.** Twilio cannot sell the same E.164 twice, so
  the real risk is a bought number that is not recorded, not a double purchase.
- Phone numbers hidden for funding and credit repair: **agree,** plus m4.
- Every Call shows and says what is missing; Call back stays hidden: **agree.**
- A dialer contact has source Dialer, no name and no consent: **agree** (verified above).
- Names in the composer's From and the dialer later: **agree,** as a carry.

## Fix round 1 (before merge)
1. **I-1:** `dialE164` refuses 900/976, N11 and the non-US/CA NANP area codes (one constant), with unit cases. Open a carry and a ruling for
   a destination rule in `call_start`.
2. **m1:** on a 4xx from the buy, re-check `ownedNumber` and record the number if found. Integration case.
3. **m2:** refuse when `attachNumber` returns `"elsewhere"`, and refuse an owned number already held by another service or SMS URL.
   Integration case.
4. **m4:** status-only words with no link, or no top-bar button, for funding and credit repair. Unit case in `dial.test.ts`.
5. **m5:** AddNumber focus after buy and Cancel; the BUY_UNSURE words.
6. **m6:** a polite live region in the dialer for results and the keypad number.
7. **m7:** `VoiceEnabled=true` in the search, asserted on the mock.
8. **m3:** move the claim to a private table (preferred), or record the accepted audit noise as a ruling.
9. **n1, n2:** optional, while in the migration (still unpushed, so it can be edited in place).

Then focused runs under the lock: `dial.test.ts`, `phone-numbers.test.ts`, `phone_numbers_default.test.sql` and `calls-dialer.spec.ts`. Then
a scoped re-review.
