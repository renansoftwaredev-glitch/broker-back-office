# Task F1-6a: the funding deal page as a route, on today's data (LANE 2; M; review: fresh reviewer; re-review: no)

**Why now (EN638).** Renan: "make sure everything in fundings ui looks amazing", and he picked look C, "The route". F1-6a rebuilds
the funding deal page on today's data and gives every later screen the route map (`phases.ts`). FX-0 is merged (origin feat d09638c8
also holds F1-3a).

**Read first:**
- the funding spec `LEDGER\funding-f1-spec.md` revision 1.5:
  - §17 intro, §17.0 (the route: six phases, stop states, open or folded, the client's five stops);
  - §17.1 whole (the deal page, MC screen 1) and §17.7 (accessibility and phones);
  - §13.3 (status from the records first: `clientPhase`) and §14.3 only as far as today's data reaches;
  - §20 (words), §21 (tests);
  - §23's F1-6a row, the lane file table and the "MC's pieces" table;
- the mockup Renan picked: `LEDGER\design\mock-funding-c.html` and its PNGs `mock-funding-c-deal-1440.png`, `mock-funding-c-deal-390.png`;
- `LEDGER\design\direction.md` (plain words, chips with words, WCAG 2.2 AA, stacked at 390 px);
- today's deal page (the funding branch of `DEAL`, with `LENDER_PIPELINES`) and every component it uses today: the link panel, the vault panel, review fields, Package and Mark submitted, offers, Mark funded and the money section;
- skills: `impeccable` (UI build and polish), `accessibility`, `react-best-practices`; the Next.js guide in node_modules/next/dist/docs/ before writing route or page code.

**The bar:**
- (a) the page matches look C's content, order and rules in §17.1, for every phase, on today's data;
- (b) every action that works on today's page still works from its new place (nothing lost: link panel, vault, review fields, Package, Mark submitted, offers, Mark funded, money, stage moves);
- (c) money rows show only to money-grant holders, as today;
- (d) WCAG 2.2 AA (axe clean), no sideways scroll at 390 px, 200% text, the route as an ordered list with each stop's state named;
- (e) client-facing and staff words follow §20 (no AI, tool or vendor names; numbers are facts or labelled; no promised results).

**Scope (lane 2 only):**
1. `src/lib/funding/phases.ts` (pure): the six phases over both pipelines' stages (§17.0's table); lost stages map to none; `clientPhase(records)` from the records first, the stage as fallback (§13.3), using only data that exists today; the client's five stops. Do not create `tests/fixtures/funding/phases.json`: that fixture is lane 1's (F1-2c, per the file table). The map lives in `phases.ts`; F1-2c's parity test will import it read-only. Unit test: every open or won stage maps to exactly one phase, lost stages to none.
2. `src/lib/funding/headline.ts` (pure): `headline(facts)` with the §17.1 rows that need no new data. Rows that need F1-2b, F1-3b or later (Missing items, Read statements, numbers proposed, offer figures beyond today's, conditions to fund) return nothing until their data exists. The facts line drops any part with no data.
3. `src/components/funding/deal/*` and the funding branch of `DEAL`: the header (with the actions that exist today), the headline card with the route, the open-or-folded phases by §17.0's rule, phase 1 Apply, phase 2 Documents (today's link and vault panels inside), phase 3 with today's hand-typed review fields, phase 4 Lenders, phase 5 Offers with today's offer fields (an attached disclosure shown when present, revision 1.5), phase 6 Funded with today's Mark funded and money, the file so far, More. 390 px as §17.1 says.
4. e2e: update the funding specs that read the deal page so they pass on the new page (lane 2 owns every e2e file); add a deal-page e2e for the route (each phase open or folded by the rule, a lost deal, a money-grant and a no-money user, axe at 1440 and 390).
5. Screenshots of the finished page (Renan wants to see results): 1440 and 390, at least one deal in Documents, one in Offers, one Funded and one Lost, saved under `LEDGER\design\built\f1-6a\`.

**Out of scope:** the Missing band, the Send dialog, phase 3 on the reader, the new offer figures, the locked fee and commission rows, conditions to fund, the consent line's text option (F1-6b and later); any migration or `database.types.ts`; any lane 1 file.

**Extras at dispatch:**
- **Branch.** Lane 2: in `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, `git fetch`, then `git switch -c feat/lane2-f1-6a refs/remotes/origin/feat/automation-engine` (d09638c8), then `npm ci`. Ports 563xx, app 3200. Backup `origin/feat/lane2-f1-6a`. Push only your backup branch: fast-forward only; never feat, main or staging; never force.
- **Tests failing first** where logic exists (`phases.ts`, `headline.ts`, the open-or-folded rule), with the failing counts recorded; one mutant per rule, each killed.
- **Gate (EN501).** No whole gate before review. Hand back with: your own files green; the WHOLE unit suite once under the lock; the funding e2e specs under the lock (clear `.next` before typecheck and before the e2e); typecheck and lint clean; no gen:types change.
- **Lock (EN493).** `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`: take it atomically (noclobber) with a holder line. Never overwrite or remove another's lock. Wait with an until-loop in a background bash; do not hand back while waiting. Outside the lock, single test files only. An open failure goes to the controller before any push (EN525).
- **Never:** `git add -A`; stage `.superpowers/`, supabase/config.toml, tests/unit/scripts/demo-safety.test.ts, a line-endings-only `database.types.ts`, `client-audits/`, `reports/`, `research_notes/`, `.impeccable/`, `docs/design/slogan-options.png`, `docs/screenshots/` or `scripts/walkthrough/`; read .env.local, .demo/login.md or client-audits/; kill processes you did not start; a bare git stash; send messages to other sessions.
- **Commits.** Write each message in a no-BOM file and commit with `git commit -F`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Report.** Write `LEDGER\task-f1-6a-report.md` (if refused, put it in the hand-back): commits; each scope item; what moved where from today's page (a table, so nothing is lost); tests with exact counts; failing-first evidence; mutants; the screenshots' paths; concerns. Package: `git diff <base>..HEAD --output=LEDGER\task-f1-6a-package.diff -- . ":(exclude).superpowers" ":(exclude).claude"`.
