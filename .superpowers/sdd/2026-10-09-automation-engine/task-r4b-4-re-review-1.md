# Task R4b-4 re-review 1: fix round 1 (d864ab54, 1ecfcaea, 411a959a on 9a7f2d3e), Rulings EN350 to EN353

**Verdict: Needs fixes.** One new Important finding: EN350's destination rule can still be bypassed on two legs that `call_start`'s CL010 does
not cover. Every finding from the first review is closed.

## Runs (lock free; checked before each run, never created)

| Run | Result |
|---|---|
| unit `dial.test.ts`, `contrast.test.ts` | 130/130 |
| pgTAP `call_destinations`, `phone_numbers_default`, `calls_outbound` (lane 1 database, 55322) | 162/162 PASS |
| integration `phone-numbers.test.ts` | 11/11 |
| probe (one transaction, rolled back, lane 1 database) | the results under I-2 below |

## I-1 (EN350, EN353): what holds

### `call_start`
- Re-created with `create or replace` from its newest body (20261018012623).
- I compared the two bodies line by line, with "create" read as "create or replace". The only difference is the four added CL010 lines. There
  is one `call_start` (pgTAP checks `pg_proc`). The grants are restated (revoke from public and anon; grant to authenticated).
- The CL010 check comes after CL001, CL008 and CL003, and before anything is written. `startCall` calls `call_start` before
  `ringAgent` / the Twilio call, and every Call goes through `startCall`: thread, contact, deal, Call back and dialer (CallButton → startCall).
  So nothing reaches Twilio for a refused contact **at start** (but see I-2).

### `private.call_destination_refused`
- Immutable, `search_path = ''`, and revoked from every API role.
- It refuses null, anything that is not `+1NXXNXXXXXX` (so every number outside +1 is refused), the listed area codes, and the exchange 976.

### SQL list and TypeScript list
- I compared them by eye: 38 codes in each, the same codes.
- `dial.test.ts` reads the migration's array and asserts it equals `REFUSED_AREA_CODES`.
- The exchange rule is the same in both: `substr(e164, 6, 3) = '976'` in SQL, `e164.slice(5, 8)` in TypeScript.

### Territories (EN353)
- 787/939, 340, 671, 670 and 684 are out of both copies. pgTAP has 787 and 671 ring.
- Still refused, the foreign NANP countries: 242, 246, 264, 268, 284, 345, 441, 473, 649, 658/876, 664, 721, 758, 767, 784, 809/829/849, 868
  and 869. That is the complete current list of non-US NANP members other than Canada.
- Toll-free is allowed (EN353).

### The 976 rule
- Area code 976 is refused.
- The 976 exchange inside any area code is refused (pgTAP covers (312) 976-5011, unit covers (312) 976-xxxx).

### Other details
- The dialer refuses through `callableE164` with the same words.
- CL010 is in CODE_MESSAGES and listed in describe.test.
- `calls_outbound`'s UK case now expects CL010, which is correct under EN350.

## First-review findings: closed

| Item | How it closes the scenario |
|---|---|
| m1 | A 4xx (not 401) from the buy calls `ownedNumber` again. If the number is there and set up for nothing else, the flow goes on to attach and record it. The integration test: a 400 after a sale that was not seen records the number, with one purchase. |
| m2 | An owned number with an `sms_url` or `sms_application_sid` is refused with OWNED_ELSEWHERE. `attachNumber`'s `"elsewhere"` is a refusal, and nothing is recorded. Integration covers both. The attach now comes before the record. Accepted: a failed attach leaves a bought but unrecorded number, but the words say to retry, and the account lookup then records it. |
| m3 (EN352) | The claim moved to `private.number_buy_claims`: RLS on, and all access revoked from public, anon, authenticated and service_role. Its two definer functions (`search_path = ''`) are for the service role only, and their grants are restated. `number_buy_claim` is an upsert that updates only when the old claim has lapsed and returns null otherwise; a concurrent second insert waits on the primary key and gets null. `number_buy_release` deletes only that client's row with that exact time. No audit trigger is on the table, and pgTAP and integration both assert no `messaging_settings` audit row. The `messaging_settings` column is gone and the types are regenerated. |
| m4 | `callReadiness` returns `missing: "pack"` for funding and credit repair, after the demo branch, so EN283 is kept. `missingWords` then says "Calls are not set up for this business." with no link. The layout leaves out the top-bar button for those clients. The thread, contact and deal Call show the same words. |
| m5 | Cancel and a refused buy return focus to that number's Choose (`data-number`). A successful buy moves focus to the status line (`tabIndex=-1`). BUY_UNSURE and the attach-failure words name "Choose" and "Yes, buy it". |
| m6 | One sr-only `role="status"` says "(484) 555-0123, ready to call." and "N contacts found." / "No contact matches." The e2e asserts both. |
| m7 | The search sends `VoiceEnabled=true`, asserted on the mock request. |
| n1, n2 | The comment is fixed. `btrim(…, E' \t\r\n')` is used in the check and in `phone_number_label_set`, with pgTAP cases. |

## EN351: the green button
- Light theme: `--success` is oklch(0.47 0.105 158) with `--primary-foreground` near-white. Dark theme: oklch(0.78 0.12 158) with dark ink.
- `contrast.test.ts` now checks two pairs in both themes:
  - `primary-foreground` on `success`, as text (4.5:1);
  - `success` on `card`, as a UI element (3:1).
- The run passed. The report gives 6.20:1 light, 9.41:1 dark, and 6.47:1 for the edge.
- Hover and open use `success/90` over the bar. That is a 10% shift that keeps well above 4.5:1.
- The focus ring comes from `buttonVariants`. `cn` merges the classes, so the default variant's colours do not fight the green.

## New finding

### Important

**I-2. EN350 can be bypassed: Twilio dials two numbers that CL010 never checks.**

**(a) The contact's number is read again at connect time.**
- Where: `public.call_connect` (20261017212339_calls_outbound.sql:167-191). It returns `'to', k.phone` from the contact row when the person
  presses 1, or when the browser leg connects. That is up to 45 s after `call_start` checked it, and it does not check it again.
- Failure scenario:
  1. A member presses Call on a US contact. CL010 passes.
  2. While their cell rings, in another tab they edit the contact's phone to +1 876 555 0111. `updateContact` takes any E.164.
  3. They press 1. `voice/out` dials the Jamaican number from the client's Twilio.
- Probe (rolled back): a `ringing_agent` call whose contact's phone was then changed to `+18765550111`. `call_connect` returned
  `dialed = +18765550111`.

**(b) The member's own cell leg.**
- Where:
  - `cellE164` (src/lib/calls/words.ts:40-42), used by `saveMyCalls`;
  - the `user_call_settings.cell_e164` check (20261017212339:39), which accepts any `+1NXXNXXXXXX`;
  - `call_start`, which returns that cell;
  - `startCall` → `ringAgent`, which makes Twilio ring it first.
- Failure scenario: a member saves "My cell" as (900) 555-0190 or (876) 555-0190. Every Call they press, on any client, first makes the
  client's Twilio dial that premium or foreign number. The contact can be a normal US number, so CL010 passes.
- Probe (rolled back): inserting `cell_e164 = '+19005550190'` was accepted.
- (b) is older than this task (R4b-1), but EN350 says calls go only to US and Canada geographic numbers, and this leg is a call Twilio places.

**Fix.** Small; both use the list that is already there.
1. Re-create `call_connect` from its newest body (20261017212339; check that no later body exists) and add
   `and not private.call_destination_refused(k.phone)` to its WHERE clause.
   - It then returns null, and the route already answers 404 and never dials.
   - Restate its grants (service_role only).
   - Alternative: store the checked E.164 on the call at `call_start` and dial that. That is more change than needed.
2. In `call_start`'s `p_way = 'phone'` branch, refuse a refused `v_cell`, for example with CL011: "Your cell must be a US or Canada number.
   Change it in Settings, My calls."
3. Make `cellE164` use `callableE164`, so My calls refuses such a cell when it is saved.
   - Leave the table's check constraint alone. Existing rows would block it, and the `call_start` check covers them.
4. Tests:
   - pgTAP: `call_connect` returns null after the contact's phone becomes 876; `call_start` with a 900 cell gives CL011 and writes nothing.
   - unit: `cellE164` refuses 900, 876 and the 976 exchange.
   - The same migration file `20261019221923_call_destinations.sql` can take both (unpushed, so it can be edited in place).

### Nits (no action this round; for the go-live check and C169)
- n3. Not refused, and the ruling does not cover them: the other 5XX personal-communications codes (521-529, 532, 535, 538, 542-547, 549-556,
  558, 569, 578, 589…), 456 (international inbound), 600/622 (Canadian non-geographic) and 710 (US government). Check them against NANPA when
  the list is compared at go-live, and decide then.
- n4. Inbound call forwarding (`phone_numbers.forward_to`, 20261013131014:64) takes any E.164 in any country. It is owner/admin-set and only
  rings when someone calls in, so the risk is low. Put it under C169 (the per-client international switch) so one rule covers every leg.
- n5. The m2 check relies on a freshly API-bought number having an empty SmsUrl. Keep it on the report's go-live list.

## Fix round 2
1. I-2 (a): `call_connect` refuses a refused destination, re-created from its newest body with its grants restated. pgTAP case.
2. I-2 (b): `call_start` refuses a refused cell (CL011, with CODE_MESSAGES and describe.test lines); `cellE164` uses `callableE164`. pgTAP and
   unit cases.
3. Then the focused runs under the lock (the pgTAP files `call_destinations` and `calls_outbound`; unit `dial.test.ts` and `describe`;
   integration `calls-outbound` and `phone-numbers`), and a scoped re-review 2 of those two points only.
