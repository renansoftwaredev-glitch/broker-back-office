### Task 15: Connections, sending rules and closed days in client settings

**Files:**
- Create: `src/lib/app-url.ts` (`appUrl`, EF14) and `tests/unit/app-url.test.ts`, `src/lib/actions/connections.ts`, `src/components/connections-panel.tsx`, `src/components/webhook-endpoints.tsx`, `src/components/sending-rules-form.tsx`, `src/components/closed-days-form.tsx`, `src/app/(app)/clients/[clientId]/settings/connections/page.tsx`, `src/app/(app)/clients/[clientId]/settings/closed-days/page.tsx`, `tests/unit/actions/connections.test.ts`, `tests/e2e/connections.spec.ts`
- Modify: `src/components/client-sections.tsx` (tabs "Connections" and "Closed days" right after "Sync" and "Registrations", in the group every member sees, not in the owner/admin bracket of Access, Authorizations and Billing (`client-sections.tsx:42`); EF21), the contact page and `src/components/contact-forms.tsx` (the "Time zone" field, EF37), `src/lib/automation/catalog.ts` (`CONNECTOR_CARDS`), `src/components/workflow-list.tsx` (paused banner), `tests/e2e/design.spec.ts:303` (settings tabs 8 → 10 for the owner; EF21)

**Interfaces:**
- Consumes: Tasks 5, 11; `mappingSchema`, `PRESETS`; `timeZone`; Team & roles' `requireClientAdmin` (first check of every owner-only action here).
- Produces:
  - `CONNECTOR_CARDS: { key: ConnectorKey | "webhooks_in" | "webhooks_out"; label: string; does: string; outsideWait: string | null }[]` in `catalog.ts` (each connector task adds its card here, not in UI code). E1: "Webhooks in" ("Receive leads from forms and other tools."), "Webhooks out" ("Send records to Zapier, Make, n8n or any tool.").
  - Actions (`"use server"`): `createWebhookEndpoint(input: { client_id: number; direction: "in" | "out"; name: string; url?: string; preset?: string }): Promise<ActionResult<{ id: number; address: string | null; secret: string }>>` (through `webhook_endpoint_create`; `address` = `appUrl("/api/hooks/in/<public_id>")`, http in dev; EF14), `rotateWebhookSecret({ id })`, `saveWebhookMapping({ id, mapping, id_path?, auth_mode? })`, `deleteWebhookEndpoint({ id })`, `saveSendingRules(input: { client_id; quiet_start; quiet_end; sunday_start; marketing_sms_per_day; sms_per_day; hold_all: boolean; held_workflow_ids: number[] })` (zod refuses a wider window with "You can make the window shorter, not longer." before the database check), `saveClosedDay(input: { client_id: number; label: string; starts_on: string; ends_on: string; repeats_yearly: boolean })`, `deleteClosedDay({ id })`, `saveContactTimezone({ contact_id, timezone })` (contact page field "Time zone" with "Not set: texts go only 12:00–8:00 PM Eastern"), `setClientPause(input: { client_id: number; paused: boolean; reason?: string })` (owners and admins; pausing needs a reason of 1–200 characters; writes `messaging_settings.paused_reason`, audited by its settings trigger; GHL row O16).
  - Connections page: one card per `CONNECTOR_CARDS` entry with status in words ("Connected", "Needs reconnecting", "Not connected"), what it does, and its outside wait. Webhook endpoints card: lists endpoints (name, direction, address with a Copy button, enabled switch, last delivery in words from `last_delivery_at` and `last_status`: "Delivered Oct 9, 9:02 AM (answer 200)", "Failed Oct 9, 9:02 AM (answer 503)", "No delivery yet"); "Add inbound webhook" (name, preset select, "These are leads" checkbox, on by default) and "Add outbound webhook" (name, https address, the fields to send as checkboxes from `WEBHOOK_FIELDS` with their plain labels). After create, the secret appears once with "Copy it now: it will not be shown again." and a Copy button. A mapping editor for inbound endpoints (field path inputs, consent purpose selects). "Sending rules" card (owners and admins): the quiet window (start, end, Sunday start), daily text limits, "Pause all texts for this client (counsel hold)" and per-workflow holds. "Workflows for this client" card (owners and admins): "Pause all workflows" with a required reason, then "Resume"; while paused, the Workflows list shows the banner "Workflows are paused for this client: <reason>. Nothing runs until they are resumed." Staff see the state in words.
  - Closed days page: a list of ranges with label, dates and "Every year"; a form with Label, From, To (`type="date"`) and "Repeat every year"; owners and admins only; a note "Workflows set to pause on closed days wait; messages wait unless a step says Send anyway."
- **Usability acceptance:** an owner adds an inbound webhook in 2 clicks after typing a name (Add inbound webhook, Create) and copies the address and the secret with one Copy button each; an owner adds Christmas as a yearly closed day with three fields and Save; each connection card says in one sentence what it does and what must happen first; staff see every card but no buttons that change anything; an owner pauses a client's workflows with one switch and a reason, and resumes them with one click.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/actions/connections.test.ts (fake-supabase)
test("an endpoint is created through the RPC and the secret is returned once", ...)
test("pausing needs a reason; resuming clears it", ...)
test("a wider quiet window is refused before any write", ...)
test("a closed day ending before it starts is refused", ...)
test("an invalid time zone for a contact is refused", ...)
// tests/unit/app-url.test.ts
test("appUrl joins APP_URL and a path, and fails closed with APP_URL_MISSING without it", ...)
// tests/e2e/connections.spec.ts (describe.serial)
test("an owner creates an inbound endpoint and a signed POST to it creates a contact", async ({ page, request }) => {
  // Add inbound webhook → Create → read the address and secret from the page
  const body = JSON.stringify({ first_name: "Wendy", email: `wendy.${stamp}@example.com` });
  const res = await request.post(address, { data: body, headers: { "content-type": "application/json", "webhook-id": "msg_e2e", "webhook-timestamp": `${now}`, "webhook-signature": signStandardWebhook(secret, "msg_e2e", now, body) } });
  expect(res.status()).toBe(200);
  await page.goto(`/clients/${clientId}/contacts`);
  await expect(page.getByText("Wendy")).toBeVisible();
});
test("the secret is not shown again after a reload", ...)
test("an owner adds a yearly closed day", ...)
test("staff see the cards and no buttons that change them", ...)       // staff made with createMember(..., { role: "staff", clientIds: [clientId] })
test("an owner pauses a client's workflows with a reason and resumes them", ...)   // the Workflows list shows the banner, then not
test("settings pages work at 375 px and pass axe", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/actions/connections.test.ts` and `npx playwright test tests/e2e/connections.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same plus `npx playwright test tests/e2e/design.spec.ts tests/e2e/settings.spec.ts`, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/app-url.ts tests/unit/app-url.test.ts src/components/contact-forms.tsx "src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx" src/lib/actions/connections.ts src/components/connections-panel.tsx src/components/webhook-endpoints.tsx src/components/sending-rules-form.tsx src/components/closed-days-form.tsx "src/app/(app)/clients/[clientId]/settings/connections/page.tsx" "src/app/(app)/clients/[clientId]/settings/closed-days/page.tsx" src/components/client-sections.tsx src/components/workflow-list.tsx src/lib/automation/catalog.ts tests/unit/actions/connections.test.ts tests/e2e/connections.spec.ts tests/e2e/design.spec.ts`, then `git commit -m "feat(settings): connections, webhook endpoints, sending rules, closed days and pausing a client's workflows"`.

---

