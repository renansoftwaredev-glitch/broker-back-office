# Task R4b-4 re-review 2: I-2 (a) and (b) only (7073f986)

**Verdict: Approved.** I-2 is closed on both legs. No new findings above a nit.

## Runs (the lock was free; checked before each run, never created)

| Run | Result |
|---|---|
| pgTAP `call_destinations`, `calls_outbound` (lane 1 database, at 7073f986) | 110/110 PASS |
| unit `dial.test.ts`, `describe.test.ts` | 40/40 |
| my re-review 1 probe, re-run in one transaction, rolled back | see the table below |

| Probe | Before (re-review 1) | Now |
|---|---|---|
| A `ringing_agent` call whose contact's phone is changed to +18765550111, then `call_connect` | dialled +18765550111 | **null, nothing dialled**; the call stays `ringing_agent` |
| The same call with the phone set back to +13125550111 | (none) | connects: `to` = +13125550111 |
| `call_start` as the member (aal2) with a saved 900 cell | the cell was accepted and rung | **CL011**; 0 calls written |

## The five questions

### 1. Is call_connect re-created from its newest body?
Yes.
- `20261017212339_calls_outbound.sql` is the only earlier definition; I grepped every migration.
- I compared the two bodies, with "create" read as "create or replace". The only difference is the added line
  `and not private.call_destination_refused(k.phone)` in the contact lookup.
- It keeps the same signature, so there is no overload.
- Its grants are restated as before: revoked from public, anon and authenticated; granted to service_role.

### 2. Does a null at press-1 time dial nothing?
Yes.
- In `src/app/api/hooks/twilio/voice/out/route.ts:121-124`, both the phone path (after Digits = 1) and the browser path call `call_connect`.
- `if (!dial) return notFound();` comes before `outboundTwiml`, so no `<Dial>` is ever returned.
- The call stays `ringing_agent`. Twilio's status callback then closes it through `call_record`, as for any call that never connected.

### 3. Does CL011 refuse before anything is written or dialled?
Yes.
- It sits in `call_start`'s `p_way = 'phone'` branch, right after CL002.
- Only the per-person advisory lock comes before it. The CL004 check, `send_gate`, and the `calls` and `activities` inserts all come after.
- `startCall` rings the cell (`ringAgent(result.cell)`) only after `call_start` returns. The cell it rings is the value `call_start` checked,
  so nothing can change it in between.
- A demo agency is skipped, which is right: it never rings anyone (EN283).
- CL011's words are in CODE_MESSAGES and describe.test.

### 4. Does cellE164 refuse the same list?
Yes. `cellE164` now returns only numbers that `callableE164` accepts. That is the same `REFUSED_AREA_CODES` and `REFUSED_EXCHANGES` that the
SQL copy matches (dial.test checks the two). So My calls refuses such a cell when it is saved. The table's check constraint is left alone,
as advised; `call_start` covers rows saved before.

### 5. Is any other Twilio leg still unchecked?
- I looked at every place a call to a phone number is made:
  - the Calls.json create in `voice.ts:141`, used only by `ringAgent`, which rings the checked cell;
  - `<Number>` in `outboundTwiml` (`voice.ts:130`), whose `to` comes only from `call_connect`, now checked;
  - `<Number>` for `forward_to` in the inbound TwiML (`voice.ts:69`), which is carry C169 as agreed.
- `<Client>` legs ring a browser identity, not a phone number.
- No other outbound leg exists.

## Nits (no action)
- n6. When a refused number blocks the call at press 1, the person hears Twilio's generic error on the 404 and gets no reason. This only
  happens when someone changes the phone during the 45 s ring, which is the abuse case. Leave it.
- n7. The report's go-live query lists only some codes. The full list is in `private.call_destination_refused`. On staging, run
  `select count(*) from user_call_settings where private.call_destination_refused(cell_e164);` as postgres instead.

## R4b-4 status
- All first-review findings (I-1, m1 to m7, n1, n2) and I-2 are closed.
- The open items are carries and go-live checks:
  - C169: the international switch and `forward_to`;
  - n3: the other non-geographic codes, against NANPA;
  - n5: SmsUrl empty on a number bought through the API;
  - the cell count above.
