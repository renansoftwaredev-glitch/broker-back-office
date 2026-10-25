# Task C200 + C198 report: change links in the booking emails, the email confirmation beside the text, and the form method clean-up

Lane 2, `feat/lane2-c200` (pushed, tip 2ceb9895), stack 563xx, app 3200. Rulings EN408, EN410. One migration,
`20261025104843_booking_change_states.sql` (made with `npx supabase migration new booking_change_states </dev/null`).

## The base: R5b-3 had not landed, so it is under this branch

C200 needs R5b-3's code: the `{{appointment.reschedule_link}}` and `{{appointment.cancel_link}}` placeholders, `changeLinks`,
`private.booking_change_state` and the change pages. R5b-3 was not on origin feat (still a628175d at the start, and again before the push).
So the branch is a628175d plus lane 1's 12 local R5b-3 commits, cherry-picked unchanged (008157ff..f4b61a30 minus the sdd handoff
42430afb; no conflict). C200's and C198's own commits sit on top of them.

| Commit | What |
|---|---|
| f2a82dc1 … 3e646a12 | lane 1's R5b-3 (63afeed3 … f4b61a30), cherry-picked, not changed |
| 99a22bab | C198: no `method="post"` beside a function action; the unit scan |
| bcd525a8 | C200 db: `booking_change_states`; pgTAP `booking_change_states` (11); types |
| d06e4d76 | C200: the change links in the confirmation and 3-day reminder emails, dropped when closed; the email confirmation beside the text; every pack +1; tests |
| 3563108d | C200: the reschedule and cancel hints (EN408) |
| 2ceb9895 | gate fix: the R5b-3 quiet-hours int test picks only zones the page offers (below) |

**To bring onto feat once R5b-3 lands:** `git cherry-pick 99a22bab bcd525a8 d06e4d76 3563108d 2ceb9895`.
- If R5b-3's migration is re-stamped later than 20261025104843, this migration must be re-stamped after it. It calls
  `private.booking_change_state`, which R5b-3 creates.
- If the fix round changes R5b-3 again, expect conflicts in `booking-after.test.ts`, `/b/confirm/[token]/page.tsx` and
  `calendars/words.ts`.
- 3563108d (the hint) is the brief's "only if R5b-3 has landed" item. It is its own commit, so it can be left out.

## C198 (forms that use a function action)

Every `<form>` in `src` with a function action and `method=` (a brace-aware scan):
- `/b/confirm/[token]`;
- the partner portal's referral search (`partners/[code]/referrals`);
- `referral-form.tsx`;
- `tin-form.tsx`.

R5b-3's cancel form was already fixed (a5b92fbe). Forms posting to a URL (route handlers, GET filters) keep their method.

`tests/unit/form-method.test.ts` scans every `src/**/*.tsx` form and fails on a `method=` beside an action that is not a URL. URL shapes:
template or quoted string, `partnerPath(`, `invitePath(`, `base`, `signOut.action`. It failed first on the 4 forms, then passed.

Next 16's forms guide (`node_modules/next/dist/docs/01-app/02-guides/forms.md`) was read first: a function action takes no method.

Dev server log, partners + booking-page + booking-after, the same specs before and after:

| Run | Result | "A tree hydrated but some attributes … didn't match" | React's "Cannot specify a encType or method for a form that specifies a function as the action" |
|---|---|---|---|
| Before (the 4 forms restored in the working tree only) | 16/16 | 3 (the partner referrals page) | 4 |
| After | 16/16 | 0 | 0 |
| Whole e2e (after) | 478/478 | 3, all in `design.spec.ts` screenshots (`caret-color:"transparent"`, Playwright's caret hiding; R5b-3's run had these 3 too) | 0 |

No e2e posts the `/b/confirm` form, so its fix rests on the scan.

## C200

### The links, only while the change is open (EN408)

- **New definer:** `public.booking_change_states(p_client_id, p_appointment_id)` returns `{cancel, reschedule}`, each `open`, `closed`
  or `expired`.
  - It uses `private.booking_change_state`, the change pages' own rule, so the email and the page cannot disagree.
  - It is null for another client's appointment or a client in Deleted.
  - Read-only; one signature; `search_path = ''`; service role only.
  - It is a new function, not a re-creation of one of lane 1's functions.
- **The engine (`placeholderContext`, step.ts):** when a text names a change link, it asks `booking_change_states` first.
  - It makes the token (`changeLinks`) only when one change is open, and gives each link only while its own change is open.
  - A database refusal of the read is a `DbError`, which goes to the engine's retry ladder.
- **The drop (`renderText`):** the pay link's sentence rule (`dropPayLinkSentence`) is now `dropSentence` over `invoice.pay_link` and
  the two change links. The sentence or line of a link with no value is taken out, and the rest goes.
- This changes R5b-3's placeholders for every workflow, not only the pack's. A business's own message with a closed change now loses
  that sentence. Before, it sent a link to a page that said "closed".

### The template ("Appointment reminders", shared, so all 14 packs)

**The confirmation** is now an if/else, "Has an email" (`contact.email` not empty):
- **With an email:**
  - `n_confmail`: the email at once (no quiet hours for email). On fail it makes a task.
  - `n_conftext`: the same text as before, with no email of its own. It keeps to quiet hours and consent. On fail it continues, so a
    booker who left the texts box empty gets the email only, never a task or a second email.
- **Without an email:** `n_confirm1` as before, the text with its email in its place.

**The links** are two lines at the end of the confirmation email and of the 3-day reminder's email:
- `To pick a new time online: {{appointment.reschedule_link}}`
- `To cancel online: {{appointment.cancel_link}}`

Each line is its own sentence, so each is dropped on its own. With both dropped, the email reads as it did before.

**Texts are unchanged.** They carry no link, and the 24-hour text keeps "Reply C to confirm or R to reschedule".

**Other changes:**
- The gallery words say "confirm it by email and text".
- The hints (3563108d) now say the confirmation email and the 3-day reminder email carry the links, beside the confirmation page.
- **Every pack is one version up:** appointment 17, b2b 15, consult 16, job-estimate 17, membership 16, visit 17, ai-agency 19,
  credit-repair 14, funding 16, hvac 18, law-firm 16, med-spa 3, plumbing 18, roofing 18.
- **Pins:** `content.test.ts` (versions, med-spa 3), `design.spec.ts` (HVAC v18), `settings.spec.ts` (hvac/18, funding/16),
  `proposals/build.test.ts`.
- **Template lint** (Task 100, `template-quality.test.ts`) and `claimProblems` (content tests): both pass. Every rule passes on every pack.
- **Reminder caps** (sms 4, email 2): the longest path is 4 texts and 1 email.

**On the brief's "When 'Confirm new bookers' is ticked":** I built it per EN408 and m3. The box is the booker's texts box (the
transactional consent), not the calendar's Confirm new bookers switch. So:
- a booker with an email gets the email always, and the text when they ticked the box;
- Confirm new bookers' hold (R5b-3) still holds the whole template until the booking is confirmed (pinned by the R5b-3 int test, which
  still passes).

The booking page's own words already said "By text and email" for the ticked box.

## TDD and mutation evidence

- **Unit (placeholders):** the 3 new drop tests failed first (each closed one, none open, a sentence inside a line), then passed. The
  "both open" test passed from the start.
- **pgTAP:**
  - It ran first against R5b-3's migration without mine: 0/11 (no such function). Then 11/11.
  - SQL mutants, each applied with `create or replace` and restored:
    - no client filter: killed (test 8);
    - no Deleted filter: killed (test 9);
    - cancel always open: killed (tests 2, 3, 6).
- **Int:**
  - The new links test ran on the template change alone (no engine change yet): it failed at "Links one" (the closed cancel link was
    there). After the engine change it passed.
  - A mutant that gives the reschedule link whatever its state: killed by the added "Links other" case. Restored, it passes.
- **Unit (`form-method.test.ts`):** failed on the 4 forms, then passed.

## Tests changed for the new behaviour

- **`booking-after.test.ts`:**
  - **The quiet-hours test:** both bookers now get the email at once, Lee's text goes at once, and Mara's run waits at `n_conftext`
    until her 9 AM.
  - **New:** "the pack's confirmation and 3-day reminder emails carry each change link while it is open, and leave its line out
    otherwise". It covers:
    - both open;
    - cancel off;
    - reschedule off;
    - both off;
    - past the window (720 hours);
    - a visit the team made (no calendar).

    It checks the confirmation and the 3-day email of each, and that the stored copies are masked ("[reschedule link]", "[cancel link]",
    no token).
- **`booking-page.test.ts`:** Mara (texts box ticked) gets an email and the text; Bo gets the email only.
- **`templates-sms.test.ts`:**
  - "C confirms…": one email beside each confirmation text.
  - "moving a cancelled…": one email.
  - EN146 early visit: the confirmation's text is skipped (VISIT_STARTS_FIRST) after its email; only the 2-hour reminder has the
    blocked → email line.
- `templates-e2.test.ts` and the other int files needed no change: their contacts have no phone, so the email counts stay the same.

## Gate

Lock `Worktrees\e2e.lock` ("lane 2 C200+C198 gate"), 07:08:35 to 08:32:40. Lane 1 released it at about 07:08.

| Step | Result |
|---|---|
| db reset, seed:packs, demo:seed | ok (14 new pack versions seeded) |
| C198 before-run, then demo:reset | 16/16 (partners, booking-page, booking-after); 3 mismatches, 4 method errors |
| C198 after-run (the gate's focused e2e), then demo:reset | **16/16**; 0 and 0 |
| test:db | 164 files, **7959/7959** PASS |
| unit | 297 files, **6363/6363** (32 s) |
| int (verbose: `LEDGER\task-c200-int.log`) | 88 files, **916/917** (1217 s). 1 failure, see below. Rerun alone after the fix: `booking-after.test.ts` **7/7** |
| typecheck | pass |
| lint | 0 errors, 2 warnings (the two `.superpowers` mock-src files, as before) |
| build | pass |
| gen:types | no diff |
| e2e, whole suite, one run | **478/478** first run, 44.6 min (07:47 to 08:32). CPU sampled every minute: 23% to 99%, median 67% |
| demo:reset | ok |
| push | `feat/lane2-c200` → origin, 2ceb9895 |

### The one int failure

The R5b-3 quiet-hours test refused its second booking with "Choose a time zone".
- **Cause:** the test's zone list has `Asia/Kolkata`. This Node's `Intl.supportedValuesOf("timeZone")` lists India as `Asia/Calcutta`, so
  the page's `isZone` refuses `Asia/Kolkata`.
- **When it fails:** only while Kolkata is the first zone in its 13:00–19:00 window, about 11:00 to 13:30 UTC. The suite ran at 11:21 UTC.
  Lane 1's gate ran earlier and picked Shanghai.
- **Not this task's code.** It reproduced alone every time.
- **Fix (2ceb9895, test only):** the list is filtered by the page's own `isZone`.

### Watch rows

C197 (`calls-dialer.spec.ts:169`) passed. C180, C183 and C184 (reply-suggest after midnight) did not show; the run was 07:47 to 08:32
local.

## Deviations

1. **The branch carries R5b-3**, cherry-picked unchanged (above). Without R5b-3 the links do not exist.
2. **"Confirm new bookers is ticked" read as the texts box** (EN408, m3). See C200.
3. **One new definer**, not a TypeScript copy of the state rule. scopedDb cannot call `booking_change_view` (no `p_client_id`), and
   copying `booking_page_open` into TypeScript would drift.
4. **The drop rule applies to every message**, not only the pack's (as the pay link's does). A message that names both links in one
   sentence loses the whole sentence when either change is closed. The pack keeps one line per link for this reason.
5. **2ceb9895 changes a test in lane 1's file** (the zone list), test only.

## Concerns

- **The Workflows list's Needs for Appointment reminders changes.** `n_conftext` has no email of its own (it follows its email, as Speed
  to lead's first text does). So `workflowNeeds` now says:
  - "Set up texting for this client" and "Texts wait until the texting registration is approved";
  - not "… (email goes until then)" or "Texts go by email until …".

  In fact the reminders' texts still go by email until then, and the confirmation's text is just left out. This is the same wording
  Speed to lead got in Task 100b. No test pins it for this template.
- **The booking page refuses `Asia/Kolkata`** (an app issue, not fixed here). The zones come from this runtime's
  `Intl.supportedValuesOf`, which lists `Asia/Calcutta`. A visitor whose browser reports `Asia/Kolkata` (newer ICU) would get "Choose a
  time zone". `CONTACT_ZONES` has the same issue. Worth a look: accept IANA aliases, or canonicalize.
- **An empty email can go.** A business's own message whose only content is a closed link's sentence renders empty and still goes. The
  pay link already behaves so; the unit test pins `{{invoice.pay_link}}` alone rendering "".
- **The state is read when the message renders.** The 3-day reminder shows only what is open then: a calendar changed between booking and
  reminder changes its email. This is wanted.
- **R5b-3 is still in review.** If it changes again, this branch's 12 picks are stale; the controller should take only the top 5 commits
  (cherry-pick list above).

## Proposals (unnumbered)

- `workflowNeeds`: count a text that follows its own email as emailed, so Speed to lead and Appointment reminders say "Texts go by email
  until the texting registration is approved". It is one rule, the content test's own ("an email fallback, or follows its email").
- Accept time zone aliases (`Asia/Kolkata` and `Asia/Calcutta`, `Europe/Kyiv` and `Europe/Kiev`, and the like) on the booking page and
  for contacts.

## Status

DONE_WITH_CONCERNS. C198 and C200 built test-first. Gate green after one test-only fix to a time-dependent R5b-3 test. Pushed
`feat/lane2-c200`, which carries R5b-3's 12 local commits under this task's 5 commits (the gate fix included).


## Fix round 1 (rulings EN422, EN423)

Lane 2, `feat/lane2-c200`, on 53e4afd8. Origin feat was still d3e0ca93, so no rebase was needed. Each fix's test was written first and run
on the code before the fix. Every one failed there (output below), then passed (EN413).

| Commit | Item |
|---|---|
| b27cfd16 | I1 (closes C203): `needs.ts` counts a text right after its own email in the same list as going by email |
| c542cad9 | M1 and M2: a refused change-token write is a `DbError`; a message with nothing left is skipped (workflow, test run) or refused (one-off) |
| 916f25e4 | M3: a test run shows the link lines, with sample links through `appUrl` |
| c644c6ba | M4: the reschedule and cancel hints say each link is there only while that change is open |
| 1a5195c6 | test only: the M1 test's stub answers typed (typecheck) |

EN423: "Confirm new bookers" stays as built. The calendar's own confirm request, which goes by one channel, is C204 and is not built here.

### I1: the Needs rule, not the words (`src/lib/automation/needs.ts`)

- **The rule:** `emailedTexts(def)` counts a `send_sms` as going by email when either holds:
  - it has an email fallback;
  - the node before it in its own list (`walkNodes`' `listPath`) is a `send_email`.

  This is the content test's rule ("an email fallback, or follows its email").
- **Where it applies:** `workflowNeeds` uses it for the texts ("(email goes until then)" and "Texts go by email until …"). It also uses it
  for a status-only client's refused texts ("This text goes by email").
- **C203:** the same rule fixes Speed to lead (Task 100b). Its pins now have the true words:
  - `tests/e2e/workflows.spec.ts`, in 3 places: the installed list, the gallery's "To set up", and the added draft;
  - `tests/unit/automation/load.test.ts`, in 2 places (its draft is an email, then a text).
- **Test:** `needs.test.ts`, "a text right after its own email counts as going by email …". It covers:
  - an email, then a text;
  - an email in a branch before the text, which does not count;
  - the hvac pack's Appointment reminders with no texting;
  - the same template with texting, before approval.

Failed first (the code before the fix):

```
× a text right after its own email counts as going by email: Appointment reminders says email goes until texting is approved
- "Set up texting for this client (email goes until then)",
- "Texts go by email until the texting registration is approved",
+ "Set up texting for this client",
+ "Texts wait until the texting registration is approved",
```

### M1: a refused token write goes to the retry ladder (`src/lib/automation/step.ts` `placeholderContext`)

- **The change:** `booking_change_states` says a change is open, then `changeLinks` is refused. Unless the refusal is APP_URL_MISSING or
  LINK_SECRET_MISSING, it is rethrown as `new DbError("make the change links", code)`. `runStep`'s guard sends it to the ladder (a
  TRANSIENT hold for 40001).
- **Test:** `step.test.ts`, "a refused read of the change states or write of the change token holds the step on the ladder, and nothing
  is sent". It covers both refusals (40001):
  - nothing is sent;
  - `engine_begin` is not called;
  - the step is held TRANSIENT, attempt 1.

Failed first. The read's refusal already held; the token write's refusal sent the email without its link:

```
× a refused read of the change states or write of the change token holds the step on the ladder, and nothing is sent
AssertionError: expected "vi.fn()" to not be called at all, but actually been called 1 times
  { "body": "See you soon.", "subject": "Your visit", "to": "ana@example.test", ... }
```

### M2: nothing left, nothing sent (EN422)

- **Workflows** (`step.ts` `sendMessage`): when the rendered body is empty or only spaces, a `skipped` line with `NOTHING_LEFT` is written
  and the run goes to the next step.
  - The check comes before the content gate and the send gate.
  - It also covers a text's email fallback, which goes through `sendMessage` too.
- **Test run** (`test-run.ts`): the same skip, "Skipped: nothing is left to send …".
- **One-off messages** (`one-off.ts` `prepare`): refused with `NOTHING_LEFT` before the database is asked. The member reads "Nothing is
  left to send once the sentences with links it cannot give are left out."
- **Words** (`describe.ts`): `NOTHING_LEFT` is in `REASON_TEXT`. The run log says "Skipped: …", for the step itself (as for
  VISIT_STARTS_FIRST).
- **Tests:**
  - `step.test.ts`: an email made of the two link lines and a text made of one, with both changes closed:
    - nothing is sent and `engine_begin` is not called;
    - one `skipped` line with `NOTHING_LEFT` is written;
    - the run goes on;
    - an email with one other line still goes, without the closed line.
  - `test-run.test.ts`: an email made only of the pay link's sentence (no payment link) is skipped.
  - `one-off.test.ts` (new): a one-off email made only of link sentences is refused; one with another line is not.
  - `describe.test.ts`: the run log line.

Failed first:

```
× a message left with nothing once the closed links' sentences drop is skipped, with a line that says so
AssertionError: expected "vi.fn()" to not be called at all, but actually been called 1 times
  { "body": "", "subject": "Your visit", "to": "ana@example.test", ... }
× a message left with nothing once a link's sentence drops is skipped, as the engine skips it
- "skipped", "NOTHING_LEFT", "Skipped: nothing is left to send once the sentences with links it cannot give are left out."
+ "step_done", null, "Would send this email."
× a one-off message left with nothing once the sentences of links it has not got drop is refused, never sent empty
Pick a new time here: {{appointment.reschedule_link}}: expected null to deeply equal { ok: false, …(1) }
```

### M3: the test run shows the link lines (`src/lib/actions/workflows.ts`)

- **The links:** the test run adds `reschedule` and `cancel`, made with `appUrl(changePaths("sample").reschedule)` and `.cancel`.
  - They read `<APP_URL>/b/reschedule/sample` and `<APP_URL>/b/cancel/sample`.
  - No token is made.
- **Without APP_URL:** they read "[reschedule link]" and "[cancel link]", so a test run never fails on a link it may not use.
- **Test:** `tests/unit/actions/workflows.test.ts`, "a test run shows the reschedule and cancel link lines, with sample links on the
  app's address".

Failed first:

```
× a test run shows the reschedule and cancel link lines, with sample links on the app's address
-     "body": "See you soon.
- To pick a new time online: https://app.example.test/b/reschedule/sample
- To cancel online: https://app.example.test/b/cancel/sample",
+     "body": "See you soon.",
```

### M4: the hints (`src/lib/calendars/words.ts`)

- **allowRescheduleHint:** "After booking, the customer's confirmation page links to a page with this calendar's open times. The
  Appointment reminders emails (the confirmation, and the 3-day reminder when it goes by email) carry the link only while the booking can
  still be rescheduled online. Add the Reschedule link to another workflow's message to send it there too."
- **allowCancelHint:** the same, with two differences:
  - "a page to cancel it; the person on the booking is told, and its reminders stop";
  - "only while the booking can still be cancelled online".
- **Test:** `tests/unit/calendars/words.test.ts` pins both. The words pass `claimProblems` (the file's own test).

Failed first:

```
× the reschedule and cancel hints name the Appointment reminders emails and say each link is there only while that change is open
Received: "After booking, the customer's confirmation page, confirmation email and 3-day reminder email link to a page with this calendar's open times. ..."
```

### Notes

- **The review's M2 example does not render empty.** The text "Need a new time? {{appointment.reschedule_link}}" keeps "Need a new
  time?", because the drop rule takes only the link's own sentence. A body that is not empty is sent, so the tests use one-sentence lines.
  A sentence that only makes sense with its link is still left behind when the link is closed. This is not changed here: it is the pay
  link's rule (Task 26 M8 / 34a).
- **The test run has no appointment** (`clientFacts`: `appointment: null`). So the pack's confirmation email still shows "Would fail:
  missing value" at `{{appointment.when}}` before its link lines are reached, as before C200.
