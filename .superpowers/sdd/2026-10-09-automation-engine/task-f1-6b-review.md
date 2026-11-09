# Task F1-6b review (fresh reviewer, 2026-11-09)

Lane 2, `feat/lane2-f1-6b`, base 0fe6d59b, head d35442f8 (4 commits, 27 files, +2,368 -133). Read: the brief (bar a to j, the carries,
EN717); the report and the package; spec revision 1.7 §14, §15, §16.1, §16.4, §16.5, §17.0, §17.1, §17.6, §17.7, §20, §23; the F1-6a, F1-2b
and F1-3b reports and reviews named in the brief; every changed file in full. Lane 1, read only: `missing.ts`, `actions/client-messages.ts`,
`actions/offers.ts` (`askClientForStip`, `approved`), `actions/links.ts` (`createDocumentLink`), `actions/statements.ts`,
`actions/applications.ts`, `data/funding-consents.ts`, `connectors/client-messages.ts` (`approvedState`), `step.ts` (`apiFailure`), the
SQL of `document_link_create`, `client_message_approve`, `client_message_items`, `link_portal_view` (signed_at), `statement_figures`,
`authorization_in_force` and Mark funded's fee pick. Screenshots: review-1440, review-390 (cropped), offers-1440, offers-staff-1440 (cropped),
send-dialog-1440, funded-staff-1440.

## Verdict

**Fix round needed: three Important findings (I1 to I3), all about what the Missing band counts and asks.** The rest is Minor. The other
parts are well built: the money rows never reach a person without the grant, Review sends the database's own time, Read again is per file
on F1-3b's safe order, C428, C429 and C433 are right, and the words pass the claims check.

## Findings

### Important

**I1. Things the deal already has outside its links count as missing, so the band and the headline ask the client for them again.**
- Where: `src/components/funding/deal/funding-deal-view.tsx:145-160` (missingItems and the band get only link requests);
  `band.ts:40-51` and `:62` (the identity numbers); `headline.ts:166` (the Documents row); `facts.ts:79` (Documents proved).
- What is wrong: §14.3 takes away "items with an accepted document on the deal". The page gives `missingItems` only the requests on the
  deal's links. Two things on file are never seen:
  - Bank statements, photo IDs or tax returns that staff uploaded to the vault on the deal. The implementer's own `review-1440.png` shows
    it: five statements are listed and three are read in Review, and on the same page the band says "Business bank statements … Not asked
    yet · for the application" with Ask Dana.
  - The identity numbers. They are a base item for every product. A staff link can never ask for them (`createDocumentLink` refuses
    `details`), and numbers typed into the vault do not count. So on every staff-entered file (Funding HQ's New deal makes no link) the card
    stays forever, saying "given on the online application" about a file that never had one.
- Failure: (a) staff press Ask Dana on the statements card and the client gets an email asking for statements the broker already holds.
  (b) In Documents, once everything else is accepted, the headline says "1 document to go. Dana uploads next." and its Ask Dana goes to a
  card with no button. Documents can never get its tick on a staff-entered file, and the band never goes away.
- Fix: the controller rules, since §14.3 says the deal page and the portal read one result. In lane 2 alone: before `missingItems`, add
  an accepted request for each item that has its own vault class (`bank_statements` for a stored `bank_statement` on the deal, `owner_id`
  for `identity`, `tax_return` for `tax_return`), and for `details` when the contact's identity numbers are in `vault_values` (the page
  already loads them in `loadDealLenders`). When they are not, the card says where staff add them, not "given on the online application",
  and the Documents headline does not count an item nobody can ask for. The cleaner fix is a lane 1 carry: `missingItems` takes what the
  deal holds outside links, so the portal reads the same. Tests: a staff upload satisfies its item; numbers in the vault satisfy
  `details`; the headline never offers Ask for an item with no button.

**I2. The band reads only links that are not turned off. Accepted items on a turned-off link come back as "Not asked yet", and an item
asked on an expired link gets a Remind the database always refuses.**
- Where: `funding-deal-view.tsx:145` (`p.links.filter((l) => l.state !== "off")`, which F1-6a used for its own count); the open-link rule
  in `client_message_approve` (`l.revoked_at is null and l.expires_at > now()`, migration 20261109030309).
- What is wrong: the filter does two things wrong. (a) A link staff turned off still holds accepted requests, and those documents are on
  the deal. Dropping the whole link drops them too. (b) An expired link's requests are kept. So an item asked only on an expired link
  shows as "asked" and gets only Remind. Remind needs an open link that asks for the item, so it fails with FN010, or with "This deal has
  no open link for its contact". The card offers no Ask.
- Failure: (a) staff turn off a link after its items were accepted, which is normal tidying. The band then shows those items as "Not asked
  yet" with Ask Dana. The Documents count falls back to "0 of 6 accepted". One press emails the client for documents they already gave.
  (b) An item asked three weeks ago on a link that has expired: every Remind press gets a refusal, and nothing on the band can ask again.
- Fix (lane 2, one map in the view): give `missingItems` and the band the requests of every link on the deal. Leave out only requests
  still waiting (not received, accepted or done) on a link that is off or expired, so the item goes back to "not asked" and gets Ask (a
  new link). Received and accepted requests count wherever they sit. Unit cases for both, and an e2e step: turn a link off after its item
  is accepted, and the card stays away.

**I3. Ask on a catalogue item makes a new link, a new email chain and a staff task for each item, and each email tells the client
"1 of 1" (implementer's concern 4).**
- Where: `missing-band.tsx:61-66` (`createDocumentLink` with one document, then `approveClientMessage` with one key); `missing-band.tsx:42`
  (the preview); `document_link_create` adds a "Documents still missing: 1 of 1" task for every link it makes; `approvedState` fills
  `{missing}` and `{total}` from that one link's items.
- What is wrong: no lane 1 action adds an item to the open link, so each press makes its own link. A reminder chain is replaced only by a
  newer approval on the same link, so every link runs its own chain. §14.4 asks for "one press ('Ask for Bayview's 3 items')".
- Failure: on a new staff-entered file, staff press Ask Dana on the five catalogue cards. The client gets five emails at once, each with a
  different link and each saying "Documents still missing: 1 of 1", then up to fifteen reminders in the week. Staff also get five follow-up
  tasks on top of the reminders that already chase the same items (§15.3 keeps tasks only as the fallback). Each press also issues a staff
  token that is never shown.
- Fix: the controller rules between these. Lane 2 now: one band-level press, "Ask Dana for the N items not asked yet". It calls
  `createDocumentLink` once with every not-asked catalogue item and `approveClientMessage` once with all their keys (the action takes up to
  20). Its Send dialog says "N of N". The per-card Ask stays for adding one item later. Carry to lane 1: an action that adds items to the
  deal's open link, and no per-link task while an approved message with reminders covers the link.

### Minor

**M1. C456 is closed for a refused or unknown host, but not for a connect timeout, though the code and its test say so.**
- Where: `src/lib/ai/statement.ts:212` (`UND_ERR_CONNECT_TIMEOUT` in `NEVER_OPENED`); `tests/unit/ai/statement.test.ts:277`.
- What is wrong: SDK 0.129.0 checks the error text for "timed out" (`client.js`, `isTimeout`). undici's "Connect Timeout Error" matches, so
  the SDK throws `APIConnectionTimeoutError` with no cause, and the code is never seen. I checked it with a short script against the
  installed SDK: a blackholed address gave `APIConnectionTimeoutError` with no cause after 10.7 s. A refused port gave `APIConnectionError
  ← fetch failed ← ECONNREFUSED`, and an unknown host gave `… ← ENOTFOUND`. The unit test builds an `APIConnectionError` around
  UND_ERR_CONNECT_TIMEOUT, a shape this SDK never makes for that case.
- Failure: a network path that drops packets (rather than refusing them) still charges the full estimate on every try. That is the F1-3b
  M4 case, on the safe side (an over-count).
- Fix: drop UND_ERR_CONNECT_TIMEOUT from the set and the test, and add `// shortcut: a connect timeout still charges the estimate (the SDK
  drops its cause); upgrade with our own fetch or dispatcher if outages eat the limit`. Or accept it as the controller already did for M4.

**M2. A corrected number shows "Changed since it was confirmed" after any later read, though nothing changed.**
- Where: `src/components/funding/deal/review.ts:100` and `:105`.
- What is wrong: "changed" is `proposed !== c.value` and any read or discard after the confirm. For a corrected number, the value differs
  from the proposal on purpose. So the next Read again of any file, or a fourth statement read, flips it to "Changed … (was 2)". It shows the
  old proposal as the number and counts it to check again.
- Failure: staff correct NSFs from 1 to 2. Later they read one more statement that does not touch the 90 days. The card says the number
  changed, Review is amber again, and the headline says "Confirm 1 number next".
- Fix: also select `statement_figures.read_ids`, and call a number changed only when the reads behind its proposal now differ from
  `read_ids` (or, for a corrected row, only then). Add a unit case for a corrected number after an unrelated read.

**M3. After FN008 the page keeps the old number and the old seen_at, so Confirm fails the same way until a manual reload.**
- Where: `src/components/funding/deal/review-panel.tsx:205`.
- What is wrong: the refusal says "This number changed since the page loaded. Check it again", but nothing loads the new number. Each
  further press sends the same seen_at and gets the same refusal.
- Fix: on a failed confirm, call `router.refresh()` as well (the row's error stays, since its state survives the refresh). The e2e
  already reloads by hand at this point.

**M4. Review's "to check" leaves out numbers with no proposal, so the headline can move on while numbers are still empty.**
- Where: `review.ts:134`; `headline.ts:153-155`.
- What is wrong: a number with no proposal (for example the revenue pair when the totals are not printed, or no daily balances) is
  neither "to check" nor confirmed. Once the others are confirmed, the headline says "The statement numbers are in. Find the lenders next."
  while one or two deal fields are empty. §17.1 says the count is "the numbers not yet confirmed".
- Fix: count every number not confirmed, and say "Type 2 numbers next" when only numbers with no proposal are left.

**M5. The note about pages with no text layer sits on the Negative days card, but the scan it is about looks for NSF and lender lines.**
- Where: `review.ts:76` and `:94`.
- What is wrong: §16.4 puts "Pages 4–5 have no text layer" on the count cards. The scan finds NSF and lender-payment lines, not negative
  balances. The NSFs card says "None found on pages 1–2 of …" and does not say that pages 3 and 4 were never scanned.
- Fix: put the note on the NSFs card (and on Existing advances), not on Negative days.

**M6. The Missing band shows on a funded deal, with nothing anyone can do.**
- Where: `funding-deal-view.tsx:597-598` (`current !== null`); see `funded-staff-1440.png` ("Missing · 6 items, all for the application" on a
  deal funded today).
- What is wrong: after funding, lender items drop out (`submissionEnded`), but the base items stay. The band then lists them on every
  funded file, with no buttons, since `canAsk` needs an open deal.
- Fix: show the band only while the deal is open, as `canAsk` already does, or rule that §17.1's "at any phase" includes a won file.

**M7. "Our fee, as agreed" can differ from the fee Mark funded bills.**
- Where: `src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/(deal)/page.tsx:99`.
- What is wrong: the card uses the newest fee terms in force on this deal or on none. Mark funded uses
  `authorization_in_force(client, contact, 'fee_terms', '{}')`: the newest for the contact on any deal.
- Failure: a contact with two funding deals and a newer fee consent on the other one. The card shows one fee, and the invoice uses the
  other.
- Fix: read it the way Mark funded does, or rule that Mark funded should filter by deal (lane 1).

**M8. The Send dialog's preview for a Remind of a title-only lender item names one item, but the send names every open title-only item
on the link (concern 5).**
- Where: `missing-band.tsx:42`; `approvedState` fills `{stip}` from every `other` request on the link.
- Fix: for a `remind` whose key is `other`, list the card titles of every open title-only stip asked on that link in the preview, or add one
  line: "The email lists every open item from the lender on the link."

**M9. `docs/go-live.md` (lane 1) still checks for `unreadable` when the scanner cannot load (concern 6).** Carry to the next lane 1 task
that touches the file: "`scanner` on every file means the deployment cannot load `pdfjs-dist`: stop and ask."

## Concerns 1-9

1. **Do not disturb from contact_dnd.** Accept. The loader has no Do not disturb, the send gate refuses a text under it, and dropping it
   would tell a contact who texted STOP that updates "may also go by text". The text consent itself comes from the loader, which matches
   C414's intent. Carry for lane 1: a `dnd` field on `loadFundingConsents`, then this read goes.
2. **The documents count follows missingItems; old staff links show "Not asked yet".** Following `missingItems` is right by §14.3. But the
   wider problem is I1 and I2, not the old links. Links made before F1-2b (no `item_key`) exist only in demo and dev data, since nothing is
   live (EN383). I1's lane 2 fix could also give an old request its item by its class where the class has only one item. The route's
   "Passed with 1 of 6 accepted" while the records say Documents is done is a true statement, and it follows from the rule.
3. **Ask makes a new link, then the approval; a failed approval leaves the link.** Handling the failure is fine: the band says so, and
   Remind then finds that link. The real problem is one link and one email chain per item: I3.
4. **A flag keeps Review amber only until all six are confirmed.** Accept. F1-3b gives no way to clear a flag, so "a flag" taken alone
   would keep Review amber for good. One edge: a later read can add a flag without moving any number, and then nothing turns Review amber.
   A cheap upgrade: count flags from reads saved after the newest confirmation. The spec should record the ruling.
5. **The Send dialog counts only the named item.** For a catalogue item and a keyed lender item, that is exactly what the send fills: one
   key, and one matching request on the link, gives "1 of 1". The mismatch is only for a title-only item: M8. ("1 of 1 documents" is
   lane 1's template wording.)
6. **go-live.md's "unreadable" vs `scanner`.** A real drift, harmless now (nothing is live): M9. Also note: `statements.ts` and `review.ts` now
   import `CODE_MESSAGES` from `actions/common.ts`. That file pulls in `@/lib/supabase/server` and `next/headers`, so both are server-only
   in practice. Today only type imports reach client components (`review-panel.tsx`), so nothing breaks. A comment at the import would warn
   the next person. One edge stays on the old code: if `pdf.mjs` loads but its fake worker (`pdf.worker.mjs`) does not, `getDocument` fails
   inside the file's try and the file gets `unreadable`. The `*.mjs` trace glob ships both or neither, so this is unlikely.
7. **No status-update Send dialog.** Accept. §17.1 and §17.6 R15 allow "the contact's email conversation", and §15.2's list of actions that
   open the dialog leaves out status updates. The header's status update keeps F1-6a's panel, and it is email unless the contact agreed to
   texts, as before.
8. **The React key warning in LenderMatchPanel.** Not in this diff: `perLender`, `answers` and LenderMatchPanel are F1-6a's and unchanged.
   It is a dev-only warning. Carry it to the next lane 2 task that touches the Lenders phase (F1-10), checked on the base first.
9. **documents/[requestId]/page.tsx.** Accept as a named exception. §23's F1-6b row asks for "no Replace button for an application's
   signer", and this page holds the only Replace signer button (grep: no other caller of `ReplaceSignerButton`). It is in neither lane's
   list, and the change is two lines, pinned by the e2e. The next spec revision should list it, or put it in lane 2's column.

## Checked and fine

- **The money grant.** The fee and commission rows are built only when `funding.money` is true (`funding-deal-view.tsx`, `moneyRows`).
  The fee scope is read on the server and dropped before the view unless the person has money access (`page.tsx:593`). The commission rules
  are read only with money access. `givenGrants` carries no scope. The loader's authorization scopes stay in the server component. The e2e
  reads `page.content()` (the HTML with its inline RSC chunks) as staff, and none of the three money labels is there. "Fee and commission
  rows show only to people with money access." shows to everyone, as §20 says.
- **The Send dialog.** Send is the approval (`client_message_approve`). It shows the email and footer, or `FOOTER_MISSING`, plus who it goes
  to, when, and the day 1, 3 and 7 reminders, on by default. With no email address, it says the message becomes a task. FN010 shows in its
  own words (e2e), and so does "The client already sent everything this message asks for" (`APPROVE_REFUSALS`). FN003 cannot come from an
  approval. A lender item's Ask goes through `askClientForStip`, and if its approval fails, lane 1 returns `OFFER_WORDS.unsent` (plain,
  but it does not give the reason). Every template here is an email; nothing about an offer goes by text. The dialog is a native modal
  that gives focus back.
- **Review.** Read statements and Read again ask for a fresh code through `StepUp` when the code is stale (e2e with `ageMfa`), and log a
  `machine_read` with the reason review (e2e checks the row). Read again is per file (EN717), and lane 1's `readStatementAgain` asks
  first and discards only on "already read". `seenAt` returns the database's own string. The browser never makes a Date of it. zod's
  `z.iso.datetime({ offset: true })` takes microseconds. The tie rule is right for every fraction length (`"+"` and `"."` sort before
  digits). The e2e proves FN008 after a later save. The page labels follow §16.4 ("From pages 1–2 of statement-1.pdf, Aug 2026; …", "None
  found on pages …"), and flags come from saved reads only. Open page N is a normal logged vault open. It downloads the file and names the
  page, since the vault never renders a file in the app.
- **C455** met. **C457** met (`scanner` has its own words; `READ_WORDS.pages` is `CODE_MESSAGES.FN006`, pinned by a test). **C456** met for
  refused and unknown hosts (M1 for the rest).
- **C428.** A staff-emailed request still waiting with a newer signed one shows with its words and Void, for the sender or an admin;
  others get a link to its page. **C429** is pinned by the e2e. **C433:** `applicationSignedAt` is the same rule as `link_portal_view`'s
  `signed_at` (the first signed `funding_application` request signed by its own contact).
- **C412.** Send the application to sign / Sign again and Cancel reminders are in the ⋮, Cancel reminders only while something waits.
  The owner shows from `ownership_percent`. Leaving out "opened by" is honest: `opportunities` has no creator column, `createOpportunity`
  writes no activity or audit row, and `engine_emit` records no actor. `owner_user_id` is the deal's processor, not who opened it, so
  "by Maya Castillo" from it would be untrue.
- **C414** (see concern 1). **The offer figures:** number over text with "as stated", APR "estimate, as stated", one "Not stated by the
  lender" line, Total cost with cost per $1, the lowest cost in the facts line once two offers are in hand, and the offer form's fields
  match `saveOffer`'s schema. **The conditions to fund** and the closing-conditions headline row follow §14.2 and §17.1.
- **WCAG and phones.** Every new button's accessible name starts with its visible words (2.5.3). Phone buttons are 44 px (e2e on the
  band). The cards stack at 390. axe passes at 1440 and 390 on every new screen. No sideways scroll. The 200% text test covers the Offers
  deal page, which also shows the band and the money rows.
- **Words.** The claims check runs on the band, the dialog and Review. No AI, tool or vendor name; nothing about state rules; no promised
  result.

## Tests run here

Unit, at d35442f8: deal-band, deal-review, offer-rows, headline, route-facts, statements, statement-scan and ai/statement: 8 files, **190/190
passed**. A short probe of the installed SDK's error shapes (refused port, unknown host, blackholed address; no model and no Anthropic
address) for M1. No e2e, whole suite, typecheck or lint (not allowed here); I relied on the report: whole unit 10,074/10,074, e2e 48/48,
typecheck and lint clean.

Test quality: the pure modules are pinned with exact strings, and the 49 mutants cover their rules. Gaps: the view's wiring (the link
filter behind I2, the money gate, `statements.toCheck`) is covered only by the e2e. The C456 test uses an error shape the SDK never makes
for a connect timeout (M1). No case covers a corrected number after a later read (M2), a staff upload or vault numbers on the band (I1), or
200% text on Review and the Send dialog.

## Not checked

- Pressing Void, Send the application to sign, Open page N's download or Read again in a browser (the report lists them as untested too).
- Screen readers; 200% text on Review and the open Send dialog.
- The React key warning on the base (concern 8).
- The mutants were not re-applied here.
