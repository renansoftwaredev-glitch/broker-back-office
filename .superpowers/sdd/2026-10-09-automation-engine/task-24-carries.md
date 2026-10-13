# Task 24 carries (controller, 2026-10-13)

Not a connector task (the manual provider only): no "Verify first". Exact values stay in task-24-brief.md.

1. **Credit repair hold (EN7):** build only what keys on clients.pack_key (PY001, paymentProvidersFor, the always-refusing PY002, CREDIT_REPAIR_CHARGE_ONLY); the charge link and charge-based PY002 stay deferred, as the brief marks.
2. **Money access (EN10, Delete client C1):** invoices and payments are money data — reads and writes go through private.money_client_ids() / private.payment_reader_ids() as the brief says; NEVER copy invoice amounts or pay links into enrollments.vars / enrollment_events.detail for status-only clients (ledger Carry l.84, m5). A client in Deleted is hidden everywhere (money_client_ids already excludes it — keep that body, from its NEWEST version).
3. **Newest bodies:** agency_hq_summary (drop + re-create from its NEWEST definition — grep; not Task 16's if later ones exist), money/vault helpers (20261012194253_client_trash_grants.sql or later), engine functions (latest engine migrations), send_gate untouched. Grants restated. Changed signatures by drop + create (no overloads).
4. **Record waits (EF18 + Task 22/23):** the `record` wait gains `invoice.due_on` with the same discipline Task 22/23 built for appointments: re-read the subject row by id at the wait's time (an invoice paid or voided meanwhile ends the wait), the on-time margin rules (EN116/EN146 pattern) and a hard bound.
5. **Funding guards (CR020/CR024/CR033):** a payment event never rolls back; funding money paths unchanged.
6. **Templates:** no invoice-chaser template here (Task 26 / EN141 carry); the "Invoice paid" / "Payment received" triggers are catalog entries only.
7. **Machine/memory/rules:** LEDGER\pc-context.md; integration and e2e with NODE_OPTIONS=--max-old-space-size=4096; every loop bounded; facts only (no invented numbers in the dashboard copy); WCAG; never touch C:\Users\Renan\Desktop\AI CRM Platform Worktrees\ or ports 543xx/3000.
