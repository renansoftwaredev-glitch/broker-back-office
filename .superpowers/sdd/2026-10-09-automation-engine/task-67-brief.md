### Task 67: Custom objects spec, for Renan's approval (GHL C1–C5)

Runs after Task 18. Documents only: no code, no migration. GHL-PARITY's approval list says custom objects "need their own spec"; this task writes it so building can be planned once Renan approves.

**Files:**
- Create: `docs/superpowers/specs/<YYYY-MM-DD>-custom-objects-design.md` (the date the task runs)

**Interfaces:**
- Consumes: `docs/product/GHL-PARITY.md` rows C1–C5 (behaviour, sources, basis tags, same-or-better tests, ease of use); engine spec §2, §3, §10; `src/lib/packs/schema.ts`; `src/lib/segments/schema.ts`; Tasks 1, 3, 6, 9 (registry, client-table conventions, event capture, record waits).
- Produces: the spec, with sections: Why; GHL's behaviour per row (as GHL-PARITY gives it, with its HC sources: C1 155000003897, 155000006631, 155000006668; C2 155000004033, 155000005346; C3 155000004389; C4 155000007819; C5 ideas: custom-objects); the data model, with the choice between one generic set of tables (object types, records, links) and a table per object stated with its trade-off; RLS, grants and audit under the Global Constraints; engine use (object triggers created and changed through the registry, object actions, a record wait on an object's date field, which is C3's "better"); pack objects (HVAC equipment, roofing property and insurance claim, law matter: C4); associations with labels (C2); formula and auto-number fields (C5, Later); a usability line per screen; an acceptance table with one Same and one Better test per row; open questions for Renan. Every number keeps its source or is labelled [A]. No GHL text, branding or template is copied.

- [ ] **Step 1: Read** the consumed documents and the five rows.
- [ ] **Step 2: Write** the spec with the sections above.
- [ ] **Step 3: Check** `grep -cE "^\| C[1-5] \|" docs/superpowers/specs/*-custom-objects-design.md`. Expected: 5 (one acceptance row per GHL row), and each of those rows has a Same and a Better test.
- [ ] **Step 4: Commit** `git add docs/superpowers/specs/*-custom-objects-design.md`, then `git commit -m "docs(spec): custom objects design for approval (GHL C1–C5)"`. Report `ACTION NEEDED: Renan approves the custom objects spec` with its path; no custom-objects code is planned until he does.

---

