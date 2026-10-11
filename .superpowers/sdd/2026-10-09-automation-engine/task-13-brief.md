### Task 13: Workflow list and builder with auto-save

**Files:**
- Create: `src/lib/automation/needs.ts`, `src/lib/automation/load.ts`, `src/lib/actions/workflows.ts`, `src/components/use-auto-save.ts`, `src/components/workflow-list.tsx`, `src/components/workflow-builder.tsx`, `src/components/step-card.tsx`, `src/app/(app)/clients/[clientId]/workflows/page.tsx`, `src/app/(app)/clients/[clientId]/workflows/[workflowId]/page.tsx`, `supabase/migrations/<stamp>_workflow_list.sql`, `tests/unit/automation/needs.test.ts`, `tests/unit/automation/auto-save.test.ts`, `tests/unit/actions/workflows.test.ts`, `tests/e2e/workflows.spec.ts`
- Modify: `src/components/app-sidebar.tsx` (Workspace gains "Workflows", icon `Workflow`, after Pipelines), `src/lib/actions/common.ts` (`CODE_MESSAGES`), `tests/e2e/design.spec.ts:424` (Workspace links 4 → 5; EF41), `tests/e2e/users.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Tasks 1, 2, 4; `begin`, `attempt`, `dbFailure`, `fail`, `recordId`; Team & roles' `getClientPowers(clientId).admin` (`src/lib/data/load.ts`; an owner or admin of this client's agency: "may publish and switch"; never `getAgencyRole()` without the client's `agency_id`, which returns the strongest role in any agency; EF30) and `requireClientAdmin` (first check of the owner-only actions), `CODE_MESSAGES` (this task adds the codes Task 4 raises: `WF001` "Someone else changed this workflow. Reload to see their version.", `WF003` "Publish the workflow before turning it on.", `WF004` "This workflow cannot be started by hand.", `WF007` "Restore this workflow before turning it on." in `src/lib/actions/common.ts`); `useSubmit`, `EmptyState`, `StatusBadge`.
- Produces:
  - `needs.ts`: `neededConnectors(def): Needs[]`; `placeholderGaps(def, data: PlaceholderContext): string[]` (registry keys used by the workflow that resolve empty for this client); `workflowNeeds(def, status: { email: boolean; sms: boolean; a2p: string; payments: boolean; calendar: boolean; esign: boolean; connected: Set<string>; gaps: string[] }): string[]`, plain sentences: "Connect Google to send email", "Connect Twilio to send texts", "Texts wait for A2P approval", "Connect a payment provider", "Add the business phone in Settings → Locations".
  - SQL `public.workflow_run_counts(p_client_id bigint) returns table (workflow_id bigint, active int, waiting int, failed int, last_run_at timestamptz)` (security invoker, authenticated; non-test runs; `waiting` = active with `next_run_at > now()`).
  - `load.ts` (`server-only`, RLS client): `loadWorkflows(clientId): Promise<WorkflowRow[]>` (with counts and `needs`), `loadWorkflow(clientId, workflowId)` (draft, `updated_at`, versions list, `canManage`).
  - Actions (`"use server"`, `src/lib/actions/workflows.ts`):
    - `createWorkflow(input: { client_id: number; name: string }): Promise<ActionResult<{ id: number }>>` (draft: one `manual` trigger with a `newTriggerId()` id, and no steps).
    - `saveWorkflowDraft(input: { id: number; draft: unknown; base_updated_at: string }): Promise<ActionResult<{ updated_at: string }>>`: `parseDefinition(draft, "draft")`; `update … .eq("id", id).eq("updated_at", base_updated_at).select("updated_at")`; no row → `fail("Someone else changed this workflow. Reload to see their version.")`.
    - `publishWorkflow(input: { id: number; base_updated_at: string }): Promise<ActionResult<{ version: number }>>`: strict parse + `publishErrors`; errors → `{ ok: false, error: "Fix N steps before publishing.", fieldErrors: { [nodeId or "workflow"]: message } }`; else `workflow_publish(p_needs = connection providers resolved from neededConnectors and the client's settings)`.
    - `setWorkflowEnabled(input: { id: number; enabled: boolean })`, `restoreWorkflowVersion(input: { id: number; version: number })`, `moveRunsToCurrent(input: { id: number; apply: boolean }): Promise<ActionResult<{ runs: number }>>`.
  - `useAutoSave<T>(value: T, save: (value: T) => Promise<ActionResult<{ updated_at: string }>>, delayMs = 1500): { status: "saved" | "saving" | "error"; message: string }` built on the pure `autoSaveReducer(state, event)` (unit-tested). The status sits in `<p role="status" aria-live="polite">`: "Saved", "Saving…", "Not saved: <reason>".
  - List page `/clients/[clientId]/workflows` (title "Workflows"): h1 "Workflows", form "New workflow" (`method="post"`). `.card overflow-x-auto` with `<table className="data-table">`, caption "Workflows": Name and triggers (link to the builder; each trigger's `describe` under the name, joined by "or"), On or Off (a switch with label "<name> is on/off" for owners and admins; words "On"/"Off" for staff), Version ("v2", or "Draft only"), Active, Waiting, Failed (a link to the run log filtered `?status=failed`), Last run, Needs (plain sentences, or "Ready"). Switching on asks once: "Turn on <name>? It will send real messages to customers who match." with "Turn on" / "Cancel". A banner at the top lists workflows with failed runs ("2 workflows have failed runs: Speed to lead, Review request") with links. Each row has "Duplicate" (Task 18).
  - Builder page `/clients/[clientId]/workflows/[workflowId]`: name field; under "Starts when any of these happens", one trigger card per trigger ("Contact created", the trigger's params from `fields`, and "Only for contacts who…" filter rows of field, operator and value), "Add another trigger" (up to 10) and "Remove this trigger" on each card while there are two or more; then the steps as a vertical list of `StepCard`s: branches indent under their condition with their label; an "Add a step here" button between cards opens a native `<select>` grouped by `group` with `<optgroup>` (`listActions(connected)`; an unconnected action shows "(connect Google first)" and stays selectable for drafts); each card has its fields (native inputs from `ActionSpec.fields`), "What if it fails" (`on_fail` select: Stop the run / Go on to the next step / Create a task / Run these steps), "Move up", "Move down", "Delete" buttons (keyboard and screen reader friendly, no drag), and its 30-day counts "Reached N · Held N · Failed N" (from `enrollment_events`). Settings section: who it runs for, runs again (Never / After the last run ends / Queue one), stop when they reply, pause on closed days. Auto-save status top right. "Publish" (owners and admins) shows errors on their cards and a summary; staff see "Only owners and admins publish." Versions: list with "Restore into the draft"; when runs sit on older versions, "Move N running contacts to this version" (preview count, then confirm).
- **Usability acceptance:** an owner switches on an installed template from the list in 2 clicks (its switch, then "Turn on"); a staff member adds "Wait" and "Create a task" after the trigger and sees "Saved" without pressing any Save button; publish errors read as sentences on the card they belong to; nothing on these screens uses a code like `send_sms` or `NO_CONSENT`.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/automation/needs.test.ts
test("a workflow with an email step and no email provider needs Google", ...)  // ["Connect Google to send email"]
test("an SMS step before A2P approval says texts wait", ...)
test("a placeholder that resolves empty for this client becomes a plain step to fix", ...) // business.phone → "Add the business phone in Settings → Locations"
test("a workflow with nothing missing is Ready", ...)
// tests/unit/automation/auto-save.test.ts
test("edits within the delay save once", ...); test("a conflict shows the reload message and stops saving", ...); test("a failed save keeps the edit and says Not saved", ...)
// tests/unit/actions/workflows.test.ts (fake-supabase)
test("saving a draft checks structure only and guards on updated_at", ...)
test("a changed draft is refused with the reload message", ...)
test("publish returns publish errors by node and never calls workflow_publish", ...)
test("publish passes the connection providers the workflow needs", ...)       // ["google"]
test("staff publishing gets ADMIN_ONLY, the CR007 message from CODE_MESSAGES", ...)
test("WF001, WF003 and WF004 map to their sentences", ...)
// tests/e2e/workflows.spec.ts (describe.serial; owner and staff members with TOTP; a client on the hvac pack)
test("an owner creates a workflow, adds two steps, and the draft saves itself", async ({ page }) => {
  // New workflow → "Lead follow-up"; Add a step here → Wait (15 minutes); Add a step here → Create a task ("Call them")
  await expect(page.getByRole("status")).toHaveText("Saved");
  await page.reload();
  await expect(page.getByRole("group", { name: /Create a task/ })).toBeVisible();
});
test("publish shows errors on their card, then publishes", ...)   // empty task title → card shows "Enter a title"; fill → "Published version 1"
test("an owner adds a second trigger and the list shows both, joined by or", ...)   // triggers Started from a contact + Tag added (vip) → "Started from a contact or Tag added: vip"
test("staff cannot see the switch or publish", ...)               // list shows "Off" as words; no switch; builder shows "Only owners and admins publish."
test("an owner turns a workflow on in 2 clicks", async ({ page }) => {
  await page.goto(`/clients/${clientId}/workflows`);
  await page.getByRole("switch", { name: "Lead follow-up is off" }).click();
  await page.getByRole("button", { name: "Turn on" }).click();
  await expect(page.getByRole("switch", { name: "Lead follow-up is on" })).toBeChecked();
});
test("the list and builder work at 375 px without sideways scroll, and pass axe", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation tests/unit/actions/workflows.test.ts` and `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same plus `npx playwright test tests/e2e/design.spec.ts`, then `npx supabase db reset && npm run seed:packs && npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/needs.ts src/lib/automation/load.ts src/lib/actions/workflows.ts src/components/use-auto-save.ts src/components/workflow-list.tsx src/components/workflow-builder.tsx src/components/step-card.tsx "src/app/(app)/clients/[clientId]/workflows" src/components/app-sidebar.tsx src/lib/actions/common.ts supabase/migrations/*_workflow_list.sql tests/unit/automation/needs.test.ts tests/unit/automation/auto-save.test.ts tests/unit/actions/workflows.test.ts tests/e2e/workflows.spec.ts tests/e2e/design.spec.ts tests/e2e/users.ts src/lib/database.types.ts`, then `git commit -m "feat(workflows): list with plain-words needs and a step-list builder that saves itself"`.

---

