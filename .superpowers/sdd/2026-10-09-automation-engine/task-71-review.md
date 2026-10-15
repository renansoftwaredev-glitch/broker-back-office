# Task 71 review: lead scoring

Commits 83473767, 3ae492fe and 21bb5d2a, on base 8fa1c275, branch feat/automation-engine. This was a read-only review: I read the code, diffs, greps and screenshots. I did not run any tests.

**Verdict: Changes needed.** There is 1 Important finding and 6 Minor ones, and all of them are small. The database core is right:
- each event scores once;
- the floor holds when two events for one contact arrive at the same time;
- scoring cannot loop;
- access rules and grants are right;
- `contacts_in_segment` is a clean copy of its newest body.

## What I checked

### The trigger on private.automation_events (20261015075808_lead_scoring.sql)

**Fires once per event.**
- The trigger runs `after update of processed_at` with `old.processed_at is null and new.processed_at is not null`.
- No code in migrations or src sets processed_at back to null; I grepped for that.
- `score_events unique (client_id, automation_event_id, event_kind)` plus `on conflict do nothing` / `if not found then return` keeps it idempotent if an event is ever processed again. pgTAP l.71–72 covers this.

**Concurrency.**
- The matcher already runs one at a time (`pg_try_advisory_xact_lock` plus `for update skip locked`).
- Even without that, a second transaction's `insert … on conflict do nothing` waits for the first and then does nothing.
- The score row is created with `on conflict do nothing` and then read with `for update` (l.122–123). Under READ COMMITTED that lock re-reads the newest committed score.
- So two events for one contact queue on that row. Neither loses the other's points, and `greatest(v_old + v_points, 0)` applies the floor to the true current value.
- The matcher's `for key share` on the contact rules out a race with the contact's delete cascade.

**The error_code filter (deviation 1) is right.** Every other update that sets processed_at either sets error_code with it, or runs after the subtransaction has already been undone:
- `CLIENT_DELETED` in engine_match_events and in client_delete;
- the exception handler's update, which runs after the subtransaction that held the scoring was rolled back.

So an event set aside never scores. A scoring error undoes itself together with the event's other work.

**Loops: none.** I ruled on this from the catalog's actions:
- None of them books, pays, clicks, replies, makes a lead or makes a review. Every scored kind comes from a person or an outside system.
- `contact.score_changed` is outside the `scoring_rules.event_kind` check, so processing it finds no rule and scores nothing.
- A score change therefore cannot lead to another score change, and RUNS_PER_DAY would cap it anyway.
- **Carry:** the inserted event does not copy `new.caused_by_enrollment_id`. That is harmless today. If a future action emits a scored kind (for example "book an appointment"), it must pass `caused_by_enrollment_id` through so the self-trigger guard still holds.

### contacts_in_segment

I compared the body with diff against 20261011130111_segments_client_day.sql. That file is the newest; no later migration on feat, main or lane2 re-creates the function. There are exactly four changes:
- `score` added to the field regex;
- the score-only op and number check (22023);
- the `score` case, which reads `coalesce(…, 0)`;
- the number/date/boolean cast narrowed to `custom.%`.

The narrowing changes nothing for built-in fields, since none of them had those kinds before. Signature and grants are restated. The MERGE CHECKLIST line in 20261011130111 still applies at the engine merge.

### Untouched bodies

engine_match_events, send_gate, call_record and health_check are not re-created. The task adds only one migration. The Task 31b M2 carry stays open for the next engine_match_events re-creation.

### Grants and access rules

- **scoring_rules:** members read through `accessible_client_ids`; insert, update and delete go through `admin_client_ids`.
- **contact_scores and score_events:** SELECT for authenticated, nothing else. The service role has full rights.
- **apply_scoring:** security definer, `search_path=''`, every name schema-qualified, and execute revoked from everyone.
- **Contacts:** they have no per-staff row limits (`has_client_access`), so scores expose nothing beyond what the contact row already shows.
- **Server actions:** both validate with zod, then call `requireClientAdmin`, then write with the user's client under RLS. That is defense in depth.

### Rule audit

The `audit_settings` trigger is attached, and the function is generic, so it writes `settings.scoring_rules.<op>`. That action has no plain-words label (M1).

### Schema validation

- zod: `score` must use eq, gte or lte with `typeof value === "number"`. contacts_in_segment refuses a string `"10"` and `is_empty` (pgTAP l.112–113).
- The rules schema takes whole points from -100 to 100, never 0, each kind once. The table checks say the same.

### Things outside this task

The trigger, the funding pages and messages never read the score. The Score changed event carries no vars (deviation 7), so no placeholder can leak the score.

## Findings

### Critical

None.

### Important

**I1. "A score changes" starts again on every later change while the filter holds. The screen does not say so, and the default re-entry is "after it ends".**
- **Where:**
  - `src/lib/automation/trigger-picker.ts:19`
  - `src/lib/automation/definition.ts:254`: `reentry … .default("after_end")`
  - catalog.ts: its comment knows this, but the user never sees the comment.
- **Failure scenario:**
  1. An owner follows the picker's own hint: "A score changes", filter "Score is at least 50", step "Text me: hot lead".
  2. The contact reaches 50 and the owner gets the text.
  3. After that run ends, every click (+5) or payment (+20) changes the score and passes the filter again. The owner gets another "hot lead" text each time, up to 10 a day per contact (RUNS_PER_DAY).
  4. This is the main use of the trigger, and it misbehaves out of the box.
- **Fix:** the smallest one is copy.
  - Change the picker's `does` to: "Their score goes up or down. Add a filter like Score is at least 50. It starts on every change, so set Re-entry to Never to start once per contact." Use the builder's own name for the re-entry setting.
  - Give the catalog `describe` the same note.
  - Optional: when this trigger is picked on a new workflow, default re-entry to Never.

### Minor

**M1. The audit log shows the raw code `settings.scoring_rules.update`.**
- **Where:** `src/lib/audit/labels.ts:10–21` (`SETTINGS`).
- **Failure scenario:** an owner opens the Audit log after changing rules and sees a code, not words. This breaks "plain words".
- **Fix:** add `scoring_rules: "a scoring rule"` to `SETTINGS`. Also add one pgTAP check in lead_scoring.test.sql that an admin's rule change writes one `settings.scoring_rules.update` row.

**M2. A rule deleted between the lookup and the insert sets the whole event aside.**
- **Where:** migration l.103–105.
- **Failure scenario:**
  1. The rule select takes no lock.
  2. An admin deletes the rule through the API and commits after the select but before the `score_events` insert.
  3. The insert's foreign key check fails with 23503. The matcher's handler sets the event aside with error 23503.
  4. Every workflow start that event would have made is thrown away, for example a "payment received → receipt" run.
- The UI has no delete, so this is rare.
- **Fix:** add `for key share` at the end of the rule select. A concurrent delete then waits, and a rule deleted earlier is simply not found.

**M3. "take away" with a typed "-5" saves +5.**
- **Where:** `src/components/scoring-rules-form.tsx:103`, where the code is `(sign === "take" ? -1 : 1) * Number(points)`.
- **Failure scenario:** an owner picks "take away" and types "-5", meaning "take away 5". The saved rule adds 5, and the page reads "add 5" after the refresh, which the owner may not notice.
- **Fix:** check `^\d+$` on the client and show "Enter a whole number of points; choose add or take away", or use `Math.abs`.

**M4. The empty points fields show a grey "0" placeholder.**
- **Where:** `scoring-rules-form.tsx:149`. See `built/71/scoring-empty-1440.png`.
- **Failure scenario:** every rule on the empty page appears to be set to 0 points, which is a value the form itself refuses.
- **Fix:** drop the placeholder.

**M5. A trigger filter on a scored kind reads the score before that event's points count.**
- **How it happens:**
  - The matcher checks filters in step 2.
  - `apply_scoring` runs on step 3's processed_at update.
  - So "When someone pays" with filter "Score is at least 30" is checked against the score before this payment.
  - An if/else inside the run reads the score after, because steps run on a later tick.
- **Failure scenario:** the owner expects the payment that lifts a contact from 10 to 30 to start the run, and it does not.
- **Ruling:** this follows from scoring after matching, and moving scoring would mean re-creating engine_match_events. Accept the behaviour, and say it once in the filter row when the field is Score and the trigger is not "A score changes" (`step-card.tsx:676`): "This reads the score from before this event. To act when the score reaches a number, use the trigger A score changes."

**M6. The tests do not cover a staff update or delete of a rule.**
- **Where:** lead_scoring.test.sql l.119 covers only insert.
- **Fix:** add a check that staff `update scoring_rules set points = 50` changes 0 rows. RLS update gives 0 rows, not 42501, so assert the row is unchanged. Do the same for delete.

## Rulings on the report

### Deviations

| # | Ruling |
|---|---|
| D1 error_code filter | **Correct.** Kept, for the reasons above. |
| D2 estimate.accepted left out | **Accept.** Carry to Task 36 (lane 2): add it to the `scoring_rules` check (new migration), to `SCORING_KINDS` and to `WORDS`. |
| D3 Calendly uses appointment.booked; referral.received not scored | **Accept.** |
| D4 `score_events.points` = the rule's points, not the points applied after the floor | **Accept.** This is the plan's column. The card's note "A score never goes below 0, so some points taken away did not count" shows only when all reasons are listed (`!more`) and do not add up, which is correct. Showing the points applied would need a second column; not worth it now. |
| D5 blank points are not saved; no delete in the UI | **Accept.** A switched-off rule keeps its points, which is harmless. |
| D6 the filter allows eq/gte/lte; if/else also allows "is not" | **Accept.** Both are numbers that are never empty; the difference is harmless. |
| D7 no vars on Score changed | **Accept.** This is the right call for funding clients. |
| D8 design.spec.ts unchanged; nav tests updated | **Accept.** |

### Concerns

| # | Ruling |
|---|---|
| Engine events pass through apply_scoring | **Accept.** It costs one lookup on the `unique (client_id, event_kind)` index. |
| Score changed is matched in the next round | **Accept.** Cron runs every 30 s. |
| apply_scoring errors inside the matcher's subtransaction | **Accept**, once M2 is fixed. After that, the only error left on valid data is integer overflow at a score of about 2.1 billion, which is not reachable in practice. |
| Funding: the score shows on the staff contact page | **Accept.** It is staff-facing only; no placeholder, offer or customer text reads it. |
| Staff without the money grant see "+20 paid" | **Accept, no change.** This follows the precedent of EN159 / payments fix I1. For funding clients, every member already sees the timeline line "Payment received (Manual)": that a payment happened and when is not money data, the amount is. `score_events` stores rule points only, never an amount. Rule: no amount, invoice id or provider may ever be added to `score_events` or to the reasons. |
| Release note: migration 20261015075808 | **Noted.** |

## Design (impeccable critique, Operate mode)

**Strengths:**
- Each rule reads as a sentence.
- The one-click start card is clear.
- The contact card ("35 points", Why with signed reasons and dates in the client's time zone) is calm and easy to scan. Its +/− sign and its colour carry the same meaning, so colour is never the only cue.
- The staff view is read-only sentences.
- At 390 px the rows stack and there is no sideways scroll.

**Accessibility (WCAG):**
- `role="switch"` with a name per rule and `aria-checked`.
- A label for each select and each points input.
- `aria-invalid` and `aria-describedby`, and focus moves to the first bad field.
- The status message uses `role="status"`.
- "Why" is a native `<details>`.
- The switch is 44×24 and the select is 32 px tall; both meet 2.2 AA target size.

**Problems:** M3 and M4 above. Also, the empty page shows two primary actions at once ("Start with the suggested rules" and "Save rules"). That is acceptable, and dropping the "0" placeholder (M4) removes most of the confusion. One copy nit: the picker hint has no final full stop (fix it with I1).

## Fix round

1. **I1:** copy for "A score changes" in the trigger picker and the catalog describe, saying it starts on every change and to set re-entry to Never to start once. Optionally default to Never when this trigger is picked.
2. **M1:** add the `scoring_rules` label in `src/lib/audit/labels.ts`, plus a pgTAP audit-row check.
3. **M2:** add `for key share` on the rule lookup in `private.apply_scoring`. Use a new migration (or amend 20261015075808 if it has not been applied anywhere shared). Keep the grants and the trigger as they are.
4. **M3:** reject a signed or non-integer points entry on the client, or use `Math.abs`.
5. **M4:** drop the "0" placeholder.
6. **M5:** one line of help in the filter row when the field is Score and the trigger is not "A score changes".
7. **M6:** pgTAP checks that staff update and delete on `scoring_rules` change nothing.

**Carries:**
- **Task 36:** add estimate.accepted (D2).
- **Next action that emits a scored kind:** pass `caused_by_enrollment_id` into the Score changed event.
- **Next engine_match_events re-creation:** the Task 31b M2 carry stays open.
