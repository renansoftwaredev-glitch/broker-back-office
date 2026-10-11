### Task 2: Placeholders, rendering and publish checks

**Files:**
- Create: `src/lib/automation/placeholders.ts`, `src/lib/automation/publish-check.ts`, `tests/unit/automation/placeholders.test.ts`, `tests/unit/automation/publish-check.test.ts`

**Interfaces:**
- Consumes: Task 1 (`WorkflowDefinition`, `walkNodes`, `actionSpec`, `triggerSpec`, `PublishError`, `LIMITS`).
- Produces (`placeholders.ts`):
  - `PLACEHOLDERS: Record<string, { label: string; resolve(ctx: PlaceholderContext): string | null }>` with exactly the spec keys: `business.name`, `business.phone`, `business.address` (first location), `business.timezone`, `business.booking_link` (`clients.booking_url`), `business.review_link` (`clients.review_url`), `contact.first_name`, `appointment.when` (local, `Intl` in the client's zone: "Tue, Oct 13 at 9:00 AM"), `invoice.pay_link`, `owner.name`. The brand kit (1b) only adds keys here. Plus two dynamic families: `draft.<name>` (an earlier `ai_draft`'s output, Task 33) and `event.<name>` (a value the trigger's spec lists in `vars`, copied into the run at start, Task 6). `PlaceholderContext` carries them as `drafts` and `event: Record<string, string>`.
  - `type PlaceholderContext = { client: { name: string; timezone: string; booking_url: string | null; review_url: string | null }; location: { phone: string | null; address: string | null } | null; contact: { first_name: string | null } | null; appointment: { starts_at: string } | null; invoice: { hosted_url: string | null } | null; owner: { name: string | null } | null; drafts: Record<string, string>; event: Record<string, string>; vars: Record<string, string> }` (EF34: `event` holds the trigger's `{{event.<name>}}` values; `vars` holds values earlier steps wrote, so `invoice.pay_link` resolves `vars.pay_link ?? invoice.hosted_url`, Task 24).
  - `placeholderKeys(text: string): string[]` (syntax `{{key}}`, whitespace allowed inside braces).
  - `renderText(text: string, ctx: PlaceholderContext): { ok: true; text: string } | { ok: false; code: "MISSING_VALUE" | "UNKNOWN_PLACEHOLDER"; key: string }`. An empty or whitespace value is missing (spec §3: nothing ever sends "Hi ,").
- Produces (`publish-check.ts`): `publishErrors(def: WorkflowDefinition): PublishError[]`, run after `parseDefinition(raw, "strict")` succeeds. Codes and messages (plain words, shown inline in the builder):

  | code | rule (spec §3 publish checks) | message |
  |---|---|---|
  | `UNKNOWN_PLACEHOLDER` | every `{{key}}` in an action's `textFields` is a registry key, or `draft.<name>` produced by an earlier `ai_draft` | "This step uses {{<key>}}, which is not a known value." |
  | `PURPOSE_MISSING` | every action whose spec `sends` has `purpose` | "Choose whether this message is marketing or transactional." |
  | `WAIT_TOO_LONG` | a duration wait is at most its `max_days` | "This wait is longer than its limit of <n> days." |
  | `GOTO_TARGET` | a `go_to` target exists and comes earlier in document order | "Go back to an earlier step." |
  | `UNREACHABLE` | no node follows an `exit` or `go_to` in the same list | "Nothing after this step can run." |
  | `AI_NEEDS_APPROVAL` | a send that uses `{{draft.X}}` comes after an `approval` whose `reviews` contains X, on the same path | "An AI draft must be approved before it is sent." |
  | `APPROVAL_TIMEOUT_SENDS` | an approval's `on_timeout` contains no send | "A timed-out approval never sends." |
  | `CALL_TRIGGER_SMS` | no `send_sms` when any of the workflow's trigger specs has `call: true` | "Texts cannot follow a call trigger until counsel confirms it." |

  Tasks 73 and 75 add `UNKNOWN_FIELD`, `UNKNOWN_TRIGGER` and `SPLIT_TOTAL` to this table.

- [ ] **Step 1: Write the failing tests.**

```ts
// placeholders.test.ts — ctx() builds a full context for "Northside" in America/Chicago
test("renders every registry key", ...)                                   // each PLACEHOLDERS key renders non-empty with ctx()
test("an empty value fails the step with MISSING_VALUE and its key", () =>
  expect(renderText("Book here: {{ business.booking_link }}", { ...ctx(), client: { ...ctx().client, booking_url: null } })).toEqual({ ok: false, code: "MISSING_VALUE", key: "business.booking_link" }));
test("a blank first name never renders 'Hi ,'", () => expect(renderText("Hi {{contact.first_name}},", { ...ctx(), contact: { first_name: "  " } }).ok).toBe(false));
test("appointment.when is local time in the client's zone", () =>
  expect(renderText("{{appointment.when}}", { ...ctx(), appointment: { starts_at: "2026-10-13T14:00:00Z" } })).toEqual({ ok: true, text: "Tue, Oct 13 at 9:00 AM" }));
test("an unknown key is UNKNOWN_PLACEHOLDER", ...)
// publish-check.test.ts — one test per code row, each asserting exactly [{ nodeId, code }] for a minimal failing workflow
test.each(PUBLISH_CASES)("%s", (_name, def, expected) => expect(publishErrors(def).map(({ nodeId, code }) => ({ nodeId, code }))).toEqual(expected));
test("a clean template has no publish errors", ...)       // a local copy of the Task 17 speed-to-lead definition (publishErrors does not check trigger kinds; lead.received is registered in Task 11)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same command and `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/placeholders.ts src/lib/automation/publish-check.ts tests/unit/automation/placeholders.test.ts tests/unit/automation/publish-check.test.ts`, then `git commit -m "feat(engine): placeholder registry and publish checks"`.

---

