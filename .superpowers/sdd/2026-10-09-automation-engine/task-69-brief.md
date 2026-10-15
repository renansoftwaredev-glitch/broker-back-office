### Task 69: Connect invite links (R3; LANE 1, feat/automation-engine)

**Plan text:** docs/superpowers/plans/2026-10-09-automation-engine.md "### Task 69" (l.2560 onward). Follow it, with these changes:
- **Renan first** is a RELEASE step, not a build blocker: the build uses the Google and Stripe mocks; the report's release section lists the exact redirect URLs Renan adds to the Google OAuth client and Stripe Connect settings, and when.
- **Providers:** Google (Gmail, Calendar, Business Profile — whatever Google scopes the connectors use today) and Stripe; also any other connector that needs the client's own login today (check: Calendly uses a pasted token — an invite for a token paste is OUT of scope; say so).
- **Token pattern:** the existing link-token helpers (EN153/154: hash-only, one use); 7 days [A]; one open invite per client+provider.
- **Newest bodies:** oauth_states / oauth_state_consume and the Google/Stripe connect code changed since the plan (Tasks 20, 25, 26, 31, 41 …) — grep and build on the NEWEST; never re-create send_gate, call_record or health_check; grants restated; no overloads.
- **Design (ux-priority):** the "Send an invite link" control on the redesigned Connections cards and the public /c/ page (Trifecta brand only, the client business named, 375 px first). Mock first (impeccable, Operate mode), screenshots 1440 + 390 into LEDGER\design\built\69\.
**Rules:** migrations via `npx supabase migration new`; public routes no-store + noindex + rate-limited; plain words; WCAG.
