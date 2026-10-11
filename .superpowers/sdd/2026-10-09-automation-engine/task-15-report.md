# Task 15 report: Connections, sending rules and closed days in client settings

Status: DONE_WITH_CONCERNS. Every check passes. The concerns are product choices that need a nod (listed at the end).

- Worktree: `C:\Users\Renan\Desktop\AI CRM Platform Automations`
- Branch: `feat/automation-engine`
- BASE: c97e954
- Not pushed. The tree is clean afterwards.

Commits (files staged by path):

| Commit | Subject | Files |
|---|---|---|
| `e20bd98` | `fix(workflows): run log says plainly which runs can be retried or skipped` | 1 (carry 10) |
| `8aa5ae9` | `perf(engine): the filter check reads one contact; partial actor and starter indexes (refactor audit E1–E3)` | 5 (carries 11, 12) |
| `d0e0d49` | `feat(settings): connections, webhook endpoints, sending rules, closed days and pausing a client's workflows` | 34 |

I read these first:
- task-15-brief.md, task-15-carries.md, dispatch-common.md
- task-5 and task-11 to task-14 reports, with their fix rounds
- progress.md: EN24, EN29, EN34, EN49–EN55, and every Task 15 carry
- preflight.md: T15, EF14, EF21, EF37
- audit-engine.md: E1–E3
- the plan's Global Constraints and Task 15
- the newest bodies of every function I re-created
- `node_modules/next/dist/docs/01-app/01-getting-started/07-mutating-data.md`. The app already refreshes from the client with `router.refresh()`, and pages read `params` as a promise through the global `PageProps`.

## Built, file by file

### Database

**`supabase/migrations/20261011052947_connections_settings.sql`** (made with `npx supabase migration new connections_settings`):

- **`clients.booking_url` / `review_url` checks** are re-made as `^https://\S+$` with at most 2,048 characters (carry 2).
- **`webhook_endpoints`:**
  - `grant update (lead_source, auth_mode)` to authenticated (carry 3).
  - A new check, `webhook_endpoints_header_key_check`: `auth_mode <> 'header_key' or header_name is not null`.
- **`public.webhook_endpoint_create`** is re-created from its only body (`20261011005114`). The 5-argument signature is dropped first. It gains `p_lead_source boolean default true` and `p_field_list text[] default null`. Only the insert changed. Revoke and grant are restated.
  - Why both arguments are taken at create: the secret is returned only once. A second write after create that failed would leave a secret nobody saw.
- **`set_updated_at` on `webhook_endpoints`** (carry 6) is re-made with `when (to_jsonb(old) - [last_delivery_at, last_status, updated_at] is distinct from …)`. A delivery's status line (401 floods included) no longer moves `updated_at`. Nothing uses an endpoint's `updated_at` for optimistic concurrency either: the editor saves last-write-wins. **Both** of the carry's options are taken.
- **`private.webhook_endpoint_updated()`** plus an `after update` trigger with the same kind of `when` (carry 7):
  - It is a definer, postgres-owned, `search_path=''`, executable by no API role.
  - It writes `webhook.updated` with the endpoint id, the actor and `{"changed": [column names]}`. It never writes a value: no URL, no host, no query.
  - `vault_secret_name` is left out, because create sets it in the statement after the insert.
  - Status-only writes skip it entirely.
- **`public.webhook_delivery`** is re-created from its only body (`20261011011955`) with one block, just before a consent row is written (EN52, EN52b; carry 5). A `marketing` consent whose evidence is not `true|yes|on|1|checked|agree|agreed` (lower-cased, trimmed) is skipped with the warning "Marketing consent not recorded: the payload did not show it was given".
  - The channel check stays first, so a `voice` consent is still `22023`.
- EN13 is noted in the header.

**`supabase/migrations/20261011052718_engine_match_one_contact.sql`** (made with `migration new`; carries 11, 12):

- **`public.contacts_in_segment(p_client_id, p_filter, p_contact_id bigint default null)`**:
  - Body copied by script from `20261008062856_segments_empty_string.sql`, the newest.
  - Two lines changed: the where list gains `c.id = $2` when a contact is given, and `using p_client_id, p_contact_id`.
  - The 2-argument signature is dropped first, so 2-argument callers resolve through the default. `segments.ts` uses named rpc arguments.
  - Grants restated.
- **`public.engine_contact_matches`** is re-created from its only body (`20261010194535`). It now calls `contacts_in_segment(p_client_id, p_filter, p_contact_id)`. Grants restated.
- **E2, E3:** `enrollment_events_actor_user_id_idx … where actor_user_id is not null` and `enrollments_started_by_idx … where started_by is not null`, each dropped and re-created.

### TypeScript

- **`src/lib/app-url.ts`**: `appUrl(path)` is `server-only`. It trims APP_URL and drops trailing slashes, then joins the path. With no APP_URL it throws `Error("APP_URL_MISSING")`.
- **`src/lib/actions/connections.ts`** (`"use server"`):
  - Common to every action:
    - zod validation in `begin`;
    - the actor from the session;
    - `requireClientAdmin` first for owner-only actions, so staff get CR007's ADMIN_ONLY text;
    - `dbFailure` for database errors.
  - `createWebhookEndpoint({ client_id, direction, name, url?, preset?, lead_source?, field_list? })` returns `{ id, address, secret }`.
    - The address is `appUrl("/api/hooks/in/<public_id>")`. APP_URL is checked **before** the RPC, so nothing is made without an address.
    - Outbound URLs must be https, on the standard port, at most 2,048 characters.
    - `field_list` must come from `WEBHOOK_FIELDS`.
    - The preset must be a known one.
  - `rotateWebhookSecret({ id })` returns `{ secret }`.
  - `saveWebhookMapping({ id, name?, mapping, id_path?, auth_mode?, header_name?, payload_key_path?, lead_source? })`:
    - The mapping is checked with `mappingSchema`.
    - A header-key mode needs a header, and a payload-key mode needs a path.
    - It works on inbound endpoints only.
  - `updateWebhookEndpoint({ id, name?, enabled?, url?, field_list? })`: an inbound endpoint takes no URL or values.
  - `deleteWebhookEndpoint({ id })`.
  - `saveSendingRules(...)`, with the brief's input:
    - "You can make the window shorter, not longer." on the field that widens the window, before any database call;
    - "You can lower this limit, not raise it." on the limits;
    - the end must come after the start, and Sundays must start before the end;
    - held workflow ids must belong to the client;
    - it writes `holds: { all, workflows }`.
  - `setClientPause({ client_id, paused, reason? })`: a reason of 1–200 characters is needed to pause; resuming writes `paused_reason = null`.
  - `saveMessageLinks({ client_id, booking_url, review_url })`: an addition, for carry 2. Nothing edited these links before.
  - `saveClosedDay(...)`:
    - an empty To means one day;
    - "End on or after the first day";
    - a yearly range spans fewer than 366 days, the database's own rule.
  - `deleteClosedDay({ id })`.
  - `saveContactTimezone({ contact_id, timezone })`:
    - any member;
    - the zone must be in `CONTACT_ZONES`, else "Choose a time zone from the list";
    - `""` means not set;
    - a `23514` from the database (a zone its tz list lacks) gets the same words.
  - **Sending settings are written update-then-insert, not as an upsert.** Members have no update right on `client_id`, and PostgREST's upsert sets every column it is sent. A concurrent insert that meets `23505` retries the update once.
- **`src/lib/automation/catalog.ts`**: `type ConnectorCard` and `CONNECTOR_CARDS`, with E1's two cards verbatim.
- **`src/lib/automation/webhooks.ts`** (EN52, EN52b):
  - `mappingSchema`'s consent refuses marketing without `evidence_path`. The message is "Marketing consent needs the field that shows they agreed", at path `consent.evidence_path`.
  - `mapPayload` takes consent only on `/^\s*(true|yes|on|1|checked|agreed?)\s*$/i`. Boolean `true` and the number 1 count. The evidence stored is that answer, trimmed.
  - Marketing with no evidence path (a mapping stored before EN52) gives no row and the warning "Marketing consent not recorded: no field shows it was given".
  - Transactional consent with no path is still recorded, with empty evidence.
  - `EVIDENCE_MAX` and `NOT_GIVEN` are gone.
- **`src/lib/automation/describe.ts`**: `deliveryWords(at, status, zone)` gives "Delivered Oct 9, 9:02 AM (answer 200)", "Failed … (answer 503)", "Failed … (no answer)" for status 0, and "No delivery yet". The time is in the client's zone.
- **`src/lib/time.ts`**:
  - `CONTACT_ZONES` is Intl's zones in `private.is_zone_name`'s shape: no UTC, no Etc/. That is 418 zones in this Node.
  - `NO_CONTACT_ZONE` is "Not set: texts go only 12:00–8:00 PM Eastern". It lives here because exports of a `"use client"` module are client references on the server.
- **`src/lib/audit/labels.ts`** (carry 8):
  - `webhook.created` "Added a webhook", `webhook.updated` "Changed a webhook", `webhook.rotated` "Made a new webhook secret", `webhook.deleted` "Deleted a webhook".
  - Settings nouns `client_closed_days` "a closed day" and `messaging_settings` "the sending rules", for insert, update and delete.
- **`src/lib/actions/workflows.ts`** (in the E1 commit): the test run's branch check passes `p_contact_id`, which closes Task 14's concern 1.

### Pages and components

- **`settings/connections/page.tsx`** (title "Connection settings"), top to bottom:
  - `ConnectionsPanel`: one card per `CONNECTOR_CARDS` entry.
    - The status is "Connected", "Needs reconnecting" or "Not connected". A webhook card is connected when a switched-on endpoint goes that way; any other card follows its `connections` row.
    - Each card shows `does`, then either `outsideWait` or "First: add one under Webhooks below. Nothing outside this app needs to happen."
  - **Webhooks** card (`WebhookEndpoints`).
  - **Sending rules** card.
  - **Workflows for this client** card.
  - **Links in messages** card.
  - Owners and admins (`getClientPowers().admin`) get the forms. Staff get the same settings in words.
  - An outbound endpoint's full URL is sent only to admins, for editing. Everyone sees the host.
- **`src/components/webhook-endpoints.tsx`** (client):
  - One card (a labelled region) per endpoint, showing:
    - Kind: Receives leads / Receives data / Sends data;
    - Address, in a read-only field with a Copy button (labelled "Address of <name>"), or "Sends to <host>";
    - Last delivery;
    - On or off: Task 13's `Switch`, now exported, for admins; the words for staff.
  - Admins also get "Edit <name>":
    - inbound: the name, "These are leads", paths for first name, last name, email, phone and source, text and email consent purpose selects, the consent field, the sender check (header name or payload key path by mode), and the delivery id path;
    - outbound: name, address and values to send.
    - Tags, custom fields and a fixed source already in a mapping are kept.
  - Admins also get "New secret for <name>" and "Delete <name>".
  - "Add inbound webhook" has Name, Sender (presets), and "These are leads (they start “New lead” workflows)", ticked by default, then Create.
  - "Add outbound webhook" has Name, Address, and the values to send as checkboxes with `OPTION_WORDS` labels (Invoice total hidden for status-only clients), then Create.
  - After a create or rotate, a region "Added <name>. …" shows:
    - the Address with a Copy button;
    - the Secret in a read-only field that takes focus, with a Copy button, described by "Copy it now: it will not be shown again.";
    - "I have copied it".
  - The secret lives only in this component's state.
  - One `role="status"` line announces copies and saves.
- **`src/components/sending-rules-form.tsx`** (client):
  - `SendingRulesForm`:
    - fields "Texts start at", "Texts stop at", "On Sundays, texts start at", "Marketing texts per contact a day", "Texts per contact a day, in all";
    - **"Pause all messages for this client (counsel hold)"** (EN29), with "Every text and email waits until you clear this.";
    - "Hold the messages of these workflows", one checkbox per workflow;
    - "Save sending rules".
  - `PauseWorkflowsForm`:
    - Reason, then "Pause all workflows"; then "Workflows are paused for this client: <reason>. Nothing runs until they are resumed." and a single "Resume" button;
    - staff see the state in words.
  - `MessageLinksForm`: Booking link, Review link, "Save links".
- **`src/components/connections-panel.tsx`**: the cards above.
- **`settings/closed-days/page.tsx`** (title "Closed days"):
  - the note "Workflows set to pause on closed days wait; messages wait unless a step says Send anyway.";
  - `ClosedDays` (`src/components/closed-days-form.tsx`):
    - a table of Name, Dates ("Dec 25", or "Dec 24, 2026 to Dec 26, 2026"), and Repeats ("Every year" / "Once");
    - for admins, a Delete button per row and "Add a closed day" with Label, From, To (`type="date"`, "Leave empty for one day") and "Repeat every year", then Save.
- **`src/components/client-sections.tsx`**: "Connections" and "Closed days" right after Sync and Registrations, before the owner/admin bracket (EF21).
- **Contact page and `contact-forms.tsx`**:
  - Details gains "Time zone": the zone, or "Not set: texts go only 12:00–8:00 PM Eastern".
  - "Change time zone" opens `TimezoneForm`: a "Time zone" select with "Not set" and the 418 zones (the list comes from the server, so SSR and hydration agree), the same hint, and "Save time zone".
- **`src/components/workflow-list.tsx` and the workflows page**: the page reads `messaging_settings.paused_reason`. The list shows the region "Paused" with "Workflows are paused for this client: <reason>. Nothing runs until they are resumed."
- **`playwright.config.ts`**: `webServer.env` passes `APP_URL`, so the app shows the same addresses the specs post to, even in a checkout whose `.env.local` has no APP_URL.
- **`.env.example`**: an `APP_URL` line.

### Tests changed or added

| File | Change |
|---|---|
| `supabase/tests/connections_settings.test.sql` | New, 17 |
| `webhook_delivery.test.sql` | 28 → 31. Evidence "ticked" → "checked", and "x" → "yes" in the address test (EN52b would otherwise skip them for the wrong reason). |
| `webhook_endpoints.test.sql` | The no-member-update list no longer names `auth_mode` and `lead_source`. |
| `engine_events.test.sql` | 91 → 95 |
| `segments.test.sql` | Three regprocedure lines now use the 3-argument signature. |
| `tests/unit/actions/connections.test.ts` | New, 10 |
| `tests/unit/app-url.test.ts` | New, 1 |
| `describe.test.ts` | +1 |
| `webhooks.test.ts` | Two consent tests rewritten for EN52 and EN52b |
| `labels.test.ts` | Updated |
| `tests/integration/hooks.test.ts` | Evidence "Yes"; +1 test |
| `tests/e2e/connections.spec.ts` | New, 7 |
| `design.spec.ts:304` | Tabs 8 → 10 |
| `agency-os.spec.ts:143` | Staff tabs 6 → 8. EF21 makes the new tabs visible to staff. The brief did not list this file; it was found by the full e2e run. |

## How each carry was met

| # | Carry | How |
|---|---|---|
| 1 | EN29 | The checkbox reads "Pause all messages for this client (counsel hold)". Its hint says texts and email. e2e checks it and saves it. |
| 2 | Booking and review links | The action checks `^https://\S+$` and ≤ 2,048 (unit test). The SQL checks are tightened the same way (pgTAP: a space, 2,049 characters and http each refused). The links have an editor now (Links in messages). |
| 3 | `lead_source` and `auth_mode` | Column grants plus a create argument for the lead flag. The editor sets `auth_mode`, `header_name`, `payload_key_path` and `id_path`, with validation in zod and in SQL (header_key needs a header). pgTAP: an admin sets them, staff cannot, a header-key endpoint without a header is `23514`. |
| 4 | `mappingSchema` at save | `saveWebhookMapping` parses the mapping with `mappingSchema` before any read or write. Unit tests: a bad mapping and marketing without proof are refused with no write. |
| 5 | EN52, EN52b | Editor (schema refine plus field error), mapping (`mapPayload` positive match; no marketing without a path) and delivery (`webhook_delivery` checks again). Tests: unit (not-given list including "unchecked", "n", "declined", "I agree", 2, `{}`; the given list; no evidence path gives no marketing row), pgTAP (empty and "unchecked" refused; "n" and "declined" refused; " Agreed " counted; transactional with no proof recorded), integration (four refused answers give 0 consents; transactional with no path is recorded). |
| 6 | `updated_at` | Both options: a WHEN trigger, and no optimistic concurrency on endpoints. pgTAP: service-role status writes (401 and 0) leave a back-dated `updated_at` alone; a member's rename moves it. |
| 7 | Status 0 and URL audit | `deliveryWords` turns 0 into "(no answer)" (unit). `webhook.updated` holds `{"changed": ["url"]}` and never the value. pgTAP checks no audit row matches the host, the query or the token. |
| 8 | Audit labels | Four `webhook.*` labels and six settings labels. The pinned test lists every code; the settings-area count is 21 → 27. |
| 9 | The secret | It is returned only by create and rotate, held in client state, and never in props. e2e: after a reload there is no secret field and the page HTML holds no `whsec_`. No log line carries it. |
| 10 | Run-log nit | Both `left` sentences have the requested shape (`e20bd98`). |
| 11 | E1 | Above, with EXPLAIN below. pgTAP: one-contact equals whole-list for every contact of the client × 6 filters; a filter that does not read is `22023` even for a non-matching contact; another client's contact is false. Existing segments (127) and engine_events tests pass. |
| 12 | E2, E3 | Partial indexes; a pgTAP check on both predicates. The FK-coverage test in `schema.test.sql` still passes. |
| Rules | | `migration new`; definers with `search_path=''`; staff refusals give CR007's words; explicit grants. No new table, so no rls, schema or access fixture rows. EN13 is in both headers. |
| a11y | | Labels in words; focus on the first invalid field (`useSubmit`); the secret takes focus in a read-only field, described by the once-only sentence; a status line for results; targets ≥ 24 px; `method="post"` on every form. axe passes at 375 px on both pages, including with the add and edit forms open. |
| Copy | | No AI names on these pages. Provider names appear only in the presets and the Zapier/Make/n8n card text. |

## E1 EXPLAIN, before and after

Setup: this worktree's DB (`supabase_db_AI_CRM_Platform_Engine`, psql in the container). Each run is one rolled-back transaction with a 20,000-contact client, checking the 10,000th contact. Raw output is in my scratchpad.

| Probe | Before | After |
|---|---|---|
| `engine_contact_matches(…, '{"all":[{"field":"email","op":"not_empty"}]}')` | 7.8–25.6 ms; `shared hit=1028–1079, temp read=441 written=883` (the tuplestore spilled to disk) | **0.27 ms; `shared hit=5`**, no temp |
| Same, `tags contains vip` | 10.1–12.3 ms; `shared hit=1074–1125`, temp 441/883 | **0.41 ms; `shared hit=51`** |
| 200 checks in a loop | 1,643–2,180 ms (8.2–10.9 ms each) | **19–42 ms (0.09–0.21 ms each)** |
| The statement the function builds | `Index Scan using contacts_pkey … rows=20000`, `shared hit=2091`, 4.6 ms | `Index Scan using contacts_client_id_id_key, Index Cond: (client_id = … AND id = …)`, `rows=1`, `shared hit=6`, 0.022 ms |

## TDD evidence

- **pgTAP.** I wrote the tests, then ran `npx supabase db reset --version 20261011041628` (before both migrations) and ran the five files:
  - `connections_settings` died at its first create (`webhook_endpoint_create(…, boolean)` does not exist);
  - `webhook_delivery` failed 22–24;
  - `engine_events` failed 84 (the partial-index predicates);
  - `segments` died at the 3-argument regprocedure.
  
  After `migration up` all five passed (313 tests).
- **Unit, red first:**
  - `webhooks.test.ts`: 3 failed;
  - `app-url.test.ts`: module missing;
  - `describe.test.ts`: `deliveryWords` failed;
  - `labels.test.ts`: failed;
  - `connections.test.ts`: written before `connections.ts`; with the module moved aside it fails "Cannot find package '@/lib/actions/connections'".
- **First green:**
  - `connections.test.ts`: 9/10. My yearly-range case was wrong: Jan 1 to Jan 1 of the next year is 365 days, which the database allows. The case now uses Jan 2.
  - e2e: 6/7 on the first run, failing on a strict locator (the contacts list shows "Wendy" twice); 7/7 after.
- **Mutants**, each applied alone, the file run, then restored:
  - TS consent back to a negative list: 2 unit tests fail;
  - no wider-window check on `quiet_end`: 1 fails;
  - no "no evidence path" marketing rule: 1 fails;
  - SQL marketing check absent: pgTAP 22–24 fail (the red run above).

## Counts

Run in this worktree after `npx supabase db reset`, `npm run seed:packs` (13 packs) and `npm run demo:seed`:

| Check | Result |
|---|---|
| `npm run test:db` | 44 files, **2869** tests, PASS. That is 2845 + 24: connections_settings 17, webhook_delivery 3, engine_events 4. |
| `npm test` | 139 files, **3641** passed. That is 3628 + 13: connections 10, app-url 1, describe 1, the pgTAP guard's case for the new file 1. |
| `npm run test:int` | 13 files, **133** passed (132 + 1); then `npm run demo:reset` |
| `npm run gen:types` | Additive: `contacts_in_segment.p_contact_id?`, `webhook_endpoint_create.p_lead_source?` and `p_field_list?`. No further change after the reset. |
| `npm run typecheck` / `npm run lint` | Clean / clean |
| Whole e2e suite (port 3100) | **200 tests: 199 passed, 1 failed** (`agency-os.spec.ts:135`, staff tabs 6 → 8, an expected result of EF21). Fixed, and `agency-os.spec.ts` alone: **6/6**. Included: connections 7/7, design, workflows, settings, clients-contacts, crm-flow, document-link, funding-hq, pipelines-tasks. |
| Afterwards | `npm run demo:reset`: 289 demo events queued (counted). Port 3100 free; no dev server or background process left. |

## Deviations and why

1. **Actions beyond the brief's list:**
   - `updateWebhookEndpoint`: the switch, a rename, an outbound address and values, because the endpoint list needs an enabled switch and editable URLs.
   - `saveMessageLinks`: carry 2 needs an action, and nothing edited these links.
   - `saveWebhookMapping` also takes `name`, `header_name`, `payload_key_path` and `lead_source` (carry 3).
   - `createWebhookEndpoint` also takes `lead_source` and `field_list`.
2. **`webhook_endpoint_create` gains `p_lead_source` and `p_field_list`**, so the once-shown secret is never lost to a failed second write. Auth mode is not a create argument: a new endpoint is `standard` and the editor changes it.
3. **Card status for webhooks** reads endpoints: "Connected" means a switched-on endpoint in that direction. With nothing to wait for, the card says what must happen first.
4. **Closed day "To" may be empty** (one day), so "Christmas yearly" is three fields and Save, as the usability acceptance asks.
5. **Closed days are added and deleted, not edited.** The brief's `saveClosedDay` has no id.
6. **Staff see an outbound endpoint by host only.** Hosts are shown; the full URL (which can hold a secret path) goes to owners and admins in the edit form only.
7. **"Pause all workflows" is a reason field plus a button, not a switch.** "Resume" is one click.
8. **Evidence stored for webhook consent is the positive answer itself** ("Yes", "true"), not a consent sentence: EN52b counts only those words. Existing tests that used "Ticked: …" were updated.
9. **Files beyond the brief's list:** the migrations; pgTAP files (`connections_settings` new, plus webhook_delivery, webhook_endpoints, engine_events, segments); `labels.ts` and its test; `describe.ts` and its test; `webhooks.ts` and its test; `time.ts`; `hooks.test.ts`; `actions/workflows.ts` (E1); `playwright.config.ts`; `.env.example`; `agency-os.spec.ts`.

## Concerns for later tasks

1. **An endpoint's `field_list` is stored but not enforced.** Task 12's `sendWebhook` sends the step's own `fields`, not the endpoint's list. Today the list is the owner's statement of intent; staff-built steps can still tick any `WEBHOOK_FIELDS` value.
   - To make it an owner's allow-list (spec §11: "owners and admins set URLs; explicit field list"), send.ts needs a one-line check, with `WEBHOOK_FIELD_NOT_ALLOWED`.
   - Endpoints made before this task have `{}` and would then send nothing until edited.
   - Needs a ruling.
2. **`contacts_in_segment` is main's function, and its signature changed.**
   - MERGE CHECKLIST item 3 should list it: re-copy it from the newest body. The main checkout's refactor/optimize migrations may touch it too.
   - `segments.test.sql` (main's file) changed three regprocedure lines, a likely trivial merge conflict.
3. **There is no "email sender" choice on the Sending rules card.** EN55's needs text says "Choose an email sender in the sending settings". The brief's card has no such field. Whichever task adds email providers (`setEmailProvider`) should put it on this card.
4. **A sending-settings row made by this page** takes the column defaults (`sms_provider 'twilio'`, `a2p_status 'not_started'`). The gate decides exactly as with no row (A2P or provider block).
5. **Presets with another auth mode (Tasks 45, 47)** make the endpoint `standard`, and the owner changes the mode in the editor. If a preset must start in its own mode, add `p_auth_mode` to create, or set it in the action.
6. **Closed days delete in one click** (audited). Add a confirm step if wanted.
7. **The contact zone list is Node's Intl** (418 zones). A zone the database's tzdata does not know is refused with plain words.
8. **e2e kicks the engine** (the signed POST), which consumes demo events. Run `npm run demo:reset` after e2e, as before.
9. **EN13:** re-stamp `20261011052718_engine_match_one_contact.sql` and `20261011052947_connections_settings.sql` before the merge.

## Fix round 1

Commit: `68dd5ed fix(settings): endpoint field allow-list, consent evidence kept, outbound URL admin-only, safer editors`.
- 22 files, staged by path. The tree is clean afterwards. Not pushed.
- The earlier commits (`e20bd98`, `8aa5ae9`, `d0e0d49`) and their migrations are untouched.
- Rulings applied: EN57, EN58, EN59.

### Changes

New migration: `supabase/migrations/20261011062525_connections_fixes.sql` (made with `npx supabase migration new connections_fixes`). It holds three changes.

**EN59: an outbound URL is a credential.**
- A stored generated column `webhook_endpoints.url_host`, taken from the URL with a regex: the host only, with no user info, port, path or query.
- Table-level select is revoked from authenticated. Select is granted on every column except `url`; the new `url_host` is included.
- New `public.webhook_endpoint_urls(p_client_id) returns table (id, url)`:
  - definer, `search_path=''`;
  - `require_client_admin` first, then aal2;
  - revoked from public and anon, granted to authenticated.
- The page reads `url_host` for everyone. For an owner or admin it calls `webhook_endpoint_urls` to get the full address, used only to fill the edit form.

**Two functions re-created from their newest bodies** (both from `20261011052947_connections_settings.sql`). Grants are restated.
- `private.webhook_endpoint_updated()`: `url_host` is left out of the changed-columns list, because it follows `url`.
- `public.webhook_delivery` (EN58, review M5): any consent with non-empty evidence is checked, transactional too, and marketing consent still needs evidence. The check is `lower(btrim(evidence, E' \t\r\n\f\v'))` against the yes list. The warning now reads "Consent not recorded: the payload did not show it was given".

**TypeScript**
- **EN57, the allow-list:**
  - `send.ts` sends only `fields ∩ endpoint.field_list`. An empty list sends `data: {}`.
  - The executor reads `field_list`.
  - `load.ts` now passes each endpoint's `field_list` to the builder. A ticked value the chosen webhook does not allow reads "<value> (this webhook does not allow it, so it is not sent)".
  - The endpoint editor's help says a step sends the values ticked both here and on the step.
- **EN58, the evidence:**
  - `mapPayload` decides by the yes match.
  - It keeps the value the form sent, redacted and cut to 500 characters. A redaction adds `SENSITIVE_REMOVED`.
  - The redaction moved from `send.ts` to a new `src/lib/automation/redact.ts` (no server imports; `send.ts` imports and re-exports it), so the route's mapping uses the same Task 5 twin.

**Minors**

| Item | Change |
|---|---|
| M1 | `saveWebhookMapping` sends only what was given (`changes()`). A given `auth_mode` clears the other mode's field: standard clears both; header_key clears `payload_key_path`; payload_key clears `header_name`. |
| M2 | The Sending rules form sends `NaN` for an emptied limit, so the action answers "Enter a whole number", never 0. |
| M3 | `mappingSchema.fields` needs a first name, last name, email or phone: "Map at least a first name, last name, email or phone". |
| M4 | The "First: add one under Webhooks below…" sentence shows on the two webhook cards only. Any other card shows its own `outsideWait`, or nothing. |
| M5 | A stored mapping that no longer reads shows "Field mapping: The saved mapping no longer reads (<the schema's message>). Until it is saved again, leads use the usual names and no consent is recorded." It is no longer silently replaced by the preset. `{}` still means the preset. |
| M6 | Focus after something goes away: "I have copied it" and an endpoint delete move focus to the Webhooks heading; a closed-day delete moves it to the Closed days heading. Both headings have `tabIndex=-1`. |
| M7 | Plain words: "This app's web address is not set up yet, so a webhook address cannot be made. Ask whoever runs the app." and "Not available: this app's web address is not set up yet.". The evidence hint now lists "…yes, true, on, 1, checked, agree or agreed". The closed-day label error reads "Enter a label". `MappingForm` hides its general sentence while field errors show. |
| M8 | Tests, listed below. |

### Tests

- **pgTAP**
  - `connections_settings` (17 → 25), EN59:
    - staff `select url` → 42501;
    - staff read `url_host`;
    - staff calling `webhook_endpoint_urls` → CR007;
    - an admin without MFA → 42501;
    - no member selects `url` directly;
    - an admin with MFA reads the URL through the function;
    - M8: an admin's rotate writes `webhook.rotated` and no `webhook.updated` row.
  - `webhook_delivery` (31 → 33), EN58:
    - a raw `"yes\t"` grants;
    - transactional consent with evidence "unchecked" is not recorded;
    - the stored evidence is the value sent (`yes\t`).
  - `webhook_endpoints`: the function-catalog check lists `webhook_endpoint_urls`.
  - `schema.test.sql`: the `webhook_endpoints` grant-matrix branch no longer has `authenticated:SELECT` (select is column-level now).
- **Unit**
  - `connections.test.ts`: M1 (only given fields; clearing the other mode); M3; M2 (`NaN` and 2.5 give "Enter a whole number"); M7's words.
  - `webhooks.test.ts`: EN58 evidence kept as sent (`" on "`, `"yes\t"`, `"Agreed\n"`); M3's schema message; one mapping fixture gained an email.
  - `step.test.ts`: the endpoint stub gained `field_list`.
- **Integration**
  - `hooks-out.test.ts`: endpoints allow every value by default (`p_field_list`). New test: "a step sends only the values its endpoint allows, and an endpoint that allows none sends no values (EN57)".
- **e2e**
  - `connections.spec.ts` (7 → 8). New test, "an owner adds an outbound webhook and makes a new secret for it":
    - focus moves to the heading after "I have copied it";
    - the card shows the host;
    - the owner's edit form shows the full address;
    - a new secret takes focus and differs from the first.
  - Staff see "Sends to hooks.example.com", and the page HTML holds neither the path nor the query.
  - An emptied limit says "Enter a whole number".
  - A closed day is deleted and focus moves to the list's heading.

### Red first

- **pgTAP.** After `npx supabase db reset --version 20261011052947` (before the new migration):
  - `connections_settings` died at `column "url_host" does not exist` (17 of 25 failed);
  - `webhook_delivery` failed 22, 23, 25 and 26;
  - `webhook_endpoints` failed 42;
  - `schema` failed 29.
  
  After `migration up` all passed.
- **Unit.** `connections.test.ts` against the committed `connections.ts` (`d0e0d49`): 3 tests failed (M1, M7 wording, label). The `NaN` case already passed there, because the action refused `NaN`; the fix is in the form, which used to send 0.
- **Mutant.** `send.ts` with the allow-list filter removed: the new EN57 integration test fails. The original was restored.

### Commands and outputs

Run in the worktree after `npx supabase db reset`, `npm run seed:packs` (13 packs) and `npm run demo:seed`:

| Command | Output |
|---|---|
| `npm run test:db` | 44 files, **2879** tests, PASS (2869 + 10) |
| `npm test` | 139 files, **3641** passed (new assertions went into existing tests) |
| `npm run test:int` | 13 files, **134** passed (133 + 1); then `npm run demo:reset` |
| `npm run gen:types` | Additive: `url_host` (Row; `never` on Insert and Update) and `webhook_endpoint_urls` |
| `npm run typecheck` / `npm run lint` | Clean / clean |
| `npx playwright test` connections, design, agency-os, workflows (port 3100) | **69 passed** (connections 8) |
| Afterwards | `npm run demo:reset`: 289 events queued (counted). Port 3100 free; no background process. |

### Notes

1. **EN59 changes members' table-level select to column-level select.** A member's `select *` on `webhook_endpoints` is now refused. No app code does one: the builder reads `id, name, direction, field_list`, and the page names its columns. A later column added to the table needs its own `grant select (…)` line, or members cannot read it.
2. **EN57 applies to every outbound endpoint.** One made before this round with an empty list sends `data: {}` until its owner ticks values in its editor. The local seeds have none. The step editor marks the values the chosen webhook does not allow.
3. **`url_host` is a generated column, so it appears on the Row type.** It is `never` on Insert and Update. It is not part of the edit audit's column names.
4. **EN13:** re-stamp `20261011062525_connections_fixes.sql` before the merge, like the other two.

## Fix round 2

Commit: `58c7487 fix(settings): mapping errors shown, whitespace rule shared, staff see the domain only`.
- 8 files, staged by path. The tree is clean afterwards. Not pushed.
- Earlier commits and migrations are untouched.
- Ruling applied: EN60.

### Changes

1. **The mapping's group error is shown (Important).**
   - In `MappingForm` (`src/components/webhook-endpoints.tsx`), the "Where each value is" fieldset now shows `fieldErrors["mapping.fields"]` ("Map at least a first name, last name, email or phone") in a `FormError` inside the fieldset.
   - The fieldset's `aria-describedby` points to it.
   - Each path field (First name, Last name, Email, Phone, Source) gets `errorId` pointing to it while it shows. That marks the fields `aria-invalid`, so `useSubmit` moves focus to First name.
2. **One whitespace rule.** `GIVEN` in `src/lib/automation/webhooks.ts` is now `/^[ \t\r\n\f\v]*(true|yes|on|1|checked|agreed?)[ \t\r\n\f\v]*$/i`. That is exactly what the SQL `btrim(…, E' \t\r\n\f\v')` trims, so a no-break space or an em space around "yes" reads as no in both places.
3. **EN60: members see the registrable domain only.**
   - New migration `supabase/migrations/20261011064609_connections_domain.sql` (made with `npx supabase migration new connections_domain`).
   - `url_host` is dropped, and its column grant with it.
   - `url_domain` replaces it: a stored generated column holding the host's last two labels (`abc123.m.pipedream.net` → `pipedream.net`, `hooks.zapier.com` → `zapier.com`). It ignores user info and a port.
   - A one-label host or a bracketed IP literal shows the host itself (`localhost`, `[::1]`). Probed in the engine DB.
   - It has its own `grant select (url_domain)` to authenticated.
   - `private.webhook_endpoint_updated` is re-created from its newest body (`20261011062525`), with `url_domain` instead of `url_host` among the columns left out.
   - The page shows "Sends to <domain>" on every card. Owners and admins still get the full URL through `webhook_endpoint_urls`, in the edit form only.

### Tests

- **pgTAP** `connections_settings.test.sql` (25 → 26):
  - staff read `url_domain` `example.net` for `https://evil.example.net/steal?token=s3cret`;
  - a token in the host name: `https://abc123.m.pipedream.net/hook` gives `pipedream.net`.
- **Unit** `webhooks.test.ts`: `" yes"` and `"yes "` are in the not-given list.
- **e2e** `connections.spec.ts`:
  - "the secret is not shown again after a reload" now also empties every path in "Edit Website form" and saves. The "Where each value is" group shows the message, First name has focus, and after a reload the saved mapping is unchanged.
  - The owner's and the staff member's Zapier card read "Sends to example.com".
  - The staff page HTML holds neither `hooks.example.com`, the path nor the query.

### Red first

- **pgTAP.** After `npx supabase db reset --version 20261011062525`, `connections_settings` died with `column "url_domain" does not exist`.
- **Unit.** `webhooks.test.ts` against the `68dd5ed` `webhooks.ts`: the consent test failed on the no-break space.
- **e2e.** With the `68dd5ed` `webhook-endpoints.tsx`, "the secret is not shown again after a reload" failed: no message showed. The file was restored and the spec run again.

### Commands and outputs

Run in the worktree after `npx supabase db reset`, `npm run seed:packs` (13 packs) and `npm run demo:seed`:

| Command | Output |
|---|---|
| `npm run test:db` | 44 files, **2880** tests, PASS |
| `npm test` | 139 files, **3641** passed |
| `npm run gen:types` | `url_host` replaced by `url_domain` |
| `npm run typecheck` / `npm run lint` | Clean / clean |
| `npx playwright test tests/e2e/connections.spec.ts` (port 3100) | **8 passed** |
| Afterwards | `npm run demo:reset`: 289 events queued. Port 3100 free; nothing left running. |

### Notes

1. **The last-two-labels rule can over- or under-cut.**
   - A domain under a two-part suffix (`hooks.example.co.uk`) shows `co.uk`. This errs toward showing less, and the owner sees the full URL.
   - An IP address shows its last two octets.
2. **EN13:** re-stamp `20261011064609_connections_domain.sql` with the other engine migrations before the merge.

## Fix round 3

Commit: `b035574 fix(settings): a trailing dot never shows staff the full host`.
- 4 files, staged by path. The tree is clean afterwards. Not pushed.
- `20261011064609_connections_domain.sql` is untouched.

### The problem it fixes

EN60 failed open. In round 2, `url_domain` showed the whole host whenever its domain pattern did not match. A host with a trailing dot (`https://tok3n.m.pipedream.net./hook`) did not match, so staff saw `tok3n.m.pipedream.net.`, token included.

### Changes

**New migration** `supabase/migrations/20261011065418_connections_domain_dot.sql` (made with `npx supabase migration new connections_domain_dot`):
- `url_domain` is dropped and re-added, because `SET EXPRESSION` exists only in PostgreSQL 17.
- The domain pattern now accepts a trailing dot: `([^/?#:@.]+\.[^/?#:@.]+)\.?(?=[:/?#]|$)`.
- The whole host is shown only for:
  - a bracketed IP literal (`[::1]`), matched by its own branch;
  - a single-label host (`localhost`, with or without a trailing dot).
- Anything else the patterns cannot read gives null, so it fails closed. The card then shows "Sends to —".
- `grant select (url_domain)` is restated.
- The column name is unchanged, so two things need no change:
  - the edit audit's list of columns it leaves out (`private.webhook_endpoint_updated`);
  - `webhook_endpoint_urls`.

**`src/lib/actions/connections.ts`:** `httpsAddress` now runs a `superRefine`.
- An address that is not https on the standard port keeps its message.
- An address whose host ends in a dot gets "Remove the dot at the end of the address."
- This covers both `createWebhookEndpoint` and `updateWebhookEndpoint`.

### Tests

- **pgTAP** `connections_settings.test.sql` (26 → 27). Seven probe rows written as the superuser and rolled back:

  | Address | `url_domain` |
  |---|---|
  | `https://tok3n.m.pipedream.net./hook` | `pipedream.net` |
  | `https://user:pw@tok.example.net.:443/x?y=1` | `example.net` |
  | `https://localhost/x` | `localhost` |
  | `https://localhost./x` | `localhost` |
  | `https://[::1]/x` | `[::1]` |
  | `https://10.0.0.1/x` | `0.1`, as before |
  | `https://a..b/x` | null |

- **Unit** `connections.test.ts`: create refuses two trailing-dot addresses, and update refuses one, each with the new message on `url`.

### Red first

- **pgTAP.** The new test against round 2's column, before the reset. Have `{tok3n.m.pipedream.net., tok.example.net., localhost, localhost., [::1], 0.1, a..b}`, want `{pipedream.net, example.net, localhost, localhost, [::1], 0.1, none}`.
- **Unit.** Against the `58c7487` `connections.ts`, the refusal test failed (the trailing dot was taken).

### Commands and outputs

Run in the worktree after `npx supabase db reset`, `npm run seed:packs` (13 packs) and `npm run demo:seed`:

| Command | Output |
|---|---|
| `npm run test:db` | 44 files, **2881** tests, PASS |
| `npm test` | 139 files, **3641** passed |
| `npm run gen:types` | No change |
| `npm run typecheck` / `npm run lint` | Clean / clean |
| `npx playwright test tests/e2e/connections.spec.ts` (port 3100) | **8 passed** |
| Afterwards | `npm run demo:reset`: 289 events queued. Port 3100 free; nothing left running. |

### Notes

- **One slip on the way, fixed before any test counted.** `npx supabase migration up` first applied the migration while its file was still empty: my first write to the file had failed. The full `db reset` that followed applied the real file. Every number above comes from after that reset.
- **EN13:** re-stamp `20261011065418_connections_domain_dot.sql` with the other engine migrations before the merge.
