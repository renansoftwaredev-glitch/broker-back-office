# Task F1-11: lane 2's last F-1 follow-ups: the deadlines off both HQs, the fee on the offer cards, the demo's signed text (LANE 2; S; review: fresh reviewer; re-review: yes)

**Why (EN757, EN758, EN759).** The last lane 2 task of F-1. **C477's fee line is a release condition: it must be on feat before anything
goes to staging or main.** It runs in two parts, because part B reads what lane 1's F1-2j adds:
- **Part A** starts now, from origin feat 4970eb18 (Merge F1-8).
- **Part B** starts when the controller says Merge F1-2j is on feat. Then rebase onto it and build part B on the same branch.

Hand back after part A, with a part A report section. The controller sends part B as a follow-up message.

**Read first:**
- the funding spec `LEDGER\funding-f1-spec.md` revision 1.7: §13.2 (the fee row), §13.5 (what the client sees), §17.1 (the Missing band),
  §17.2 (Funding HQ), §20 (words);
- rulings EN756 to EN759 and carries C477 to C483 in `LEDGER\progress.md`;
- `LEDGER\task-f1-8-review.md` (M2, M3, "The follow-ups" C472 bullet, the C473 paragraph), `LEDGER\task-f1-8-rereview.md` (N1),
  `LEDGER\task-f1-2j-brief.md` (what lane 1 adds), `LEDGER\merge-f1-8-report.md`;
- memories: funding-no-state-rules, deliver-what-we-promise, three-goals;
- skills: `impeccable`, `accessibility`, `react-best-practices`, `test-driven-development`. AGENTS.md: read `node_modules/next/dist/docs/`
  before you change route or page code.

**Part A (now):**
- (a) **C482 (EN757; Renan: "Remove them"):**
  - Funding HQ's Needs you loses the state deadline lines, their buttons, and the "deadlines that do not apply" list
    (`src/app/(app)/clients/[clientId]/funding/(hq)/page.tsx`).
  - Agency HQ's Needs you loses its "deadline" line (`src/app/(app)/hq/page.tsx`, the `state_deadlines_due` read; `src/lib/hq/attention.ts`'s
    `DeadlineNeed` and `needsYou`'s deadline argument; the `deadline` kind in `attention-list.tsx` if nothing else uses it).
  - Delete `src/components/funding/deadlines.tsx`. Keep `src/lib/funding/deadlines.ts`: lane 1's `actions/rules.ts` and integration still
    import it.
  - `tests/e2e/deadlines.spec.ts`: keep only what still applies (if nothing, delete it) and add a check that neither HQ shows a deadline.
    Update `funding-hq.spec.ts`, `hq.spec.ts` and the unit tests.
  - No other screen may still link to `#needs` for deadlines.
- (b) **C478, lane 2's line:** step 5 reloads its lines on a 409 `BOXES` as it does on `CHANGED`, so a box added after the page loaded is
  shown before Sign and send. Unit and e2e.
- (c) **C480, lane 2's part (F1-8 M3), from `band.ts:84` and `:94`:**
  - put live Requested lender conditions in the stips press, even while a catalogue request makes the item read asked;
  - count `stipItem` over live conditions only (not ended ones).
  - Unit, and an e2e: a co-owner deal with "Photo ID, owner 2 of 2" open, plus a lender's photo ID condition Requested. The condition can
    be asked from the band.
  - Remind's template is part B: it depends on F1-2j's finding.
- (d) **C483 (F1-8 N1):** the seed caps each history file's close and its move to Funded at now. Add a Jan 1 clock to the date-plan unit,
  and an "after now" check to the demo e2e's order query.

**Part B (after Merge F1-2j; the controller sends it):**
- **C477's fee line (release condition):** the portal's offer cards show "Our fee, as you agreed" with the agreed terms only where a fee
  will be billed, from F1-2j's new fields. Otherwise they show "No fee" with its reason in plain words. Never a commission. Unit and e2e.
- **C479:** the demo seed calls the real signed-text builder from F1-2j's pure module, so View shows the permissions' scope lines.
- **C480's rest:** Remind's template, as F1-2j's report says.

**Scope (lane 2 only):** the HQ pages and their components, `attention.ts`, `attention-list.tsx`, the portal page and step 5, the offer
cards, `band.ts` and the deal page's band, `scripts/demo-data.ts`, `scripts/seed-demo.ts`, `docs/demo.md`, the e2e and unit files named
above. **Out of scope:** every lane 1 file. If a read lacks something, stop and hand back.

**Extras at dispatch:**
- **Branch:** `feat/lane2-f1-11` from `refs/remotes/origin/feat/automation-engine` (4970eb18); `npm ci` if needed; db reset; `seed:packs`;
  `demo:seed`. Backup `origin/feat/lane2-f1-11`.
- **Gate (EN501), for each part:**
  - your own files green;
  - under the lock: the WHOLE unit suite once, then the e2e specs `funding-hq`, `hq`, `deadlines` (if kept), `funding-deal`,
    `funding-portal`, `funding-apply`, `document-link`, `demo-funding` and `navigation`. Rules EN688: e2e `--workers=1`; a failure is rerun
    alone at once; passes alone = load flake; fails alone twice = red; a setup error is not a test failure;
  - clear `.next` before typecheck and the e2e;
  - typecheck and lint clean;
  - `demo:seed` and `demo:reset` twice;
  - C420 restores.
- **Lock, never-rules, commits, report** (`task-f1-11-report.md`, `task-f1-11-package.diff`; screenshots under
  `LEDGER\design\built\f1-11\`): exactly as in `LEDGER\task-f1-5-brief.md`'s "Extras at dispatch". Lane 1's F1-2j may hold the lock: wait
  for it.

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.

**Added (EN769, for part B; from `LEDGER\task-f1-11-review.md` and `LEDGER\task-f1-2j-review.md`):**
- **F1-11 review M1:** on a co-owner deal, the card must not say "Asked on Dana's link · for the application and Example Capital" while
  the lender's condition is not on the link. Say the lender's item is not asked yet, beside its Ask button.
- **F1-11 review M2:** after a BOXES refusal:
  - step 5's words no longer say "open the page again" (that would lose the typed name and ticks);
  - the added box is marked as new and gets focus, or a live message names it (WCAG 3.3.1).
- **F1-11 review M3:** a lender's condition asked on a link that has since expired, while a catalogue request makes the item read asked,
  can be asked again.
- **F1-11 review M6:** a unit test of the seed's use of `fundedAt` (the close and the move to Funded capped at now), not only the e2e line.
- **F1-2j review M2 with C480's rest:** Remind's template follows F1-2j's key-by-key rule, and the Send dialog previews the email that
  actually goes.
- **C477's words (EN762):** the "about $X if $Y is funded" figure only for an amount-funded basis or a flat fee; any other basis gives the
  rate and its basis without an "about" figure. F1-2j's `offerFees` gives `amountCents` per offer.
- Lane 1 reads you need are on feat at 0bc1a21d (Merge F1-2j): `portal.offerFees` (billed, reason, terms, agreedOn, amountCents),
  `@/lib/vault/link-text` (`describeScope`, `signedApplicationText`), `client_message_approve`'s documents-email switch.
