# Task 71 re-review 1: lead scoring, fix round 1

This checks commits 49817aa5 and fa6c3945, on top of 21bb5d2a. It was read-only: I read the diff, the new migration and the builder code. I ran no tests and relied on the report's counts.

**Verdict: Approved.** The fix round closes I1 and M1–M6. Nothing new is broken, and there are no new findings.

## Fixes

**I1: "A score changes" runs again on every change.** Closed.
- The picker's description now says it starts on every change and to set Runs again to Never (`src/lib/automation/trigger-picker.ts:19`). It ends with a full stop.
- The catalog gives the trigger a `help` line (`src/lib/automation/catalog.ts:570`). The builder shows it under the trigger (`workflow-builder.tsx:1074`).
- "Runs again" and "Never" are the builder's real words (`workflow-builder.tsx:48`, `:972`).
- `newReentry` (`trigger-picker.ts:86`) is used by `createWorkflow` (`src/lib/actions/workflows.ts:109`). A new workflow made from this trigger runs once per contact, and every other trigger keeps after_end.

**Deviation: switching an existing workflow to this trigger keeps its re-entry setting.** Accept.
- Changing the setting silently would overwrite the owner's own choice.
- The help line under the trigger says what to set.

**M1: audit log in plain words.** Closed.
- `scoring_rules: "a scoring rule"` (`src/lib/audit/labels.ts:22`).
- pgTAP (lead_scoring.test.sql:134) checks that an admin's change writes one `settings.scoring_rules.update` row, with the admin as actor and the new points.

**M2: rule lock.** Closed.
- The new migration `20261015084337_lead_scoring_rule_lock.sql` re-creates `private.apply_scoring` from its newest body, 20261015075808.
- I compared the two bodies with `diff`. The only differences are `create` → `create or replace` and `for key share` on the rule select.
- The revoke from public, anon, authenticated and service_role is restated. The trigger is not touched and still calls the same function, with the same signature and WHEN clause.
- 20261015075808 was not edited.
- The pgTAP check at l.136 is a text match on `pg_get_functiondef`. That is weak, but it is enough for a one-line lock.

**M3: signed points.** Closed.
- `pointsOf` (`src/lib/automation/scoring.ts:46`) accepts only 1–100 typed without a sign. "-5", "2.5", "0" and "1000" all give null.
- The form (`scoring-rules-form.tsx:97–100`) shows the error in words and moves focus to the field. The saved points now come from `pointsOf`, so the old `*-1` path is gone.
- The e2e test covers "take away" with "-5".

**M4: the grey "0" in empty points boxes.** Closed. The placeholder is removed, and the e2e test checks the attribute is gone.

**M5: a score filter on another trigger.** Closed.
- The rule is `scoreFilterNote` (`scoring.ts:55`). It shows the note only when the field is Score and the trigger is set and is not "A score changes".
- `FilterRows` shows the note (`step-card.tsx:668`, `:687`). The trigger panel passes `trigger.kind` to it (`workflow-builder.tsx:1081`).
- Bulk add and bulk send pass no trigger, so they show no note. That is right, because those read today's score.
- The note is a plain `<p class="meta">` inside the condition row. It is not tied to the field with `aria-describedby`. That is acceptable for advice that is not an error.

**M6: staff writes to rules.** Closed.
- pgTAP `is_empty(update … returning id)` and `is_empty(delete … returning id)` for staff (l.121–122).
- A superuser check then confirms the rules hold the admin's change and none of staff's.

## Nothing new broke

- **No new access paths.** The fix round adds no grants or policies, and it does not touch send_gate, call_record, health_check, engine_match_events or contacts_in_segment.
- **Changes to other tests are limited.** The edits to existing unit tests (labels count, registry triggers with help) only cover the new label and help line.
- **Report's counts:** the gate in the report is green: test:db 5616, unit 5156, int 589, e2e 106, typecheck, lint and build.

## Carries (unchanged)

- **Task 36:** add estimate.accepted to the `scoring_rules` check, to `SCORING_KINDS` and to `WORDS`.
- **The next action that emits a scored kind:** pass `caused_by_enrollment_id` into the Score changed event.
- **The next engine_match_events re-creation:** the Task 31b M2 carry.
- **Release note:** migrations 20261015075808 and 20261015084337.
