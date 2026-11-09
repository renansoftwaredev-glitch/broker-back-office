# Task F1-2b review (fresh reviewer, 2026-11-08)

Lane 1, local `feat/automation-engine`, base eac10a93, code up to 872b4f8c (31 files, +2,212 -139), plus EN703's 6eac5f91 (lane 2's
`tests/e2e/submissions.spec.ts:370`). Read: the brief (bar (a) to (h), C440 to C442, C443); the report and package; spec 1.7 §14, §15,
§17.6 R5 and R6, §18.2's F1-2b part, §18.4, §19, §20, §21, §23 (F1-2b row, lane table); every changed file in full; the bodies the
migrations re-create (`stip_ask_client` 20261013182135, `document_link_create` 20261013175307, `client_message_done` 20261014055449,
`link_portal_view` 20261108083845), `private.offers_guard` and `offers_update` (20261010053620, 20261010061300),
`private.authorization_in_force` (20261009175413), `private.require_client_access` and `accessible_client_ids` (20261009064258),
`link_token_add` and the F1-2a `client_messages` checks (20261107135809), `lender_commission_rules` (20261010020151), `feeCents`.

## Verdict

**Fix round needed: two Important findings (I1, I2), both in `client_message_approve` / `client_message_items`, so one small fix
migration.** Everything else is Minor. The rest is well built: every re-created function starts from its newest body and changes only what
it says (I diffed each), the grants and search paths are right, the {link} check and FN003 hold, values keep only staff-typed words, the
send never texts a {link} message and never makes a one-time-link task, C440 follows `authorization_in_force` exactly, and M9 covers the
new offer columns with no re-creation.

## Findings

### Critical

None.

### Important

**I1. "Replaced" is the wrong way round for a documents message with no item keys, so reminders stop early or go twice.**
- Where: `supabase/migrations/20261108232611_funding_f1_stips.sql:272-274` (`n.item_keys @> m.item_keys`), with `:283-285`, which gives
  a `documents_missing` message with no keys the meaning "every document and stip on the link". `client_message_approve` (`:164-167`) and
  `approveClientMessage` both accept `documents_missing` with no keys.
- What is wrong: the empty set is contained in every set. So any newer `documents_missing` approval replaces an older "every item" one,
  even when the newer one asks for a single item. And a newer "every item" approval never replaces an older narrow one.
- Failure (run here in a rolled-back transaction on the lane 1 stack): on Monday staff send "Documents missing" for every item, with
  reminders. On Tuesday they ask for one item, `bank_statements`, with reminders. Every remaining reminder of Monday's message now reads
  `replaced: true` and skips itself (REPLACED). The client is never reminded about the owner ID or the articles again. The other order
  (narrow first, then "every item") reads `replaced: false`, so both reminder chains run: 2 queued emails on each of day 0, 1, 3 and 7.
- Fix: in a new migration, re-create `client_message_items` from this body with the replaced test as
  `and (cardinality(n.item_keys) = 0 or (cardinality(m.item_keys) > 0 and n.item_keys @> m.item_keys))`. This keeps today's answer for
  the templates whose keys are always empty (offer, application) or never empty (stips). pgTAP: an older "every item" message is not
  replaced by a newer narrow one; an older narrow one is replaced by a newer "every item" one. The mutant that puts back
  `n.item_keys @> m.item_keys` is killed.

**I2. An approval can name items the chosen link does not ask, and then every message in it skips itself in silence.**
- Where: `client_message_approve`, `supabase/migrations/20261108232611_funding_f1_stips.sql:172-195`. It takes the deal's newest open link
  (`:174-179`) but never checks that the link asks for the items named. It also never checks that the deal is open (`:143-151`).
  `client_message_items` then answers `items: []` (`:275-291`) and the send skips with NOTHING_ASKED, or with DEAL_CLOSED.
- What is wrong: a deal can have more than one open link. The online application makes one, and `createDocumentLink` always makes a new one
  (`src/lib/actions/links.ts:232`, no check for an open link). The Missing band (F1-6b) works from `missingItems`, which spans every link of
  the deal. The approval succeeds, the action answers `ok`, and the member sees success.
- Failure (run here): deal Ask has its online-application link asking `bank_statements`, then staff make a document link for a tax return.
  A member approves "Documents missing" for `{bank_statements}` with reminders. The four rows go on the newer link, and
  `client_message_items` gives `{"items": [], "link_off": false, "replaced": false, "deal_open": true}`. All four skip with NOTHING_ASKED.
  The client is never emailed, and nothing tells the member. The same happens for an approval on a lost or funded deal (DEAL_CLOSED).
- Fix: in the same new migration, re-create `client_message_approve` from this body with two more refusals (22023, plain words, added to
  `APPROVE_REFUSALS` in `src/lib/actions/client-messages.ts`):
  - a deal whose status is not `open`;
  - for `documents_missing` and `stip_requested`: a named key with no request on the chosen link that the send would read. Use the same kinds
    `client_message_items` reads, and a stip that is still asked (`private.funding_stip_asked`). For `documents_missing` with no keys, a link
    that asks no document or stip.

  pgTAP: the two-links case above, a key not on the link, a key asked only by a declined lender's stip, and a closed deal. Each is refused
  and queues nothing, with one killed mutant per refusal. `askClientForStip` keeps working, since `stip_ask_client` puts the stip on the
  same newest link first (the integration file shows it).

### Minor

**M1. Six SQL mutants survive on rules this task added.** I ran each with its pgTAP file in one transaction, then rolled back. Two
controls (dropping `declined` from each C442 rule) were killed, so the runner works.
- (a) `client_message_items` without `'withdrawn'` (`20261108232611:287`): survives `funding_f1_stips`.
- (b) `client_message_items` without the "another submission funded" clause (`:288-290`): survives.
- (c) `private.funding_stip_asked` without `'withdrawn'` (`20261109000100:16`): survives `funding_f1_reads`.
- (d) `client_message_cancel` without `(x.locked_until is null or x.locked_until < now())` (`20261108232611:243`): survives. Nothing tests
  "except one the engine holds right now".
- (e) and (f) `client_message_approve`'s link finder without `l.revoked_at is null`, or without `l.contact_id = v_deal.contact_id`
  (`:176-177`): both survive. The finder is copied from `stip_ask_client`, but this copy is untested.
- Failure: a later edit that drops any of these clauses passes the suite. Examples: reminders for a withdrawn lender's stip keep going,
  Cancel reminders cancels a message mid-send, or an approval lands on a turned-off link.
- Fix: one pgTAP case each:
  - a withdrawn lender's stip, and a stip of a lender whose file another lender funded, are no item asked at send;
  - a withdrawn lender's stip leaves `link_portal_view`;
  - a leased (claimed) reminder is not cancelled;
  - a deal whose only link is turned off, or belongs to another contact, gets "This deal has no open link for its contact."

  Each mutant above is then killed.

**M2. A stip that staff mark received or cleared by hand keeps reminding the client.**
- Where: `client_message_items` (`20261108232611:275-290`) reads only the request's status (`r.status`). `approvedState`
  (`src/lib/connectors/client-messages.ts:41`, `:50`) counts only received, accepted and done as given.
- What is wrong: staff can set a stip to `received` or `cleared` (`STIP_SET_STATUSES`). Examples: the client emailed the file, or the lender
  waived the condition. The link's request stays `needed`. `missingItems` drops a cleared stip (`src/lib/funding/missing.ts`), but the send
  does not.
- Failure: a member marks Bayview's voided check cleared on day 0. On days 1, 3 and 7 the client still gets "Bayview needs one more item:
  A voided business check", for an item no one is waiting for.
- Fix: in `client_message_items`, leave out a stip request whose stip is `cleared` (as `missingItems` does), and report one whose stip is
  `received` or `sent_to_lender` as received. One pgTAP case and a killed mutant. It can go in I1's migration.

**M3. Four edits sit outside the brief's file list; none is lane 2's.**
- Where:
  - `src/lib/automation/describe.ts:67-72` (5 reason words);
  - one-line type fixtures in `tests/unit/actions/submissions.test.ts:145`, `tests/unit/funding/match.test.ts:9` and
    `tests/unit/automation/client-messages-run.test.ts:16`.
- What is wrong: `describe.ts` is in neither column of §23's lane table (an engine file). The three test files test files that are not
  in the table either. Each edit was forced: `describe.test.ts` requires words for every reason code the engine writes, and
  `database.types.ts` gained `required_items` and the message columns. `src/lib/actions/common.ts` is lane 1's by the table, and its net
  change is the 3 FN003 lines.
- Failure: none at run time. A later lane 2 task could edit `describe.ts` without knowing lane 1 owns these lines.
- Fix: no code change. The controller accepts the four edits as forced, and names `describe.ts`'s reason words lane 1's.

## The implementer's concerns, weighed

1. **`submissions.spec.ts:370`:** closed by EN703's 6eac5f91. It changes only that assertion: four queued rows, the person's, on day 0, 1,
   3 and 7, for `other`, and no "Send the client" task. That is right for §15.2 and §15.3.
2. **Three migrations:** accepted by the controller. Each `link_portal_view` re-creation differs from the one before only by the C440 or
   C442 lines (diffed).
3. **C441:** moved to a new task by the controller.
4. **(a) Two title-only stips in one email:** acceptable to merge. Every title-only stip is keyed `other` on the link, so a message cannot
   tell its own stip from another. The send lists the open ones, so nothing false is asked. A newer `other` approval replaces the older
   chain, and the newer chain still lists both, so no client gets two emails a day for them. One wording gap is real: the subject says
   "needs one more item: A menu, A letter". I suggest a carry for F1-6b's Send dialog (it shows the exact email) or a later words change;
   it does not block.
   **(b) A stale page can still upload to a stip that left the link:** acceptable. The token holder is the client, the request is on
   their own link, and the file lands on the deal for staff. No other client's data and no lender is reached. Refusing it in
   `link_document_begin` can wait for a task that re-creates the upload definers.
5. **How "replaced" is defined:** right for every template except `documents_missing` with no keys (I1).
6. **Status updates keep their path:** fine. `client_message_approve` also takes `status_update`. With no link it is not a {link} row, so
   it may go by text with consent, as today.
7. **The link's checklist task:** fine. It holds no link and §15.3 keeps it.
8. **Feat moved:** a rebase onto Merge F1-5b. That is the merge's job.

## Checked and fine

- **Security (h).**
  - Every new or re-created definer is `security definer` with `search_path=""`. I read `pg_proc` on the lane 1 stack.
  - Grants: approve and cancel are `authenticated` only; items, done and `link_portal_view` are `service_role` only; `funding_item_keys_held`
    and `funding_stip_asked` belong to no API role. `funding_stip_asked` is no definer, and the definer calls it.
  - No new table, so no RLS change. `client_messages` keeps its select-only policy.
- **The surviving MFA mutant (S4) is truly equivalent.** `require_client_access` → `has_client_access` → `accessible_client_ids`, which
  returns ids only when `auth.jwt() ->> 'aal' = 'aal2'` (20261009064258:61-67, no later body). So aal1 is refused 42501 before approve's
  own check.
- **I16 and §15.4.**
  - Approve refuses both system templates, `appointment_reminder` and any other key, and members without client access.
  - It needs the funding pack and the lender hub. An offer email needs a published offer whose submission was not declined or withdrawn.
  - Cancel never touches a system row.
- **The {link} check (FN003).**
  - The SQL list matches every template whose body holds `{link}`; `templates.test.ts` reads the migration as its twin.
  - With F1-2a's system check, a {link} row is either a person's approved row with its link, or one of the two system emails with its link.
  - Before F1-2b, `queueClientMessage` never queued a {link} template, so no old row should break the new constraint (see Not checked).
- **I15.**
  - Approve drops `business`, `first_name`, `link`, `missing`, `total` and `stip` from `values` (pgTAP shows only `{"note": "x"}` kept).
  - The send fills the counts and the stip titles from `client_message_items` at send, and claims-checks the titles as typed values (unit
    test).
  - Received, accepted and done count as given, read at send (integration: the reminder after an upload is skipped with RECEIVED).
- **§15.3 and no text path for offers.**
  - `queueClientMessage` refuses every {link} template before writing anything.
  - `askClientForStip` and `publishOffer` approve instead of making a task.
  - A {link} message goes by email only (`client-messages.ts:165`). The fallback task titles hold no link.
- **Nothing secret in a URL or log.** The token is only in the email body, and the stored copy is "[your link]" (integration test). Logs are
  codes only: `approved()` logs `{ code }`, and the engine logs codes and ids.
- **C440** matches `authorization_in_force`'s revocation clause character for character: `revokes_id = a.id`, or the same contact and kind
  captured after the grant, with the first such date. pgTAP covers in force, stopped by a later grant's revocation, and a later naming
  revocation that does not move the date. `PortalView.signed[].stoppedAt` is mapped.
- **C442:**
  - declined, withdrawn and "another submission funded" are left out in `funding_stip_asked`, `client_message_items` and `linkView`
    (`submissionEnded`); the funded lender's own stips stay;
  - only stip rows are filtered, so documents, details, the application and permissions keep their link;
  - `items_accepted_at` ignores a stip no one waits for. M1 lists the SQL test gaps.
- **Offer figures.**
  - Bounds: money columns as `amount_cents` (0 to 100,000,000,000), factor 1 to 10 (`numeric(6,4)`), APR 0 to 100,000 bp with
    `apr_basis` stated or estimate (both or neither), holdback 0 to 10,000 bp, term text up to 60 characters with the CR020 guard.
  - The form's schema mirrors each bound. `term_text` is claims-checked at publish.
  - M9 holds with no re-creation: `offers_guard` compares `to_jsonb(new)` without the choice columns for a published offer, and
    `offers_update`'s `using` matches no published offer (pgTAP both ways).
- **Cost per $1 and the commission estimate.**
  - Cost per $1 = (total repayment − net disbursed) ÷ amount, to the cent, labelled computed. It is null without both figures or a
    positive amount.
  - The commission estimate is `feeCents(amount, rate_bp)`, the same rounding as Mark funded, only when the rule's basis is
    `funded_amount`. Otherwise it is "not stated" (no rule, no rate, `net_disbursed`, `other`, or no amount).
  - Its rule is readable only under the money grant's RLS. Number over text puts the text under the number as "as stated".
- **`missing.ts`** follows §14.3: base ∪ live lenders' required items ∪ open stips, minus accepted. It records who asked, the state, the
  earliest due date and the phase. One upload satisfies every lender, and a title-only stip is its own item.
- **C421:** `document_link_create` takes documents, stips and authorizations only (pgTAP refusal). The stale comment is fixed at
  `offers.test.ts:594`.
- **C439:** I re-ran the "drop `nulls last`" mutant on `funding_hq_route`; test 53 fails, so it is killed.
- **C443** is not looser for card data. Only a number in a JSON key named `id` or ending in `Id` is set aside. `XXXX1111`, `/pay/` and a
  standalone 1111 anywhere else still fail. The old `\b1111\b` never matched a full card number either.
- **Types:** only the F1-2b migration's columns and three functions.

## Tests run here

- Unit: missing, offer-figures, connectors/client-messages, client-message-actions, templates, offers, actions/links, vault/link and
  automation/describe. 9 files, **243/243 passed**.
- pgTAP, unmutated: `funding_f1_stips` 76/76, `funding_f1_reads` 64/64, `funding_f1_hq` 54/54.
- SQL mutants: the six in M1 survive; the C439 mutant and two C442 controls are killed.
- Two scenario checks, both rolled back: I1 (both orders) and I2 (two open links).

## Not checked

- No e2e, whole unit suite, integration run, typecheck or lint (not allowed here). For those I relied on the report: 9,852/9,852 unit,
  102/102 integration, typecheck and lint clean, and EN703's 12/12.
- I did not re-run the TypeScript mutants (the report's T1 to T33).
- Whether staging holds any `client_messages` row of a {link} template without a link. Only a direct `client_message_queue` call could
  have made one. If one exists, the new check would stop the staging push. One query before the push settles it.
- A held email (quiet hours) adds a new link token on each retry. This is F1-2a's existing path; I did not test it.
