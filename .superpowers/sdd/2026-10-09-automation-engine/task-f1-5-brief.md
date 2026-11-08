# Task F1-5: the client portal (LANE 2; M; review: fresh reviewer; re-review: yes)

**Why now (EN638, spec §23).** F1-2a is merged (origin feat 5195d027) and F1-7 too (a4554263): the link's data, its tokens, the
answers and the portal's reads exist. F1-5 draws the client's file view on `/d/[token]` as MC's screen 3. Start from the feat that
holds Merge F1-7.

**Read first:**
- the funding spec `LEDGER\funding-f1-spec.md` revision 1.6: the 1.6 note; §13 whole (13.1 to 13.6); §14.3 and §14.4 (what is
  missing, the first requests); §17.0 (the client's five stops, `clientPhase`), §17.3 (the portal layout), §17.6 (look C notes),
  §17.7 (accessibility and phones), §20 (words); §23's F1-5 row, the lane file table and the "MC's pieces" table;
- rulings EN662, EN673 and carries C416, C423, C425 in `LEDGER\progress.md`;
- memories: funding-offer-policy (businesses only; never by text), funding-no-state-rules (no state warnings anywhere);
- lane 1 code, read only (never edit it): `src/lib/vault/link.ts` (`portalView`, `PortalView`, the link reads and saves),
  `src/app/(public)/d/[token]/*/route.ts` (answers, details, close, preferences, new-link, offers, files), `src/lib/funding/phases.ts`
  (`clientPhase`, `CLIENT_STOPS`, `clientStopWords`), `src/lib/funding/templates.ts`;
- today's page: `src/app/(public)/d/[token]/page.tsx`, `layout.tsx`, `not-found.tsx`, `error.tsx`, `src/components/funding/link-page.tsx`,
  `src/lib/funding/link-copy.ts` (`LINK_COPY`), and `src/components/signing-events.tsx` (staff event list);
- `LEDGER\design\direction.md` and look C (`LEDGER\design\mock-funding-c.html`); MC's screen 3 where §17.3 points;
- skills: `impeccable`, `accessibility`, `react-best-practices`; the Next.js guide in node_modules/next/dist/docs/ before writing a
  page, layout or server action call.

**The bar:**
- (a) Once the application is signed, `/d/[token]` shows the file as §13.2 draws it, top to bottom: the header, the sentence from
  §13.3's status words (records first, `clientPhase`) with the specialist card, the client's route (five stops, "You are here" on the
  current one, a stop behind it done with its words: **no "passed" state**, EN673), the sections current phase first (Your offers,
  Still needed titled by who asked, What you signed with **View** showing the exact text version, the one closing line with counts
  and kinds only), the footer (broker footer line, privacy link, Email and text preferences, Close my file).
- (b) While the application is unfinished the page keeps what it shows today for steps 2 to 5 (F1-4 rebuilds those screens).
- (c) A link with nothing asked shows "Nothing to do here right now. We will email you when we need something." (EN673 (6)).
- (d) Offers: no disclosure-first step; drop it in `link-page.tsx` and `LINK_COPY.choiceFirst` (C416); **View the lender's
  disclosure** only when staff attached one; choosing never waits on it; `submissions.spec.ts:390-460` changes with it.
- (e) The preferences page saves as built (`link_preferences_set`); the held boxes come with F1-4 (EN673 (4)), not here.
- (f) The portal's fixed strings live in `src/lib/funding/link-copy.ts` (lane 1's `templates.test.ts` claims-checks them, I10).
- (g) `src/components/signing-events.tsx` words the new `portal` event kind "Signed in the portal, no email sent" (C423).
- (h) The dead-link page per §13.1 (no word about why; a new-link request as built).
- (i) WCAG 2.2 AA (axe clean at 1440 and 390), no sideways scroll at 390 px, 200% text, chips with words, targets at least 24 px and
  44 px for phone action buttons; words per §20: no AI, tool or vendor names, no promised results, no state rules or warnings;
  funding offers only to businesses.
- (j) `src/lib/funding/portal.ts`: the pure pieces the page needs (which sections, in which order, the closing line's counts), with
  unit tests.

**Scope (lane 2 only, per §23's file table):** the `/d/[token]` page, layout, not-found and error; `src/components/funding/link-page.tsx`
and new portal components under `src/components/funding/**`; `src/lib/funding/portal.ts`; `src/lib/funding/link-copy.ts`;
`src/components/signing-events.tsx` (one word list entry, C423); e2e `funding-portal.spec.ts`, `document-link.spec.ts`,
`submissions.spec.ts` (the C416 range); unit tests of `portal.ts`. Screenshots (Renan wants to see results): the file view at each
phase that has data in the demo or a fixture (Documents, Lenders, Offers, Funded) at 1440 and 390, the empty link, the dead link,
under `LEDGER\design\built\f1-5\`.

**Out of scope:** every lane 1 file (if the page needs data `portalView` does not give, stop and hand back to the controller);
the application steps' screens and the held boxes (F1-4); the signing certificate's words (lane 1, C425); the deal page (F1-6b).

**Extras at dispatch:**
- **Branch.** Lane 2: in `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, `git fetch`, then
  `git switch -c feat/lane2-f1-5 refs/remotes/origin/feat/automation-engine` (the feat that holds Merge F1-7; check it is a4554263 or
  newer), then `npm ci`, then a db reset of the lane 2 stack. Ports 563xx, app 3200. Backup `origin/feat/lane2-f1-5`. Push only your
  backup branch: fast-forward only; never feat, main or staging; never force. Never stage the skip-worktree files
  `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts`.
- **Tests failing first** where logic exists (section order, status words, stop states, the closing line, the empty link), with the
  failing counts recorded; one mutant per rule, each killed.
- **Gate (EN501).** No whole gate before review. Hand back with: your own files green; the WHOLE unit suite once under the lock; the
  e2e specs you add or change plus funding-money, funding-deal, authorizations, client-messages and vault under the lock (clear `.next`
  before typecheck and before the e2e); typecheck and lint clean; no gen:types change. After any e2e, restore tracked files the run
  changed (`git checkout --`), never commit them (C420).
- **Quiet machine.** Heavy runs only with no game running and CPU under about 50% for a minute.
- **Lock (EN493).** `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`: take it atomically (noclobber) with a holder line.
  Never overwrite or remove another's lock. Wait with an until-loop in a background bash; do not hand back while waiting. Outside
  the lock, single test files only. An open failure goes to the controller before any push (EN525).
- **Never:** `git add -A`; stage `.superpowers/`, supabase/config.toml, tests/unit/scripts/demo-safety.test.ts, a line-endings-only
  `database.types.ts`, `client-audits/`, `reports/`, `research_notes/`, `.impeccable/`, `docs/design/slogan-options.png`,
  `docs/screenshots/` or `scripts/walkthrough/`; read .env.local, .demo/login.md or client-audits/; kill processes you did not
  start; a bare git stash; send messages to other sessions.
- **Commits.** Write each message in a no-BOM file and commit with `git commit -F`, ending with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Report.** Write `LEDGER\task-f1-5-report.md` (if refused, put it in the hand-back): commits; each bar and scope item and where it
  lives; tests with exact counts; failing-first evidence; mutants; the screenshots' paths; concerns. Package:
  `git diff <base>..HEAD --output=LEDGER\task-f1-5-package.diff -- . ":(exclude).superpowers" ":(exclude).claude"`.

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.
