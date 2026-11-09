# Task F1-2b scoped re-review 1 (fix round 1, EN704; same reviewer, 2026-11-09)

Lane 1, 6eac5f91..68c2188e (e9ec2443, 809e4648, 68c2188e; 12 files, +516 -23). New migration `20261109020516_funding_f1_stips_fix.sql`.
Read:
- EN704 and the report's "Fix round 1 (EN704)" section;
- the package diff, and every changed file in full;
- the newest bodies the migration starts from (`client_message_approve` and `client_message_items` in 20261108232611,
  `funding_stip_asked` in 20261109000100).

## Verdict

**Fix round needed: one Important finding (RR-I1).** Inside one link, the new cover rule works:
- every-item then a list, a list then every-item, the same items again, and a list inside a larger list each leave one chain;
- I2's refusals, M2 and the plural wording are right;
- all six M1 mutants and my own mutants on the new rules are killed.

But I2 now puts the messages of one deal on different links on purpose, and the cover rule still compares only item keys. So a chain on one
link can stop, or give way, for a chain on another link that does not ask for its items. Three smaller gaps are Minor.

## Findings

### Important

**RR-I1. A chain on one link is stopped by a chain on another link that does not ask for its items.**
- Where: `client_message_items` (`20261109020516_funding_f1_stips_fix.sql:170-181`). Both the "replaced" test (`:170-173`) and the "give
  way" test (`:177-181`) compare `item_keys` only, never `link_id`. `client_message_approve` (`:99-109`) now picks, for each message, the
  newest open link that asks for its items, so two approvals on one deal can sit on two links.
- What is wrong: "every item" means every item on its own link. The cover rule treats it as every item of the deal.
- Failure (run here, rolled back, on the fix test's Pair deal: the older link asks bank statements, the newer asks an owner ID):
  - A member approves "Documents missing" for `{bank_statements}` with reminders; it goes on the older link. Then they approve
    "every item" with reminders; it goes on the newer link, which asks only `owner_id`. All four bank messages, the first email included,
    read `replaced: true`. The client is never emailed about the bank statements.
  - The other order: the "every item" chain on the newer link, then `{bank_statements}` on the older link. The bank reminders read
    `false,true,true,true`: they give way for 7 days to a chain that never mentions bank statements.
  - Stips work the same way, by the same rule. A title-only stip asked on link 1, then staff make link 2, then another title-only stip is
    asked there (`stip_ask_client` uses the newest link). The newer `{other}` approval covers the older `{other}` one, so the first
    stip's reminders stop. The newer chain reads only link 2's stips.

    This part was already there before the fix round. The first review missed it: the old rule also never compared links.
- Fix: in a new migration, re-create `client_message_items` from the fix body. A message is covered only by one on the same link: add
  `n.link_id = m.link_id` to the replaced test and `o.link_id = m.link_id` to the give-way test. pgTAP: both orders above, each chain keeps
  its own item, and one killed mutant for each of the two link conditions. (Optional: keep offers deal-wide, since every offer email shows
  all of the deal's offers. Leaving it out costs at most a second offer email when a new link is made between two publishes.)

### Minor

**RR-M1. A reminder can give way to an older chain that is itself already replaced, so nobody reminds about the item for a while.**
- Where: the give-way test (`:177-181`) counts any older approval with a `queued` row. A replaced chain's rows stay `queued` until each
  one's own send skips it.
- Failure (run here, on one link): a member approves `{bank_statements, owner_id}` with reminders. They approve the same items again with
  reminders off (this replaces the first chain, as the spec says). Then they approve `{bank_statements}` with reminders. The last chain's
  reminders read `false,true,true,true`: they give way to the first chain, whose reminders all skip as replaced. Bank statements get no
  reminder on day 1 or day 3; one only comes after the first chain's last row is gone.
- Fix: give way only to an older approval that no newer, not-cancelled approval on the same link covers. Another way: let
  `client_message_approve` mark the queued rows it covers as skipped (REPLACED) at once, so `queued` means a chain that is still
  running. One pgTAP case (this sequence) and a killed mutant.

**RR-M2. Overlapping lists still run two chains for the shared item.**
- Where: the same two tests. Neither `{bank_statements, owner_id}` nor `{owner_id, articles}` covers the other.
- Failure (run here): both chains read `false,false,false,false`. The owner ID is in both, so the client gets two reminder emails for it on
  different days. No item is left without a chain. To your question "is there always exactly one chain per item?": no, not for lists that
  overlap without one containing the other.
- Fix: the controller's choice. Either accept it (a member asked twice for that item) and change the code comment (`:12-14`,
  `:167-169`) and the report to "no item is left without a chain" in place of "one chain at a time". Or let the newer approval take over
  the older chain's open items and skip the older chain, with a pgTAP case.

**RR-M3. "Every item" is refused with "The client already sent everything" while another open link still waits for a document.**
- Where: `client_message_approve` (`:99-109`, `:120-125`). The link is chosen first, as the newest that asks for any document or stip,
  whatever its status. The "already sent" refusal is checked only on that one link.
- Failure (run here): on Pair, the newer link's owner ID has arrived and the older link's bank statements are still needed. "Every
  item" is refused with "The client already sent everything this message asks for." That is false for the deal. The member can still
  approve `{bank_statements}` by name, which goes on the older link.
- Fix: for documents and stip messages, choose the newest open link that asks for the named items and still has at least one of them
  needed or asked to replace. Give "already sent" only when every open link that asks for them has them all. One pgTAP case (this one)
  and a killed mutant.

## Each finding of the first review

- **I1: open (RR-I1).** Inside one link it is closed. I checked every order the coordinator listed: every-item then list, list then
  every-item, the same items again, a list inside a larger list (the newer one replaces it), and a larger list then a list inside it (the
  newer one gives way). Each leaves one chain. Across links it is not, and RR-M1 and RR-M2 are the remaining gaps inside a link.
- **I2: closed.**
  - A deal that is not open is refused for every template.
  - The link is the newest open one that asks for every named item, read as the send reads it (C442 and M2 included). The application
    goes on the newest link that asks for it.
  - FN010 is raised only when an open link exists but none asks; with no open link at all, the old words stay.
  - FN010's words follow §20: plain, no tool or vendor, and they say what to do. The number is right: FN001 to FN008 are taken, and FN009
    was used in revision 1.2 and dropped in 1.3, so FN010 is the next free code. §18.4's table should gain the line; that is for the
    controller.
  - The extra "already sent" refusal is a sound addition, since the send would skip at once (RECEIVED) and the member is told now. RR-M3
    is its one false case.
- **M1: closed.** I ran all six again on the new bodies; each is killed by a real case.
  - (a) and (c): `funding_stip_asked` without `withdrawn` fails 20, 21 (and 22) of `funding_f1_stips_fix`.
  - (b): without the funded clause it fails 24, and `funding_f1_reads` 64.
  - (d): Cancel without the lease clause fails 6 and 7.
  - (e) and (f): approve without `revoked_at is null` or the contact match, in the finder (fails 16 or 17, and 18) and in the
    "any open link" check (fails 16 or 17).
- **M2: closed.** `client_message_link_items` leaves out a stip staff cleared. A stip marked `received` or `sent_to_lender` reads as
  received when its request still waits. Dropping either rule fails 22 or 23. The integration test shows the remaining reminders skip with
  NOTHING_ASKED and RECEIVED, with no email and no task. The portal still lists a cleared stip; EN704 did not ask for that.
- **M3:** accepted by EN704.
- **Concern 4: closed.** `stip_requested` has `many` words: "{business} needs {count} more items: {stip}", and "… for your file: {stip}
  … You can upload them here: {link}". They are used only when the send fills `{count}` with 2 or more. One item still reads "one more
  item". Approve drops a typed `count` (the mutant fails `funding_f1_stips` 46). The claims check and the placeholder check now read the
  `many` words too.

## Checked and fine

- **Re-created bodies.** I diffed `client_message_approve` against 20261108232611. It differs only by the closed-deal refusal, the link
  choice, the FN010 and "already sent" branches, the application check moved into the finder (same words), and `count` in the stripped
  keys. `client_message_items` keeps `link_off`, `deal_open` and the client filter, and reads its items through the new helper. That
  helper is the old inline read plus M2; its C442 clause is `funding_stip_asked`, which is equivalent.
- **Security.** Both public functions are definers with `search_path=""`: approve is `authenticated` only, items is `service_role` only.
  The two new private helpers are no definers, have `search_path=""`, and belong to no API role (read from `pg_proc` and
  `has_function_privilege`).
- **Mutants on the new rules, all killed:**
  - the old replaced test put back (fails 1 and 3);
  - no giving way (fails 2);
  - the first email giving way too (fails 2);
  - equal chains giving way (fails 5);
  - the closed-deal refusal dropped (fails 14, 15, 18);
  - the "already sent" refusal dropped (fails 13, 18).
- **No regressions to the first review's checks.** The {link} check, FN003, I16, `values` keeping only staff-typed values, email-only for
  {link} messages, no one-time-link task, C440, C442, M9, cost per $1, the commission estimate and C443 are all unchanged.
  `askClientForStip` still lands on the link `stip_ask_client` used, and `publishOffer` on the newest open link.
- **The action:** FN010 goes through `dbFailure` to `CODE_MESSAGES.FN010`, and the two new refusals are in `APPROVE_REFUSALS` (unit and
  integration tests).

## Tests run here

- Unit: connectors/client-messages, client-message-actions, templates, describe and offers. 5 files, **138/138 passed**.
- pgTAP, unmutated: `funding_f1_stips_fix` 24/24, `funding_f1_stips` 77/77, `funding_f1_reads` 64/64.
- SQL mutants: 7 for M1 (both places for (e) and (f)) and 9 on the new rules, all killed.
- Scenario checks, each rolled back: RR-I1 (both orders), RR-M1, RR-M2 and RR-M3.

## Not checked

- No e2e, whole unit suite, integration run, typecheck or lint (read only). For those I relied on the report and EN705: unit
  9,856/9,857 with one load flake that passed alone, integration 104/104, `submissions.spec.ts` 12/12 on the third run.
- I did not re-run the TypeScript mutants (the report's T34 to T37).
