# Task 80 review: template gallery (669c831..902a779)

**Spec Compliance:** ✅

⚠️ Could not verify / for the controller:
- E2E not re-run (rules). The report's workflows 35/35 and agency-os + connections + hq 23/23 are unverified. I read the four new tests; they assert real behaviour (URL, focus, live text, list row Off / Draft only, axe, 375 px scroll width).
- The EN82 funding / credit-repair path exists only as unit fixtures, because neither overlay has templates today (carry 3 asks for exactly that). No live DB proof is possible yet.
- The race between the key check and the insert (two tabs) is covered only by the fake (`failOnce` 23505). The unique key it relies on is real (see "Checked outside the diff").
- The category heading "AI agency" contains "AI" (a `TOOL_WORDS` entry). Carry 6 says category headings are the pack names. I read it as an industry name, not an AI or tool name in template text, so I logged no finding. If EN65 is meant to cover pack names, the controller needs to rule on it; it would then be plan-mandated.

## Strengths
- **EN81 is done the way it was ruled.**
  - `addTemplate` goes through the private `insertDraft` with an optional `key`, never `createDraftWorkflow`.
  - `requireClientAdmin` moved to the top of `createDraftWorkflow` (workflows.ts:149) and into `duplicateWorkflow` (162), at the same point in each flow as before.
  - `mode` and `key` are still private arguments. The input schema of `addTemplate` is `{client_id, template_key}` only, and `z.object` strips anything else, so no draft can come from the browser.
  - A unit test pins Duplicate / describe-it as CR007 for staff, and shows that a stray `key` in their input writes nothing.
- **The template is server-sourced (EN64, carry 4).**
  - Every pack is read under RLS, and `latestPacks` takes each pack's newest version.
  - `galleryFor` strict-parses each template and runs `publishErrors`, and `insertDraft("strict")` parses it again.
  - An unknown, very long or odd key gets plain words with nothing written (tested).
- **Trashed keys (carry 2).**
  - The key check has no `deleted_at` filter. The test asserts that no `is` / `deleted_at` filter is added.
  - A 23505 on the keyed insert falls back to "<name> (copy)" without the key, so "That already exists" cannot come back.
  - The card shows "In Deleted", a link to the Deleted view, and "Add a copy". The e2e covers the whole trash round trip.
- **EN82 is enforced in one place (`galleryFor`) and used by both the page and the action.**
  - The source version prefers a non-regulated pack, so another client never gets the funding version of a shared key.
  - The client's own version is used only for its own pack, and falls back when it fails the checks.
  - Tests cover funding, credit-repair, hvac, no-pack, the shared key, the fallback, and the refusal wording.
- **Words.**
  - `readable()` swaps pipeline, stage and field keys for the pack's names before the spec's `describe` runs. The `key()` schema accepts names, so `safeDescribe` does not fall back to the label.
  - Placeholders show by their labels.
  - A code regex runs in both the unit and the e2e tests. A tool-word test covers names, sentences and the template's own step text.
- **Accessibility.**
  - One h1, h2 per category, h3 per card.
  - Preview is a native `<details>`.
  - Each card has its own always-present `aria-live` region.
  - Add stays focusable while it works (`focusableWhenDisabled`), and focus stays on it after a refusal (asserted in e2e with a real offline route). After a success, focus moves to the "Added" sentence, which has the link.
  - Axe runs at 375 px before and after every preview is opened, and on the list's two starts.
- **URL hygiene.** Only `q` (1–80) and `category` are kept. A category is echoed only when it is one of the gallery's. The e2e proves `contact=31`, an 81-character `q` and a made-up category are dropped and never echoed.
- `createWorkflow` is untouched. Both starts are present. No SQL. The commit subject and trailers are correct, and the files were staged by path.

## Issues

### Critical
None.

### Important
None.

### Minor
1. **The "Needs" words for missing records are not the builder's words, as carry 5 asks** (`src/lib/automation/gallery.ts:339-357`).
   - What: the gallery writes new sentences, such as "This client has no deal field Last service: add it in Settings → Fields, or choose another in the workflow".
   - Why: for the same fact, the builder says other things:
     - "a pipeline that no longer exists" (`catalog.ts:24`);
     - "This condition uses a field that does not exist." (`publish-check.ts:98`);
     - "A field that no longer exists" (`step-card.tsx:477`).
   - So after the add, the card and the builder say different things. The builder's "no longer exists" would be false for a template, so the gallery's choice is defensible. But it is undeclared for fields (deviation 10 covers pipelines only).
   - Fix: a controller ruling. Either accept the gallery's sentences (and later carry them to the builder and to the list, with concern 4), or align them.
2. **`template_key` has no bound** (`src/lib/actions/workflows.ts:179`).
   - What: `z.string(UNKNOWN_TEMPLATE)` accepts any string up to the action body limit.
   - Why: the action then reads the client and every pack, and builds the gallery (twice on a refusal, line 188), before it answers "not available".
   - Fix: right after `begin`, `if (!/^[a-z][a-z0-9_]{0,39}$/.test(data.template_key)) throw fail(UNKNOWN_TEMPLATE);`. This keeps the plain words and avoids the field-error path the implementer hit.
3. **The step count does not match the preview** (`page.tsx:57`, `template-gallery.tsx:73`).
   - What: the card says "6 steps" above a preview of 5 lines for Speed to lead. `walkNodes` counts the email inside the wait's timeout, which shares the wait's line.
   - Why: it is accurate, but a reader counting the lines will wonder.
   - Fix: count the preview lines, or say it ("6 steps, 1 of them inside a wait").
4. **"Starts when …" assumes every trigger sentence is a clause** (`page.tsx:55`).
   - What: some registry sentences are not clauses. "You start it from a contact" gives "Starts when you start it from a contact."; Task 79's "No stage change for 3 days in any pipeline" gives "Starts when no stage change for 3 days…".
   - Why: today's three templates read fine, but later templates (Tasks 23–37) appear "with no change".
   - Fix: a gallery-side wording for those kinds, or drop "Starts when" when the sentence is not a clause.
5. **A stored template the checks refuse disappears without a trace** (`src/lib/automation/gallery.ts:83`).
   - What: a template that fails today's strict schema or `publishErrors` is dropped with no log line.
   - Why: the "none left out" unit test guards the shipped files. But drift between the DB's latest version and the files, or a publish check tightened later, would make a template vanish silently.
   - Fix: `console.error("gallery", { code: "TEMPLATE_REFUSED", ids: [pack.key, key] })`, codes and ids only.

## Assessment
**Task quality:** Approved
**Reasoning:** Every brief item and carry is met:
- EN81 path and checks;
- EN82 in one shared filter;
- the trash counts, with a 23505 fallback to a copy;
- server-side latest-version templates;
- names, not keys;
- both starts;
- the accessibility details;
- the URL rules.

Every caller of the private insert path still has the right gate. The findings are wording and robustness polish.

## Checked outside the diff (risk → check)
- **Did an owner/admin-only path lose its check when `requireClientAdmin` left `insertDraft`?**
  - Check: grep for `insertDraft` in `src` and `tests`. It is called only at workflows.ts:135 (its own copy retry), 150 (`createDraftWorkflow`, after `requireClientAdmin` at 149), 163 (`duplicateWorkflow`, after `requireClientAdmin` at 162) and 197 (`addTemplate`, member by EN81).
  - It is not exported, and no other file references it.
  - Callers of `createDraftWorkflow`, `duplicateWorkflow` and `addTemplate` in `src`: only the list's Duplicate and the gallery card.
  - The DB never enforced owner/admin on this insert (see the next check), so nothing lost DB-level protection.
- **Can members write `key`, and can staff insert?**
  - Live check of `information_schema.column_privileges`: authenticated has INSERT on `client_id, draft, folder, key, name`, and UPDATE only on `draft, folder, name`.
  - `pg_policy`: `workflows_insert` with check `client_id = any(array(select private.accessible_client_ids()))`.
  - Defaults: `enabled` is false, and there is no enabled or version grant, so an add lands off and unpublished.
  - Triggers: `reject_sensitive_draft` (CR020 maps through `dbFailure`) and `enabled_at`. Nothing touches `key`.
- **Do trashed rows and the key uniqueness interact safely?**
  - Live check: `workflows_client_id_key_key UNIQUE (client_id, key)` is not partial, so a trashed row holds its key.
  - `workflows_select` is `accessible_client_ids()` with no `deleted_at` filter, so staff see trashed rows too. The key check and the page's key map therefore see exactly what the unique key sees.
  - The only other unique keys are `(client_id, id)` and the pkey. So the 23505 fallback is reached only by the key, and a key-less retry cannot loop.
  - `workflows_key_check` uses the same regex as `WORKFLOW_KEY` in gallery.ts.
- **Is the packs table what the gallery assumes (merged definitions, archetype, members read it)?**
  - Live select: 13 packs at v2. The bases carry `archetype = key`. The `workflows` key sets match the files (speed_to_lead everywhere, plus the two ai-agency checklists).
  - `packs_select` uses `private.is_any_agency_member()`.
- **Do the page's record reads match the schema?**
  - The `field_definitions.object` check allows `contact | company | opportunity`, which matches `recordNeeds`.
  - `pipeline_stages` has `client_id, pipeline_id, key`.
  - `pipelines`, `pipeline_stages` and `field_definitions` have no soft-delete column, so none is missed.
- **Do the `describe` sentences fall back to labels once keys are swapped for names?**
  - Read `catalog.ts`: `key()` is `exact()` (non-blank, no surrounding spaces), so swapped names parse.
  - Triggers get the original params plus names through `pipelineNamed`.
- **Does the builder have its own "Needs" words for carry 5?**
  - grep of `workflow-builder.tsx` and `step-card.tsx`: no Needs section. Only the select option "A field that no longer exists" and the publish error. This is the basis of Minor 1.
- Confirmed that `src/` and `tests/` at HEAD are identical to 902a779 (ledger-only commits since then).
- The commit message has the subject and both cloud trailers.

## What I ran
- `npx vitest run tests/unit/automation/gallery.test.ts tests/unit/actions/workflows.test.ts`: 2 files, 51/51 passed (9 + 42), in 1.95 s, with no stderr noise.
- Read-only `npx supabase db query --local` selects, on `pg_constraint`, `pg_indexes`, `pg_policy`, `information_schema.column_privileges` / `columns`, `pg_trigger` and `public.packs`.
- Nothing else: no e2e, no suites, nothing written but this file.
