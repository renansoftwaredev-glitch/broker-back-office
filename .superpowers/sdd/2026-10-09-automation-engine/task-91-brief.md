### Task 91: Monthly results — page and email (Ruling EN224; R3; LANE 1, feat/automation-engine)

**Why:** retention and proof (memory vision-most-powerful: "real AI results, proof"). Each client's owner sees, every month, what the CRM did for them in money and time, with sources.

**Scope:**
1. **Results page** (Home → "Results", owners/admins; staff see it without money lines unless they hold the money grant, EN10): for a chosen month (default: last full month in the client's time zone), with the month before for comparison:
   - **Leads in**, by first-touch source (Task 45/47 source + UTM), and **revenue by source** = paid invoices whose deal's contact has that first-touch source (facts from the database; say "from paid invoices" plainly).
   - **Money recovered** = invoices paid after a reminder or chaser message went (Task 24's recovered logic / payment_summary.recovered_cents — reuse, don't re-invent), plus deposits and installments collected.
   - **Answered for you**: missed calls answered by text-back, reviews replied, approvals sent, appointments booked by the CRM, workflow messages sent.
   - **Time given back** = count of automated actions × minutes each — an ESTIMATE, labelled "[A] estimate" with the minutes per action shown in a "How we count" note, editable later (constants in one file with sources/assumptions).
   - Every number links to the list behind it where a list exists.
2. **Monthly email** on the 2nd of each month at 9:00 client time to the client's owners: the same headline numbers and a link to the Results page. Sender: the agency's connected email (Gmail/Resend, the existing transactional path); if none, no email, and the page shows "Connect an email account to get this by email". Unsubscribe per user (a setting), audited. One email per owner per month (dedupe key). Through the send gate rules that apply to transactional email.
3. **Funding clients (status-only):** the page shows funding results only in their own words (applications in, funded deals count, fees collected for owners with the money grant), never consumer data in email; no AI wording; no lender names in email.
**Facts only:** every number is from the database or an [A] estimate with the assumption shown; never invent benchmarks.
**Design (ux-priority):** impeccable pass; mock the Results page and the email (desktop + 390) first; screenshots into LEDGER\design\built\91\.
**Rules:** a cron/sweep with the CTE claim + batch cap (EN190) and the client's local date; newest bodies for any function you re-create; never re-create send_gate, call_record or health_check; migrations via `npx supabase migration new`; grants restated; no overloads; plain words; WCAG.
