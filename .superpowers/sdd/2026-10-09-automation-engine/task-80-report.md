# Task 80 report: Template gallery for existing clients

Status: DONE_WITH_CONCERNS. All checks pass. The concerns are small: they are listed at the end, for later tasks or a nod.

- Checkout `/home/user/trifecta-crm`, branch `feat/automation-engine`. BASE 669c831; HEAD was 3a09d16 when I committed (the controller's dispatch commit).
- Commit: `902a779 feat(workflows): template gallery for existing clients, added off for review`. 9 files, staged by path, with the cloud-context trailer. Not pushed.
- Read first:
  - cloud-context.md, dispatch-common.md, task-80-brief.md, task-80-carries.md;
  - task-13/17/18/78 reports, with their fix rounds;
  - progress.md: EN64, EN65, EN66, EN79, EN81, EN82 and every "Task 80" line;
  - the plan's amendment index and Global Constraints;
  - preflight rows: EF22, EF45, T13/T17/T18 → T80;
  - `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/page.md` (`params` and `searchParams` are promises, `PageProps<"/route">`);
  - `01-app/01-getting-started/07-mutating-data.md` (server functions are POST-only; check auth in each).
- No SQL: no migration was needed. I checked the live schema:
  - the `workflows_client_id_key_key` unique constraint;
  - `workflows_key_check`;
  - the member column grant `insert (client_id, key, name, draft, folder)` (EF22).

## What was built, file by file

### `src/lib/automation/gallery.ts` (new; no server imports)
- **`EVERY_BUSINESS = "For every business"`.**
- **`type GalleryPack = { key, name, definition: unknown }`.** It takes a packs-table row or a pack from the files. The definition is read defensively with a small zod reader:
  - it reads `archetype`, `pipelines` with their stages, `fields` and `workflows`;
  - a part with the wrong shape is set aside;
  - a pack the engine cannot read shows no templates, and the page still renders.
- **`type GalleryTemplate`.** It has the brief's fields: `key, name, category, packKeys, triggers, steps, needs: Needs[], definition`.
  - It also has `records`: the pipelines (with stages) and the custom fields of the template's pack that its triggers and steps name, with the pack's names. The card uses them to say what a client lacks.
- **`latestPacks(rows)`.** Each pack's newest version (EN64).
- **`galleryFrom(packs)`.** One entry per template key.
  - **Category.** A key that every base pack has (bases are `archetype === key`) is "For every business". Any other key goes under its source pack's name.
  - **Source pack.** A base comes first, because its overlays inherit the template. Next is any pack other than funding and credit repair. Then packs go by name.
  - **Only templates that can be added.** Each template is strict-parsed and must pass `publishErrors`. A template that fails today's checks is left out, because it could not be added as it is.
  - **Fields.** `needs = neededConnectors(def)`. `triggers` and `steps` come from `describeDefinition` with the source pack's names.
  - **Order.** For every business first, then categories by name, then templates by name.
- **`galleryFor(packs, packKey)`.** What one client may browse and add.
  - **EN82.** A template that only the funding and/or credit repair packs have is shown only to clients on one of those packs.
  - **The client's own version.** When the client's own pack has its own version of a key, that version is used, because it is what its `apply_pack` installs.
    - If that version fails today's checks, it falls back to the version every other client gets.
    - Another client never gets a funding or credit repair version.
- **`galleryCategories`, `parseGalleryParams`, `filterGallery`.**
  - The address holds `q`, trimmed and 1–80 characters, and `category`. Nothing else is kept.
  - The page keeps the category only when it is one of the gallery's.
  - The search reads template names only.
- **`describeDefinition(def, names?)`.** Returns `{ triggers, steps }`.
  - **Triggers.** Each trigger's own `describe`, with names.
  - **Steps.** One line per step, in order.
    - **If/else:** an `If <describeWhen>: …` line for each branch, then `Otherwise: …`. Inner steps are joined with ", then ", or "go on" when there are none.
    - **Split:** one line per path: `A (50% of contacts): …`.
    - **Waits:** in words. For example, `Wait up to 15 minutes for a reply. If it does not come: send the email "…"`, a recurring wait through `recurringWords`, and a condition wait through `describeWhen`.
    - **Go to:** `Go back to step N (<label>), at most M times`.
    - **End:** `End the workflow`.
  - **Placeholders.** They read by their labels: `{{contact.first_name}}` → `[Contact first name]`.
  - **Names, not keys (carry 6).** A pipeline, stage or set-field key in a step's params is swapped for its pack name before the spec's own `describe` runs. Triggers and calculations use `names` directly. Condition fields and values use the builder's labels, the pack's custom field labels, and stage and trigger names.
- **`recordNeeds(template, client)`.** What the client's records lack, in words, each once (carry 5):
  - "This client has no Onboarding pipeline: choose one of its own in the workflow";
  - "This client's Sales pipeline has no Won stage: choose one in the workflow";
  - "Add a pipeline in Settings → Pipelines", for a deal made with no pipeline named when the client has no pipeline;
  - "This client has no deal field Last service: add it in Settings → Fields, or choose another in the workflow".

### `src/lib/actions/workflows.ts`
- **`insertDraft` (private):**
  - **Admin check moved out.** `requireClientAdmin` moved to its two existing callers. `createDraftWorkflow` and `duplicateWorkflow` call it in the same place as before, so their behaviour and messages are unchanged.
  - **Optional `key`.** It takes an optional `key`.
  - **Key taken since it was checked.** A `23505` (the only unique key a member's insert can meet) while a key is given makes the add land as "<name> (copy)" without the key. It never says "That already exists".
  - **Return value.** It returns `{ id, name }`. A small `idAlone` gives the two owner-only paths their old `{ id }` result.
  - **`mode` and `key`** are still arguments of the private function only, never of an exported action's input.
- **`addTemplate({ client_id, template_key })` → `{ id, name }`.** Open to any member who reaches the client (EN81): no role check, and RLS and the column grant decide.
  1. It reads the client's `pack_key` under RLS. No row → "Client not found.".
  2. It reads all `packs` rows, then takes `latestPacks` and `galleryFor(packs, pack_key)`. The template always comes from the server, never from the browser.
  3. An unknown key gets "That template is not available. Reload the page to see the templates there are." (carry 4). It is plain words, not a 500.
  4. A funding or credit repair template asked for by another client gets "This template is only for clients on the Funding brokerage pack." (EN82).
  5. The key check is `workflows.select("id").eq("client_id").eq("key").limit(1)`, with no `deleted_at` filter, so the trash counts (carry 2).
     - No row: it inserts with `key = template_key` and the template's name.
     - A row: it inserts with no key, named "<name> (copy)" (the existing `copyName`).
  6. The insert goes through `insertDraft("strict", …)`, so the definition is strict-parsed again and size-checked. The publish checks already ran in `galleryFor`.
  7. The insert writes only `client_id, name, draft[, key]`. The table defaults make it off and unpublished.
- **Unchanged.** Duplicate stays owner/admin and works as before. `createWorkflow` (blank) is untouched.

### `src/components/template-gallery.tsx` (new, client)
- **`TemplateGallery`.** One `<section>` per category, with an h2, and a `<ul>` of cards.
  - An empty filter says "No templates match. Change the search or the category above.".
  - No templates at all shows an EmptyState.
- **Card** (`<li class="card">`):
  - an h3 with the name;
  - "Starts when <triggers>.";
  - "N steps", which counts every step, inside branches and timeout paths too;
  - "Needs for this client", a labelled list, or "Nothing to set up first.";
  - "Preview": a native `<details>`, whose list is labelled "Steps of <name>".
- **Card action** (`CardAction`):
  - **Not added:** a `method="post"` form with "Add to this client (<name>)". The button stays focusable while busy (`focusableWhenDisabled`).
  - **Added:** the word "Added" and a link "Open <name>".
  - **In Deleted:** "In Deleted", a sentence that owners and admins can restore it there, a link "See it in Deleted (<name>)" to `?status=deleted`, and a post form with "Add a copy (<name>)".
  - **A live region per card** (`aria-live="polite"`) is always rendered.
  - **After a refusal:** the region says "<name> was not added: <reason>" and focus stays on the button (carry 8).
  - **After a success:** focus moves to "Added <name>. It is off, as a draft: read it, then an owner or admin publishes it and turns it on." The link opens the new workflow, and `router.refresh()` turns the card to Added.

### `src/app/(app)/clients/[clientId]/workflows/templates/page.tsx` (new)
- **Title and header.** Title "Workflow templates" and one h1 with the same text. An "All workflows" link and an intro sentence.
- **Search form.** A GET form (`role="search"`, "Find templates") with "Search by name" (type search, at most 80 characters), "Category" ("All categories" plus the categories) and "Show".
- **What it reads, in parallel and under RLS:**
  - the client;
  - every `packs` row;
  - `clientFacts` (the same facts the Workflows list reads);
  - the client's pipelines and stages;
  - its field definitions;
  - its workflows with a key, the trash included.
- **Card states.** Each card's state comes from the key map: new, added (with its id), or deleted.
- **Needs.** `workflowNeeds(def, { ...facts.status, gaps: placeholderGaps(def, facts.context) })`, then `recordNeeds`. These are the list's own sentences: they use `neededConnectors` against the client's real connections.

### `src/components/workflow-list.tsx`
- **Two starts in "New workflow" (carry 7).** The form keeps its name "New workflow".
  - **"Start from a template"** has a sentence and a "Browse templates" link, styled as an outline button.
  - **"Start blank"** keeps the Name field and "Create workflow", as before. `createWorkflow` is unchanged.
- **Empty state.** It now reads "Browse templates above, or name one and press Create workflow.".

### Tests
- **`tests/unit/automation/gallery.test.ts`** (new, 9 tests):
  - the brief's four;
  - no AI or tool word in any shown template text (TOOL_WORDS plus "llm");
  - EN82 with fixture templates in funding and credit repair, open to their own clients only;
  - a client's own pack's version, a key held by funding and HVAC (others get HVAC's), and the fallback when the own version fails;
  - `recordNeeds` words;
  - the address and filter.
- **`tests/unit/actions/workflows.test.ts`** (+5 tests):
  - the brief's two;
  - a key taken between the check and the insert (`23505` → a copy);
  - refusals: EN82 for hvac, credit repair and no-pack clients, a funding client allowed, unknown, very long and odd keys, a client not reached, a bad id;
  - Duplicate and describe-it stay owner/admin and take no key.
- **`tests/unit/actions/fake-supabase.ts`:** `failOnce(key, error)`, a queued failure next to `okOnce`.
- **`tests/e2e/workflows.spec.ts`** (+4 tests, at the end of the serial file). The gallery client is `createClientAsAdmin` (EF45), so I added no new helper. It is named "E2E Workflows gallery" and deleted in afterAll.
  1. **"a client with no workflows adds Speed to lead from the gallery and sees it Off in the list"** (the usability acceptance):
     - the list shows both starts, and "Browse templates" opens the gallery;
     - the h2s are "For every business" and "AI agency";
     - typing "lead" + Enter → `?q=lead&category=` → one card;
     - "Starts when a new lead arrives.", "6 steps", and four Needs lines;
     - Preview shows the five step sentences;
     - an aborted POST says "Speed to lead was not added: Could not reach the server…" and focus stays on the button;
     - one click: the sentence is focused, the "Open Speed to lead" link is present, and the card reads Added;
     - the list row is Off, "Draft only", with its three Needs lines.
  2. **"a template the client already has shows Added with a link"**:
     - staff, on the HVAC client, see Added with the link and no Add button;
     - staff add "Sales stage checklists" in one click (EN81);
     - the link opens the builder.
  3. **"a template the client has in Deleted says so, links there and adds a copy"**:
     - the owner deletes the added workflow from the list;
     - the card shows "In Deleted", the Deleted link and no Add button;
     - "Add a copy" makes and opens "Speed to lead (copy)".
  4. **"the gallery works at 375 px and passes axe"**:
     - no sideways scroll and axe passes, before and after every preview is opened;
     - no codes in the page text (quoted template values aside);
     - the category select narrows to AI agency;
     - `?category=Nowhere&q=<81 x>&contact=31` drops all three and echoes nothing;
     - the list page with both starts fits at 375 px and passes axe.

## TDD evidence (RED, then GREEN)

RED. The logs are in the scratchpad (`t80-red-unit.log`, `t80-red-e2e.log`).

- `npx vitest run tests/unit/actions/workflows.test.ts tests/unit/automation/gallery.test.ts`:
  - gallery.test.ts: "Cannot find package '@/lib/automation/gallery'";
  - workflows.test.ts: 4 failed with `TypeError: addTemplate is not a function`; the guard test of the unchanged paths already passed.
- `npx playwright test tests/e2e/workflows.spec.ts -g "gallery|already has shows Added|in Deleted says so"`:
  - 1 failed: the "New workflow" form had no "Start from a template" / "Start blank" headings;
  - 3 did not run (serial file).

GREEN, after implementing:

- **Unit:** gallery 9/9 and workflows 42/42.
  - My own test expectations were wrong twice: the spec's 40-character clip of a task title, and a long key going through `begin`'s field-error path. For the second I dropped the `max` on `template_key`, since the lookup already refuses any unknown string.
  - I then added the test for a key held by both an overlay and a regulated overlay. It caught a gap in the source choice: a pack's name alone would have picked funding's version for everyone. That is fixed by preferring a pack other than funding and credit repair.
- **E2E:** the four new tests passed on the first run after implementing.

## Counts (run once each before committing, in this checkout; stack on 553xx, app on 3100)

| Check | Result |
|---|---|
| `npm run test:db` | 57 files, 3395 tests, PASS (unchanged: no SQL) |
| `npm test` | 151 files, 4087 passed (4073 + 14: gallery 9, actions 5). Re-run after the last wording edits: same |
| `npm run test:int` | 21 files, 176 passed. Run with `MAILPIT_URL=http://127.0.0.1:55324`; see below |
| `npm run typecheck` | clean (exit 0) |
| `npm run lint` | clean (exit 0) |
| `npx playwright test tests/e2e/workflows.spec.ts` (whole spec, PLAYWRIGHT_BROWSERS_PATH from cloud-context) | 35 passed (5.2 min) |
| `npx playwright test tests/e2e/agency-os.spec.ts tests/e2e/connections.spec.ts tests/e2e/hq.spec.ts` (the other specs that open the Workflows list) | 23 passed (2.4 min) |
| `npm run demo:reset` | done after the e2e and integration runs. No `db reset` was done, so no `demo:seed`. Ports 3100 and 4699 free afterwards |

About `test:int`:

- The first run had 2 failures in `tests/integration/invite.test.ts` with `ECONNREFUSED 127.0.0.1:54324`.
- That test reads `MAILPIT_URL` and defaults to 54324, the other checkout's Mailpit port. This stack's Mailpit is 55324 (cloud-context.md). It is not related to this task.
- The re-run with `MAILPIT_URL` set: 176/176.

A visual check, not committed: a temporary copy of the spec took screenshots of the gallery at 1280 px and 375 px and of the list. The spec was then restored, and `grep -c screenshot` gives 0. Both widths read cleanly: one column at 375 px, two at md.

## Deviations, with reasons
1. **`addTemplate` returns `{ id, name }`, not `{ id }`.** The add may land as "<name> (copy)" because of a key taken in another tab or a trashed key. The page must name the workflow it made and link to it, so the server says which name it got. This is a superset of the brief's shape.
2. **`galleryFrom` takes `definition: unknown`, not the typed `{ workflows?: Record<string, WorkflowTemplate> }`.**
   - The page passes packs-table rows (jsonb), and the definition is read defensively inside.
   - The brief's shape is still accepted.
   - It also reads `archetype`, to find the base packs for "a key in every base pack", and the pack's pipelines and fields for names.
3. **`GalleryTemplate` has an extra `records` field.** It holds the pack's names for the pipelines and fields a template names, which Needs uses without keys.
4. **`describeDefinition(def, names?)` has an optional second argument.** The gallery passes the template's pack names, so sentences carry names, not keys (carry 6). With no argument it behaves as the brief says.
5. **`insertDraft` signature.** It no longer takes `userId`. The `requireClientAdmin` call moved to its two existing callers, at the same point in each flow, because the template path is for any member (EN81 says to use this path and not `createDraftWorkflow`).
6. **A file outside the brief's list:** `tests/unit/actions/fake-supabase.ts` gained `failOnce`, used for the race-to-a-copy unit test.
7. **The publish-shape check runs in `galleryFor`/`galleryFrom`, not separately in the action.** A template that fails the strict parse or `publishErrors` is never in the gallery, so the action refuses it as not available. `insertDraft("strict")` parses it again before the insert.
8. **"Added" cards offer no "Add a copy".** That follows the brief: "Added" with a link. A copy is offered for a trashed key (carry 2), and the action makes a copy whenever the key is taken. An owner can also Duplicate a live one from the list.
9. **The step preview clips long text.** A task title, for example, is clipped at 40 characters, because the specs' own `describe` clips. It reads the same as the builder's card.
10. **A pipeline the client lacks is phrased as a fact plus a choice,** "This client has no Onboarding pipeline: choose one of its own in the workflow", not as "Add the Onboarding pipeline".
    - A pipeline's key comes from its name (`keyFromName`), and the AI agency pack's "Onboarding" pipeline has the key `delivery`.
    - So adding a pipeline named "Onboarding" would not match the trigger. Telling the person to pick their own pipeline in the builder is the honest instruction.

## Concerns for later tasks
1. **Re-applying a pack keeps skipping a trashed key (carry 2, as asked).**
   - `apply_pack` (Task 17) installs a template only when the client has no workflow with that key, the trash included.
   - So while a template's workflow is in Deleted, a pack re-apply or upgrade does not install it again. The gallery offers "Add a copy" instead.
   - Once the purge removes the trashed row after 90 days, a re-apply installs the template again under its key, beside any "(copy)" that exists. The copy has no key, so nothing ties the two together.
   - `apply_pack` is unchanged.
2. **Copies have no key,** so a later `workflow.start` / `workflow.remove` step that names a template by `{ key }` reaches the keyed original only. A copy is never reached by key.
3. **The list's Needs column does not show the record needs.** The Workflows list (`loadWorkflows`) shows connections and business values only. The pipelines and fields a client lacks show on the gallery card, not in the list after adding. If wanted, `recordNeeds` could feed `loadWorkflows` (it needs the client's pipelines and fields there).
4. **Integration environment.** `tests/integration/invite.test.ts` needs `MAILPIT_URL=http://127.0.0.1:55324` in this container. The controller may want it in the run instructions or in the container environment. I did not read `.env.local`.
5. **Templates whose version is installed at publish.** The gallery adds a template as a never-published draft. The list shows "Draft only" until an owner or admin publishes it. That is intended (off, for review), but it differs from Task 17's install as version 1.
6. **EN13.** No migration was added, so nothing to re-stamp for this task.

## Cleanup round 1

Commit: `844cc45 fix(workflows): gallery bounds the template key, reads triggers and step counts plainly, logs refused templates`.
- 8 files, staged by path, with the cloud trailer. Not pushed.
- The earlier commit `902a779` is untouched.
- M1 is ruled: the Needs sentences stay.

### Changes
| Item | Where | Change |
|---|---|---|
| M2 | `src/lib/actions/workflows.ts` (`addTemplate`) | Right after `begin`, a key that does not match `WORKFLOW_KEY` (`/^[a-z][a-z0-9_]{0,39}$/`, the `workflows_key_check` pattern, now exported from gallery.ts) gets the same plain words: "That template is not available. Reload the page to see the templates there are.". This happens before any client, pack or workflow read. |
| M3 | `gallery.ts` `stepCountWords(def)`; the card shows it | The count says how many steps share another step's line in the preview. Examples: "6 steps, 1 of them inside a wait" (Speed to lead); "1 step"; "8 steps, 5 of them inside a step's failure path, a wait and an if/else"; "5 steps, 3 of them inside 2 waits". A step nested two levels deep counts under its top-level step. I chose "say it" over "count the lines" because a line-count would make an if/else with one step read as several steps. |
| M4 | `gallery.ts` `startsWords(sentences)`; the card shows it | "Starts when …" leads only when every trigger sentence is a clause (it starts with A, An, Any, The or One): "Starts when a new lead arrives.", and several are joined with ", or ". Any other sentence gets a neutral lead: "Trigger: No stage change for 3 days in any pipeline.", "Trigger: You start it from a contact.", "Trigger: Every day at 7:00 AM.". Several sentences that are not all clauses read "Triggers, any one of them: A. B." A trigger whose settings fail its schema falls back to its label, which is never a clause, so it reads "Trigger: Deal has not moved." |
| M5 | `gallery.ts` | A stored template refused by the strict schema or `publishErrors` logs `console.error("gallery", { code: "TEMPLATE_REFUSED", ids: [packKey, key] })` (codes and ids only) and is dropped. So is a key that `workflows_key_check` would refuse. A client's own version that is refused and falls back to the shared one logs too. `tests/unit/automation/describe.test.ts` lists `TEMPLATE_REFUSED` among NOT_REASONS: it is a log code, never shown and never stored. |

### Tests (written first: RED, then GREEN)
- `tests/unit/automation/gallery.test.ts` (9 → 12 tests):
  - **M5, "a template the checks refuse is left out and logged with a code and ids only".**
    - `console.error` is spied with `mockImplementation`, so the test output stays clean.
    - The shipped packs log nothing.
    - Three refusals are logged, each with exactly `["gallery", {code, ids}]` and no other keys: a strict-schema failure, a publish-check failure (`{{owner.name}}`) and a bad key ("Bad-Key").
    - The broken fixtures moved here from the "passes the checks" test.
    - The own-version fallback test also spies and asserts its log.
  - **M3, "the step count says how many steps sit inside other steps".**
  - **M4, "the card reads every registered trigger's sentence plainly".**
    - One sample per registered trigger, with its exact line. The test first asserts that the samples cover `listTriggers()` exactly, so a trigger that a later task registers fails here until it is given a sample.
    - Each trigger's label fallback reads "Trigger: <label>.".
    - Also the joins for several triggers, and the empty case.
- `tests/unit/actions/workflows.test.ts` (+1 test), **M2, "addTemplate refuses a template key that is not one before reading anything".**
  - Tried with a 10,000-character key, "Speed to lead", "DROP TABLE", "speed-to-lead", "" and a 41-character key.
  - Each gets the plain words, and `fake.calls` is `[]`: no read and no insert.
  - The older refusal test keeps "teleport", a key of the right shape that no pack has.
- `tests/e2e/workflows.spec.ts`: the card now asserts "6 steps, 1 of them inside a wait". "Starts when a new lead arrives." is unchanged.

RED:
- gallery: 4 failed (`stepCountWords is not a function`, `startsWords is not a function`, and no `console.error` call in two tests);
- workflows: 1 failed (the M2 test);
- describe.test then flagged `TEMPLATE_REFUSED (src/lib/automation/gallery.ts)` until it was listed.

GREEN: gallery 12/12, workflows 43/43, describe passing, with no stray log output (`grep` for `stderr`, `TEMPLATE_REFUSED` and `gallery {` in the run finds 0).

### Commands and outputs (after the restart; stack on 553xx)
| Command | Output |
|---|---|
| `npx vitest run tests/unit/actions/workflows.test.ts tests/unit/automation/gallery.test.ts tests/unit/automation/describe.test.ts` | 3 files, 78 passed |
| `npm test` | 151 files, 4091 passed (4087 + 4) |
| `npm run typecheck` / `npm run lint` | exit 0 / exit 0 |
| `PLAYWRIGHT_BROWSERS_PATH=…/scratchpad/pw npx playwright test tests/e2e/workflows.spec.ts` | 35 passed (4.3 min), on the second attempt; see below |
| `npm run demo:reset` | done. No server left on 3100 or 4699 |

**E2E setup was blocked by my own leftover, now removed.**
- The first e2e attempt stopped in global setup with "More than one agency exists".
- The two extra agencies were "Integration 1791754012241" and "Integration 1791754012270" (ids 315 and 316), created 2026-10-11 21:26:52 UTC.
- My first `npm run test:int` in the original round left them:
  - `invite.test.ts`'s `afterAll` threw on its Mailpit fetch (port 54324) before `Fixture.cleanup()` ran;
  - the re-run with `MAILPIT_URL` passed but did not remove the earlier pair.
- Each had one client, no members, no authorizations and no vault documents, and no invite users remained.
- I deleted exactly those two agencies (by id, name and creation minute; the clients cascade), as `Fixture.cleanup()` does. Then the spec passed 35/35.
- Now that `.env.local` carries `MAILPIT_URL`, the invite test should no longer strand its fixtures this way. A failed `afterAll` fetch still would, which is a robustness note for that test, not for Task 80.
