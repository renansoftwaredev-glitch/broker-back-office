### Task 81: Workflow send window and default sender

Runs after Task 22 (Amendments B7). GHL's per-workflow settings hold a time window (start, end and active days, the same hours every day; internal steps are not held), a time zone, and default sender details (from name, from email, SMS number) that each action can override (https://help.gohighlevel.com/support/solutions/articles/48001239875-workflow-settings-overview ; seen live 2026-10-10, `docs/research/ghl/builder-observed.md`, "Settings tab"). Trifecta: a window by weekday and hours in the zone of Task 74's setting, always inside the client's quiet window (the gate still runs after it), and a default from-name and reply-to address for email. There is no per-workflow texting number: each client texts from one messaging service or one GHL account (Tasks 27, 70). "Mark as read" waits for the inbox (#3; ROADMAP row 4c).

**Used by:** "send only on weekdays 9 to 5" for business-to-business clients; review requests from "Ana at Northside" with replies to the office address.

**Files:**
- Create: `supabase/migrations/<stamp>_send_window.sql`, `supabase/tests/send_window.test.sql`, `tests/integration/engine-window.test.ts`
- Modify: `src/lib/automation/definition.ts` (`settings.send_window`, `settings.sender`), `src/lib/automation/catalog.ts` (`send_email` params `from_name?`, `reply_to?`), `src/lib/automation/step.ts`, `src/lib/automation/describe.ts` (`REASON_TEXT.SEND_WINDOW`), `src/lib/automation/test-run.ts`, `src/lib/connectors/email.ts`, `src/lib/connectors/google/gmail.ts`, `src/components/workflow-builder.tsx`, `tests/unit/automation/definition.test.ts`, `tests/unit/connectors/gmail.test.ts`, `tests/e2e/workflows.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Task 74 (`settings.timezone`), Task 5 (the gate's quiet window, unchanged), Task 21 (`EmailSender`, `buildMime`).
- Produces:
  - `settings.send_window?: { weekdays: number[] /* 0 = Sunday … 6, 1–7 unique */; start: "HH:MM"; end: "HH:MM" /* after start */ }`; `settings.sender?: { from_name?: string /* 1–60 */; reply_to?: string /* an email address */ }`.
  - SQL `private.window_open_at(p_weekdays int[], p_start time, p_end time, p_zone text, p_at timestamptz) returns timestamptz` (null inside the window, else the next opening, built as `(local_date + start) at time zone p_zone`), and the service-role wrapper `public.engine_window_open_at(p_window jsonb, p_zone text, p_at timestamptz) returns timestamptz` (revoke from `public, anon, authenticated`).
  - Executor: before `engine_begin` of a customer message, when the version has `send_window`: outside it → `engine_hold` `SEND_WINDOW` until the opening; internal steps, waits and branches are never held by it. The gate then applies quiet hours, closed days and caps as before, so the window only narrows sending. `REASON_TEXT.SEND_WINDOW` = "outside this workflow's sending hours".
  - `EmailSender.send` input gains `fromName?: string; replyTo?: string`; `buildMime` writes `From: <RFC 2047 name> <the connected address>` and `Reply-To`. A step's `from_name` and `reply_to` win over the workflow's.
  - Test run: a send outside the window reads "Would wait for this workflow's sending hours (Mon–Fri 9:00 AM–5:00 PM, contact's time zone)".
  - Builder settings: "Send only on these days and hours" (weekday checkboxes, start, end), "From name" (with the sending address shown beside it) and "Replies go to".
- **Usability acceptance:** weekdays 9 to 5 is five checkboxes and two times; the settings summary says "Sends Mon–Fri 9:00 AM–5:00 PM"; nothing on the screen names a provider.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/send_window.test.sql (guard block)
select is(private.window_open_at('{1,2,3,4,5}', '09:00', '17:00', 'America/Chicago', '2026-10-17 15:00Z'), '2026-10-19 14:00:00+00', 'Mon–Fri 9–5 Chicago: Saturday 10:00 opens Monday 09:00');
select is(private.window_open_at('{1,2,3,4,5}', '09:00', '17:00', 'America/Chicago', '2026-10-14 15:00Z'), null, 'inside the window is null');
select is(private.window_open_at('{1,2,3,4,5}', '09:00', '17:00', 'America/Chicago', '2026-03-06 23:30Z'), '2026-03-09 14:00:00+00', 'Friday 17:30 before spring-forward opens Monday 09:00 CDT');
select ok(not has_function_privilege('authenticated', 'public.engine_window_open_at(jsonb,text,timestamptz)', 'execute'), 'the wrapper is for the service role only');
```

```ts
// tests/unit/automation/definition.test.ts (added)
test("a send window needs at least one weekday and an end after its start", ...)
// tests/unit/connectors/gmail.test.ts (added)
test("the workflow's from-name and reply-to go into the message; a step's own values win", ...)
// tests/integration/engine-window.test.ts (fake email)
test("an email outside the send window waits for it, then sends once", ...)
test("an internal step is not held by the send window", ...)
test("the window uses the contact's zone and falls back to the client's", ...)
// tests/e2e/workflows.spec.ts
test("an owner sets weekdays 9 to 5 and a from-name and the draft saves itself", ...)
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/automation/definition.test.ts tests/unit/connectors/gmail.test.ts`, `npm run test:int -- tests/integration/engine-window.test.ts` and `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_send_window.sql supabase/tests/send_window.test.sql src/lib/automation/definition.ts src/lib/automation/catalog.ts src/lib/automation/step.ts src/lib/automation/describe.ts src/lib/automation/test-run.ts src/lib/connectors/email.ts src/lib/connectors/google/gmail.ts src/components/workflow-builder.tsx tests/unit/automation/definition.test.ts tests/unit/connectors/gmail.test.ts tests/integration/engine-window.test.ts tests/e2e/workflows.spec.ts src/lib/database.types.ts`, then `git commit -m "feat(workflows): per-workflow sending hours and default sender for email"`.

---

