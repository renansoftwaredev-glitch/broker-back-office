# Task F1-6b re-review 1 (same reviewer, 2026-11-09; fix round 1, EN729)

Lane 2, `feat/lane2-f1-6b`, d35442f8..d9a1a1dd (f75d6832, 96731cd6, d9a1a1dd; 18 files, +401 -113). Read: EN729; the report's "Fix round 1
(EN729)" section and the package; every changed file's hunks, and band.ts, missing-band.tsx and review.ts in full. Lane 1, read only:
`stip_ask_client`, `document_link_create`, `document_request_review`, `private.document_requests_guard`, `client_message_items` (the
replace and cover rules), `statement_figure_confirm` (what `read_ids` holds), `authorization_in_force`, Mark funded's fee pick,
`phaseNeeds`. Out of this round (EN729): I1 (F1-2g, C463), M9 (F1-2g), concern 8 (F1-10).

## Verdict

**Ready to merge. I2, I3, M1 and M3 to M8 are closed, and M2 for the case it named.** What is left is Minor: three small lane 2 fixes that
can go in a short round or in F1-10, and one lane 1 carry. The band and the one Ask now do what they should: a five-item ask is one link,
one approval and one chain of four messages counting "5 of 5", and nothing the client gave comes back as missing.

## Findings (new or still open)

### Minor

**N1. A lender's condition with no item key, asked on a link that has since expired or been turned off, now says "Not asked yet", and its
Ask is always refused.**
- Where: `src/components/funding/deal/band.ts:30-35` (`bandRequests` drops the waiting request) and `:75` (`toAsk = item.stipId`);
  `stip_ask_client` (migration 20261108232611) refuses any stip not in `requested` with "This condition was already asked of the client."
- What is wrong: I2's rule is right for catalogue items and conditions with an item key. A condition with an item key now goes into the
  one Ask on a new link. But a condition with no item key is matched only by its stip id. Once asked, its stip is `asked_of_client`, so the
  card's own Ask always fails, and the card's line is false.
- Failure: Bayview's "Letter explaining the March dip" was asked on a link that has since expired. The card says "Not asked yet · for
  Bayview". Ask Dana answers "This condition was already asked of the client." Nothing on the page can ask for it again. (Before the round,
  Remind failed the same way with FN010, so this is not a regression. It is the part of I2 the round could not reach.)
- Fix: in lane 2 now, when the item's stip is no longer `requested`, give no Ask and say "Asked on a link that is no longer open". Carry
  to lane 1: `stip_ask_client` may ask a stip again when every request for it sits on a dead link.

**N2. Lender conditions with an item key, asked one by one, still run one email chain each, and each email says "one more item"
(the question about the stip Ask).**
- Where: `missing-band.tsx` (the per-card stip Ask, `askClientForStip`); `client_message_items`: a newer approval replaces an older chain
  only when its list contains the older one's. `askClientForStip` approves `[item_key]` for each stip.
- What is wrong: conditions with no item key all approve `["other"]`. Each newer approval covers the older, so they share one chain and
  the email lists every open one. That part does not flood. Conditions with an item key (`voided_check`, `landlord_letter`, `payoff_letter`
  …) do not cover each other, so each press starts its own chain. The `stip_requested` template with a count of 1 reads "needs one more
  item".
- Failure: Harbor asks for a voided check, a landlord letter and a payoff letter. Three presses send the client three emails at once, each
  saying one more item is needed, then up to nine reminders.
- Ruling asked: acceptable for now, since nothing is live (EN383) and a lender rarely names more than a few keyed items. It should be a
  lane 1 carry, with a release condition if the controller wants parity with I3: one action that asks several stips under one approval
  (or asks a stip without approving), so the band can fold the lender's conditions into one press.

**N3. A file received on a turned-off link: the band says "accept it in Documents", but Documents is not marked as needing a person.**
- Where: `src/components/funding/deal/facts.ts:87-90` (`phaseNeeds` gets F1-6a's requests from links that are not off) against
  `bandRequests`.
- What is wrong: the two reads differ on purpose (the band says what can be asked; the route keeps portal parity). This is the only place
  I found where they clash on one page. Accept does work there: the link panel lists every link's requests, including a turned-off one's,
  with Accept, and `document_request_review` and the guard do not check the link's state. So the implementer's open question is answered:
  yes.
- Failure: Documents is behind the current phase and folded ("Passed with 5 of 6 accepted", no amber). The band's card points into it, and
  nothing on the route says a file is waiting there.
- Fix: give `phaseNeeds` the received requests of every link (needs only; the records keep their portal-parity read). One line.

**N4. Concern 4's fix can leave Review amber with nothing to press but Correct.**
- Where: `src/components/funding/deal/review.ts:58-63` (`flagsToLook`); `facts.ts:92`; `review-panel.tsx:198` (Confirm only for a number to
  check or changed).
- What is wrong: after all six are confirmed, any read saved later counts that read's flags plus every flag across files. Flags across
  files ("More than one account", a gap between months) never go away. If that read moves no number (an older month, or Read again with the
  same result), every number stays confirmed, so no Confirm button shows. Only a newer confirmation clears it, and the only way to make one
  is Correct with the same value.
- Failure: a deal with two accounts. Staff confirm all six, then read an older statement. Review turns amber and needs you, possibly from
  Lenders or Offers, and the headline says nothing about it. The phase shows six confirmed numbers and a flags list with nothing marked as
  new.
- Fix: count only cross-file flags that are new (not in `proposeFigures` over the confirmed `read_ids`), and mark the new flags in Check
  this. Or let Confirm show again on a confirmed number while a new flag stands ("Confirm again"). Or accept with a spec note.

**M2 (still open in part). A corrected number shows "Changed" after Read again of a statement behind it, even when the new read is the
same.**
- Where: `review.ts:117-124` (`proposedThen` filters today's periods by the confirmed `read_ids`).
- What is wrong: `statement_figure_confirm` stores every saved read of the deal in `read_ids`, and that part is right. But a read discarded
  by Read again no longer has periods, so `proposedThen` works out the old proposal without that read's month. With the test file's data,
  a corrected revenue average confirmed over reads 1, 2 and 3 and then Read again on read 1 compares today's $82,333.33 with "then" =
  $81,500 (two months). That is "changed" though the statements are the same. While the new read is still queued, the opposite happens: a
  real drop is hidden. The fourth-statement case M2 named is fixed.
- Fix: when a read in `read_ids` is no longer saved, the old proposal cannot be rebuilt. For a corrected number, show it as needing a check
  with words that are true ("Read again since it was corrected on Nov 3"), not "Changed". Or carry to lane 1: keep the confirmed proposal on
  `statement_figures`.

**N5. "Our fee, as agreed" shows a fee on offers that Mark funded will never bill.**
- Where: `src/components/funding/deal/offer-rows.ts` (`feeRow`) and `funding-deal-view.tsx` (`moneyRows`); Mark funded's `v_reason`
  (`sba`, `card_product`, `lender_bars_fee`); lane 2's own `noFeeReason` and `NO_FEE_TEXT` in `src/lib/funding/money.ts`.
- What is wrong: M7 made the card pick the same fee consent as Mark funded, but Mark funded bills no fee for SBA, card products, or a
  lender whose active agreement bars an extra client fee. The card still works the fee out for those offers. (I missed this in the first
  review.)
- Failure: a money holder sees "Our fee, as agreed $1,800 · 3% of the amount funded" on an SBA offer, but the deal is funded with no fee
  line.
- Fix: in `feeRow`, give the offer's product and its lender's `extra_client_fee_allowed` to `noFeeReason`, and show its words ("No fee:
  SBA deals carry no automatic fee"). Add `extra_client_fee_allowed` to the money-only agreements read.

**N6. With one catalogue item left, the band's button reads "Ask Dana for this item" and names nothing.**
- Where: `missing-band.tsx:45` (`many(1)`), shown at `:110`.
- What is wrong: the button sits by the heading, not on a card, and the card has no button of its own any more. "This item" points at
  nothing for a screen reader user, or for anyone scanning the band (WCAG 2.4.6).
- Fix: with one item, name it: "Ask Dana for the operating agreement" (or keep "this item" and add the title to `aria-label`).

## The checks asked

- **I2: closed.** `bandRequests`: every request of an open (`active`) link counts. On an off or expired link, only `received`,
  `accepted` or `done` count. That is every status the table allows besides `needed` and `replace`, and both of those cannot be reached on
  a dead link, since the approval needs `revoked_at is null and expires_at > now()`. Nothing the client gave comes back: a received file
  stays "Received", an accepted one stays off the band. Nothing still needed is hidden: an item is dropped only when it is accepted
  somewhere. A file sent back for replacing on a dead link correctly goes back to Ask. The waiting item on a dead link goes back to Ask for
  catalogue items and conditions with an item key (the one Ask). Conditions with no item key are N1. An expired link can come back to life
  when the client asks for a new link (§13.1), so at worst an item is asked on two links. That is harmless. The unit test covers each
  state; the e2e turns a link off and checks all three outcomes.
- **I3: closed for catalogue items.** One `createDocumentLink` with every not-asked catalogue item (the identity numbers left out), then
  one `approveClientMessage` with all their keys. `client_message_approve` takes the newest link that asks for every key, which is the new
  one. `approvedState` fills `{missing}` and `{total}` from that link's requests for those keys, so the email says "5 of 5" and the preview
  matches. The e2e proves one link with 5 requests and one chain of 4 messages, each naming 5 keys. At most 17 catalogue items carry a
  class, under the 20-key limit. A later Remind on one card sends one email now, and its reminders give way to the broader chain
  (`client_message_items`' second rule), so Remind does not start a second flood. One link still makes one "Documents still missing" task
  (lane 1, already a carry). Lender conditions: N2.
- **Band and route.** They can differ only as N3 describes. The counts on the route ("1 of 6 accepted", the Documents headline, Documents
  proved) now read the same `missingItems` result as the band. The records' phase keeps the portal's read, so the two never disagree
  about which phase is current.
- **M1:** closed (the code is gone, a `shortcut:` comment is in, and the test puts a connect timeout on the estimate side). **M3:**
  closed (a refused confirm calls `router.refresh()`; the e2e presses again with no reload). **M4:** closed (`toCheck` = not confirmed,
  `toType` = no proposal; "Type N numbers next" only when only those are left). **M5:** closed (NSFs and Existing advances). **M6:**
  closed (`p.deal.status === "open"`; the e2e checks the funded deal). **M7:** closed for the consent's pick (N5 is new). **M8:** closed.
  **M2:** see above. **Concern 4's edge:** closed, with N4 as its cost.
- **The corrected fee test:** right. `authorization_in_force` drops a grant when a later revocation of the same contact and kind exists,
  whatever it `revokes_id`. So revoking grant 2 also withdraws grant 1, and a grant made after the revocation counts. `agreedFeeScope`
  orders captured_at desc, id desc as the SQL does, and the page reads the contact's rows only.
- **No regressions.** Money: `feeScope` is still passed only with money access (`page.tsx:593`), and `agreedFeeScope` runs on the server.
  Send is still the approval. C455's `seenAt` is unchanged. C456: refused or unknown hosts still add no estimate. C457 is unchanged.
  Words: the new strings ("Ask Dana for these 5 items", "Type 2 numbers next.", M8's line) pass the claims check in the unit tests. WCAG:
  the band's new button is 44 px on a phone (the e2e checks every band button), and the dialog's item list has a name. `review.ts` and
  `statements.ts` now say at the import that `actions/common.ts` is server code.

## Tests run here

At d9a1a1dd: deal-band, deal-review, offer-rows, headline, route-facts, statements, statement-scan and ai/statement: 8 files, **199/199
passed**. No e2e, whole suite, typecheck or lint (not allowed here); I relied on the report: whole unit 10,083/10,083, e2e 38/38, typecheck
and lint clean, 15 mutants killed. N1, N4 and M2's case come from reading the code and SQL, not from a run.
