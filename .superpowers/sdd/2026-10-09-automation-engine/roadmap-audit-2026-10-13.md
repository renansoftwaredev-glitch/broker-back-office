# Roadmap audit (controller, 2026-10-13)

Sources: three read-only research agents — market research (web, sourced), internal audit (plans, ROADMAP.md, GHL-PARITY.md, go-live.md, memory, marketing kit guide.html), market must-haves vs code (file:line). Their full outputs are in this session's transcript; the findings below are the ones acted on.

## Key findings
1. Production was after Release 7: Gmail/Calendar cannot serve real clients until a production Google project is verified (unverified refresh tokens expire after 7 days); staging is on Supabase Free (no backups) and Vercel Hobby.
2. No safety net: no rollback procedure, no error monitoring or uptime alert, cron checks incomplete, env var list outdated (go-live.md §6 lists E1 only), test-only base-URL overrides not refused in production (unowned security carry, ledger l.695/761).
3. Sold but unbuilt or unplanned: AI receptionist (sold now, only call logging planned), lead-to-paid-job tracking, money scan, unified inbox, booking pages, forms/chat widget, mobile; courses/communities/affiliate/store/gift cards promised in the kit but SKIP in GHL-PARITY.
4. Missed-call text-back is built but blocked by send gate 1 (TEXT_BACK_BLOCKED) until lawyer question 1 is answered — ghl-gaps.md listed it as HAVE (corrected).
5. Funding: Texas HB 700 registration deadline 2026-12-31 is in state-rules.json but nothing flags it; no ISO/rep splits or buy rate; no bank-statement parsing.
6. Order: funding-first items (38 → 72, funding part of 34, Authorize.net 41) sat behind low-value 69/71/87/88; lead capture (45/47/48) sat in Release 5; approval clocks (GBP 60+14 days, Meta 14, A2P 10–15) not started.
7. Release 1 is 95 migrations; E1 go-live steps 8–11 never confirmed.
8. Many polish/go-live carries have no owning task.

## New release plan (Ruling EN178) — replaces EN177
- **R1a (next):** what is built except payments — Gmail, Calendar, texting/STOP/DND, A2P, calls, Resend, e-sign 84–85, owners 86 — plus Task 89 "Release safety" (go-live §11+: env var checklist and .env.example, every cron, seed:packs, vendor settings, pg_dump before each push as rollback, module status flips in modules.ts, lane-2 migration re-stamp rule; refuse test-only base-URL overrides in production; error monitoring and a cron/webhook health alert through the Task 82 channel; one security review of the whole branch).
- **R1b:** payments 24, 25, 26 (E3), reviews 31.
- **R2 (funding first):** 38 → 72 → 34 (funding fee to invoice, /i/ page, invoices screen, numbering) → 41 Authorize.net → Task 90 "Deadlines and installable app" (state registration deadline flags incl. Texas HB 700 2026-12-31 on HQ with tasks; web app manifest and icons) → 32 → 33 (E5).
- **P (production):** right after R2 — domain, production Google project and verification, Supabase Pro, Vercel Pro, live Stripe/Twilio. Renan's accounts; start the clocks now.
- **R3 (lead capture and invoices):** 45, 47, 48 (+ first-touch UTM carry), 35, 36, 37, 71, 69, 87, 88, Task 91 "Monthly results email" (time given back, money recovered; source → revenue).
- **R4 (Conversations, new spec #3):** unified inbox, AI receptionist (Retell T57 moved here, plus answer/qualify/book), AI conversation agent in suggest mode, missed-call text-back once lawyer Q1 is answered, call summaries (counsel).
- **R5:** 49, 50, 51 (E7), booking pages (#8; Cal.com 66 as stopgap), forms and chat widget (#7).
- **R6 (funding plus, API):** bank-statement parsing (vendor), ISO/rep splits and buy rate, public API + MCP server (own spec).
- **Client-triggered, never gating production:** 39, 40, 42, 43, 44 (counsel), 53–56, 59–63, 65, white-label, rebilling.
- **Before production:** Task 92 "Carries and polish" owning every unowned carry (ledger §4 list in the internal audit); write Tasks 86–92 and ROADMAP row 4d into the plan and ROADMAP.
- **GHL-switch blockers** (1a parity pack, pipelines upgrade, audit tool — plans exist on docs branches) scheduled after R4.

## Renan's decisions / actions
- Start approval clocks: GBP API access form, Meta Business Verification, Trifecta's own Twilio A2P, choose the production domain, create the production Google project.
- Texas: Trifecta Funding registers through NMLS by 2026-12-31 (his filing).
- Lawyer: send a partial packet now (Q1 text-back, e-sign, GBP policy) instead of waiting to the end? (memory lawyer-later).
- Rebilling for reseller agencies: GHL-PARITY P10 says skip; market says must-have — confirm.
- Marketing kit fixes: courses/communities/affiliate/store/gift cards (SKIP), receptionist minutes in AI Plus, hiring pack "sell today", Microsoft 365 claim, money scan and tracking add-ons without spec.
- Spend: Supabase Pro and Vercel Pro before production.
