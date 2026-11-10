# Task F1-10 re-review 1 (fix round 1, EN745; same reviewer, 2026-11-10)

Lane 2, `feat/lane2-f1-10`, 3f461875..159d03ef (5 commits, 14 files, +432 -200). Read: EN745; the report's "Fix round 1 (EN745)" section;
the source diff in full and the unit and e2e diffs (deal-band, deal-review, review-panel, stips-list, funding-deal, funding-hq, submissions);
lane 1, read only: `figuresWaitingFrom`, `askClientForStips`, `approvedState`, `client_message_link_items` (newest body, with the
`stip_id is null` held rule), `link_document_complete`; `attention-list.tsx` and its users (Agency HQ, Funding HQ) with `hq.spec.ts`;
`portal.ts`'s `neededGroups`. Screenshot: deal-recheck-1440.

## Verdict

**Ready to merge.** I1, I2, I3, M2 to M5 and M7 are closed as EN745 rules. Nothing new is Critical or Important. Four Minors: N1 is a
lane 1 carry that I suggest the controller attach to C464 before staging; the other three are small lane 2 follow-ups that can wait.

## Release conditions

- **C440: met, no regression.** No portal code changed this round. The portal unit files pass. The report's final run passed
  funding-portal 9/9.
- **C448: met, no regression.** Step 5 and the sign route are unchanged. The report's final run passed funding-apply 5/5.
- **C460: met, no regression.** The same. M1 is carried as C472 (lane 1, F1-2h).
- **C463: met, no regression.** `held` is still passed to `missingItems` (`funding-deal-view.tsx`). Its e2e is in funding-deal 18/18.
- **C464: met.**
  - No per-condition Ask remains anywhere on a funding deal. `StipsList` lost its Ask. Its only renderer is `SubmissionsPanel`, whose only
    caller is `FundingDealView`. No component still calls `askClientForStip` or `stip_ask_client`.
  - Other packs' pages do not render these components, so they are unchanged.
  - One press is one `stips_ask_client` call (all or nothing) and one approval, with the keys sent once each. That gives one link and one
    chain. The e2e shows 4 messages on 1 link naming 3 keys, and the no-open-link case in `submissions.spec.ts` makes one new link that
    carries the chain.
  - Dead-link conditions now go into the press. A condition counts as dead only when its item is not asked and none of its requests was
    received, which is exactly when F1-2g's `stip_ask_client` asks it again. The "set back to Requested" advice is gone.
  - M2 is done: every `requested` or dead-link condition of an item goes in, across lenders. M3 is done: `stipsBatch` stops at 20
    conditions, the label says "the first 20 of these 23", and the status line says how many items are left.
  - One case still shows the same title twice and counts it twice (N1).

## Checks asked for

- **M4: closed.** The dialog now lists and counts what the send will fill (`stipsEmail`, which mirrors `approvedState` over
  `client_message_link_items`):
  - open requests of the press's keys already on the link come first, in link order, then this press's conditions, one per lender;
  - received, sent-to-lender and cleared conditions are left out, as the send leaves them out.

  One narrow gap remains (N3).
- **I2: closed.** `review()` calls lane 1's `figuresWaitingFrom` on the deal's own read and confirmation rows. A number is "back for a
  check" exactly when HQ counts it: its confirmation is older than the newest read saved or discarded (HQ counts `>=`, the deal page `<`;
  same instant). The six-case unit test compares the deal page's `toCheck` with HQ's count on the same rows and checks that each waiting
  number has Confirm or Confirm again. The e2e shows 6 on both pages, then 5 on both after one Confirm again.
  - **Is the UX acceptable? Yes.** After new statements come in, a person looks at each number again before lenders see it. That is
    honest, and it fits §16.4. Each card shows the kept value and "The statements now give $X" side by side, so a same-number check is one
    glance and one press, six at most. This reverses N4's goal (no amber after a read that moves nothing), but EN745 chose that knowingly.
    If the presses become a burden later, a single press for every number whose statements still give the kept value would be enough. Or,
    once lane 1 keeps the proposal at confirm, both pages can move together.
- **I3: closed.**
  - The large number is the value confirmed then, and "The statements now give $X" (or "no number") sits under the state line.
  - Confirm sends `n.proposed`, and its accessible name carries that number. Confirm again sends the kept value and its note, and shows
    only when the two differ or the statements give no number. When they match, only Confirm shows, and the note goes, rightly, because the
    number is no longer a correction.
  - **Can either stamp something wrong? Not silently.** Both values are on the card. The server recomputes the proposal and `corrected`
    itself, and refuses with FN008 if a read changed since the page loaded. The remaining risk is a mis-press: the visible labels do not say
    which number each button takes (N2).
- **M5: closed.** "Statements read or removed since it was confirmed (or corrected) on Nov 9, 2026" is true for a read again, a new read
  and a disposal.
- **M7: closed, and safe for Agency HQ.**
  - The only change is `max-md:h-11` on the Needs you action link in `attention-list.tsx`. Below md that row is 44 px tall; nothing gets
    wider and nothing moves sideways.
  - Agency HQ (`/hq`) uses the same list. `hq.spec.ts` and `agency-os.spec.ts` do not measure that link, the unit test
    (`attention-list.test.ts`) checks no classes, and no test compares screenshots.
  - `hq.spec.ts` was not in the gate run, but nothing in it depends on the change.
  - Rows using `item.controls` (Mark as done) are unchanged.
- **The implementer's concern (the same title twice): yes, a lane 1 carry, and wider than the email's words.** See N1.

## Findings (new or still open)

### Critical

None.

### Important

None.

### Minor

**N1. Two lenders asking for the same item: the client is asked for it twice and reminded after the first upload (lane 1 carry).**
- Where: `band.ts:85` (M2: every open condition of the key goes into the press); lane 1's `stip_ask_client` adds one request per condition;
  `link_document_complete` marks only the request uploaded to; `approvedState` counts open requests; the portal's `neededGroups` draws one
  card per request.
- What is wrong: more than the duplicated title. The link holds two requests with one key.
- Failure: Harbor and Third Lender both ask for a voided check. Dana's email says "needs 4 more items" for 3 documents, listing "A voided
  business check" twice. Her file shows two voided-check cards. After she uploads one, the reminders go on: "needs 1 more item: A voided
  business check". Meanwhile the deal page already reads the item as received, because it matches by key (§14.2: one upload satisfies an
  item for every lender that asked).
- Fix (lane 1): within a link, one item key is one thing to give. Either an upload marks every open request of that key on the link
  received (and their conditions), and the email counts and lists each key once; or `stip_ask_client` hangs a second condition of a key on
  the open request already there. Since C464 asks for a chain "that counts the real items", I suggest carrying it under C464 so it lands
  before staging. Lane 2 interim, if the controller prefers: put only one condition per key into the press. The client is then asked once,
  and staff mark the other lender's condition by hand.

**N2. Confirm and Confirm again do not say which number they take, and the large number is the one Confirm does not take.**
- Where: `review-panel.tsx` (FigureRow, the two buttons); deal-recheck-1440 (NSFs: a large "2", "The statements now give 1", then
  [Confirm] [Confirm again], both filled).
- Failure: a sighted person reads "Confirm" beside the big "2" and stamps 1. The card then shows 1 as confirmed, so it is visible and can
  be corrected, but it is an easy mis-press on a number lenders see.
- Fix: put the number in the visible label, for example "Confirm 1" and "Keep 2" (or "Confirm again: 2"). Keep the accessible names as they
  are; the visible label stays inside the name (WCAG 2.5.3).

**N3. The dialog can list a declined lender's open condition that the email leaves out.**
- Where: `funding-deal-view.tsx` passes every stip that is not cleared to `MissingBand`; `stipsEmail` (`band.ts:146`) counts their open
  requests. The send drops conditions of ended submissions (`private.funding_stip_asked`).
- Failure: Bayview's title-only condition is still open on the link when Bayview declines. Staff ask Harbor's title-only one. The dialog
  says "needs 2 more items"; the email says "needs one more item".
- Fix: pass only the stips of live submissions (`submissionEnded` in `missing.ts`) to the band's email list.

**N4. The Lenders hint points to a press that may not be there.**
- Where: `stips-list.tsx:25-27` shows "Ask Dana for these from Missing, at the top of the page…" whenever a sent, open submission has a
  `requested` condition.
- Failure: the band has no lenders' press when the deal has no contact or is no longer open (`canAsk`), or when the item is already
  accepted on the link (no card). The hint then sends staff to a button that does not exist. In the last case nothing needs asking: staff
  should mark the condition received.
- Fix: show the hint only when the band's press holds that condition (pass the ids the press would ask), else say nothing.

## Tests run here

9 unit files at 159d03ef: deal-band, deal-review, review-panel, stips-list, attention-list, hq-page, portal, application-steps and
portal-page. **169/169 passed.** I ran no e2e, whole suite, typecheck or lint (not allowed here). For those I relied on the report:
whole unit 10,170/10,170, final e2e 45/45, funding-hq 9/9, funding-deal 18/18 on the final head, typecheck and lint clean.

## Not checked

- No browser run; M3 with more than 20 real conditions (unit only); 200% text on the Review card's new line.
- Lane 1's link-state rules beyond what N1 needs.
