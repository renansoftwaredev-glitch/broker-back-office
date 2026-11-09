# Task F1-2g scoped re-review 1 (fix round 1, EN734; same reviewer, 2026-11-09)

Lane 1, `feat/automation-engine`, 72d844b6..58111ed7 (780dc2eb failing first, 58111ed7 fix; 15 files, +593 -11; one migration,
20261109174008_funding_f1_vault_held_fix.sql). Read: EN734; the report's "Fix round 1 (EN734)" section; the package; every changed file in
full; for context the newest bodies of `document_link_create`, `stip_ask_client`, `statement_read_save`, `statement_read_claim`,
`statement_reads_disposed` and the vault dispose function. On the lane 1 database (read-only, rolled back): the migration is applied,
plus the trigger order on `vault_documents` and `statement_reads`, each function's definer, `search_path` and owner, and execute rights.

## Verdict

**Ready to merge as it stands. I1, M2, M3 and M4 are closed. There are two new Minor findings (R1, R2) and M1 is still open (a lane 2
release condition).** Neither new finding needs a fix round. R1 is a one-line trigger rename the controller can take now or carry. R2 is
words. Every re-created body starts from its newest version and differs only in the lines named. No check from the first review regressed.

## Findings (new or still open)

### Minor

**R1. The new vault trigger takes the deal's task lock before the deal lock when a read statement is disposed. That reverses the
deal-first order, so two rare collisions can deadlock.**
- Where: `20261109174008_funding_f1_vault_held_fix.sql:351` (`document_link_reminder_vault`). Triggers on one event fire in name order, so
  on a disposal it runs before `statement_reads_disposed` (checked in `pg_trigger`: `document_link_reminder_vault`, then
  `funding_application_text_disposed`, then `statement_reads_disposed`).
- What is wrong: disposing a statement that has a read now locks the file, then each link task of the deal (the recount's `for update`),
  then the deal (`statement_reads_disposed`), then its reads. Every other path takes the deal first and the task last:
  - the worker's `statement_read_save`: the deal, then the read, then the status update, whose new trigger locks the task;
  - Read statements (`statement_read_request`) and `stip_ask_client`: the deal, then a request or read change, then the task.

  The worker's claim also locks a read and then the task, while the disposal wants that read after it holds the task.
- Failure: staff dispose a read statement while, on the same deal, the worker saves another statement's read, someone presses Read
  statements, or someone asks a condition. Postgres finds the deadlock after about a second and aborts one side. Either staff get an error
  and press again, or the worker's save fails: the read waits for its lease to run out and is read again, so the model is paid twice. This
  is rare (the windows are milliseconds), and nothing is corrupted.
- Fix: in a new migration, drop the trigger and create it again under a name that sorts after `statement_reads_disposed`, for example
  `vault_documents_reminder_recount`. A disposal then takes the deal and its reads first (where it already has reads) and the task last,
  like every other path. Comment why the name matters. The tests stay as they are.

**R2. A one-condition press that loses its new link says "The 1 conditions are asked".**
- Where: `src/lib/actions/offers.ts:246` (`OFFER_WORDS.stipsLinkOff.replace("{count}", …)`); `src/lib/funding/offers.ts:253`.
- What is wrong: `askClientForStips` takes 1 to 20 conditions, and lane 2's band press will often send just one (C464: "the deal's
  conditions still requested"). The words have no singular form.
- Failure: "The 1 conditions are asked, but the client's new link could not be made…" on the screen.
- Fix: for one condition, say "The condition is asked, but the client's new link could not be made, so it was turned off. Press Ask again to
  send it on a new link." The same N1 reasoning makes "Press Ask again" true for the one-condition action too, so `stipLinkOff`'s "Set the
  condition back to Requested" can use the same wording when someone next touches it. Words only, plus one unit case.

**M1 (still open, release condition). C463 reaches the deal page only with lane 2's one line** (pass `deal_items_held` into
`missingItems`, Merge F1-6b or F1-10). The portal, the send and now the link task read the rule; the band does not yet.

## Each item of the first review

- **I1, closed.** In SQL the held override now needs `r.stip_id is null` in `client_message_link_items` and in `link_portal_view`'s
  `items_accepted_at`. In TS, `linkView` never holds a row with `submission_stips`, and the portal page reads it with the service role, so a
  stip row always has its embed. `missingItems` holds an item only while no open condition asks for it; ended submissions and cleared
  conditions are already left out of `stipIds`, so held applies again once the condition is cleared. The review's cases are each covered:
  - the newest statement, one condition: pgTAP 1, 2, 5 and 7 (the condition waits on the portal);
  - October's statement plus the second owner's ID in one press: pgTAP 3, 4 and 6 (the email counts both);
  - a newer tax return with a statement in one press: the integration case (the email says "needs 2 more items", and the portal shows the
    statement condition `needed`);
  - unit cases for `linkView` and `missingItems`, including "cleared, then held".

  A lender's up-front required items (not conditions) are still held, which is right: the package needs them and the deal has them.
- **M2, closed.** One recount (`document_link_reminder_recount`) serves the request trigger and the two new triggers. It counts a waiting
  request with no stip whose item is held as not missing, by the same rule; a lender's condition always counts (pgTAP 10).
  - The triggers: a statement, photo ID or tax return file inserted, stored, disposed or moved between deals (the old and new deal both
    recount), and every read status change. `statement_read_save` inserts the periods before the status update, and a discard deletes them
    before the status update, so the recount sees the final state.
  - A done task is never reopened by a vault or read event (`p_reopen` false). Request inserts and "replace" still reopen, as before.
  - Load: one recount per link with a task on that deal, each one `funding_items_held` call and one count. Fires per upload, per disposal
    and per read status change. That is light; none of these tables is hot.
  - Lock risk: see R1.
- **M3, closed, and both texts are true.** Both "already" raises in `client_message_approve` and the action's list now say "We already
  have everything this message asks for." (EN734 suggested "…on this link."; the implementer's words are equally plain and also true for
  named items). `RECEIVED`'s reason now reads "everything it asked for was already in hand". `RECEIVED` has one source
  (`approvedState`), and the words are true for a received file, an accepted one, a held catalogue item, and a condition staff moved to
  received. Lane 2's branches carry the old words only in these lane 1 files, so a merge takes feat's.
- **M4, closed (wording in R2).** The batch words count and say to press again. Pressing again works: `issueDocumentLink` turns the link
  off, every request on it is still `needed`, and N1 asks them all again on a new link (pgTAP 14 and 15; the unit case checks the turn-off
  and that no approval was tried).

## The implementer's concerns, weighed

1. **A link task made after the vault holds an item keeps its own count until the next change: accept.** Confirmed:
   `document_link_create` writes "N of N" after inserting its requests, so their insert triggers find no task yet. The next request or vault
   change fixes it, and the band never offers Ask for a held item. The same kind of lag applies when a client file is accepted on one link
   while another link of the deal also asks for that item: only the accepting link recounts. That is rare, since a deal normally has one
   open link. If it ever matters, one `perform private.document_link_reminder_recount(...)` at the end of `document_link_create` closes the
   first case. Not worth re-creating that function now.
2. **A held item with an open lender condition reads "asked" on the band: right.** That is the point of I1. The lender wants a new file.
   Staff who hold it mark the condition received.

## Checked and fine (no regression)

- Re-created bodies (diffed against the newest earlier ones):
  - `client_message_approve` (from 20261109030309): only the two raise texts and a comment changed. Definer, `search_path=""`, revoked
    from all four roles, granted to authenticated.
  - `client_message_link_items` and `link_portal_view` (from 20261109165647): only the `stip_id` clauses changed.
  - `document_link_reminder_sync` (from 20261010081337): only its body moved into the recount.
  - The new `document_link_reminder_recount` runs with `search_path=""` and no API role may call it. The new trigger function
    `document_link_reminder_vault` is a security definer owned by postgres, with `search_path=""`, revoked from every API role.
- The first review's checks still hold: the single rule, keys only to members without the vault grant, link guards, the send's skip,
  C464's all-or-nothing, N1's guard and lane 1 only. `database.types.ts` is unchanged (no new public function).
- Tests: I ran the `missing`, `offers`, `link`, `client-message-actions` and `funding-consents` unit files: 5 files, 108/108 passed. The
  new pgTAP file covers each case above. The mutant table is plausible and each guard it names is in the file.

## Not checked

- No pgTAP, integration, whole unit suite, typecheck, lint or e2e run here, and no mutants of my own. I relied on the report:
  1,763/1,763, 83/83 and 10,058/10,058, typecheck and lint clean.
- R1 is from the lock order in the code and the trigger order in the catalogue, not from a run with two sessions.
