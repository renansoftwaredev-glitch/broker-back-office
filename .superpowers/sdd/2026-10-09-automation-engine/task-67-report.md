# Task 67 report: custom objects spec for Renan's approval (GHL C1–C5)

Status: DONE
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE cd278e7.
Commit: `8312ce2 docs(spec): custom objects design for approval (GHL C1–C5)` (1 file, staged by path; tree clean afterwards; not pushed).
Spec: `docs/superpowers/specs/2026-10-11-custom-objects-design.md`

Read first: task-67-brief.md, task-67-carries.md, GHL-PARITY rows C1–C5 and its approval list, engine spec §2, §3, §10, §11, §15, plan Global Constraints and the C-row map, `src/lib/packs/schema.ts`, `src/lib/segments/schema.ts`, `src/lib/automation/registry.ts` and `definition.ts` (record wait shape), task-1/3/6/9 reports, progress.md (EN10, EN35, EN39, EN51, EN63/64), plans & entitlements spec §1, §3, §4, §16, CCS §4 (GHL research), the core schema, client-assignment, audit and sensitive-guard migrations, the HVAC, roofing and law overlays.

## Check

`grep -cE "^\| C[1-5] \|" docs/superpowers/specs/*-custom-objects-design.md` → 5. Each of the five acceptance rows has a Same and a Better test (C5's Same is GP's own test for a feature GHL does not have yet). No code, migration or test changed.

## Data-model choice and why

One generic set of tables: `object_types`, `object_records` (a `name` column plus the `custom jsonb` pattern), `link_labels`, `object_links`, with record fields in the existing `field_definitions` (new `object = 'record'` and `object_type_id`). Why: it is the pattern contacts, companies and deals already use, so `validateCustom`, the field editor, `set_field`, CR020 and `audit_settings` are reused, and a new record type is rows, not DDL. A table per object needs runtime `create table` from a user action, breaks the migrations rule, fails the schema/RLS/access guards and generated types. Cost of the choice: untyped values (as contact fields today), a side table for unique fields, and per-field filters scan a type's range unless an index is added by migration. Links use one typed column per side kind with composite FKs (cascade), and one-to-one / one-to-many are enforced by partial unique indexes, not counts.

Other key points: custom objects are core `crm` (every plan, no module key; GHL includes them in all plans, CCS §4 citing HC 155000006631); settings writes on `admin_client_ids()`, records and links on `accessible_client_ids()`; CR020 on record name and custom values; audit of type, label and field changes; triggers `record.created` / `record.changed` (one event per row change, `changed` array matched by T6's existing containment; imports start nothing via `engine.bulk`); actions `set_field` (record), `clear_field`, `create_record`; record date wait `record.<field_key>` recomputed on change; record's contact via `contact_label_id` so records work in messages; `record_id` on appointments and invoices once T22/T24 exist.

## What Renan approves (verbatim from the spec)

1. **One generic set of tables** (record types, records, link labels, links) instead of a table per record type. Recommended: yes (§4.1).
2. **Custom objects are part of the core CRM**: in every plan, never gated, no add-on and no module key, because GHL includes them in all plans. Recommended: yes (§6).
3. **Who edits what**: owners and admins add and change record types, fields and link labels; every team member who reaches the client adds and edits records and links. Recommended: yes (§5).
4. **Funding and credit-repair clients** may use record types, with no money fields on them, and their packs ship none. Recommended: yes (§5).
5. **Pack record types** (HVAC Equipment; roofing Property and Insurance claim; law Matter) arrive in new pack versions with their workflows switched off; clients already on those packs keep today's fields. Recommended: yes (§8).
6. **Formula and auto-number fields are built last** (phase O5, Later), after the rest works. Recommended: yes (§10).

## Open questions (spec §16)

1. Copy existing HVAC/roofing/law contact and deal fields into records for current pack clients (suggested: owner-started one-time copy after O4).
2. A daily "record date reached" trigger for dates beyond the 365-day wait maximum (suggested: yes, in O3).
3. Permissions per record type (suggested: later, with #11 roles).
4. GHL import/export of objects (suggested: verify GHL's API first).
5. GP C2's Better says "through the API"; Trifecta has no public API (EN §2) — accept imports, workflows and inbound webhooks instead (suggested: yes).
6. Record trash follows the contacts trash when 1a lands (suggested: yes).

## Notes for the controller

- GP C1's "only admins edit" is ambiguous in the GHL article (setup or records); the spec marks its reading [A] and lets every member edit records.
- New error codes are [A]: `OB001` (duplicate unique value), `OB002` (type used by a workflow), `OB003` (money field on a status-only client), `NO_CONTACT`.
- `ACTION NEEDED: Renan approves the custom objects spec` (`docs/superpowers/specs/2026-10-11-custom-objects-design.md`); no custom-objects code is planned until he does.
