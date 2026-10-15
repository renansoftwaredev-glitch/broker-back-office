# Task 71 fix round 1 report (lane 1)

**Status: DONE**

Branch feat/automation-engine, not pushed. This round covers I1 and M1 to M6 from task-71-review.md.

## Commits
| Hash | Subject |
|---|---|
| 49817aa5 | fix(db): the scoring trigger locks the rule it applies, so a rule deleted at that moment never sets the event aside (Task 71 review M2, M1, M6 tests) |
| fa6c3945 | fix(scoring): "A score changes" says it starts on every change and new workflows from it run once; signed points refused in words; no grey 0; a score filter on another trigger says it reads the score before the event; rule changes read in words in the audit log (Task 71 review I1, M1, M3, M4, M5) |

## Fixes
- **I1: "A score changes" starts on every change**
  - The picker's description (`trigger-picker.ts`) now reads: "Their score goes up or down. Add a filter like Score is at least 50. It starts on every change, so set Runs again to Never to start once per contact." "Runs again" is the builder's own name for the setting; the missing full stop is fixed.
  - The catalog spec has a `help` line, shown under the trigger in the builder: "It starts on every change of score that passes its filter. To start once per contact, set Runs again to Never."
  - The default is now Never for this trigger:
    - New `newReentry(kind)` in `trigger-picker.ts`.
    - `createWorkflow` (Build your own) uses it: a new workflow from "A score changes" gets `reentry: "never"`; every other trigger keeps "after_end".
    - Changing the trigger on a workflow that already exists does not change its re-entry, since that setting is the owner's own choice.
- **M1: audit label**
  - `scoring_rules: "a scoring rule"` added to `SETTINGS` in `src/lib/audit/labels.ts`. The three actions now read "Added / Changed / Deleted a scoring rule".
  - pgTAP: an admin's rule change writes one `settings.scoring_rules.update` row with the admin as actor and the new points.
- **M2: rule lock**
  - New migration `20261015084337_lead_scoring_rule_lock.sql`, made with `npx supabase migration new`.
  - It re-creates `private.apply_scoring` from its newest body (20261015075808) with `for key share` added to the rule select. That is the only change: `diff` shows the `create or replace` line and the lock.
  - The revoke is restated. The trigger is unchanged.
  - 20261015075808 was not edited.
  - pgTAP checks that the function holds the lock.
- **M3: signed points**
  - New pure helper `pointsOf(sign, typed)` in `scoring.ts`. It accepts only a whole number from 1 to 100 with no sign, and returns null otherwise.
  - The form refuses anything else with "Enter a whole number from 1 to 100, with no sign. Choose add or take away." and moves focus to the field. "take away" with "-5" no longer saves +5.
- **M4: placeholder**
  - The grey "0" placeholder is removed from the points boxes.
- **M5: score filter on another trigger**
  - New pure helper `scoreFilterNote(trigger, field)`.
  - `FilterRows` takes an optional `trigger`. The builder passes the trigger's kind; bulk add and bulk send pass none, because a list reads today's score.
  - A Score condition on any trigger but "A score changes" shows: "This reads the score from before this event. To act when the score reaches a number, use the trigger A score changes."
- **M6: staff writes**
  - pgTAP checks that staff `update … returning id` and `delete … returning id` on `scoring_rules` return no rows.
  - A superuser check then shows the rules hold the admin's changes and none of staff's.

## Tests seen failing first
- **Unit:** these 7 failed before the fix:
  - scoring.test.ts "fix round 1": I1 picker and help, I1 `newReentry`, M3 `pointsOf`, M5 `scoreFilterNote`;
  - workflows.test.ts: the new score-changed case expecting `reentry: "never"`;
  - labels.test.ts: the new label test, and the settings count 37 → 40.
- **The fix also changed lists of known items in existing unit tests** (the reviewer asked for none of these):
  - labels.test.ts: the list of known codes gains `scoring_rules`.
  - registry.test.ts: the triggers that have help are now `contact.score_changed` and `review.received`.
- **pgTAP:** "apply_scoring locks the rule it applies" failed before the new migration (38/39).
- **pgTAP checks that passed at once:**
  - The M1 audit-row check and the M6 staff update/delete checks passed at once. The behaviour was already right (the audit trigger and RLS); these checks only add coverage.
  - For M1, the check that failed first is the unit label test.
- **E2E:** I added the M3 and M4 checks to scoring.spec.ts after the code change, so they were not seen red. The unit `pointsOf` test covers M3's logic.

## Exact counts (final gate, after `supabase db reset` + `npm run seed:packs` + `npm run demo:seed`)
| Check | Result |
|---|---|
| `npm run test:db` | 114 files, 5616 tests, PASS (lead_scoring 39) |
| `npm test` (unit) | 219 files, 5156 tests, all passed |
| `npm run test:int` | 65 files, 589 tests, all passed |
| `npm run typecheck` | clean |
| `npm run lint` | 0 errors; 1 warning that was already there (`.superpowers/.../mock-src/partners.mjs`) |
| `npm run build` | compiled successfully |
| `npm run gen:types` | no content diff |
| E2E scoring + workflows + design + navigation + clients-contacts | 106 passed (8.5 min), one run |
| `npm run demo:reset` | run at the end |
| Impeccable detector on scoring-rules-form.tsx and step-card.tsx | `[]` |

Unit and e2e were never run at the same time.

## Screenshots
All in `LEDGER\design\built\71\`.
- **Re-shot:**
  - `scoring-empty-1440.png` and `scoring-empty-390.png`: empty boxes, no grey 0.
- **New:**
  - `builder-score-filter-1440.png` and `builder-score-filter-390.png`: the trigger "Payment received" with filter Score is at least 30, and the M5 note under it.
  - `builder-score-trigger-1440.png` and `builder-score-trigger-390.png`: the trigger "Score changed" with its I1 help line.
- **Unchanged and not re-shot:** the rules, staff and contact-card screenshots. Those screens did not change, except the missing placeholder in an empty box.

The temporary screenshot spec was deleted and never staged.

## Deviations
- **Re-entry default only on create.** Never is set when a workflow is created from "A score changes" (createWorkflow). Switching an existing workflow's trigger to it in the builder leaves "Runs again" as it is. The help line under the trigger says what to set.

## Concerns
- None new. The review's carries stand:
  - **Task 36:** add estimate.accepted.
  - **The next action that emits a scored kind:** pass `caused_by_enrollment_id`.
  - **The next engine_match_events re-creation:** the Task 31b M2 carry.
- **Release note:** migrations 20261015075808 and 20261015084337.
