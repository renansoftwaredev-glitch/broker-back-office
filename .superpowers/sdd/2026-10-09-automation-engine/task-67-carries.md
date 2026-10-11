# Task 67 carries (binding, on top of task-67-brief.md)

1. **Documents only:** no code, no migration. Write the spec in plain words; every GHL behaviour claim cites GHL-PARITY's row and HC source, and anything not sourced is marked [A] (assumption). No GoHighLevel branding or wording copied into product copy proposals.
2. **Plans (GHL-parity rule, FR61–FR68):** GoHighLevel includes custom objects in its plans, so the spec treats custom objects as INCLUDED in every Trifecta plan (not a paid add-on); say how they appear in the plans module registry (core or a module that every plan includes).
3. **Security model up front:** RLS by client like every client table (`accessible_client_ids()` for members, staff only for assigned clients), definers `search_path=''` + aal2, no SSN/card in custom fields (CR020 guard), audit of schema changes; funding/credit-repair clients: say whether custom objects are allowed on status-only/internal packs.
4. **Engine fit:** triggers, record waits and segment filters on custom records (Tasks 1, 3, 6, 9) — one event per change, matching EN39/EN51 conventions; scale notes (index per object type, no per-record function calls in RLS).
5. **Decision for Renan:** end with a short "What Renan approves" list (3–6 yes/no choices in plain words, each with a recommendation). The controller will ask Renan; you do not message anyone.
6. Commit only the spec file. No push.
