# Task R4b-4 fix round 1 report (I-1, m1 to m7, n1, n2; Rulings EN350, EN351, EN352)

**Status:** DONE. Every finding in the controller's list is fixed. The new tests were seen failing on the old code first, then passing. Not
pushed, not rebased.

## Commits
- d864ab54 fix(calls): fix round 1 (I-1, EN350; m1, m2, m3, m7, n1, n2): one refused-destination list in the dialer and call_start (CL010);
  a refused buy looks again; numbers held for something else are refused; the buy claim moves to a private table (EN352); the search asks for voice
- 1ecfcaea fix(calls): fix round 1 (m4, m5, m6, EN351): no phone button for funding and credit repair; AddNumber focus; the dialer's live
  region; the green phone button

## Per item

### 1. I-1 (Ruling EN350): calls go only to US and Canada geographic numbers
- **The list.** `REFUSED_AREA_CODES` and `REFUSED_EXCHANGES` live in `src/lib/calls/words.ts`. `callableE164` uses them, and so does
  `dialE164`. The list:
  - premium: 900 and 976;
  - N11: 211 to 911;
  - the NANP's Caribbean and Atlantic countries: 242 246 264 268 284 345 441 473 649 658 664 721 758 767 784 809 829 849 868 869 876;
  - the US territories: 340 670 671 684 787 939;
  - non-geographic: 500 533 544 566 577 588 700;
  - the exchange 976 inside any area code.
- **Date checked:** 2026-10-19. `nationalnanpa.com` did not resolve from this machine (DNS failure), so the Caribbean list comes from
  Wikipedia's "Area codes in the Caribbean", the Dominican Republic and Jamaica pages, and a VOSS dial-plan reference, which agree.
  **Go-live check:** compare against NANPA once.
- **Migration:** a NEW migration, `20261019221923_call_destinations.sql`, made with `npx supabase migration new`. The R4b-4 migration
  never held `call_start`, so a new file is clearer.
  - `private.call_destination_refused(text)`: immutable, revoked from every API role. It refuses null, anything outside `+1NXXNXXXXXX`
    (so non-NANP numbers too), the list, and the exchange 976.
  - `call_start` is re-created from its NEWEST body (20261018012623, the only other is 20261017212339) with `create or replace` and the
    same signature, so there is no overload. Its grants are restated as in that body.
  - The one added check comes right after CL003: `CL010`. The words: "This contact's number is outside the US and Canada, so it cannot be
    called from here."
  - `describe.test.ts` lists CL010 as a refusal that is never a run's reason.
- **The two copies match:** `dial.test.ts` reads the migration's array and compares it with the TS constant, and checks the 976 exchange rule.
- **Tests:**
  - unit `dial.test.ts`: the list; the dialer refuses 876, 809, 900, 976, 911, 500, 787, 671 and (312) 976-xxxx, and takes 312 and 416;
    the SQL copy matches.
  - pgTAP `call_destinations.test.sql`, 14 tests: CL010 for 876, 809, 900, the 976 exchange, 911, 500, 787, 671 and a UK number;
    nothing written; a US and a Toronto number ring; grants; one `call_start`.
  - integration: the dialer refuses (876), (900), (911) and (787); `startCall` to an 876 contact answers CL010's words and places no call.
- **An existing test changed:** `calls_outbound.test.sql`'s UK contact (fix round 2, N-9: a zone that cannot be told, ZN001) is now
  refused with CL010 instead of ringing, because EN350 refuses numbers outside the US and Canada.

### 2. m1: a buy refused with a 4xx
`buyTwilioNumber` calls `ownedNumber` again on a 4xx (except 401). If the number is there and set up for nothing else, it records it;
otherwise it says "Find another one". The mock gained `sold` on a buy answer. Integration case: a 400 after a sale that was not seen
records the number with one purchase.

### 3. m2: a number the account already holds
The account's number is taken as this buy's own only when it has no SMS address or SMS app. The number is now added to the Messaging
Service before it is recorded, and `attachNumber`'s "elsewhere" is a refusal. Either way, nothing is recorded and the words are: "This
number is already in the Twilio account and set up for something else. Use it from Settings, Connections, which says what that changes."
Integration case: a number with its own SMS URL, and one on another service, are both refused, with nothing bought or recorded.

### 4. m3 (Ruling EN352): the buy claim in a private table
- Edited in place in the unpushed R4b-4 migration:
  - `messaging_settings.number_buy_claimed_at` is gone.
  - `private.number_buy_claims` (client_id primary key, claimed_at) is new, with RLS on and all access revoked.
- `public.number_buy_claim(p_client_id)` returns the claim's time, or null while another buy holds it. A claim older than 2 min [A] lapses.
- `public.number_buy_release(p_client_id, p_claimed_at)` releases only that claim.
- Both are definer functions for the service role only, called through `scopedDb.rpc`.
- Tests:
  - pgTAP (12 new): the column is gone, the table exists, claim, hold, another client, a release with the wrong time, its own release,
    lapse, no audit row, grants.
  - integration: no `settings.messaging_settings.update` audit row after a buy; stale and held claims are set through `superuserExec`.

### 5. m4: status-only clients
- `callReadiness` returns `missing: "pack"` for funding and credit repair (a demo agency's stay as before, EN283).
- `missingWords` says "Calls are not set up for this business." with no link.
- The client layout leaves the top-bar phone button out for `isStatusOnly(pack_key)`.
- Tests: unit (`dial.test.ts`), and e2e: a funding client's page has no "Make a call".

### 6. m5: AddNumber focus and words
- Cancel, or a refused buy, gives focus back to that number's Choose.
- A successful buy focuses the status line ("Bought …", `tabIndex=-1`).
- BUY_UNSURE now reads "…Choose the number and press Yes, buy it again…". The attach-failure words name the same buttons.
- e2e asserts both focus moves.

### 7. m6: the dialer's live region
One polite `role="status"` (sr-only) says "(484) 555-0123, ready to call." and "N contacts found." or "No contact matches.". e2e asserts
both texts.

### 8. m7: voice-capable numbers
The search sends `VoiceEnabled=true`, asserted on the mock request with `SmsEnabled`.

### 9. n1, n2: edited in place
- n1: the `phone_number_reached` comment no longer says "locked"; it says the advisory lock is taken after.
- n2: `btrim(…, E' \t\r\n')` in the column check and in `phone_number_label_set`.
- pgTAP: a label ending in a tab is refused, and a blank of spaces, a tab and a new line clears the name.

### 10. Ruling EN351: the green phone button
- The button uses `bg-success` with `text-primary-foreground`; hover and open use `success/90`. Classes are merged with `cn` so the
  default variant's colours do not fight it.
- Contrast:
  - light: 6.20:1 (near-white on green);
  - dark: 9.41:1 (dark ink on light green);
  - the button's edge on the bar: 6.47:1.
- `contrast.test.ts` gained `["primary-foreground", "success", TEXT]` and `["success", "card", UI]`, checked in both themes.
- Screenshot: `LEDGER/design/built/r4b-4/r4b-4-dialer-*-{1440,390}.png`, re-shot.

## Tests: red first, then green (all under `Worktrees\e2e.lock`, exclusive create, re-checked before each run; held 22:22:16Z to about 23:20Z)

**Red, on the old code.** The implementation was set aside as a patch, and the new migration file was moved out.

| Run | Result |
|---|---|
| unit (`dial.test.ts`, `contrast.test.ts`) | 4 failed / 130. The 2 contrast pairs passed on the old code (they check tokens only) |
| pgTAP `phone_numbers_default` | 19 failed / 59, then stopped at `number_buy_claim` missing |
| pgTAP `call_destinations` | 14 failed / 14 |
| pgTAP `calls_outbound` | errored at the UK call |
| integration `phone-numbers.test.ts` | 7 failed / 11 |
| e2e `calls-dialer.spec.ts` | test 1 failed (the live region); then tests 2, 3 and 4 alone, each failed on its new assertion (m6, m4, m5) |

**Green**, after `supabase db reset` (the R4b-4 migration was edited in place), `seed:packs` (13) and `demo:seed`.

| Run | Result |
|---|---|
| typecheck | 0 errors |
| lint | 0 errors, 2 warnings (older ledger mock files) |
| `gen:types` | regenerated: the claim functions in, the column out; stable on a second run |
| unit, focused (calls, contrast, describe, nav) | 280/280 |
| unit, full | **5760 / 255 files passed** |
| pgTAP (`phone_numbers_default`, `call_destinations`, `calls_outbound`, `calls_browser`, `calls`) | **267 / 5 files PASS** |
| integration (`phone-numbers`, `connectors-twilio`, `calls-outbound`, `calls-browser`) | first 2 failed / 65: `connectors-twilio` still had the old BUY_UNSURE words, and the new audit check also caught Connect's own `messaging_settings.insert` (narrowed to `.update`). Then **65/65** |
| e2e (`calls-dialer`, `calls-out`, `calls-browser`, `calls`, `twilio`) | **18/18** |
| screenshots (dialer) | 1/1 |
| `demo:reset` | done |

The full gate was not re-run (the controller listed the focused runs).

## Deviations
- The number list adds the 976 exchange inside any area code; the controller listed 976 only as an area code. Calls to numbers outside
  the NANP are refused too.
- US territories (340, 670, 671, 684, 787, 939) are refused as "Caribbean and Pacific territory codes", as listed, although they are US.
- Toll-free (8XX) and the other non-geographic codes (456, 600, 622, 710) are NOT refused. They were not on the list, and a toll-free
  number costs the caller nothing extra.
- The bought number is now added to the Messaging Service BEFORE it is recorded (m2). If adding fails after a buy, the number is bought
  but not recorded; the words say to Choose it and press Yes, buy it again, and the account lookup then finds and records it.

## Ruling proposals (unnumbered)
- EN350's list as above (premium, N11, the NANP's other countries, US territories, non-geographic 5XX/700, exchange 976, non-NANP). Toll-free
  is allowed. Why: one-ring and premium toll fraud on the client's own Twilio bill. Cost: a client cannot call Puerto Rico or Caribbean
  customers from the app.
- A status-only client's Call says "Calls are not set up for this business." with no link, and has no top-bar button. A demo agency's
  funding client keeps the recorded demo call (EN283). Cost: none.

## Go-live checks (added)
- Compare `REFUSED_AREA_CODES` with NANPA's current list (nationalnanpa.com could not be reached from this machine on 2026-10-19).
- A number bought through Twilio's API has an empty SmsUrl and no SmsApplicationSid. Otherwise a retry after a lost answer would be
  refused by m2's check.
- `AvailablePhoneNumbers` with `VoiceEnabled=true` returns numbers in a real area code.

## EN353 (US territories called)

- Commit 411a959a. The US territories are removed from the refused list in both copies: Puerto Rico 787 and 939, the US Virgin Islands
  340, Guam 671, the Northern Mariana Islands 670, American Samoa 684.
  - `REFUSED_AREA_CODES` in `src/lib/calls/words.ts`.
  - The SQL array in `20261019221923_call_destinations.sql`, edited in place (unpushed), with its header comment.
- The foreign Caribbean and Atlantic countries (876, 809 and the rest) stay refused. Toll-free stays allowed.
- Tests:
  - `dial.test.ts`: the six codes are not in the list; (787) and (671) dial; (876) and (809) are still refused. The SQL copy still matches.
  - `call_destinations.test.sql`: 787 and 671 ring; 876 and 809 are still CL010 (14 tests).
  - The dialer integration list dropped (787).
- The earlier deviation "US territories are refused as listed" is withdrawn.
- Under the lock (exclusive create), the red run first: on the old database, `call_destinations.test.sql` FAILED (787 and 671 still
  refused). Then `supabase db reset`, `seed:packs` (13) and `demo:seed`.

| Run | Result |
|---|---|
| `dial.test.ts` | 9/9 |
| pgTAP `call_destinations` and `calls_outbound` | 103/103 PASS |
| `phone-numbers.test.ts` | 11/11 |
| typecheck | 0 errors |
| lint | 0 errors, 2 warnings, both older |
| `gen:types` | no diff |
| `demo:reset` | done |

Lock released. Not pushed.
