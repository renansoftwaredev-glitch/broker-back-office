# Task QF-6 report: Enter never sends, lender names stay hidden, the application's Back keeps answers

Lane 1, branch `feat/automation-engine`, from `cd3c3b0a` (equal to `origin/feat/automation-engine` at start). Backup:
`origin/feat/lane1-qf6` (fast-forward only). `feat/automation-engine` was not pushed. Package: `task-qf6-package.diff`.

## Commits

| Commit | What |
|---|---|
| `99be79bb` | test(qf6): failing first: unit, pgTAP and three `*.editor.spec.ts` e2e specs |
| `acafe75b` | fix(qf6): the editor's Enter, the offer card's lender, Back on step 3, the notice; migration `20261112130000_qf6_link_offer_lenders`; types |

12 files, +712 -24 (outside `.superpowers` and `.claude`).

## Root causes (before any fix)

**Row 1, GETPAID-F01 (Enter sends the invoice).**
- `src/components/invoice-editor.tsx:214-217` (at `cd3c3b0a`): `onSubmit` always calls `save(true)`, and the form at `:235` takes the
  browser's submit. "Save and send" (`:614`) is the form's only submit button, so it is the form's default button.
- Enter in a text field is the browser's implicit submission: it fires a click on the default button, which submits the form. A probe
  with real key presses (`page.keyboard`) in all three browsers gave the same events:
  - Enter in a field: `click` on Save and send with `detail = 0`, then `submit` with `submitter = Save and send`.
  - A mouse click on Save and send: `click` with `detail = 1`, then the same `submit`.
  - Keyboard activation of the button also gives `detail = 0`.
- So the fix the brief suggests ("send only when the submitter is Save and send") cannot work: the submitter is Save and send in both
  cases. Only the key itself can be told apart. In the same probe, `preventDefault` on the form's `keydown` for Enter in an input stopped
  the submit in Chromium, Firefox and WebKit, and a click on the button still submitted.
- The coupon field already cancels its own Enter (`:439-444`), which is why Enter there never sent.
- Why Enter sometimes "did nothing" (QA's note on a Change with a coupon): Save and send is `disabled={busy || !options}` (`:614`). A
  disabled default button blocks implicit submission. So Enter does nothing while the editor's options are still loading (a fast Enter
  on ⋮ Change) or while a save is under way. My first e2e draft hit both. The final spec types every field first and waits for the
  options, so the bug shows every time on the old code.
- Every path uses the same component: New invoice and New estimate (`invoice-list.tsx:396-402`, `new-invoice-button.tsx:83`) and ⋮ Change
  (`invoice-list.tsx:406`).

**Row 2, PUBLIC-F04 (offer cards name lenders before consent).**
- `src/lib/vault/link.ts:150` (at `cd3c3b0a`) joins `lenders!inner(name)` into the offers read, and `:173` puts `submissions.lenders.name`
  on every card. No rule is checked.
- Every other lender name on the link and portal goes through `private.link_lender_name`
  (`20261108083845_funding_f1_held_read.sql:20`), which `link_portal_view` uses for items and the accepted lender
  (`20261110142407_funding_f1_offer_fees.sql:56`, `:148`). It is revoked from the service role (`20261108083845:33`), so `link.ts` could
  not call it.
- I checked every other place on the client's pages (`src/lib/vault/`, `src/app/(public)/d/`, `src/lib/funding/portal.ts`,
  `src/components/funding/portal-file.tsx`, `link-page.tsx`, `apply/`):
  - the items' lender and the accepted lender come from `link_portal_view` through the rule;
  - the offers route returns figures only;
  - the page title is the business.
  - The offer cards (title and the three sr-only button labels, `link-page.tsx:343`, `:366`, `:370`, `:393`) were the only leak.

**Row 8, PUBLIC-F03 (Back wipes step 3).**
- `src/components/funding/apply/application-steps.tsx:125` (at `cd3c3b0a`): `go` changes `step`, so step 3's `<form key="need">` (`:303`)
  unmounts.
- Its fields are uncontrolled. They start from `defaultValue`s (`fields.tsx:80`, `:92`, `:332`, `:345`) built from `answers` (`:308-312`),
  and `answers` change only after a successful step 3 save (`:213`). Typed but unsaved values were dropped on Back. The kind and the box
  were lost too.
- Back on step 3 is the only way to leave a typed form unsaved:
  - step 2 has no Back, and its Continue saves;
  - step 4's inputs (uploads, secure numbers) save on their own;
  - step 5's signature is consent over the words shown, which step 4's Continue reloads (C460), so it is left as it is.

**Row 54, PUBLIC-F07 (the notice stays).**
- `saveLater` sets `notice` (`:139`, `:141`), and nothing cleared it on a step change. `go` (`:125-130`) was the place.

## Fixes, by row

| Row | Where | What |
|---|---|---|
| 1 | `src/components/invoice-editor.tsx` (`onKeyDown` on the form) | Enter in an `<input>` is cancelled unless a word is being composed. Buttons, the terms textarea and the coupon field's own Enter work as before. Covers invoice, estimate and ⋮ Change. |
| 2 | `supabase/migrations/20261112130000_qf6_link_offer_lenders.sql` | `public.link_offer_lenders(client, link)`: each published offer of the link's deal (while the deal is the link contact's) with `private.link_lender_name(client, link contact, lender)`, null otherwise. Stable definer, `search_path ''`, revoked from public, anon, authenticated and service_role, then granted to service_role only. It takes the link id, as `link_items_held` does. |
| 2 | `src/lib/vault/link.ts` | The offers read no longer joins `lenders`. The page path reads the names through the new function (only when there are offers) and shows `LINK_COPY.anyLender` ("A lender", `link-copy.ts`) where it gives none. A failed read fails the page; nothing falls back to a name. The disclosure route (`linkOfferFigures`) reads figures only, no names, so its call order is unchanged. |
| 2 | `src/lib/database.types.ts` | `gen:types` added only the function's 5 lines. |
| 8 | `application-steps.tsx` (`back`, `needTyped`) | Back from step 3 keeps the form's amount, purpose, date, kind and box, and step 3 shows them again. A successful step 3 save clears them, so the saved answers show after that. |
| 54 | `application-steps.tsx` (`go`) | `setNotice(null)` on every step change. |

## Tests and counts

**Failing first** (on `cd3c3b0a` plus the tests):
- **Unit:**
  - `tests/unit/payments/invoice-editor-enter.test.ts`: 1 of 2 failed (Enter in a field not cancelled). The other test checks that
    nothing else is cancelled; it passed on both versions.
  - `tests/unit/funding/offers.test.ts`: 1 of 63 failed (the QF-6 test; it read "Lender 10 (Demo)" instead of "A lender").
- **pgTAP:** `supabase/tests/qf6_link_offer_lenders.test.sql`: planned 16, ran 0 (`link_offer_lenders` does not exist).
- **e2e in Chromium, Firefox and WebKit** (`--browser=all` on the repo's own config: lane 1's app on 3100 with the mocks; see Concerns):
  - `funding-link-lenders.editor.spec.ts`: 3 of 3 failed. Before agreeing, each card was titled with the lender's name and both names
    were in the HTML.
  - `invoice-enter.editor.spec.ts`: 9 of 9 failed. After Enter the dialog was gone and "INV-0001 was sent by email." showed.
  - `funding-apply-back.editor.spec.ts`: 6 of 6 failed (1440 by mouse, 390 by touch). In every browser and width:
    - the notice was still there after Back (line 73) and after Continue (82);
    - amount `""`, purpose `""`, box unticked and kind `""` after Back and Continue (78 to 81);
    - step 4 was never reached (88).
  - First drafts of the invoice and apply specs passed or failed for the wrong reasons (an Enter while the options loaded or while a
    refused save was under way; a label tap that does not focus a list in WebKit by touch). I fixed them before the commit and reran
    them on the old code for the counts above.

**After the fix:**
- **Own unit:** 2/2 and 63/63, plus `link-page`, `application-steps`, `portal-page` and `vault/link`: 68/68.
- **pgTAP new:** 16/16.
- **Integration** (they read `linkView` against the real database): `offers.test.ts` and `document-link.test.ts`, 15/15.
- **Own e2e in three browsers:** 18/18 (7.0 min).
- **Whole unit suite, under the lock:** 458 files, 10,418 tests, all passed.
- **`npm run test:db`:** 237 files, 12,911 tests, PASS.
- **Typecheck** (`.next` cleared first): 0 errors.
- **Lint:** `npm run lint` exits 1 on 1 error and 38 warnings. All of them are in the controller's untracked QA-3 scripts under
  `.superpowers/.../design/qa-3/scripts/` (the error: `qa3-crm-conversations.spec.ts:14`, prefer-const). With `.superpowers` left out,
  lint reports 0 problems.
- **Gate e2e: NOT DONE.**
  - I started the Chromium run of my three specs plus `invoices`, `estimates`, `funding-apply`, `funding-portal`, `document-link` and
    `vault` (46 tests; there is no `funding-link` spec, so `funding-portal` and `document-link` stand in for it) under the lock at
    15:50:36Z.
  - At 15:58Z I found VALORANT busy: 3 to 3.5 cores, the machine at 100% CPU.
  - By then 17 had passed, including `funding-apply` 6/6, `funding-portal` 9 of the first 10, `funding-link-lenders` and the first
    invoice test. 4 had failed under the load:
    - `document-link:110`, `estimates:79` and `funding-apply-back:43`: beforeAll timeouts, with Auth's "Processing this request timed out"
      (setup errors);
    - `funding-portal:466` (C470): a 30 s test timeout.
  - The brief bars a gate while a game is busy, so I stopped the run (only my own processes) and released the lock. A waiter checked the
    game every minute until 17:30Z; it was still busy, so I stopped the waiter and am handing back.
  - The run never got through `invoices`, `estimates`, `vault` or the rest of `document-link`.
  - Lane 2's QF-7 now holds the lock, waiting for the game too.
- **`npm run test:e2e:writer`: NOT DONE**, for the same reason.
- **The game during the earlier gate steps:** before the unit suite (15:49 to 15:51Z) and `test:db` (15:44 to 15:49Z) I checked only
  Roblox (idle), not VALORANT, so both may have run under game load. Both passed in full. They can be rerun on a quiet machine with the
  e2e gate.

## Mutants (one per rule, each killed)

| Rule | Mutant | Killed by |
|---|---|---|
| Row 1: Enter in a field never sends | `onKeyDown` taken off the form | unit 1 of 2 failed |
| Row 2, the read: a name only under the rule | the function returns `lenders.name` with no rule (applied to the local database, then the real body put back) | pgTAP 5 of 16 failed; after the restore 16/16 and the grants checked again (anon and authenticated false) |
| Row 2, the page: show what the read allows | `lender: LINK_COPY.anyLender` for every offer | unit 2 of 63 failed |
| Row 8: Back keeps step 3 | step 3 ignores `needTyped` | e2e (Chromium) 2 of 2 failed at lines 78 to 81 and 88 only. The notice checks passed, so this mutant is caught by the row 8 checks alone. |
| Row 54: the notice leaves with the step | `setNotice(null)` taken out of `go` | e2e (Chromium) 2 of 2 failed at lines 73, 82 and 89 only |

## The migration and the current app

- **Name:** `20261112130000_qf6_link_offer_lenders.sql`, after staging's newest `20261112000600`. It adds one function and changes no
  table, column, row, grant or other function. It goes to staging in Release 10, which asks Renan.
- **Release 9 on the new database (between the push and the deploy):** nothing changes for it. Release 9 never calls the new function and
  keeps reading `lenders.name`, so its offer cards still name lenders (the bug) until the deploy. Nothing breaks.
- **Order matters:** the new app on the old database fails. A client's link with published offers (and the lender hub on) would call a
  missing function, and the page would show its error page. A link with no offers would still work, because the read runs only when
  there are offers. So the push must come before the deploy, which is the normal release order.
- **Rollback:** `drop function public.link_offer_lenders(bigint, bigint)`. It is not needed by Release 9.

## Screenshots

All under `LEDGER\design\built\qf-6\`, each with its browser in the name. Before the fix (in `before\`, 21 files):
- `invoice-after-enter-1440-*`: the dialog closed, "INV-0001 was sent by email."
- `estimate-after-enter-390-*`
- `change-after-enter-1440-*`
- `offer-card-before-agree-1440/390-*`: both cards named before agreeing.
- `step3-after-back-1440/390-*`: amount and purpose empty after Back and Continue.

After the fix (33 files):
- the same invoice, estimate and ⋮ Change shots, each with the dialog open and nothing sent; Change also at 390;
- `offer-card-before-agree-*` and `offer-card-after-revoke-1440/390-*`, both reading "A lender";
- `offer-card-shared-1440-*`, the names shown after consent;
- `step3-after-back-1440/390-*`, with the values kept.

## Concerns

1. **The brief's suggested fix for row 1** (a submitter check) cannot work in any of the three browsers: an implicit submission names
   Save and send as its submitter. I fixed the key instead; the probe is in the root cause above.
2. **Other forms whose only submit button sends:** by the same browser rule (Enter in a field clicks the form's only submit button),
   other forms whose single submit button sends should behave the same way. I read the code but did not run them. Two examples:
   - "Request a payment" and "Send a message" (`request-payment.tsx:124`, `:147`; `:185`, `:190`): Enter in the amount or the subject
     should send.
   - The deal page's "Record the revocation" (`link-panel.tsx:693-700`): Enter in the note should record it.

   Out of scope here. They may want the same guard, or a product call on whether Enter should send there.
3. **Two offers both titled "A lender"** give two cards, and their "I choose this offer: A lender" buttons, the same accessible name.
   Each card's figures differ, but a screen-reader user hears two identical headings. I did not invent wording. An ordinal ("A lender,
   offer 2") is a copy decision.
4. **After a revocation** the link shows "A lender" but offers no way to agree again. Staff's copy says a new link is needed. That is as
   designed (FR25), but the client may not know to ask.
5. **Staff-typed text on the client's page:** a lender's condition (stip) title can still name a lender if staff type the name into the
   title. Not part of this rule; noting it only.
6. **QF-7's config:** until QF-7 merges, I ran the editor specs with `npx playwright test -c playwright.config.ts --browser=all` (lane 1's
   own dev server on 3100, the global setup and the mocks; three browser projects, as QF-7's config will have) instead of a copy of
   `qa3.config.ts.txt`. That config has no mocks, and "Save and send still sends" needs the Resend mock.
7. **The QA-3 scripts' lint error** (concern for the controller, not this round's files): see the lint line above.
8. **No SendMessage report:** the brief's never-rule bars messages to other sessions, so I sent none. This file and my final message are
   the report.
9. **C420:** the stopped gate run rewrote 25 tracked `.png` files under `design/built/` (`f1-4`, `f1-5a`, `f1-5b`, `f1-10`, `f1-11`). I
   restored each one by its own path. `ranked.md` and `progress.md` (the controller's changes) were left alone.
10. **Left in the lane 1 database:** the stopped gate run never reached its global teardown, so the e2e owner, "E2E Agency" and possibly
   one spec's "E2E …" client may still be there. The next run's global setup and each spec's beforeAll clean these up as after any
   crashed run.
11. **Still to do before review:**
    - the Chromium gate e2e set, under the lock on a quiet machine: my three specs plus `invoices`, `estimates`, `funding-apply`,
      `funding-portal`, `document-link` and `vault`;
    - `npm run test:e2e:writer` once;
    - optionally, the whole unit suite and `test:db` again, so that no gate step ran beside the game.

    Nothing else is open: the code, the migration, the tests and the backup are in.
