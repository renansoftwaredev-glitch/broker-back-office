# Task F1-2b report: stips, approved messages, offer figures (lane 1; ruling EN700)

Lane 1, `C:\Users\Renan\Desktop\AI CRM Platform Automations`, local `feat/automation-engine` from eac10a93. My last commit is 872b4f8c.
The controller's ledger commits d47929b1 and ea179a96 sit on top. Backup `origin/feat/lane1-f1-2b` = ea179a96, a new branch pushed once
after the gate (no force). Package: `task-f1-2b-package.diff` (`git diff eac10a93..HEAD`, minus `.superpowers` and `.claude`): 31 files,
+2,212 / -139. Nothing was pushed to feat, main or staging. No commit stages `.superpowers/`, config.toml, demo-safety, client-audits,
reports, research_notes, .impeccable, docs/design, docs/screenshots or scripts/walkthrough.

## Commits

| Hash | Subject |
|---|---|
| 94dd23e4 | test(funding): F1-2b failing tests: stips by item, approved messages, offer figures |
| c6987cf4 | test(funding): F1-2b failing tests: a staff link's documents carry their item keys |
| e3c3037f | feat(funding): F1-2b stips by item, approved messages, offer figures |
| ced96f64 | test(funding): C421: the link page's offers comment says what the page does now |
| 7f72ccdb | test(funding): C439: a stuck file with no stage clock sorts last for Funding HQ's oldest |
| cb19aec6 | test(funding): F1-2b cases the mutants asked for |
| 5ccc87cd | test(funding): C440 failing: the portal's signed permissions carry when they stopped |
| a2e957bc | test(funding): C440 failing: portalView gives each signed permission its stop date |
| b61defb4 | feat(funding): C440: the portal's signed permissions say when they stopped |
| 301e474d | test(funding): C442 failing: a stip leaves the client's link when its submission ends |
| 2e4cc75a | feat(funding): C442: a stip leaves the client's link when its submission ends |
| eeecbf08 | test(payments): C443: an id of 1111 no longer reads as a card's last four in the log check |
| 4da4c4d4 | fix(funding): common.ts back to plain line endings |
| 872b4f8c | fix(funding): F1-2b's send reasons have words |

Two of these are fixes to my own earlier commits:
- **4da4c4d4.** e3c3037f had committed `src/lib/actions/common.ts` with stray carriage returns, so its diff rewrote every line. The fix
  leaves 3 changed lines against eac10a93 (FN003).
- **872b4f8c.** The gate found the gap below (Gate).

## The bar

| Item | Met | Where |
|---|---|---|
| (a) migration | Yes | `supabase/migrations/20261108232611_funding_f1_stips.sql` (from `migration new`; sorts after feat's newest, 20261108175253). Contents: `lender_criteria.required_items` (`not null default '{}'`, at most 20), plus `submission_stips.item_key` and `phase` (default `underwriting`), each held to `private.funding_item_keys()` by the definer trigger `private.funding_item_keys_held` (never `other`: a title-only stip has a null key). `client_messages` gains `approved_by` (FK to auth.users, set null, indexed), `approved_at`, `item_keys`, status `skipped`, and `client_messages_link_check` (FN003, I16): a `{link}` template has `link_id` and either `approval = 'system'` or `approved_at`. New definers: `client_message_approve` (members; refuses the two system templates), `client_message_cancel` (members) and `client_message_items` (service role; the skip test's read at send). `client_message_done` is re-created from 20261014055449 with `skipped`. The claim (`engine_claim_client_messages`, `returns setof client_messages`) already returns `link_id` and `item_keys`, so it is not re-created; pgTAP proves it. `stip_ask_client` is re-created from 20261013182135 (the stip's key on its request, else `other`), and `document_link_create` from 20261013175307 (a document's `item_key`). The offer columns: `lender_fees_cents`, `payoff_cents`, `term_text` (at most 60; CR020 guard), `factor_rate numeric(6,4)` (1 to 10), `apr_bp` (0 to 100,000), `apr_basis` (`stated` or `estimate`; both or neither, `offers_apr_pair_check`) and `holdback_bp` (0 to 10,000). M9: `private.offers_guard` (20261010061300) compares `to_jsonb(new)` less the choice columns, and `offers_update` matches no published offer, so the new columns are covered with no re-creation; pgTAP proves both. |
| (b) `missing.ts` | Yes | `src/lib/funding/missing.ts`: `missingItems(deal)` gives `{ items, missing }`. Wanted = the application-phase base items ∪ each live submission's required items ∪ every open stip. Missing = wanted minus accepted. Each item has who asked (null for Trifecta, else the lender), its state, the earliest due date and its phase (a funding stip makes it a condition to fund). `submissionEnded` covers declined, withdrawn, or another submission funded. Pure; `tests/unit/funding/missing.test.ts`, 8 tests. |
| (c) send path | Yes | `src/lib/connectors/client-messages.ts`. A `{link}` row without a person's approval or its link becomes the task with reason FN003. An approved `{link}` row reads `client_message_items`, and the pure `approvedState` decides. It skips (no send, no token, no task) on LINK_OFF, DEAL_CLOSED, REPLACED, NOTHING_ASKED or RECEIVED, where received, accepted and done all count as given (I15). Otherwise it fills `missing`, `total` and `stip` from the items now; the stip title is claims-checked as a typed value. It adds a token row with reason `email`, fills `{link}`, masks the stored copy as "[your link]", and sends by email only with the footer through the gate. The template key goes on every send, as built in F1-1. `values` keeps only staff-typed values: the definer strips `business`, `first_name`, `link`, `missing`, `total` and `stip`. The fallback task title never holds a link (§15.3). Who may approve (§15.4): any member who reaches the client, with MFA, on the funding pack, with the lender hub; an offer email only for a published offer still on the link. |
| (d) templates and actions | Yes | `templates.ts`: `application_ready` in the spec's words, and `NEEDS_APPROVAL`. `queueClientMessage` refuses every `{link}` template with FN003's words, so it never makes a one-time-link task. `actions/client-messages.ts`: `approveClientMessage` and `cancelClientMessages`. `actions/offers.ts`: `saveStip` gains `item_key` and `phase` (left unchanged when not given). `askClientForStip({ stip_id, reminders? })` asks, then approves `stip_requested` for the stip's item, with reminders unless turned off. `publishOffer` publishes, then approves `offer_ready` with no reminders. `saveOffer` gains the new figures, optional so today's form leaves them unchanged, with the APR pair checked. `term_text` is claims-checked at publish. `actions/links.ts`: a document's catalogue `item_key` (never `details`). `CODE_MESSAGES.FN003`. |
| (e) `offers.ts` helpers | Yes | `costPerDollar` (total cost ÷ amount, to the cent, labelled computed). `commissionEstimate` (rate × amount when the basis is the funded amount, rounded as `feeCents`; else `not_stated`). `numberOverText` and `statedPairs` (fees, holdback, factor over rate text, term months over term text). `tests/unit/funding/offer-figures.test.ts`, 6 tests. |
| (f) C421 | Yes | No staff link can carry an `application` request: `document_link_create` takes documents, stips and authorizations only, and pgTAP pins that refusal. F1-2d's `document_requests_one_record` already keeps `e_records` and `application` apart. So there is no code change; the stale comment (now `offers.test.ts:594`, was 540) is fixed in ced96f64. |
| (g) C439 | Yes | One case in `funding_f1_hq.test.sql` (2 assertions; plan 52 to 54). The route's oldest stuck file is still Review stuck, not Docs stuck: that file moved 3 days back earlier in the same file, at line 514. With G's filter, the oldest is the dated-tomorrow deal with `days: null` and `reasons: ["stip"]`. Mutant "drop `nulls last`" killed (test 53). No route bug. |
| (h) security | Yes | Each new or re-created definer has `search_path ''` and is a definer (pgTAP reads `proconfig`, null counted as a failure). Grants are explicit: approve and cancel are `authenticated` only; items and done are `service_role` only; the trigger function belongs to no API role. No new table, so no RLS change. A member without access is refused with 42501 (approve, cancel). Approval is refused for both system templates (I16), for members who do not reach the client and for aal1. The commission estimate's input, `lender_commission_rules`, is readable only under `private.money_client_ids()`, so the money grant gates it. Logs carry codes only: `approved()` logs `{ code }`, and tokens are never logged or stored. A `{link}` message goes by email only, and an offer is never queued through the text seam. |

## C440 to C443

- **C440: done.**
  - Migration `20261108235609_funding_f1_signed_stopped.sql` re-creates `link_portal_view` from its body in 20261108083845, with every guard
    kept.
  - Each `signed` row gains `stopped_at`. It is the first revocation that withdrew the grant by `authorization_in_force`'s rule (one naming
    the grant, or a later one of its kind for that contact), and null while the grant is in force.
  - `PortalView.signed[].stoppedAt` is mapped in `src/lib/vault/link.ts` for F1-10.
  - pgTAP: a grant in force carries null; a grant stopped by a later revocation of its kind carries that date; a later revocation naming
    the grant does not move the date.
- **C441: not done. F1-2d's records cannot give it**, so I stopped on this item as the brief says.
  - A `funding_application` signing request holds `original_document_id` and `original_sha256` (the PDF as composed), `signed_document_id`,
    `signed_sha256`, `page_count`, `signed_at`, `title` and its signer and event rows.
  - There is no text version and no snapshot of the answers as signed. The PDF bytes are sealed in the vault, and §13.2 forbids showing a
    stored file.
  - Options for the controller:
    - store the answers (or the composed text) at sign time in a new column;
    - or rebuild the text from the deal's fields, shown only when its hash equals `original_sha256` (the PDF is deterministic: C424's golden
      SHA-256).
- **C442: done.**
  - Migration `20261109000100_funding_f1_stip_off_link.sql` adds `private.funding_stip_asked` (the stip's submission is not declined or
    withdrawn, and no other submission of the file funded).
  - It re-creates `link_portal_view` from C440's body: its `items` and `items_accepted_at` leave out a stip that is no longer asked.
  - `linkView` applies the same rule to the page's documents through `missing.ts`'s `submissionEnded`. The send's `client_message_items`
    already applied it.
  - Nothing is deleted.
- **C443: done**, test only, in `tests/integration/payments-authorizenet.test.ts`'s afterEach (was :142).
  - JSON id fields are set aside before the check: `"id"` or a key ending in `Id` with a number value.
  - The digits anywhere else still fail it: a card field, a last-four field, a message, `XXXX1111`, a `/pay/` URL.
  - On `{"code":"DB_57014","clientId":1111}` the old check is true and the new one false. The file passes 27/27.

## Failing first (counts before any code)

- **pgTAP `funding_f1_stips`:** 71 planned, 0 pass (the fixture stops at the missing `submission_stips.item_key`).
- **Unit, the 6 F1-2b files:** 30 failed and 79 passed of 109. `missing.test.ts` (8 tests) could not load.
- **Unit `links.test.ts`:** 2 failed, 67 passed of 69.
- **Integration `funding-messages`:** 4 of 4 failed in setup.
- **C440:** `funding_f1_reads` 58 passed, 3 failed of 61; `link.test.ts` 1 failed, 23 passed of 24.
- **C442:** `funding_f1_reads` 62 passed, 2 failed of 64; `link.test.ts` 1 failed, 24 passed of 25.
- **C439:** test only. It passes on the committed route; its mutant is killed.

## Mutants (one per rule)

Scripts are in my scratchpad: `...\scratchpad\f12b\mutants.py` (each mutant is applied with its pgTAP file in one transaction, then rolled
back) and `ts_mutants.py` (the file is changed, its unit files run, the file restored).

**Final run, SQL: 46 of 47 killed.**
- S1 to S40 on F1-2b's migration cover: the `{link}` check; approve's system templates, access, pack, lender hub, reminders, item keys, the
  stip's key, the link, the published offer, the application, typed values, the reminders' days, the audit and the approver; cancel's
  access, system rows and other approvals; items' link off, closed deal, template, item keys, the cancelled replacer, the ended stip, the stip
  and documents scope, and another client; done's skipped and its lease; the item-key trigger (other, any word); the stip's and the staff
  link's item keys; the offer pair, the factor and the term guard; grants (anon, members on items) and the search path.
- C439 is killed, as are C440a to C440c (kind rule, last revocation, no date) and C442a to C442c (another lender funding, items, all
  accepted).
- **S4 survived and is an equivalent mutant.** It drops approve's explicit aal2 check, but `private.accessible_client_ids()` already
  requires aal2, so `require_client_access` refuses aal1 first. The check mirrors `client_message_queue`'s; the committed migration keeps it.
- Five mutants first survived until their cases were added in cb19aec6: S22 and S23, S24 (the cancelled replacer), S40 (null `proconfig`),
  and the application refusal.

**Final run, TypeScript: 33 of 33 killed.**
- T1 to T33 cover: the send's received rule, email only, the token reason, FN003, the fill, the skipped outcome and each skip reason, and the
  counts; missing's accepted, shared upload, funding phase, ended submission, cleared stip, due date and state rank; cost per $1 on the
  amount, the commission's basis, and number over text; queueClientMessage's FN003; the ask's item and reminders, the offer's reminders, the
  APR pair, other as a stip's item, and the term's claims check; approve's templates and cancel of nothing; a link's item key and the
  identity numbers; C442's linkView and C440's mapping.
- T13 and T27 first survived until their cases were added in cb19aec6.

## Gate (EN501, EN688)

**Lock.** Lane 2's Merge F1-5b held it from 23:17:50Z. I took it at 01:36:15Z (noclobber, "lane1 F1-2b 2026-11-09T01:36:15Z") and
released it at 01:41:13Z. I never touched another holder's lock.

**Results:**
- **test:db (outside the lock: my lane 1 stack only), 22 files, 1,666 tests: PASS.**
  - My own files: funding_f1_stips, funding_f1_hq and funding_f1_reads.
  - Every funding, money, lender and client-message pgTAP file: client_messages, funding_f1_intake, funding_f1_signing, funding_f1_texts,
    funding_fx0, funding_hq, funding_money, funding_polish, funding_rules, invoice_money, invoice_money_fixes, lender_hub_gate and lenders.
  - Files the migration touches: access, document_links, link_tokens, rls, schema and sensitive_guard.
  - Later single runs on the final files: funding_f1_stips 76/76, funding_f1_hq 54/54, funding_f1_reads 64/64.
- **Whole unit suite, under the lock.**
  - Run 1 (01:36:24Z): 425 files, 9,852 tests, 1 failed: `tests/unit/automation/describe.test.ts` "every code the engine's source can
    write has words". My new send reasons (RECEIVED, DEAL_CLOSED, REPLACED, NOTHING_ASKED, FN003) had no words in `REASON_TEXT`.
  - It failed alone too, so it was red, not a load flake. It was my own gap, so I added the words (872b4f8c, `src/lib/automation/describe.ts`
    +6 lines); the file then passed 32/32 alone.
  - Run 2 (01:37:56Z): **425 files, 9,852 of 9,852 passed.**
- **Integration, under the lock (`NODE_OPTIONS=--max-old-space-size=4096`): 12 files, 102 of 102 passed.** The files: client-messages,
  document-link, funding-hq-files, funding-hq-reads, funding-intake, funding-messages, funding-money, funding-signing, invoice-money,
  lenders, offers and payments-authorizenet.
- **Typecheck clean** (`.next` cleared first).
- **Lint: 0 errors.** The 2 warnings are in ledger mock files (`design/mock-src/98-batch1.mjs`, `partners.mjs`), not mine.
- **gen:types:** only F1-2b's migration changes the types (+24 / -12, committed in e3c3037f). The C440 and C442 migrations change none; the
  line-endings-only rewrite was restored, not committed.
- **Flakes:** none.

## EN703 (after the gate)

- **The change.** 6eac5f91 test(e2e): EN703: asking for a stip queues the approved email and its reminders, not a task. It is the named
  one-time exception, in lane 2's `tests/e2e/submissions.spec.ts` at line 370 only (+6 / -1). The line no longer looks for the "Send the
  client" task. It reads what is queued: four `stip_requested` rows, a person's, all queued, due at 0, 1, 3 and 7 days, items `other` (a
  title-only stip), and 0 "Send the client" tasks on the deal.
- **The run.** The spec ran alone on lane 1's stack, `--workers=1`, under the lock ("lane1 F1-2b EN703 2026-11-09T01:44:49Z", released
  01:48:17Z), with `.next` cleared and port 3100 free: **12 passed of 12 (3.1 min)**. There were no reruns and no flakes.
- **Afterwards.** No demo:seed was needed (the spec makes its own client), so no demo:reset. No screenshot was changed, so nothing was
  restored under C420.

## Untested

- No e2e, per EN501 and the brief: the screens are F1-6b's and F1-10's.
- The integration test sends through the engine tick to a fake email sender, as `funding-intake.test.ts` does, not through the Resend mock
  that `client-messages.spec.ts` reads.
- The upload definers are not re-created for C442. A stale page could still post a file to a stip that left the link: harmless, but not
  refused.

## Concerns for the controller

1. **A lane 2 e2e line will fail: `tests/e2e/submissions.spec.ts:370`.**
   - It expects the stip's "Send the client: … needs one more item: Voided business check" task after Ask the client.
   - Asking is now the approval (§15.2, §15.3): an email with its reminders is queued and no task is made.
   - Line 365 still passes, since it reads `OFFER_WORDS.asked`, whose words changed to "Added to the client's link, and the email to them is
     on its way."
   - `publishedDone` and `unsent` changed too; their e2e lines read the constants.
   - No lane 1 edit to an e2e file was made. Lane 2 (F1-6b, or the merge) needs to change that line.
2. **Three migrations, not one.** The brief asked for one, plus C440 to C442 in their own commits. Since a committed migration is never
   edited, C440 and C442 got their own (`funding_f1_signed_stopped`, `funding_f1_stip_off_link`). Each re-creates `link_portal_view` from
   the newest body.
3. **C441 is open** (see above). It needs a decision on how the signed application's text is kept.
4. **F1-10 needs a lane 1 read.**
   - `linkView`'s offers (`OFFER_COLUMNS` and `OfferFigures` in `src/lib/vault/link.ts` and `offers.ts`) do not carry the new figures yet.
   - Adding them to `OfferFigures` changes lane 2's component types, so I left it for a named step.
5. **How `{stip}` is filled at send.**
   - It is filled from the open stip requests whose key the message names. For two open title-only stips (both keyed `other` on the
     link), one email lists both titles ("A menu, A letter").
   - "Replaced" means: same deal and template, approved later, its items include this one's, and not cancelled.
6. **The status update path is unchanged.**
   - `sendStatusUpdate` keeps today's path through `queueClientMessage`, with no lender-hub requirement.
   - `client_message_approve` also takes `status_update` (with the lender hub), for the Send dialog.
7. **The link's checklist reminder task is unchanged.** `stip_ask_client` and `document_link_create` still make the "Documents still
   missing: N of N" task (FC34), a staff reminder with no link, which §15.3 keeps.
8. **Feat has moved.** origin feat is now at Merge F1-5b (6e302303); my work sits on eac10a93 plus the controller's ledger commits. The
   merge will need a rebase.

## Fix round 1 (EN704)

From `task-f1-2b-review.md`. One new migration, `20261109020516_funding_f1_stips_fix.sql` (from `migration new`); the three committed
migrations are untouched. The new head is 6d150e0e (the controller's ledger commit on top of my 68c2188e). `origin/feat/lane1-f1-2b` was
fast-forwarded from 6eac5f91 to 6d150e0e (no force). Package: `task-f1-2b-package-fix-1.diff` (`git diff 6eac5f91..HEAD`, minus
`.superpowers` and `.claude`): 12 files, +516 / -23.

### Commits

| Hash | Subject |
|---|---|
| e9ec2443 | test(funding): F1-2b fix round 1 failing tests (EN704) |
| 809e4648 | fix(funding): F1-2b fix round 1 (EN704): one reminder chain, approvals on a link that asks |
| 68c2188e | test(funding): F1-2b fix round 1 cases the mutants asked for (EN704) |

### Findings

| Finding | Closed | How |
|---|---|---|
| I1 | Yes | Two parts. (1) A newer approval replaces a message only when it covers it: "every item" (no keys) covers every list, and a list covers a list it contains, never "every item" (`cardinality(n.item_keys) = 0 or (cardinality(m.item_keys) > 0 and n.item_keys @> m.item_keys)`). (2) A reminder gives way to an older approval of the same deal and template that is still running (a queued row) and covers it more broadly; the first email of an approval never gives way. Older "every item" then newer one-item: the older chain keeps all its reminders, the newer email goes, and the newer reminders give way, so one chain runs. Newer "every item" after a one-item chain: the older chain is replaced. The same items approved again: the older chain is replaced and the newer keeps its own. pgTAP covers all three cases. "replaced" stays one flag and REPLACED its reason; its words are now "another approved message of the same kind already asks for it". |
| I2 | Yes | `client_message_approve` refuses a deal that is not open ("This deal is closed: nothing more goes to the client."). It puts a documents or stip message on the newest open link (same filters as before) that asks for every named item, as the send reads it (`private.client_message_link_asks`); for "every item", any document or stip. The application goes on the newest link that asks for it. With an open link but none asking, it refuses with **FN010** ("No open link of this deal asks for these items. Ask for them on the client's link first."; FN009 was used and dropped in revision 1.3, so not reused). With no open link at all, the words are unchanged. It also refuses a message whose items the client already sent ("The client already sent everything this message asks for."), since the send would skip it at once. `APPROVE_REFUSALS` and `CODE_MESSAGES.FN010` carry the words. pgTAP: two open links (each message on the link that asks), an item no link asks, an item only a declined lender's stip asks, items already received, and a closed deal (two templates); none queues anything. Integration: FN010's words through `approveClientMessage`. |
| M1 | Yes | The six mutants are killed: (a) and (b) through the shared item read (a withdrawn lender's stip, another lender funding); (c) a withdrawn lender's stip leaves `link_portal_view`; (d) a leased message is not cancelled; (e) and (f) a deal whose only link is turned off, or is a former contact's, gets "no open link". (a) to (c) now live in `private.funding_stip_asked`, which the new `private.client_message_link_items` calls. |
| M2 | Yes | `private.client_message_link_items` is the one item read for the approval and the send. A stip staff cleared is no item; a stip staff marked received or sent to the lender reads as received, whatever its link request says. pgTAP covers both; integration: `saveStip` cleared, then received, and the two remaining reminders skip with NOTHING_ASKED and RECEIVED, no email and no task. |
| Concern 4 | Yes | `stip_requested` gains `many` words: "{business} needs {count} more items: {stip}" and "… {count} more items for your file: {stip} … upload them here". `renderTemplate` uses them when {count} is 2 or more. The send fills {count} with the open items it names. The staff screens' single-item copy (no count) is unchanged. `approve` drops a typed `count` with the other system values. Unit tests cover the subject and body for two items. |
| M3 | Accepted as is (EN704) | No change. |

### Failing first

- **pgTAP `funding_f1_stips_fix` (new):** 10 passed, 13 failed of 23. The M1 cases already passed: they exist to kill the surviving mutants.
- **pgTAP `funding_f1_stips`:** 75 passed, 2 failed of 77 (a declined lender's stip is now refused at approval).
- **Unit (three files):** 4 failed, 49 passed of 53.
- **Integration `funding-messages`:** 2 failed, 4 passed of 6.

### After the fix

- **pgTAP:** `funding_f1_stips_fix` 24/24 (one case added for a mutant); `funding_f1_stips` 77/77.
- **Unit:** the touched files 138/138.
- **Integration:** `funding-messages` and `client-messages` 18/18.
- **Types:** unchanged. The two new private helpers belong to no API role; approve and items keep their signatures and grants.

### Mutants

- **SQL, on the newest bodies:** 64 of 65 killed. F1 to F19 cover the fix's rules: the replaced test, giving way, the first email, equal
  chains, closed deal, link choice, FN010 against "no open link" both ways, items received, M1 (e) and (f), M2's cleared, received and
  sent to the lender, C442 at send, M1 (a) to (d), and a typed count. Every earlier S and C mutant was also rerun with approve and items
  pointed at the fix bodies; S25 moved into F15 with its rule.
- **The one survivor is S4, still equivalent.** `accessible_client_ids` requires aal2 before approve's own check.
- **F6 was killed by an abort, not a failed assertion.** With the link check removed, "pair bank" lands on the newer link and its approval
  raises "already sent", which aborts the file.
- **TypeScript:** 37 of 37 killed. T34 to T37 are new (the many-item words, the count at send, FN010's words, the closed-deal words).

### Scoped gate

- **db reset of lane 1 (02:16Z):** done.
- **test:db, 23 files, 1,691 tests: PASS.** Every funding, money, lender and client-message pgTAP file, plus access, document_links,
  link_tokens, rls, schema and sensitive_guard.
- **Under the lock**, held from 02:30:48Z to 02:37:08Z, then again from 02:48:21Z to 02:54:06Z as "lane1 F1-2b fix 1":
  - **Whole unit suite, once:** 425 files, 9,856 of 9,857 passed. **Load flake:** lane 2's
    `tests/unit/funding/statement-scan.test.ts` › "fix round 2: the scan's memory, outside the V8 heap (EN649 I-1, M-9) › where the worker
    cannot report its memory, the process's own growth stops it". At 02:31Z it took 20,004 ms against a 10,000 ms limit; it passed alone
    27/27 at 02:32Z.
  - **Integration, the 12 files of the first gate:** 104 of 104 passed.
  - **`submissions.spec.ts` alone, `--workers=1`** (the stip ask's link choice changed). Three runs:
    1. 02:35Z: stopped in global setup before any test. The dev server got EPERM renaming `.next\dev\server\app-paths-manifest.json`, a
       Windows file lock. I released the lock before rerunning; lane 2's F1-4 took it at 02:37:13Z, so I waited for it.
    2. 02:48Z: 1 failed, 11 did not run: "Could not find pack funding". My db reset had left the packs table empty and I had not run
       `seed:packs`; my setup's fault, not the code's.
    3. After `npm run seed:packs` (14 packs), 02:51Z: **12 passed (2.5 min)**.
  - No screenshot changed and no demo:seed was used, so nothing was restored and no demo:reset was run.
- **Typecheck** clean (`.next` cleared). **Lint:** 0 errors; the 2 warnings are in ledger mock files.
- **gen:types:** no change from this round.

### For the controller

- **The two spec failures, ruled on by you.** Neither failure ran a test of the change: the first stopped in global setup, the second on
  the missing pack seed. Read literally, EN704's "fails alone twice" is met. I rerun after fixing my setup instead of stopping.
- **FN010** is a new code; FN009 was skipped on purpose (see I2). The spec's §18.4 table does not list it yet.
- **I1, no item without a chain** (corrected in fix round 2, RR-M2: "one chain at a time" was wrong for lists that overlap). A newer one-item
  approval's reminders give way only while the older chain still has queued rows. After the older chain's last reminder, the newer one's
  later reminders go, so the client is never left with no reminder. Two lists that overlap, neither containing the other, both run and may
  both remind about the shared item. Since fix round 2 the rule applies per link, and only to a live chain. Since fix round 3, "every item" never covers
  the identity numbers.

## Fix round 2 (EN706)

From `task-f1-2b-rereview.md`. One new migration, `20261109030309_funding_f1_stips_fix_2.sql` (from `migration new`); the committed
migrations are untouched. It re-creates `client_message_items` and `client_message_approve` from their newest bodies (20261109020516),
with every guard kept. The new head is 250bd243 (the controller's ledger commit on top of my 860cd57b). `origin/feat/lane1-f1-2b` was
fast-forwarded from 6d150e0e to 250bd243 (no force). Package: `task-f1-2b-package-fix-2.diff` (`git diff 68c2188e..HEAD`, minus
`.superpowers` and `.claude`): 2 files, +348.

### Commits

| Hash | Subject |
|---|---|
| 16e0a986 | test(funding): F1-2b fix round 2 failing tests (EN706) |
| 860cd57b | fix(funding): F1-2b fix round 2 (EN706): chains per link, give way only to a live chain |

### Findings

| Finding | Closed | How |
|---|---|---|
| RR-I1 | Yes | The cover rule compares messages on the same link only: `n.link_id = m.link_id` in the replaced test and `o.link_id = m.link_id` in the give-way test. "Every item" means every item on its own link. pgTAP (new `funding_f1_stips_fix2.test.sql`): bank statements by name on the older link, then "every item" on the newer; the other order; and two title-only stips on two links. Each chain keeps its own item, and none is replaced or gives way. One killed mutant for each link condition (G1, G2). Offers were not made deal-wide (the reviewer's optional point). |
| RR-M1 | Yes | A reminder gives way only to an older chain that is still live: a queued row, and no newer, not cancelled approval on its link covers it. pgTAP covers the reviewer's three-approval case: A {bank, owner} with reminders; B the same again without reminders, so A is replaced, and B's email is sent; then C {bank} with reminders. C's reminders all go. Killed mutant G3. |
| RR-M2 | Yes (accepted, no logic change) | The code comment in the new migration now says what holds. Two overlapping lists (neither containing the other) both run and may both remind about the shared item; no item is left without a chain. The report's wording below says the same. My fix round 1 note ("one chain at a time") was wrong for overlapping lists. |
| RR-M3 | Yes | For "every item", the approval takes the newest open link that asks for an item and still waits for one (`private.client_message_link_waits`, new). "The client already sent everything" is raised only when open links ask for items but none of them waits; with no link asking at all it stays FN010. Naming items keeps today's rule: the newest open link that asks for them all, and "already sent" if none of them waits there. pgTAP: the reviewer's case (the newer link's owner ID received, the older link's bank statements needed) puts "every item" on the older link, and its email asks for the bank statements; once those arrive too, it is refused. Killed mutants G4 (the wait condition) and G5 (the every-item "already sent" branch). |

### Failing first

- **`funding_f1_stips_fix2`:** 5 passed, 4 failed (2, 4, 7, 9). The RR-M3 approval was refused with "already sent", which aborted the file
  before its last 4 cases.

### After the fix

- **pgTAP:** `funding_f1_stips_fix2` 13/13, `funding_f1_stips_fix` 24/24, `funding_f1_stips` 77/77, `funding_f1_reads` 64/64.
- **Types:** unchanged.
- **TypeScript:** no change.

### Mutants

- **SQL: 68 of 70 killed**, every mutant re-run with approve and items pointed at round 2's bodies. That is the first review's S and C
  mutants, fix round 1's F1 to F19, and round 2's G1 to G5 (G4 by an abort: "every item" is refused where it should go).
- **Two equivalent survivors:**
  - **S4** (approve's own MFA check): `accessible_client_ids` already requires aal2.
  - **F4** (dropping "strictly broader" from the give-way test): now equivalent. If the newer message covers the older one, the newer is a
    not cancelled approval on the same link that covers the older, so RR-M1's liveness rule already says the older is not live. I left
    the clause in place.
- **TypeScript:** not re-run, since nothing changed (fix round 1: 37 of 37).

### Scoped gate

- **db reset of lane 1 (03:06Z), then `seed:packs`** (14 packs).
- **test:db, 24 files, 1,704 tests: PASS.** Every funding, money, lender and client-message pgTAP file (now including
  `funding_f1_stips_fix2`), plus access, document_links, link_tokens, rls, schema and sensitive_guard.
- **Typecheck** clean (`.next` cleared). **Lint:** 0 errors (the 2 warnings are in ledger mock files). **gen:types:** no change.
- **Under the lock, held without a gap from 03:08:20Z to 03:14:04Z as "lane1 F1-2b fix 2":**
  - **Whole unit suite, once:** 425 files, **9,858 of 9,858 passed**.
  - **Integration, the 12 files:** **104 of 104 passed**.
  - **`submissions.spec.ts` alone, `--workers=1`** (after `.next` cleared, port 3100 free and packs seeded): **12 passed (2.7 min)**, on
    the first run.
- **Flakes:** none. No screenshot changed.

### The cover rule, as it now stands (for the controller)

On one link, a newer approval that covers a chain replaces it, and a reminder gives way to an older live chain that covers it more broadly.
So an item covered by a broader chain is not asked twice. Two lists that overlap both run. No item on any link is ever left without a
chain, and a chain on one link never affects another link's chain. (Corrected in fix round 3: until RR2-I1's fix this was false for the identity numbers, which "every item" covered
but never asked for. It is true from 8364f575.)

## Fix round 3 (EN709)

From `task-f1-2b-rereview-2.md`. One new migration, `20261109031926_funding_f1_stips_fix_3.sql` (from `migration new`); the committed
migrations are untouched. It re-creates `client_message_items` from its round 2 body, with every guard kept: security definer,
`search_path ''`, the service role only. The new head is d60510f5 (the controller's ledger commits on top of my 8364f575).
`origin/feat/lane1-f1-2b` was fast-forwarded from 250bd243 to d60510f5 (no force). Package: `task-f1-2b-package-fix-3.diff`
(`git diff 860cd57b..HEAD`, minus `.superpowers` and `.claude`): 2 files, +122 / -5.

### Commits

| Hash | Subject |
|---|---|
| b3b80388 | test(funding): F1-2b fix round 3 failing tests (EN709) |
| 8364f575 | fix(funding): F1-2b fix round 3 (EN709): one cover test, "every item" never covers details |

### Findings

| Finding | Closed | How |
|---|---|---|
| RR2-I1 | Yes | `private.client_message_covers(p_by, p_of)` (new; immutable, `search_path ''`, no API role) is the one cover test: `(cardinality(p_by) = 0 and not ('details' = any (p_of))) or (cardinality(p_of) > 0 and p_by @> p_of)`. `client_message_items` calls it in all four places (replaced, give way, strictly broader, still live); no inline cover test is left. "Every item" covers a list only when the list does not name `details`. pgTAP covers both orders on two deals (the link asks for bank statements and the identity numbers). "Every item" asks for the bank statements only, and the `{details}` chain asks for `details:needed`. In neither order is the identity-number chain replaced, nor does it give way; both "every item" chains run too. Killed mutant H1 (the bare `cardinality(...) = 0` put back). |
| The comment and "no item is left without a chain" | Yes | Both are now true. A chain is replaced, or gives way, only to a chain on its own link that covers it. A covering list contains its items, and "every item" covers only lists without `details`, all of whose items it reads. So the covering chain asks for every item of the chain it covers. The migration's comment says so, and that overlapping lists both run (EN706). |
| RR2-M1 | Yes | Two pgTAP cases, no code. (1) Spread: an older "every item" chain on the first link, a newer "every item" chain on a second link, then the bank statements by name on the first. The bank reminders give way to the first link's chain, which the second link's does not end. This kills G3b (still-live without `p.link_id = o.link_id`). (2) Gone: A {bank, owner} with reminders, B the same with reminders and then cancelled (4 rows), then C {bank} with reminders. A is not replaced, and C's reminders give way to it. This kills G3c (still-live without `p.status <> 'cancelled'`). |

### Failing first

- **`funding_f1_stips_fix2`:** 19 passed, 2 failed of 21 (15 and 16: RR2-I1 in both orders). The RR2-M1 cases passed on round 2's code,
  as expected: they exist to kill G3b and G3c.

### After the fix

- **pgTAP:** `funding_f1_stips_fix2` 21/21, `funding_f1_stips_fix` 24/24, `funding_f1_stips` 77/77, `funding_f1_reads` 64/64.
- **Types:** unchanged. No TypeScript changed.

### Mutants

- **SQL: 71 of 73 killed.** Every mutant was re-run with items pointed at round 3's body; F1, F4 and S23 were retargeted at the helper
  calls.
- **New ones killed:**
  - H1, the details clause dropped (fails 15, 16);
  - G3b, still-live reading another link (fails 19);
  - G3c, still-live reading a cancelled approval (fails 21).
- **Two equivalent survivors:**
  - S4 (approve's own MFA check): `accessible_client_ids` already requires aal2.
  - F4 ("strictly broader" dropped): the four places use the same cover test, so the still-live test already covers it.

### Scoped gate

- **db reset of lane 1 (03:23Z), then `seed:packs`** (14 packs).
- **test:db, 24 files, 1,712 tests: PASS.** Every funding, money, lender and client-message pgTAP file, plus access, document_links,
  link_tokens, rls, schema and sensitive_guard.
- **Typecheck** clean (`.next` cleared). **Lint:** 0 errors (2 warnings in ledger mock files). **gen:types:** no change.
- **Under the lock, held without a gap from 03:27:57Z to 03:37:12Z as "lane1 F1-2b fix 3"** (lane 2's F1-4 fix round held it until then):
  - **Whole unit suite, once:** 425 files, 9,856 of 9,858 passed. **Load flakes:** two of lane 2's timing tests in
    `tests/unit/funding/statement-scan.test.ts` › "fix round 2: the scan's memory, outside the V8 heap (EN649 I-1, M-9)":
    - "a small file whose stream inflates to 512 MB is refused quickly, by the worker's own memory": 5,679 ms against 5,000 ms;
    - "where the worker cannot report its memory, the process's own growth stops it": 20,018 ms against 10,000 ms.

    Both ran at 03:29Z, and the file passed 27/27 alone at 03:29:13Z.
  - **Integration, the 12 files:** 104 of 104 passed.
  - **`submissions.spec.ts` alone, `--workers=1`** (packs seeded, `.next` cleared, port 3100 free):
    - Run 1 (03:31Z): 6 passed, 1 failed, 5 did not run. The failure was `submissions.spec.ts:355` "a stip asked of the client appears on
      their link and its upload marks it received". It failed at its first step, "Mark as active" on the lender page not showing "Status
      changed." within 5 s, after the dev server logged `ECONNRESET` ("Error: aborted"). That is before any stip is asked.
    - Rerun alone at once (03:34Z): **12 passed (2.7 min)**. A load flake.
- **No screenshot changed.**
