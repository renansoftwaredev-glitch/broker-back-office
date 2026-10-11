### Task 19: Demo recorder, demo seed, and the E1 gate

**Files:**
- Create: `src/lib/connectors/recorder.ts`, `tests/integration/demo.test.ts`
- Modify: `src/lib/automation/run.ts`, `scripts/demo-data.ts`, `scripts/seed-demo.ts`, `tests/unit/scripts/demo-data.test.ts`, `docs/demo.md`

**Interfaces:**
- Consumes: Tasks 9, 12, 14, 16, 17.
- Produces:
  - `recordingProviders(): Providers` and `recordingPost: SafePost`: every sender returns `{ providerId: "demo" }` without any network call. `runEngine` reads `agencies.is_demo` for each claimed run's client (cached per tick) and, for a demo agency, uses the recorder instead of `deps.providers` and `deps.post`; `engine_finish` with `p_provider_ref = 'demo'` stores message status `demo` (Task 7), shown as "Demo: not sent" (Decision 10). Gates still run, so the demo shows real holds and blocks.
  - `scripts/demo-data.ts`: `demoWorkflows(client: DemoClient, now: Date): DemoWorkflowPlan` — which templates are switched on and sample runs (status, step, events with reason codes, demo messages). Northside: Speed to lead On, three completed runs (two "Demo: not sent" emails, one blocked `NO_CONSENT` with its task). Clearflow: Speed to lead On, one failed run (`CONNECTION_MISSING`), so HQ adds "Workflow failing". Trifecta (Demo): both agency checklist workflows On with completed runs.
  - `scripts/seed-demo.ts` writes them with the service role after the clients exist.
  - `docs/demo.md`: the "not in the demo" paragraph now says sends are recorded as "Demo: not sent"; "What each client shows today" gains the automation lines; the HQ summary line gains "one workflow failing (Clearflow)".
- Before this task, merge `main` if F has merged (F's Task 35 edits the same four files: `scripts/demo-data.ts`, `scripts/seed-demo.ts`, `tests/unit/scripts/demo-data.test.ts`, `docs/demo.md`); if F has not merged, the report lists the conflict the later merge will bring (EN5, EF42). Demo writes that call a definer go through the demo owner's aal2 session (`owner.session` in `scripts/seed-demo.ts`, F FC51); direct table inserts may use the service role. The demo has no credit-repair client (F FR55).

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/integration/demo.test.ts
test("a demo agency's send calls no provider and records Demo: not sent", async () => {
  const email = fakeEmail();                 // must stay untouched
  // agency.is_demo = true; workflow with send_email; consent granted
  await tick({ providers: { email: email.sender } });
  expect(email.sent).toHaveLength(0);
  expect(message.status).toBe("demo");
  expect(activity.type).toBe("email");
});
test("a demo agency's outbound webhook posts nothing", ...)
// tests/unit/scripts/demo-data.test.ts
test("demo runs only use templates of the client's pack, and no demo message is ever 'sent'", ...)
test("Clearflow has one failed run, so HQ lists Workflow failing for it", ...)
```

- [ ] **Step 2: Run** `npm run test:int -- tests/integration/demo.test.ts` and `npm test -- tests/unit/scripts/demo-data.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run the E1 gate:** `npx supabase db reset && npm run seed:packs && npm run typecheck && npm run lint && npm test && npm run test:int && npm run test:db && npm run test:e2e`. Expected: all PASS; record the pass counts per suite. Then `npm run demo:reset` and check HQ shows Clearflow with "Workflow failing" (record it).
- [ ] **Step 5: Commit** `git add src/lib/connectors/recorder.ts src/lib/automation/run.ts scripts/demo-data.ts scripts/seed-demo.ts tests/integration/demo.test.ts tests/unit/scripts/demo-data.test.ts docs/demo.md`, then `git commit -m "feat(demo): demo agencies run workflows for real with every message recorded as Demo: not sent"`.

---

## Connector tasks: what every one of them carries

Tasks 20–66 and 70 (69 too, for its redirects) each name **Renan first** (the outside account, approval or key Renan creates himself; Claude never creates accounts or enters keys), **Verify first** (the official URL and the exact fact; the finding goes in the report, and a fact that differs from the research wins over the research), **Used by** (the trigger, action, template, screen number or Proposal feature, rule A2), and a test that proves that use end to end against a mock server in `tests/integration/mocks/<provider>.ts` (the style of `tests/e2e/mock-ghl.ts`: real paths and bodies as the provider documents them, 404 for anything else, so a wrong path fails a test). Provider base URLs come from one env var per provider (`<PROVIDER>_BASE_URL`, default the real host), read at call time, never at module load. An integration mock listens on port 0 and sets that env var to its own address for the test; an e2e mock reads `<PROVIDER>_MOCK_PORT` from the environment with a default and is wired in `playwright.config.ts` the way `GHL_MOCK_PORT` is (`tests/e2e/app-url.ts`), so nothing collides with the funding checkout's ports (EN6, EF15). Every connector:
- adds its key to `CONNECTOR_KEYS`, its specs to `catalog.ts`, its card to `CONNECTOR_CARDS`, its executors to `executors.ts`, its sender to `liveProviders()`, and its server files to the ruling 53 allow-list;
- builds every address it shows or registers (webhook address, OAuth `redirect_uri`) with `appUrl` (EF14), and adds any server-action file it makes that uses the service role to `ALLOWED` in the same commit (EF13);
- passes any contact it creates or fills through `prepareImportRows` (EF19);
- stores per-client secrets only in Vault (`conn_<provider>_<client id>`) through `connection_secret_store`, reads them for one call, and never logs them;
- for texting, calling, email and payments, connects the client's own account, never a Trifecta account (PR1); its card says who bills the client (`billedBy`), and "Disconnect" (Task 26's `disconnectProvider`) deletes its secret at once and tells the owner what to change at the provider (`afterDisconnect`; EN28 16);
- maps provider errors to codes in its `mapError` (added to `PERMANENT_CODES` where permanent);
- verifies every inbound webhook on the raw body before parsing, dedupes on the provider's event id through `engine_event_add`, and answers 2xx fast;
- shows its status and outside wait on the Connections page, in words;
- if it connects by OAuth and runs after Task 69 (Tasks 39, 50, 53, 54, 55, 61, 63), registers its invite starter in `INVITE_STARTERS` and adds `https://<app>/c/callback/<provider>` to its "Renan first" redirects, with the test `the invite flow connects <provider> for the invite's client` (GHL row Q8).

## Phase E2: Gmail and Google Calendar

