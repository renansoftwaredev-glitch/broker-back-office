# Core CRM + Industry Pack Engine — Design

Date: 2026-10-07
Status: draft, awaiting owner review
Sub-project: 1 of the AI CRM Platform

## 1. Purpose and context

The agency is building one universal AI CRM platform that replaces GoHighLevel (GHL) and is sold to US small and medium businesses in any industry. This spec covers the first sub-project only: the core CRM and the engine that applies an industry pack to a client account.

What the owner asked for:
- Replace GHL with our own CRM.
- Push data from our CRM into a client's own GHL sub-account. Per client, choose either contacts only or a full setup (contacts, pipelines, opportunities, tasks, notes).
- Work for any business, with a separate, organized setup per industry.
- Only the agency team logs in for now. Client logins come later.
- Stack: Next.js + Supabase + Vercel.

Agreed build order for the platform:
1. Core CRM + industry pack engine (this spec)
2. Business Breakdown & Proposal Generator
3. Conversations inbox + AI receptionist and instant text-back
4. Then campaigns, reporting, website and forms, booking, billing, vendor integrations

Wave 1 industries: HVAC, plumbing, law firms, roofing.

Research behind this spec: `reports/Industry packs for universal CRM.md` and `docs/research/`.

## 2. Success criteria

1. Agency staff can create a client, pick an industry pack, and get a working CRM (pipelines, fields, tags, segments) in under 2 minutes.
2. Any business can be onboarded on day one: each of the 6 archetype base packs works on its own, without an industry overlay.
3. Contacts can be imported from a client's GHL sub-account or from any CSV file. 10,000 contacts import without manual steps.
4. A client's data can be exported to their GHL sub-account in "contacts only" or "full" mode. Running the same export twice updates records and creates no duplicates.
5. Automated tests prove that a user with no access to a client sees none of that client's data.

## 3. Out of scope

Messaging (SMS, email, chat), AI agents, forms, booking, billing, dashboards, client logins, custom objects (pets, vehicles, properties), HIPAA healthcare cell, OAuth two-way GHL sync, pack editing in the UI. Each comes in a later sub-project.

## 4. Architecture

- One Next.js (App Router, TypeScript) app on Vercel. One repo.
- Supabase: Postgres database, Auth (logins), Vault (secrets), Cron (scheduled jobs).
- Server-side code (server actions and route handlers) does all writes. The browser never receives the Supabase service-role key or any GHL token.
- The code reads all project settings from environment variables, so a second copy of the app can later run on separate HIPAA infrastructure without code changes.

### Tenancy and access

- Hierarchy: agency → client (a business) → location.
- Every business table carries `client_id`. Rows that belong to one location also carry `location_id`.
- `agency_members` gives each team member a role (owner, admin, staff) and access to all clients of that agency.
- Row-level security (RLS) is enabled on every table. Policies call one helper, `private.has_client_access(client_id)`, wrapped in `(select ...)` so it runs once per query. The helper lives in a non-exposed `private` schema, checks `auth.uid()` inside its body, and has `EXECUTE` revoked from public roles.
- Authorization never reads `user_metadata`.
- Client logins later: add a `client_members` table and extend the helper. This is an additive change with no change to existing data.
- All team members must use multi-factor authentication (Supabase TOTP), because every team login can see every client's data.

### Background jobs

- GHL exports and imports run as rows in `sync_jobs`.
- Supabase Cron calls a protected worker route every minute. The route requires a shared secret.
- Each run processes one batch per active job, saves its position (`cursor`), and stops well before the function time limit. The next run continues from the cursor.
- The worker uses the service role, which bypasses RLS. Every worker query must filter by the job's `client_id`. A test covers this.

## 5. Data model

Conventions:
- Primary keys are `bigint generated always as identity`.
- Money is stored as integer cents. Phone numbers are stored in E.164 format (+15551234567). Times are `timestamptz`.
- Every table has `created_at` and `updated_at`, and `updated_at` is maintained by a trigger.
- Every foreign key column is indexed. Every table has an index that starts with `client_id`.
- Cross-tenant safety: child rows reference parents with composite foreign keys on `(client_id, id)`. For example, `opportunities (client_id, contact_id)` references `contacts (client_id, id)`. The database therefore rejects linking one client's deal to another client's contact, even if application code has a bug.

| Table | Purpose and key columns |
|---|---|
| `agencies` | One row per agency. Only one agency exists now. |
| `agency_members` | `agency_id`, `user_id`, `role` (owner, admin, staff) |
| `clients` | `agency_id`, `name`, `pack_key`, `pack_version`, `timezone`, `status` |
| `locations` | `client_id`, `name`, `address`, `phone`, `timezone` |
| `contacts` | `client_id`, `location_id`, `first_name`, `last_name`, `email`, `phone`, `source`, `owner_user_id`, `company_id`, `tags text[]`, `custom jsonb` |
| `companies` | `client_id`, `name`, `domain`, `custom jsonb` (used by B2B packs) |
| `field_definitions` | `client_id`, `object` (contact, company, opportunity), `key`, `label`, `type` (text, number, money, date, boolean, dropdown, multi-select, phone, email, url), `options jsonb`, `required`, `position`. Unique on `(client_id, object, key)`. |
| `pipelines` | `client_id`, `key`, `name`, `position` |
| `pipeline_stages` | `pipeline_id`, `client_id`, `key`, `name`, `position`, `kind` (open, won, lost) |
| `opportunities` | `client_id`, `location_id`, `pipeline_id`, `stage_id`, `contact_id`, `company_id`, `name`, `value_cents`, `status`, `owner_user_id`, `custom jsonb`, `closed_at`. A composite foreign key ensures the stage belongs to the pipeline. |
| `tasks` | `client_id`, `contact_id`, `opportunity_id`, `title`, `due_at`, `assignee_user_id`, `done_at` |
| `activities` | `client_id`, `contact_id`, `opportunity_id`, `type` (note, call, sms, email, stage_change, import, system), `body jsonb`, `actor_user_id`. Notes are activities of type `note`. Indexed on `(client_id, contact_id, created_at desc)`. |
| `consents` | `client_id`, `contact_id`, `channel` (sms, email, voice), `purpose` (marketing, transactional), `status` (granted, revoked), `source`, `captured_at`, `evidence`. History is kept: each change is a new row. |
| `segments` | `client_id`, `name`, `filter jsonb` (saved contact filters) |
| `packs` | `key`, `version`, `archetype`, `name`, `definition jsonb`, `published_at`. Unique on `(key, version)`. Global, readable by agency members. |
| `ghl_connections` | `client_id`, `ghl_location_id`, `auth_type` (`pit` now; `oauth` later), `vault_secret_id`, `status`, `last_checked_at` |
| `sync_jobs` | `client_id`, `direction` (export, import), `mode` (contacts_only, full), `status` (queued, running, done, failed, cancelled), `cursor jsonb`, `counts jsonb`, `error`, `created_by`, `started_at`, `finished_at` |
| `sync_errors` | `job_id`, `client_id`, `record_type`, `record_id`, `message`. One row per failed record. |
| `sync_map` | `client_id`, `record_type`, `local_id`, `ghl_id`. Unique on `(client_id, record_type, local_id)` and on `(client_id, record_type, ghl_id)`. |

Rules:
- Custom field values in `custom jsonb` are validated against `field_definitions` in server code (zod) on every write. A GIN index supports filtering on them.
- Bounds (C576): text and url values take up to 5000 characters and email up to 254, counted in code points; the database refuses any new custom string past 5000 (CF001). A text field whose key is `zip`, ends in `_zip` or `_zip_code` (`zipcode` too) takes US ZIP codes only: 5 digits or ZIP+4. An edit re-checks only the values it changes. Imports keep the row: long text is cut to the bound, a ZIP missing its leading zeros (or a 9-digit one) is mended, and a value that still does not fit is left out with a warning.
- Contacts are not unique on email or phone, because family members can share a phone number. Imports deduplicate by email first, then by phone, within one client.
- Deleting a contact deletes its tasks, activities and consents, and unlinks its opportunities. The unlink uses `on delete set null (contact_id)` (Postgres 15+), so the composite key nulls only `contact_id` and keeps `client_id`. Hard deletes are used so privacy deletion requests can be honored.
- A contact can be texted, emailed or called for a purpose only when its latest consent row for that channel and purpose is `granted`. Sub-project 1 only stores consents; sub-project 3 enforces them when sending.

## 6. Industry pack engine

### Pack definition

A pack is a JSON document validated by one zod schema (`packSchema`). Version 1 contains:
- `key`, `version`, `name`, `archetype`
- `pipelines`: each with `key`, `name` and ordered `stages` (`key`, `name`, `kind`)
- `fields`: field definitions per object
- `tags`: suggested tags
- `segments`: saved filters (for example "Unsold estimates older than 7 days")
- `compliance_flags`: for example `tcpa_outbound_consent`, `roofing_deductible_rebate_ban`, `aba_rule_7_3`
- `extensions`: free-form JSON for later sub-projects (AI scripts, KPIs, ROI inputs, forms, module list). The core CRM stores it and does not read it.

### Authoring

- Packs are JSON files in the repo: `packs/base/<archetype>.json` (6 files) and `packs/overlays/<industry>.json`.
- An overlay names its base archetype. Merging adds the overlay's fields, tags, segments and flags to the base. An overlay pipeline with the same `key` as a base pipeline replaces that pipeline.
- A seed script validates every pack and writes it into the `packs` table. Changing a pack requires a version bump. The script refuses to overwrite a published version.
- Wave 1 content: 6 archetype base packs (usable alone for any business) and 4 overlays (HVAC, plumbing, roofing, law firm), written from `docs/research/industries/`.

### Applying a pack to a client

- Applying a pack runs in one database transaction. It creates the pipelines, stages, field definitions and segments, and records `pack_key` and `pack_version` on the client.
- The copy belongs to the client. Later edits to the client's setup never change the pack.
- Re-applying a newer version only adds items whose `key` is missing. It never deletes or renames anything the client already has.

## 7. GHL sync

### Connecting

- Version 1 uses Private Integration Tokens (PIT). The client creates a token in their own GHL sub-account and gives it to the agency, which pastes it into the client's settings.
- On save, the server checks the token by reading the GHL location. If valid, the token is stored in Supabase Vault, and only the secret's ID is kept in `ghl_connections`.
- OAuth marketplace install is deferred. It is needed only for webhooks and two-way sync.

### Export

- Contacts-only mode: create missing custom fields in GHL, then upsert contacts with their tags.
- Full mode, in this order: custom fields, pipelines and stages, contacts, opportunities, tasks, notes.
- Pipelines: create them through the GHL pipelines API (added in 2026; confirm its behavior during the build). If a pipeline with the same name already exists in GHL, map to it instead of creating it. Fallback if the API fails: the client loads a GHL snapshot share link, and our export then maps to the snapshot's pipelines by name.
- Every created or matched GHL record is saved in `sync_map`. A re-run updates the mapped records instead of creating new ones.
- The export never deletes anything in GHL. Updating a GHL pipeline replaces its entire stage list, and deleting a GHL pipeline deletes its opportunities, so the export only creates pipelines and never updates or deletes them.

### Import

- From GHL: page through contacts, custom fields, pipelines, opportunities, tasks and notes. GHL "do not disturb" flags become `consents` rows with status `revoked`.
- GHL conversation history and workflows cannot be imported. The import screen says so.
- From CSV: upload a file, map columns to fields, preview the first 20 rows, then import. This covers any business coming from a system without an API.

### Limits and failures

- Each client's job is throttled to 80 requests per 10 seconds, below GHL's limit of 100, and checked against GHL's daily cap of 200,000.
- An HTTP 429 response pauses the job and honors `Retry-After`. Other errors on network calls are retried 3 times with backoff.
- A record that still fails is written to `sync_errors` and the job continues. The job ends as `done` with an error count, or `failed` if the token is rejected.
- Known GHL issues from the research (some fields such as gender and additional emails are silently dropped) are listed on the export screen.

## 8. Screens (agency team only)

- Login with email and password plus TOTP multi-factor authentication.
- Clients list, and a "new client" form: name, time zone, first location, pack.
- Client workspace:
  - Contacts: table with search, filters, saved segments, CSV import.
  - Contact detail: fields, timeline (activities), tasks, opportunities, consents.
  - Pipelines: board view with drag between stages, plus a list view.
  - Opportunity detail.
  - Tasks: "my tasks" across clients, with filter by client.
  - Settings: locations, fields, pipelines, tags, GHL connection, sync jobs with progress and per-record errors.
- Packs: read-only list and detail view of every pack and version.

UI: Tailwind CSS and shadcn/ui components. Keyboard accessible, WCAG 2.2 AA contrast.

## 9. Error handling

- Every server action validates input with zod and returns a typed error the screen can show in plain language.
- Imports write in batches inside transactions, so a failure never leaves a half-written batch.
- Sync jobs keep their cursor, so a crash or deploy resumes where it stopped.
- Unexpected server errors are logged with the job or request ID. Secrets and contact data are never written to logs.

## 10. Testing

- Database tests (run with `supabase test db`):
  - A user with no access to a client sees no rows in any table.
  - Composite foreign keys reject cross-client links.
  - Update policies include `WITH CHECK`, so a row cannot be moved to another client.
- Unit tests (Vitest):
  - Pack schema validation and base + overlay merging.
  - Applying a pack, and re-applying a newer version adds only missing items.
  - Custom field validation.
  - GHL client against recorded responses, including 429 handling, retries and `sync_map` reuse.
  - The worker scopes every query by `client_id`.
- One end-to-end test (Playwright): log in, create a client with the HVAC pack, add a contact, move an opportunity to another stage, run a contacts-only export against a mocked GHL.
- One manual check against a real GHL test sub-account before the first client export.

## 11. Open items to confirm during the build

- Exact behavior of the 2026 GHL pipelines API (request version header, error responses).
- Supabase plan needed for production. Cron, Vault and MFA exist on all plans; confirm limits.
- Vercel function time limit on the chosen plan, to size the worker's batch.
