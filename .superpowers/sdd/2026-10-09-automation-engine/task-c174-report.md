# Task C174 report: carries batch 2 (C170, C169, C173), lane 2

Status: DONE_WITH_CONCERNS.
- All three carries are built and committed.
- The full gate passed every step except one integration test: `engine-waits.test.ts:114`.
  - It is the same calendar time bomb lane 1's R4c-2 gate reported today (concern 1). It is not C174 code.
- **Not pushed**: the brief says push when the gate is green, and this gate has that one red test. Push on the controller's word.

Branch `feat/lane2-c174` from `origin/feat/lane2-c171m` (9c6230e7). Worktree: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`.

## Commits

| Hash | Carry | Subject (short) |
|---|---|---|
| 23a63aa8 | C170 | Remove and Void take the draft's lease through invoice_claim before the provider is asked, and end it after |
| 69d0e618 | C173 | a browser error with no app frame is coded "foreign"; HQ Health leaves "foreign" and "extension" out of the app's errors |
| 04da7d53 | C169 | forward numbers pass the call rule on save and are skipped at ring time; per-client "Allow calls to other countries" |

## 1. C170: Remove and Void take the lease

**What changed**
- `src/lib/actions/payments.ts`
  - `removeDraftInvoice` (around line 716): after the role and kind checks, it claims the draft with `claimDraft(db, read, read.provider, INVOICE_COLUMNS, null)`. That is `invoice_claim`, the claim the five send paths use. It claims before any provider call and works from the claimed row.
  - It passes the lease end (`p_lease: claim.until`) to `invoice_remove_draft`.
  - In `finally` it runs `release()` (lets go a fresh claim, where nothing was at a provider) and then `end()`.
  - `voidInvoice` (around line 754): same, for a draft only. An open invoice has no lease.
  - The old `refuseLeased` check is removed. The claim replaces it.
  - A Send's live lease answers the existing words: "This is being sent right now. Try again in a minute." (`BeingSent`).
- `src/lib/payments/send.ts`: `Claim` carries `until` (the lease end, which names the lease).
- `supabase/migrations/20261022143306_invoice_remove_void_lease.sql`:
  - `invoice_remove_draft` is re-created from its newest body (`20261019221924_invoice_claim_lease.sql`). It takes `p_lease timestamptz default null` and refuses a live lease unless it is the caller's own.
  - The 3-argument function is dropped, so there is no overload. Grants are restated (service role only).
  - `invoice_void` is unchanged: Void holds the lease when it voids a draft.

**Tests (each seen failing first)**
- pgTAP `supabase/tests/invoice_remove_void_lease.test.sql`, 17 assertions.
  - First run: the 4-argument function did not exist (plan 17, ran 0).
  - Send then Void: Void's claim is refused with the Send's lease end. Remove without the lease, or naming another lease, is refused.
  - Void then Send: the Send is refused until Void's lease ends. Void voids under its lease. A Send after is no claim.
  - Remove then Send: removed under its own lease.
  - A lapsed lease removes as before. Also checks definer, search_path, grants and the single function.
- Integration `tests/integration/invoices-run.test.ts`: "Void and Remove hold the lease while Stripe voids a draft made there: a Send meanwhile sends nothing". It runs against the Stripe mock's `/void` hook.
  - Seen failing first: the Send during the void returned `ok: true` (message 5644 sent).
  - Now: BEING_SENT, 0 emails, the row is void, and the lease is ended.
  - It also covers a Stripe-refused void: the lease ends at once and a Send right after finishes the draft.
- Unit `tests/unit/actions/payments.test.ts`: the remove and void tests now expect the claim first, `p_lease` named, and being-sent refusals.

## 2. C169: international calls switch and forwarding numbers

**Rule**
- `src/lib/calls/words.ts`: the refused list is split into premium/N11, the NANP's other countries, and non-geographic codes. `REFUSED_AREA_CODES` is unchanged (same codes, same order).
- `ALWAYS_REFUSED_AREA_CODES` = premium/N11 plus non-geographic.
- `callableE164(e164, abroad = false)`: with the switch on, it also allows any non-+1 E.164 number (7 to 15 digits) and the NANP's other countries (Caribbean and Atlantic). Premium 900/976, the 976 exchange, N11 and 5XX/700 are never allowed.
- `forwardRefusal` gives the words for a refused number. `ABROAD_WORDS` holds the switch's words.
- SQL mirror: `private.call_refused(p_e164, p_abroad)` in `20261022144221_call_abroad.sql`. With the switch off it is the unchanged `private.call_destination_refused`.

**(a) Forward numbers**
- `number_calls_set` is re-created from its newest body (`20261018184723_call_transcripts_switch.sql`), with the same signature and grants restated. It refuses a refused forward number with CL013.
- `saveNumberCalls` (`src/lib/actions/connections.ts`, around line 1255) checks first and gives a field error on the input, before Twilio is asked.
- Ring time: new computed field `public.ring_to(phone_numbers)` (definer, service role only) returns the stored list minus the numbers the rule refuses now.
  - The voice route selects `forward_to:ring_to` (`src/app/api/hooks/twilio/voice/[step]/route.ts`, line 138). This is the same single query, so the "one database request" test holds.
- Settings, Phone numbers (`src/components/phone-numbers.tsx`): under a number taking calls, each stored number that is not rung gets "Not rung: +44…. <why>".
  - The staff sentence lists only the numbers that ring.
  - The admin form keeps the stored values, so the number can be removed.

**(b) The switch**
- Column `messaging_settings.calls_abroad boolean not null default false`. Members get no column grant, so no member writes it directly.
- `public.calls_abroad_set(p_client_id, p_on)`: definer, `require_client_admin` then an owner check. Anyone else gets CL012.
- The existing settings trigger audits the change in the owner's name. The Audit log reads it as "Changed the sending rules".
- `call_start` and `call_connect` are re-created from their newest bodies (`20261019221923_call_destinations.sql`), with the same signatures and grants. They check the contact's number with `private.call_refused` and the client's switch.
- The person's own cell (CL011) stays US/Canada.
- UI: `CallsAbroadSwitch` on Settings, Phone numbers, shown while Twilio is connected and the pack is not status-only.
  - It shows the state, then the help line: the client's own Twilio account pays, and Twilio's Geo Permissions must allow the country. Premium and service numbers are never called.
  - Owners get Turn on / Turn off. Everyone else sees "Only an owner can change this."
  - Action: `setCallsAbroad` (`src/lib/actions/phone-numbers.ts`).
- Words:
  - CL010 now reads: "This contact's number can't be called from here. Calls go to US and Canada numbers unless an owner allows other countries, and never to premium or service numbers."
  - New codes CL012 and CL013. Both are in CODE_MESSAGES and in describe.test's NOT_REASONS.
- Lawyer packet: none.

**Tests (each seen failing first)**
- pgTAP `supabase/tests/call_abroad.test.sql`, 39 assertions. First run: the column did not exist.
  - The switch is off by default. An admin is refused CL012. The owner turns it on, and the audit row carries the owner's id.
  - On: UK and Jamaica ring. 900, 976 exchange, 911 and 500 are refused.
  - call_connect with the switch.
  - A forward is refused on save (premium on, N11 on, UK off, Jamaica off).
  - The skip at ring time (`ring_to`), with the switch on and off. A stored premium number is never rung.
  - Grants and no overloads.
- Unit `tests/unit/calls/dial.test.ts`, 4 new tests. Seen failing first with words.ts and common.ts stashed.
  - The rule on and off. `forwardRefusal` words. The SQL always-refused list matches the TS list. `claimProblems` is clean on ABROAD_WORDS, CL010, CL012 and CL013.
- Integration:
  - `connectors-twilio-voice.test.ts`: a forward abroad is refused on save (field error, no Twilio request) and is rung only while the switch is on. Seen failing first with the route and connections.ts stashed.
  - `phone-numbers.test.ts`: an admin is refused, the owner allows, audited. A UK contact is called and premium is not. Off again, the UK contact is refused.
- e2e `tests/e2e/calls-dialer.spec.ts`, "Settings, Phone numbers: the owner allows calls to other countries…".
  - A stored UK forward is "Not rung" with its why. Turn on hides the note, Turn off brings it back.
  - axe at 1440 and 390, and no sideways scroll.

## 3. C173: foreign browser errors

- `src/lib/monitoring/scrub.ts`:
  - `errorShape(error, origin = location.origin)` returns "foreign" for a stack that has frames, none of which is in a `/_next/` chunk or at the page's own origin.
  - "extension" (C158) still wins for an extension frame.
  - A stack with no frames keeps its shape as before.
  - The frame filter is shared with `scrubStack` (`framesOf`).
- `src/lib/hq/health.ts`: the errors list leaves out `NOT_THE_APP` (extension, foreign) and counts them apart.
  - `src/components/hq-health.tsx` adds one line: "Not counted: N kinds of browser error from a browser extension or a script added to the page, not from the app."
  - The rows stay in `app_errors` (kept 30 days as before).
- Tests:
  - Unit `tests/unit/monitoring/scrub.test.ts`, "an error with frames and none of them the app's is foreign". Seen failing first: `read.null` instead of `foreign`.
  - It covers C171's probe frame, another host, a /_next/ chunk on any host, an inline script at the origin, the origin-prefix trick, no frames, no origin, and extension.
  - e2e `tests/e2e/hq.spec.ts`: the error the test injects with `page.evaluate` is now `foreign`. It is not in the table, and the "Not counted" line shows.
- C153 stays open until the staging read-only SQL in task-c171-report.md shows `has_app_frame` on the old rows.

## Gate

Before the lock: focused runs only, no Playwright.
- pgTAP `invoice_remove_void_lease` + `invoice_claim_lease`: 59/59.
- pgTAP `call_abroad`, `call_destinations`, `calls_outbound`, `calls`: 201/201.
- Unit (payments, monitoring, calls, describe, actions, twilio-card, nav): green.
- Integration (invoices-run, invoice-money, payments-schedules): 58/58.
- Integration (connectors-twilio-voice, phone-numbers): 40/40.
- Integration (calls-browser, calls-outbound, call-transcripts): 31/31.

Lock taken at 15:38:47Z, after lane 1 released it. Deleted at 16:51:37Z.

| Step | Result |
|---|---|
| db reset, seed:packs (13 packs), demo:seed | done |
| test:db | **7056 passed**, 147 files, Result: PASS |
| unit | **5772 passed**, 255 files |
| int | **822 passed / 1 failed (823)**, 80 files, 1150 s. The failure is `engine-waits.test.ts` > "a recurring wait resumes at the next Tuesday 9:00 in the contact's zone". |
| int failure, findings | CPU sampled at 53% right after the run. The file alone once: **6 passed / 1 failed**, with the same assertion. Expected next_run_at 2026-10-20T16:00Z; got the run completed on the real clock (2026-10-22). |
| typecheck | clean |
| lint | 0 errors, 2 warnings. Both are in ledger mock scripts under `.superpowers/.../design/mock-src`, not app code. |
| build | compiled, 34/34 static pages |
| gen:types | no diff |
| e2e (full) | **427 passed** (45.0 min). Includes the new calls-dialer C169 test and the updated hq C173 test. |
| demo:reset | done |

## Concerns

1. **The int failure is a calendar time bomb in Task 74's test, not C174.**
   - `engine-waits.test.ts` fixes `NOW = 2026-10-14T15:00Z`. The Tuesday 9:00 it derives (2026-10-20 16:00Z) is now in the past on the database's clock, so the run goes on at once.
   - It fails alone, and C174 touches no engine code.
   - Lane 1 reported the same failure in its gate today (task-r4c-2-report.md, concern 1) and proposed the carry: derive `NOW` from the real clock.
   - I did not fix it here, so the two lanes do not both change the same test.
2. **Caribbean NANP numbers with the switch on.** "Allow calls to other countries" also lets the NANP's other countries be called (876 Jamaica, 809 Dominican Republic and the rest), because they are other countries.
   - Premium (900, 976, the 976 exchange), N11 and the non-geographic 5XX and 700 codes stay refused, on or off.
   - Non-geographic numbers are not a country, so I kept them always refused.
   - Say if the switch should keep the Caribbean codes refused.
3. **What the switch does not change**:
   - the top bar's dialer (`dialE164`) still takes US and Canada typed numbers only;
   - My calls' own cell (CL011) stays US/Canada.

   Calling a contact abroad works from the contact and thread Call buttons. A dialer for international typed numbers would be a later carry if wanted.
4. **No new audit label.** The switch is audited by the existing settings trigger, so the Audit log reads "Changed the sending rules" (with before and after holding `calls_abroad`), in the owner's name.
5. **`invoice_void` is not re-created.**
   - Void holds the draft's lease before it calls it, so the database-level refusal under a lock exists only for Remove (`invoice_remove_draft` with `p_lease`).
   - A split invoice's installments are voided under the parent's lease, not each under its own.
   - The narrow race left: an accepted estimate's invoice hosting its installments (estimates.ts:88, each under its own lease) while the parent is voided. It is outside the reviewed m-1 and noted here only.
6. **An admin's form can be blocked by an old number.** A stored forward number the rule now refuses blocks any save of that number's call settings until it is removed from the form. The field says why, and the row's "Not rung" note says it too. This follows the brief ("must pass the same destination check when it is saved").
7. **C153 stays open.** HQ Health now leaves "extension" and "foreign" rows out of the app's errors (counted apart). The old staging rows have no code, so they stay listed until the 30-day trim or until the read-only SQL in task-c171-report.md is run.

## Pre-review fixes (coordinator's rulings EN360, EN361, concerns 3 to 6)

Pushed: `origin/feat/lane2-c174` at c071eeb9. The migration `20261022144221_call_abroad.sql` was edited in place, since it was unpushed until now.

| Hash | Ruling | What |
|---|---|---|
| 47dc4d93 | EN361 (concern 2) | The switch opens numbers outside the +1 area only. |
| 05aa266e | concern 3 | The top bar's dialer follows the switch. My calls' own cell stays US and Canada only. |
| c071eeb9 | concern 4 | The switch has its own audit sentence. |

**47dc4d93, EN361**
- `private.call_refused` now reads: switch on and a number outside the +1 area → allowed. Anything else → `private.call_destination_refused`, unchanged.
- `callableE164` follows the same rule.
- `REFUSED_AREA_CODES` is back to its original form. `ALWAYS_REFUSED_AREA_CODES` is removed.
- The help line has the ruling's sentence: "Some +1 numbers outside the US and Canada stay blocked, because they are often used for call fraud."
- New words:
  - CL010: "…Premium and service numbers, and some +1 numbers outside the US and Canada, are never called."
  - CL013 says the same.
  - A refused forward number's words say the same.
- New pgTAP, all with the switch on:
  - 876 and 809 refused at Call;
  - a phone changed to 876 is not dialled at connect;
  - an 876 forward number is refused on save;
  - a stored 876 forward number is not rung.
- Seen failing first against the old function body: 8 tests failed.

**05aa266e, concern 3**
- `CallReady` carries `abroad`, read from the client's `messaging_settings(calls_abroad)` in `callReadiness`.
- `dialE164(raw, abroad)`: with the switch on, a number typed with + and a code other than 1 goes through `callableE164(…, true)`, the same rule as `call_start`.
- `dialNumber` reads the switch, and when it is on, a refused number gets words that name the + format.
- `dialer.tsx` passes `ready.abroad`.
- My calls is unchanged. Its table constraint only takes +1 numbers.
- Tests:
  - unit (dialer on and off; the cell refused);
  - integration (switch on: +44 asks, makes a Dialer contact and is called; +1 876, 876 and +1 900 refused; saving a +44 cell is refused);
  - pgTAP (switch on: a +44 cell cannot be saved; an 876 cell is refused at Call, CL011).
- Unit and integration tests were seen failing first.

**c071eeb9, concern 4**
- `calls_abroad_set` writes `messaging.calls_abroad_on` or `messaging.calls_abroad_off`, once per change. The object type is `calls_abroad`, the actor is the owner, and the object id is the client id.
- The labels read "Allowed calls to other countries" and "Stopped calls to other countries". The object reads "Calls to other countries" and links to Settings, Phone numbers.
- `private.audit_settings` is re-created from its newest body (20261009085602), with its revoke and comment restated. The only change: an update that changes `calls_abroad` alone writes nothing there, so the switch no longer also reads "Changed the sending rules". Tables without that column behave as before.
- Tests:
  - pgTAP: one own line in the owner's name; no settings line; turning it on twice writes no second line; off is audited as stopped.
  - Unit labels and integration tests cover it too.

**EN360**: the `engine-waits.test.ts` failure is accepted and left to lane 1's C175. Not touched. **Concern 5**: carry C177, no change. **Concern 6**: accepted as built.

**Focused runs** (db reset, seed:packs and demo:seed after the in-place migration edit):

| Check | Result |
|---|---|
| pgTAP, call and audit files | 9 files, 574 passed |
| test:db (full) | 147 files, 7066 passed |
| unit | 255 files, 5773 passed |
| int, call files (phone-numbers, connectors-twilio-voice, calls-browser, calls-outbound, call-transcripts) | 5 files, 72 passed |
| typecheck | clean |
| lint | 0 errors, the same 2 ledger mock-script warnings |
| gen:types | no diff |
| e2e under the lock: `calls-dialer.spec.ts` + `twilio.spec.ts` alone | 8 passed (1.5 min) |
| demo:reset | done; lock deleted |

## Fix round 1 (task-c174-review.md: I-1, m-1)

Pushed: `origin/feat/lane2-c174` at 91d48418 (c071eeb9..91d48418).

| Hash | Finding | What |
|---|---|---|
| ee854eaa | I-1 | The ITU's global codes are refused whatever the switch says. |
| 91d48418 | m-1 | A Remove that Stripe refuses ends its lease. |

**ee854eaa, I-1**
- New migration `20261022173009_call_refused_global.sql`. Migration 20261022144221 was already pushed, so it is left as it is.
- It re-creates `private.call_refused` from its newest body, with the same signature and its revoke restated.
  - A number outside +1 is allowed only when its first three digits are not in `refused_global_codes`.
  - Everything else goes to `private.call_destination_refused`, unchanged.
- `call_start`, `call_connect`, `number_calls_set` and `ring_to` call it as they are.
- In TS, `REFUSED_GLOBAL_CODES` and `ABROAD_E164` are exported from `words.ts`. `callableE164`, and with it `dialE164`, `forwardRefusal` and the "Not rung" note, refuses the same codes.
- The codes:
  - global and premium services: 800 (international freephone), 808 (shared cost), 878 (universal personal telecommunications), 979 (international premium rate), 991 (public correspondence trial);
  - satellite and networks: 870 (Inmarsat), 881 (global mobile satellite), 882 and 883 (international networks), 888 (disaster relief).
- Source: *List of Recommendation ITU-T E.164 Assigned Country Codes (Position on 15 December 2016)*, annex to ITU Operational Bulletin No. 1114.
  - I checked it today against Wikipedia's "List of country calling codes", which cites that list.
  - That page marks 878, 888 and 991 as unassigned now. Refusing them changes nothing for a country.
  - No country code starts with these three digits (880 Bangladesh, 886 Taiwan, 97x and 99x are countries). Tests show 971, 886, 880 and 995 still pass with the switch on.
- The words now promise only what is enforced:
  - Help line: "…Premium and service numbers in the US and Canada, and international premium-rate, satellite and network numbers, are never called. Premium numbers inside other countries are not blocked here. Some +1 numbers outside the US and Canada stay blocked, because they are often used for call fraud."
  - The refused forward number's words, CL010 and CL013 end with: "Premium and service numbers in the US and Canada, international premium-rate, satellite and network numbers, and some +1 numbers outside the US and Canada are never called."
- Tests:
  - pgTAP, switch on: each of the 10 codes refused by `call_refused`; 3 country codes sharing first digits still called; a +979 contact refused at Call (CL010); a +881 forward number refused on save (CL013); a stored +882 forward number not rung. Seen failing first: 13 tests.
  - Unit, switch on: each of the 10 codes refused by `callableE164`, `dialE164` and `forwardRefusal` (with the `never` words); shared first digits still callable; the help line's new sentences.
  - Unit, review n-1: dial.test now ties TS to the SQL. It checks that the SQL contains `ABROAD_E164.source` and that its `refused_global_codes` array equals `REFUSED_GLOBAL_CODES`.

**91d48418, m-1**
- The C170 integration test adds a Remove whose Stripe `/void` refuses once. It checks:
  - the words;
  - `claim_until` is null;
  - the draft stays, made at Stripe;
  - a Send right after sends.
- Mutation check: with `await claim.end()` removed from `removeDraftInvoice`, the test fails at invoices-run.test.ts:764. It passes with the line restored.

**Not done** (nits, no action required): n-2 (the not-app filter by `source`) and n-3 (the "Turn on" button's name).

**Focused runs:**

| Check | Result |
|---|---|
| pgTAP, call, invoice and audit_team files | 16 files, 649 passed |
| unit | 255 files, 5784 passed |
| int: the 5 call files, invoices-run, invoice-money, payments-schedules, payments-estimates | 9 files, 152 passed |
| typecheck | clean |
| lint | 0 errors, the same 2 ledger mock-script warnings |
| gen:types | no diff |
| demo:reset | done |

No Playwright run this round, and `next dev` was not started.
