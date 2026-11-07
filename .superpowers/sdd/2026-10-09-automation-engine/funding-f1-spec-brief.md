# Spec brief: Funding F-1, the legal foundation and the core desk (EN631-EN633)

**Renan, 2026-11-06:**
- "make sure the funding side is perfect, it runs smoothly it has the best features for it and everything it could possibly need. also make sure everything in fundings ui looks amazing aswell";
- "Create all the features funding side would use first";
- "everything we need to run a full funding business";
- "ai and funding are the 2 most important".

**His answers (progress.md, EN633):**
- **Fees:** "we decide per client what to charge them for all loans". There is no automatic fee percent; staff set the fee per client, and the client's consent names that fee.
- **Bank statements:** our own AI reader, with a person confirming the numbers. Leave a slot for a vendor later.
- **Texas:** "Yes, we do or will". Add a registration tracker; Texas submissions are blocked until Trifecta is registered (OCCC via NMLS, by 2026-12-31).

**Output:** `LEDGER\funding-f1-spec.md` (LEDGER = this folder), revision 1, written like `audit-upgrade-spec.md`:
- numbered sections and sources;
- every number sourced, [A] or [computed];
- data, security, words, tests and costs;
- a task split (S/M/L, lane 1 or 2, needs, re-review yes/no) with a lane file table where no file is in both lanes;
- "Decided here", "Decided by Renan" and "Questions for Renan";
- "What this spec could not settle".

Spec only: no code.

**Read first:**
- `funding-inventory.md` (today's code, flows, screens, bugs; file:line);
- `funding-market-research.md` (§1 catalogue, §3 compliance, §4 UI patterns, §6 phases 1 and 2);
- the funding spec `docs/superpowers/specs/2026-10-09-funding-credit-pack-design.md` and the merged funding code it cites;
- `LEDGER\design\direction.md`;
- the memories in `C:\Users\Renan\.claude\projects\C--Users-Renan-Desktop-AI-CRM-Platform\memory\`: funding-go-direct.md, funding-offer-policy.md, credit-repair-hold.md, deliver-what-we-promise.md, three-goals.md, sell-build-to-order.md, priority-ai-funding.md, cost-aware rules in the global CLAUDE.md;
- FX-0's brief `task-fx-0-brief.md`. FX-0 fixes C395-C399 first, so F-1 builds on its result; do not re-spec those fixes.

**Scope: phases 1 and 2 of research §6, plus the redesign of the funding deal page and the client portal.**
1. **Legal foundation:**
   - the state rules table driving warnings and blocks (registration needed, advance-fee ban, disclosure handoff, auto-debit restriction);
   - a register of broker registrations with renewal and bond reminders, Texas first;
   - a consent ledger (email, calls, data sharing with lenders; opt-out within 10 business days);
   - the security baseline the code lacks (check what exists first: MFA, role permissions, access logs, retention and deletion);
   - ad and email footers with Trifecta's real address and phone.
2. **Core desk:**
   - an online intake and pre-qualification form with live guideline warnings;
   - an application with e-sign, reusing the app's own signing (Documents), pre-filled;
   - a client portal: application link, upload with a "what's missing" checklist, live status, a contact line;
   - a stip engine: per-lender required documents, conditions to fund, reminders by email, never by text (funding has no SMS channel at all);
   - the document, stip and offer messages sent by the system after a person approves them, never as tasks with a one-time link;
   - **the AI bank-statement reader:** true monthly revenue, average daily balance, NSFs, negative days, existing positions or stacking, and fraud flags.
     - A person confirms each number before anything uses it.
     - Every number is labelled with its source page.
     - Spell out its model, guards and cost per file within the global cost-aware rules, using the existing `runAiStep` guards and the AI spend limit.
     - Never send statement data anywhere but our AI provider.
3. **Screens:** the funding deal page rebuilt around the stage (what is next, what is missing, the documents up top, only joined lenders), and the client portal. Mockups come from a separate design agent (`LEDGER\design\mock-funding-*.html`). Read them if they exist when you write §Screens; otherwise describe the content and leave the look to the mockup Renan picks.

**Decide in the spec, each with the reason:**
- the data model (tables, RLS, definers, codes) at the level of earlier specs;
- how statement files stay encrypted (reuse the encrypted document store);
- the retention clocks;
- what the client sees versus staff;
- funding never offered to consumers or by text (funding-offer-policy);
- the per-client fee in the consent;
- how Texas and the other registration states block submissions until registered;
- the order of tasks for two lanes.

**Words:** client-facing text names no AI, tool or vendor; numbers are facts or labelled; no promised approvals, rates or amounts ("Seek Capital" lesson: no fake lender claims, no 0% APR claims); plain short words; the "three goals" framing for owners.

**Rules:**
- Never read .env.local, .demo/login.md or client-audits/.
- Never commit or push.
- Send no messages to other sessions.
- Write only the spec file. If the write is refused, put the whole spec in the hand-back.
- Read the Next.js guide in node_modules/next/dist/docs/ before you specify routes.
