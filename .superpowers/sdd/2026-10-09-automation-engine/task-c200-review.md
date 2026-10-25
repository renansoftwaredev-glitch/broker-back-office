# Task C200 + C198 review

Branch `feat/lane2-c200` at 53e4afd8, rebased onto feat d3e0ca93 (5 own commits: bfa9316f, 865e2bf4, 0439e781, 492bf311, 53e4afd8).
Read: the brief, the report, the package diff, and the code around it (`step.ts` placeholderContext/render, `placeholders.ts`, `needs.ts`,
`one-off.ts`, `test-run.ts`, `actions/workflows.ts` test run, `booking/links.ts`, R5b-3's migration 20261025001057, `booking-after.test.ts`
at HEAD and at d3e0ca93).
Run: `vitest run` on `tests/unit/automation/placeholders.test.ts`, `tests/unit/packs/content.test.ts`,
`tests/unit/packs/template-quality.test.ts` and `tests/unit/form-method.test.ts`: 4 files, 309/309 pass. Nothing else was run (no int, no
pgTAP, no e2e).

## The rebase resolution (booking-after.test.ts): right

- Imports: `leadOnPage` (R5b-3 fix round 2) and `isZone` (C200's gate fix) are both kept, and `isZone` is exported from
  `src/lib/booking/words.ts:208`.
- The quiet-hours test keeps fix round 2's set-up as it is on d3e0ca93: each booker is saved as a lead first with `leadOnPage`, the
  appointments are `maraAt`/`leeAt`, and the zone check on the leads' contacts stays. C200's assertions sit on top of it: both emails go at
  once, Lee's text goes, and Mara's run waits at `n_conftext`, read by `maraAt!.id`.
- The emails still reach the lead contacts. `booking_page_book` fills the email a lead lacks with
  `email = coalesce(k.email, v_email)` (20261025001057:633), so the "Has an email" branch is taken for both.
- After removing Asia/Kolkata, the zone list's largest gap is 4 hours (Shanghai +8 to Dubai +4). That is less than the 6-hour windows
  (01 to 07 and 13 to 19), so `zoneWhere` always finds a zone.
- Not verified by running. Before merge, run `booking-after.test.ts` alone once against the rebased base.

## Spec compliance

| Brief item | Status |
|---|---|
| Change links in the confirmation and 3-day reminder EMAILS, a line each | Done. `packs/shared/workflows.json`: `n_confmail`, the `n_confirm1` fallback, and the `n_remind72` fallback |
| The line is dropped when no change is open (no calendar, both switches off, past the window), built on the pay link's pattern | Done. `dropSentence` over `DROPPED_WHEN_EMPTY` (`placeholders.ts:124-144`); the engine makes each link only when `booking_change_states` says it is `open` (`step.ts:887-900`) |
| Texts keep "Reply R" | Done. Texts are unchanged and pinned (`content.test.ts`: no `_link}}` in the 3-day text) |
| Email confirmation plus the held text (m3) | Done, read as the booker's texts box per m3 and EN408 ("email + text when the box is ticked"). See note S1 |
| Template lint, `claimProblems`, no AI or tool names | Pass (template-quality and content tests run here) |
| Every pack +1 past feat; pins | Done. All 14 packs are exactly feat+1 (checked against d3e0ca93). No stale pins found in `tests`, `src` or `scripts` |
| `allowRescheduleHint` updated if R5b-3 landed | R5b-3 is now on feat, so keeping 492bf311 is right. `allowCancelHint` was updated the same way (consistent) |
| Tests: links when open, each closed case, email + held text, lint | Done. The int test covers both open, cancel off, reschedule off, both off, past the window, and staff-made (no calendar). pgTAP covers 11 cases. Unit tests cover the drop rule. The quiet-hours int test covers the email plus the held text |
| C198: no `method=` beside a function action; a scan of `src` | Done. 4 forms fixed, plus the `form-method.test.ts` scan. URL-action forms keep `method` |
| Migration via `supabase migration new` | Done (20261025104843, after R5b-3's 20261025001057) |

**S1 (note, not a finding).** The brief's words "When 'Confirm new bookers' is ticked" do not match m3. m3 and EN408 ("plus m3 email + text when
the box is ticked") are about the booker's texts box, and the implementer followed them (Deviation 2). That reading is the binding one.

The calendar's Confirm new bookers request is a different path, and it still goes by one channel:
`v_confirm := case when v_reminders then 'sms' else 'email' end` (20261025001057:698). If the controller meant that path, it is not built.
That is R5b-3's code, so it would need its own ruling.

## Findings

### Important

**I1. The Workflows list's Needs for Appointment reminders now says something false**
(`src/lib/automation/needs.ts:35`, `:119`, `:124-125`; cause `packs/shared/workflows.json:292`, `n_conftext`)
- **Cause.** `n_conftext` has no `email_fallback`, because its email went just before it. `workflowNeeds` counts the texts as emailed only
  when every `send_sms` has its own fallback (`texts.every(hasFallback)`). So for any client without texting, or before A2P approval, the
  template's Needs change:
  - from "Set up texting for this client (email goes until then)" and "Texts go by email until the texting registration is approved";
  - to "Set up texting for this client" and "Texts wait until the texting registration is approved".
- **Failure.** A new client is waiting weeks for its texting registration. It opens Workflows, the template gallery (`load.ts:251`) or the
  builder (`workflow-builder.tsx:264`) and reads that the reminders' texts wait. In fact:
  - the confirmation goes by email at once;
  - the 3-day, 24-hour and 2-hour texts go by email (gate 5, then the fallback);
  - nothing waits.

  The owner may hold back the most important no-show template on that false line. This task introduced the regression. The report saw it
  and left it open. No test pins this template's Needs.
- **Fix.** In `needs.ts`, treat a `send_sms` as emailed when it has a fallback, or when it comes right after a `send_email` in the same
  node list. This is the content test's own rule ("an email fallback, or follows its email"), and it also fixes Speed to lead (Task 100b).
  Add a unit test that pins Appointment reminders' Needs for:
  - a client with no texting: "(email goes until then)";
  - a client before A2P: "Texts go by email until …".

### Minor

**M1. A refused change-token write now sends the email without its open links, silently** (`src/lib/automation/step.ts:895-900`)
- **Cause.** C200 reads `booking_change_states` first, and a refusal of that read is a `DbError`, so the run takes the retry ladder. The
  `changeLinks` call after it keeps R5b-3's `catch`, which swallows everything except APP_URL_MISSING and LINK_SECRET_MISSING.
- **Failure.** `booking_change_issue` hits a transient error (40001, 57014, a dropped connection) while the change is open. `change`
  stays null, `renderText` now drops both lines, and the confirmation goes without the links. The message is final, so it cannot be put
  right later. Before C200, the null link failed the step with MISSING_VALUE and made a task, so someone saw it.
- **Fix.** In that `catch`, rethrow anything that is not a link failure as `new DbError("make the change links", error.code)`. The read
  just before it has shown the appointment is the client's, so BK006 cannot be the cause. Add a unit test, with a stub `db.rpc`, for both
  refusals: the state read and the token write.

**M2. A message made only of a closed change link's sentence goes out empty** (`src/lib/automation/placeholders.ts:144`,
`src/lib/automation/step.ts:950-955`, `src/lib/automation/one-off.ts:136-141`)
- **Cause.** C200 extends the pay link's drop rule to `{{appointment.reschedule_link}}` and `{{appointment.cancel_link}}` in every
  workflow, not only the pack's.
- **Failure.** A business's own "Need a new time? {{appointment.reschedule_link}}" text step, on a Calendly appointment, renders "". Neither
  `render` nor `contentCheck` refuses an empty body, so an empty text is sent and billed, with no opt-out words. The report names this
  concern; the pay link already behaves this way.
- **Fix.** In `step.ts` `render` (and in one-off's `render`), when a body field renders empty or only whitespace after the drops, return a
  failure (for example `NOTHING_LEFT`) or skip the step with a run-history line. Pin it with a unit test.

**M3. A test run of Appointment reminders never shows the link lines** (`src/lib/actions/workflows.ts:575`)
- **Cause.** The test run's context gives `links: { review: "[review link]", unsubscribe: "[unsubscribe link]" }` and no reschedule or
  cancel link.
- **Failure.** The two placeholders are now dropped when empty, so a test run of the pack's Appointment reminders shows the confirmation
  and 3-day emails without the lines. The owner concludes the emails carry no links. Before C200, a workflow with these placeholders at
  least showed "Would fail: missing value", so the test run was honest about them.
- **Fix.** Add `reschedule: "[reschedule link]", cancel: "[cancel link]"` to that context, as the other per-run links have. Better: read
  `booking_change_states` for the test's appointment, so the preview drops exactly what a real send would drop.

**M4. The new hints claim more than is true** (`src/lib/calendars/words.ts:25`, `:27`)
- **Cause.** The hints say the customer's "confirmation email and 3-day reminder email" carry the links, with no condition.
- **Failure.** Those emails exist only while the client's Appointment reminders workflow is on, and only when it is installed from the new
  pack version. The 3-day reminder goes by email only when its text cannot go. An owner on a client that ticked texts, or with no
  reminders workflow, reads the hint and expects links the customers never get. EN408 asked for the hint to be true.
- **Fix.** Name the source and the condition, for example: "…the confirmation page, and the Appointment reminders emails (the
  confirmation, and the 3-day reminder when it goes by email), link to…".

## Checked and fine

- **Migration `20261025104843_booking_change_states.sql`:**
  - one new definer, `language sql stable security definer set search_path = ''`, with every name schema-qualified;
  - it reuses `private.booking_change_state`, the change pages' own rule, with the same joins as `booking_change_view`, so the email and
    the page cannot disagree;
  - revoked from `public, anon, authenticated, service_role`, then granted to `service_role` only;
  - no overload; not a re-creation of an older function, so no body or grants to carry.
- **pgTAP (11):**
  - each state case;
  - another client's appointment returns null;
  - a client in Deleted returns null;
  - exactly one signature;
  - the privileges, `prosecdef` and `proconfig`.

  The report says the three SQL mutants (no client filter, no Deleted filter, cancel always open) are killed. The matching assertions are
  there.
- **Engine:**
  - `scopedDb.rpc` sets `p_client_id` from the run;
  - a null answer gives no links;
  - a token is made only when at least one change is open, and each link only while its own change is open;
  - stored copies are masked (`redact.ts:43-46`), and the int test checks that.
- **Links:** they go through `appUrl` (`booking/links.ts:31`).
- **Client-facing words:** "To pick a new time online:", "To cancel online:" and "confirm it by email and text". No AI or tool names.
- **The int links test would fail if the logic broke:**
  - it asserts both the full link line and the line's absence, for the confirmation and the 3-day email;
  - the "Links one" and "Links other" cases kill a state-blind engine;
  - "Links none" pins the email as it read before the links.
- **The C198 scan:** brace-aware; allows only URL-shaped actions; fails on any `method=` beside a function action. The fixed forms change
  no behaviour, because React submits a function action by POST.
- **Accessibility:** no structural UI change (hint text, and four `method` attributes removed).

## Notes outside this diff

- Asia/Kolkata refused by `isZone` (report concern): booking pages and `CONTACT_ZONES` take their zones from this runtime's
  `Intl.supportedValuesOf`, which lists `Asia/Calcutta`. A visitor whose browser reports `Asia/Kolkata` gets "Choose a time zone". This is a
  real booking-page bug, worth its own task: canonicalize IANA aliases.

Spec: ✅
Quality: changes needed
