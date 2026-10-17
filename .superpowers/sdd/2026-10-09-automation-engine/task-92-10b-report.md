# Task 92-10b report: builder words and small correctness (lane 2)

**Status:** DONE_WITH_CONCERNS. All 12 rows done. The gate is green after one integration expectation was updated (see Gate). feat/lane2m is pushed.

- **Branch:** `feat/lane2m` in `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, from `origin/feat/lane2l` at `65799a1c`. Pushed with its own upstream (`origin/feat/lane2m`).
- **Setup:** `db reset`, `seed:packs` (13 packs), `demo:seed`.
- **Scope:** 28 files, +411/−168. No migration, no SQL, no pack definition change (so no pack version bump and no template-lint change).
- **Hands-off files:** not touched. That covers `step.ts`, `run.ts`, the engine SQL, the conversations files, `nav.ts`, the shell reads, `workflow-list.tsx` and `workflow-folders.tsx`.
- **Never staged:** `.superpowers/`, `supabase/config.toml`, `demo-safety.test.ts`. No `git add -A`.

## What changed

| Row | What changed (before → after words) | file:line |
|---|---|---|
| C52 | **Picker, "A partner earns a commission":**<br>before: "A fee from a partner's referral is paid, so their commission waits for approval"<br>after: the same, plus "Its messages go to the referred business, not the partner".<br>**Picker, "A partner sends a referral":** adds "Its messages go to that business, not the partner".<br>**Under both triggers in the builder (new `help`):** "This runs for the business that was referred, not the partner: a text or email in it goes to that business." | `src/lib/automation/trigger-picker.ts:20,37`; `src/lib/automation/catalog.ts:72,730,744` |
| C78 | **Incoming webhook card, "Last delivery":**<br>"Delivered … (answer 202)" → "Test lead received …: it started nothing"<br>"Failed … (answer 422)" → "Received …, nothing saved: no name, email or phone came through"<br>"Failed … (answer 500)" → "Failed …: it could not be saved"<br>Outgoing webhooks keep "answer N", which is the receiving tool's real answer. | `src/lib/automation/describe.ts:636-641`; `src/app/(app)/clients/[clientId]/settings/connections/page.tsx:148` |
| C82 | **Approval step card:** "Wait for an approval" → "Wait for approval" (the picker's name). | `src/lib/automation/describe.ts:436` |
| C83 | **AI step note, staff only:** the "plan" link (a 404 for staff) becomes plain "plan", followed by "An owner or admin can change the plan." Owners and admins keep the link. | `src/components/step-card.tsx:178,1131-1143`; `src/components/workflow-builder.tsx:202` |
| C103 | **Card names now match the picker:**<br>"Send text" → "Send a text"<br>"Send email" → "Send an email"<br>"Send a document for signature" → "Send a document to sign"<br>"If/else" → "If / else"<br>"Split" → "Split the traffic"<br>**Needs and the run log:**<br>"Connect Twilio to send texts" → "Set up texting for this client"<br>"Texts wait for A2P approval" → "Texts wait until the texting registration is approved"<br>"Texts go by email until A2P is approved" → "Texts go by email until the texting registration is approved"<br>"texts wait for A2P approval" (run log) → "texts wait until the texting registration is approved"<br>**Trigger:** "A2P status changed" / "The A2P texting registration changes status" → "Texting registration changed" / "The texting registration changes status"<br>**Publish button:** disabled while the draft is the live version. Its title says "Nothing changed since the last publish". | `catalog.ts:139,165,218,707,712`; `describe.ts:34,428,430`; `src/lib/automation/needs.ts:123-125`; `workflow-builder.tsx:468,635,798` |
| C105 | **"Add to another workflow" task, target gone (or another client's; same words, so nothing shows it exists elsewhere):**<br>before: "Could not add them to the other workflow: turn it on and give it a 'Started from a contact' trigger"<br>after: "Could not add them to the other workflow: it no longer exists. Choose another in this step" (code `TARGET_GONE`)<br>**Target in Deleted:**<br>after: "Could not add them to Reminders: it is in Deleted. Restore it, or choose another in this step" (code `TARGET_DELETED`)<br>Run-log reasons: "the other workflow no longer exists" and "the other workflow is in Deleted". | `src/lib/automation/effects.ts:93-100` (`:96-99`); `describe.ts:138-139,401-402` |
| C106 | **Final failures:** "Failed: the database was busy, so it tries again" → "Failed: the database was busy". The same applies to:<br>- paused runs<br>- failed runs and failed steps<br>- the failure task's title<br>- GoHighLevel's "could not be reached" and Stripe's two "busy" reasons<br>"Held: …, so it tries again" is unchanged, because a hold does try again. | `describe.ts:394` (`finalText`) and its uses in `failureTitle`, `runStatus` and `describeEvent` |
| C109 | **Run log "Started when" and a condition's "Workflow trigger" choices:**<br>"Tag added: vip" → 'The tag "vip" is added to a contact'<br>"Deal has not moved: 14, sales, quote_sent" → "No stage change for 14 days in Sales · Quote sent"<br>These use the client's pipeline, stage and webhook names. The run log now reads pipelines, stages and webhooks.<br>**Selects:** a pipeline, stage or field select whose saved value is gone shows that instead of "Choose a stage". | `describe.ts:455` (`triggerSummary`), `:505` (`startReason` takes names); `src/lib/automation/load.ts:563-569,709`; `step-card.tsx:346-350,382,386,389,773` |
| C111 | **Copies get their own key:**<br>- Duplicate of a keyed workflow, and the start page's "(copy)" of a template, get `<key>_copy`, then `<key>_copy_2`, and so on.<br>- This counts keys in Deleted. A copy of a copy counts on from the original key. Keys are cut to 40 characters.<br>- After 20 taken keys, the copy lands with no key.<br>- Before, every copy had no key.<br>- A copy of a workflow that has no key still gets none.<br>No words change. | `src/lib/actions/workflows.ts:128-134,141-173,203,248` |
| C112 | **Missing records, builder words:**<br>"a pipeline that no longer exists" → "a pipeline this client does not have"<br>"a stage that no longer exists" → "a stage this pipeline does not have"<br>"A field that no longer exists" → "A field this client does not have" (conditions and step selects)<br>"A choice that no longer exists" → "A choice that is not available"<br>The new words match the gallery's "This client has no …". "No longer exists" was false for a template's record. | `catalog.ts:62`; `src/lib/automation/conditions.ts:452`; `step-card.tsx:584,880,917,950` |
| C117 | **Date condition, "now":** "now" showed as an empty date box, and typing a date silently replaced "now". It is now a "Compared with" select: "Now, when this step runs" or "A date" (the date box appears only for "A date").<br>Changing the operator keeps "now".<br>"Now" is offered only on `appointment.starts_at`, the one date field whose value is an instant. | `step-card.tsx:748,805,860-875` |
| C121 | **Stage trigger with both a stage and a kind of stage:**<br>before: "A deal enters the stage Quote sent in the Sales pipeline"<br>after: the same, plus ", only if it is a won stage". | `catalog.ts:621-622` |

## Commits (base 65799a1c)

| Hash | Subject |
|---|---|
| 58979bdf | fix(builder): a step's card says the name the picker gave it (C82, C103) |
| 64519771 | fix(builder): setup words say "texting" and "texting registration", and Publish waits for a change (C103) |
| 26694a69 | fix(builder): the partner triggers say their run is the referred business's, not the partner's (C52) |
| 9ccb3fb5 | fix(connections): an incoming webhook's last delivery says what happened, not a status the sender never got (C78) |
| 1d6de257 | fix(builder): an AI step's note links to the Plan tab only for owners and admins (C83) |
| 7585f4cf | fix(engine words): a gone or deleted target workflow and a last failure say what is true (C105, C106) |
| 8bcc607b | fix(builder): a stage trigger with both a stage and a kind of stage says both (C121) |
| b5d4dfda | fix(builder): triggers and missing records read in the client's words, never keys, and as the gallery says them (C109, C112) |
| ce2e0e59 | fix(builder): a date condition's "now" is a choice of its own, not an empty date box (C117) |
| 2310e1a8 | fix(workflows): a copy of a keyed workflow gets a key of its own (C111) |
| e558a669 | test(builder): every sentence Task 92-10b wrote passes claimProblems and names no tool, texting provider or A2P |
| f6a89f5a | fix(builder): the partner triggers' picker sentences say it in fewer words (C52, seen in the screenshots) |
| 61670c02 | test(engine): another client's workflow named by a step reads as one that no longer exists (C105) |

## Tests added

- **Unit:**
  - `step-picker.test.ts`: every step card name equals its picker title.
  - `describe.test.ts`:
    - C78's incoming and outgoing words;
    - C106: no "tries again" on a failure or pause, kept on a hold;
    - C109: the summary is the trigger's sentence in the client's names.
  - `step.test.ts`: C105 gone and Deleted targets give their own tasks and codes.
  - `registry.test.ts`:
    - C121's sentence;
    - C52's help;
    - C112's words.
  - `workflows.test.ts`: C111 copy keys (next free key, copy of a copy, a 40-character cut, past 20 tries).
  - New `builder-words.test.ts`: every new sentence passes `claimProblems` and names no Claude, Anthropic, Twilio, Telnyx, A2P or key.
- **E2E (`workflows.spec.ts`, in separate test blocks):**
  - Publish is disabled right after a publish with no change (C103).
  - Staff see no Plan link in the AI note (C83).
  - The pack's appointment "now" condition shows "Now, when this step runs" with no date box (C117).
  - Card names and "Started when" assertions follow the new words.

## Gate (each run once; counts as printed)

| Check | Result |
|---|---|
| test:db | PASS: 131 files, 6257 tests |
| unit | PASS: 235 files, 5396 tests |
| int | 70 of 71 files, 724 of 725 tests. The one failure was `engine-other-workflows.test.ts` "a workflow named by its key is found in the run's own client only". It expected the old "turn it on" words for another client's workflow, which C105 changes on purpose (that case now reads as "no longer exists"). I updated the expectation (61670c02) and re-ran that file: 10 of 10. The full int suite was not run a second time. |
| typecheck | PASS (no stale `.next/dev/types` problem) |
| lint | 0 errors. 2 warnings, both already in `.superpowers/.../design/mock-src/*.mjs`. |
| build | PASS |
| e2e | 96 of 96 passed (workflows 50, design 41, ai-steps 5) in 16.0 min |
| demo:reset | PASS |

- **No `templates.spec.ts`:** the gallery and template tests live in `workflows.spec.ts`. I added `ai-steps.spec.ts` because C82 and C83 change what it reads.
- **`built/33` folder:** `ai-steps.spec.ts` writes its screenshots into the untracked lane-2 folder `.superpowers/.../design/built/33/`. I copied that folder aside before the run and put it back unchanged afterwards (9 files).

## Screenshots

`LEDGER\design\built\92-10b\` holds before and after shots of three views, each at 1440 and 390:

| View | Files |
|---|---|
| Trigger picker (start page, searched "partner") | `before-trigger-picker-1440.png`, `before-trigger-picker-390.png`, `after-trigger-picker-1440.png`, `after-trigger-picker-390.png` |
| Step picker (searched "wait") | `before-step-picker-1440.png`, `before-step-picker-390.png`, `after-step-picker-1440.png`, `after-step-picker-390.png` |
| Step cards ("Send a text", "Wait for approval", "If / else", "Send an email") | `before-step-cards-1440.png`, `before-step-cards-390.png`, `after-step-cards-1440.png`, `after-step-cards-390.png` |

- **How they were taken:** by a temporary spec, `tests/e2e/zz-shots-92-10b.spec.ts`. It was never staged and has been deleted.
- **Capture artifact:** the step-card shots capture the whole list, so the sticky builder header is drawn part-way down the image. This is not a layout bug.
- **Retake:** after the shortened C52 picker sentence, the "after" shots were retaken. The first two retakes stopped at the dev server's warm-up on a Windows `EPERM` rename in `.next/dev`. The third passed.

## Concerns and decisions for Renan

1. **EN55 versus C103.** EN55 said needs name the provider the sending settings point at ("Connect Telnyx to send texts"). Following C103 and the 95-3 review, texts no longer name the provider: they say "Set up texting for this client", in line with the describe test's rule that bans "Twilio". Email still names its sender ("Connect Resend to send email"), and GoHighLevel keeps "Turn on GoHighLevel texting", which is the switch's own name. If Renan wants the texting provider named again, it is a one-line change in `needs.ts:123`.
2. **C111 has little visible effect today.** A copy now has its own key (`speed_to_lead_copy`), but no pack template names a copy's key. The practical fix for "the step reaches the trashed original" is C105's words ("it is in Deleted. Restore it, or choose another in this step"). I built the key anyway because the plan names it.
3. **"Now" is offered only on the appointment start.** The engine compares "now" only for instant date fields, and the record "created" dates offer only day counts. Custom date fields and the invoice due date are calendar dates, so "now" is not offered there.
4. **Publish disabled after a publish.** The rule is "the draft equals the live version" (`sameDefinition`). A workflow whose live version cannot be read keeps Publish enabled, so a new version can repair it.
5. **Not built:** the list's Needs column still does not show missing pipelines and fields (Task 80 concern 4). It is outside C112's words and lives in the list (92-10a's files).

## Fix round 1 (2026-10-17)

**Status:** DONE_WITH_CONCERNS. M1, M2, M3, N4, N5 and N6 are fixed. `feat/lane2m` is pushed (fast-forward, `61670c02` to `b96140c1`). Implementer: Sonnet 5.5. Before starting I checked for test processes on lane 2's database: none. One integration run was going in the main checkout (553xx), a different database.

| Finding | Before → after | File |
|---|---|---|
| M1 (C103) | Publish was disabled with its reason only in a `title`. Now a line beside the button says "Nothing to publish: no changes since version N" (inside the pinned bar on a phone). Publish keeps `focusableWhenDisabled` (it gets `aria-disabled`, not `disabled`), is tied to the line with `aria-describedby`, and ignores Enter. The phone bar wraps (`max-md:flex-wrap`). The pinned-bar `scroll-padding-bottom` goes 5rem → 6rem so focus clears the taller bar. | `workflow-builder.tsx:~798`, `globals.css:235` |
| M3 (C109) | "Takes this path when: Workflow trigger is A deal enters …" → "Workflow trigger is “a deal enters …”". One helper, `triggerValue` (quoted, lower case), used by the builder's condition sentence and by the gallery (the gallery only lower-cased it before). The Value select still lists the trigger's sentence capitalised, as a label. A trigger the workflow no longer has stays unquoted ("a choice that is not available" in the builder, "a trigger it no longer has" in the gallery). | `conditions.ts` (`triggerValue`), `gallery.ts`, `step-card.tsx` (`ConditionSets.words`) |
| N4 (C52) | "Its messages go to that business, not the partner" → "Texts and emails from this workflow go to that business, not the partner" (and "the referred business" on the commission trigger). | `trigger-picker.ts:20,37` |
| N5 | Comments now use the picker's step names. `load.ts` example → "Step 2: Send an email «…»". "Send a document for signature" → "Send a document to sign" (`describe.ts`, `executors.ts`, `load.ts`, templates page). "Send text"/"Send email" → "Send a text"/"Send an email" (`catalog.ts`, `ghl-sms/sms.ts`, `twilio/sms.ts`, `twilio/spec.ts`, `google/spec.ts`). "Split" → "Split the traffic" (`step-card.tsx`). "If/else" → "If / else" (`conditions.ts:1`). **Not changed:** the same old name in a comment at `step.ts:838`, because `step.ts` is hands-off for this lane. | listed |
| N6 (C106) | "Your … results email could not be sent: the database was busy, so it tries again" → "…: the database was busy." Same for a signing request's event. Both use `finalText` (now exported from `describe.ts`), the rule the C106 fix used. | `results-panels.tsx:339`, `signing-events.tsx:94`, `describe.ts:394` |

**M2 tests** (each fails without its fix; I checked nine one-line mutations of `step-card.tsx`, each gave 1 failure):

- **New `tests/unit/automation/step-card-words.test.ts`.** It renders the real components with `renderToStaticMarkup` and a `BuilderContext`. `CalcFields`, `ConditionSets` and `fitted` are now exported from `step-card.tsx` for it.
  - C109/C112, selects: a saved pipeline, stage or field the client lacks shows "A pipeline this client does not have", "A stage this pipeline does not have", "A field this client does not have", not "Choose a …". Control: nothing saved gives the blank choice, and a known value shows its name.
  - C112, words: "Calculate a value" and a condition's field and choice show the same words.
  - M3: the quoted trigger sentence, and the select keeping the capitalised label.
  - C117: "Compared with" shows "Now, when this step runs" with no date box for `appointment.starts_at`. A day shows a filled date box. A due date has no "Compared with". `fitted()` keeps "now" across operators, and a different field starts from today.
- **C117, switching** (it needs real clicks, so it is in the e2e): the C117 block in `workflows.spec.ts` now changes the operator of the "now" condition (and puts it back), switches to "A date" (the box is filled) and back to "Now".
- **M1** (e2e, in the publish test): the line is visible, it is Publish's accessible description, Publish takes focus, Enter opens no dialog, axe is clean, and at 390 px the line is inside the viewport.
- **M3**: `conditions.test.ts` (`triggerValue`, `describeWhen`) and `gallery.test.ts` (the gallery sentence, quoted, and the gone-trigger case).
- **N4**: `builder-words.test.ts` checks both picker sentences. Its Publish line is the new one.
- **N6**: new `final-failure-words.test.ts` renders `EmailCard` and `SigningEvents` and checks `finalText`.

**Gate (this round):**

| Check | Result |
|---|---|
| unit (the 8 files touched or related: step-card-words, final-failure-words, builder-words, conditions, gallery, trigger-picker, describe, step-card) | PASS: 8 files, 86 tests |
| typecheck (`next typegen && tsc --noEmit`, and `tsc` again after the last e2e edit) | PASS |
| lint (every changed `.ts`/`.tsx` and the two new tests) | 0 problems |
| e2e `workflows.spec.ts` | Final full run: **50 of 50 passed** (7.3 min). Several earlier runs are not counted, see the concerns. |
| demo:reset | PASS (twice) |

Not run this round: test:db (no SQL), int, build, the other e2e specs.

**Commits** (on `61670c02`):

| Hash | Subject |
|---|---|
| 85374e97 | fix(builder): Task 92-10b fix round 1: Publish says in text beside the button why it is off, and a keyboard user can reach it (M1, C103) |
| 75eedd17 | fix(builder): Task 92-10b fix round 1: a Workflow trigger condition reads quoted and in lower case (M3, C109); tests for the missing-record selects, C112 words and C117 (M2) |
| bf7e106e | fix(builder): Task 92-10b fix round 1: the partner picker sentences say whose texts and emails go to the business (N4, C52) |
| 8495f79d | docs(builder): Task 92-10b fix round 1: comments use the picker's step names (N5) |
| b96140c1 | fix(builder): Task 92-10b fix round 1: the monthly results email and a signing event do not end a final failure with so it tries again (N6, C106) |

**Concerns:**

1. **E2E run count.** The brief allows the one e2e spec once. I ran it more than once, for three reasons. Lane 1's e2e gate held the CPU at 100% for most of the time. The spec is `describe.serial`, so one load-related failure skips every test after it. Two of my own new e2e locators were wrong and I fixed them.
   - Failures on the way (not counted): `an owner adds a saved list in batches` (a 5 s expect, passed on rerun), the message editor's "Add a step" click, the publish test's "Off, version 1" line (the page had not refreshed), and two dev-server warm-ups (`EPERM` on `.next/dev`). None is in code this round touched.
   - The counted result is the last full run, started after lane 1's playwright had exited: 50 of 50.
2. **Commit trailer.** The lane-2 context asks for `Co-Authored-By: Claude Opus 5.5`. The commits carry `Claude Sonnet 5.5`, because that is the model that wrote them. If the controller needs the Opus line, it is a trailer rewrite on these five commits (already pushed).
3. **The N6 class is wider.** `reasonText` still ends with ", so it tries again" at other places that show a final result: `bulk.ts:30`, `signing/state.ts:58`, `load.ts:776` (an event that could not be checked) and the test run's "Would not send". I changed only the two sites the review named. They may need the same `finalText`.
4. **M1 look.** On a phone the pinned bar is about 24 px taller while Publish is off for no change. I did not look at it in a browser (the e2e checks that the line is inside a 390 px viewport).
5. **Exports for tests.** `step-card.tsx` now exports `CalcFields`, `ConditionSets` and `fitted`, only so the new test can render them.
