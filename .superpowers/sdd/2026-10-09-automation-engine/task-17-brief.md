### Task 17: Pack templates installed Off, agency onboarding, the "never" lines

**Files:**
- Create: `packs/shared/workflows.json`, `supabase/migrations/<stamp>_apply_pack_workflows.sql`
- Modify: `src/lib/packs/schema.ts`, `src/lib/packs/merge.ts`, `src/lib/packs/load.ts`, `packs/overlays/ai-agency.json`, `packs/base/{appointment,b2b,job-estimate,membership}.json` (one `never` line each; `visit.json` has none, EF32), `tests/unit/packs/{schema,merge,content}.test.ts`, `supabase/tests/apply_pack.test.sql`, `tests/e2e/workflows.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `parseDefinition`, `publishErrors` (Tasks 1–2); `apply_pack` as in `20261008181313_stage_checklists.sql`.
- Produces:
  - `schema.ts`: `workflowTemplateSchema = z.strictObject({ name: text, definition: z.unknown() })` whose `.check` runs `parseDefinition(definition, "strict")` and `publishErrors`, reporting at path `["workflows", key, …]`; `lists.workflows = z.record(key, workflowTemplateSchema).optional()`; `overlaySchema.workflows = lists.workflows`.
  - `merge.ts`: `workflows = { ...base.workflows, ...overlay.workflows }` (an overlay replaces by key, R13); absent in both stays absent.
  - `load.ts`: reads `packs/shared/workflows.json` (a `Record<key, WorkflowTemplate>`) once and gives every base `workflows = { ...shared, ...base.workflows }` before `packSchema.parse`. The universal templates live in one file instead of six copies (decision below).
  - Every template writes its triggers as a `triggers` list with ids (Task 1), e.g. `"triggers": [{ "id": "t_lead01", "kind": "lead.received", "params": {} }]`; "trigger X" in later template lines means one such entry.
  - `packs/shared/workflows.json`, E1 content: `speed_to_lead` "Speed to lead" (trigger `t_lead01` `lead.received`, any source; settings subject contact, reentry `after_end`, `stop_on_reply: true`; nodes: `create_deal` (no keys: the client's first pipeline and its first stage, name "{{contact.first_name}} web lead") → `add_tag` `web_lead` → `send_email` transactional "We got your request" / "Hi {{contact.first_name}}, thanks for contacting {{business.name}}. We will get back to you shortly. If it is urgent, call us at {{business.phone}}." with `on_fail` task → wait event `message.replied`, 15 min [A], `on_timeout`: `send_email` transactional nudge → `create_task` "Call {{contact.first_name}} about their request" due in 1 hour). Later tasks add the other templates to this file.
  - `ai-agency.json`: `agency_sales_checklists` (trigger `opportunity.stage_entered` `{ pipeline_key: "sales" }`, one step `add_stage_checklist`) and `agency_onboarding_checklists` (`{ pipeline_key: "delivery" }`, same step): the manual button's logic, run automatically (spec §7); a stage with no checklist adds nothing.
  - The four `never` lines that read "Take card numbers…; send a … link" become exactly "Never take card numbers; send a payment link instead" (spec §14.10). Packs keep `version: 1` (ruling 17).
  - `apply_pack` (`create or replace`, body copied exactly from the newest definition, `20261008181313_stage_checklists.sql` at `1bebacf`; the pipelines upgrade also re-creates it, so whichever branch merges second re-copies the newest body, EN12, EF16, EF17): the only change is, after the stages, for each key of `v_def -> 'workflows'` that the client has no workflow for: insert the workflow (`key`, `name`, `draft = definition`, `enabled false`), its version 1 (`definition`, `needs '{}'`), and set `current_version_id`, `trigger_kinds`, `next_fire_at` (`private.next_fire` for a schedule trigger). Published version 1, switched off (Decision 7); a re-apply adds nothing (ruling 19).
- **Usability acceptance:** a new client's Workflows page lists every template of its pack as "Off" with "Needs" telling the owner what to connect first.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/packs/content.test.ts
test("every pack's templates pass the strict schema and publish checks", () => {
  for (const p of loadAllPacks()) for (const [key, t] of Object.entries(p.workflows ?? {})) {
    const parsed = parseDefinition(t.definition, "strict");
    expect(parsed.ok, `${p.key}/${key}`).toBe(true);
    if (parsed.ok) expect(publishErrors(parsed.def), `${p.key}/${key}`).toEqual([]);
  }
});
test("every base pack inherits the shared templates; ai-agency adds its two checklist workflows", ...)
test("no pack's never list asks the AI to take card numbers", () => { for (const p of loadAllPacks()) for (const line of neverLines(p)) expect(line).not.toMatch(/^Take card numbers/i); });
// schema.test.ts / merge.test.ts
test("a template whose definition fails the strict schema is refused with its path", ...)
test("workflows: absent in both stays absent; an overlay replaces by key", ...)
// tests/e2e/workflows.spec.ts
test("installing a pack lists its workflows as Off", ...)   // spec §13 e2e: new hvac client → "Speed to lead" row, "Off", Needs "Connect Google to send email"
```

```sql
-- apply_pack.test.sql (plan grows by 3)
select is((select array_agg(row(w.key, w.enabled, v.version)::text order by w.key) from workflows w join workflow_versions v on v.id = w.current_version_id where w.client_id = (select a from fx)), array['(speed_to_lead,f,1)'], 'apply_pack installs each template as published version 1, switched off');
select is((select v.definition from workflows w join workflow_versions v on v.id = w.current_version_id where w.key = 'speed_to_lead'), (select definition #> '{workflows,speed_to_lead,definition}' from packs where key = 'checkpack'), 'the version is the pack''s definition');
select is((select count(*) from workflows where client_id = (select a from fx)), 1::bigint, 'a re-apply adds no second copy');
```

- [ ] **Step 2: Run** `npm test -- tests/unit/packs` and `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** `npx supabase db reset && npm run seed:packs && npm run test:db && npm test -- tests/unit/packs && npx playwright test tests/e2e/workflows.spec.ts tests/e2e/agency-os.spec.ts`, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add packs/shared/workflows.json packs/overlays/ai-agency.json packs/base/*.json src/lib/packs/schema.ts src/lib/packs/merge.ts src/lib/packs/load.ts supabase/migrations/*_apply_pack_workflows.sql supabase/tests/apply_pack.test.sql tests/unit/packs tests/e2e/workflows.spec.ts src/lib/database.types.ts`, then `git commit -m "feat(packs): workflow templates in packs, installed as version 1 switched off; agency checklist workflows"`.

---

