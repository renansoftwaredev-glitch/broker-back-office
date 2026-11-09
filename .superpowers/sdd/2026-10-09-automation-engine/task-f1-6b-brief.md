# Task F1-6b: the deal page, new data (LANE 2; M; review: fresh reviewer; re-review: yes)

**Why now (spec §23).** Lane 2's task after F1-9. F1-6a drew the funding deal page (MC screen 1) on the data that existed; F1-2b
(stips, approved messages, offer figures) and F1-3b (the statement reader) are merged now, so F1-6b draws the rest: the Missing band,
the Send dialog, Review on the reader, the offers' new figures, the conditions to fund. Start after Merge F1-9 (and Merge F1-3b), from
the feat that holds them.

**Read first:**
- the funding spec `LEDGER\funding-f1-spec.md` revision 1.7: §14 (stips, what is missing), §15 (approved messages, the Send dialog,
  FN003, FN010), §16.1, §16.4, §16.5 (Review: labels, the person check, flags), §17.0, §17.1 (the deal page, all items, and its 390 px
  rules), §17.6 (R5 offer figures and the rest), §17.7, §20, §21's F1-6b lines, §23's F1-6b row and the lane table;
- `LEDGER\task-f1-6a-report.md` and its reviews (what is built and why), `LEDGER\task-f1-2b-report.md` (all rounds: the approve rules,
  FN010, the cover rule, the plural words), `LEDGER\task-f1-3b-report.md` and `LEDGER\task-f1-3b-review.md` (the reader's actions, FN008,
  M3, M4), `LEDGER\task-f1-5b-review.md`; rulings EN653, EN654, EN702 to EN706, EN716 and the carries below in `LEDGER\progress.md`;
- lane 1 code, read only: `missing.ts`, `src/lib/actions/client-messages.ts`, `offers.ts`, `statements.ts`, `src/lib/funding/offers.ts`
  (cost per $1, the commission estimate), `statements.ts` (`proposeFigures`), F1-1's funding-consents loader, `phases.ts`;
- memories: funding-offer-policy, funding-no-state-rules, three-goals, ux-priority, priority-ai-funding;
- skills: `impeccable`, `accessibility`, `react-best-practices`, `test-driven-development`. AGENTS.md: read
  `node_modules/next/dist/docs/` before writing route code.

**The bar (§17.1 and §23's row):**
- (a) The Missing band on `missingItems` with Ask and Remind, both opening the Send dialog; the Send dialog (§15.2: what goes, to whom,
  when, the reminders; approval is the send; FN003, FN010 and the "already sent" refusal shown in plain words) and Cancel reminders.
- (b) Phase 3 Review on the reader: Read statements (fresh MFA, as opening a file), the five cards with six numbers, page labels,
  scanned pages, confirm and correct with `p_seen_at`, flags, open page, Read again (F1-3b's fixed order: never loses numbers), the
  "None found on pages 1–N" count cards.
- (c) The offer cards' new figures (number over text, "as stated"), the locked fee and commission rows (money grant only), "Most cash ·
  Lowest total cost"; the offer form's new fields (`offer-form.tsx`); the facts line's "lowest cost" (C412).
- (d) Phase 6's conditions to fund (funding-phase stips); the remaining headline rows (§17.1's table: statements not read, numbers to
  confirm).
- (e) C412: Send the application to sign and Cancel reminders in the ⋮; the header's owner and "opened by" where the data exists.
- (f) C414: the contact line and the status-update button read F1-1's funding-consents loader, not consents and contact_dnd directly.
- (g) C428: a staff-emailed application request that a portal sign with other answers left live shows on the deal page and staff void
  it. C429: no Replace button for an application's signer (the database refuses with SG020).
- (h) C433: one source for "application signed" (the deal page's facts.ts and the portal agree; the signing request is the record).
- (i) C455: FN008's `p_seen_at` is a database time the page received (never the browser's clock). C456: in `readStatement` (lane 2's
  reader core), a call that never reached the provider is not charged the full timeout estimate; a test for both cases. C457: a pdfjs
  import failure is told apart from an unreadable file; `READ_WORDS.pages` no longer repeats FN006's words.
- (j) WCAG 2.2 AA (axe clean at 1440 and 390), §17.1's 390 px rules, 200% text, targets; words per §20 (no AI, tool or vendor names in
  user-facing words, no promised results, no state rules; funding offers only to businesses, never by text).

**Scope (lane 2 only):** `src/components/funding/deal/*`, `offer-form.tsx`, the deal page route, `headline.ts`, `facts.ts`, the reader
core's files for C456 and C457 (`statement-scan.ts`, `readStatement`'s file, `READ_WORDS`), `funding-deal.spec.ts` and the specs these
change; unit tests. Screenshots of each phase at 1440 and 390, with and without the money grant, under `LEDGER\design\built\f1-6b\`.

**Out of scope:** every lane 1 file (if an action or read lacks something, stop and hand back); Funding HQ (F1-9); the portal's offer
cards and View (F1-10).

**Extras at dispatch:** branch `feat/lane2-f1-6b` from `refs/remotes/origin/feat/automation-engine` (the head the controller names),
`npm ci`, db reset, `seed:packs`, `demo:seed`; backup `origin/feat/lane2-f1-6b`. Gate (EN501): your own files green; the WHOLE unit suite
once and funding-deal, submissions, funding-money, client-messages, document-link and authorizations specs under the lock (EN688: a game
may be open; e2e `--workers=1`; a failure rerun alone at once; passes alone = load flake, listed; fails alone twice = red, stop and hand
back; a setup error is not a test failure); clear `.next` before typecheck and the e2e; typecheck and lint clean; restore any tracked file
an e2e changed (C420). Never a real model call or the paid statement eval. Lock, never-rules, commits, report (`task-f1-6b-report.md`,
`task-f1-6b-package.diff`): exactly as in `LEDGER\task-f1-5-brief.md`'s "Extras at dispatch".

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.

**Added (EN717):** Read again stays one file per press. F1-3b's accepted gap (a monthly-limit refusal in the milliseconds between the
discard and the second request loses that one summary) is only safe while Read again is per file; a "read all again" control needs a
controller ruling first.
