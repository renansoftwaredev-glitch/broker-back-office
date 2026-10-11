# Task 17 report: pack templates installed Off, agency onboarding, the "never" lines

Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE a7a3360.

Commits:
- `4ce6f90` feat(packs): workflow templates in packs, installed as version 1 switched off; agency checklist workflows
- `10fafb9` fix(hq): staff wording for a stopped schedule; staff and index-condition guards in the HQ tests (Task 16 notes)

## What was built, file by file

### Packs
- `packs/shared/workflows.json` (new): `speed_to_lead` "Speed to lead". Trigger `t_lead01` `lead.received` `{}` (any source). Settings
  `{ subject: "contact", reentry: "after_end", stop_on_reply: true, pause_on_closed_days: false }`, `goals: []`. Nodes, in order:
  - `n_deal01` `create_deal` `{ name: "{{contact.first_name}} web lead" }` (no keys: first pipeline, first stage), `on_fail: task`;
  - `n_tag001` `add_tag` `{ tag: "web_lead" }`;
  - `n_reply01` `send_email` transactional, subject "We got your request", body exactly the brief's, `on_fail: task`;
  - `n_wait01` wait event `message.replied`, `timeout_minutes: 15`, `max_days: 1`, `on_timeout`: `n_nudge01` `send_email` transactional
    "Following up on your request" / "Hi {{contact.first_name}}, we have not heard back from you yet. Reply to this email with a good time
    to talk, or call us at {{business.phone}}.", `on_fail: task`;
  - `n_call01` `create_task` "Call {{contact.first_name}} about their request", `due_in_hours: 1`, `on_fail: task`.
  With `stop_on_reply` a reply ends the run, so the task is reached only after the 15-minute timeout and the nudge.
- `packs/overlays/ai-agency.json`: `workflows.agency_sales_checklists` "Sales stage checklists" (trigger `t_sales01`
  `opportunity.stage_entered` `{ pipeline_key: "sales" }`) and `agency_onboarding_checklists` "Onboarding stage checklists" (`t_onboard01`,
  `{ pipeline_key: "delivery" }`). Each: subject `opportunity`, reentry `queue`, one step `n_list01` `add_stage_checklist` `{}`. A stage with
  no checklist adds nothing (engine_effect's `checklist_add` inserts zero rows, no error).
- `packs/base/{appointment,b2b,job-estimate,membership}.json`: the card line is now exactly "Never take card numbers; send a payment link
  instead". `visit.json` untouched (EF32). Every pack stays `version: 1` (ruling 17).

### TypeScript
- `src/lib/packs/schema.ts`: `workflowTemplateSchema = z.strictObject({ name: text.max(120), definition: z.unknown() })` whose `.check` runs
  `parseDefinition(definition, "strict")` then `publishErrors`, each error an issue at `["definition"]` (so a pack reports
  `["workflows", key, "definition"]`) with message `<CODE> at <id>: <words>`. `WorkflowTemplate` type. `workflowTemplatesSchema =
  z.record(workflowKey, workflowTemplateSchema)` with `workflowKey` = the table's `^[a-z][a-z0-9_]{0,39}$` (stricter than the brief's `key`,
  so a key the `workflows_key_check` constraint refuses can never reach apply_pack). `lists.workflows` optional; `overlaySchema.workflows`.
- `src/lib/packs/merge.ts`: `workflows = { ...base.workflows, ...overlay.workflows }`; absent in both stays absent.
- `src/lib/packs/load.ts`: reads `packs/shared/workflows.json` once (validated with `workflowTemplatesSchema`; missing file = none; an
  invalid file is reported by name with the other errors) and gives every base `workflows = { ...shared, ...base.workflows }` before
  `packSchema.parse` (`withShared`). Overlays inherit through the merge.
- `src/components/workflow-builder.tsx`: the EN51 interim hint on "Contact created" ("Leads from webhooks and connected tools start “New
  lead” instead.") is removed.

### Database: `supabase/migrations/20261011084116_apply_pack_workflows.sql` (made with `npx supabase migration new apply_pack_workflows`)
1. `public.apply_pack`, `create or replace`, grants restated. **Started from `20261008181313_stage_checklists.sql`** (carry 1): `git grep`
   shows apply_pack is defined only in 20261007220747, 20261007221752 and 20261008181313; main did not re-create it. The CR035 pack_key
   freeze is the `clients` trigger in `20261010171544_funding_polish.sql` (apply_pack's own update passes through it unchanged); internal
   and held packs (FR33, FR56) are guarded in the app (`isInternalPack`, `HELD_PACKS`), not in apply_pack. Body diff vs the source: five
   declarations and one loop after the stages, nothing else. The loop: for each key of `v_def -> 'workflows'` (sorted) that the client has
   no workflow of (any row with that key, trashed included): insert `workflows (client_id, key, name, draft = definition)` as the caller
   (members have that column grant; enabled defaults false), then `perform public.workflow_publish(id, updated_at, '{}')`, which writes
   version 1 (`definition`, `needs '{}'`, `published_by` = the caller), sets `current_version_id`, `trigger_kinds` and `next_fire_at`
   (`private.workflow_next_fire`, i.e. `private.next_fire` of the schedule trigger in the client's zone) and audits `workflow.published`.
   Returned counts are unchanged (every existing exact-jsonb assertion still holds). apply_pack stays security invoker (its catalog test).
2. EN51 (carry 2): `public.engine_match_events` re-created from `20261011002348_engine_cron_fixes.sql` (the newest). One new variable,
   `v_kinds = array[e.kind]` plus `contact.created` when the event is `lead.received`/`webhook.received` with `match.created = true`; the
   two workflow selections use `trigger_kinds && v_kinds` (was `@> array[e.kind]`) and the trigger loop `kind = any (v_kinds)`. Each
   workflow is still visited once per event and takes its first matching trigger, so a workflow with both triggers starts once. EN39
   (enabled_at), EN46 (lease-aware self-trigger), N1, the 50 cap and E1's one-contact filter check are untouched (diff is those 3 lines
   plus the variable). `engine_match_round` calls it by name: not re-created. Grants restated (service_role only).

## How each carry was met
1. Newest apply_pack body: see above (started from 20261008181313; no newer copy exists in this worktree, so no guard was dropped).
2. EN51: matcher change above; builder hint removed; pgTAP in `webhook_delivery.test.sql` (+3): a contact.created-only workflow starts
   for a new webhook lead and for a new contact through a non-lead endpoint, not for a lead matched to an existing contact; a workflow
   with both triggers starts once per event (by its first matching trigger) and writes no `blocked` line. The integration test
   `tests/integration/hooks.test.ts` pinned the old behaviour ("a contact.created workflow does not start"); it now expects one run (EN51).
3. Templates Off and honest: content tests: every pack's templates pass strict parse + `publishErrors`; installed Off (pgTAP, e2e); no
   template has a marketing `send_sms` for a status-only pack; every send step's authored text passes `clientCopyProblem` (no AI/tool name,
   no claim) for every pack; placeholders are only offered ones (`publishErrors` refuses `{{owner.name}}`, schema test proves it). Sends go
   through the normal send gate at run time (nothing bypassed).
4. "never" lines: one per named base pack, exact text; content test pins the four and that no line starts "Take card numbers".
5. Rules: migration via `migration new`; no definer added (apply_pack stays invoker; the definer is the existing workflow_publish);
   grants restated; EN13 noted in the header; `npm run demo:reset` after the integration run.
6. `problems.ts`: "… An owner or admin can switch the workflow off and on to start it again." (`problems.test.ts` updated).
7. `agency_hq_summary.test.sql`: client T (assigned to staff S) gets a stalled run of `t-on`; T's count 1 → 2; owner and staff reasons for T
   are `refused:t-on:1, stalled:t-on:1`; staff counts `[3, 0, 2]`; `hq_engine_problems()` gives owner M T and X, staff S only T (was empty).
   A source filtered to admins would fail four of these. Plan 48 → 49.
8. `hq_scale.test.sql`: `matches(pg_temp.hq_plan(), 'Index Cond: [^\n]*enrollment_id IS NULL', …)`. Plan 9 → 10.

## Tests

TDD: the unit tests (12 failing) and the pgTAP files (apply_pack 7 failing, webhook_delivery 2 failing) were written and run red before
the implementation.

| Suite | Result |
|---|---|
| `npx supabase db reset`, `npm run seed:packs` (13 new packs), `npm run demo:seed` | done; the six demo clients each got `speed_to_lead` Off v1, Trifecta (Demo) also the two checklist workflows |
| `npm run test:db` | 48 files, 3091 tests, all pass |
| `npm test` | 145 files, 3812 tests, all pass |
| `npm run test:int` | 15 files, 137 tests, all pass (first run 136/137: the pinned pre-EN51 expectation, updated); `npm run demo:reset` after |
| `npm run gen:types` | no change to `src/lib/database.types.ts` (signatures unchanged), so it is not in the commit |
| `npm run typecheck`, `npm run lint` | clean |
| e2e `workflows.spec.ts` + `agency-os.spec.ts` on :3100 | 24/24 |
| e2e whole suite on :3100 | 231/231 (12.6 min); `npm run demo:reset` after, no server left on 3100 |

New and changed tests:
- `tests/unit/packs/content.test.ts` +6: templates publish clean; base packs inherit the shared template, ai-agency adds its two; speed to
  lead's exact steps and copy; the agency checklist triggers name the pack's pipelines; status-only copy and no marketing texts; never lines.
- `tests/unit/packs/schema.test.ts` +4: pack and overlay carry templates; strict-schema failure refused at `["workflows", key, "definition"]`;
  publish-check failure (`{{owner.name}}`, missing purpose) refused with its path; key pattern and name length.
- `tests/unit/packs/merge.test.ts` +3: absent stays absent / overlay replaces by key; loadAllPacks gives bases the shared templates (own and
  overlay replace by key); an invalid shared file is reported by name.
- `supabase/tests/apply_pack.test.sql` +10 (44 → 54): counts unchanged; installed as version 1 off; version = the pack's definition;
  name, draft = version, needs `{}`, published_by, trigger kinds, next fire only for the schedule; next fire = `private.next_fire` 07:00 in
  the client's zone; re-apply adds no copy and keeps a renamed one; v2 adds only the missing template; three `workflow.published` audits.
- `supabase/tests/webhook_delivery.test.sql` +3 (33 → 36): EN51 above.
- `tests/e2e/workflows.spec.ts`: new first test "installing a pack lists its workflows as Off" (Speed to lead row, switch off, v1, Needs
  lines); the "No workflows yet" check removed (the client now has a template); the EN51 hint check now asserts the hint is gone.
- `tests/e2e/agency-os.spec.ts` +1: an AI-agency client made through the New client form lists the two checklist workflows and Speed to
  lead, all off, v1; the checklist ones say "Ready".

## Deviations, with reasons
1. **Installed through `workflow_publish`, not raw inserts.** apply_pack is security invoker (its catalog test pins it) and members have
   no insert on `workflow_versions` nor update on `current_version_id`/`trigger_kinds`/`next_fire_at`; members also have no usage on schema
   `private`, so an invoker cannot call a new private helper by name. Reusing the existing definer gives exactly the brief's rows (version 1,
   `needs '{}'`, current version, trigger kinds, next fire) with its CR007/aal2 checks and WF002 structure check, and no new RPC surface.
   Side effect: one `workflow.published` audit row per installed template, actor = the member who applied the pack (pinned in pgTAP).
   Creating a client now writes `client.created` plus one row per template (the hvac demo client: 1 + 1).
2. **e2e Needs text.** The brief's "Connect Google to send email" predates EN55: a new client has no email sender chosen, so the row says
   "Choose an email sender in the sending settings", then "Add a webhook for this client first" (the `lead.received` trigger is the
   webhooks connector) and "Add the business phone in Settings → Locations" (`{{business.phone}}`, empty for the test client). The test
   asserts those three lines.
3. **`on_fail: task` on `create_deal`, the nudge and the call task** (the brief named it only on the first email). A webhook lead may have no
   first name (the mapping needs only one of first name, last name, email, phone); `{{contact.first_name}}` then fails each step with
   MISSING_VALUE. With the kinds' defaults (`stop`) the run would stop before the reply, or fail at the last step and raise the HQ flag. With
   `task` a person gets a task for each step that could not run and the run completes.
4. **Nudge copy** is mine (the brief names a "transactional nudge" without text); it passes `clientCopyProblem` and the publish checks.
5. **Template names for the agency workflows** ("Sales stage checklists", "Onboarding stage checklists") and **reentry `queue`** for them: a
   deal moved twice inside a minute would otherwise lose the second stage's run (REENTRY_LIVE); the step reads the deal's current stage.
6. **Key pattern** `^[a-z][a-z0-9_]{0,39}$` instead of the generic pack `key` (see schema.ts above).
7. The pgTAP fixture is a new client W with pack `checkpack` (v1: `speed_to_lead`, `daily_check` on a schedule; v2 adds `tag_check`), since
   client A already uses `testpack`; the brief's three assertions are in it, adapted to that fixture.

## Concerns for later tasks
1. **Version needs are `'{}'` (the brief's value).** Task 16's broken-connection reason reads the live version's `needs`; an owner who
   connects Google and switches a template on from the list without republishing gets no "Google stopped working" flag for it. Either
   compute needs at install (an SQL copy of `connectionProviders`) or refresh them on switch-on. Not done here.
2. **Set-aside attribution after EN51.** `hq_engine_problems` / `workflow_set_aside_events` attribute a set-aside event to workflows whose
   `trigger_kinds` contain the event's kind. A set-aside `lead.received` (created) event is not attributed to a contact.created-only
   workflow. Rare (errors only); align when those functions are next re-created.
3. **Staging packs (go-live §2, ruling 17).** Every pack's v1 definition changed (templates; four never lines). A database that already holds
   v1 packs (staging) stops `seed:packs` with "Pack <key> v1 changed; bump its version". Decide at the engine merge: bump to v2, or reseed.
4. **EN12/EF16 merge checklist.** The pipelines upgrade also re-creates apply_pack; whichever merges second re-copies this body (the loop).
5. **Templates depend on the live catalog.** The Packs page and seed re-check stored templates with today's strict parser and publish
   checks; a later rule that an old template fails would hide that pack's page ("could not read a pack definition"). Task 22's carry
   (add `appointment.cancelled` to GOAL_EVENTS) is the same kind of coupling.
6. **Trigger words show keys.** The agency rows read "Deal entered a stage: sales" / "…: delivery" (triggerSummary prints the pipeline key,
   not "Onboarding"); existing behaviour, worth a words pass in the builder task.
7. **apply_pack now needs a member's session for packs with templates** (workflow_publish's CR007/aal2 check). All callers today are
   members (New client form, demo seed, e2e helper, pgTAP); a future service-role caller would need its own path.
8. The proposal editor (a client component) imports `estimateRestsOnAssumption` from `packs/schema.ts`, which now imports the engine's
   definition and publish checks (no server imports); its bundle grows by those modules.

## Fix round 1

Commit: `9edc492` fix(packs): template needs, new pack versions, lead events for Contact created everywhere, lean proposal bundle.
New migration `supabase/migrations/20261011091914_pack_template_needs.sql` (made with `npx supabase migration new pack_template_needs`).

### EN63: installed versions carry their real needs
- `src/lib/packs/load.ts`: `checkTemplates` (applied to every base and every merged overlay) runs the strict parse and `publishErrors` and
  fills each template's `needs` with `neededConnectors(definition)`. Hand-written `needs` are overwritten. So the stored pack holds, for
  example, `speed_to_lead.needs = ["webhooks", "email_provider"]`.
- `apply_pack` re-created from `20261011084116_apply_pack_workflows.sql`, the newest copy. It reads the client's `messaging_settings` once,
  maps each template's needs by connectionProviders' rule, and passes the result to `workflow_publish` instead of `'{}'`. The rule:
  - email → the sender's connection (Microsoft or Resend), else Google;
  - texts → the SMS provider, else Twilio;
  - core, webhooks, payments, calendars and e-signatures → not connections;
  - the list is sorted with `collate "C"`, like JS `sort()`.
  
  Grants are restated. A new client therefore gets `speed_to_lead` with needs `{google}`; every demo client shows this.
- The SQL rule copies TypeScript logic, so both sides are pinned with the same cases:
  - `tests/unit/automation/needs.test.ts` (+1) gives the TypeScript side;
  - `apply_pack.test.sql` asserts the first four of those cases on installed templates, for client W with no settings and client W2 with
    Microsoft and Telnyx.
- `tests/integration/pack-templates.test.ts` (new, 2 tests) uses the real HVAC pack from `loadAllPacks`, under a key of the run's own:
  - the installed version's needs equal `connectionProviders(neededConnectors(def), settings)` for no settings (`["google"]`) and for
    Resend (`["resend"]`);
  - switched on with a broken Google connection, `workflow_problems` returns `connection:google`, and Agency HQ counts 1.

### EN64: new pack versions
- All 13 packs are now **version 2**; the files hold only the newest version, as go-live §2 describes.
  - Bases: appointment, b2b, consult, job-estimate, membership, visit.
  - Overlays: ai-agency, credit-repair, funding, hvac, law-firm, plumbing, roofing.
- What version 2 adds over version 1:
  - the templates;
  - the four never lines;
  - `"web_lead"` at the end of each base's `tags`; overlays inherit it.
- Version 1 is the content as it was before Task 17 (git at a7a3360). It stays unchanged in any database that holds it, such as staging.
  `seed:packs` there inserts version 2 next to it.
- The new-client form, the demo seed and the e2e helper all take the newest version. Pins moved to 2:
  - `content.test.ts`, `proposals/build.test.ts`;
  - `settings.spec.ts` (`/packs/{hvac,funding,ai-agency}/2`, "Version 2 · Published");
  - `design.spec.ts` ("HVAC pack v2").
- "Version 2 applied to a client on version 1 adds only the missing pieces" is proven against the real HVAC content: the integration test
  applies version 2 to a client on version 1 and gets counts `{pipelines 0, stages 0, fields 0, segments 0, tags 1}`, `speed_to_lead` Off
  version 1, and `pack_version` 2. That test's version 1 is version 2 without templates and without `web_lead`. The never lines are left
  out of it because apply_pack does not copy them.

### Set-aside attribution follows EN51
Two functions were re-created from their newest bodies with one predicate added:
- `hq_engine_problems` (from 20261011080303), which `agency_hq_summary` and `workflow_problems` read;
- `workflow_set_aside_events` (from 20261011041628), the run log's list.

The predicate: a set-aside `lead.received` or `webhook.received` event whose match has `created: true` also counts for a workflow whose
trigger kinds include `contact.created`. An event still counts once per workflow.

`agency_hq_summary.test.sql` (+1, 50) adds two set-aside leads for client C:
- the one that created a contact counts for `c-lead`, which only starts on Contact created. C's count goes from 4 to 5, and its reasons
  now read `set_aside:c-lead:2`;
- the lead matched to an existing contact does not count;
- `c-lead`'s run log lists the created lead and not the matched one.

### Lean proposal bundle and readable pack pages (minor 2)
- `schema.ts` no longer imports the engine. `workflowTemplateSchema` is shape only: `name`, `definition: z.unknown()`, optional `needs`.
- The strict check runs only in `loadAllPacks`, so in seed:packs too. The Packs pages read stored definitions with this display schema, so
  a future catalog rule cannot make a published pack unreadable.
- `schema.test.ts`: a stored template with a retired trigger kind, or with `{{owner.name}}`, still parses.
- `merge.test.ts`:
  - the path errors moved here (`workflows.<key>.definition: CODE at id: …`, for a base and for an overlay);
  - a test that loading fills `needs`.
- `npx next build` (Next 16 prints no route sizes): measured from the proposal page's client reference manifest. The JS files it loads,
  raw bytes:

  | | Chunks | Raw size | Chunk with the engine catalog |
  |---|---|---|---|
  | Before | 11 | 790.9 kB | yes: `04o2_zz3na4-f.js`, 39.5 kB |
  | After | 10 | 766.5 kB | none |

  Check that the detector works: the workflow builder page still shows its engine chunk.

### Minor
1. `webhook_delivery.test.sql` (+1, 37): a queue-mode workflow with both triggers gets one run per delivery, each with
   `reentry_pending = false`.
2. Covered above.
3. Covered in EN64.
4. `workflows.spec.ts`: new test "a client with no workflows says so". It uses a client made without a pack (`createClientAsAdmin`) and
   checks "No workflows yet" and that no table is shown.

### TDD evidence
- With the new migration moved aside and the DB reset, the new SQL cases failed:
  - `apply_pack.test.sql` 4 failing: 30, 36, 38, 40;
  - `agency_hq_summary.test.sql` 3 failing: 37–39;
  - the integration test 2/2 failing: needs `[]` instead of `["google"]` / `["resend"]`.
- The queue-mode case already passed: it guards behaviour that existed.

### Tests (fix round 1)
| Suite | Result |
|---|---|
| `npx supabase db reset`, `npm run seed:packs` (13 new: all version 2), `npm run demo:seed` | done; the 6 demo clients are on version 2, `speed_to_lead` needs `{google}` |
| `npm run test:db` | 48 files, 3098 tests, all pass |
| `npm test` | 145 files, 3817 tests, all pass |
| `npm run test:int` | 16 files, 139 tests, all pass; `npm run demo:reset` after |
| `npm run gen:types` | no change |
| `npm run typecheck`, `npm run lint` | clean |
| `npx next build` | success; proposal page without the engine chunk (above) |
| e2e whole suite on :3100 | 232/232 (13.2 min; includes workflows, agency-os, settings (packs pages) and design); `npm run demo:reset` after; nothing left on 3100 |
