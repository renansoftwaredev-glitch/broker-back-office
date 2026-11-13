# Task QF-6 fix round 1 report

Lane 1, `feat/automation-engine`, on top of `3000f1b6`. Backup `origin/feat/lane1-qf6` (fast-forward only); `feat` was not pushed.
Package: `task-qf6-fix1-package.diff` (`acafe75b..HEAD`, outside `.superpowers` and `.claude`).

## Commits

| Commit | What |
|---|---|
| `69900069` | test: failing first for items 1, 2, 3, 4, 5 and 6 (unit and e2e) |
| `d50e2401` | fix: the shared Enter guard on five forms and the dropdowns; numbered offer titles; the older page redraws; C510 |
| `391c8ec4` | test: the unit cancel checks are soft, so a form that sends on Enter also fails on what it sent (M4) |
| `d90d0aec` | test: failing first for item 8 (EN804) |
| `ba79c9de` | fix: EN804, a lender's disclosure waits for the client's consent |
| `2a92ad5d` | test: the gate's fixes to the lenders and apply-back specs (EN805 resume; test code only) |

## Each item and how it was fixed

**1. I1, Enter on a dropdown.**
- The editor's guard now also cancels Enter on a `<select>`, through the shared handler (item 2). This covers "Add a saved item" and
  "How often".
- Unit: one line per dropdown. e2e: a new test in `invoice-enter.editor.spec.ts`:
  1. Make a draft, open ⋮ Change.
  2. Tab from the price to "Add a saved item" and press Enter.
  3. Choose Repeat, press the "How often" label to focus it, and press Enter.
  4. Check nothing was saved, sent or recorded; after a reload the invoice is still a Draft at $200.00, and the Activity shows nothing.
- What I found: a probe with real keys (Chromium headless shell, full Chromium headless, Firefox and WebKit, all on Windows) shows that
  Enter on a focused, closed `<select>` submits nothing in any of them. Enter on a checkbox or a radio does submit.
  - So the dropdown e2e step cannot fail first here. The guard on dropdowns is a safeguard, as the brief asked.
  - The reviewer's expectation came from Blink's source for other platforms; I could not run a headed browser on this machine while the
    game was running.
  - Cost (the reviewer's note): on a Mac, Enter no longer opens a focused dropdown; Space and the arrow keys still do.

**2. The same bug in four more forms.** One shared handler, `stopEnterSubmit`, in `src/components/use-submit.ts`. It cancels Enter in an
`<input>` or on a `<select>`, but not while a word is being composed. It is used as `onKeyDown={stopEnterSubmit}` on:
- the invoice editor (it replaces the editor's own handler);
- Request a payment and Send a message (`request-payment.tsx`);
- Record the revocation and Send back to the client (`link-panel.tsx`).

A textarea's new line, a button's own Enter and a real click are unchanged.

Each form has unit lines in `tests/unit/forms/enter-never-sends.test.ts` and an e2e step:
- `contact-forms-enter.editor.spec.ts` (new): Request a payment (Enter in Amount, in "What it is for" and on Email) and Send a message (Enter
  in the Subject).
- `funding-link-lenders.editor.spec.ts`: the revocation's note and "Why replace Bank statements".

Every one checks after a reload that nothing was sent or recorded, then that the button does send. Flow: I checked each result in its own
place after a reload in the specs:
- the request on the contact's Activity ("Payment request: Duct sealing · Sent") and in its Invoices;
- the message on the Activity ("Visit booked · Sent");
- the revocation on the link panel ("No longer in force") and on the client's page (cards unnamed again);
- the sent-back document on the panel ("Asked to replace", "Reason given: Page 2 is missing") and the reason on the client's page.

**3. M2, two identical cards.**
- An offer with no lender name reads "Offer {n} from a lender" (`LINK_COPY.anyLender`). `n` is the card's place among the offers shown,
  from 1, passed from `offers.map` in `LinkPage`.
- The view now carries `lender: null` for such an offer (`OfferView.lender: string | null`), and the card's three hidden button labels
  repeat the title. A named card keeps the lender's name.
- Unit: `link-page.test.ts`. e2e: the lenders spec checks both titles and "I choose this offer: Offer 2 from a lender".

**4. M3, the older page needs a reload.**
- A small change in a file already touched: the older page mounts `Redraw` once the client changed something (`changes > 0`), so agreeing
  refreshes it from the server as the file view does.
- It is not mounted before any change, so the unit tests that render the page alone still need no router.
- e2e: a second test in the lenders spec puts the deal on the Renewals pipeline (outside the funding route, so the older page shows). The
  names appear after Confirm with no reload. The file-view test no longer reloads after Confirm either.

**5. M4, unit checks that cannot fail.**
- `tests/unit/forms/enter.ts` plays the browsers' Enter, as the probes showed it:
  - the keydown first;
  - if it is not cancelled and the target is an input, a click on the form's first submit button (none when it is disabled);
  - nothing for a dropdown.
- So the action mocks now see a send when a form does not cancel the key, and the "nothing was sent" checks can fail. A self-check test
  proves the emulation submits an unguarded form.
- The cancel checks are soft, so a mutant fails on both the key and the send. Mutants: each form without the guard fails with its action
  called (Request a payment "called 4 times", Send a message 2, the revocation 1, Send back 1).

**6. M5, reload checks.**
- `invoice-enter.editor.spec.ts`: each test reloads the contact page and checks the Invoices row:
  - the sent invoice is Due at $900.00 with one "Service call INV-… · Sent" on the Activity;
  - the estimate has its row;
  - the Change draft is still a Draft at $375.00;
  - the dropdown test's draft is still a Draft at $200.00.
- `funding-apply-back.editor.spec.ts`: after step 5, a reload opens on step 4, and Back shows step 3's saved answers from the server:
  60,000, "A second van", Term loan, the box ticked.

**7. C510, lint.**
- `eslint.config.mjs` ignores `".superpowers/**"`, and `tsconfig.json` excludes `.superpowers`.
- `npm run lint` exits 0. `npx tsc --noEmit --listFilesOnly` lists 1,100 files under `src/` and 729 under `tests/`, and none under
  `.superpowers`.

**8. EN804, a lender's disclosure waits for consent.**
- On a card with no lender name, the disclosure's button is gone. The card says "The lender's disclosure opens once you agree to share with
  this lender." (`LINK_COPY.disclosureAfterConsent`), and the choice stays (EN661).
- The disclosure route checks `offerLenderShared` (new in `link.ts`, by `link_offer_lenders`, the same rule as the card's name) before it
  reads the key. Not shared, or not listed: Not found, and nothing is read, signed or logged. A failed read gives the usual retry message.
- No database function changed, so there is no pgTAP change.
- Once the client agrees, the button is there without a reload (the redraw from item 4). Staff still see and attach the disclosure on the
  deal as before (no staff code changed).
- Unit: `link-page.test.ts` (the view) and `offers.test.ts`: the route refuses unshared or unlisted offers, refuses a failed read, and the
  opening path reads the consent first.
- e2e (lenders spec): the first offer has a disclosure attached. Before consent and after Stop sharing, the card says when it opens, shows
  no button, and a request made anyway gets 404. After consent the button "View the lender's disclosure: Lantern Term Capital (Demo)"
  shows without a reload.

## Failing-first evidence

- **Unit, before the fix** (at `69900069` and `d90d0aec`):

  | File | Failed | What failed |
  |---|---|---|
  | `invoice-editor-enter.test.ts` | 1 of 3 | "Add a saved item: expected false to be true" |
  | `enter-never-sends.test.ts` | 3 of 3 | each form's first Enter not cancelled |
  | `offers.test.ts` (EN804) | 2 of 64 | the call order with the consent read; 200 instead of 404 |
  | `link-page.test.ts` (EN804) | 1 of 29 | the disclosure button on an unnamed card |

- **e2e before the fix:** not reproduced at resume (EN805); the unit failing-first evidence above stands.

## Tests with exact counts

The gate, resumed after the reboot (EN805). Lock `lane1 QF-6 fix1 gate-1-to-4 2026-11-13T03:56:45Z`, taken at 03:56:45Z, after QF-7
had written its report and freed the lock. Released at 04:47:52Z, before step 5. VALORANT was not running at any check. Roblox Studio was
open and idle.

**Step 1, first run** (at `ba79c9de`, 03:57Z to 04:05Z): 22 passed, 8 failed of 30.
- `funding-link-lenders`: both tests failed in all three browsers (6) in their setup, at the EN804 disclosure row (`offersFile`).
  The row's name `lender-disclosure.pdf` fails `vault_documents_file_name_check`, which wants a number before the extension. With that
  fixed, the next run hit the second cause: the update that attached the row to an already published offer. `private.offers_guard`
  refuses it ("A published offer does not change").
- After both setup fixes, the first test failed once more in Chromium (`:137`). Chromium names the button "I choose this offer : Offer 2
  from a lender", with a space before the hidden `sr-only` words, so the check for "I choose this offer: Offer 2 from a lender" found no
  button. The EN804 check "View the lender's disclosure: Lantern Term Capital (Demo)" has the same shape.
- `funding-apply-back` in Firefox (2): `page.reload: NS_BINDING_ABORTED` at the M5 reload. Step 4's Continue starts `router.refresh`
  (C460) and moves to step 5 at once, so the reload ran while the refresh was still under way. Rerun alone in Firefox (04:14Z): 2 of 2
  failed with the same error.
- None of these was a load flake. Each comes from fix round 1's own spec changes, which had never run before the reboot.

**Fix, `2a92ad5d`** (test code only; no app code changed):
- the disclosure row is made first, named `lender-disclosure-1.pdf`, with a path per deal (`storage_path` is unique and the file holds
  two deals), and the first offer is inserted with it;
- the two hidden-word checks match an optional space before the colon (`withHidden`, with a regex self-check run in the scratchpad);
- the M5 reload waits until Sign and send is enabled again, which happens when the refresh ends.

Reruns alone after each change:
- lenders in Chromium: 2 failed (offers_guard), then 1 failed and 1 passed (the button name), then **2 of 2 passed**;
- apply-back in Firefox: **2 of 2 passed**.

**Step 1, the gate run** (04:16:42Z to 04:26:06Z, the files as committed in `2a92ad5d`): **30 passed of 30** (9.4 min). In each of
Chromium, Firefox and WebKit:

| Spec | Passed |
|---|---|
| `invoice-enter` | 4 |
| `contact-forms-enter` | 2 |
| `funding-link-lenders` | 2 |
| `funding-apply-back` | 2 |

**Step 2, Chromium** (at `2a92ad5d`, 04:26:39Z to 04:43:40Z): **106 passed of 106** (17.0 min). The set is the four editor specs, the
brief's six, and every existing spec that drives Request a payment or Send a message (`payments`) or the link panel and its parts
(`document-link`, `funding-consent` for Record the revocation on the consent card, `funding-deal`, `funding-hq` and `submissions` for Make
the link). There is no `funding-link` spec.

| Spec | Passed |
|---|---|
| `invoice-enter.editor` | 4 |
| `contact-forms-enter.editor` | 2 |
| `funding-link-lenders.editor` | 2 |
| `funding-apply-back.editor` | 2 |
| `invoices` | 8 |
| `estimates` | 2 |
| `funding-apply` | 6 |
| `funding-portal` | 11 |
| `document-link` | 9 |
| `vault` | 4 |
| `payments` | 11 |
| `funding-consent` | 4 |
| `funding-deal` | 20 |
| `funding-hq` | 9 |
| `submissions` | 12 |

**Step 3, `npm run test:e2e:writer`** (04:44:12Z to 04:46:37Z): **21 passed of 21** (7 each in Chromium, Firefox and WebKit; 2.4 min).

**Step 4, the whole unit suite** (under the lock, ended 04:47:46Z): **459 files, 10,425 tests, all passed** (52.5 s).

**Step 5, with `.next` cleared** (04:47:58Z to 04:48:46Z, lock released): `npm run typecheck` (`next typegen` and `tsc --noEmit`) exit 0;
`npm run lint` exit 0.

Flow (EN802) after the fix: the lenders spec now runs end to end in three browsers. It checks the client's cards as "Offer 1 from a lender"
before agreeing, then the names and the disclosure button after agreeing with no reload, then the unnamed cards after Stop sharing. The
disclosure route answers 404 both before agreeing and after Stop sharing. The older page shows the names with no reload.

**C420:** step 2 rewrote 74 tracked `.png` files under `design/built/` (`f1-4`, `f1-5a`, `f1-5b`, `f1-6b`, `f1-7`, `f1-8`, `f1-9`,
`f1-10`, `f1-11`). I restored each one with its own `git restore -- <path>`. Steps 1, 3 and 4 rewrote no tracked file. Step 1 rewrote this
round's ignored after-shots in `design/built/qf-6/` from the same code. `qf-6/before/` was not touched.

## Mutants (unit; each killed)

| Mutant | Killed by |
|---|---|
| the shared handler cancels nothing | 4 of 6 unit tests in the two files, each with its action called |
| inputs only (dropdowns not cancelled) | the editor test: "Add a saved item" (invoice, estimate) and "How often" |
| Request a payment without the guard | its test: 4 cancel checks, then "called 4 times" |
| Send a message without the guard | its test: 2 cancel checks, then "called 2 times" |
| Record the revocation without the guard | the link panel test: "called 1 times" |
| Send back without the guard | the link panel test: "called 1 times" |
| every unnamed card numbered 1 | the M2 unit test |
| the route without the consent check (EN804) | 2 of 64 in `offers.test.ts` |
| the disclosure button on an unnamed card (EN804) | the EN804 view test |

## Other forms whose only submit button sends to a client or records something (item 2's list; not fixed)

Found with a scan of every `<form>` in `src/` that holds a one-line field and a submit button, then read by hand. These still send or record
on Enter in a field:

| Form | Where | Sends or records |
|---|---|---|
| Send for signature | `send-for-signature-form.tsx:192` | emails the signers |
| Send proposal | `proposal-editor.tsx:493` | emails the proposal |
| Send invite | `invite-member-form.tsx:49` | emails a new member |
| Send referral / my details | `partners/referral-form.tsx:39` | sends a referral (public page) |
| Publish (offer) | `funding/offer-form.tsx:246` | puts the offer on the client's link and queues the email |
| Publish version | `funding/authorization-text-form.tsx:36` | publishes a permission text |
| Mark funded | `funding/mark-funded-form.tsx:79` | records the deal funded |
| Confirm (commission) | `funding/money-section.tsx:346`, `funding/commission-forms.tsx:79` | records money |
| Record (tradeline) | `funding/tradelines-panel.tsx:324` | records a tradeline result |
| Record visit | `calendars/record-visit.tsx:61` | records a visit |
| Record consent | `contact-forms.tsx:193` | records a consent |
| Book / Move | `calendars/book-dialog.tsx:229` | books and tells the contact (QF-8 and QF-10 own this file) |
| Cancel appointment | `calendars/appointment-panel.tsx:372` | cancels and tells the contact |
| Cancel subscription | `subscription-list.tsx:109` | cancels billing |
| Start (workflow) | `contact-automations.tsx:97` | starts a workflow that may message the contact |
| Start port | `number-porting.tsx:60` | starts a number port |
| Sign and send (application) | `funding/apply/sign-step.tsx:130` | the client signs on Enter in the typed name |
| Sign and agree | `app/(public)/s/[token]/page.tsx:168` | the signer signs on Enter |
| Preferences (portal footer) | `funding/portal-footer.tsx:65` | records consent choices |

- The conversation composer (`conversations/composer.tsx:407`) has its own Ctrl+Enter send and a textarea, so it is not on the list.
- The scan reads only `<form>` blocks with a literal submit button, so a form built another way could be missing.

## Concerns

1. Item 1's dropdown step passes on the old code in all four engines I could run. It guards against a platform I could not test (Blink's
   other themes, per the review), at the Mac cost above.
2. Item 2's list above holds about twenty more forms with the same Enter behavior. Two of them are the client's own signatures (the
   application's "Sign and send" and the signer's "Sign and agree"), where Enter in the typed name signs at once. They need product calls,
   not this round.
3. `stopEnterSubmit` cancels Enter on a checkbox and a radio as well (both submit on Enter in all three browsers). Nothing on these forms
   used Enter there.
4. EN804 is enforced in the route, not in `link_disclosure_key`. The route is that function's only caller (service role), and the check
   runs before the key is read. A future caller of `link_disclosure_key` would need the same check, or the rule could move into SQL with a
   pgTAP test.
5. The gate's first run found fix round 1's own spec changes red: the EN804 setup in the lenders spec (all browsers), its two hidden-word
   button checks (Chromium), and the M5 reload in the apply-back spec (Firefox). The fix was test code only (`2a92ad5d`). Until that
   commit, the report's e2e lines for EN804 and M5 described what the specs check, not a run.
6. EN688: the apply-back failure in Firefox failed once alone, with the same error. I fixed it from the cause in the code
   (`application-steps.tsx:352`) instead of running it alone a second time. The fixed spec passed alone, then in the gate run. No load
   flakes, no `fixme`, nothing skipped.
7. In Chromium, a button whose hidden words sit in an `sr-only` span has a space before the colon in its name ("I choose this offer :
   Offer 2 from a lender"). The link page has used this pattern since before QF-6 (`link-page.tsx:120`, `:215` and the offer buttons). A
   screen reader reads it the same. Noted, not changed.
8. Failing-first e2e was not rerun. It needs a second app from a temporary worktree at `69900069^`, with lane 1's `.env.local` keys copied
   into the scratchpad and a second `node_modules`. I judged that neither cheap nor safe.
9. `task-qf6-fix1-package.diff`, named at the top of this report, is not in LEDGER. At resume I was told to change no ledger file except
   this report, so it is still to be written:
   `git diff acafe75b..HEAD --output=LEDGER\task-qf6-fix1-package.diff -- . ":(exclude).superpowers" ":(exclude).claude"`.

## Round 2 (EN807)

Re-review M1 only (`task-qf6-rereview.md`); M2 goes to QA-4 phase C as C513. Commit `8d5cd2db` on top of `2a92ad5d`, test code only.
Backup `origin/feat/lane1-qf6` fast-forwarded `2a92ad5d..8d5cd2db`; feat not pushed.

**The finding.** The lenders spec seeded the disclosure's vault row with no `private.vault_secrets` row, so `link_disclosure_key` raised
22023 and the route answered 404 whether or not EN804's check was there.

**The fix.**
- `tests/e2e/users.ts`: new `sealVaultFile(clientId, doc, vaultClass, bytes)`. It seals a row's file the way `seedSigningRequest` seals its
  contract: a data key wrapped with this run's KEK in `private.vault_secrets` (as the superuser), then the bytes sealed under the row's
  context and uploaded to its path. `seedSigningRequest` itself is unchanged.
- `funding-link-lenders.editor.spec.ts`: `offersFile` makes the disclosure row with a random path and the PDF's size, then seals the
  test PDF into it. The spec asks the route for it three times, through one `askDisclosure` helper (the card's own request):
  - before the client agrees: 404 "Not found" (as before);
  - after agreeing, the same request: **200, with a `url`**;
  - after Stop sharing: 404 again (as before).

**Runs, under the lock** `lane1 QF-6 fix1 round2-EN807 2026-11-13T07:58:14Z`. I waited from 05:08Z: lane 2 held the lock until about
06:30Z and VALORANT ran at 1 to 5.6 cores until 07:50Z; then lane 2's DS-2 gate held it until 07:58Z. Taken 07:58:14Z, released 08:07:07Z.
- The spec in Chromium, Firefox and WebKit (07:58Z to 08:02:47Z): **6 passed of 6** (2 tests in each browser, 4.1 min).
- Mutant (`route.ts:32`, the `offerLenderShared` check, deleted): in Chromium, **1 failed, 1 passed**.
  - The first test failed at the before-consent check (`:145`, through `:57`): the route answered 200 with the file's url, key and figures,
    where 404 was expected.
  - The older-page test does not ask the route, so it passed.
  - The file was then restored with `git restore`. `git diff` is empty and the file hashes to HEAD's blob (`e7ccf5ce`). It is checked out
    with CRLF like the other files; before the mutant it had LF from an earlier write.
- `npx eslint` on the two files: exit 0. `npx tsc --noEmit`: exit 0, no errors.
- C420: no tracked `.png` was rewritten. The run rewrote only this round's ignored shots in `design/built/qf-6/`.

**Flow (EN802).** The disclosure now really opens for the client once they agree to share with that lender (the route signs its URL and
logs the open). Before that, and again after Stop sharing, it is Not found. Staff's side is unchanged.

**Package (concern 9):** `task-qf6-fix1-package.diff` is now in LEDGER, written by the controller after round 1. It holds `2a92ad5d`
(`withHidden`) but not `8d5cd2db` (no `sealVaultFile`), so it needs writing again for `acafe75b..8d5cd2db`. I left it as it is.
`progress.md` was not touched.
