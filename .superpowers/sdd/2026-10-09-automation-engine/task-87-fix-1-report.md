# Task 87 fix round 1 report

**Status: DONE**

Lane 2, `feat/lane2d`. Not pushed.

| Commit | Subject |
|---|---|
| 1a20101c | fix(db): signer steps name their link, link issue checks the address, the hand-off names its link, bulk lock, bulk release (C1, I1, Minors 4, 6, 7, 8) |
| 71b77912 | fix(signing): routes and mail pass the link hash and address, certificate names "from → to" and marks earlier events, Minors 1–5 (C1, I2, Minors 1–5) |

## What changed

### C1: a step in flight can no longer land on a handed-on place
**Migration `20261015025327_signing_handoff_fixes.sql`** (`npx supabase migration new`):
- **New helper `private.signing_held(s, p_token_hash)`.** It raises SG005 unless the hash equals the row's live `token_hash`, or its `in_person_token_hash` while that session lasts. It is checked under the row lock that `signing_open` takes.
- **Re-created with the check.** Each function below was copied from its newest body (named above it in the migration), its old signature dropped first, so no overloads remain. Grants are restated (service role only):
  - `signing_viewed` (only body: 20261013144804);
  - `signing_consent` (only body: 20261013144804);
  - `signing_field_fill` (only body: 20261013203551);
  - `signing_document_begin` (20261013190247; the sign route uses it for drawings and the signed copy);
  - `signing_complete` (20261013214752);
  - `signing_decline` (only body: 20261013190247);
  - `signing_paper_requested` (20261013190247).

  Each takes `p_token_hash` right after `p_signer_id`.
- **`signing_event_note`** (20261013172607) takes `p_token_hash` too. A signer-link note (no actor) needs the link. The staff route's tamper note (with `p_actor`, the member) does not.
- **`signing_issue_token`** (only body: 20261013154314) takes `p_email` and raises SG005 when the row's email is no longer that address. This closes the "reminder in flight" case.
- **`signing_hand_off`** (Task 87's own) takes `p_held_hash`. The review did not list it, but it is the same race: a Replace that commits after the route read the link must not let the earlier person hand on the new person's place.
- **TypeScript.** `SigningLink.hash` (the link's own hash) is passed by every `/s/` route and by `storeSigned` / `storeSignature`.
  - In `mail.ts`, `send()` now calls `issue(begun.to)`, so the link is issued for the address the gate let the email go to. `remindSigner` passes that address on.
  - `emailLink` (Send, Send again, Replace) and the partner portal's "Sign" route read the row's current email and pass it.
- **Comment on `signing_signers`:** a place's events after its latest `handed_off` are the current person's.

### I1: two bulk requests in a race
`signing_bulk_send` (my own body from 20261015013939, same signature) now runs `pg_advisory_xact_lock(hashtextextended('signing_bulk:' || client || ':' || contact || ':' || template, 0))` before the open-request check, with a comment. pgTAP pins it with a body grep: the lock comes directly before `signing_bulk_open`.

### I2: the certificate says whose events they are
- `Handoff` gains `fromName` and `fromEmail`. The line now reads "Handed from A <a> to B <b> by <who>: <reason> (UTC)".
- Each event whose address is not the current signer's ends with "| for <address>". The comparison ignores letter case.

### Minors
1. **Hand-offs used up:** the signing page says "This was handed on 3 times. Ask <business> if someone else should sign."
2. **Invisible characters:** names refuse `\p{Cf}` (bidi overrides, zero-width) as well as `\p{Cc}`, in the hand-off route and in Replace's schema.
3. **Stale check:** the Send to many check is stored with the key it was made for. A check for another template or selection is never shown, and the Send button stays off until the new check arrives.
4. **Lost tries at the deadline:** the items a tick claimed but did not reach before its deadline get their lease back through the new service-role `signing_bulk_release`, and the claim is not counted as a try.
5. **Invisible Skipped segment:** "Skipped" on the progress bar and its swatch are an outlined fill (`bg-muted-foreground/20` with a 1 px outline).
6. **Other agency:** pgTAP now shows another agency's owner refused (42501) by `signing_replace_signer`, `signing_bulk_create` and `signing_bulk_pause`.
7. **Expired current signer:** accepted, with a header comment in the migration. Replace still refuses a current signer whose link expired; use Send again first.
8. **Bulk claim fairness:** accepted, with a `ponytail:` comment in the migration header. A per-client round robin can come when it matters.

## Tests (lane-2 stack, exact counts)
| Gate | Result |
|---|---|
| `npm run test:db` | 110 files, 5506 tests, PASS. New: `signing_handoff_fixes.test.sql` 28 |
| Unit | 212 files, 5059 tests, all passed with `--maxWorkers=4`. Two default runs each timed out one test, `tests/unit/proposals/what-if.test.ts` (30 s limit). That test is not in this change and passes alone (19/19). |
| `npm run test:int` | 58 files, 541 tests, all passed |
| typecheck, lint | clean (0 errors; the 1 warning is in lane2's own `.superpowers/.../mock-src/partners.mjs`) |
| `npm run build` | compiled |
| `gen:types` | no diff after 1a20101c (it carries the new signatures) |
| e2e signing (5 specs) + partners + design | 65/65 |
| `npm run demo:reset` | done |

Unit and e2e were never run at the same time. No `db reset` was run: the migration went in with `supabase migration up`.

### Existing tests changed
- **Positional calls.** 66 calls to the re-created functions in 10 pgTAP files now pass the row's live hash, or the row's own email for `signing_issue_token`. A script inserted `(select x.token_hash | x.email from public.signing_signers x where x.id = (<signer>))` after each signer argument. Every one of those tests still passes.
- **Signature strings.** The function signatures named in the grant-list strings were updated in `signing.test.sql`, `signing_fields.test.sql`, `signing_signers.test.sql` and `signing_handoff.test.sql`.
- **Overload count.** `signing_bulk.test.sql` now expects 6 `signing_bulk_*` functions (the new release).
- **Integration.** `signing.test.ts`'s refused member call names `p_email`, so the call still reaches the function and is still refused 42501. `signing-handoff.test.ts` expects the new certificate line, read with its words joined because the longer line wraps.

### Tests seen failing first
- **Unit:** `pdf.test.ts` "the certificate names each hand-off from and to, and marks the earlier person's events" failed before the `pdf.ts` change.
- **Integration (mutation check):** with the hand-off route's name check back to `\p{Cc}` only, the new bidi and zero-width names were accepted and `signing-handoff.test.ts` failed (1 of 3). It was restored.
- **pgTAP:** `signing_handoff_fixes.test.sql` was written after the migration was applied, so it was not seen failing. Against the old functions it could not even run, because they had no `p_token_hash` argument.
- **Race:** two transactions cannot interleave inside one pgTAP file, so no true race test was run. The pgTAP file instead calls each step with the earlier link's hash after the hand-off or Replace committed, which is the state the race produces. Each is refused (SG005), and the right hash still works for view, consent, fields, the opened note and in-person signing.

## Screenshots
`design/built/87/` was refreshed from the final e2e run (all ten). The visible change is the outlined "Skipped" segment in `bulk-progress-1440/390`.

## Deviations
1. `signing_hand_off` was also given the link check (`p_held_hash`). It is not on the review's list, but it is the same race.
2. Minor 4 was solved with a release function (`signing_bulk_release`, service role) rather than a `ponytail:` note.

## Concerns
- `what-if.test.ts` timed out twice under the default unit worker count on this machine. It passes alone and with `--maxWorkers=4`. It is not related to this task; the likely cause is machine load from the other lane.
- `signing_document_key` is not in the review's list and was not changed. It reads a document by id (`p_actor` null) for the signer route; it reveals nothing new after a hand-off, because the document is the request's.
