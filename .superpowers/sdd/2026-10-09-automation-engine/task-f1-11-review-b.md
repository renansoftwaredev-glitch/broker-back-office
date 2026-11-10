# Task F1-11 part B: fresh review (lane 2)

**Verdict: CHANGES NEEDED.** 0 Critical, 2 Major, 5 Minor.

Reviewed: lane 2 `feat/lane2-f1-11` at `0d838aa0` (part B is `a52f5420..0d838aa0`: 54539613, 39b16630, 0d838aa0; 19 files), the brief
(part B and the EN769 additions), the report's part B and its 7 concerns, `task-f1-11-review.md` (M1, M2, M3, M6), `task-f1-2j-review.md`
(M2, M3 and its hand-off list), `task-f1-2j-report.md` (what lane 2 must do, fix round 2), spec revision 1.7 §13.2, §13.5, §17.1, §20,
rulings EN756 to EN769, and the lane 1 sources part B reads on 0bc1a21d: `src/lib/vault/link.ts` (`OfferFee`, `offerFees`),
`src/lib/vault/link-text.ts`, `src/lib/funding/money.ts` (`feeCents`, `noFeeReason`), migration `20261110142407_funding_f1_offer_fees.sql`
(`client_message_approve`), and the SQL it calls (`client_message_link_items`, `_asks`, `_waits`, `stip_ask_client`, `stips_ask_client`,
`funding_items_held`, `deal_mark_funded`). Memories: funding-no-state-rules, deliver-what-we-promise, three-goals, funding-offer-policy.

C477 (the release condition) is met: the cards show the agreed fee or "No fee" and why, from the right offer, in the client's zone, on both
views, with nothing staff-only in the page or its payload. C479, M1, M2, M3 and M6 are met. The two Majors are both "the Send dialog
previews an email that is not the one that goes", which the brief makes part of this task (EN769, F1-2j review M2). Both are older than
F1-11 in origin, but part B's own e2e scenario shows the first one, and the second is reachable on ordinary deals.

## Findings

### B1 (Major). The lenders' press previews the card's title; the email lists the condition's own title.

- Where: `src/components/funding/deal/band.ts:202` (`stipsEmail`, `batch...map((s) => s.title)`), fed by `:141` (`behind`'s
  `title: item.title`) and `:147` (`title: c.title`); shown by `missing-band.tsx:53-56`.
- What is wrong: an `AskStip`'s title is the band card's title. For a keyed condition that is the catalogue title ("A photo ID for each
  owner"). The send fills `{stip}` from the link's requests (`approvedState` over `client_message_link_items`, the dialog's `stip` and
  `count` are stripped by `client_message_approve`), and `stip_ask_client` writes each request with the condition's own title
  (`v_stip.title`, here "A photo ID").
- Failing scenario (this task's own e2e, `tests/e2e/funding-deal.spec.ts:847`): on the co-owner deal the press dialog lists "A photo ID
  for each owner" and its subject reads "... needs one more item: A photo ID for each owner". The email that goes says "... needs one more
  item: A photo ID". The same test then shows Remind's preview "needs one more item: A photo ID", so the two previews of the same email
  disagree. Any lender whose condition title differs from the catalogue title ("Driver's license, guarantor") gets an email the approver
  never saw. §15.2: Send is the approval of the exact email.
- Fix: in `stipsEmail`, list each item asked now by the title its request will carry: the first condition of `s.ids` (stips_ask_client
  runs the ids in array order, so `ids[0]` makes the request and the others share it), e.g.
  `stips.find((x) => x.id === s.ids[0])?.title ?? s.title`. Keep the card title for the button and the dialog title. Add a unit case (a
  keyed condition titled differently from its card) and change the e2e at `:847` to expect "A photo ID".

### B2 (Major). Remind's preview (and the press's "asked before" lines) read every open link; the send reads one link.

- Where: `band.ts:81` (`onLink` filters `r.open` over all links), `:121-129` (template and `values`), `:196-200` (`stipsEmail`'s `before`).
  This is the implementer's concern 3.
- What is wrong: `client_message_approve` sends on one link: the newest open link that asks the key under the template (`order by
  l.created_at desc, l.id desc limit 1`), and the send counts and names only that link's requests. The band sums all open links. The
  implementer judged this "two open links ask the same key", which sounds rare. It is not rare for a lender's title-only items: their key
  is always `other`, and "Ask Dana for these N items" makes a new link on every press (`createDocumentLink`), so a later condition lands on
  a newer link (`stip_ask_client` takes the newest).
- Failing scenario: Harbor's "Lease" is asked on link B. The staff then press "Ask Dana for these 2 items" (a lender's required catalogue
  items), which makes link C. Bayview's "Letter" is then asked, on C. Remind on the Lease card previews "needs 2 more items: Lease, Letter".
  The approval picks C, and the email says "needs one more item: Letter". For a keyed item the documents email's "N of M" can differ the
  same way.
- Fix: carry the link on each `BandRequest` (`linkId`, `linkMade`; the deal page already loads `id` and `created_at` for each link, `page.tsx:94`
  and `:469-474`). For a Remind, pick the link as the approval does (the newest open link with a request of the key under the chosen
  template: a live lender's request for the stip email, any request of the key for the documents email) and fill `values` from that link
  only. Do the same for `stipsEmail`'s `before` (the press goes to the newest open link). Unit cases: two open links, title-only items on
  both; a keyed item on both.
- For the controller (lane 1, not this task): in that scenario the server's own choice is also poor. A Remind pressed on the Lease card
  reminds the client of Letter only, because the approval has no way to name a request or link. With B2 fixed, the dialog at least shows
  that honestly. A lane 1 carry could make the approval prefer the newest link where a named item still waits, or take a request id.

### B3 (Minor). A 0% or $0 fee reads as a billed fee with "about $0".

- Where: `src/lib/funding/portal.ts:288-290` (`feeLine`).
- What is wrong: `authorization_scope_valid` allows `fee_bp = 0` and `fee_cents = 0`, and the staff form says "From 0 to 50"
  (`link-panel.tsx:365`, `actions/links.ts:113`). F1-2j's review listed this for part B ("Decide the words ... not '0% … about $0'"). It was
  not handled and has no test.
- Failing scenario: staff set 0% of the amount funded; the client ticks it. Harbor's card says "Our fee, as you agreed on Nov 10, 2026:
  0% of the amount funded, about $0 if $60,000 is funded, billed after your funds arrive."
- Fix: when `cents === 0` or `bp === 0`, return a plain line such as "No fee from us on this offer." (or "Our fee, as you agreed on
  {date}: none."). One unit case each.

### B4 (Minor). The BOXES words say "A box was added" when none was.

- Where: `src/components/funding/apply/sign-step.tsx:15` and `:83-88`. This is the implementer's concern 6.
- What is wrong: the route also answers BOXES for a needed box the page shows as "cannot be completed on this page" (no scope), and for a
  ticked box that has since gone. After the reload nothing was added, so focus falls back correctly, but the status line still says "A box
  was added to this page. Read it and tick it, then sign."
- Failing scenario: a staff-made permission whose scope cannot be said in words. The applicant ticks everything they can, presses Sign
  and send, hears "A box was added", finds no new box, and presses again with the same answer.
- Fix: once the reload ends with `added` empty, show `LINK_COPY.signBoxes` (or words for "a box on this page changed") instead of
  `signBoxAdded`. A unit test of the choice; the e2e can stay as it is.

### B5 (Minor). M3's "not asked twice" test uses raw waiting, so a sent-in condition still blocks a dead link's re-ask.

- Where: `band.ts:89` (`!asLender.some(waits)`).
- What is wrong: `stip_ask_client` lets a condition asked on a dead link be asked again unless the request it shares still waits for a
  condition that is itself still `asked_of_client`. A lender request whose condition is `received` or `sent_to_lender` no longer waits for
  the send (`client_message_link_items` reads it as received; the band's own `isOpen` says so too), but `waits` still counts it.
- Failing scenario: Harbor's photo ID request on the open link is still `needed`, but staff marked Harbor's condition received from a
  file they got another way. Bayview's photo ID condition was asked on a link that has since expired, and "owner 2 of 2" makes the item
  read asked. The band never puts Bayview's condition in the press, and Remind goes as the documents email. M3's outcome comes back.
- Fix: `!asLender.some(isOpen)`. One unit case.

### B6 (Minor). Test gaps.

- No test shows an expired offer hides the fee line (`link-page.tsx:357` sits inside `!offer.expired`; the report claims it).
- The C480 e2e asserts the press preview's wrong title (B1) instead of the email's.
- Remind's preview is compared with the queued template only, never with the queued message's rendered values. A unit of
  `approvedState` against the band's `values` for the same rows would pin B1 and B2.
- The M2 focus fallback (no box added) has no browser check (concern 6).

### B7 (Minor). "You have not agreed to a fee" is wrong after a consent was withdrawn.

- Where: `src/lib/funding/link-copy.ts:106`.
- What is wrong: `no_fee_agreed` also covers a fee consent the client gave and then withdrew (`authorization_in_force` finds none).
- Fix (optional): "No fee from us on this offer: no fee agreement is in place." It keeps the meaning and is true in both cases.

## Concerns judged

1. **Flat fee shows no "about": accept.** EN762's "(or a flat fee)" allows the figure; it does not require it. "about $1,500 if $60,000 is
   funded" would suggest the amount depends on what is funded, which a flat fee does not. "$1,500, billed after your funds arrive" is exact.
2. **The no-fee reason words are the implementer's: accept**, with B7's tweak. They are plain, pass `claimProblems`, name no lender
   agreement or commission, and match Mark funded's reasons. "It is SBA financing" and "it is a credit card" are fine for business owners.
3. **The Remind preview may count two open links: fix (B2).** It is more than an edge for title-only items.
4. **The lenders' press preview lists the card title, not the condition title: fix (B1).** It is older than this task (F1-10), but
   it is the Send dialog on the path C480 built, and part B's requirement is that the dialog previews the email that goes.
5. **The demo shows no agreed fee: accept.** The demo cards say "No fee ... you have not agreed to a fee", which is true for its data,
   and docs/demo.md row 11 says so. Showing a billed fee in the walk-through is a later demo-plan choice.
6. **The no-box focus fallback is not checked in a browser: fix the words (B4).** The focus logic itself is right by reading: it goes to
   the first unticked open box, else Sign and send, never the body.
7. **The full gate ran before the outline commit: accept.** 0d838aa0 changes only class names on two inputs. The report's
   funding-apply 5/5, typecheck, lint and its unit file cover it. I saw the outline in `part-b-step-5-box-added-390.png`.

## What I checked

**C477, the fee on the offer cards.**
- The join is by offer id: `page.tsx:69-72` builds `{ [offerId]: sentence }` from `portal.offerFees` and passes it through `common`, so
  both the file view and the older link page get it. An offer with no entry shows no line (fail closed).
- Billed: the agreed terms (amount, or rate with its basis in the fee box's own words) and the date of the consent, in the client's zone
  with the year. The "about" figure is only for a rate of the amount funded on an offer that states its amount, worked out with
  `feeCents` (half up, the fee line's rounding) and formatted by `money`. Net-disbursed rates and flat fees get none (EN762).
- Not billed: "No fee from us on this offer" plus a plain reason; `NO_FEE_TEXT` is never used.
- Expired offers show "expired" only (the fee is inside `!offer.expired`).
- Nothing staff-only reaches the client: only finished sentences are passed to the client component; `portal` itself is not. The
  sentences carry no commission, fee-line, agreement or money-grant figure. The terms are the link contact's own (lane 1's read, pinned by
  F1-2j's pgTAP), so no other client's terms can appear. The initial HTML carries the RSC payload inline, so the e2e's HTML check covers it.
- 390 px: the line wraps under the figures behind a rule; seen in `part-b-portal-offer-fee-390.png`; the e2e checks no sideways scroll and
  axe.
- Gap: a zero fee (B3).

**C479.** `seed-demo.ts` now imports `describeScope` and `signedApplicationText` from `@/lib/vault/link-text` (not the server-only
`link.ts`) and builds each box as the sign route does (`sign/route.ts:114-118`). The seed reads every authorization request on the
online-application link, while the route keeps only data sharing, credit pull and fee terms. On that link these are the only kinds, so
the text is the same. The demo e2e checks every scope line in View.

**C480's rest and F1-2j review M2 (Remind's template).** I compared the band's choice with `client_message_approve` on 0bc1a21d key by key.
- The band sends the stip email only while a live lender's request of the key waits on an open link (the server then never switches),
  else the documents email while a catalogue request waits there. The server keeps that as sent; with nothing waiting either way, the
  server refuses both. So the template that goes is the template previewed in every case.
- "Waits" matches the server's: needed or replace, a condition's request counted as received once its condition is received or sent to
  the lender, ended or cleared conditions left out.
- The values match `approvedState` on a single link. B1 and B2 are where they do not.
- The vault-held override (a catalogue request read as accepted) can make a Remind be refused ("We already have everything"), never sent
  with other words. It only arises when the key is held while a lender's condition keeps the item missing.

**F1-11 review M1.** The card names as asked only lenders whose ask is on an open link: "· for the application · not asked yet for
Example Capital (Demo)", then "· for the application and Example Capital (Demo)". The words are the same whether or not the press shows.
`askedBy` and the stip's `lender` both come from `p.submissions[].lender`, so the filter matches.

**F1-11 review M2 (WCAG 3.3.1).** New words for BOXES. After the reload the added box gets `aria-invalid`, a red outline and focus, and its
`aria-describedby` reads its words and the status line. The typed name and the ticks stay: the inputs are uncontrolled and SignStep stays
mounted. The e2e checks focus, `aria-invalid` and the name. The effect waits for the transition (`waiting`) to end. Only B4 is left.

**F1-11 review M3.**
- A condition asked on a dead link goes back in the press while no lender's request of the key waits on an open link.
- The check is by key, so a condition joined to another's open request (C474) is not asked twice.
- This matches `stip_ask_client`'s own re-ask rule, except for B5.

**F1-11 review M6.** The source scan pins the close and the Funded move at `h.fundedAt` and bans any fixed-hour timestamp in the seed.

**Product rules.** The new client words name no AI, tool or vendor, promise no result, and name no lender beyond the offer card's
existing title. They show no commission. Lender names stay on the staff deal page.

**Tests.** The failing-first e2e runs failed for the right reasons, except step 5's, which failed on its words before the focus checks ran
(the report says so). The mutant list covers the pure parts. Where the tests are weak is B6.

## What I ran

In lane 2 at `0d838aa0` (read-only; nothing changed, staged or committed):
- `npx vitest run tests/unit/funding/portal.test.ts tests/unit/funding/deal-band.test.ts tests/unit/funding/portal-page.test.ts
  tests/unit/funding/application-steps.test.ts tests/unit/scripts/demo-data.test.ts tests/unit/hq/attention.test.ts`: **6 files, 273 of
  273 passed.**
- `npx vitest run tests/unit/funding/templates.test.ts tests/unit/vault/link.test.ts tests/unit/funding/money.test.ts`: **3 files, 69 of
  69 passed.**
- Opened `part-b-portal-offer-fee-390.png` and `part-b-step-5-box-added-390.png`.

Not run: e2e, the whole unit suite, typecheck, lint, `db reset`, `demo:seed`, `demo:reset`. For those I relied on the report (whole unit
444 files, 10,261; typecheck and lint clean; e2e 79 passed with one load flake that passed 9/9 alone). B1 is shown by reading the code
and by the task's own e2e data (condition "A photo ID", card "A photo ID for each owner"). B2, B3 and B5 come from reading the code, not
from a run. I did not read `.env.local`, `.demo/login.md` or `client-audits/`, and did not touch the e2e lock.
