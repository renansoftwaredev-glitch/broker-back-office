### Task 36: Estimates with accept and decline (R3; LANE 2, feat/lane2e on 1e349a35)

**Plan text:** docs/superpowers/plans/2026-10-09-automation-engine.md "### Task 36" (l.3213–3232). Build on Tasks 34b and 35 (invoice editor, lines, coupons, deposit/installment plans): "Send as estimate" in the editor; an accepted estimate becomes an invoice or the deposit/installment plan it names.
**Changes to the plan:**
- Public link `/e/[token]`: the existing link-token pattern (EN153/154: server-issued, hash-only, scanners can't act — GET shows, POST decides), no-store, noindex, rate-limited, 375 px first; the page names the business and shows lines/totals; Accept and Decline (optional reason, plain text, escaped) record once.
- Expiry: estimates expire (status `expired`) on a date the owner sets [A default 30 days]; an expired link says so in plain words.
- Funding clients (status-only): estimates are not offered for funding fees (fees come from the funding flow); `estimate.send` refuses text for status-only clients (funding offer policy).
- `estimate_follow_up` template per the plan cadences, packs bumped; stops on accept, decline or reply.
- Scoring (Task 71, on feat, not in this branch): do NOT add estimate.accepted to scoring here — it is added at the merge (carry noted).
- Design: mock the editor's "Send as estimate", the estimate page and the contact/deal view (impeccable, Operate mode); screenshots 1440 + 390 (and 375 for /e/) into LEDGER\design\built\36\.
**Rules:** integer cents; money grant 42501 on money definers; audit; functions from NEWEST bodies (34b and 35 re-created invoice_view, invoice_totals, invoice_void, installments_sync, invoices_plan_guard …), grants restated, no overloads; never re-create send_gate, call_record or health_check; migrations via `npx supabase migration new`; proxy matcher excludes `e/`; plain words; WCAG.
