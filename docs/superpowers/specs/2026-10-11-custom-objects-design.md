# Custom objects (record types): design

Date: 2026-10-11. Status: draft for Renan's approval. Documents only: no code and no migration until he approves. Owner: sub-project #4 (ROADMAP); engine plan Task 67.

Short names: **GP** `docs/product/GHL-PARITY.md` (rows C1–C5); **CCS** `docs/research/ghl/core-crm-settings.md` §4; **EN** the engine spec `docs/superpowers/specs/2026-10-09-automation-engine-design.md`; **EP** its plan `docs/superpowers/plans/2026-10-09-automation-engine.md` (Global Constraints); **PE** the plans and entitlements spec `docs/superpowers/specs/2026-10-10-plans-entitlements-design.md`; **CW** `docs/product/CLIENT-WORKFLOWS.md`; **T n** engine plan Task n and its report in the SDD ledger; **EN n / EF n** rulings and preflight findings in that ledger. `HC <id>` is `https://help.gohighlevel.com/support/solutions/articles/<id>`; `ideas: custom-objects` is `https://ideas.gohighlevel.com/custom-objects`. Basis tags (V, S) as in GP §1. **[A]** marks an assumption: a default Renan can change.

Words used below. An **object** (shown in the app as a **record type**) is a kind of thing a business tracks besides people, companies and deals: Equipment, Property, Insurance claim, Matter. A **record** is one of them ("Carrier furnace, basement"). A **link** joins two records under a **link label** ("Owner" and "Equipment").

## 1. Why

- A pack can hang fields only on contacts, companies and deals (`fieldSchema.object` in `src/lib/packs/schema.ts`; the `field_definitions.object` check in `supabase/migrations/20261007210134_core_schema.sql`). So HVAC keeps one set of equipment fields per contact (`equipment_type`, `equipment_install_year`, `warranty_expiry_date` in `packs/overlays/hvac.json`): a home with a furnace and a heat pump cannot be recorded. Roofing keeps the insurance claim on the deal and law keeps the matter on the intake deal (`roofing.json`, `law-firm.json`), so a second claim on one property, or one matter with several parties, has no place.
- Three client workflows wait on this: CW-2.8 (roofing supplement tracker), CW-2.11 (document request and chase) and CW-2.12 (referral-partner cadence) (EN §2, "Out"). The research names more: a vehicle object for auto repair, a pet object for vets, a policy object for insurance (`docs/research/pain-points/README.md`, roadmap notes).
- GoHighLevel has custom objects in all plans (CCS §4: "included in all plans since October 2025", HC 155000006631; V). Renan's rules: work the same as GHL or better, and stay easy to use (GP §1). GP rows C1–C5 are TAKE (new) and say custom objects "need their own spec" (GP §1 sub-project key; §4 approval list, #4). This is that spec.

## 2. Scope

In: record types with their own fields, list, filters, import and export (C1); link labels and links (C2); record triggers, record actions and a record date wait in the engine (C3); record types shipped in the HVAC, roofing and law packs with their workflows (C4); formula and auto-number fields, marked Later (C5).

Out, named so nobody assumes them: a public API (EN §2 keeps it out; webhooks cover Zapier, Make and n8n); per-record-type permissions (a C5 request; open question 3); records in the GHL import and export (open question 4); campaigns and bulk messages to records (#5); a trash for records (it follows the contacts trash of the parity pack, 1a, when that lands [A]).

## 3. GoHighLevel's behaviour, row by row

As GP gives it, with its sources. These are facts to test against, not copy for Trifecta's screens.

- **C1 Objects.** Custom objects (properties, equipment, policies) with a name, a primary field and an icon; 10 per location, 300,000 records each, up to 10 unique fields; only admins edit; deleting an object deletes its records; not usable in calendars, payments, messaging or campaigns (HC 155000003897, HC 155000006631, HC 155000006668; V). CCS §4 adds, from the same pages: singular and plural names; the internal name and the primary field cannot change after creation; unique fields are text, number or phone; a CSV row with a duplicate value fails and the import goes on.
- **C2 Associations.** One-to-one, one-to-many and many-to-many links between contacts, deals, companies and objects, with up to 10 labels per pair and 1,000 links per side (HC 155000004033, HC 155000005346; V). CCS §4 adds: labels are single or paired; a deleted record loses its links; renaming a label keeps them. The article calls import and API support "coming soon" (V), while a newer article title says records import with their associations (HC 155000008994; S, title only).
- **C3 Workflows.** Object triggers (created, changed) and actions (create, update, clear, note, webhook, AI) (HC 155000004389; V).
- **C4 Templates.** One-click object structures (Real Estate, Insurance, Home Services and others); the Home Services contents are not published (HC 155000007819; V). CCS §4: no sample data.
- **C5 Requests.** Formula fields (142 votes, In Progress), permissions per object (25 votes, Planned), an auto-number field (ideas: custom-objects; V; GP's snapshot of 2026-10-08/09).

## 4. Data model

### 4.1 The choice

| Option | How | For | Against |
|---|---|---|---|
| **A. One generic set of tables (chosen)** | `object_types`, `object_records` (a `name` column plus the `custom jsonb` pattern contacts use), `link_labels`, `object_links`; record fields live in the existing `field_definitions` | The pattern contacts, companies and deals already use, so field validation (`validateCustom`), the field editor, `set_field`, the CR020 guard and `audit_settings` are reused; a new record type is rows, not DDL; RLS, the pgTAP guards and the generated types are written once | Field values are untyped in SQL (checked by the app and by triggers, as contact fields are today); unique fields need a side table; a filter on one custom field scans that type's records unless an index is added (§13) |
| B. A table per object | A definer runs `create table` when an owner adds a type | Real columns, native types, constraints and indexes | DDL from a user action (a definer allowed to create tables is a large attack surface); breaks "migrations are made with `supabase migration new`" (EN §10); every new table fails the schema, RLS and access guards until it has fixtures (EP Global Constraints); `database.types.ts` cannot know the tables; the API's schema cache reloads on each change; tables multiply with clients × types |
| C. Fixed tables per pack (equipment, properties, claims, matters) | Ordinary migrations | Typed and fast | Owners cannot define their own type, so C1's Same test fails |

Option A. Its cost, untyped values, is the one the app already carries for contact fields, and nothing in C1–C5 needs a table per type.

### 4.2 Tables

Every client table follows EP's Global Constraints: `client_id` with cascade, `unique (client_id, id)`, composite `(client_id, x_id)` foreign keys so nothing links across clients, `created_at` and `updated_at` with `set_updated_at`, and an index under every foreign key (EF28).

| Table | Key columns | Notes |
|---|---|---|
| `object_types` | key (`^[a-z][a-z0-9_]{0,39}$` [A], unique per client), singular, plural, icon (a name from the app's icon set), name_label (what the record's name is called: "Serial number", "Address", "Matter name"), name_unique (boolean), contact_label_id (nullable, §7.4), position | Settings table. The key is fixed once made (GHL fixes its internal name too, CCS §4); everything else can change, including the name's label, which GHL fixes. |
| `object_records` | object_type_id, name (text, not empty), owner_user_id, custom (jsonb object, default `{}`), created_by | Members' data, like contacts. |
| `field_definitions` (existing) | `object` check gains `'record'`; new nullable `object_type_id`, set exactly when `object = 'record'`; new `unique_value` (boolean; record fields of type text, number, phone or email only); the unique key becomes `(client_id, object, object_type_id, key)` with `nulls not distinct` (the vault table's precedent, `20261009144235_vault.sql`) | One field editor and one validator for every kind of record. |
| `private.object_unique_values` | object_type_id, field_key, value_key (normalised: trimmed lower-case text and email, E.164 phone, canonical number), record_id; primary key `(object_type_id, field_key, value_key)` | Kept by a definer trigger on `object_records`, also for `name` when `name_unique`. A duplicate raises `OB001` [A code], shown as "Another <type> already has this <field>." No API role reaches it. |
| `link_labels` | key; a_kind and b_kind (`contact`, `company`, `opportunity` or `record`) with a_object_type_id and b_object_type_id when the kind is `record`; a_name ("Owner"), b_name ("Equipment"); a_many, b_many (booleans) | Settings table. a_many and b_many give one-to-one, one-to-many and many-to-many. A label may join a type to itself [A]. |
| `object_links` | label_id; exactly one of a_contact_id, a_company_id, a_opportunity_id, a_record_id, and exactly one of the four b_ columns (`num_nonnulls(...) = 1` checks); a_single, b_single (copied from the label by trigger) | Composite foreign keys with `on delete cascade`, so a deleted contact, company, deal or record loses its links (as in GHL, CCS §4). `unique nulls not distinct` over the label and both sides stops a duplicate link. Partial unique indexes on (label, b side) `where a_single` and on (label, a side) `where b_single` enforce one-to-one and one-to-many inside the database, with no race. |
| `activities`, `tasks` (existing) | new nullable `record_id`, composite foreign key to `object_records` (cascade for activities; `set null` for tasks, as for deals) | Notes and tasks on a record page. A task made in a record workflow links to the record and to its contact. |
| `segments` (existing) | new nullable `object_type_id` | A saved record view, in the same table and grammar as contact lists (§7.5). |
| `appointments`, `invoices` (engine T22 and T24) | new nullable `record_id`, once both tables exist | C1's Better (§7.6). |

A label's sides and its a_many and b_many cannot change once it has links [A]; its names can (GHL keeps links on a rename, CCS §4).

**Deleting a record type.** Owners and admins only, through a definer that asks for the type's plural name typed back. It refuses with `OB002` [A code] while any workflow's draft or published version names the type (§7), then deletes the type's records, links, fields, labels and views in one transaction and writes one audit row with the counts. GHL also deletes the records with the object (C1); Trifecta never does it under a workflow that uses them.

## 5. Security, grants and audit

- **RLS by client.** Every new public table selects with `client_id = any (array(select private.accessible_client_ids()))` (R8): owners and admins reach every client of their agency, staff only the clients they are assigned to, and only after MFA, which the helper checks (`20261009064258_client_assignments.sql`). Writes:
  - Settings (`object_types`, `link_labels`, record fields in `field_definitions`): insert, update and delete on `private.admin_client_ids()`, the rule fields, pipelines and stages follow today (the same migration). GHL lets only admins edit objects (C1).
  - Data (`object_records`, `object_links`): insert, update and delete on `accessible_client_ids()`, as for contacts. GP C1 says GHL's other users are read-only; the article does not say whether that covers records or only the object's setup [A]. Trifecta lets every member who reaches the client edit records, as with contacts.
- **Grants**, explicit and starting closed (rulings 6, 7, 11): `object_types`, `link_labels`, `object_records`: select, insert, update, delete to `authenticated` (RLS narrows them), all to `service_role`; `object_links`: select, insert, delete (a link is removed and added, never edited), so it gets its own line in `schema.test.sql`'s grant matrix (EF11); `private.object_unique_values`: nothing for any API role.
- **Definers** (`object_type_delete`, `import_records`, `records_in_view`, the unique-value, link-count and event triggers): `security definer`, owner postgres, `search_path = ''`, schema-qualified names. User-called ones start with `private.require_client_admin` or `private.require_client_access`, which check access and aal2 (EP Global Constraints); execute is revoked from `public` and `anon`, and from `authenticated` where no member calls it. No new anon function (EN §11).
- **The engine** reads and writes records only through `scopedDb` and `engine_apply`, filtering `client_id` (EN §11).
- **No SSN or card number (CR020).** `object_records.name` and every string in `custom` refuse one through F's `private.reject_sensitive` trigger, as contact and deal custom values do (`20261009102656_sensitive_guard.sql`). Record imports run `prepareImportRows` first, so a batch never stops on one (EF19). Link label names and formulas are typed by admins and hold no customer data.
- **Audit.** `object_types` and `link_labels` attach `private.audit_settings()` (`settings.<table>.<insert|update|delete>`), as `field_definitions` already does (`20261009070917_audit_log.sql`), so record fields are audited with no change. A type delete and a record import write one row each, `object_type.delete` and `records.import`, with ids and counts only: never values, names, URLs or contact data (EP Global Constraints). Record edits are not audited, as contact edits are not.
- **Status-only clients** (funding and credit-repair: `private.status_only_sms`, F rule 14; both packs are internal, FR33, and own accounts, PE FR61 and FR70). Record types are allowed, because own accounts get everything (FR61), with two guards: (1) a status-only client's record types take no `money` field (`OB003` [A code]), because EN10's money rule hides amounts from staff without the money grant through `private.payment_reader_ids()`, which covers `invoices` and `payments`, not record fields; (2) the funding and credit-repair packs ship no record types. Their texts in record workflows still pass gate 2a (F rule 14), unchanged.

## 6. Plans

Custom objects are part of core `crm`: in every plan, never gated, never offered as a choice, no new module key (PE §3 "Core"; FR62, FR64, FR67). GHL includes them in all plans (CCS §4, HC 155000006631; V), and PE's core already covers custom fields. So the builder shows record triggers and actions with no "Not in your plan", and no record table gets a `<table>_module` policy (PE §4.4 step 3 does not apply). The other way, an `included` module key that an owner could untick in a plan (PE §4.1), is not recommended: a client that lost its record types would lose data its workflows read.

## 7. Engine use

### 7.1 Triggers, through the registry (T1)

Two `defineTrigger` specs in `catalog.ts`, in the same trigger list as contact and deal triggers (GP C3 ease of use):

| Kind | Label [A] | Params | Subject |
|---|---|---|---|
| `record.created` | "A record is added" | `{ object_key }` | `record` |
| `record.changed` | "A record is changed" | `{ object_key, changed?: [field_key] }`, at most one key [A] | `record` |

- `record` joins `SUBJECT_TYPES` (`src/lib/automation/registry.ts`) and the `enrollments.subject_type` check, which T3 keeps equal to it.
- **Capture** (T6's pattern). A postgres-owned definer trigger, `private.engine_record_events()`, on `object_records` calls `private.engine_emit`: after insert, `record.created`; after an update that changes `name`, `custom` or `owner_user_id`, one `record.changed` whose `payload.match` is `{ object_key, changed: [every key whose value changed] }`. One event per row change, never one per field. Following EN51 (one event per delivery), an inbound webhook that makes a record and its link emits one `record.created`, and adding a link emits nothing [A].
- **Matching** is T6's containment, `params <@ payload.match`. A trigger `{ "object_key": "equipment", "changed": ["next_service_on"] }` is contained in any match whose `changed` array holds that key, so it fires once even when three fields change in one save. EN39 applies unchanged: only events after the workflow's `enabled_at` start runs.
- **Imports and pack installs start nothing.** `import_records` turns on `engine.bulk` first, like `import_contacts` and the sync functions (T6, EN35).
- **Loop guards** apply unchanged (T6): a step that updates its own run's record carries `caused_by_enrollment_id`, so the self-trigger guard pauses that run, and the runs-per-day guard holds (EN Decision 11).
- **Subject check.** The matcher's check that an event's subject exists in its client (T6 fix round, m6) gains `object_records`.
- **Trigger filters** use the record grammar (§7.5).

### 7.2 Actions

| Kind | Params | Effect |
|---|---|---|
| `set_field` (existing) | `object` gains `record`: the run's subject record | The same validation as a person's edit (`validateCustom` in T9's `loadRecord`) |
| `clear_field` (new) | `{ object: contact, opportunity or record, key }` | Empties one field (GHL's "clear", C3); a required field refuses with its code |
| `create_record` (new) | `{ object_key, name, values: { key: text }, link?: { label_key, to: contact or subject } }` | Makes a record and, if asked, links it to the run's contact or subject, in one `engine_apply` |
| `add_note`, `create_task` (existing) | unchanged | In a record run they also set `record_id` |
| `send_email`, `send_sms` (existing) | unchanged | Sent to the record's contact (§7.4), through the send gate as always |
| Outbound webhook (T12) | the explicit field list gains `record.name` and `record.<key>` | Status only stored, as now |
| AI steps (T33) | unchanged | Read the record's fields as vars, masked (EN14) |

The record steps are `internal` delivery. Each effect is one `engine_apply`, so a database refusal (`23503`, `OB001`, `CR020`) is a permanent step failure with that code (EF6).

### 7.3 A wait on a record's date (C3's "better")

The wait node's `record` kind (`src/lib/automation/definition.ts`, today `appointment.starts_at` or `invoice.due_on`) gains `record.<field_key>`: a date field of the run's subject record, plus `offset_minutes`.

- A date field holds `YYYY-MM-DD`. The wait reads it as 09:00 in the client's time zone [A], then adds the offset.
- An empty date fails the step with `MISSING_VALUE record.<key>` into its `on_fail`, like an empty placeholder (EN §3).
- A date already passed follows `if_passed` (continue, skip or exit), as every wait does (T9).
- Recomputed when the record changes (EN §3: "A record-offset wait is recomputed when its record changes"): a `record.changed` event on the run's subject sets `next_run_at = now()` for runs waiting on that record, the way the matcher wakes condition waits (T6), and the executor reads the date again. Moving a warranty date moves its reminder.
- The wait maximum stays 365 days [A] (EN §3). A date further away exits with `WAIT_MAX`; open question 2 proposes a daily date trigger for that case.
- Publish checks that the field exists on that record type and is a `date`.

Example, from the HVAC pack (§8): "A record is changed: Next service" on Equipment → wait until Next service − 14 days [A] → text the owner (the author picks the purpose; marketing until counsel answers, like review requests, EN Decision 12) → task "Book the service visit".

### 7.4 The record's contact

`object_types.contact_label_id` names the link label whose contact is the record's contact (Equipment: its Owner). A record run's `contact_id` is that contact; with several, the earliest link [A]; with none, message steps fail with `NO_CONTACT` [A code] into `on_fail`, and record steps still run. This is how records work in messages, which GHL's objects do not (C1).

### 7.5 Filters and lists

- One condition grammar for contacts and records: `recordFilterSchema` reuses `segmentFilterSchema`'s operators (`src/lib/segments/schema.ts`) over the record fields `name`, `created_at`, `owner` and `custom.<key>`.
- A saved view is a `segments` row with `object_type_id`; `records_in_view` mirrors `contacts_in_segment`.
- Trigger filters and if/else on record runs use `private.engine_record_matches(client, record, filter)`, the twin of `engine_contact_matches` (T6), and T73's `matchesWhen` over the run's record facts.
- Pack views are checked like pack segments: a `custom.<key>` must name a field of that record type (the check in `packSchema`).

### 7.6 Calendars and payments (C1's "better")

Once `appointments` (T22) and `invoices` (T24) exist, each gains a nullable `record_id`. A booking or invoice step in a record run sets it, and the record page lists them. EN10's money rule is unchanged, because the amount stays on `invoices`. GHL's objects cannot be used in calendars or payments (C1).

### 7.7 Placeholders

The placeholder registry (EN §3) resolves `record.name` and `record.<key>`. Publish checks the key against the record type's fields; an empty value fails the step with `MISSING_VALUE`, as for every placeholder.

## 8. Pack record types (C4)

`packSchema` and `overlaySchema` gain:
- `objects: [{ key, singular, plural, icon, name_label, name_unique, contact_label?, fields: [fieldSchema without "object"], views: [{ key, name, filter }] }]`;
- `links: [{ key, a, b, a_name, b_name, a_many, b_many }]`, where `a` and `b` are `contact`, `company`, `opportunity` or an object key of the same pack.

`apply_pack` (its newest body) creates them by key and skips what exists, as it does for fields today. Changed packs move to a new version and never rewrite an old one (EN63, EN64). Their workflows install as version 1, switched off (EN Decision 7). No sample records (GHL ships none, C4).

| Pack | Record type (its name) | Fields [A] | Links [A] | Workflows [A] |
|---|---|---|---|---|
| HVAC | Equipment (Serial number, unique) | type, brand, model, install date, warranty ends, refrigerant, fuel, filter size, last service, next service | Owner (contact) to Equipment, one owner to many; contact label: Owner | Service due (§7.3); Warranty ending: wait warranty ends − 30 days → task, and an email to the owner |
| Roofing | Property (Address) | roof type, year installed, squares, stories, access notes | Owner (contact) to Property, many to many; contact label: Owner | none |
| Roofing | Insurance claim (Claim number, unique) | carrier, date of loss, adjuster name, adjuster phone, adjuster meeting, deductible, status, supplement amount | Property to Claim, one property to many; Claim to Job (deal), one to one; Policyholder (contact) to Claim; contact label: Policyholder | Adjuster meeting: wait adjuster meeting − 1 day → text the policyholder, task to the estimator |
| Law | Matter (Matter name) | practice area, matter type, incident date, limitation date, court date, jurisdiction, status, conflict check | Client (contact) to Matter, many to many; Adverse party (contact) to Matter; Matter to Intake (deal), one to one; contact label: Client | Limitation date: wait limitation date − 90 days and − 30 days → task to the responsible lawyer (staff only; a reminder, not a docketing system); Court date: wait court date − 2 days → text the client |

These structures come from the packs' own fields (`hvac.json`, `roofing.json`, `law-firm.json`), not from GHL's templates. Clients already on these packs keep their contact and deal fields; open question 1 covers copying them into records.

## 9. Associations with labels (C2)

- An owner or admin adds a label on Settings → Record types → Links: the two sides, their names, and one or many on each side. Pack labels arrive with the pack.
- On any record, contact, company or deal page, a Linked panel lists links by label, with "Link" (find an existing record) and "Add new" (make and link), from either side.
- Limits: 1,000 links per side per label (the same as GHL, HC 155000005346; V), checked by the insert trigger. `ponytail:` two inserts at the same moment can pass the count together; lock the record's row if that ever matters. One-to-one and one-to-many never rely on a count: the partial unique indexes enforce them (§4.2).
- Import: a records CSV names links by column, `link:<label_key>`, holding a contact's email or phone or another record's unique value [A]. A row whose link finds nothing is reported, and the record is still made.
- Workflows and webhooks: `create_record` links as it creates, and an inbound webhook's mapping (T11) can call it, so links arrive from forms, Zapier, Make and n8n from day one. A public API stays out (EN §2), so GP C2's "API" is read as "imports, workflows and webhooks" (open question 5).

## 10. Formula and auto-number fields (C5, Later)

- **Formula** (field type `formula`, read-only). Built from the record's number, money and date fields with the existing parser (`parseFormula` in `src/lib/proposals/formula.ts`: numbers, names, `+ - * /` and parentheses, bounded in size), with `today` as a name and a date field read as a count of days [A]. Example: equipment age in years, `(today - install_date) / 365.25` [A]. Worked out when shown and when a step reads it, never stored, so it is never stale; not sortable or filterable in its first version [A]. Checked as the admin types, with the parser's message in plain words and a sample result (GP C5 ease of use).
- **Auto-number** (field type `auto_number`, read-only, unique): a prefix and a zero-padded width [A]. The next number comes from a new `object_types.next_number`, taken in the insert trigger, and a deleted record's number is never reused. `ponytail:` one row lock per type makes inserts of that type wait in turn; a sequence per type if imports of one type ever run in parallel.
- Both come last, in phase O5 (§14), matching GP's priority (Later).

## 11. Screens and ease of use

| Screen | Ease of use |
|---|---|
| Settings → Record types | "Add a record type" offers the pack's types first, then a blank one: singular, plural, icon and what the name is called. Fields are added the same way as contact fields (GP C1). |
| Settings → Record types → Links | One line per label, read as a sentence: "Each Equipment has one Owner. An Owner has many Equipment." |
| Record list (each type in the client's navigation, under Contacts [A]) | The contacts table: search by name, filters, saved views, column chooser, CSV import and export. The table scrolls inside its card at 375 px (EN §13; design-pass rules). |
| Record page | Name, fields, the Linked panel, and one timeline: notes, tasks, workflow runs, messages to its contact, appointments and invoices. |
| Contact, company and deal pages | The same Linked panel, so the equipment shows on the customer and the claim on the job. |
| Workflow builder | Record triggers sit in the same trigger list, record actions in the Records group, and the wait form offers "a date on this record" (GP C3). |
| Formula field (Later) | Typed with field names, checked as you type, with a sample result (GP C5). |

## 12. Published limits

| Limit | Trifecta | GHL (source) |
|---|---|---|
| Record types per client | 50 [A] | 10 per location (HC 155000006631; V) |
| Records per type | No hard cap; tested at 300,000 (§13) | 300,000 (HC 155000006631; V) |
| Fields per type | 100 [A] | Not given in GP |
| Unique fields per type | 10, as GHL | 10 (HC 155000006668; V) |
| Labels per pair of types | 10, as GHL | 10 (HC 155000004033; V) |
| Links per side per label | 1,000, as GHL | 1,000 (HC 155000005346; V) |

## 13. Scale

- RLS evaluates `array(select private.accessible_client_ids())` once per statement, never a function per record, and no policy calls a function with a row's values.
- Every list, filter, count and view query leads with `(client_id, object_type_id)`: indexes `object_records (client_id, object_type_id, name)` and `(client_id, object_type_id, created_at desc)`, plus an index under each link side column (EF28). That is the index per record type.
- A filter on a custom field scans its type's records inside that range. If the test below is slow, a migration adds an expression index on the hot pack fields, for example `(object_type_id, (custom ->> 'next_service_on'))`; never DDL at run time [A].
- One `automation_events` row per record change; imports emit none.
- Unique values cost one side-table row per unique field per record.
- Target [A]: the record list with one filter answers within 1 s at the 95th percentile over 300,000 records of one type, measured on a seeded local database before the first client gets record types.

## 14. Build phases, after approval

- O1: tables, RLS, guards, settings screens, list, record page, import and export (C1).
- O2: link labels, links, the Linked panel, link import (C2).
- O3: triggers, actions, the record date wait, placeholders, filters; `record_id` on appointments and invoices once T22 and T24 exist (C3 and C1's Better).
- O4: pack record types and their workflows (C4).
- O5 (Later): formula and auto-number fields (C5).

Each phase follows EP's rules for new tables (fixture rows in `rls.test.sql` and `access.test.sql`, the grant-matrix line in `schema.test.sql`) and adds its own pgTAP, unit, integration and e2e tests, with an axe scan and the 375 px check (EN §13).

## 15. Acceptance

One row per GP row; both tests must pass.

| Row | Same | Better | Ease of use |
|---|---|---|---|
| C1 | An admin defines Equipment (HVAC) and Matter (law) with an icon, a name label and their own fields. Staff add records, list, search and filter them, save a view, import a CSV (a duplicate serial number is reported and skipped, the other rows import) and export. Staff cannot add or change a record type; a member of another client sees nothing (RLS matrix). | An 11th and a 50th record type can be made (GHL stops at 10). An Equipment workflow texts the equipment's owner through the send gate. An appointment and an invoice set on the record show on its page. | Start from a pack's record type; add fields the same way as contact fields. |
| C2 | An admin adds "Owner to Property" (many to many) and "Property to Claim" (one to many). A link made on either page shows on both. A second Property on a one-to-one label is refused by the database. Deleting a contact removes its links and nothing else. Renaming a label keeps every link. The 1,001st link on one side is refused. | A records CSV that names links by email or unique value makes the records and their links in one import, and `create_record` with `link` (also through an inbound webhook's mapping) makes linked records: both on day one, where GHL called them "coming soon". | Link from either record. |
| C3 | A workflow on "A record is changed: Next service" for Equipment starts once when that field changes, once when it changes with two other fields in one save, and not when only another field changes or a CSV import writes it. `create_record`, `set_field`, `clear_field`, `add_note` and an outbound webhook act on the subject record. A run that changes its own trigger field is paused as a self-trigger. | A run waits until Next service − 14 days, then texts the owner. Moving the date moves the wake-up. An empty date fails into `on_fail` with `MISSING_VALUE record.next_service_on`. A date already passed follows `if_passed`. | Record triggers appear in the same trigger list. |
| C4 | Installing the HVAC pack makes Equipment with its fields, label and view in one click, with no sample records; installing it again changes nothing. | The same install adds Service due and Warranty ending, switched off and wired to Equipment; roofing adds Property, Insurance claim and the adjuster reminder; law adds Matter with its limitation-date and court-date workflows. | Arrives with the pack. |
| C5 | Later. An admin adds "Age (years)", `(today - install_date) / 365.25`, to Equipment and a record installed on a known date shows the right age; an auto-number "Matter number" with prefix `M-` gives `M-0001` then `M-0002`, and a deleted record's number is not reused. GHL has neither (In Progress and requested, ideas: custom-objects). | An unknown name in a formula is named in plain words before saving, with a sample result shown; a message placeholder can show the formula's value (`{{record.age_years}}`). | Formula written with field names, checked as you type. |

## 16. Open questions for Renan

1. **Existing pack clients.** Copy today's HVAC equipment fields (on contacts), roofing claim fields and law matter fields (on deals) into records for clients already on those packs? Suggested: an owner-started, one-time copy per client after O4; until then the old fields stay as they are.
2. **Long-dated reminders.** The 365-day wait maximum (EN §3) means a warranty ending in three years cannot be awaited from the day the record is made. Add a daily "a record's date is reached" trigger (once per record per date, on the existing schedule tick) in O3? Suggested: yes; it is small.
3. **Permissions per record type** (GHL's 25-vote request), for example only some staff see Matters. Suggested: later, with #11's job-based roles.
4. **GHL import and export of objects.** Whether GHL's API exposes objects is not verified in the research. Suggested: verify first, then decide whether the GHL import (#1) brings them over.
5. **C2's "API".** GP C2's Better says associations work "through the API"; Trifecta has no public API (EN §2). Suggested: accept imports, workflows and inbound webhooks as C2's Better.
6. **Trash for records.** Suggested: follow the contacts trash (30 days, parity spec §7.10) when 1a lands; until then a deleted record is gone, as contacts are today.

## 17. What Renan approves

1. **One generic set of tables** (record types, records, link labels, links) instead of a table per record type. Recommended: yes (§4.1).
2. **Custom objects are part of the core CRM**: in every plan, never gated, no add-on and no module key, because GHL includes them in all plans. Recommended: yes (§6).
3. **Who edits what**: owners and admins add and change record types, fields and link labels; every team member who reaches the client adds and edits records and links. Recommended: yes (§5).
4. **Funding and credit-repair clients** may use record types, with no money fields on them, and their packs ship none. Recommended: yes (§5).
5. **Pack record types** (HVAC Equipment; roofing Property and Insurance claim; law Matter) arrive in new pack versions with their workflows switched off; clients already on those packs keep today's fields. Recommended: yes (§8).
6. **Formula and auto-number fields are built last** (phase O5, Later), after the rest works. Recommended: yes (§10).
