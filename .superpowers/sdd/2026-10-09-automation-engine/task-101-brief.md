### Task 101: Template engine gaps (Rulings EN244, EN245(b), EN248; LANE 2)

**Why:** Task 100's research-backed templates needed engine pieces that did not exist. Sources: LEDGER\task-100-report.md "Concerns" 3, task-100 reviews, EN244, EN245, EN248 lines in progress.md, 92-8 report (what it already folded: the send step sets the asked tag only when the message goes).

**Scope (each with tests seen failing first; update the affected pack templates to use them; packs +1 where content changes):**
1. **C101 (EN248):** when a client turns on the invoice reminder template, open invoices already sent get enrolled (a real matcher path in engine SQL, never fake events that would restart other invoice workflows); once per invoice; respects quiet hours and the gate.
2. **Invoice deposit flag:** a deposit taken as a separate one-off invoice or payment link never triggers the review ask / "job done" flows (mark it at creation: deposit_on_won, estimate deposits, installments; a condition or trigger filter templates use).
3. **estimate.viewed** event (first view of /e/ per estimate, once; scanners don't count — GET only after a real page view signal, same care as the signing "opened" event) + trigger.
4. **appointment.cancelled** trigger (late-cancel refill template).
5. **Review rating condition** (low-star alert: rating ≤ N on review.received; internal alert only; never auto-reply).
6. **Daily digest content:** the digest's fixed sentence becomes real content (counts the owner cares about: new leads, replies waiting, tasks due, money in — money only for the money grant), plain words.
7. **Hard-decline branch on payment.retry** (EN245(b)): a hard decline (stolen card, closed account, do-not-honor class codes — from the provider's documented codes, verify) stops retries and takes a "card can't be used" branch; soft declines keep the ladder.
8. **"Has a future appointment" condition** (second-visit rebook skips someone already booked).
9. **Agency payment received** event (Trifecta's own client billing payments, for agency workflows) — internal only.
10. **plan_change cancels only the replaced plan** (same product family / explicitly linked), not every older plan.

**Rules:** engine functions from NEWEST bodies (grep: R4b-1/R4b-2/R4b-3 may re-create call/engine functions on feat — rebase-aware; never re-create send_gate/call_record/health_check unless required, say why); grants restated; no overloads; migrations via `npx supabase migration new … </dev/null`; template lint (Task 100) stays clean; funding offer policy; money grant; plain words; the e2e lock for every full suite and Playwright run (EN268/EN292), EN321 for load.
**Gate:** full (test:db, unit, int, typecheck, lint, build, gen:types, full e2e under the lock), demo:reset. Report LEDGER\task-101-report.md.
