# Task 87 re-review 1: fix round 1

Reviewer, 2026-10-14. Lane 2, `feat/lane2d`, commits 1a20101c and 71b77912 on f2875773. Scoped to `task-87-review.md` C1, I1, I2 and
Minors 1–8, plus anything the fix broke.

What I read:
- `task-87-fix-1-report.md` and `task-87-fix-1-package.diff`;
- the new migration `20261015025327_signing_handoff_fixes.sql`;
- every `rpc("signing_*")` caller in `src/`.

What I checked mechanically:
- I diffed each re-created function against the newest earlier body of the same function.
- I listed every migration that defines each function, to confirm which body is the newest.

Read-only; no tests run by me. Skills: security-review, impeccable (critique only).

## Verdict: Approved

C1, I1 and I2 are fixed, and Minors 1–8 are fixed or accepted as ruled. The fix adds no regression. Two notes below need no change.

## C1: steps name the link they act for. ADDRESSED

| Check | Result |
|---|---|
| Newest bodies | The diff against the newest earlier body shows only the added check or parameter for each function. **Signer-side steps** (each gains `perform private.signing_held(s, p_token_hash)`): `signing_viewed` (only body 144804; also moved to a declared `s`), `signing_consent` (144804), `signing_field_fill` (203551), `signing_document_begin` (190247), `signing_complete` (214752), `signing_paper_requested` (190247), `signing_decline` (190247). **Others:** `signing_event_note` (172607; the check runs only when `p_actor is null`), `signing_issue_token` (154314; the `p_email` check), `signing_hand_off` (013544; `p_held_hash`), `signing_bulk_send` (013939; the lock). No Task 94c or 85b body comes later than these. 94c changed none of these functions, and 85b's newest `signing_complete` is the 214752 body used. |
| Under the row lock | `signing_held` reads the row that `signing_open` locked FOR UPDATE (migration:24-33). `signing_event_note` locks its own row (:343) before the check (:347-349). Hash must equal `token_hash`, or `in_person_token_hash` while `in_person_expires_at > now()`; null or not 32 bytes is SG005. |
| No overloads, grants | Each old signature is dropped before its create. Revoked from public, anon and authenticated; granted to service_role (:51-52 … :424-425). pgTAP checks "one of each re-created function, no overloads" (10) and the grants on `signing_issue_token` and `signing_bulk_release`. |
| Callers pass the right value | **Signer pages:** every `/s/[token]` route passes `link.hash` (the hash of the token that resolved), including the in-person link, whose hash is the in-person token's: view, consent (in its own route and in sign), fields, complete, decline, paper, the document route's opened/downloaded note, and hand-off. `storeSigned` / `storeSignature` pass it to `signing_document_begin` (store.ts:55). **Email issue:** `signing_issue_token` gets `begun.to` from `signing_message_begin` (mail.ts:47, reminders) or the row's freshly read email (actions/signing.ts:189 `emailLink`; partner portal sign route:31-35). **Staff note:** the tamper note passes `p_actor` and no link (signed/route.ts:64-71). |
| No id-only signer act left | Every remaining `signing_*` RPC in `src/` is a staff action under the member's JWT, a read, an email step, or service-role tick work. Staff actions: void, renew, replace, in-person start/issue/cancel. Reads: `signing_document_key`, `signing_email_states`. Email steps: `signing_message_begin` (sends to the row's address at that moment, not an act) and `signing_message_finish`. `signing_issue_copy_token` acts only on signed rows, which cannot be handed on. No SQL function calls the changed functions internally. |
| Tests | `signing_handoff_fixes.test.sql`: <br>• after a hand-off, the earlier link is refused SG005 on each step (view, consent, fields, document begin, complete, decline, paper, opened note, second hand-off); <br>• a null hash is refused; <br>• the new link works step by step; <br>• after a Replace, the earlier signature is refused; <br>• issue for the earlier address is refused, for the new address it works; <br>• the in-person link works during its session and not after. |

## I1: bulk duplicate in a race. ADDRESSED

`signing_bulk_send` takes `pg_advisory_xact_lock(hashtextextended('signing_bulk:' || p_client_id || ':' || k.id || ':' || b.template_id, 0))`
immediately before `signing_bulk_open` (migration:469-470). It holds the lock until `signing_start` commits.
- **Lock order:** the item row first, then the advisory lock, in both ticks, so they cannot deadlock.
- **pgTAP:** the regex pins the lock directly before the check.
- **Every path that uses the duplicate rule:** `signing_bulk_send` is the only bulk path that creates a request, so it is the only one that needs the key.

Note: a member's single send or a workflow step for the same contact and template does not take this lock. Those paths have no duplicate
rule, by the brief's design. A bulk item that runs after such a request commits still sees it and skips as DUPLICATE. No change needed.

## I2: certificate attribution. ADDRESSED

- **Hand-off line.** It now reads "Handed from A <a> to B <b> by <who>: <reason> (UTC)" (pdf.ts:249). `from` comes from the event detail,
  falling back to the event's address, so a sender's Replace now names the person replaced.
- **Events.** An event whose address is not the current signer's ends with "| for <address>", compared case-insensitively (pdf.ts:268-270).
  This marks the earlier person's consent, opened and email events, and the `handed_off` event itself.
- **Consent and "opened" lines.** These still come only from events after the latest hand-off (sign/route.ts `current`).
- **Test.** `pdf.test.ts` has a new test, and the report says it failed before the change.

## Minors

1. **Hand-offs used up:** Addressed. The page says "This was handed on 3 times. Ask <business> if someone else should sign." (page.tsx:227-228).
2. **Invisible characters in names:** Addressed. `[\p{Cc}\p{Cf}]` in the hand-off route and in `replaceSchema`. The integration mutation check was failed first.
3. **Stale check:** Addressed. The check is stored with the key it was made for, so a stale one is never shown and Send stays off until the
   new check arrives (bulk-send-form.tsx).
4. **Lost tries at the deadline:** Addressed, with a different fix. `signing_bulk_release` is service-role only, matches on client, queued
   status and the exact lease, and gives back the try. The tick releases every unreached item (run.ts:266-275). pgTAP checks
   `queued|t|0`.
5. **Skipped segment:** Addressed. It is now an outlined fill; `bulk-progress-390.png` shows it.
6. **Another agency:** Addressed. Another agency's owner gets 42501 from Replace, bulk create and pause.
7. **Expired current signer:** Accepted as ruled, with a header comment.
8. **Bulk claim fairness:** Accepted as ruled, with a `ponytail:` line.

## Deviations in the fix

1. **`signing_hand_off` also checks the link it is made from (`p_held_hash`):** accepted, and right. Without it, a Replace that commits
   after the route read the link would let the earlier person hand on the new person's place. Tested ("a second hand-off from it").
2. **Minor 4 solved with a release function:** accepted.

## Notes (no change needed)

- **The staff tamper note depends on the member id.** It is exempt from the link check only when `p_actor` is set. The staff signed route
  takes `actor` from `getClaims().sub`, which an authenticated member always has. If it were ever null, the note would be refused SG005
  instead of recorded. That case cannot happen today; keep it in mind if that route changes.
- **The report's concern on `signing_document_key`:** accepted. It opens the request's own original for a link that already resolved. A
  read in flight after a hand-off reveals nothing the earlier person did not already have.

Ready to merge from the review's side.
