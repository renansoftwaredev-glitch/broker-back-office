# Task 92-10b review: builder words and small correctness (lane 2)

**Reviewer:** opus, 2026-10-17. **Code:** `feat/lane2m`, 13 commits `58979bdf…61670c02` on `65799a1c`. HEAD equals `origin/feat/lane2m` (61670c02).

**Verdict:**
- **Spec:** met. All 12 rows are done as the brief and their cited reviews ask.
- **Quality:** Approved. There are no Critical or Important findings. The 3 Minor findings and 3 Nits below can be carried to a later polish pass.

## What I checked and ran

- **Read:**
  - the brief, the report and the full package diff (28 files, +411/−168);
  - the task-92-plan rows;
  - the ledger lines each row cites (l.366, 416, 428, 434, 441, 857) and EN55/EN263.
- **Read in context:**
  - the inbound webhook route's stored statuses (`route.ts:46,183,200`);
  - `safeDescribe` in `registry.ts:192`, which makes `triggerSummary` safe on a half-filled draft trigger;
  - the column grants on `webhook_endpoints` (`id, name, client_id` are granted to authenticated, so staff can read the run log's new reads);
  - `step.ts:936`, which passes any `loadRecord` code to `fail` and `failureTitle`;
  - the condition evaluator's "now" (`conditions.ts:248`);
  - `workflows_key_check` (`^[a-z][a-z0-9_]{0,39}$`), which every `copyKey` result fits;
  - the pack templates (none uses `workflow.start` by key).
- **Unit tests:** 13 files (every unit file the diff touches), 522 of 522 passed.
- **ESLint:** the 25 changed `.ts`/`.tsx` files gave 0 problems.
- **E2E probe** (`tests/e2e/zz-review-92-10b.spec.ts`, rewritten from the earlier reviewer's; never staged, now deleted), on 3200:
  - **C83, staff:** the AI note says "An owner or admin can change the plan." It has no link, and the served HTML has no `settings/plan`. Axe found nothing.
  - **C83, owner (control):** the "plan" link goes to `/clients/<id>/settings/plan`, with no staff sentence.
  - **C117, on the pack's appointment_reminders:**
    - "Compared with" opens on "now", and axe is clean.
    - Changing the operator both ways keeps "now".
    - "A date" shows a date box that is already filled.
    - Back to "now", the box goes, and the draft saves.
  - **C109/C112:**
    - A saved stage the pipeline lacks shows "A stage this pipeline does not have", not "Choose a stage", and axe is clean.
    - A saved pipeline the client lacks shows "A pipeline this client does not have".
    - The trigger card reads "A deal enters a stage this pipeline does not have in a pipeline this client does not have".
  - **Result:** 3 tests passed on the first run. The fourth failed only on my own locator (`getByLabel("Stage (optional)")` also matched "Kind of stage (optional)"). With `exact: true` it passed on the rerun.
  - **Afterwards:** `npm run demo:reset` passed, and the client and users the probe made were removed.
- **Not re-run** (as instructed): test:db (the task has no SQL), the full unit, int and e2e suites, typecheck and build. The implementer's gate counts stand.

## Rows

| Row | Met? | A test that fails without the fix | Words |
|---|---|---|---|
| C52 | Yes. Builder help on both partner triggers, plus a picker sentence | `registry.test.ts` (help), `builder-words.test.ts` (picker sentences) | Plain. Picker's "Its" is unclear (N1) |
| C78 | Yes. Incoming 202/422/500 in words; outgoing keeps "answer N". The 422 words are true for both 422 paths (`stored: 422` and the real 422) | `describe.test.ts` | Plain |
| C82 | Yes | `step-picker.test.ts` (every card name equals its picker title), `ai-steps.spec.ts` | Plain |
| C83 | Yes. Staff get plain "plan" and who can change it | `workflows.spec.ts` (staff see no link). My probe also checked the HTML | Plain |
| C103 | Yes:<br>- card names match the picker;<br>- needs and the run log no longer say Twilio or A2P (EN263: "Set up texting for this client");<br>- Publish is off when the draft equals the live version | `needs.test.ts`, `load.test.ts`, `builder-words.test.ts`, `workflows.spec.ts` (Publish off after a publish) | Plain. The reason for the disabled Publish is only in a `title` (M1) |
| C105 | Yes:<br>- gone, or another client's: `TARGET_GONE`. The words are the same for both, so nothing shows the other client's workflow exists;<br>- in Deleted: `TARGET_DELETED` | `step.test.ts`, `engine-other-workflows.test.ts` | Plain |
| C106 | Yes. `finalText` drops ", so it tries again" on failed, paused and task titles; a hold keeps it | `describe.test.ts` | Plain |
| C109 | Yes:<br>- "Started when" and the "Workflow trigger" choices use the trigger's sentence in the client's names;<br>- a saved stage, pipeline or field that is gone has its own option | Summary: `describe.test.ts`, `workflows.spec.ts`. The select part has **no committed test** (M2); my probe confirmed it | No keys. The condition sentence reads "Workflow trigger is A deal enters…" (M3) |
| C111 | Yes. `<key>_copy`, `_copy_2` and so on. It counts keys in Deleted, cuts to 40 characters, and lands with no key after 20 taken keys. As reported, it has no visible effect today, because the builder stores ids and no template names a copy's key (ledger l.434 accepted this) | `workflows.test.ts` | n/a |
| C112 | Yes. "this client / this pipeline does not have", the gallery's meaning, in the trigger sentences, conditions and step selects | Sentences: `registry.test.ts`, `conditions.test.ts`. The step-card select words: none (M2); my probe confirmed them | Plain |
| C117 | Yes:<br>- "Compared with": "Now, when this step runs" or "A date";<br>- offered only on `appointment.starts_at`, the one date field that is an instant;<br>- an operator change keeps "now" | `workflows.spec.ts` (shows "now", no date box). The operator-keeps-now and switch parts: none (M2); my probe confirmed them | Plain. The visible label starts the accessible name (2.5.3) |
| C121 | Yes. ", only if it is a won stage" / "an open stage" | `registry.test.ts` | Plain |

- **Hands-off files** are untouched: `step.ts`, `run.ts`, the engine SQL, conversations, `nav.ts`, the shell reads, `workflow-list.tsx` and `workflow-folders.tsx`.
- **Never in any commit:** `supabase/config.toml` and `demo-safety.test.ts`.
- **No pack change**, so no version bump and no template-lint change.

**Tool, AI and GoHighLevel names:**
- `builder-words.test.ts` passes `claimProblems` on every new sentence and bans Claude, Anthropic, Twilio, Telnyx, A2P and keys.
- I grepped `src/lib/automation` and the builder components: no Twilio, Telnyx or A2P is left in builder-facing words. The one exception is GoHighLevel's own error text, `GHL_A2P_UNREGISTERED`, which was there before and quotes GoHighLevel's own label.
- No wording is copied from GoHighLevel. "If / else" and "Split the traffic" were already the picker's titles.

**Regressions:** none found.
- The renamed labels are only display. They are never stored or matched, and the only old-label strings left are comments (N2).
- `triggerSummary` now goes through `safeDescribe`, so a half-filled draft trigger reads its label instead of throwing.
- The run log's three new reads are client-scoped and allowed for staff.
- The text-to-pay refusal on the contact page now reads "Texts wait until the texting registration is approved. Send it by email instead?". It shares `A2P_NOT_APPROVED`, which is consistent with EN263, and `payments-text-to-pay.test.ts` was updated.

## Findings

1. **Minor (accessibility, C103).** After a publish with no change, Publish is `disabled` and its reason is only in `title="Nothing changed since the last publish"` (`workflow-builder.tsx:798`).
   - A disabled button cannot take focus, so keyboard and screen-reader users never get the reason.
   - On a phone (the pinned bottom bar) there is no hover, so the button just does nothing.
   - The header chip ("Off, version 1" against "Off, with changes not published") gives the reason indirectly, so this is not a blocker.
   - Fix: show the reason as visible text next to the button. Or use `aria-disabled` with `aria-describedby` on a short line such as "Nothing to publish: no changes since version N".
2. **Minor (tests, C109/C112/C117).** Three parts of the fix have no committed test that would fail without it. My probe confirmed all three work:
   - the step-card select's own option for a gone pipeline, stage or field (`step-card.tsx:349,382,386,389`);
   - C112's step-card and condition words;
   - C117's operator change keeping "now" (`fitted`, `step-card.tsx:805`) and the switch between "now" and a date.

   `builder-words.test.ts` lists those strings as literals, so it would pass even if the component did not use them. Fix: add one `workflows.spec.ts` block (a seeded draft whose stage the client lacks) and extend the C117 block with the operator change and the switch both ways.
3. **Minor (words, C109).** A "Workflow trigger" condition reads the trigger's whole sentence, capital letter included. The path line becomes "Takes this path when: Workflow trigger is A deal enters a stage this pipeline does not have in the Service and install pipeline" (seen in the probe). It no longer shows keys, but "is A deal enters" reads badly. Fix: start the value in lower case in `choicesOf` or `words` for `run.trigger`, or quote it: `workflow trigger is "a deal enters …"`.
4. **Nit (words, C52).** The picker sentences end "Its messages go to that business, not the partner". Nothing in the sentence is the "it" (the workflow is not named). The builder's help says it plainly. Suggested wording: "Texts and emails from this workflow go to that business, not the partner".
5. **Nit (stale comments).** Comments still use the old labels:
   - "Send email «Thanks for your request»" in the example at `load.ts:459`, which is now wrong;
   - "Send a document for signature" in `describe.ts:109`, `executors.ts:281`, `load.ts:312` and `step.ts:838`;
   - "Send text" and "Send email" in `catalog.ts:793`.
6. **Nit (carry, C106 class).** Outside the builder, `reasonText` still ends a few final messages with ", so it tries again":
   - `results-panels.tsx:339` ("results email could not be sent");
   - `signing-events.tsx:94`.

   T76 M5 called this class-wide. If it matters, those call sites can use `finalText`, which is not exported yet.

## Process note (not a finding about the code)

An untracked lane 2 integration run (`vitest run --config vitest.integration.config.ts`, PID 34332, started 00:33 local, not mine) was using lane 2's database when I started.
- My first probe run stopped in global setup with "More than one agency exists": that run's "Integration …" agency was the second one. Nothing was written apart from the e2e owner, which teardown removed.
- I waited for the run to exit (00:55), then ran the probe.
- Whoever started it should check its result.

---

## Fix round 1 re-review (scoped)

**Code:** `feat/lane2m` `85374e97…b96140c1` on `61670c02`. HEAD equals `origin/feat/lane2m`. **Diff:** `task-92-10b-fix1-package.diff` (23 files, +302/−37).

**Verdict: Approved.** M1, M2, M3, N4, N5 and N6 are each fixed. Two nits remain; neither blocks.

### What I ran

- **Unit:** the 5 test files the round touched, plus the tests of the source it touched. That is step-card-words, final-failure-words, builder-words, conditions, gallery, describe, trigger-picker and step-card: 8 files, 86 of 86 passed.
- **ESLint:** the 21 changed `.ts`/`.tsx` files gave 0 problems.
- **Not run** (as told): e2e, because lane 1 may be gating; typecheck; build. The implementer's 50 of 50 on `workflows.spec.ts` stands. `design.spec.ts` and `ai-steps.spec.ts` were not re-run after the Publish change: they see a disabled Publish now as `aria-disabled` and, after a no-change publish, a pinned bar with a second line.

### Each finding

- **M1, fixed.**
  - The line beside Publish reads "Nothing to publish: no changes since version N", from the live version (`workflow.currentVersion`).
  - Publish uses Base UI's `focusableWhenDisabled`, which gives `aria-disabled`, not `disabled`. So the button stays in the Tab order and Base UI ignores the click and Enter.
  - `aria-describedby` points to the line only while the draft equals the live version.
  - On a phone the bar wraps (`max-md:flex-wrap`). The line takes its own row inside the bar (`basis-full`), so it shows with no hover.
  - The e2e checks that the line is visible, that it is Publish's accessible description, that Publish takes focus, that Enter opens no dialog, that axe is clean, and that at 390 the line sits inside the viewport. Each of these fails on the old `disabled` + `title` version.
  - A side effect: Publish is now also focusable while the draft saves or publishes, with no description at those moments. Those states are short, and this ends the old drop of focus to the page while publishing.
- **M2, fixed.**
  - The new `step-card-words.test.ts` renders the real components (`ParamFields`, `CalcFields`, `ConditionSets`) and calls `fitted`. Each case fails if its fix is taken out:
    - **gone records:** with the `gone` option removed, no option is selected, so `chosen()` returns undefined;
    - **C117 select:** without the "Compared with" select there is no `-when` select;
    - **`fitted`:** without `|| value === "now"`, the value becomes today's date.
  - The e2e C117 block now changes the operator, switches to "A date" (the box is filled) and back to "Now", then restores the operator.
  - Three components and `fitted` are exported only for the test. That is acceptable, since all are in the same client module.
- **M3, fixed.** A present trigger now reads the same way in both places that word a "Workflow trigger" condition, the builder and the gallery, through one helper, `triggerValue` (quoted, first letter lower case):
  - builder: "Workflow trigger is “a deal enters the stage …”";
  - gallery: "If workflow trigger is “the tag "vip" is added to a contact”: …".

  A grep of `run.trigger` and `describeWhen` finds no other place that words this condition: the publish check and the test run only test for it. No trigger sentence starts with a proper noun, so taking the capital off cannot spoil a brand name. The Value select keeps the sentence capitalised, as a label. The new tests fail without the fix: `triggerValue` would not exist, and the gallery sentence would not be quoted.
- **N4, fixed.** Both picker sentences now say "Texts and emails from this workflow go to … not the partner", and the new builder-words test bans "Its" in them.
- **N5, fixed.** The comments use the picker's names. `step.ts:838` is left as it was, because `step.ts` is hands-off for this lane.
- **N6, fixed.** `results-panels.tsx` and `signing-events.tsx` use the exported `finalText`. `final-failure-words.test.ts` renders both and fails with `reasonText`. The wider class (`bulk.ts:30`, `signing/state.ts:58`, `load.ts:776`, the test run) stays a carry, as the implementer reported. `signing/state.ts:58` is a pending "Not sent yet", where "tries again" is still true.

### Regressions

None found.
- **The shared `scroll-padding-bottom` going from 5rem to 6rem** applies to all 10 pages with a pinned bar. It only adds scroll room, so focus stops 16 px higher; it cannot hide or move content.
- **The builder page keeps room for the taller bar:** its bottom padding is `main` `pb-10` + editor `pb-20`, 120 px, and the bar with its second row is about 97 px. So nothing at the page end sits under the bar.

### Findings

1. **Nit (M1, phone):** with the line showing, the pinned bar is about 96.5 px tall:

   | Part | Height |
   |---|---|
   | top border | 1 px |
   | padding above | 12 px |
   | buttons | 44 px |
   | gap between rows | 8 px |
   | the line (13 px text, 1.5 line height) | 19.5 px |
   | padding below | 12 px |

   The new scroll padding is 96 px. So a control that keyboard focus scrolls into view ends level with the bar's top, and its 2 px outline (2 px offset) is partly under the bar. WCAG 2.4.11 still passes, because the control itself is not hidden. 7rem would keep the 12 px margin the 5rem rule had.
2. **Nit (M3, gone trigger):** a condition on a trigger the workflow no longer has reads "Workflow trigger is not a choice that is not available" in the builder, a double negative, and "a trigger it no longer has" in the gallery. The case only appears in a draft, because publishing refuses it. Using the gallery's words in `ConditionSets.words` would make the two read the same.
