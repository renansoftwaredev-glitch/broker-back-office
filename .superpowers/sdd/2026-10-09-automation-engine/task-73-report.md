# Task 73 report: branch conditions on deals and the starting trigger, in AND/OR sets (+ EN69)

Status: DONE_WITH_CONCERNS (every check passes; the concerns are limits and carries for later tasks, listed at the end)
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE 4f5e8df.
Commit: `e216a66 feat(engine): branch conditions on deals and the starting trigger, in AND and OR sets` (24 files, staged by path; tree
clean afterwards; not pushed).
Read first: task-73-brief.md, task-73-carries.md, dispatch-common.md, progress.md (rulings and carries), preflight.md (T73 rows, EF39),
task-1/3/6/9/14/17 reports with fix rounds, the plan's Global Constraints and Task 73, the newest SQL bodies changed (below),
`node_modules/next/dist/docs/01-app/01-getting-started/05-server-and-client-components.md` (the step card is a client component; no new
Next API is used, and the server action keeps its shape).

## Built, file by file

### `src/lib/automation/conditions.ts` (new; no server imports, loadFacts reads through the client it is given)
- `ConditionOp` (the nine segment operators), `ConditionField` (key, label, record, type, options), `CONDITION_FIELDS` exactly as the brief:
  `contact.email|phone|source` (text), `contact.tags` (tags), `contact.created_at` (date), `deal.pipeline_key|stage_key` (choice, choices
  from the client's pipelines in the builder), `deal.stage_kind` and `deal.status` (choice open/won/lost), `deal.value_cents` (money),
  `deal.created_at` (date), `run.trigger` (choice, the workflow's trigger ids shown by `triggerSummary`). Mutable array: Tasks 22/24/71
  append. `CHOICE_WORDS` (Open/Won/Lost/Yes/No).
- `Condition`, `BranchWhen = { any: { all: Condition[] }[] }`, `BRANCH_LIMITS = { sets: 10, conditions: 20 }` [A] (EF39).
- `knownField(field)`: in `CONDITION_FIELDS`, or `contact.custom.<key>` / `deal.custom.<key>`.
- `branchWhenSchema` (zod, typed `z.ZodType<BranchWhen>`): 1–10 sets, 0–20 conditions each; segmentFilterSchema's rules (a value for every
  operator but the empty ones; "includes" on `contact.tags` only; day counts a whole number above 0), plain messages ("Includes works
  only with tags", "Enter a whole number of days above 0", "Enter a value"). A v1 `{ all: [...] }` is preprocessed to `{ any: [{ all: <rows
  with "contact." prefixed> }] }`, so stored drafts and versions keep their meaning.
- `ConditionFacts` = the brief's shape **plus `zone`** (deviation 2). `matchesWhen(when, facts)`: any set whose every condition holds; an
  empty set always holds. Per condition: a record the run does not have → only `is_empty`; a list (tags, multi-select) → "is/includes" holds
  the option, "is not" lacks it (contacts_in_segment's reading, deviation 5); null, undefined, "" and blank strings are missing → only
  `is_empty` (ruling 26); booleans eq/neq; numbers numerically (money in cents); a `YYYY-MM-DD` value is a calendar date (day counts from
  today in the client's zone); a built-in date field (created_at) is an instant (day counts from `facts.now`; a date value is its midnight in
  the client's zone); text by exact value.
- `loadFacts(db: ScopedDb | SupabaseClient<Database>, run, now, zone)`: the contact (`email, phone, source, tags, created_at, custom`); the
  deal = the run's subject deal, else the contact's most recently updated **open** deal [A] (`order by updated_at desc, id desc limit 1`),
  with `pipelines(key)` and `pipeline_stages(key, kind)` joined as `pipeline_key`, `stage_key`, `stage_kind`; `run.trigger = trigger_id`;
  appointment and invoice null (Tasks 22, 24). A database error is a `DbError` with its code (the executor's EN43 path).
- `conditionLabel(field, customFields)`, `opWords(op, type)`, `describeWhen(when, label, words?)` (sets ", or ", conditions " and ", an empty
  set "always", a value through `words` when given, built-in money via `dollars`), `dollars(cents)`.

### Definition, publish checks, executor, test run
- `definition.ts`: `if_else.branches[].when: BranchWhen`, parsed by `branchWhenSchema` in both modes. Trigger filters stay contact filters.
- `publish-check.ts`: `UNKNOWN_FIELD` "This condition uses a field that does not exist." and `UNKNOWN_TRIGGER` "This condition names a trigger
  this workflow no longer has." (a `run.trigger` value not among `def.triggers[].id`), each once per if/else (one message on its card).
- `step.ts` `runBranch`: `loadFacts(ctx.db, run, ctx.now, ctx.client.timezone)` once per visit, then the first branch whose `when` passes
  `matchesWhen`, else the else list; the `branch` line keeps its shipped detail `{ branch: i | "else" }` (deviation 1). The old
  `engine_contact_matches` call is gone from the executor (the RPC stays: trigger filters use it in SQL).
- `test-run.ts`: `TestLookups.matches` → `facts: ConditionFacts`; the if/else uses `matchesWhen` on those facts (the executor's own
  function); when a run.trigger condition is present the step text adds "No trigger in a test run."
- `actions/workflows.ts` `runWorkflowTest`: builds the facts with `loadFacts(supabase /* the member's RLS client */, { contact subject,
  trigger_id: null }, now, client zone)`; a read error maps through `dbFailure`.
- `describe.ts`: REASON_TEXT words for `UNKNOWN_FIELD`, `UNKNOWN_TRIGGER`.
- `load.ts`: `BuilderOptions.fields` gains `type` and `options` (custom fields typed in the editor).

### Step card (`src/components/step-card.tsx`)
Each path: "Path name"; a fieldset "Takes <path> when"; per set a fieldset ("All of these are true", then "Or all of these are true (set N)")
with rows of Field (native select, an optgroup per record: Contact, Deal, Appointment, Invoice, This run; empty groups left out), Compare
(operator in words: is, is not, includes, is at least, is at most, more than N days ago, within the last N days, is empty, is not empty; a
date field's ranges read "is on or after / on or before"), and a value input by type (money "Amount in dollars", typed freely, stored in
cents; numbers; `type="date"`; choices as a select of the words the owner sees: pipeline and stage names, trigger summaries, options, Yes/No;
tags with the client's tag list); "And" between rows, "Or" between sets; "Add a condition" (to 20), "Remove set N", "Or match this set
instead" (to 10; a new set starts with one condition), "Add a path" (to 10), "Remove this path"; the sentence "Takes this path when: …"
(`describeWhen`) under the conditions; the fixed "Otherwise" path with "Runs that match no path take these steps." A value that no longer
exists shows as "A field / A choice that no longer exists", never a key. FilterRows (trigger filters) is unchanged apart from local renames.

### Database: `supabase/migrations/20261011122555_engine_tags_on_create.sql` (made with `npx supabase migration new engine_tags_on_create`)
- `enrollments.reentry_trigger_id text check (~ '^t_[a-z0-9]{6,16}$')` with a comment.
- `private.engine_contact_events` from its only body (20261010194535_engine_events.sql): the INSERT branch also emits one
  `contact.tag_added` per distinct tag, in the order of the contact's tags, after `contact.created`. Triggers unchanged (`engine_contact_created`
  only `when (new.imported_at is null)`; `engine_emit` returns early under `engine.bulk`). Revoke restated.
- `public.webhook_delivery` from its newest body (20261011062525_connections_fixes.sql): after its own lead/webhook event, when the delivery
  MADE the contact, one `contact.tag_added` per tag through `engine_event_add` (source `db`, random external id, like `engine_emit`). The import
  inside still runs under `engine.bulk`; a lead matched to an existing contact adds none. Grants restated (service role only).
- `public.engine_match_events` from its newest body (20261011084116_apply_pack_workflows.sql): only the queue branch's update changes,
  setting `reentry_trigger_id = v_trigger ->> 'id'` beside `reentry_vars`. Grants restated.
- `private.engine_start_queued` from its newest body (20261010224111_engine_reentry_vars.sql): the queued run's `trigger_id` is
  `coalesce(r.reentry_trigger_id, r.trigger_id)`. Revoke restated.
- Diffs of the four bodies against their sources: only the lines named above (plus `create` → `create or replace` for engine_contact_events).

## Carries

| Carry | How it is met | Test |
|---|---|---|
| 1 EN69 | capture trigger + webhook_delivery above; imports (import_contacts, imported contacts, engine.bulk) emit nothing; both triggers on one workflow: **after_end** one live run (started by Contact created, the first event) and a `blocked REENTRY_LIVE` line for the tag event; **queue** one live run plus ONE pending start (however many tag events), which starts when the first run ends, recorded as started by Tag added | `engine_tags_on_create.test.sql` (19): by hand, a tag listed twice, no tags, a member's insert (definer), import / imported / bulk quiet, later tag as before, after_end, queue, queued start's trigger, the fallback for an older pending start; `webhook_delivery.test.sql` +2 (new tagged lead: lead then two tag events; matched lead: none) |
| 2 agree with segments | same operators and value rules; ruling 26; money in cents; dates in the client's zone (`facts.zone`) | int "contact conditions agree with contacts_in_segment": 12 filters (single and two-condition: tags, email, source, created_at days, custom number, date, multi-select, boolean, text) × 6 contacts, `contacts_in_segment` called through `Fixture.owner()` (aal2), branch result equals membership for every pair |
| 3 workflow trigger is / is not | `run.trigger` = `enrollments.trigger_id`. EN51 shared event: the matcher records the **first trigger in the workflow's own order** whose kind is in the event's kinds and whose params match; for a new contact made by a web lead with both "Contact created" and "New lead", that is whichever is listed first; a lead matched to an existing contact records "New lead". Queued re-entries now record the queuing trigger (reentry_trigger_id) | int "a branch on which trigger started the run" (t_form01 lead.received / t_tag001 tag added, each run its own path, trigger ids asserted); int "a web lead that made its contact records the first matching trigger, and the branch follows it"; unit run.trigger cases (test run: neither is nor is not holds) |
| 4 EN10 | facts are read in memory per visit; the `branch` line stores only the index; nothing goes into run vars or step detail; no invoice facts yet (Task 24 adds them under the same rule) | step unit test asserts the branch line detail is `{ branch: n }` only |
| 5 test runs | `simulateRun` calls `matchesWhen` on `loadFacts` output (the executor's function and loader); the 600-step cap test still passes | test-run unit: deal branch, no-trigger step text; existing cap test |
| 6 builder | native selects and inputs, every control named ("Field of condition 1", "Compare condition 1", "Amount in dollars for condition 1", …), "deal" not "opportunity", And/Or text and legends, "Otherwise" always present | e2e: two-set condition by selects + one number reads "Takes this path when: Deal value is at least $5,000.00, or tags include vip", survives reload, no codes in the card's text, publishes, 375 px without sideways scroll, axe clean |
| 7 rules | `migration new`; definers keep `search_path = ''`; grants restated; EN13 noted in the header; `demo:reset` after every run that matched events | — |

## TDD evidence
- Tests written first. Red: `npx vitest run tests/unit/automation` → 34 failed in 5 files (conditions.test.ts could not import; definition,
  publish-check (structure + new codes), test-run (`lookups.matches is not a function`), step branch tests). pgTAP:
  `engine_tags_on_create` failed 1–3, 5, 14–15 and stopped at 15 of 19 (`reentry_trigger_id` missing); `webhook_delivery` test 31 failed.
  `engine-branches.test.ts` failed to import.
- Green after implementing; two follow-ups found by tests: the sentence lower-cased "A field…" wrongly (fixed), and the reason-code scan
  flagged a literal in a comment and the currency code (comment reworded; `USD` added to describe.test.ts NOT_REASONS as a currency code).
- Mutations (each applied alone, the file run, the source restored and compared byte for byte): list "is not" false on an empty list → the
  agreement test fails on `custom.colours neq blue`; the open-deal filter dropped → the open-deal int test fails; blank strings not missing →
  conditions unit fails; days counted in UTC instead of the client's zone → conditions unit fails; the executor reading `trigger_id: null`
  → step unit fails. The SQL changes were shown red before the migration existed (above).

## Counts (in this worktree, after `npx supabase db reset`, `npm run seed:packs` (13 packs), `npm run demo:seed`)

| Check | Result |
|---|---|
| `npm run test:db` | 50 files, 3159 tests, PASS (3138 + 19 new file + 2 webhook_delivery) |
| `npm test` | 147 files, 3871 passed (3838 + 33) |
| `npm run test:int` | 18 files, 148 passed (143 + 5 engine-branches); then `npm run demo:reset` |
| `npm run gen:types` | additive: `enrollments.reentry_trigger_id` |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npx playwright test tests/e2e/workflows.spec.ts` (port 3100) | 21 passed (20 + 1 new), run three times (the last after the final edit) |
| also run (touched by EN69 / the step card): connections, crm-flow, csv-import, clients-contacts (with workflows: 41 passed); design, settings, agency-os, pipelines-tasks | 63 passed |
| afterwards | `npm run demo:reset`; port 3100 free; no background process |

The dev server's "The destination stream errored while writing data" line (Task 13/14 note) and the theme-change console lines of the
design spec are pre-existing.

## Deviations (and why)
1. **The `branch` history line keeps `{ branch: i | "else" }`**, not the brief's `{ index }` with -1: the run log (`describe.ts`),
   `workflow_test_log`'s SQL whitelist (branch a number or "else") and every stored line read that key; changing it would split old and
   new lines for no gain.
2. **`ConditionFacts.zone` and a 4th `loadFacts` argument `zone`**: carry 2 says dates in the client's zone; `ScopedDb` cannot read
   `clients`, and both callers already hold the zone.
3. **`describeWhen(when, label, words?)`**: the optional third argument names values the way the owner sees them (stage and pipeline
   names, trigger summaries, custom money); without it a key would show.
4. **The condition field pattern is permissive** (`^[a-z]+(\.[a-z0-9_]+){1,2}$`): an unknown record or field is a publish error
   (UNKNOWN_FIELD), not a structure error, so a draft naming a field deleted since still saves (as Task 2's design puts cross-reference
   rules in publish checks).
5. **Lists: "is not" holds for an empty list**, as `contacts_in_segment` reads tags and multi-select fields (`not (tags @> [v])`), though
   the brief's ruling-26 sentence calls an empty array missing. Agreement with the contact list wins (Review Focus "a branch that disagrees
   with the contact list's filter"). The builder offers no "is not" on tags.
6. **Blank (whitespace-only) strings are missing** (brief); `contacts_in_segment` treats only `''` as empty. Values are trimmed on write by
   the app, so the two agree in practice; the agreement fixtures hold no whitespace-only values.
7. **Date fields count days in the client's zone** (carry 2); `contacts_in_segment` uses the database's `current_date` (UTC). They can
   differ for a few hours around midnight; the agreement fixtures sit far from day boundaries.
8. **Words beyond the brief's list**: a date field's ranges read "is on or after" / "is on or before" (truer than "is at least" for a day);
   created_at offers only the two day operators (as the existing filter editor); `run.trigger` only "is" / "is not".
9. **`enrollments.reentry_trigger_id` and two re-created functions** (not in the brief's file list): a queued re-entry inherited the ended
   run's trigger, so "workflow trigger is Tag added" took the wrong path in queue mode exactly in the EN69 case (a new tagged contact on a
   workflow with Contact created + Tag added).
10. **Paths**: the card says "Path name", "Path N", "Add a path" (brief), "Remove this path"; "Otherwise" stays the fixed path. A new set
    starts with one condition (an empty set would take every run); a new path keeps one empty set (takes every run, as before).
11. **Files beyond the brief's list**: `describe.ts`, `load.ts`, `database.types.ts`, the migration and `engine_tags_on_create.test.sql`,
    `webhook_delivery.test.sql`, and the older tests whose `when` shape changed (`engine.test.ts`, `needs.test.ts`, `step-card.test.ts`) plus
    `describe.test.ts` (USD).
12. **A local `dollars` formatter** in conditions.ts instead of `formatMoney`: `@/lib/format` imports libphonenumber-js, which would join
    the builder's client bundle (as Task 17's lean-bundle ruling avoided for the proposal editor).
13. **Behaviour change for contactless runs**: the old executor sent a run with no contact to the else list; now an empty set (or
    conditions that hold, e.g. `run.trigger`) can take a path for it, as the brief's rules say.
14. **The test run reads the contact's newest open deal** even when the workflow's subject is a deal (a test picks a contact).

## Concerns for later tasks
1. **Tasks 22, 24, 71**: append to `CONDITION_FIELDS` and fill `loadFacts`' appointment, invoice and score. For status-only clients a
   condition may read invoice status, but amounts and pay links must stay out of vars and step detail (carry 4 holds today because only the
   branch index is stored). `deal.value_cents` is readable in facts for every client (deals are not EN10's invoices/payments).
2. **Every intake path that creates contacts through `import_contacts`** (forms, bookings, lead connectors, Tasks 22/45/47 and on) runs
   under `engine.bulk`, so it must add `tag_added` events for the contacts it made, as webhook_delivery now does (EN69), or "Tag added"
   misses them.
3. **Queue mode with EN69**: a new contact with several tags leaves one pending start; the latest queuing event's trigger and vars win.
4. **Day boundaries**: if the contact list should count days in the client's zone too, main's `contacts_in_segment` needs the zone (it is
   main's function; merge checklist item 3 already re-copies it).
5. **Ponytail limits** (commented in code): text ranges compare by character code, not the database's collation (not offered in the
   builder); a custom number stored as text by hand compares as text; a stage key shared by two pipelines is one choice naming both.
6. **EN13 / merge checklist**: the newest bodies of `webhook_delivery`, `engine_match_events`, `engine_start_queued` and
   `engine_contact_events` are now in `20261011122555_engine_tags_on_create.sql`; it is re-stamped with the other engine migrations.
7. The branch line's words in the run log and test run still say "Branch «X» matches" / "branch N" for a path with no label (labels are
   stored, so new paths read "Path 1"); a words pass can align them.

## Fix round 1

Commit: `34143d0 fix(engine): one client day for branches and lists, test runs on their own clock, no blank conditions` (17 files, staged by
path; tree clean; not pushed). `e216a66` is untouched. New migration `supabase/migrations/20261011130111_segments_client_day.sql` (made with
`npx supabase migration new segments_client_day`).

| Item | Where | Change |
|---|---|---|
| 1 EN70 | migration; `conditions.ts` | `contacts_in_segment` re-created from its newest body (`20261011052718_engine_match_one_contact.sql`, E1's `p_contact_id` kept, grants restated): it reads `clients.timezone` in its client lookup (same 42501 when missing), and the day operators count whole days in the client's zone, a date field from today there, `created_at` by the day it fell on there; a date alone compared with a time (`created_at gte '2026-10-01'`) is that day's midnight in the client's zone. Signature unchanged, so `engine_contact_matches` (trigger filters) counts the client's day too. The evaluator now counts `created_at` by the client's day as well (was 24-hour periods back from now). MERGE CHECKLIST note in the header: copy this body over main's at the merge. |
| 2 test-run clock | `test-run.ts` | branches use `matchesWhen(b.when, { ...lookups.facts, now })`, the simulated time the run reaches them |
| 3 one-contact form | `engine-branches.test.ts` | the agreement helper also calls `contacts_in_segment` with `p_contact_id` for each contact and asserts the same answer |
| 4 deal workflows | `actions/workflows.ts`, `components/test-run.tsx` | for `settings.subject === "opportunity"` the test reads the contact's most recently updated deal of any status (`order by updated_at desc, id desc limit 1`) and reads it as the run's own deal; the result carries `deal` (its name, or null) and the panel says "On their most recently updated deal, «…»." or "This contact has no deal, so conditions on a deal are not met." The name is shown, never logged. Contact workflows are unchanged (newest open deal, no `deal` in the result). |
| 5 blank conditions | `publish-check.ts`, `describe.ts` | publish check `CONDITION_EMPTY` "Enter a value in every condition of this step." (once per if/else) for `eq`, `neq`, `contains`, `gte`, `lte` with an empty or blank string value. A publish check, not the schema: drafts must still save the new condition row the card adds empty (Task 2's rule that half-filled steps save). REASON_TEXT words added. |
| 6 Path | `test-run.ts`, `load.ts`, `describe.ts` | "Path «X» matches", "No path matches: goes to Otherwise", run log "No path matched: took Otherwise", "path N" / "Path N" fallbacks |
| 7 tags | `step-card.tsx`, `conditions.ts` | tags offer "does not include" (`neq`); `opWords("neq", "tags")` is "does not include"; the sentence reads "tags do not include hot" |

### Tests
- `conditions.test.ts` (+1, 15): the day a contact was made counts in the client's zone (11:59 PM vs 12:01 AM Chicago time 30 days back;
  the same instants on a UTC client); tags "does not include" (words, an empty list, the sentence).
- `test-run.test.ts` (+1, 13): "wait 10 days, then if Contact created more than 30 days ago" on a contact made 25 days ago takes the path.
  `step.test.ts` (+1): the live side, the same branch at the step's own clock (else at the start, the path 10 days later).
- `publish-check.test.ts` (+4 cases ×2 + one message): includes with no tag, a blank "is not", an empty range; control: `is_empty` and 0.
- `tests/unit/actions/workflows.test.ts` (+1): a deal workflow's test (latest deal of any status, read by id, named, not logged; no deal
  says so; a contact workflow names none).
- `engine-branches.test.ts` (+1, 6): the agreement check runs whole-client and one contact at a time for both agreement tests; new
  "contact conditions agree with contacts_in_segment across the client's midnight (EN70)": the client's zone is Pacific/Kiritimati or
  Pacific/Pago_Pago, whichever's date differs from UTC's at run time; date values and created_at instants sit one minute either side of the
  client's midnight 30 days back; five filters (date older/newer, created_at older/newer, created_at gte a date alone), with the expected
  answers pinned.
- e2e `workflows.spec.ts`: the tags Compare select lists includes, does not include, is empty, is not empty.
- Red first, each against the code before its change: the test-run clock test failed with `lookups.facts`; the EN70 unit test failed with
  24-hour periods; the four CONDITION_EMPTY cases failed with the check removed; the deal-workflow action test failed against e216a66's
  action; with the new migration moved aside and the database reset, the EN70 agreement test failed (`custom.renewal older_than_days 30`:
  branch `[false, true, false, false]`, list `[false, false, false, false]`), then passed with it.

### Counts (after `npx supabase db reset`, `npm run seed:packs` (13 packs), `npm run demo:seed`)

| Check | Result |
|---|---|
| `npm run test:db` | 50 files, 3159 tests, PASS (main's `segments.test.sql` unchanged and passing: its client is on UTC) |
| `npm test` | 147 files, 3883 passed (3871 + 12) |
| `npm run test:int` | 18 files, 149 passed (148 + 1); then `npm run demo:reset` |
| `npm run gen:types` | no change (signature unchanged) |
| `npm run typecheck` / `npm run lint` | clean / clean |
| e2e on :3100: `workflows.spec.ts`, `clients-contacts.spec.ts` (segments), `design.spec.ts` | 66 passed; then `npm run demo:reset`; port 3100 free, nothing left running |

### Notes
- created_at's day operators changed meaning in the contact list too (calendar days in the client's zone, not 24-hour periods in the
  database's zone). Main's segment tests pass unchanged (UTC client); existing saved filters on non-UTC clients can move by a day at the
  boundary, which is the point of EN70.
- A value with a time but no offset (`2026-10-01 10:00`) is still read in the database's zone by the list and in the runtime's by the
  branch; neither the builder nor the contact list offers one.
