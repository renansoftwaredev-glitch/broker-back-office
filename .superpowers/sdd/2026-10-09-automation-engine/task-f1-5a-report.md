# Task F1-5a report (EN677): the client portal's first pieces

**Lane 2**, `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch `feat/lane2-f1-5` (from origin feat a4554263; upstream
unset). **Not pushed:** one open failure, a lane 1 unit test that C416 breaks on purpose (see Concerns 1). EN525 says it goes to the
controller before any push. The data list for F1-5b / F1-2e "portal reads" is in `task-f1-5-report.md`, with one row added (the
preferences' current state).

## Commits (on a4554263)

| Hash | Subject |
|---|---|
| 32396bdd | test(funding): F1-5a (EN677) failing first: the empty link, the closing line's count, the footer, C416's offers and C423's portal event |
| 34bb45ec | feat(funding): F1-5a (EN677) the client portal's first pieces: the empty link, the dead-link page, the footer, no disclosure-first step |

Package: `task-f1-5a-package.diff` (15 files, +810 -122).

## Bar items and where they live

| Item | Where |
|---|---|
| (b) unfinished application keeps today's page | unchanged: `LinkPage` still draws the link's own requests. A link that asks the application or identity numbers is never "empty" (`nothingAsked`). |
| (c) a link with nothing asked | `src/lib/funding/portal.ts` `nothingAsked(linkView, portalView)`. `page.tsx` passes `empty`, and `LinkPage` shows `LINK_COPY.nothingAsked` ("Nothing to do here right now. We will email you when we need something.") above the footer. |
| (d) C416 | `link-page.tsx` `OfferItem`: figures, computed note and the two choices always show (not expired, no choice yet). **View the lender's disclosure** (`LINK_COPY.openDisclosure`, a link-style button with an icon) shows only with an attached disclosure, under the choice. The figures state from the disclosure route is gone. `LINK_COPY.choiceFirst` dropped. `submissions.spec.ts` (the disclosure test) and `funding-hq.spec.ts:291-298` changed with it. |
| (e) preferences save as built | `src/components/funding/portal-footer.tsx` `Preferences`: **Email and text preferences** (a button with `aria-expanded`/`aria-controls`) opens a form with two yes/no radiogroups: "Emails about other funding options for your business" (email marketing) and "Texts about your file" (sms transactional). Nothing is chosen for the client, since the page cannot read what is on record (the F1-2e row). A half answer is refused in words, with focus on the missing group and `aria-invalid` on it. It posts `/preferences` (`link_preferences_set`). No held boxes (F1-4). |
| footer (§13.2 item 5, apart from the privacy link) | `PortalFooter`: the broker footer line (`portalView.footer`, shown only when the profile has an address), Email and text preferences, and **Close my file** (only on a link with a deal). Close my file is a native modal dialog with §13.6's words. It starts on **Keep my file open**, the first control. Escape and Keep return focus to Close my file. Yes posts `/close {confirm:true}`, then the page shows "Your file is closed." with focus there. |
| (f) fixed strings | `src/lib/funding/link-copy.ts`: 27 new strings; `notActive` and `openDisclosure` reworded; `choiceFirst` removed. Lane 1's `templates.test.ts` claims-checks them (passes). |
| (g) C423 | `src/components/signing-events.tsx`: `portal: "Signed in the portal, no email sent"`. |
| (h) dead-link page | `not-found.tsx`: "This link has expired.", then "A new link goes only to the email we have on file." and **Email me a new link** (`NewLinkRequest` in `portal-footer.tsx`, posting `/new-link`). Every token gets the same "Check your email" answer, with focus moved to it. Nothing says why the link is dead. |
| (j) pure pieces | `portal.ts`: `nothingAsked` and `receivedLine` (the closing line's count: "We received all 7 of your documents; for your privacy they are not shown here again.", "We received 3 of your 7 documents; …", "We received your document; for your privacy it is not shown here again."; null before the first). `LinkPage` counts received and accepted documents, plus uploads in this visit. |
| (i) WCAG 2.2 AA | axe clean on the empty link at 1440 and 390, the open preferences form, the open dialog, the closed state, the dead link at 1440 and 390 plus its answer, and the offers at 1440 and 390. No sideways scroll at 390 and 320 or at 200% text (empty link). Phone action buttons are 44 px: Upload, the file chooser, Confirm, the choices, View the disclosure, the footer, the dialog and Email me a new link. Chips keep their words. `post` moved unchanged to `link-post.ts`, so the footer and the dead-link page share it. |

## Tests (exact counts)

- **Failing first** (before any implementation; `npx vitest run portal.test.ts link-page.test.ts signing-events.test.ts`): 3 files failed.
  `portal.test.ts` could not import (module missing; its 6 tests did not run). link-page: 7 failed, 4 passed. signing-events: 1 failed.
  Total 8 failed, 4 passed (12).
- **My unit files after:** portal 7/7, link-page 11/11, signing-events 1/1, plus templates and form-method: 5 files, 41/41.
- **Whole unit suite, once, under the lock:** 414 files, **9,767 tests: 9,766 passed, 1 failed**. The failure is
  `tests/unit/funding/offers.test.ts` › "Your offers: an offer with a disclosure shows the disclosure first and its figures only after it is
  opened". That is lane 1's file, and its own comment says "until F1-5 (C416)".
- **Typecheck** (`.next` cleared): exit 0. **Lint:** exit 0, 0 errors, 2 warnings, both in untracked `.superpowers` mock files (the same ones
  F1-7 reported). `gen:types`: no diff. Impeccable detector on the changed UI: `[]`.
- **E2e under the lock** (`.next` cleared, 1 worker), final run on the committed code: funding-portal (new, 3 tests), document-link,
  submissions, funding-hq, funding-money and authorizations: **38/38 passed** (4.5 min).
  - Earlier runs: run 1 failed in setup because I did not run `seed:packs` after the db reset (my miss). Run 2: 36 passed, 1 failed (my
    test caught the file chooser at 36 px on a phone, now fixed), 1 did not run.
  - document-link's first upload twice ran past its 5 s wait when started from a cleared `.next`. Both upload routes are built on first use:
    2.6 s plus 1.5 s even warm, and both answered 200. That one wait now takes `PAGE_LOAD_MS`, per Task 92-12's rule.
  - funding-portal and document-link together, cold: 12/12. No tracked file changed by the runs (C420 checked).
- **Lock:** taken 06:02:52Z with noclobber and a holder line, released 06:42:04Z. Before it: CPU 32% average over 1 minute, no game running
  (only the Riot client's background service).
- **Db reset** of the lane 2 stack, then `seed:packs` (14 packs). `demo:seed` was not run.

## Mutants (one per rule, each killed)

| # | Mutant | Killed by |
|---|---|---|
| M1 | `nothingAsked` ignores the details request | portal.test (1 failed) |
| M2 | "all received" needs received > total | portal.test |
| M3 | the privacy pronoun follows total, not received | portal.test |
| M4 | a line before the first document arrives | portal.test |
| M5 | C416 undone: the choice waits for the disclosure | link-page.test |
| M6 | the empty link ignored | link-page.test |
| M7 | the closing count leaves out accepted documents | link-page.test |
| M8 | Close my file on a link with no deal | link-page.test |
| M9 | no broker footer line | link-page.test |
| M10 | the portal event unworded | signing-events.test |
| M11 | the preferences answers swapped | e2e funding-portal (consent rows) |
| M12 | a half answer posted | e2e funding-portal |
| M13 | Close posts without `confirm: true` | e2e funding-portal |
| M14 | the page never offers Close my file | e2e funding-portal |
| M15 | the page never says nothing asked | e2e funding-portal |
| M16 | Email me a new link posts to the wrong route | e2e document-link |
| M17 | (removing an explicit focus on Keep) **survived**: the native modal already focuses its first control, so that code was redundant and is deleted | — |
| M17b | the destructive button first in the dialog | e2e funding-portal |

## Screenshots

`LEDGER\design\built\f1-5a\`: `empty-link-1440.png`, `empty-link-390.png`, `dead-link-1440.png`, `dead-link-390.png`,
`dead-link-sent-390.png`, `offers-1440.png`, `offers-390.png` (an attached disclosure, no gate), `preferences-390.png`,
`close-dialog-390.png`, `closed-390.png`.

## Concerns

1. **Lane 1 test to update (open failure, EN525):** in `tests/unit/funding/offers.test.ts:548-555`, the test "an offer with a disclosure
   shows the disclosure first…" must now expect the figures, both choices and `LINK_COPY.openDisclosure`. C416 breaks it on purpose. I
   kept `LINK_COPY.offerDisclosureLead`, unused, with a `shortcut:` comment only because that test names it, so typecheck stays clean.
   Drop the key with the test's update. The backup push waits for your word.
2. The footer shows on every `/d/` link with a deal, including a credit-repair link (on hold), where "Emails about other funding options"
   would not fit. No pack check exists in today's link data.
3. The preferences form cannot show what is on record, so the client answers both questions every time. F1-5b can preselect once F1-2e
   returns the two consents (added to `task-f1-5-report.md`).
4. The words under the offer cards stay as built ("Acceptance itself happens with the lender"). §13.2's "Choosing here tells us your
   pick. You accept the offer with the lender, on its own contract." belongs to F1-5b's offers section.
5. The footer line's phone reads "+1 555 555 0100" for the fixture's 555 number: that is `formatPhone` (lane 1 `footer.ts`), as built.

## EN679 follow-up (2026-11-08): the lane 1 test, then the push

- **Commit 30d68ca8** test(funding): F1-5a (EN679): an offer with a disclosure shows its figures and choices at once (C416). This uses EN679's
  one-time exception: `tests/unit/funding/offers.test.ts:548-555` now expects an offer with an attached disclosure to show its figures,
  both choices and `LINK_COPY.openDisclosure` at once.
  - `LINK_COPY.offerDisclosureLead` and its shortcut comment are dropped.
  - Its one other user was my own e2e line (`submissions.spec.ts`, which checks the old lead is gone). That line now checks the literal words.
  - No other lane 1 file was touched. Line 540's comment in offers.test.ts ("the page still opens the disclosure first until F1-5 (C416)")
    is outside the allowed range and is now stale.
- **Alone, before the lock:** offers.test.ts plus every unit file that uses `LINK_COPY` (link-page, portal, templates, vault/link):
  5 files, 109/109 passed.
- **Under the lock**, held 08:21:47Z to 08:28:12Z after Merge F1-2d's gate released it. The waiter took the lock with noclobber; CPU was
  17% average over a minute and no game was running.
  - Whole unit suite: **414 files, 9,767/9,767 passed** (concern 1 is closed).
  - Typecheck (`.next` cleared): exit 0. Lint: exit 0, 0 errors (the same 2 warnings, in untracked `.superpowers` files).
  - `submissions.spec.ts` (changed), cold: 12/12 passed. No tracked file changed by the run.
- **Pushed:** the backup branch `origin/feat/lane2-f1-5` at 30d68ca8, a new branch with no force. feat, main and staging were not touched.
- **Package refreshed:** `task-f1-5a-package.diff` (a4554263..30d68ca8, 16 files, +811 -128).
- Concerns 2 to 4: per EN679, the pack check and the consents on record go to F1-2e's input; the offer cards' line goes to F1-5b.

## Fix round 1 (EN682, 2026-11-08), on 30d68ca8

**Commits:**
- 87e4b93f test(funding): F1-5a fix round 1 (EN682) failing first
- 5ecb2f59 fix(funding): F1-5a fix round 1 (EN682): rates and STOP words on the texts question, bad replies handled, the Close dialog held
  while posting, the missing question shown, the panel under its toggle

Backup `origin/feat/lane2-f1-5` fast-forwarded 30d68ca8..5ecb2f59. Package `task-f1-5a-package-fix-1.diff` (30d68ca8..HEAD, 6 files).

| Finding | Fix | Where |
|---|---|---|
| I1 | `LINK_COPY.prefTextsHint` "Message and data rates may apply. Reply STOP to stop." sits under the texts legend (the legend is unchanged). The texts radiogroup's `aria-describedby` names it; the email question carries no texts words. Lane 1's `templates.test.ts` claims-checks it (passes). | `link-copy.ts`, `portal-footer.tsx` (`QUESTIONS` gains `hint`) |
| M3 | `.catch(() => ({ ok: false, message: <failed words> }))` on the preferences, close and new-link posts: a reply that is not ours shows the page's own words and frees the button | `portal-footer.tsx` |
| M4 | the dialog's `onCancel` prevents Escape while `busy`, and Keep my file open is disabled while `busy`, so a failure lands in the open dialog | `portal-footer.tsx` `CloseFile` |
| M5 | a question left unanswered shows `LINK_COPY.prefMissing` "Choose yes or no." under its legend (in the radiogroup's `aria-describedby`) until it is answered | `link-copy.ts`, `portal-footer.tsx` |
| M7 (a) | new `tests/unit/funding/portal-page.test.ts`: awaits the page with lane 1's reads stood in for. A link that asks only for the application, or only for the identity numbers, is not empty; a link that asks nothing is. | test only |
| M7 (b) | the new-link sameness check also presses for `Doc_link_fixture_token` padded to 43 characters, a well-formed token never issued, which reaches the database | `document-link.spec.ts` |
| M8 | the panel sits between the toggle and Close my file in one flex-wrap row (`basis-full` when open), so it opens directly under its toggle and Close my file follows it; closed, the two buttons share the row as before | `portal-footer.tsx` `PortalFooter` |

Not in this round, per EN682: M1 and M2 go to F1-5b (C431), M6 stays, M9 stays carried.

**Failing first (counts):**
- Unit, before the fix: `link-page.test.ts` 2 failed, 11 passed (the hint, the panel's place). `portal-page.test.ts` 2/2 passed: it is a
  guard for a code path that already worked, and its mutant F4 is killed.
- E2e under the lock, before the fix: funding-portal plus document-link gave 10 passed, 1 failed (the preferences test: `prefMissing` did
  not exist), 2 did not run (serial). Alone, the new "a reply that is not ours" test failed: the status stayed "" (stuck).
  document-link's well-formed-token press passed on the old code, as expected for a coverage gap.

**Mutants (each killed):**
- Unit:
  - F1, the texts hint gone: link-page 1 failed.
  - F2, the hint not tied to its question: link-page 1 failed.
  - F3, the panel after Close my file: link-page 1 failed.
  - F4, page.tsx drops the application and identity flags: portal-page 1 failed.
- E2e:
  - F5, no catch on the preferences post: 1 failed.
  - F6, the dialog dismissed while posting: 1 failed.
  - F7, no visible mark on the missing question: 1 failed.
- M7 (b) is a test addition against lane 1's route, so it has no lane 2 code to mutate.

**Gate:**
- **Lock:** held 08:41:41Z to 08:56:41Z, taken with noclobber; CPU 19% average, no game running.
- **Whole unit suite:** 415 files, **9,771/9,771 passed**.
- **Typecheck** (`.next` cleared): exit 0. **Lint:** exit 0 (0 errors; the same 2 warnings in untracked `.superpowers` files).
- **E2e cold:** funding-portal (4), document-link (9) and submissions (12): **25/25 passed**. No tracked file changed by the runs.

**Screenshots refreshed** in `design\built\f1-5a\`. The one that changed is `preferences-390.png`: the panel under its toggle, the rates and
STOP line under the texts question, and Close my file after the panel. The others were retaken by the same runs and are unchanged.
