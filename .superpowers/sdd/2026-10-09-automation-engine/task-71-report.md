# Task 71 report (lane 1): lead scoring

**Status: DONE_WITH_CONCERNS**

Branch feat/automation-engine, not pushed.

## Commits
| Hash | Subject |
|---|---|
| 83473767 | feat(db): lead score rules, scores kept outside contacts with the events that made them, and the score as a list filter (Task 71) |
| 3ae492fe | feat(scoring): lead score rules as sentences, scores with their reasons, score filter and trigger |
| 21bb5d2a | test(scoring): an owner starts scoring in one click, a payment shows on the contact's score with its reason; the form starts again from the suggested rules |

## What was built, file by file

### Database (83473767)
- **`supabase/migrations/20261015075808_lead_scoring.sql`**, made with `npx supabase migration new`.
- **`public.scoring_rules`**
  - Follows the client conventions.
  - `event_kind` check: appointment.booked, payment.received, link.clicked, message.replied, lead.received, review.received.
  - `points` is between -100 and 100 and never 0. `enabled` defaults to true.
  - `unique (client_id, event_kind)`.
  - Members select (`accessible_client_ids`). Insert, update and delete go through `admin_client_ids`.
  - Has `set_updated_at` and the settings audit trigger.
- **`public.contact_scores`**
  - One row per contact. `score >= 0`.
  - Composite foreign key to the contact, cascading on delete.
  - Members select only. The service role has full grants.
- **`public.score_events`**
  - Columns: contact (composite FK, cascade), `rule_id` (composite FK, `on delete set null (rule_id)`), `event_kind`, `points` (the rule's points) and `automation_event_id`.
  - `unique (client_id, automation_event_id, event_kind)`.
  - Indexes on (client_id, contact_id, id) and (client_id, rule_id).
  - Members select only.
- **`private.apply_scoring()`**
  - A security definer with `search_path=''`. Execute is revoked from public, anon, authenticated and service_role.
  - Runs from trigger `apply_scoring`: `after update of processed_at on private.automation_events when (old.processed_at is null and new.processed_at is not null and new.contact_id is not null and new.error_code is null)`.
  - Order of work:
    1. Looks up the client's enabled rule for the event's kind.
    2. Skips a contact that no longer exists.
    3. Inserts the `score_events` row with `on conflict do nothing`. If that adds no row, it stops, so each event scores once.
    4. Creates the score row if needed, then locks it (`for update`). Two events therefore never lose each other's points.
    5. Applies the points with a floor of 0 [A].
    6. Only when the score changed: updates it and inserts `contact.score_changed` (source `scoring`, external id `score:<event id>`, subject the contact, payload `{"match": {}}`, on conflict do nothing).
  - A rule change does not recount earlier events.
- **`public.contacts_in_segment`**
  - Re-created from its newest body, `20261011130111_segments_client_day.sql`. Grants restated, signature unchanged.
  - Three changes, each checked with `diff` against that body:
    - The field regex gains `score`.
    - A score condition must use `eq`, `gte` or `lte` with a JSON number; anything else is refused with 22023.
    - The `score` case reads `coalesce((select score from contact_scores …), 0)`.
  - One condition was narrowed so the number cast applies to custom fields only. The score has no text form; before this change, only custom fields could be numbers anyway.
- **Not re-created:** engine_match_events, send_gate, call_record, health_check. contacts.updated_at is never touched; pgTAP checks the contact row's `xmin`.
- **Tests:**
  - New `supabase/tests/lead_scoring.test.sql` with 33 tests: the plan's six plus re-processing, events with no rule, events set aside, deleted contacts, no Score changed event when the score does not move, each contact's own score, another client's rules, the checks, number-only filters, staff reading but not writing, nobody writing scores, and isolation from another agency.
  - `rls.test.sql`: fixture rows, plus the SELECT-only verbs for contact_scores and score_events.
  - `access.test.sql`: fixture rows for A, B and C.
  - `schema.test.sql`: grant matrix updated (read-only branch for contact_scores and score_events; scoring_rules on the default verbs).
- **`src/lib/database.types.ts`:** regenerated.

### App (3ae492fe, 21bb5d2a)
- **`src/lib/automation/scoring.ts`** (pure):
  - `SCORING_KINDS` and `scoringDoes`.
  - `SUGGESTED_SCORING_RULES` [A]: booked +10, paid +20, clicked +5.
  - `ruleSentence`, which handles "take away" and "1 point".
  - `reasonWords`, e.g. "+10 booked an appointment" or "−50 replied".
  - `scoringRulesSchema`: whole points from -100 to 100, never 0; each kind once; only the listed kinds.
- **`src/lib/actions/scoring.ts`** (`"use server"`). Both actions validate with zod, then call `requireClientAdmin`:
  - `saveScoringRules({ client_id, rules })` saves every rule in one upsert on `client_id,event_kind`.
  - `startSuggestedRules({ client_id })` upserts the suggested rules with `ignoreDuplicates`, so an existing rule is kept.
- **`src/components/scoring-rules-form.tsx`:**
  - Owners and admins see one form with a row per kind: "When someone pays, [add | take away] [20] points." and an on/off switch. All rows are saved together.
  - A rule switched on with no points shows a field error and moves focus to that field.
  - When there are no rules, a "Start scoring with one click" card appears above the form.
  - Staff see the rules as sentences with On/Off and no controls.
  - The status message uses `role="status"`.
- **`src/components/contact-score.tsx`:**
  - Shows "35 points" in large type.
  - Under the "Why" collapsible: one line per scoring event, e.g. "+20 paid · Oct 14", in the client's time zone. Up to 20 are shown, with "Showing the latest 20" when there are more.
  - Explains the 0 floor when the reasons do not add up to the score.
  - With no rules, it says scoring is not set up and links to Settings → Scoring.
- **`src/app/(app)/clients/[clientId]/settings/scoring/page.tsx`:** the new settings page.
- **`src/lib/nav.ts`:** "Scoring" added to Sales setup, visible to every member (EN16).
- **Contact page:** a "Score" section in the left column, under Details. It needs three extra reads in the existing `Promise.all`.
- **`src/lib/segments/schema.ts`:** the field `score` takes a number with is, at least or at most.
- **`src/lib/automation/conditions.ts`:**
  - `CONDITION_FIELDS` gains `contact.score` ("Score", number).
  - `loadFacts` reads `contact_scores`, giving 0 when there is no row.
- **`src/lib/automation/catalog.ts`:** trigger `contact.score_changed`, labelled "Score changed", subject contact, no params; it describes itself as "A contact's score changes".
- **`trigger-picker.ts`:** "A score changes" in the Contacts group, with search words "lead scoring points hot engaged".
- **`workflow-icons.tsx`:** Gauge icon for the new trigger.
- **`step-card.tsx`:**
  - The trigger filter rows offer "Score" with is at least / is at most / is, and a "Points" number field.
  - The if/else operators for `contact.score` are at least / at most / is / is not, never empty.
- **`packs/describe.ts`:** describes a score filter as "Score".
- **Tests:**
  - New `tests/unit/automation/scoring.test.ts`.
  - New `tests/integration/scoring.test.ts`.
  - New `tests/e2e/scoring.spec.ts`.
  - Updated `registry.test.ts`, `gallery.test.ts` (the new trigger's samples), `nav.test.ts` and `navigation.spec.ts` (Scoring is a settings page).

## Exact counts (final gate, after `supabase db reset` + `npm run seed:packs` + `npm run demo:seed`)
| Check | Result |
|---|---|
| `npm run test:db` | 114 files, 5610 tests, PASS |
| `npm test` (unit) | 219 files, 5151 tests, all passed |
| `npm run test:int` | 65 files, 589 tests, all passed |
| `npm run typecheck` | clean |
| `npm run lint` | 0 errors; 1 warning that was already there (`.superpowers/.../mock-src/partners.mjs`) |
| `npm run build` | compiled successfully |
| `npm run gen:types` | no content diff |
| E2E scoring + workflows + design + navigation + clients-contacts | 106 passed (9.4 min), one run |
| `npm run demo:reset` | run at the end |
| Impeccable detector on scoring-rules-form.tsx, contact-score.tsx and the page | `[]` |

Unit and e2e were never run at the same time.

## Tests seen failing first
- **pgTAP `lead_scoring.test.sql`:** failed with `relation "scoring_rules" does not exist` (0/33). After the migration it passed 33/33.
- **pgTAP `rls`, `access`, `schema`:** each failed on the new tables (no fixture rows, policy verbs and grant matrix). They passed after the test updates.
- **Unit `scoring.test.ts`:** failed because the module was missing. It passed after implementation.
- **Integration `scoring.test.ts`:**
  - The first test failed with `expected +0 to be 10` while the `apply_scoring` trigger was temporarily disabled. It passed with the trigger re-enabled.
  - The branch test was written after the conditions change. It was not seen red.
- **E2E `scoring.spec.ts`:** the first run failed. It caught a real bug: after "Start with the suggested rules" the form kept its blank state. Fixed with a `key` that remounts the form when rules first appear. The second run passed 2/2.

## Design (impeccable, Operate, mock first)
- There is no PRODUCT.md or DESIGN.md, so the incumbent system (95–97 look, settings menu from 96f) is the authority. This is an extension, not a new world.
- The skill's one-time question to the user was not asked: this session is an implementer and may not message anyone. I proceeded on the brief.
- **Mock:**
  - Source: `LEDGER\design\mock-src\scoring-71.mjs`, renderer `scoring-71-render.mjs`.
  - HTML: `LEDGER\design\mock-scoring.html`, `-empty.html` and `-contact.html`.
  - PNGs at 1440 and 390: `LEDGER\design\mocks\71\`.
- **Built screenshots, in `LEDGER\design\built\71\`:**
  - `scoring-empty-{1440,390}`, `scoring-rules-{1440,390}` and `scoring-staff-{1440,390}` (full page).
  - `contact-score-{1440,390}` (viewport) and `contact-score-card-{1440,390}` (the card with Why open).
  - No sideways scroll at 390 (checked in the temporary spec).
  - The temporary spec was deleted and never staged.
- **Differences from the mock:**
  - The add / take away control is a native select, consistent with other forms.
  - The suggested-rules copy drops "not rules of thumb from anywhere else".

## Deviations
1. **Events set aside are not scored.** The trigger's WHEN also requires `new.error_code is null`. Without it, a client in Deleted (CLIENT_DELETED) or a set-aside event would score. The plan's WHEN did not name it.
2. **estimate.accepted is not in the kinds.** It is not emitted on feat (Task 36, lane 2), so it is left out, with a one-line note in the migration and in `scoring.ts`. Task 36 must add it to the check and to `SCORING_KINDS`.
3. **Calendly needs no kind of its own.** Its bookings go through `appointments` and emit `appointment.booked`. `referral.received` is not scored.
4. **`score_events.points` stores the rule's points, not the points actually applied after the floor.** The plan's column is used as written. The contact card says "A score never goes below 0, so some points taken away did not count" when the reasons do not add up.
5. **A rule with blank points is not saved, and switching one on needs points.** A disabled rule whose points are cleared keeps its stored points; there is no delete in the UI. The plan's input carries points on every row, and a blank row has none to carry.
6. **The `score` filter allows `eq`, `gte` and `lte` only** (the plan's list), with a JSON number. The if/else condition also offers "is not", as for any number.
7. **The Score changed event carries no vars.** There is no `{{event.score}}`, so the score cannot leak into a message, including a funding client's.
8. **design.spec.ts did not need a change.** Task 96 replaced the settings tab row with a grouped home, so the plan's "tabs 11 → 12" assertion no longer exists. The current tests that list settings pages (`nav.test.ts`, `navigation.spec.ts`) were updated instead.

## Concerns
- **The engine's own events pass through `apply_scoring`.** Each processed event with a contact costs one indexed rule lookup. When the kind has no rule, nothing more happens.
- **Scoring needs a second matcher round.** The Score changed event made during one round is matched in the next. The e2e/int tests call the tick twice; the cron does this by itself every 30 seconds.
- **`apply_scoring` runs inside the matcher's per-event subtransaction.** An unexpected error there would set the event aside, or stall the batch for classes 42, XX and 0A, like any other matcher error. The trigger has no write that can fail on valid data except a cascade race, which the matcher's `for key share` contact lock prevents.
- **Funding:** the score shows on the staff contact page for every pack. No placeholder, offer or customer-facing text reads it.
- **Staff with no money grant can see "+20 paid"** on a funding contact's score. It shows the rule's points, never an amount. Accepted as not money data; flag if the reviewer disagrees.
- **Release note:** migration `20261015075808_lead_scoring.sql`.
