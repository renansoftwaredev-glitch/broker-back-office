# Task R4b-4 fix round 2 report (I-2: the two legs CL010 did not check)

**Status:** DONE. One commit, 7073f986. Not pushed, not rebased. n3, n4 and n5 were left alone, as asked.

## Per item

### 1. I-2 (a): `call_connect` checks the contact's number again
- `call_connect` is re-created from its NEWEST and only body: 20261017212339 is the only migration that defines it (grepped every
  migration). It uses `create or replace` with the same signature, so there is no overload.
- One condition is added to its contact lookup: `and not private.call_destination_refused(k.phone)`.
- A phone changed to a refused number while the cell rang now gives null. The call stays `ringing_agent`, and the route already answers 404
  and dials nothing.
- Grants restated: revoked from public, anon and authenticated; granted to service_role.
- Placed in the unpushed `20261019221923_call_destinations.sql`, edited in place, with its header comment updated.

### 2. I-2 (b): `call_start` refuses a refused cell (CL011)
- In the My phone branch, right after CL002: a saved cell the list refuses raises CL011, before anything is written. A demo agency is not
  checked, since it never rings anyone (EN283).
- Words (CODE_MESSAGES): "Your cell number in My calls can't be called. Use a US or Canada mobile number."
- `describe.test.ts` lists CL011 as a refusal that is never a run's reason.
- The `user_call_settings` check constraint is left alone, as the re-review advised. The `call_start` check covers rows saved before.

### 3. `cellE164` uses `callableE164`
My calls now refuses, when saving, a cell the list refuses: 900, 876, the 976 exchange and N11. The error is the existing `cellInvalid`
words. US, Canada and US territory cells are kept (EN353).

## Tests: seen failing first (old code, old database), then passing

| Run | Red | Green |
|---|---|---|
| pgTAP `call_destinations` (21 tests now) | 5 failed (13-17): connect dialled the changed phone and moved the call to connecting; the 900 cell was not refused | all 21 pass |
| unit `dial.test.ts` | the new `cellE164` case failed | passes |
| integration `calls-outbound.test.ts`, new case | failed (the 900 cell was saved) | passes |

What the new tests cover:
- **pgTAP `call_destinations`**, 7 new tests:
  - `call_connect` returns null after the contact's phone becomes +1 876, and the call stays `ringing_agent`;
  - the same call with a callable number connects;
  - a 900 cell gives CL011 and writes nothing;
  - `call_connect`'s grants (service role only), and one `call_connect`.
- **unit `dial.test.ts`:** `cellE164` refuses (900), (876), (312) 976-xxxx and (911), and keeps 312, 416 and 787.
- **integration `calls-outbound.test.ts`:**
  - `saveMyCalls` refuses a 900 and an 876 cell.
  - With a 900 cell stored directly, `startCall` answers CL011's words, and no call is placed or written.

## Runs (under `Worktrees\e2e.lock`, exclusive create, re-checked before each run; released after)

Order: red first. Then `supabase db reset` (the migration was edited in place), `seed:packs` (13) and `demo:seed`.

| Run | Result |
|---|---|
| pgTAP `call_destinations` + `calls_outbound` | **110/110 PASS** |
| unit (`tests/unit/calls` and `describe.test.ts`) | **82/82** |
| integration `calls-outbound` + `phone-numbers` | **22/22** |
| typecheck | **0 errors** |
| lint | **0 errors**, 2 warnings (older ledger mock files) |
| `gen:types` | no diff |
| `demo:reset` | done |

## Ruling proposals (unnumbered)
None new. CL011 follows EN350: the cell leg is a call Twilio places from the client's account.

## Go-live check (added)
On staging, before the push:

```sql
select count(*) from user_call_settings
where cell_e164 is not null
  and (substr(cell_e164, 3, 3) in ('900','976','876','809','829','849') or substr(cell_e164, 6, 3) = '976');
```

Any rows are people whose Call will now say to change their cell.
