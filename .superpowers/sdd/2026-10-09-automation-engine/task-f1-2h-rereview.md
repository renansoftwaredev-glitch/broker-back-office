# Task F1-2h re-review 1 (fix round 1, EN749; same reviewer, 2026-11-10)

Lane 1, local `feat/automation-engine`, c6d07e10..35b6708d (6b784c3d failing first, 35b6708d fix; 7 files, +527 -16; one new migration,
`20261110084637_funding_f1_followups_fix`). No code changed after 35b6708d (a0f3a37b is ledger only), and `task-f1-2h-package-fix-1.diff`
is byte for byte `git diff c6d07e10 35b6708d -- . ':!.superpowers'`. Read: the report's "Fix round 1 (EN749)" section, the whole diff, the
guard's newest body (`20261107020142_funding_fx0_fixes.sql`) diffed against the new one, and the live triggers on `submissions`,
`submission_stips` and `document_requests`. Checked on the lane 1 stack (55322, migrations through 20261110084637) in transactions that were
rolled back.

## Verdict

**One more small fix round: the hand-off misses one path (R1, Important, lane 1 SQL).** A request that was already received when its
owning lender ended is never handed on, so a later "Please replace" puts it back where nobody sees it: the I1 stall again. Everything else
holds. The security question is clean: no API role can set `trifecta.stip_handoff`, the flag is cleared at once, and the guard keeps every
earlier check. M1, M3 and M4 are closed. Two new Minors.

## Findings (new or still open)

### Critical

None.

### Important

**R1. I1 is still open on one path: a request that was received before its owner ended is not handed on, and "Please replace" then hides it.**
- Where: `private.stip_request_handoff` (`20261110084637...`): it takes only requests in `needed` or `replace`, and only sharers in
  `asked_of_client`. The guard lets staff move a request from `received` or `accepted` back to `replace`.
- What is wrong: once the client uploads, the request is `received` and both conditions are `received`. If Harbor (the owner) then
  declines or is withdrawn, the hand-off skips the request because it is not open and Bayview's condition is not asked. Nothing hands it on
  later. When staff ask for a new file, the request reopens still owned by Harbor's ended condition, so C442 takes it off the link.
- Failure (reproduced): Harbor and Bayview ask for a voided check; Dana uploads one; Harbor declines; staff review the file for Bayview and
  press Please replace ("The check is cut off"). The request is `replace` with Harbor as its owner; the portal's items are `[]`; the email's
  items are `[]`; Remind is refused with FN010 "No open link of this deal asks for these items. Ask for them on the client's link first.";
  the deal page says "Asked to replace" with that Remind and offers no Ask. Bayview's condition waits with no way to reach the client.
  Before C474 Bayview had its own request and the replace reached the client.
- Fix: hand on any stip request whose owner stopped waiting, whatever its status (not only `needed` and `replace`), to a sharer whose
  submission is live and whose condition is not cleared (an asked one first, then the earliest due date, then the lowest id). Add a pgTAP
  case for this exact sequence (upload, owner declines, Please replace: the card is back, Bayview's; Remind works).

### Minor

**R2. Deleting the owning condition takes the shared request with it.**
- Where: `document_requests_stip_fkey` (on delete cascade); `submission_stips_guard` lets staff delete a condition while its request
  is `needed` with no file (saveStip's Remove, `offers.ts:166`). The hand-off triggers fire on status updates only.
- What is wrong: the request goes with Harbor's condition. Bayview's condition stays `asked_of_client`, sharing a request that no longer
  exists.
- Failure (reproduced): staff remove Harbor's voided-check condition (entered by mistake). The deal has no stip request left, the portal's
  items are `[]`, and no email asks for Bayview's. The deal page recovers only indirectly: it says "Asked on a link that is no longer
  open", which is wrong, and the press can ask again.
- Fix: the delete guard refuses while a live condition shares the request: "Another lender is waiting for this item. Mark it cleared
  instead." Clearing already hands the request on. One pgTAP case.

**R3. Clearing the owner condition and an upload or acceptance on the same request lock in opposite orders (F1-2g R1's lesson).**
- Where: `submission_stips_handoff` (after update of status) locks the condition, then the request (`for update of q`). An upload
  (`link_document_complete`) or an acceptance locks the request, then `stip_request_received` updates the conditions.
- What is wrong: condition then request on one side; request then condition on the other.
- Failure: staff clear Harbor's condition at the same moment the client's upload completes, or a colleague accepts the file. Postgres
  aborts one side after about a second (40P01): staff see an error, or the client's upload fails and must be retried. It is rare, and
  nothing is lost.
- Fix: none needed now; record it. If it appears in logs, the staff action can retry once on 40P01. Do not switch to `skip locked`: it
  would skip a hand-off the upload does not replace.

## The checks asked for

- **The hand-off, every way a submission ends:** one trigger on any `submissions` status change runs the deal-wide hand-off, which reads
  C442's own rule. So declined, withdrawn (staff's `submission_set_status`, in a member's session) and "another lender funded" (the funded
  submission's own status change) are all covered. A clear or a manual status change of the owner is covered by the
  `submission_stips` trigger. Not covered: a delete (R2) and a request no longer open at the end (R1). Members cannot delete submissions
  (no grant).
- **Loops, double firing, ended conditions:** no loop. The hand-off changes only `document_requests.stip_id` and
  `submission_stips.shared_request_id`, and every after-trigger on both tables is `update of status`, so nothing fires again (checked in
  `pg_trigger`). Firing twice is harmless: the second run finds the request owned by a waiting condition. A three-lender chain (Harbor
  declines, then the new owner declines) ends with the third, still waiting (reproduced). It never picks an ended condition, because the
  sharer must pass `funding_stip_asked`. With none waiting it does nothing and the request leaves the link.
- **Trigger order:** the two new triggers are the only after-triggers on `submissions` and `submission_stips`. The stip-id-only update
  fires none of `document_requests`' after-triggers, so the link task is never locked by the hand-off and the deal-first, task-last order
  is kept. The one inversion is R3.
- **Security of the guard's new allowance (most important): clean.**
  - No API role can set the flag. Every `set_config` in `public`, `graphql_public` and `extensions` uses a fixed literal name, none
    `trifecta.stip_handoff` (scanned on the stack). No function named `set_config` exists outside `pg_catalog`, and PostgREST exposes only
    `public` and `graphql_public`. PostgREST's own settings are `request.*` only. Members have no raw SQL.
  - The handoff functions are no API role's (`stip_request_handoff`, `stip_request_handoff_fire` and `months_apart`: authenticated,
    anon and service_role all false).
  - The flag is set, the one update runs, and the flag is set back to '' straight away. That update fires only before-triggers, so no
    other statement runs while it names a request. After a member's withdrawal the flag reads '' (checked). A failure inside a savepoint
    reverts it with the subtransaction.
  - The guard's body is the newest one with exactly two changes: the `v_handoff` line, and `v_handoff` added to the keys the member
    comparison ignores. Every earlier check is still there.
  - On the stack, as a member: changing `stip_id` with no flag is refused; with the flag naming another request, refused; with the flag
    naming it but also changing the title, refused. Only `stip_id` alone with the flag set by raw SQL passes, which no API path can do.
- **M1: closed.** A card's due date is `least` of the owner's and the waiting sharers' dates, and `least` skips nulls. After a hand-off the
  ended owner's date no longer counts, and the card is named for the waiting lender (pgTAP and reproduced).
- **M3: closed, backward compatible.** `months` (oldest first) is always given; `first_month` and `last_month` only when
  `months_apart(min, max) = count - 1`, which is right across a year end. `portalView` maps `months ?? []`, and `statements` stays optional
  on the type. No lane 2 code on 014c8650 reads `portal.statements`, so nothing breaks. F1-8 must word the line from `months` when
  `firstMonth` is null.
- **M4: closed.** Mid-month periods (15th to 14th) now pin the end month on the statements line and in the held rule. The report's
  start-month mutants are killed by followups_fix 17 and 18. The line's month is now a `date`, as in the held rule.
- **M2 (stopped, ruled separately), the risk of leaving it:** on a deal with co-owners, an accepted `owner_id` request still marks the base
  item accepted with one ID, so nothing asks for the co-owners' IDs. The file can reach lenders short of them, and the first sign is a
  lender's condition, which still reaches the client (a keyed condition is never held). The risk is delay, not wrong data. Staff can
  limit it by asking for a replace that names every owner.
- **No regressions to the first review's checks:** C469 to C472 are untouched (no file of theirs changed). `link_portal_view` keeps every
  guard and grant (service role only). C474's "Ends" case now expects the hand-off instead of a second ask, which is the intended change.

## Not checked

- No pgTAP file run whole, no integration run, no e2e (not allowed here). The counts are the report's: test:db 38 files 2,155; whole unit
  10,143; integration 64/64.
- R3 is reasoned from the lock order, not raced on the stack.

## Tests run here

- Unit at 35b6708d: vault/link, sign-route, programs: **3 files, 92/92 passed.**
- Lane 1 stack, one transaction with test rows, rolled back: the guard and flag cases above; a member's withdrawal hands the request to
  Bayview and leaves the flag ''; the API roles cannot execute the new functions; the three-lender chain; R1's sequence; R2's delete.
