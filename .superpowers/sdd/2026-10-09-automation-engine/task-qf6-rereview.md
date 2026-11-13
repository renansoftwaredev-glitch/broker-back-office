# Task QF-6 fix round 1: scoped re-review (fresh reviewer)

Reviewed: lane 1, `feat/automation-engine`, `acafe75b..2a92ad5d` (69900069, d50e2401, 391c8ec4, d90d0aec, ba79c9de, 2a92ad5d), against
`task-qf6-review.md`, `task-qf6-fix1-brief.md` (items 1 to 8, EN804) and `task-qf6-fix1-report.md`. Every claim below was checked in the
code at HEAD `2a92ad5d`, not taken from the report.

## Verdict: Approved with fixes

Every item of the brief is fixed in the code, and EN804 holds on every path a client can reach. One thing is short of the brief: item 8
asks for the route's refusal to be checked against a real database, and the e2e line that does it cannot fail (finding 1). The fix is
test-only and small. It needs one spec run in three browsers, not another review round. Finding 2 is a flow gap for QA-4 phase C.

Counts: Critical 0, Important 0, Minor 2.

## Findings

### Minor

**1. The e2e check "the route refuses the disclosure" passes for the wrong reason.**
- Where: `tests/e2e/funding-link-lenders.editor.spec.ts:83-87` (the disclosure's vault row) and `:54` (the POST that expects 404, run
  at `:141` before consent and at `:189` after Stop sharing).
- What is wrong: the spec makes a `vault_documents` row but no `private.vault_secrets` row. `link_disclosure_key` raises 22023 when the
  secret is missing (`supabase/migrations/20261107135809_funding_f1_intake.sql:381-384`), and the route turns 22023 into the same
  404 "Not found" (`src/app/(public)/d/[token]/offers/route.ts:35`).
- Failing scenario: delete the EN804 line (`route.ts:32`). The route then reads the key, gets 22023 and still answers 404. Both e2e checks
  stay green. The UI checks in the same helper (the line and no button) do catch their own mutant; only the route check is empty.
- What does prove the guard: the unit test `offers.test.ts` "EN804: ... Not found" against the admin fake. I replayed that mutant (see
  "What I ran"): 2 of 64 fail. The real `link_offer_lenders` is covered by the first round's pgTAP file. The brief asked for the refusal
  "in an `*.editor.spec.ts` or an integration test", and that is the part not met.
- Fix (test code only):
  - seed the disclosure as a real sealed file, the way `seedSigningRequest` does it (`tests/e2e/users.ts:715-735`: a vault secret
    with this run's KEK, the sealed upload);
  - keep the 404 checks before consent and after Stop sharing;
  - after `agree(client)`, post the same request and expect 200 with a `url`, or press "View the lender's disclosure" and expect the
    blob iframe, as `submissions.spec.ts:502-503` does.
  - Then an unguarded route answers 200 where the spec expects 404, and the check can fail. If a real file is too much, a secret row with
    any bytes is the least you need: an unguarded route then fails at `openDataKey` with 500, not 404.

**2. Flow (Confusing): the new line can point at a step the page does not offer.**
- Where: `src/components/funding/link-page.tsx:379`, copy `src/lib/funding/link-copy.ts:94` ("The lender's disclosure opens once you
  agree to share with this lender.").
- Failing scenario: the client agreed, then staff record Stop sharing on the deal page or the consent card. The client reloads.
  - Each card says the disclosure opens once they agree.
  - The page has no box to tick: the request is still `done`. The file view shows "Stopped on {date}", and the older page still says
    "You agreed to this."
  - Nothing says how to agree again.
  - The same happens on any card whose lender the link's box does not cover (for example a box for term loan lenders and an offer from
    another kind of lender).
- This is the revocation dead end the brief put in QA-4 phase C, not an implementer fault (the brief gave this exact copy). But the new
  line now tells the client to do something the page cannot do.
- Fix: add it to that QA-4 phase C row. When no open data-sharing box on the page covers the card's lender, the line should also say whom
  to ask. The file view already has the specialist's name and phone (`portal.specialist`). Example: "The lender's disclosure opens once you
  agree to share with this lender. To do that, call {name} at {phone}." Staff side, same row: the deal page's offer card shows the
  attached disclosure and "On {first name}'s link" with no hint that the client cannot open it while sharing is stopped.

## Checked and fine

**Item 1 (I1, Enter on the dropdowns):**
- `stopEnterSubmit` (`src/components/use-submit.ts:46-49`) cancels Enter on `HTMLSelectElement` as well, so it covers "Add a saved
  item" (`invoice-editor.tsx:366`) and "How often" (`invoice-plan.tsx`).
- The unit test gives each dropdown its own line. The e2e test reaches each one by keys, then checks after a reload that the invoice is
  still a Draft at $200.00 and that the Activity has nothing.
- The report says the e2e step passes on the old code in all four engines it could run. Its probe shows that Enter on a closed select
  sends nothing there, so the step guards other platforms only. That is honest, not a wrong reason.

**The shared handler:**
- Wired on the invoice editor (`invoice-editor.tsx:236`), Request a payment (`request-payment.tsx:124`), Send a message (`:185`),
  Send back (`link-panel.tsx:646`) and Record the revocation (`:693`).
- `RevokeGrant` is also the contact consent card's revoke (`consent-card.tsx:106`), so both places Stop sharing is recorded are covered.
- It cancels only Enter on an `<input>` or `<select>`, and never while a word is being composed. These keep their own Enter:
  - a `<button>`, so a submit button still sends on Enter or click;
  - a textarea;
  - a `<summary>` ("Terms and notes");
  - a link;
  - any contentEditable.
- None of these forms has an `<input type="submit">`, `type="file"` or datalist.
- The coupon field's own Enter (`invoice-editor.tsx:440-445`) runs before the form's handler and still applies the coupon.
- Cancelling keydown also stops the keypress, which is where the browsers submit.

**M2 (numbered cards):**
- The heading, so the card's region name too, and the hidden words of both choice buttons read "Offer {n} from a lender".
- `n` is the place in an `order("id")` read (`src/lib/vault/link.ts:171`), so it holds across redraws.
- A named card keeps the name.
- `OfferView.lender` is read only by `link-page.tsx` (grep).

**M3 (the older page, no reload):**
- `Redraw` mounts once `changes > 0` (`link-page.tsx:579`), and its effect runs on mount (`:429-434`), so the first agreement refreshes
  the page.
- Only the public page renders `LinkPage`.
- The e2e test moves the deal off the funding route, checks the older page's h1 and sees the names without a reload. The old code could
  not pass it: it had no `Redraw` on that page.

**M4 (unit "nothing sent" checks):**
- `tests/unit/forms/enter.ts` plays the implicit submission. Its self-check shows it submits an unguarded form.
- I replayed the mutants: each removed guard fails with its action called (Request a payment 4 times, the revocation once).

**M5 (reloads):**
- All four editor specs reload before their final checks.
- The apply-back reload reads the server: after it, the amount shows "60,000", where the value kept in the browser showed "60000".

**C510:** `.superpowers/**` is in the ESLint ignores, and `.superpowers` is in the tsconfig `exclude`.

**EN804, every path:**
- The card: the whole disclosure block depends on `offer.lender !== null` (`link-page.tsx:380`). An unnamed card shows only the line.
  If a redraw removes the name, a disclosure already open in the frame goes away as well.
- The route checks `offerLenderShared` (`link.ts:187-191`) before any key is read (`route.ts:32`).
- The consent read is `link_offer_lenders` on the token's own link:
  - the link id comes from `document_link_resolve`;
  - `p_client_id` is set by the scoped client.
- Each way in:
  - a guessed request: Not found;
  - an offer id from another link or deal: not listed, so Not found;
  - after Stop sharing: `authorization_in_force` is null, so Not found;
  - a failed read: 500 "Try again", never an open.
- No other client path gives the file:
  - `/d/[token]/files` only takes uploads;
  - the offers route is the only client-side `signedDownload`;
  - the file is sealed, and only that route returns its key;
  - the signed URL lives 60 seconds;
  - no email names the disclosure.
- The open path still works end to end where the lender is named: `submissions.spec.ts:502-503` opens the disclosure in its frame. It
  was in gate step 2 (12/12).

**EN661 (choosing never waits):**
- The `choose` branch has no consent check.
- The card's choice form does not depend on the disclosure.
- A unit test chooses with the lender unnamed and gets `{ ok: true }`.

**Report concern 4 (the check is in the route):**
- Safe as it stands. `link_disclosure_key` and `link_disclosure_open` are for the service role only.
- The route is their only caller in `src`, `scripts` and `supabase/functions`. `seed-demo.ts:637` calls only `link_disclosure_open`, which
  logs an open and serves nothing.
- The time between the check and the key read is one round trip. A revocation that lands inside it lets one open through. I accept that.
- Carry: if a second caller of `link_disclosure_key` ever appears, move the rule into SQL with a pgTAP case.

**2a92ad5d (test code only, two spec files):**
- Lenders setup:
  - the disclosure row comes first, with a name that passes the check, and the offer is inserted with it (`offers_guard`);
  - that is a valid way to make the fixture, and the card checks test what they claim;
  - the route check does not (finding 1).
- Optional space:
  - the regex is anchored at both ends, so "Offer 2 from a lender" and "Lantern Term Capital (Demo)" must still match exactly;
  - `\s?` allows only Chromium's one space.
- Apply-back wait:
  - Sign and send is disabled while step 4's `router.refresh` transition runs (`application-steps.tsx:113`, `:352`;
    `sign-step.tsx:247`), and that transition is pending from step 5's first render;
  - step 3's save finished before step 4 opened, so the reload always comes after the save;
  - the server-formatted "60,000" shows the values come from the server.

**Item 4 (the list of about 20 forms):**
- None is clearly worse than the rest.
- The signer's page needs its consent box and the name (`required`, `src/app/(public)/s/[token]/page.tsx:168-176`).
- The application's Sign and send is refused by the server without the boxes (`sign-step.tsx:121`).
- So Enter signs only after every consent is given.
- Cancel subscription and Cancel appointment are confirm forms the user opened on purpose.
- Leave the list to QA-4 phase C as planned.

**Flow (EN802), after the client agrees:**
- The client sees the lender's name on each card covered (heading and hidden words) and "View the lender's disclosure" on a card that has
  one. Both appear at once on both pages through the redraw.
- The file view's other lender mentions use the same rule as before.
- Staff see real names everywhere on the deal page and the disclosure in Documents and on the offer card, unchanged.
- Polish, no change asked: staff label offers by lender ("{lender}, offer 2"), so a client who says "Offer 2" is matched by its figures.
- The only dead end left is finding 2.

## What I ran

- `npx vitest run` on four files at HEAD: `tests/unit/forms/enter-never-sends.test.ts`, `tests/unit/payments/invoice-editor-enter.test.ts`,
  `tests/unit/funding/link-page.test.ts`, `tests/unit/funding/offers.test.ts`. Result: **4 files, 99 passed of 99**.
- Mutants in a scratchpad copy (`git archive HEAD`, `node_modules` linked; lane 1's files and git state not touched). Each was killed:

  | Mutant | Result |
  |---|---|
  | route without `offerLenderShared` | `offers.test.ts` 2 of 64 failed (call order; EN804 Not found) |
  | Request a payment without the guard | 4 soft cancel checks, then "called 4 times" |
  | Record the revocation without the guard | cancel check, then "called 1 times" |
  | the handler cancels every Enter | the textarea check (Send a message) and the editor's "a press of a button goes on" |
  | the handler ignores input composition | the editor's composing check |
  | the disclosure button on an unnamed card | the EN804 view test |

- The copy was removed afterwards (the link first). I checked that all 599 top-level packages in lane 1's `node_modules` are still there.
- `git status` after the review: only the controller's own `progress.md` change, which was there before I started.

## What I did not check

- No e2e, browser, `tsc`, lint, pgTAP or whole-suite runs. I trusted the gate's counts in the report (30/30, 106/106, 21/21, 10,425 unit
  tests).
- I did not look at the screenshots in `design/built/qf-6/`.
- Enter on a select on macOS and Linux: not run here.
