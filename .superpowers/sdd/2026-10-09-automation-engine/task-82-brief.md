### Task 82: Team alerts in the app, by text, and to the assigned person

Runs after Task 70 (Amendments B6). GHL's internal notification alerts staff by email, in-app, SMS or WhatsApp; recipients are all users, named users, the contact's assigned user, roles or teams; alerts are de-duplicated and rate-limited (https://help.gohighlevel.com/support/solutions/articles/155000003202-workflow-action-internal-notification). Task 21's "Notify the team" makes a task and an email to owners and admins or one member. This task adds an alert in the app, a text to members who switched texts on for themselves, and the assigned person. Roles beyond owner and admin, and teams, wait for teams (#1e, row O8); WhatsApp is not offered (no WhatsApp connector in this plan).

**Verify first:** https://www.twilio.com/docs/messaging/compliance/a2p-10dlc (campaign use cases): whether a client's registered campaign may carry alerts to the business's own staff, or they need a use case of their own; record the finding. If they do not fit, the text channel ships hidden (the step card says "Texts to the team are not available yet") and the report says so; alerts in the app and to the assigned person ship either way.

**Used by:** any workflow's "Notify the team" step, such as a hot-lead alert added to speed to lead; the assigned person hears about their own customer first.

**Files:**
- Create: `supabase/migrations/<stamp>_team_alerts.sql`, `supabase/tests/team_alerts.test.sql`, `src/components/notification-bell.tsx`, `src/components/alert-phone-form.tsx`, `"src/app/(app)/alerts/page.tsx"`, `src/lib/actions/alerts.ts`, `tests/integration/engine-alerts.test.ts`, `tests/e2e/alerts.spec.ts`
- Modify: `src/lib/automation/catalog.ts` (`internal_notice` params), `src/lib/automation/executors.ts`, `src/lib/automation/describe.ts`, `src/lib/connectors/sms.ts` (`messageId` optional), `src/lib/connectors/twilio/sms.ts` (no status callback without a message id), `src/components/top-bar.tsx` (the bell), `src/components/step-card.tsx`, `tests/unit/automation/definition.test.ts`, `supabase/tests/rls.test.sql`, `supabase/tests/schema.test.sql`, `supabase/tests/access.test.sql`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Task 21 (`internal_notice` executor, `EmailSender`), Task 27 (`SmsSender`, `smsSenderFor`), Task 70 (`messaging_settings.sms_provider`), Task 5 (`sms_suppressions`, `phone_hash`, `a2p_status`, `a2p_provider`, `private.status_only_sms`), `contacts.owner_user_id`, `opportunities.owner_user_id`, `client_assignments`, Team & roles' `private.audit`.
- Produces (SQL):
  - `public.notifications`: client conventions; `user_id uuid not null references auth.users on delete cascade`, `text text not null check (char_length(text) between 1 and 300)`, `link text check (link is null or link ~ '^/clients/[0-9]+/')`, `read_at timestamptz`, `engine_key text`, `unique (client_id, engine_key)`; index `(user_id)` (EF28). Policy select `user_id = (select auth.uid()) and client_id = any (array(select private.accessible_client_ids()))`; column grant `update (read_at)` with the same policy; no insert or delete for users. Cron `alerts-trim` at `'47 3 * * *'` deletes notifications older than 13 months (Decision 5's window) and `private.staff_sms_log` rows older than 7 days.
  - `agency_members.alert_phone text check (alert_phone is null or alert_phone ~ '^\+[1-9][0-9]{1,14}$')` and `alert_sms_on_at timestamptz` (when the member switched texts on; null = off). `public.member_alert_sms_set(p_phone text, p_on boolean) returns void` (definer; aal2; changes only the caller's own `agency_members` rows; audit `member.alert_sms_on` or `member.alert_sms_off`, ids only): nobody switches texts on for someone else, and `authenticated` still has no update grant on `agency_members` (`20261007212353_rls_hardening.sql`).
  - `public.notification_add(p_client_id bigint, p_user_id uuid, p_text text, p_link text, p_engine_key text) returns void` (service role; `on conflict (client_id, engine_key) do nothing`).
  - `public.staff_sms_check(p_client_id bigint, p_user_id uuid) returns jsonb` (service role) `{ ok: boolean, reason?: text, phone?: text }`, the first failure deciding: `STAFF_NOT_MEMBER` (does not reach the client), `STAFF_SMS_OFF` (no phone, or texts off), `STAFF_SMS_PROVIDER` (the client's `sms_provider` is `ghl`, or the client is status-only: a GHL text would make the member a contact in the client's GHL account, and F rule 14 keeps those accounts to client status texts), `OPTED_OUT` (the number is in `sms_suppressions`), `A2P_NOT_APPROVED` (as gate 5), `STAFF_SMS_CAP` (20 alert texts to this member for this client in 24 h [A]; GHL rate-limits these too). `public.staff_sms_sent(p_client_id bigint, p_user_id uuid) returns void` records one send in `private.staff_sms_log (client_id bigint, user_id uuid, sent_at timestamptz)`.
- Produces (action params, `internal_notice` "Notify the team"): `{ to: "owners_and_admins" | "assigned" | { user_id: string }; channels: ("task" | "email" | "in_app" | "sms")[] /* 1–4 unique; default ["task", "email"] */; message: string /* 1–300, placeholders allowed */ }`; Task 21's `{ to }` reads as `channels: ["task", "email"]` with Task 21's wording (zod preprocess). `"assigned"` = the deal's owner for a deal subject, else the contact's owner; when nobody is assigned, or that person no longer reaches the client, the alert goes to owners and admins and the run event says so (`ASSIGNED_NONE`). Each channel happens once per step key: tasks and app alerts by `engine_key`; email and text at most once. A text the check refuses is skipped with its reason in the run event and the other channels still go. `REASON_TEXT`: `ASSIGNED_NONE` "nobody is assigned, so owners and admins were told", `STAFF_NOT_MEMBER` "they no longer work on this client", `STAFF_SMS_OFF` "they have not switched on alert texts", `STAFF_SMS_PROVIDER` "alert texts cannot go through this client's texting account", `STAFF_SMS_CAP` "they already got 20 alert texts today".
- `SmsSender.send` input: `messageId?: number`; without it the Twilio sender sets no status callback.
- Screens: a bell in the top bar with the unread count (`aria-label="Alerts, 3 unread"`); `/alerts` lists the member's alerts, newest first, with their links and "Mark all read"; the same page has "Get alerts by text": mobile number, a "Text me alerts" switch, and the sentence "Texts come from your clients' business numbers. Reply STOP to stop them." The step card: Who (Owners and admins / The assigned person / One person), How (Task, Email, In the app, Text: checkboxes), and the message.
- **Usability acceptance:** a member switches alert texts on for themselves with a number and one switch; an owner sets "a text and an app alert to the assigned person" with two checkboxes; the bell shows a new lead within a tick; no screen asks a member for someone else's number.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/team_alerts.test.sql (guard block; client A (sms_provider twilio, a2p approved for twilio), client G (sms_provider ghl); M owner, S staff assigned to A, S0 staff not assigned;
-- pg_temp.check(client, user) returns staff_sms_check as service_role)
select throws_ok($$update agency_members set alert_sms_on_at = now()$$, '42501', null, 'nobody switches texts on directly');   -- M
select lives_ok($$select member_alert_sms_set('+13125550100', true)$$, 'a member switches alert texts on for themselves');   -- S
select is(pg_temp.check((select a from fx), (select s from fx)) ->> 'ok', 'true', 'an opted-in member of the client can be texted');
select is(pg_temp.check((select a from fx), (select s0 from fx)) ->> 'reason', 'STAFF_NOT_MEMBER', 'a member who does not reach the client is not texted');
select is(pg_temp.check((select g from fx), (select s from fx)) ->> 'reason', 'STAFF_SMS_PROVIDER', 'no alert texts through GHL');
-- (a STOP from +13125550100 to client A)
select is(pg_temp.check((select a from fx), (select s from fx)) ->> 'reason', 'OPTED_OUT', 'a member who texted STOP is not texted');
-- (the suppression removed; 20 sends logged in the last 24 h)
select is(pg_temp.check((select a from fx), (select s from fx)) ->> 'reason', 'STAFF_SMS_CAP', 'the 21st alert text in 24 h is held back');
-- S, aal2; one notification for S and one for M in client A
select is((select count(*) from notifications), 1::bigint, 'a member reads only their own alerts');
select throws_ok($$update notifications set text = 'x'$$, '42501', null, 'alerts cannot be edited, only marked read');
select is((select count(*) from cron.job where jobname = 'alerts-trim'), 1::bigint, 'old alerts are trimmed daily');
```

```ts
// tests/unit/automation/definition.test.ts (added)
test("an older Notify the team step { to } reads as task and email", ...)
// tests/integration/engine-alerts.test.ts (fake email, fake SMS sender)
test("a new lead alerts the assigned person in the app and by text, once each, even when the step is retried", ...)
test("with nobody assigned the alert goes to owners and admins and the run says so", ...)
test("a member who has not switched texts on gets the app alert and no text", ...)
test("an older Notify the team step still makes a task and an email", ...)
// tests/e2e/alerts.spec.ts
test("a member turns on alert texts and sees a new alert under the bell", ...)
test("the alerts page works at 375 px and passes axe", ...)
```

- [ ] **Step 2: Guards (EF23):** `notifications` → verbs `'SELECT,UPDATE'`; grant line: the read-only branch (the `update (read_at)` column grant does not appear in `relacl`); its `rls.test.sql` fixture row belongs to M, the member that check signs in as; in `access.test.sql`, clients A and B each get one row for S, one for M and one for D (select is per user, and the staff, owner and admin checks each expect every table), and C one row for M2.
- [ ] **Step 3: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/automation/definition.test.ts`, `npm run test:int -- tests/integration/engine-alerts.test.ts` and `npx playwright test tests/e2e/alerts.spec.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** the Interfaces; record the Verify first finding.
- [ ] **Step 5: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 6: Commit** `git add supabase/migrations/*_team_alerts.sql supabase/tests/team_alerts.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql src/components/notification-bell.tsx src/components/alert-phone-form.tsx "src/app/(app)/alerts/page.tsx" src/lib/actions/alerts.ts src/lib/automation/catalog.ts src/lib/automation/executors.ts src/lib/automation/describe.ts src/lib/connectors/sms.ts src/lib/connectors/twilio/sms.ts src/components/top-bar.tsx src/components/step-card.tsx tests/unit/automation/definition.test.ts tests/integration/engine-alerts.test.ts tests/e2e/alerts.spec.ts src/lib/database.types.ts`, then `git commit -m "feat(alerts): team alerts in the app, by text and to the assigned person"`.

---

