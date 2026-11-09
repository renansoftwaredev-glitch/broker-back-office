# Task F1-6b report: the deal page on the new data (lane 2; ruling EN723)

Lane 2, `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch `feat/lane2-f1-6b` from origin feat `0fe6d59b` (Merge F1-9).

**Status: DONE_WITH_CONCERNS** (every bar item built and green under the gate; the concerns are decisions for the controller, none is an
open failure).

## Commits

| Hash | Subject |
|---|---|
| `3ef4f997` | test(funding): F1-6b failing first: the Missing band, Review on the reader, the offer figures, the new headline rows, C433, C455 to C457 |
| `bfee3d76` | feat(funding): F1-6b the deal page on the new data: the Missing band and Send dialog, Review on the reader, the offer figures, C412 to C457 |
| `2c61399a` | test(funding): F1-6b the cases the mutants asked for |
| `d35442f8` | test(e2e): F1-6b funding-deal.spec.ts on the new data |

Package: `task-f1-6b-package.diff` (`git diff 0fe6d59b..HEAD -- . ':!.superpowers' ':!.claude'`).

## The bar, item by item

| Item | Met | Where |
|---|---|---|
| (a) Missing band, Send dialog, Cancel reminders | Yes | `band.ts` (`missingBand`, `waitingApprovals`), `missing-band.tsx`, `header-panels.tsx` (`CancelReminders`), the ⋮ "Cancel reminders" panel in `funding-deal-view.tsx`. One card per `missingItems` item (received ones too, with no button: a person accepts them). Ask: a title-only or keyed lender condition through `askClientForStip` (the approval with reminders); a catalogue item through `createDocumentLink` for that item, then `approveClientMessage("documents_missing")`. Remind: `approveClientMessage` with the stip or documents template. The dialog shows the exact email (`renderTemplate`, "[your link]", the footer from the broker profile, or FOOTER_MISSING's words), to whom, when, and "Remind by email on day 1, 3 and 7 until it is uploaded" (on by default). Send is the approval; refusals (FN003, FN010, "already sent") show in the dialog in the action's own words (e2e: FN010). The identity numbers get no Ask (a staff link never asks them): "Not asked yet · given on the online application". |
| (b) Review on the reader | Yes | `review.ts` (`review`, `statementFiles`, `reviewFlags`, `seenAt`, `readFailure`), `review-panel.tsx`. Read statements and Read again open a dialog that says the open is logged with the reason Review; a stale code gets the `StepUp` code form, then the same press again (e2e with `ageMfa`). Read again is one file per press (EN717). Five cards, six numbers, each with its source pages; a count with none found lists the pages scanned ("None found on pages 1–4 of statement-1.pdf; …"); pages with no text layer said on the Negative days card; fewer than 3 statements or 90 days said. Confirm and Correct (`confirmStatementFigure`, the browser sends the value, the note and `seenAt`). Confirmed / Needs a check / "Changed since it was confirmed on … (was …)". Flags with Open page N (the vault's own logged open, reason Review). |
| (c) Offer figures, money rows, comparison line, form fields, lowest cost | Yes | `offer-rows.ts` (`offerCardRows`, `feeTerms`, `feeRow`, `commissionRow`, `comparisonLine`), `offer-cards.tsx`, `offer-form.tsx` (lender fees, payoff, term as stated, factor, APR and its basis, holdback). Number over text with "as stated: …"; Total cost (computed) with "$0.34 per $1"; one "Not stated by the lender" line. Our fee, as agreed (the fee terms consent in force, FX-0) and Our commission (the active agreement's rule, `commissionEstimate`) with a lock, built only for money-grant holders: nothing of them is in a non-holder's payload (e2e). "Most cash: … · Lowest total cost: … · Fee and commission rows show only to people with money access." The facts line: "…; the lowest cost is Pinecrest." once two offers are in hand. |
| (d) Conditions to fund; remaining headline rows | Yes | `headline.ts`: statements not read (Documents and Review, vault holders), numbers to confirm, documents to go from what the file needs (Ask → `#missing`), closing conditions ("Dana chose Harbor. Clear 2 closing conditions next."), Send the application. Phase 6's "Conditions to fund" panel. Review's route line and status line. |
| (e) C412 | Yes, but "opened by" | ⋮ Send the application to sign (Sign again once signed) and Cancel reminders (only while something waits). Header: "Dana Whitfield, owner" when the contact has `ownership_percent`; "opened … from the online application" when a link of the deal has source `online_application`. No record says which member opened a deal (no `created_by`, no activity), so "by Maya Castillo" is not shown. |
| (f) C414 | Yes, with a note | The contact line and the header button read the text consent from `loadFundingConsents`. Do not disturb stays its own read: the loader has none, and the send gate refuses a text under it. |
| (g) C428, C429 | Yes | Apply's "The application" panel: a staff-emailed request still waiting after a newer signed one shows with its words and `VoidButton` (sender, owner or admin; others get a link to its page). `documents/[requestId]/page.tsx`: no Replace signer on a `funding_application` request. |
| (h) C433 | Yes | `applicationSignedAt` (band.ts): the first signed `funding_application` request of the deal's contact, signed by that contact, as `link_portal_view` reads `signed_at`. `facts.ts` no longer reads the application authorization. |
| (i) C455, C456, C457 | Yes | C455: `seenAt` is the newest `read_at` or `discarded_at` string as the database wrote it (microseconds kept); e2e proves FN008 after a later save. C456: `readStatement` adds the estimate only when the connection may have reached the provider (ECONNREFUSED, ENOTFOUND, EAI_AGAIN, ENETUNREACH, EHOSTUNREACH, UND_ERR_CONNECT_TIMEOUT anywhere down the causes: no estimate). C457: the scan worker's pdfjs import failing posts `scanner` with its own words; `READ_WORDS.pages` is `CODE_MESSAGES.FN006`. |
| (j) WCAG, 390 px, words | Yes | axe at 1440 and 390 on every new screen; no sideways scroll; 44 px phone buttons; buttons named in full by `aria-label` starting with their words; claims check on the band, the dialog and Review; no AI, tool or vendor name (e2e checks Review). |

Files: 27 changed, +2,368 / −133 (package). Outside `src/components/funding/**`, the deal route and headline.ts / facts.ts: the reader core's
`src/lib/ai/statement.ts` (C456), `statement-scan.ts` and `statements.ts` (C457), all named by the brief; and
`src/app/(app)/clients/[clientId]/documents/[requestId]/page.tsx` (C429's staff Replace button, named for F1-6b in §23's row; in neither
lane's list). No lane 1 file was edited; lane 1 actions and reads are used as they are (`approveClientMessage`, `cancelClientMessages`,
`askClientForStip`, `createDocumentLink`, `saveOffer`, `sendApplicationToSign`, the statement actions, `dealPeriods`,
`loadFundingConsents`, `missingItems`, the offer helpers, `fundingFooter`).

## Tests

- **Failing first (`3ef4f997`, against stubs of the three new modules):** 8 files, **55 failed, 134 passed (189)**: deal-band (14 new),
  deal-review (14 new), offer-rows (7 new), headline, route-facts, statements, statement-scan, ai/statement. After: all green.
- **Mutants: 49, all killed** (script `scratchpad\f16b_mutants.py`, each run against its own test file): B1–B14 band (heading, order,
  the identity numbers' line, received, stip or documents template, which stip is asked, no one to ask, first ask's day, one approval
  per template and time, its first id, signed by the contact, the deal's contact, left live older than a signature, staff-sent only),
  R1–R12 review (seen_at's tie, discards, changed only after a newer read, the confirmed value, changed needs a check, no proposal,
  discarded read unread, saved reads' flags only, the reader's words first, fewer than 3 statements, fewer than 90 days, none found
  names the pages), O1–O8 offer rows, H1–H6 headline, F1–F6 facts, S1 C456, S2–S3 C457. Six first survived (B1, B2, B3, B9, R8, H1);
  each got its case in `2c61399a`. B3's first form was equivalent (the identity numbers have no class, so they were never asked anyway);
  the redundant check was removed and the mutant moved to their own line.
- **Whole unit suite (under the lock): 437 files, 10,074 passed, 0 failed.**
- **Typecheck:** clean (`.next` cleared first). **Lint:** 0 errors, 2 known warnings in ledger mock files. No migration, no
  `database.types.ts` change.
- **E2E under the lock (EN501, EN688), `--workers=1`, `.next` cleared, on `2c61399a` plus the spec:** **48 passed, 0 failed, first
  run, 7.5 min**: funding-deal 16, submissions 12, funding-money 8, document-link 9, authorizations 2, client-messages 1.
- **Flakes:** none.
- **Development runs of funding-deal alone under the same lock, before the gate run (my spec's or my code's, none a load flake):** run 1
  a setup error (a published offer refuses an update: figures now seeded at insert); run 2 the Passed test still expected "nothing
  asked" (now "0 of 6 accepted"); run 3 buttons named "Remind : …" (an sr-only span laid out apart: full names moved to `aria-label`);
  run 4 my query used wrong `vault_access_log` columns; run 5 the step-up waits for the next 30-second code past the 30 s test timeout
  (`test.setTimeout(120_000)` on the two long tests); run 6 the seeded agreement has a 3-point rule (expectation now "$1,800 ·
  estimate, 3 points"); run 7 a link locator matched two links (scoped to the headline card); run 8 16/16.
- **Lock:** taken 13:37:21Z ("lane2 F1-6b", noclobber), held without a gap through every run, released 14:10:58Z. Never touched
  another's.
- **C420:** two tracked screenshots the gate run changed (`design/built/f1-5a/offers-1440.png`, `offers-390.png`) restored with
  `git checkout --`, never committed.
- **Never a real model call or the paid statement eval:** the reader's unit tests use the fake client; the e2e seeds the worker's saved
  rows by SQL, and its dev server's model address is the mock (playwright.config.ts). The one read the e2e queues stays queued.
- **Backup:** `origin/feat/lane2-f1-6b` at `d35442f8` (a new branch; nothing else pushed, no force).

## Screenshots

`C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine\design\built\f1-6b\` (22 PNGs):
`apply-1440`, `apply-390`, `documents-1440`, `documents-390`, `send-dialog-1440`, `missing-390`, `review-1440`, `review-390`,
`passed-1440`, `passed-390`, `offers-1440`, `offers-390`, `offers-staff-1440`, `offers-staff-390` (no money grant), `closing-1440`,
`closing-390`, `funded-1440`, `funded-390`, `funded-staff-1440` (no money grant), `signed-1440`, `lost-1440`, `lost-390`.
The spec now writes to `f1-6b`; F1-6a's tracked screenshots are left as they were.

## Untested

- Pressing Void on the left-live request (today's `VoidButton`; its cancelled email needs a sender); pressing Send the application to
  sign (it composes the PDF and needs a sender: the e2e stops at the panel); Open page N's download (the button only); Read again's
  press (the same dialog and step-up as Read statements); Cancel reminders' "nothing left" words.
- No e2e mutant was run on the page; the staff Offers test reads the payload for the money words, which a money leak would fail.

## Concerns

1. **C414, Do not disturb.** `loadFundingConsents` has no Do not disturb, and the send gate refuses a text under it (STOP sets only
   `contact_dnd`). So the contact line reads the consent from the loader and Do not disturb from `contact_dnd`, as the contact page's
   consent card does. Dropping it would say "may also go by text" to a contact who texted STOP. Controller: accept, or give the loader
   a `dnd` field (lane 1).
2. **"Opened by" has no data.** No column, activity or audit row records which member made a deal. The header shows "opened … from the
   online application" when a link of the deal came from it, and the contact as "owner" when `ownership_percent` is set.
3. **Documents now count what the file needs (§14.3).** The headline, the route's "1 of 6 accepted" and the folded line read
   `missingItems`, as the portal does. Every product needs the six application items, so a deal whose staff link predates F1-2b (no
   `item_key`) shows them "Not asked yet" though similar documents were accepted, and the identity numbers can never be asked from a
   staff link (the band says they are given on the online application). The route's records (`itemsAccepted`, portal parity) are
   unchanged, so a file can be past Documents while its stop says "Passed with 1 of 6 accepted".
4. **Ask on a catalogue item makes a new link per press** (`createDocumentLink`; no action adds an item to the open link), then the
   approval finds the link that asks for it. Two calls: if the approval fails after the link is made, the band says so and to use Remind.
5. **Review needs you while a flag stands only until all six are confirmed** (my reading of §17.0's "or a flag", so a permanent flag
   such as "More than one account" does not keep Review amber after a person confirmed everything). "Statements are in. Read them
   next." applies in Documents and Review only, and only for vault holders (the only people who can press it).
6. **The Send dialog's counts are the named item's** ("1 of 1"); the send fills `{missing}`, `{total}` and `{stip}` from the link at
   send (a Remind for a title-only stip names every open title-only stip, F1-2b's concern 5). The template's own words read "1 of 1
   documents" (lane 1's `templates.ts`).
7. **C457's new code `scanner`.** `docs/go-live.md` (lane 1) still says to stop and ask when every file is `unreadable`; a deployment
   without pdfjs-dist now shows `scanner` with its own words. `statements.ts` imports `CODE_MESSAGES` from `actions/common.ts` (server
   code), so it must stay out of client components (none imports it).
8. **The status update** keeps F1-6a's header panel (`sendStatusUpdate`), and "Email Dana" still opens the contact's email
   conversation (§17.1 allows either); no status-update Send dialog was added.
9. A React key warning ("Check the render method of `LenderMatchPanel`. It was passed a child from FundingDealView") shows in the dev
   server log; both are F1-6a's code, untouched here; not checked on the base.

---

## Fix round 1 (EN729)

From `d35442f8`, on `feat/lane2-f1-6b`. Review: `task-f1-6b-review.md`. Package: `task-f1-6b-package-fix-1.diff`
(`git diff d35442f8..HEAD -- . ':!.superpowers' ':!.claude'`).

### Commits

| Hash | Subject |
|---|---|
| `f75d6832` | test(funding): F1-6b fix round 1 (EN729) failing first: the band's links, one ask for every catalogue item, the minors |
| `96731cd6` | fix(funding): F1-6b fix round 1 (EN729): the band reads every link, one ask for the catalogue items, the minors |
| `d9a1a1dd` | test(e2e): F1-6b fix round 1 (EN729): one ask makes one link and one chain, the band's links, M3, M6 |

### Findings

| Item | Closed | How |
|---|---|---|
| I1 | Not mine (EN729) | Lane 1's F1-2g; release condition C463. No lane 2 workaround. |
| I2 | Yes | `bandRequests` (band.ts): the band and `missingItems` read every link of the deal; a request still waiting counts only on an open (`active`) link; one received, accepted or given counts wherever it sits. So a link turned off after its items were accepted never brings them back, and an item asked only on an off or expired link goes back to "Not asked yet" and is asked again, never a Remind the database refuses. One change in `funding-deal-view.tsx` (the old `state !== "off"` filter gone). Unit: `bandRequests` per state and status. E2E: the Documents deal's first link turned off: the accepted statements stay off the band, the received photo ID stays "Received", the articles asked there go back to Ask. F1-6a's own route records keep their portal-parity read (unchanged). |
| I3 | Yes | `missingBand` returns `askAll` (every catalogue item not asked yet, the identity numbers left out); their cards have no Ask. One band press, "Ask Dana for these N items" (or "this item"): one `createDocumentLink` with every item, one `approveClientMessage("documents_missing")` with all their keys, so one email that counts them ("Documents still missing: 5 of 5") and one reminder chain. The dialog lists the items. Remind per card stays. A lender's condition not asked yet keeps its own Ask: `askClientForStip` puts the stip on the deal's open link (no new link) and approves its own email; folding stips into the one press needs a lane 1 action that asks a stip without approving (the review's carry). Unit: five items in one action, no per-item Ask, nothing left to ask. E2E: on a staff-entered file, "Ask Dana for these 5 items" makes one link with 5 requests and one chain of 4 messages on it, each naming 5 keys; Cancel reminders stops it. |
| M1 | Yes | `UND_ERR_CONNECT_TIMEOUT` dropped from `NEVER_OPENED`, with the review's `shortcut:` comment; the test now says a connect timeout (APIConnectionTimeoutError, and the old wrapped shape) keeps the estimate. |
| M2 | Yes | `statement_figures.read_ids` read; a number is "changed" only when the reads saved now differ from its `read_ids` and its proposal moved: from the confirmed value, or for a corrected number from what its own reads proposed then (`proposeFigures` over those reads' periods). Unit: a corrected number after an unrelated read stays confirmed; after a read that moves it, changed; a discarded read leaves it confirmed. |
| M3 | Yes | A refused confirm also calls `router.refresh()`, so the page loads the new number and its time. E2E: after FN008 the same Confirm works with no reload. |
| M4 | Yes | `toCheck` is every number not confirmed; `toType` the ones with no proposal. Headline: "Confirm N numbers next", or "Type N numbers next" when only numbers to type are left; the status line and the route count them. |
| M5 | Yes | "Pages … have no text layer: read from the page image only" on the NSFs and Existing advances cards, not Negative days. |
| M6 | Yes | The band shows only while the deal is open (a funded or lost file asks nothing more). E2E on the funded deal. |
| M7 | Yes | `agreedFeeScope` (offer-rows.ts): the contact's newest fee terms grant in force on any deal, as `authorization_in_force` picks it for Mark funded (FR25 for revocations). Unit, with a revocation and a later grant. |
| M8 | Yes | A Remind for a title-only lender item says in the dialog: "The email lists every open item from the lender on the link." Unit. |
| M9 | Not mine | Lane 1 (go-live.md). |
| Concern 4's edge | Yes | `flagsToLook` (review.ts): every flag before any confirmation; after one, only the flags of reads saved later, and the ones across files when such a read exists. Review needs a person while there is one (facts.ts), so a later read's new flag turns it amber even with all six confirmed. Unit. |
| Concern 6's comment | Yes | `statements.ts` and `review.ts` say at the import that `actions/common.ts` is server code. |
| Concern 8 | Carried to F1-10 | Not touched. |

My failing-first fee test was wrong on one line: it expected the older fee grant back after a revocation of a newer one, but FR25
withdraws every earlier grant of the kind. The fix commit corrects that expectation and adds a later grant that counts again.

Files: 18 changed, +401 / −113 (`d35442f8..d9a1a1dd`).

### Tests

- **Failing first (`f75d6832`):** 6 files, **16 failed, 106 passed (122)**: deal-band, deal-review, offer-rows, headline, route-facts,
  ai/statement. After the fix: own files 57 funding and AI files, **1,265 passed**.
- **Mutants: 15, all killed**, one per fix: unit X1 (I2: a waiting request only on an open link), X2 and X3 (I3: no per-item Ask on
  catalogue items; the one action holds them), X4 (M1), X5 and X6 (M2: changed only when the reads changed; a corrected number against
  its own reads' proposal), X7 and X8 (M4), X9 (M5), X10 (M7), X11 (M8), X12 and X13 (concern 4); e2e (under the lock, the spec run with
  `--grep`) M3 (no `router.refresh()` after a refused confirm: the same press stays refused) and M6 (the band on a funded deal). Source
  restored after each; `git status` clean of them.
- **Whole unit suite (under the lock): 437 files, 10,083 passed, 0 failed.**
- **Typecheck:** clean (`.next` cleared first). **Lint:** 0 errors, the 2 known warnings in ledger mock files. No migration, no types change.
- **Setup before the e2e:** db reset of lane 2, `seed:packs`, `demo:seed`, `.next` cleared, port 3000 free.
- **E2E under the lock, `--workers=1`, on `d9a1a1dd`:** **38 passed, 0 failed, first run, 6.7 min**: funding-deal 16, submissions 12,
  document-link 9, client-messages 1.
- **Flakes:** none.
- **Lock:** waited for lane 1's Merge F1-2f (held from 14:11:39Z); taken 16:39:39Z ("lane2 F1-6b fix 1"), held without a gap through the
  whole unit suite, the gate run and the two e2e mutants, released 16:53:38Z. Taken again 16:53:50Z–16:56:35Z for one run of the two
  tests whose screenshots the M6 and M3 mutant runs had overwritten (`funded-*`, `review-*`): 2 passed on the real code. Never touched
  another's lock.
- **C420:** the gate run changed `design/built/f1-5a/offers-1440.png` and `offers-390.png` again; restored with `git checkout --`.
- **Never a real model call or the paid eval.**
- **Backup:** `origin/feat/lane2-f1-6b` fast-forwarded `d35442f8..d9a1a1dd` (no force).
- **Screenshots** in `design\built\f1-6b\` replaced from these runs: `send-dialog-1440` now shows "Ask Dana for these 5 items" (5 of 5),
  `missing-390` the band with the one Ask; `funded-1440` and `funded-390` no longer show a band.

### Left, and why

- **I1** is F1-2g's (lane 1), release condition C463: until then the band still asks for statements and identity numbers the deal holds
  in the vault, on staff-entered files.
- **I3's lender conditions** keep their own per-card Ask: lane 1's `askClientForStip` puts the stip on the open link and approves its
  own email, and no action asks a stip without approving. The review's lane 1 carry (an action that adds items to the deal's open link,
  and no per-link task while an approved message covers the link) stays open.
- **Each staff link still adds its "Documents still missing" task** (lane 1's `document_link_create`); the one press now makes one link,
  so one task, not one per item.
- **M9** (lane 1), **concern 8** (F1-10).

### Concerns

1. Turning a link off with items still waiting on it sends those items back to "Not asked yet" (so they are asked again on a new link),
   while F1-6a's route records keep reading the links that are not off, as the portal does. The two reads now differ on purpose: the
   band says what can still be asked, the route what the client did.
2. An item received on a link that was then turned off stays "Received · accept it in Documents", and Documents' own list (F1-6a's link
   panel) still shows it under the turned-off link. Whether Accept works on a request of a turned-off link was not checked here.

---

## Fix round 2 (EN731)

From `d9a1a1dd`, on `feat/lane2-f1-6b`. Re-review: `task-f1-6b-rereview.md` (ready to merge; these are its small lane 2 fixes). Package:
`task-f1-6b-package-fix-2.diff` (`git diff d9a1a1dd..HEAD -- . ':!.superpowers' ':!.claude'`): 10 files, +106 / −15.

### Commits

| Hash | Subject |
|---|---|
| `24a38c63` | test(funding): F1-6b fix round 2 (EN731) failing first: no fee where none is billed, a received file needs a person, the dead-link condition, the one item named |
| `a508d304` | fix(funding): F1-6b fix round 2 (EN731): no fee where none is billed, a received file needs a person, the dead-link condition, the one item named |
| `408f7178` | test(e2e): F1-6b fix round 2 (EN731): the one Ask names its only item |

### Items

| Item | Closed | How |
|---|---|---|
| N5 | Yes | `noFeeFor` (offer-rows.ts) on lane 2's own `noFeeReason`, as `deal_mark_funded` decides it: an SBA offer (its product) or deal (`sba_deal`), a card product (`CARD_PRODUCTS`, or `card_product`), or a lender whose every active agreement says `extra_client_fee_allowed = false`. `feeRow` then shows "No fee" with the reason in `NO_FEE_TEXT`'s words ("SBA deals carry no automatic fee."). The page reads `extra_client_fee_allowed` in the money-only agreements read (`barsFee` per lender, null without the money grant). Unit test; mutants Y1 (the reason ignored) and Y2 (the lender's bar ignored) killed. |
| N3 | Yes | `facts.ts`: Documents needs a person while F1-6a's read finds a received file, or the band's items (`wanted`, every link through `bandRequests`) hold one received, so a file received on a turned-off link turns Documents amber as the band's card says. The records keep their portal-parity read. Unit test; mutant Y3 killed. |
| N1 | Yes | `band.ts`: a lender condition with no item key whose request sat on a link no longer open, and whose stip is past "requested", has no Ask (`stip_ask_client` would refuse it). Its line says what to do: "Asked on a link that is no longer open · for Bayview · to ask again, set the condition back to Requested in Lenders". Unit test; mutant Y4 killed. The lane 1 carry (ask a stip again when its every request is on a dead link) stays the re-review's. |
| N6 | Yes | `askAllLabel` (band.ts): with one catalogue item left the button and the dialog name it ("Ask Dana for operating agreement", "Ask Dana for a photo ID for each owner"; an abbreviation keeps its case, "SBA Form 1919"); with more, "Ask Dana for these 5 items". Unit test; mutant Y5 killed; the e2e reads "Ask Dana for articles of organization or incorporation". |
| N2 | Not mine (EN731) | Lane 1 carry, a release condition: one approval for several lender conditions. |
| N4, M2's remaining case | Not mine (EN731) | To F1-10. |

### Tests

- **Failing first (`24a38c63`):** 3 files, **4 failed, 53 passed (57)**. After: own files (57 funding and AI files) **1,269 passed**.
- **Mutants: 5 of 5 killed** (Y1 to Y5, one per fix; N5 has two).
- **Whole unit suite (under the lock): 437 files, 10,087 passed, 0 failed.**
- **Typecheck:** clean (`.next` cleared first). **Lint:** 0 errors, the 2 known warnings.
- **Setup:** db reset of lane 2, `seed:packs`, `demo:seed`, `.next` cleared, port 3000 free.
- **E2E under the lock, `--workers=1`, on `408f7178`: funding-deal 16 passed, 0 failed, first run, 4.6 min.**
- **Flakes:** none.
- **Lock:** "lane2 F1-6b fix 2", taken 17:10:54Z (free), held without a gap through the unit suite and the e2e, released 17:17:12Z.
- **C420:** the run changed no tracked file.
- **Backup:** `origin/feat/lane2-f1-6b` fast-forwarded `d9a1a1dd..408f7178` (no force). Screenshots in `design\built\f1-6b\` refreshed
  from this run.
- One slip caught before the commit: a Python edit wrote a backspace character into N6's regular expression (`\b`); the unit test caught
  it and the line was fixed. No changed file holds a control character (checked).
