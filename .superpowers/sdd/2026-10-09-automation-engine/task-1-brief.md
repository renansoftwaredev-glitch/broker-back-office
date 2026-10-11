### Task 1: Action and trigger registry, workflow definition schema

**Files:**
- Create: `src/lib/automation/registry.ts`, `src/lib/automation/catalog.ts`, `src/lib/automation/definition.ts`, `tests/unit/automation/definition.test.ts`, `tests/unit/automation/registry.test.ts`

**Interfaces:**
- Consumes: `segmentFilterSchema`, `SegmentFilter` (`src/lib/segments/schema.ts`).
- Produces (`registry.ts`, no server imports, safe in client components):
  - `CONNECTOR_KEYS = ["core", "webhooks"] as const` (each connector task appends its key); `type ConnectorKey`.
  - `type Delivery = "internal" | "at_most_once" | "idempotent_key" | "same_id_resend"` (spec §4.3 table: messages and calendar events at most once; Stripe and payment creates idempotency key; outbound webhook same `webhook-id`).
  - `type SubjectType = "contact" | "opportunity" | "invoice" | "appointment" | "client"` (`client` is the subject of schedule workflows such as the digest).
  - `type Needs = "email_provider" | "sms_provider" | "payment_provider" | "calendar_provider" | "esign_provider" | ConnectorKey`.
  - `type ActionSpec = { kind: string; connector: ConnectorKey; group: "Messages" | "Records" | "Payments" | "Calendar" | "AI" | "Hand-off"; label: string; params: z.ZodType; delivery: Delivery; sends?: "sms" | "email"; needs?: Needs; defaultOnFail: OnFailMode; textFields?: string[]; fields: ParamField[]; describe(params: unknown): string }`, with `type ParamField = { key: string; label: string; input: "text" | "textarea" | "number" | "select" | "checkbox" | "stage" | "tag" | "field" | "endpoint" | "user"; options?: string[]; help?: string }` (the builder draws a step's form from `fields`, so a connector's action needs no UI code).
  - `type TriggerSpec = { kind: string; connector: ConnectorKey; label: string; subjects: SubjectType[]; params: z.ZodType; call?: true; vars?: string[]; fields: ParamField[]; describe(params: unknown): string }`. `call: true` marks a call-event trigger (gate 1); `vars` names the values its events carry for `{{event.<name>}}`.
  - `defineAction<P>(spec)` and `defineTrigger<P>(spec)`: identity helpers for type inference.
- Produces (`catalog.ts`): `ACTIONS: ActionSpec[]`, `TRIGGERS: TriggerSpec[]`, `actionSpec(kind: string): ActionSpec | undefined`, `triggerSpec(kind: string): TriggerSpec | undefined`, `listActions(connected?: Set<ConnectorKey>)`, `listTriggers()`. It holds the core specs and one spread line per connector (`...webhookActions` in Task 11). Core actions (kind → label): `send_email` "Send email" (sends email, needs `email_provider`, at most once), `send_sms` "Send text" (sends sms, needs `sms_provider`), `internal_notice` "Notify the team" (task plus staff email), `create_task` "Create a task", `add_stage_checklist` "Add the stage's checklist", `add_note` "Add a note", `add_tag` "Add a tag", `remove_tag` "Remove a tag", `set_field` "Set a field", `move_stage` "Move the deal to a stage", `create_deal` "Create a deal", `assign_owner` "Assign an owner". Core triggers: `contact.created` "Contact created", `contact.tag_added` "Tag added", `contact.tag_removed` "Tag removed", `opportunity.stage_entered` "Deal entered a stage" (params `{ pipeline_key: string; stage_key?: string }`), `task.completed` "Task completed", `schedule` "On a schedule" (params `{ daily_at: "HH:MM" } | { monthly_day: 1–28; at: "HH:MM" }`), `manual` "Started from a contact". Records and stages are named by **key**, never by id, so a definition is portable across clients and packs.
- Produces (`definition.ts`):
  - `LIMITS = { steps: 100, branches: 10, depth: 5, goals: 5, triggers: 10, waitDefaultDays: 90, waitMaxDays: 365, gotoDefault: 3, gotoMax: 20 } as const` (spec §3, [A]; `triggers` [A], Amendments B1).
  - `GOAL_EVENTS` (event kinds a goal or an event wait may name; tasks append): `message.replied`, `payment.received`, `appointment.booked`, `link.clicked`, `review.received`, `opportunity.stage_entered`.
  - `type OnFail = { mode: "stop" } | { mode: "continue" } | { mode: "task"; title?: string } | { mode: "path"; nodes: WorkflowNode[] }`.
  - Nodes (`id` matches `^n_[a-z0-9]{6,16}$`, unique in the whole tree):
    - `{ id; type: "action"; kind: string; params: unknown; on_fail?: OnFail; purpose?: "marketing" | "transactional"; content_class?: ContentClass; send_anyway?: boolean }` (`ContentClass` is F's `"status" | "document" | "stip" | "appointment"`, imported as a type from `src/lib/funding/templates.ts`; gate 2a reads it for status-only clients, Task 5)
    - `{ id; type: "wait"; wait: { kind: "duration"; minutes: number } | { kind: "until"; at: string } | { kind: "record"; field: "appointment.starts_at" | "invoice.due_on"; offset_minutes: number } | { kind: "event"; event: string; on_timeout: WorkflowNode[] }; max_days: number /* default 90, 1–365 */; if_passed?: "continue" | "skip" | "exit" }`
    - `{ id; type: "if_else"; branches: { label: string; when: SegmentFilter; nodes: WorkflowNode[] }[] /* 1–10 */; else: WorkflowNode[] /* required key */ }`
    - `{ id; type: "go_to"; target: string; max: number /* default 3, 1–20 */ }`, `{ id; type: "exit" }`
    - `{ id; type: "approval"; approver: { role: "owner_or_admin" } | { user_id: string }; reviews: string[]; timeout_hours: number /* 1–168 */; on_timeout: WorkflowNode[] }` (executor in Task 32).
  - `type WorkflowTrigger = { id: string; kind: string; params: unknown; filter?: SegmentFilter }` (`id` matches `^t_[a-z0-9]{6,16}$`, unique among the workflow's triggers; a run records it, Task 3, and a branch can test it, Task 73).
  - `type WorkflowDefinition = { schema: 1; triggers: WorkflowTrigger[] /* 1–10; any one starts the workflow (OR); at most one schedule */; settings: { subject: SubjectType; reentry: "never" | "after_end" | "queue"; stop_on_reply: boolean; pause_on_closed_days: boolean }; goals: { on: string; then: { exit: true } | { go_to: string } }[]; nodes: WorkflowNode[] }`. Settings defaults: `contact`, `after_end`, `false`, `false`.
  - `type PublishError = { nodeId: string | null; code: string; message: string }`.
  - `parseDefinition(raw: unknown, mode: "draft" | "strict"): { ok: true; def: WorkflowDefinition } | { ok: false; errors: PublishError[] }`. `draft` checks structure only (node types, ids, nesting, `else` present, 1–10 triggers with unique ids), so an auto-saved half-filled step is storable. `strict` also checks limits, that every kind is registered, that at most one trigger is `schedule` (code `ONE_SCHEDULE`, "A workflow can have one schedule."), and each action's and trigger's params against its registered schema (code `INVALID_PARAMS`, message from the zod issue).
  - Tree helpers: `walkNodes(def): { node: WorkflowNode; depth: number; listPath: string }[]` (document order), `findNode(def, id)`, `firstNodeId(def): string | null`, `nextNodeId(def, id): string | null` (next sibling; at the end of a branch, an `on_fail` path, an event wait's `on_timeout` or an approval's `on_timeout`, the node after the parent; null at the end of the workflow), `newNodeId(random?: () => number): string`, `newTriggerId(random?: () => number): string`.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/automation/definition.test.ts — wf(nodes, extra) builds a workflow with one contact.created trigger (id t_new001); a(kind, params) builds an action node with a fresh id
test("a linear workflow with a wait and two actions parses strictly", () =>
  expect(parseDefinition(wf([a("add_tag", { tag: "new" }), { id: "n_wait01", type: "wait", wait: { kind: "duration", minutes: 15 } }, a("create_task", { title: "Call", due_in_hours: 1 })]), "strict").ok).toBe(true));
test("the else list is required, even when empty", () => {
  expect(parseDefinition(wf([{ id: "n_if0001", type: "if_else", branches: [{ label: "VIP", when: { all: [] }, nodes: [] }] }]), "draft").ok).toBe(false);
  expect(parseDefinition(wf([{ id: "n_if0001", type: "if_else", branches: [{ label: "VIP", when: { all: [] }, nodes: [] }], else: [] }]), "draft").ok).toBe(true);
});
test("go_to max defaults to 3 and may not exceed 20", ...)   // parsed max === 3; max 21 → ok false
test("every wait gets max_days 90 by default and refuses more than 365", ...)
test.each([["101 steps", 101, 0, 0, 0], ["11 branches", 1, 11, 0, 0], ["depth 6", 1, 0, 6, 0], ["6 goals", 1, 0, 0, 6]])("strict refuses %s", ...)
test("an unknown action or trigger kind is refused and names the node", ...) // errors[0] = { nodeId: "n_bad001", code: "UNKNOWN_KIND", ... }
test("action params are checked by the registered schema in strict mode only", ...) // add_tag { tag: "" }: draft ok, strict INVALID_PARAMS
test("node ids are unique across the whole tree", ...)   // a duplicate inside a branch → DUPLICATE_ID
test("content_class takes only F's four classes", ...)   // "status" ok; "promo" → draft ok false
test("nextNodeId: a branch rejoins after its if_else, an on_fail path rejoins after its action, the last node ends", ...)
test("newNodeId makes ids the schema accepts", () => expect(newNodeId(() => 0.5)).toMatch(/^n_[a-z0-9]{6,16}$/));
test("two triggers parse; an 11th is refused; a second schedule trigger is ONE_SCHEDULE", ...)   // contact.created + contact.tag_added ok (core kinds only: lead.received arrives in Task 11, EF33); 11 → ok false; two schedule → errors[0].code "ONE_SCHEDULE"
test("trigger ids are unique and newTriggerId makes ids the schema accepts", ...)              // a duplicate t_ id → DUPLICATE_ID; newTriggerId(() => 0.5) matches /^t_[a-z0-9]{6,16}$/
// tests/unit/automation/registry.test.ts
test("action and trigger kinds are unique", ...)
test("labels are plain words: no underscores, no dots, starting with a capital", ...) // every ACTIONS/TRIGGERS label matches /^[A-Z][^_.]*$/
test("every send action has needs and at_most_once delivery", ...)
test("listActions(connected) marks actions whose connector is not connected", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the Interfaces. Recursive node schemas use zod 4 getters (`get nodes() { return z.array(nodeSchema) }`); the strict checks are one `.check` on the root that walks the tree.
- [ ] **Step 4: Run** the same command, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/registry.ts src/lib/automation/catalog.ts src/lib/automation/definition.ts tests/unit/automation/definition.test.ts tests/unit/automation/registry.test.ts`, then `git commit -m "feat(engine): workflow definition schema and the action and trigger registry"`.

---

