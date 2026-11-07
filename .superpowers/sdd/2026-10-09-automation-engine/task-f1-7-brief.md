# Task F1-7: consent and footer screens (LANE 2; S; review: fresh reviewer; re-review: no)

**Why now (EN638, EN660).** F1-1 is merged (origin feat 33368150): the consent loader, the four staff opt-out actions and the footer
function exist, but no screen shows them yet. F1-7 draws them. F1-6a is merged first (Merge F1-6a, EN659); start from the feat that
holds it.

**Read first:**
- the funding spec `LEDGER\funding-f1-spec.md` revision 1.5:
  - §7 whole (the consent ledger: what the card shows, the four opt-outs, scope in words);
  - §9 whole (the footer line, where it appears, warn first and refuse only marketing: revision 1.2, I7);
  - §17.5 (settings and compliance screens), §17.7 (accessibility and phones), §20 (words);
  - §23's F1-7 row, the lane file table ("No file in both lanes") and the "MC's pieces" table's last row;
- memories: funding-offer-policy (businesses only; never by text), funding-no-state-rules (no state warnings anywhere);
- F1-1's code, read only (lane 1 files; never edit them): `src/lib/data/funding-consents.ts` (`loadFundingConsents`),
  `src/lib/actions/consents.ts` (`stopFundingEmails`, `stopTexts`, `stopCalls`, `stopSharing`), `src/lib/funding/footer.ts`
  (`fundingFooter`, `loadFundingFooter`, `FOOTER_MISSING`), `src/lib/funding/authorizations.ts` (`AUTH_KIND_LABELS`);
- today's screens: the contact page `src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx` and its sections
  (F1-6a touched `contact-sections.tsx`), Funding → Broker profile (`.../funding/profile/page.tsx`,
  `src/components/funding/broker-profile-form.tsx`), the partner portal pages under `src/app/(public)/partners/[code]/**`;
- `LEDGER\design\direction.md` (plain words, chips with words, WCAG 2.2 AA, stacked at 390 px) and look C's family
  (`LEDGER\design\mock-funding-c.html`) for cards, buttons and type;
- skills: `impeccable` (UI build and polish), `accessibility`, `react-best-practices`; the Next.js guide in
  node_modules/next/dist/docs/ before writing a layout, page or server action call.

**The bar:**
- (a) a funding client's contact page shows one card, "Consent and permissions", with every §7.1 row: for each channel and purpose
  the state in force, since when, how (source) and the evidence in words; then every authorization with its kind, its scope in
  words (§7.4: "Business lenders Trifecta chooses with you" for a class grant, each lender by name for a lender grant), the text
  version, given on, revoked on, and a link to each text exactly as shown;
- (b) the card's four opt-outs ("Stop emails about other funding", "Stop texts", "Stop calls", "Stop sharing with lenders") call
  F1-1's actions, each after a short confirm that says in plain words what stops; the card shows the new state at once; an action's
  refusal shows its message; the buttons show only to members the actions allow (read what the actions check; never widen it);
- (c) a contact of a client that is not on the funding pack sees no new card (nothing changes for other packs);
- (d) Broker profile shows the footer line live under the address and phone fields (the same `fundingFooter` the emails use, so the
  preview never differs from what is sent), with **Copy the ad footer**; while the address is empty, a warning in I7's words (ruling
  EN660): funding marketing emails will not go, and other funding emails go without the line (§17.5's older sentence "Funding emails
  will not go until these are filled" is wrong since I7: do not use it);
- (e) the partner portal pages (`src/app/(public)/partners/[code]/**`) end with the same footer line and the privacy policy link
  when the broker profile has them; with no address, no footer line (the page still works);
- (f) WCAG 2.2 AA (axe clean at 1440 and 390), no sideways scroll at 390 px, 200% text, every chip has words, targets at least 24 px
  and 44 px for phone action buttons, the confirm is a modal dialog that returns focus to its button;
- (g) words follow §20: no AI, tool or vendor names; no promised results; no state rules or state warnings (funding-no-state-rules).

**Scope (lane 2 only, per §23's file table):**
1. The consent card component(s) under `src/components/funding/**` and its place on the contact page (only for a funding client).
2. Broker profile: the footer preview, Copy the ad footer, the missing-address warning (`broker-profile-form.tsx` and the
   profile page under `FUND/**`).
3. The partner portal pages' footer: one layout (or the existing shared piece) under `src/app/(public)/partners/**`; pages and
   layout only.
4. e2e (lane 2 owns every e2e file): the card on a funding contact (each row kind, one opt-out end to end with its confirm, the
   state shown after, a non-funding contact with no card), the broker profile preview and copy (with and without an address), a
   partner page's footer; axe at 1440 and 390 in each.
5. Screenshots (Renan wants to see results): the card (1440 and 390), Broker profile with and without an address, a partner
   page's footer, under `LEDGER\design\built\f1-7\`.

**Out of scope:** any lane 1 file (F1-1's loader, actions, footer function, migrations, `database.types.ts`); the portal's
preferences and Close my file (F1-2a data, F1-5 screen); the deal page's contact line (C414 is F1-6b's); any new consent rule.
If the card needs data the loader does not give (for example a lender's name for a lender grant), read it in the page with the
member's own session; if that is not possible without a lane 1 change, stop and hand back to the controller.

**Extras at dispatch:**
- **Branch.** Lane 2: in `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, `git fetch`, then
  `git switch -c feat/lane2-f1-7 refs/remotes/origin/feat/automation-engine` (the feat that holds Merge F1-6a), then `npm ci`.
  Ports 563xx, app 3200. Backup `origin/feat/lane2-f1-7`. Push only your backup branch: fast-forward only; never feat, main or
  staging; never force. Never stage the skip-worktree files `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts`.
- **Tests failing first** where logic exists (the scope-in-words text, which rows show, who sees the buttons, the warning rule),
  with the failing counts recorded; one mutant per rule, each killed.
- **Gate (EN501).** No whole gate before review. Hand back with: your own files green; the WHOLE unit suite once under the lock;
  the e2e specs you add or change plus the funding and contact specs under the lock (clear `.next` before typecheck and before
  the e2e); typecheck and lint clean; no gen:types change.
- **Lock (EN493).** `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`: take it atomically (noclobber) with a holder line.
  Never overwrite or remove another's lock. Wait with an until-loop in a background bash; do not hand back while waiting. Outside
  the lock, single test files only. An open failure goes to the controller before any push (EN525).
- **Never:** `git add -A`; stage `.superpowers/`, supabase/config.toml, tests/unit/scripts/demo-safety.test.ts, a line-endings-only
  `database.types.ts`, `client-audits/`, `reports/`, `research_notes/`, `.impeccable/`, `docs/design/slogan-options.png`,
  `docs/screenshots/` or `scripts/walkthrough/`; read .env.local, .demo/login.md or client-audits/; kill processes you did not
  start; a bare git stash; send messages to other sessions.
- **Commits.** Write each message in a no-BOM file and commit with `git commit -F`, ending with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Report.** Write `LEDGER\task-f1-7-report.md` (if refused, put it in the hand-back): commits; each bar and scope item and where
  it lives; tests with exact counts; failing-first evidence; mutants; the screenshots' paths; concerns. Package:
  `git diff <base>..HEAD --output=LEDGER\task-f1-7-package.diff -- . ":(exclude).superpowers" ":(exclude).claude"`.
