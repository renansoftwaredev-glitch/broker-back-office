# Task R6a-6 review: dialer test calls, phone blocks, the do-not-call registry, calling hours, Texas and Florida in `call_start`

Reviewed 2026-10-26 on `feat/automation-engine` at e64fd816 (e26f101c..e64fd816 on 8a446a0e). Read the brief, the report, the package diff,
the spec's "Phone rules" (and the Evidence tiers line on test calls), EN416, EN419, EN425, EN428 C1 and the controller's EN442. Code read in
the worktree. Ran only `supabase/tests/outreach_calls.test.sql` on lane 1's stack (553xx), each run inside one transaction that rolls back
(checked afterwards: the database is as before). Nothing committed, no reset, no full suite, no Playwright.

## What holds

- **`call_start`** is the newest body (`20261022144221_call_abroad.sql`; no later migration re-creates it). A text diff of the old and new
  bodies shows only the new checks, `p_purpose` and the `purpose` column on the insert. The 6-argument function is dropped and the
  7-argument one created, so there is exactly one signature (pgTAP checks this). Grants are restated: members only, never anon. The
  existing callers still work: `startCall` passes named arguments, and the four older pgTAP files changed only their grant checks.
- **The order fails closed.** The checks run before the demo branch, before `send_gate` and before Call anyway: blocked number (OB013),
  bad purpose or a test call to a non-prospect (22023), Texas (OB016/OB017), Florida (OB019), calling hours (OB023), list current
  (OB022), registered number (OB021). Several cases refuse rather than allow:
  - missing `messaging_settings` or `state_settings`: Texas and Florida are treated as off;
  - a number other than `+1`: OB022;
  - an invalid zone: falls through to `zone_needed`, so Alaska, Hawaii, territories and Canada are refused;
  - a numbers file that was started but never finished: its numbers already refuse OB021.
- **Daylight saving.** `at time zone` with IANA names handles the clock change. With no zone, the New York and Los Angeles overlap is
  safe for every continental zone.
- **Test calls are never recorded.** `call_connect` returns `record_calls = false`, so the call gets no `record` attribute, no
  `<Number url>` notice and no notice played to the caller (`voice.ts:124-128`). `ringAgent` does not record. There is no voicemail-drop
  feature, so a test call cannot leave one.
- **Do not call** goes through the single writer: `private.outreach_block_write('client', …, 'phone', v_phone, 'do_not_call')`. That
  matches `outreach_blocked`'s E.164 hash. The block is written before the test-call branch, so it applies to every call.
- **The do-not-call import.**
  - The parser and both validators agree on the number pattern: `^[2-9]\d{2}[2-9]\d{6}$` in TS, zod and SQL.
  - Each area code is replaced only by its own numbers, using primary-key range scans.
  - No API role can read or write the tables.
  - No phone number is logged: `dbFailure` logs only the code and message, and the job reports hold only counts and area codes.
- **Inbound and other dial paths.** The browser route refuses a `To` and dials only what `call_connect` returns. The dialer's typed
  number goes through a contact and then `call_start`. Inbound handling only rings members (`ring_to`, `voice.ts:74`). No other
  `<Dial>` or `calls.create` reaches a contact.
- **pgTAP baseline:** 77/77 on the stack as committed.

## Findings

### Critical

**C1. A second contact for the same prospect gets an ordinary call, with no Florida, Texas, registry or hours checks.**
`supabase/migrations/20261026070325_outreach_calls.sql:190-197`.
`v_prospect` is true only when **this contact id** is a lead's contact. Every state, registry and hours rule hangs on `v_purpose`, which is
null for any other contact. Example: a Florida prospect replies "call me on my cell, (813) 555-0177". Staff add the owner as a new contact
on the same company and press Call. `v_prospect` is false and `v_purpose` stays null, so the call starts. That is exactly the
Trifecta-dialled sales call to a Florida prospect that EN425 and EN428 C1 say is refused "booked or not". The same happens:
- with a duplicate contact holding the main line;
- after R6 retention deletes a never-contacted lead (spec "Retention": leads deleted after 90 days, the contact kept).

Fix: in `call_start`, count the contact as a prospect when any of these holds:
- it is a lead's contact (as now);
- its `company_id` is the company of a lead in a prospecting run;
- another lead contact in the client has the same last 10 digits.

Run `prospect_in` over those leads too. Add pgTAP: a second contact on a Florida lead's company (OB019), and a duplicate of the main line
(OB019).

### Important

**I1. The callback job watches audit rows, not `test_call` facts (EN442).**
`…_outreach_calls.sql:535-583`, `src/lib/outreach/jobs/callback.ts:15-38`.
`outreach_callback_watch` reads `business_audit_tests` and requires all of the following:
- `call_id` is not null;
- a **full** audit that is running or in review.

`call_outcome_set` (`:370-373`) writes such a row only for full audits. R6a-5 gives pipeline leads light audits, so most test calls write
only the `test_call` fact, and the job never sees them. No `call_back` fact or `no_callback` is ever produced, which means strength-4
"Called" evidence never forms on the main path. The report raises this as concern 1, and EN442 has ruled on it.

Fix:
1. Store the dialled number in the fact: add `phone10` to `test_call`'s value at `:367-368`.
2. `outreach_callback_watch` returns `test_call` facts with outcome `no_answer` or `left_voicemail` that have no `call_back` fact for the
   same `call_id`. It returns the lead id and `placed_at`, and needs no audit status.
3. `outreach_callback_set(client, lead, call_id, reply_at, checked_until)` writes the `call_back` fact once (keyed by `call_id`). It also
   updates the full audit's row only when one exists for that call, and returns that audit for the findings rebuild.
4. Add pgTAP and integration tests on a **light**-audit lead.

**I2. `call_connect` re-checks none of the new rules, and a browser call row can be connected hours later.**
`…_outreach_calls.sql:276-305`, `src/app/api/hooks/twilio/voice/out/route.ts:121`, `20261017212339_calls_outbound.sql:531`.
`call_start` checks the contact's number *now*. `call_connect` later dials **the contact's phone at connect time**. A browser call stays
in `ringing_agent` until the daily trim (4 hours at least), and the member's browser holds both the call id and the key.

- **Late connect.** A test or sales call started at 20:58 local can be connected with `device.connect({call, k})` at 23:00. That
  bypasses OB023.
- **Changed number.** The contact's phone is edited between start and connect (on the phone path, while the cell rings or waits for the
  press of 1). The new number is dialled with no OB013, OB016, OB019, OB021 or OB022 check.

`call_connect` already re-checks `call_refused` for this reason, but not the new rules.

Fix:
1. `call_start` stores the number it checked on the row (`calls.to_e164`), and `call_connect` dials that stored number.
2. `call_connect` returns null when either holds:
   - the stored number no longer equals the contact's phone;
   - the call is older than a short window (for example 2 minutes for browser calls; for the phone path, the press-1 timeout plus ring
     time).
3. `call_connect` re-checks `outreach_blocked` and, when `purpose` is not null, `call_hours_open`.
4. Add pgTAP: a stale browser row, a changed phone and a block written after start each return null.

**I3. A do-not-call change list or partial file silently replaces a full list, and the area code still counts as current.**
`…_outreach_calls.sql:451-478`, `src/components/dnc-lists.tsx:83`.
Which area codes an upload covers is inferred from whatever numbers the file contains. Each of those area codes is replaced and stamped
with the download date. Examples:
- The registry download page also offers change files. An owner who uploads the 813 change file (a few hundred additions) wipes 813's
  full list of hundreds of thousands of numbers.
- A file whose lines the unverified parser mostly skips does the same.

Either way 813 shows "Counts until …", and OB021 stops refusing registered numbers. The hint does not say "full list".

Fix:
- The form asks for the full list and names it in the hint and status line.
- `dnc_import_finish` refuses to replace a current list with one under (say) 90% of its count unless `p_confirm = true`. The status line
  shows the old and new counts per area code.
- The pgTAP covers the refusal.

**I4. The calling-hours tests (and one prospect test) do not fail when the logic breaks.**
`supabase/tests/outreach_calls.test.sql:43-57, 235-239`.
Every contact has a zone, and the "shut" zone is always between 22:00 and 06:00. So no test reaches:
- the 08:00 and 21:00 edges;
- daylight saving;
- the no-zone New York/Los Angeles rule;
- the no-zone refusal for 808, 907 and Canada.

Each mutant below was added inside the test's transaction (rolled back), with this result:

| Mutant | Result |
|---|---|
| A: `call_hours_open` returns true whenever the zone is missing (drops both the NY/LA rule and the `zone_needed` refusal) | **77/77 pass** |
| B: hours widened to 07:00-22:00 | **77/77 pass** |
| I: `call_start` counts a lead of **any** run kind as a prospect (drops `r.kind = 'prospecting'`) | **77/77 pass** |

Fix: call `private.call_hours_open` directly with fixed timestamps:
- America/Chicago at 07:59, 08:00, 20:59 and 21:00, on the Saturday before and the Monday after 2026-11-01;
- zone null with `+1404…` at 21:30 New York time (open in Los Angeles, shut in New York): false; at 11:30 New York time: true;
- zone null with `+1808…` and `+1416…`: false;
- an invalid zone string with a continental number: falls back to the NY/LA rule.

Also add a win-back lead called with no purpose: it stays an ordinary call with no OB022.

### Minor

**M1. "The business's published main line only" (spec, Evidence tiers) is not enforced for test calls.**
`…_outreach_calls.sql:192-194`.
A test call skips the registry and recording, and its outcome becomes a sentence that says "We called your main line". If staff put an
owner's cell on the lead's contact, a test call goes to the cell and the evidence is false.
Fix: when `p_purpose = 'test'`, require the number to equal one of the lead's place records' `phone_e164`. With no place record, require
the number the lead was created with. Otherwise raise 22023.

**M2. Do not call blocks the contact's *current* phone, not the number that was called.**
`…_outreach_calls.sql:346, 355-357`.
If the contact's phone is edited within the 24-hour outcome window, the new number is blocked and the called one stays callable.
Fix: block `calls.to_e164` from I2.

**M3. "Do not call ends every task for that business" (spec, Phone rules) is not built.** Report decision 5.
Phone-only and Phone first tasks do not exist yet. However, the audit's own "Audit: check for a call back" task (made by
`business_audit_test_log`) and any open tasks on the contact stay open after Do not call.
Fix: close the contact's open tasks in `call_outcome_set` on `do_not_call`, and carry the rest to the Phone first task.

**M4. One failing row stops the whole callback job, and a failed rebuild is never retried.**
`src/lib/outreach/jobs/callback.ts:27-34`.
`outreach_callback_set` commits before `rebuildAuditFindings`. If the rebuild throws, the job aborts the rest of the batch, and the next
run never sees that test again, so its findings stay stale.
Fix: try/catch per row (log the code, count it, continue), and rebuild when the row's audit has a reply or end newer than its findings.
I1 may reshape this anyway.

**M5. The C184 fix narrows the time dependence but does not remove it.** `tests/integration/reply-suggest.test.ts:48, 218-219`.
`openZone()` still picks a zone at up to 18:59:59. The first scheduled time (`+1 h`, unchanged here and at `:200`) lands at 20:00 or
later if a few seconds pass between `thread()` and `at` while the zone is at 18:59:5x. The edit's `+30 min` is safe.
Fix: one character, `hourIn(z) <= 17` (as `calls-outbound.test.ts:42` does). Then `+1 h` is at most 18:59 plus the test's run time.

**M6. OB021-OB023 are outside the plan's stated range (OB001-OB020).** Lane 2 is assigning codes at the same time (R6b-1 uses OB020).
Fix: record OB021-OB023 in the plan's Global Constraints so no other task reuses them.

**M7. `dnc_import_finish` does every area code in one call, under authenticated's 8 s `statement_timeout`.**
Measured locally (rolled back): replacing one area code of 750,000 numbers took 0.51 s to delete and 0.11 s to count. A full upload of
five area codes is about 3 s locally and could pass 8 s on hosted hardware. That fails closed: the old list stays, then OB022.
Fix: finish one area code per call, looping in the action. Alternatively, note the limit in the report's SAN steps.

## The implementer's choices

| Choice | Verdict |
|---|---|
| A Texas test call is refused with OB017 | **Agree.** EN416's default is no Texas prospecting of any kind, the spec says Texas test calls "are not offered", and OB017's words fit. With the setting on, test calls are allowed, as the spec's "while it is off" implies. |
| A prospect called with no purpose is a sales call | **Agree.** It is the only way the thread's Call and Call back cannot skip OB019 "booked or not" (EN428 C1). The cost: a prospect who asks to be called also needs a current list (OB022) and calling hours. Tell R6d. The rule must also cover the prospect's other contacts (C1). |
| Test calls only to prospects | **Agree.** An unrecorded call is a privilege, and this keeps it from becoming a way around a number's recording elsewhere. Add the published-line rule (M1). |
| Phone blocks apply to every call in the client, ordinary CRM calls included | **Agree.** 47 CFR 64.1200(d) and Florida 501.059(5) cover businesses with no end date, and the outcome is offered on every call. Note there is no way to lift a block, by design ("never deleted"). If a client's customer later asks to be called, a person must call from outside the CRM. That is acceptable under the spec, and the confirm step helps. |
| New codes OB021 (registry), OB022 (no list in 31 days), OB023 (calling hours) | **Agree.** The spec gives none, and the words are plain and accurate. Record them in the plan (M6). |

## Verdict

Spec: ❌ (I1: the callback job ignores `test_call` facts despite EN442, so light-audit leads never get a call-back verdict; C1: a Florida
prospect can still be called for sales through a second contact, against EN428 C1's "every")

Quality: changes needed (C1, I1-I4; the Minor items can ride along)
