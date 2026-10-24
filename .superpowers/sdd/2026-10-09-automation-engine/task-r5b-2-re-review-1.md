# Task R5b-2 re-review 1 (fix round 1, 07271f74..0c5a8bec, 6 commits; Ruling EN399)

1. **Spec Compliance:** ❌. Every review item is fixed: R1, I1, I2, m2, m3, m4, m6, m7 and m8. But m7's fix brings back the event path for partial leads. A partial lead that never booked now gets `contact.tag_removed` and `task.completed` events. That breaks the EN398 (6) rule that no workflow may start for a person who only typed a phone (RI1).
   ⚠️ Not verified:
   - The e2e specs (booking-page 5/5, calendar-settings 5/5): Playwright was not allowed, so I relied on the report and on reading the component.
   - The TS-side mutants for I1, R1 and m3: I took the report's "failed before" claims for these.
   - Real browser behaviour of Enter in an open zone list.

## Evidence (lane 1, 553xx; every probe and mutant inside its file's `begin … rollback`)

**Test runs:**
- pgTAP `booking_page` passes 94/94 and `send_gate` passes, 218 tests across both files. Neighbouring files `google_busy`, `calendar_page`, `appointment_book`, `client_trash` and `agency_hq_summary` pass 384/384.
- Unit (redact, booking words, admin-client-guard, next-config, proxy-matcher): **134/134**.
- Integration `booking-page`: **10/10**.

**The I1 oracle probe, replayed:** a booker matched to Pat and a new booker get the **same CR020** in all three cases. Nothing is stored and nothing is counted (rows of contacts, appointments, activities, consents, booking_hits: +0). 8/8 assertions.
- A card number in the name.
- An SSN in the email.
- A fullwidth-digit card in the name.

A booker matched by email who types a valid 15-digit phone that is also a Luhn card number still books; a "+" run is never a card in `sensitive_kind`. So no oracle is left through the "details differ" line.

The answer also falls in the same timing class:
- In TS, `holdsSensitive` runs right after the honeypot check, before the stamp check, the per-IP count and any matching.
- In SQL, the CR020 check runs at the top of `booking_page_book`, before the match.

**Mutants against the 94-test file** (each killed):

| Mutant | Killed by |
|---|---|
| MA | test 77 |
| MB | test 78 |
| MC | tests 79-80 |
| MD | test 81 |
| I1 SQL check removed | tests 74-76 |
| m4 always granted | test 87 |
| m6 member value kept on update | the file dies on 23505 |
| m7 30-day clean-up removed | test 90 |

**R1:** the new `private.redact_text` keeps the 16 patterns of 20261017014903 byte for byte, then adds 4: `b/confirm` and `b/t`, each with and without a scheme. The TS twin has the same 20 replacements in the same order. The tests cover links capped at 255 characters, links encoded once or twice, and the public calendar link left as it is. It has one signature, the revoke is restated, and nothing executes it.

**Grants (local DB):**
- `booking_confirm_sent`: service role only, a definer with an empty `search_path`, one signature. It updates once per link (`sent_via` and `send_code` both still null), scoped by `client_id`.
- `client_booking_slug`, `health_check`, `booking_page_book` and `booking_page_lead`: one signature each, `search_path ''`.

## Item by item

- **R1: fixed.** Both twins; unit and pgTAP tests (the report says they failed before).
- **I1: fixed.** Probe replayed and SQL mutant killed. The int test proves the same refusal with **no counted try** for a known and a new booker. A partial lead with a sensitive name or email saves nothing in TS or SQL.
- **I2: fixed** (read against WCAG 3.2.2 and 2.4.3).
  - `BookingFlow` no longer re-mounts; the new props reset day, focus day, time, taken notice and zone choice ("adjusting state when a prop changes").
  - The select's `onChange` only stores the choice; "Show times" or Enter applies it, so nothing changes context on input.
  - An effect on `[month, zone]` returns focus to "change", or to the arrow used, else the other arrow, else the month title (`tabIndex -1`). The live region announces "Times shown in …".
  - The e2e drives it with real keys: ArrowDown ×2 leaves the address unchanged and focus on the select.
- **m2: fixed.** All four of my surviving mutants are killed now.
- **m3: fixed.**
  - The email goes instead of the text only when the gate offers `emailInstead`, so never after a text that may have gone (`SEND_UNKNOWN`).
  - The outcome is recorded, once, with a timeline line when the link did not go.
  - The int test covers three paths: by text, the offered email (A2P not approved), and a hard bounce (`EMAIL_BOUNCED`).
- **m4: fixed as ruled.** A box on a channel whose newest row is revoked writes a `revoked` row that keeps what was asked. One side effect remains (n1).
- **m6: fixed as ruled.**
  - The server makes the link part under a per-name advisory lock and ignores a member's own value on insert or update. The int race test proves it.
  - **Deadlock:** each client insert takes one lock and waits on nothing after it. A cycle needs two concurrent transactions that each insert two or more clients in opposite orders, and no product path does that.
  - **Conflict leak:** one deterministic case remains (n2).
- **m7: fixed as ruled, with a regression (RI1).**
  - Booking clears the mark and tasks of every lead of that calendar that the booker matches by phone or email; the int and pgTAP tests prove it. `health_check` clears leads older than 30 days.
  - The clean-up is bounded. It touches only lead rows older than 30 days, and it deletes them in the same run, so each run handles only leads that crossed 30 days since the last run. It uses `booking_leads_contact_id_idx` and the tasks primary key.
  - Comparing bodies, `health_check` only adds this block before the problem loop, so every earlier problem is kept.
- **m8: fixed.** The field is `bk-leave-empty` with `autocomplete=off`, `data-1p-ignore`, `data-lpignore` and `data-form-type=other`. It stays `aria-hidden` and at `tabindex -1`, and the request key is `trap`. The e2e asserts these attributes.

## Issues

### Critical

None.

### Important

**RI1: m7's clean-up fires engine events for leads that never booked, so a workflow can start for someone who only typed a phone or email.**
- **Where:**
  - On booking: `booking_page.sql`, the `update public.contacts … array_remove(… 'Started a booking')` for other lead contacts.
  - In `health_check`: the 30-day `update public.tasks set done_at` and `update public.contacts set tags = array_remove(…)`.
- **Why it fires:**
  - `engine_contact_tags` (AFTER UPDATE OF tags) emits `contact.tag_removed`.
  - `engine_task_completed` (AFTER UPDATE OF done_at) emits `task.completed`.
- **Proof (rolled-back probes):**
  - A lead that never booked, aged 31 days, then `health_check`: the contact gets `contact.tag_removed` and `task.completed`.
  - A lead whose booker booked on an older contact matched by email: the lead contact gets `contact.tag_removed`.
  - In both cases the lead never had `contact.created`.
- **Why it matters:**
  - The trigger catalog offers "Tag removed: Empty starts it for any tag" and a task-completed trigger.
  - A transactional email needs no consent row: round 0's int test sent Bo's email with no box ticked.
  - So an ordinary owner workflow can message a person who left the page without booking. That is the D14 "no consent and no messages" rule and EN398 (6), which round 0's pgTAP asserted ("no event a workflow could message it from").
- **Fix:**
  - Make these clean-ups silent. For example, set a mark around the two updates that the triggers' WHEN clauses check, the way `trifecta.booking_lead` already guards `engine_contact_created`. This means adding it to `engine_contact_tags` and `engine_task_completed`. Or wrap the updates in `set_config('engine.bulk', 'on', true)`, which `engine_emit` honours, and reset it afterwards.
  - Add a pgTAP assertion: no `automation_events` row for the expired lead, nor for a lead whose booker booked on another contact.
  - The booked lead contact's own removal, from round 0, may keep emitting; it gets `contact.created` right after.

### Minor

**n1 (m4 side effect): a ticked "Text me about this appointment" box can turn off appointment texts the contact already had.**
- **Where:** `booking_page.sql`, the consents insert's lateral `o`, which picks the newest row of the channel for any purpose.
- **Case:** Pat has sms transactional granted. A member later recorded sms marketing revoked, which is now the newest sms row. Pat books with the reminders box ticked: the page writes sms transactional `revoked`. The gate reads per channel and purpose, so it now blocks Pat's appointment texts, while the booked page says "By text and email". Probe: have `revoked`, want `granted`.
- STOP and 21610 revoke both purposes, so the common case is right; this needs a member's marketing-only revoke.
- **Fix:** a box never lowers its own purpose. Write `revoked` when the newest row for that channel and purpose is revoked, otherwise `granted`. STOP and the unsubscribe link stay respected.

**n2 (m6 residual): a conflict can still reach an admin.**
- **Where:** `client_booking_slug` checks only the base slug; the fallback `left(v,40)||'-'||new.id` is not checked.
- **Case:** a client named "Probe Zed 447" takes `probe-zed-447`. Then client id 447 is named "Probe Zed" while `probe-zed` is taken, and the insert fails with **23505** (probe). A name ending in a number equal to a later id is rare but deterministic, and ids are global across agencies. The same thing can happen in a race, because the fallback slug and another client's base slug sit under different lock keys.
- **Fix:** check the fallback too, and add a counter or random suffix until it is free.

**n3 (I2 nit): focus is briefly on `<body>` after "Show times".**
- The select and the button unmount when the panel closes, and focus returns only once the new props arrive. If the navigation is slow or fails, focus stays lost.
- **Fix:** focus "change" right away, as the no-change branch already does with `requestAnimationFrame`; the effect re-focuses it after.

**n4 (m3 wording): a lost text is recorded as "could not be sent".** A `SEND_UNKNOWN` text (it may have gone) is recorded with that code and the timeline says the link "could not be sent". Consider "may not have been sent" for that code.

## Assessment

**Task quality:** Needs fixes

**Reasoning:** Every review item is fixed with a test that fails without it, and the I1 oracle is gone: same answer, same timing class, no trace. But m7's clean-up now fires `contact.tag_removed` and `task.completed` for partial leads that never booked, so owner workflows can message them, against D14 and EN398 (6). The change is small and a pgTAP assertion pins it; n1 and n2 are cheap to fold into the same round.

Counts: Critical 0 · Important 1 · Minor 4.
