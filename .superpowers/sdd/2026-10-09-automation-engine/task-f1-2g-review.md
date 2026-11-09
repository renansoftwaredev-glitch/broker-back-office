# Task F1-2g review (fresh reviewer, 2026-11-09)

Lane 1, local `feat/automation-engine`, base a1de8d92, head 72d844b6 (5 code commits: 38b6ea8b, b6f1307d, e1306f47, 0b6962bf, 72d844b6; 16
files, +977 -14). Read: the F1-2g brief, EN730, EN731 (C464, N1), the report and the package; spec 1.7 §13.1, §13.4, §14, §15, §16.1,
§17.1, §19; task-f1-6b-review.md (I1, concern 1, M9), task-f1-6b-rereview.md (N1, N2), task-f1-2b-report.md; every changed file in full;
lane 1 SQL read for context: `client_message_approve`, `client_message_items`, `client_message_link_waits` and `_asks` (20261109030309),
`link_document_begin`, `link_vault_value_set`, `link_new_link_request`, `link_token_insert`, `document_link_reminder_sync`,
`stip_request_received`; `client-messages.ts` (`approvedState`), `offers.ts` (`approved`, `newLinkPath`), `issueDocumentLink`, the portal
page; lane 2's deal page at d35442f8 (read only).

## Verdict

**Fix round needed: one Important finding (I1).** The held rule also overrides a lender's own condition when it has an item key, so a
lender's later ask for statements, an ID or a tax return can no longer reach the client. The rest is Minor. Otherwise this is well built:
one rule (`private.funding_items_held`) feeds the portal, the send and the deal page's read; only item keys leave the vault; the definers
are locked down; C464 is all or nothing with one approval; N1 is narrow and safe.

C463 is met for the portal and the send. It is not met on the deal page until lane 2 passes `held` (M1). Keep C463 open until then.

## Findings

### Important

**I1. A lender's condition with an item key is "held" by what the deal already has, so it is asked but never emailed, and the portal
shows it as accepted.**
- Where: `20261109165647_funding_f1_vault_held.sql:90` (`client_message_link_items`: `r.item_key = any (h.held)` with no check on
  `r.stip_id`); `src/lib/vault/link.ts:216` (`linkView`'s `status`, applied to stip rows too); `link_portal_view`'s `items_accepted_at`
  (same migration, :158); `src/lib/funding/missing.ts:68` (a keyed stip merges into the keyed item, and `held` accepts it).
- What is wrong: lenders ask for conditions after they have seen the package. When a lender asks for "October's bank statement", "the
  second owner's ID" or "the 2025 tax return", and staff give the condition the catalogue item (`bank_statements`, `owner_id`,
  `tax_return`, which `saveStip` accepts), the vault already holds that item from the application. So `stip_ask_client` marks the
  condition asked and puts it on the link. Then `client_message_approve` finds nothing waiting
  (`client_message_link_waits`) and refuses with "The client already sent everything this message asks for." Before F1-2g, the stip's
  request kept its own `needed` status there, and the email went.
- Failure: Harbor asks for the newest statement, keyed `bank_statements`, on a deal that holds three older ones. Staff press Ask. The
  condition is now "asked of the client", but the action says "It is on the client's link, but the email to them could not be queued.
  Send it again from this deal." Sending again is refused the same way. The portal lists the condition as accepted, so the client cannot
  upload it. N1 cannot re-ask it, because it sits on an open link. In a C464 press that mixes it with other conditions, the email goes but
  silently leaves it out of `{stip}` and `{count}`. The deal stalls on a condition nobody is chasing.
- Fix (the controller rules between these):
  - (a, recommended) Held fills the catalogue's own asks, never a lender's condition. Apply the override only when `r.stip_id is null` in
    `client_message_link_items`, `link_portal_view`'s `items_accepted_at` and `linkView` (rows with no `submission_stips`). In
    `missingItems`, apply `held` only to an item with no open stip (`item.stipIds.length === 0`). A condition then keeps its own status
    everywhere, as it did before F1-2g. Staff mark it received in the stip panel when they hold it.
  - (b) Keep held for conditions, but refuse the ask up front in `askClientForStip` and `askClientForStips` (before `stip_ask_client`):
    "The deal already holds this item. Ask for it with no item, or mark it received." That way no condition is left asked but unsent.
  - Either way, add the missing test: a keyed `bank_statements` condition on a deal holding three statements (pgTAP through
    `stips_ask_client` and `client_message_approve`, and one `linkView` unit case for a stip row).

### Minor

**M1. C463 does not reach the deal page yet (implementer's concern 1).**
- Where: lane 2's `funding-deal-view.tsx:145-160` at d35442f8 calls `missingItems` without `held`. Lane 1 cannot touch it.
- Failure: after Merge F1-6b, the band still says "Bank statements… Not asked yet · Ask Dana" beside statements staff uploaded, and the
  identity card never clears on a staff-entered file. This is F1-6b's I1, unchanged on that page.
- Fix: release condition. C463 stays open until Merge F1-6b or F1-10 passes
  `held: (await supabase.rpc("deal_items_held", { p_opportunity_id })).data ?? []` (with its error thrown, not swallowed), plus one unit or
  e2e case where a staff upload clears its card. `deal_items_held` is ready and tested with a real staff session.

**M2. The link's "Documents still missing" staff task does not read the held rule.**
- Where: `private.document_link_reminder_sync` (20261010081337_offer_choice.sql:269-274) counts only request statuses. The task is made by
  `document_link_create` and `stip_ask_client` (due in 2 days).
- Failure: staff upload the statements a link asks for. The portal, the band (after M1) and the email chain treat them as in hand, but the
  task stays open as "Documents still missing: 1 of 3" and never closes. It nudges staff to chase the client for documents they hold:
  F1-6b's I1 in task form. It also only recounts when a request changes, never when a vault file is stored.
- Fix: carry with the existing link-task carries. Either count held items in the task (and recount when a vault file is stored or
  disposed), or retire the task for funding links, since approved reminders now do the chasing (§15.3).

**M3. An approval refused for held items says "The client already sent everything…" (implementer's concern 2).**
- Where: `client_message_approve` (20261109030309, both "already sent" raises), now reading the held rule through
  `client_message_link_waits`.
- Failure: only from a stale page, an "every item" press whose waiting items are all held, or I1's path. Staff are told the client sent
  what staff uploaded themselves. Nothing wrong is sent; the words are wrong.
- Fix: when the approve definer is next re-created (or with I1's fix), say "Everything this message asks for is already in hand." No
  separate task needed.

**M4. The failed-issue words are wrong for a several-condition press.**
- Where: `askClientForStips` uses `OFFER_WORDS.stipLinkOff` (`src/lib/funding/offers.ts:251`): "The condition is asked, … Set the
  condition back to Requested, then ask again."
- Failure: with up to 20 conditions, staff are told (in the singular) to reset each one by hand. With N1 that is no longer needed: the link
  was turned off by `issueDocumentLink`, every request on it is still `needed`, so pressing Ask again re-asks them all on a new link.
- Fix: a plural line for the batch, for example "The conditions are asked, but the client's new link could not be made, so it was turned
  off. Press Ask again to send them on a new link." Words only.

## Choices 1-4

1. **Held counts as accepted, not received: agree.** "Received" means a person still has to look, and a staff upload or typed numbers have
   no request to accept, so the card could never clear. At send both are in `GIVEN`, so bar (b)'s skip is the same `RECEIVED`. A client's
   own upload still waits for a person, because it is only held once accepted. This meets the brief's intent.

2. **Any 3 months, not the latest 3: not a fix now, provided I1 is fixed.** Yes, a deal with old statements reads "held" for the base item,
   and staff are not prompted for the recent months. Three things limit it: only files on this deal count (an earlier deal's statements
   never do); a client's file counted the same way before F1-2g (an accepted request satisfied the item with no date check); and the
   recent months are what lenders ask for as conditions. That last path is exactly where it does real harm today, and that is I1. Once a
   lender's condition always reaches the client, the shortcut on the base item is acceptable. One weakness to keep in the carry: an
   unread file counts as one month whatever it holds, so three unread files covering two months (two accounts, or the same month twice)
   read as held until someone presses Read statements, after which the item comes back as missing. Upgrade when reads are routine: count
   read months only when the period ends within the last four months, and unread files only when uploaded within 60 days.

3. **One photo ID counts for every owner: acceptable now, carry it.** Yes, on a two-owner deal one staff-uploaded ID holds `owner_id`, and
   the second owner's ID is never asked by the base item. This matches the old rule (the base item was one request, which takes one file).
   A lender asking for the second ID as a keyed condition is again I1. The data for the upgrade exists: the owners are the applicant plus
   the company's contacts with a share (`application-pdf.ts:67`). So the carry is "held needs as many identity files as owners".

4. **Items sharing the business-document class are never held: agree.** No file can say which of eleven items it is, so holding any of them
   would be a guess that hides a real ask. This errs toward asking, which is right. Staff still clear these by accepting a request.

## The implementer's concerns, weighed

1. Deal page: real, M1 (release condition).
2. "Already sent" words: real and harmless, M3.
3. Shortcuts: choices 2 and 3 above.
4. A held keyed condition reads accepted and its reminders skip: this is the visible half of I1. The other half (the ask itself is
   refused) is the Important part.
5. Conditions asked one by one keep their own chains: accepted design. It is RR-M2's rule from F1-2b (two lists, neither containing the
   other, both run). Each chain names only its own items and skips once they arrive. No fix.
6. N1's old request stays on its dead link: fine (see below).

## Checked and fine

- **Security.** On the lane 1 database (read-only, rolled back): `deal_items_held`, `link_items_held` and `link_portal_view` are security
  definers with `search_path=""`; `funding_items_held`, `client_message_link_items`, `stip_ask_client` and `stips_ask_client` run with
  `search_path=""`; every name in their bodies is schema-qualified. Execute rights are exactly as built: the rule is no API role's;
  `deal_items_held` is authenticated only; `link_items_held` and `link_portal_view` are the service role's only; both ask functions are
  authenticated only. `deal_items_held` calls `require_client_access` first (an unknown deal is refused like an outsider) and returns item
  keys only, so a member without the vault grant learns no file name, value or last 4. `link_items_held` keeps the "deal is still the
  link's contact's" guard. The portal already showed on-file facts to the token holder (`link_vault_value_set`'s `on_file`), so `held`
  adds no new kind of fact. Logs carry codes only; no URL changed.
- **One rule.** The deal page's read, the portal's two reads and the send all call `private.funding_items_held`. The re-created
  `client_message_link_items` and `link_portal_view` differ from their newest bodies only in the held lines (checked).
- **The send skip.** `approvedState` treats accepted as given, so a queued email or reminder skips with `RECEIVED` (pgTAP 18 and the
  integration case, which shows the first email skipped and three reminders still queued).
- **The rule's details.** Stored, not pending or disposed; on the deal, not the contact only; staff, import or demo sources count, a
  client's file only once accepted (signing files are class `contract`, so they never count). A "Read again" leaves the old read
  `discarded`, so the file counts as one unread month until the new read lands. `details` uses `link_vault_value_set`'s three-of rule
  (SSN or ITIN, date of birth, EIN).
- **Do not disturb.** `loadFundingConsents` reads `contact_dnd` for `sms` only. That matches lane 2's own read (`smsDnd`) and the send
  gate's texts rule. Members may select the table (`accessible_client_ids`). The extra field leaves the card's own type untouched.
- **C464.** Up to 20 distinct ids (zod and SQL), one deal (TS and SQL), every title claims-checked, then one RPC. The plpgsql loop runs in
  one statement, so any refusal (already asked, closed submission, 50 items on the link) undoes every condition. Then one approval on the
  same link, as F1-2b's rules pick it (it is the newest open link and asks every key). Flooding: each condition can be asked once (its row
  is locked and its status checked), so a repeated press is refused; one press queues one chain of four. A half-made link cannot stick: a
  failed issue turns the link off, and with N1 the same press then works again. A refused approval leaves the conditions asked and says
  the email did not go, as `askClientForStip` always has. Two people pressing overlapping lists in different orders at the same moment
  could hit a deadlock; Postgres aborts one whole press and nothing is half done.
- **N1.** Only a condition `asked_of_client` whose every request sits on a link turned off or expired, each still `needed` or `replace`, is
  asked again. A client who sent it cannot be emailed twice: `stip_request_received` moves the condition to `received` as soon as any of
  its requests is received, and `client_message_link_items` reads that status, so a chain on the other link skips with `RECEIVED`. The only
  residue is the one the F1-6b re-review called harmless: if the client revives the expired link with "Email me a new link", that page
  still lists the old waiting request.
- **M9.** go-live.md now names `scanner` and `unreadable`.
- **Tests and mutants.** The pgTAP files are self-contained and cover each rule branch and every grant. The mutant tables are plausible,
  and each named guard is in the files. The one real gap is I1's case. I ran `missing`, `offers`, `link` and `funding-consents` unit
  files: 4 files, 102/102 passed.
- **Lanes.** Every changed file is lane 1's or named by the brief; no lane 2 file is touched. `database.types.ts` adds only the three new
  functions.

## Not checked

- No pgTAP, integration, e2e, whole unit suite, typecheck or lint run, and no mutants of my own (read-only; Merge F1-6b may be using the lane
  1 stack). I relied on the report's 1,748/1,748, 82/82, 10,055/10,055 and clean typecheck and lint.
- I1 is from reading the code paths (`stip_ask_client`, `client_message_link_items`, `client_message_link_waits`, `approved`), not from a
  run.
- The portal page in a browser.
