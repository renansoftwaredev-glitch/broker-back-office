# Task R4b-4 report: calling where people expect it (lane 1), Rulings EN344, EN345

**Status:** DONE_WITH_CONCERNS (all three items built and tested; the full gate passed except the two known engine-window integration
tests (C167) and one e2e expectation this task changed, fixed and green alone; concerns below)

Base 867da391. Branch feat/automation-engine, not pushed.

## Commits

- 9a08e2bd feat(phone-numbers): name, type when known, the one default number (first in, oldest left, backfill); two definer functions
- 7c42d6bc feat(calls): dialNumber (find the contact or make one with source Dialer after a yes); the default as the fallback number; search by area code or city and state; the buy at most once
- e0f635de feat(calls): the top bar's phone button and Make a call; Call <first name> in every thread header; Settings, Phone numbers
- 36f8e7b2 test(calls): e2e (calls-dialer.spec.ts) and the specs moved to Phone numbers; dialer focus and wrap fixes found by them
- 3525ef28 test(calls): PN001 listed as a CODE_MESSAGES refusal (describe.test); callContact type
- 9a7f2d3e test(contacts): the contact header's first button is Call now

## Per item

### 1. The top bar's phone button (EN344)
- `src/components/dialer.tsx` (new). The client's layout renders `TopBarDialer` inside its `PhoneProvider` and portals it into a slot in
  `top-bar.tsx` (`[data-slot="top-bar-phone"]`), so calls from it run in the same provider as every Call button. It shows on client pages
  only, at every width ("Call" in words from 1024 px; an icon button named "Make a call" below).
- Make a call (base-ui Popover): focus goes to the field on open; Escape closes it and focus returns to the button (e2e).
- One field, "Search contacts or type a number". From 2 characters it searches with `searchContacts` (the member's own session; names,
  emails and 3 or more phone digits), 5 results [A], 250 ms after the last key [A]; each result has its own Call (the same `CallButton`).
- Keypad: real buttons 1 to 9, Plus, 0 and "Delete the last digit". The keyboard works too. When the text is a US/Canada number
  (`dialE164`), a "Call (484) 555-0123" button shows. It calls `dialNumber`: it finds the client's oldest contact with that E.164 phone, or
  answers "ask". The panel then asks "Add (484) 555-0123 as a new contact and call?" (focus on its yes). The yes makes the contact through
  `createContact` (source "Dialer", no name; custom field rules apply) and the call starts as a Call press (`CallButton start`: My phone,
  This browser or Both). `call_start` is unchanged and still takes only a contact id.
- Not set up: the panel says `missingWords` (below) with its link. Owners and admins get "Connect a phone number in Settings, Phone
  numbers"; staff get "Ask an owner to connect a phone number."; a missing cell gets "Add your cell in Settings, My calls".

### 2. Call in every thread header (EN344)
- `thread.tsx`: "Call <first name>" sits beside Star, Mark unread and Archive. The words are for screen readers only below 768 px.
- It is always shown when the contact has a phone. When calling is not ready, pressing it shows the missing words and link in its status line.
- A contact with no phone gets `NoPhoneCall`: aria-disabled, with "No phone number on this contact" as its tooltip and its accessible
  description.
- `CallButton` (contact page, deal page, thread) now always renders the button. The inline "To call…" words before a press are gone; all
  Call buttons and the dialer share `missingWords`. "Call back" on a call entry is still hidden when not ready (unchanged).

### 3. Settings > Phone numbers (EN345)
- Migration `20261019192940_phone_numbers_default.sql`:
  - New columns:
    - `label`: trimmed, 1 to 60 characters, or null.
    - `number_type`: local, toll_free, mobile or null.
    - `is_default`: not null, default false.
  - `phone_numbers_one_default`: a partial unique index, one default per client.
  - Default triggers:
    - Before insert: the first number of a client becomes its default.
    - After delete: when the default is deleted, the oldest number left takes over. A Disconnect deletes every number, so nothing is promoted.
    - Both take an advisory lock per client.
  - `private.phone_numbers_default_backfill()` runs once: each client's oldest number becomes its default.
  - `messaging_settings.number_buy_claimed_at` holds the buy claim.
  - `public.phone_number_label_set` and `public.phone_number_default_set`:
    - security definer, owner/admin only (CR007);
    - one refusal, PN001, for a missing id, another client's number, or no MFA;
    - authenticated only.
  - RLS unchanged: members read; there are no write grants.
  - No function re-created; send_gate, call_record and health_check are untouched.
- The page (`settings/phone-numbers`, `components/phone-numbers.tsx`):
  - One row per number, the default first. Each row shows its name, the number, the type when stored (no Twilio call on load), Default,
    and whether it takes calls.
  - The row menu (owners and admins) has Rename (inline form, 60 characters, focus back to the menu) and Make default.
  - "Call settings" opens the number's existing `NumberCallSettings` under its row, moved from the Connections Twilio row. Staff still
    read the one sentence.
  - The Connections Twilio row keeps the billing and missed-call lines and links "Manage phone numbers". Its old Find a number is removed
    (it moved here). No setting is duplicated.
- Add a number (owners and admins, Twilio connected):
  - `findTwilioNumbers` searches by area code, or city and state, with `InLocality`/`InRegion`. It lists up to 10 [A] local numbers that
    need no address, with their place and Twilio's monthly price.
  - Choose leads to "Buy (484) 555-0123 for $1.15 a month on your Twilio account?" (focus on "Yes, buy it").
  - `buyTwilioNumber` (the existing path, extended) reads the price again, then takes the client's buy claim. A second buyer is told to
    wait; a claim lapses after 2 min [A]. It then asks the account for that number first (`IncomingPhoneNumbers?PhoneNumber=`), so a
    double press or a retry after a lost answer records the number Twilio already sold instead of buying another.
  - Then it records the number (`twilio_number_bought`, audited), sets `number_type = 'local'`, attaches it to the client's Messaging
    Service as connected numbers are, and releases the claim.
- The default as the fallback:
  - `startCall` picks the number the contact last texted with, else the default, else the first (`pickNumber`).
  - The composer starts from the thread's last number, else the default.
  - Workflow texts are unchanged: no From, so the Messaging Service picks.
- Settings menu: Phone numbers comes after Connections. It is hidden for funding and credit repair (`notPacks`), as their Twilio card is.
  For them the page itself says they text through GoHighLevel.
- Words: CL004 now points to Settings, Phone numbers. PN001 reads "This number was not found. Refresh the page."

## Tests (new ones seen failing first, except the e2e: see Deviations)

- pgTAP `phone_numbers_default.test.sql`, 47 tests:
  - columns, checks and the index;
  - first in is the default; never two defaults;
  - label rules; the label and default functions: owner, staff CR007, another client, missing id and aal1 all PN001;
  - the default deleted, and every number deleted;
  - the backfill, run twice;
  - RLS unchanged and the grants.
- Unit `tests/unit/calls/dial.test.ts`: US formats and +1; letters, length, other countries and bad area codes refused; spoken form;
  `missingWords` per case; `pickNumber`.
- Updated unit tests:
  - `nav.test.ts`: the new slug, and hidden for the funding and credit-repair packs.
  - `twilio-card.test.ts`: the call settings are rendered through `NumberCallSettings`; the card links to the numbers.
  - `describe.test.ts`: PN001.
- Integration `tests/integration/phone-numbers.test.ts`, 8 tests against the Twilio mock:
  - a typed number of a contact makes no new row, and `call_start` gets that contact's id;
  - a new number asks, then makes the contact with source Dialer (a second yes finds it) and calls with its id; another client's same
    number is not used;
  - refusals: letters, another country, no reach;
  - the default pick, and moving the default; label and default for owner, staff and another client;
  - the search by area code and by city/state; staff are refused;
  - two concurrent buys make one purchase, recorded once (local, default, on the service); a third press buys nothing;
  - a lost answer, then a retry, records the number with no second purchase; a stale claim lapses; a held claim is refused;
  - staff cannot buy.
  - The mock gained `InLocality`/`InRegion`, the `PhoneNumber` filter and request queries.
  - `connectors-twilio.test.ts` was updated for `findTwilioNumbers` and the new lost-answer words.
- e2e `tests/e2e/calls-dialer.spec.ts`, 4 tests (SDK stand-in as R4b-2):
  - keyboard open, focus in, Escape back; search and Call in this browser (the call is Ann's id);
  - a typed contact number calls her with no new contact; the keypad and keyboard type a new number, the ask, Add and call, the contact
    is made with source Dialer, and My phone calls;
  - the thread header on a ready client, on a not-ready client (words and link, and the top bar panel the same), and with no phone
    (disabled, description, tooltip, still named at 390);
  - Phone numbers: rename from the row menu (focus back), search, Twilio's price, Choose, the question, buy, then Make default.
  - axe at each step; no sideways scroll at 390.
- Updated e2e specs:
  - `calls.spec.ts`: call settings on Phone numbers.
  - `twilio.spec.ts`: the buy moved, so the card links.
  - `calls-out.spec.ts`: Call says what is missing on press; the header button is "Call Ann".
  - `navigation.spec.ts`: the new slug; Call is the first header button.
  - `agency-os.spec.ts`: 12 settings links for staff.
  - `clients-contacts.spec.ts`: Call is the first header button.

## Gate (under the lock, exclusive create, EN337; checked before each step; held 20:45:05Z to 22:12Z)

Lane 2 (C166) held the lock first; I waited for it.

Focused runs under the lock first:
- `calls-dialer.spec.ts`:
  - first runs failed on test code: the caret position after keypad clicks, and the tooltip locator;
  - and on three real findings, fixed in 36f8e7b2: focus lost when the focused Call button was removed for the question; rows that did
    not wrap at 390; a pressed Choose button that changed colour while axe read it;
  - then 4/4.
- Adapted specs: 22 passed, 3 failed (my own expectations), 7 did not run. After the fixes, `calls`, `twilio` and `navigation` passed 20/20.

| Step | Result |
|---|---|
| `supabase db reset`, `seed:packs` (13 packs), `demo:seed` | OK |
| `npm run test:db` | **6921 tests / 143 files, PASS** |
| unit (`npm test`) | first run **1 failed / 5750** (`describe.test.ts`: PN001 had no line; fixed 3525ef28); rerun **5750 / 255 files passed** |
| `npm run test:int` | **805 passed, 2 failed / 807 (80 files)**. The two are `engine-window.test.ts` (2026-10-19 14:00 UTC hard-coded as the future; known, C167, fails on base feat too) |
| typecheck | first run 1 error (`tests/e2e/users.ts` `callContact` can be null; fixed 3525ef28); rerun **0 errors** |
| lint | **0 errors**, 2 warnings, both in older ledger mock files |
| build | first run failed on the same type error; rerun **compiled** |
| `gen:types` | **no diff** |
| full e2e | **425 passed, 1 failed (426)** in 37.5 min |
| `demo:reset` | done, after the full e2e and again after the single-file rerun |

**The e2e failure:**
- `clients-contacts.spec.ts:207` expected "Send a message" as the contact header's first button. This task made Call always show, so Call
  is first now.
- Fixed in 9a7f2d3e. The file run alone under the lock: **7/7 passed**.
- `signing-fields.spec.ts` (C168) passed in this run.
- No load failure was seen.

## Mocks and screenshots
- Mocks: `LEDGER/design/mock-src/r4b4-calling.mjs` and `r4b4-render.mjs`; PNGs in `LEDGER/design/mocks/r4b-4/`:
  - `mock-r4b4-dialer-{1440,phone-390}.png`: the open panel (search, keypad), every panel state and the thread headers.
  - `mock-r4b4-numbers-{1440,phone-390}.png`: rows, row menu, call settings, Add a number with the price question.
  - No sideways scroll.
- Built: `LEDGER/design/built/r4b-4/r4b-4-{dialer-search,dialer-keypad,dialer-ask,dialer-not-set-up,thread-call,thread-not-set-up,thread-no-phone,numbers-rows,numbers-buy,numbers-menu}-{1440,390}.png`.
  - Taken from the temporary `LEDGER/design/mock-src/shots-r4b4.spec.ts.txt` (copied into tests/e2e for the run, then removed; never staged).
  - They match the mocks. The differences: the "Calls go from …" line in the mock's search state is not built, and the Default chip and
    call facts sit on one line.
- The impeccable detector over the three new and changed UI files found nothing.

## Deviations
1. **The e2e tests were written after the UI.** pgTAP, unit and integration were seen failing first. The e2e spec was written after the
   components, so its first runs were not a red for missing features; they did fail and find three real UI faults.
2. **A bought number's addresses** are set "as numbers connected today": it joins the client's Messaging Service (texts). Its voice address
   is left until Take calls here is switched on, because `attachTwilioNumbers` does not set voice either. The page and the success words say
   to turn on Take calls here.
3. **The keypad** has Plus instead of * and #. Those cannot be part of a number to call; the in-call keypad (DTMF) is unchanged.
4. **`setNumberLabel` and `makeNumberDefault` take only the number's id.** The definer function finds the client and checks reach and role,
   so a client id added nothing.
5. **The number name shows only on Settings, Phone numbers.** It is not used in the composer's From or in the dialer (that would change the
   composer's numbers prop and its tests). Proposal below.
6. **The search covers local numbers only**, as the existing find did. Toll-free buying is not offered. "Toll-free" shows only for a stored
   type, and today only buys store one (local).
7. **"A plan without calls" is not built.** No plan gates calls today (`callReadiness` has no plan check), so nothing to show.
8. **The buy claim is a column, not a table.** It is `messaging_settings.number_buy_claimed_at`, written by the service role after the
   owner/admin check, so there are no new tables or grants.
9. **`noSidewaysScroll` in the new spec polls** (`expect.poll`). An open panel is placed again a frame after the viewport changes.

## Concerns
- **The backfill picks the oldest number, as briefed.** Before, the fallback was the lowest-sorting E.164 (`order("e164")`).
  - For a client with two or more numbers whose oldest is not its lowest-sorting, a call to a contact who never texted, and a conversation
    that never texted, now start from the oldest number.
  - Every send that already had a number is unchanged: the thread's last number, the contact's last texted number, and workflow texts
    through the Messaging Service.
  - Staging should be checked before go-live with a count of clients with more than one number.
- **Funding and credit repair:** their Call words say "Connect a phone number in Settings, Phone numbers", and that page is hidden for those
  packs. It says why if opened by address. This is the same gap R4b-1 had with Connections; not widened.
- **A double press of "Add and call"** while the first is still answering could make two contacts with the number. The button is
  aria-disabled while busy, and `dialNumber` finds an existing one on a later press, but there is no database uniqueness on contact phones.
- **The disabled no-phone Call uses aria-disabled** so its tooltip works on focus and hover. A click does nothing.

## Ruling proposals (unnumbered)
- **The default number is the fallback for calls and new conversations; workflow texts keep the Messaging Service's pick.** Why: the brief
  says no existing send changes. Cost: workflow texts may come from a non-default number.
- **The buy is at most once through a 2 min [A] client claim plus an account lookup before buying.** Why: Twilio's buy takes no
  idempotency key. Cost: one extra Twilio GET per buy, and a second buyer within 2 min is told to wait.
- **Phone numbers is hidden for funding and credit repair.** Why: they text through GoHighLevel only, as with their Twilio card. Cost: none.
- **Every Call button always shows; pressing it says what is missing.** Call back on a call entry stays hidden when not ready, so the thread
  does not repeat the words per call. Cost: one press to learn what is missing.
- **A contact made from the dialer has source Dialer and no name. No consent is recorded:** a call is not consent. Cost: the person adds the
  name after the call.
- **Show the number's name in the composer's From and the dialer later (a small task).** Cost: composer prop change.

## Go-live checks (real Twilio)
- **The search:** `AvailablePhoneNumbers/US/Local.json` with `AreaCode`, and with `InLocality` and `InRegion` (a city whose name has a
  space). `locality` and `region` come back; `ExcludeAllAddressRequired` filters as expected.
- **The lookup:** `IncomingPhoneNumbers.json?PhoneNumber=+1…` returns only that number.
- **The buy on a real account:** "Yes, buy it" buys one number. A second press at once is told to wait; a press after that buys nothing and
  records nothing twice. The number is on the client's Messaging Service and texts.
- **The price:** the Pricing API's local `current_price` is the one in the question.
- **The backfill on staging:** each client with numbers has exactly one default.
- **After the push:** `select client_id from phone_numbers group by client_id having count(*) filter (where is_default) <> 1;` returns
  "Success. No rows returned".
