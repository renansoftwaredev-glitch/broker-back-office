# Task 87 review: signing, hand-off and bulk send (EN175)

Reviewer, 2026-10-14. Lane 2, `feat/lane2d`, commits 0c8412da … f2875773 on 11751e8a. Read-only: the brief, the report (deviations 1–10,
concerns 1–6), `task-87-package.diff`, EN153/EN154/EN175/EN190, the 84a–85b and 94c reviews, the mocks `design/mocks/87/` and
`design/built/87/`, plus the newest bodies of `signing_open` (20261013190247:86), `signing_complete` (20261013214752:310),
`signing_field_fill` (20261013203551:515), `signing_consent` (20261013144804:329), `signing_issue_token` (20261013154314:133),
`signing_message_begin` (20261013200806:419), `send_gate` (20261014131504:12), `enrollment_job_contacts` and `window_open_at` in the
lane-2 checkout. Skills: security-review, impeccable (critique only). No tests were run by me.

## Verdict: Changes needed

The database work is careful: the old link dies in the hand-off's own statement, the new link is a server-made 32-byte hash, the turn is
checked under the row lock, partner documents are refused in SQL, the bulk claim is the EN190 CTE, and nothing was re-created. One flaw
needs a fix before merge. A hand-off now changes **who** a signer row is, while every later signing step still addresses that row by its
id only. A step already running for the earlier person then lands on the new person's place, and the certificate names someone who never
got a link (C1). Two Important findings follow: a duplicate request in a bulk race (I1), and certificate lines that do not say whose
events they are (I2).

## Checks

| # | Check | Result |
|---|---|---|
| 1 | Old link dead at once | Pass for a link at rest: `signing_hand_off` writes the new hash in the same UPDATE (handoff.sql:95-98); Replace writes a hash nobody holds (:152). **Fails in a race with a step already running** (C1). |
| 2 | New token hash-only, server-made | Pass. `newLinkToken()` in the route; only `p_token_hash` (32 bytes, checked) reaches SQL; `signing_hand_off` is service-role only; Replace takes no hash (EN153) and the action issues through `signing_issue_token`. |
| 3 | Only the signer whose turn it is; no IDOR | Pass. The signer id comes from the resolved token, never the body; `signing_open` gives SG009 out of turn and SG005 closed; in person refused (route + SQL clears the session). |
| 4 | Rate limits, 3-hand-off cap | Pass. No per-IP limit, but each link hands off once and then dies, so one link makes one email; the cap counts `handed_off` events under the row lock (`signing_open` FOR UPDATE / Replace FOR UPDATE). Body capped at 4 KB. |
| 5 | Email validation; team and duplicate addresses | Pass. ASCII-printable plus shape in the route, the zod schema and SQL; `signing_member_email` (SG011); any signer of the request in any status, case-insensitive (SG015). |
| 6 | Reused signer row: consent, opened, IP, user agent | DB status: pass (status back to `sent`, so `signing_complete` needs the new person's own consent, SG003). Certificate summary: pass (`current` slice, sign/route.ts:604-619). Event list and Replace line: Important (I2). Race: Critical (C1). |
| 7 | Replace authority | Pass. `require_client_access`, aal2, sender or `is_client_admin` else CR007; pgTAP covers staff (CR007), aal1, signed, voided. Other agency is covered by `require_client_access` but not tested (M6). |
| 8 | Partner documents refused in SQL | Pass. `private.signing_hand_check` → `signing_partner_document` for both functions (SG014), pgTAP for request id and template; the page check mirrors it (concern 5). |
| 9 | Bulk: every request through the gate | Pass. The send's hours (`window_open_at`, contact zone else business), then `send_gate` (block fails, hold waits when the contact signs first), then `signing_message_begin` gates the email again. `send_gate` is pure (no writes), so the pre-check does not double-count caps. |
| 10 | CTE claim, batch cap (EN190) | Pass. `with claimed as materialized (… limit … for update of i skip locked)`; pgTAP "a claim takes no more than its batch" and "nothing is claimed twice while its lease lasts". |
| 11 | 500 cap, idempotent resume, duplicates | 500: pass (table check, SQL SG017, zod). Resume: pass (paused items release their lease; engine key `bulk:<item>` unique per client). **Duplicate in a race: fails** (I1). |
| 12 | Pause/resume authority, template hash | Pass. Admin + aal2 in SQL and `requireClientAdmin` in the action; staff tested. Hash checked once at start (concern 6, accepted). |
| 13 | RLS on new tables | Pass. RLS on, select to members of the client, no write grant to `authenticated`, pgTAP "members never write items directly" and "staff not on the client read nothing". |
| 14 | SECURITY DEFINER hygiene | Pass. Every function `set search_path = ''`; private helpers revoked from every role; member functions to `authenticated`, tick functions to `service_role`; "one of each, no overloads" tested. |
| 15 | No re-creation; send_gate, call_record, health_check untouched | Pass. Only new functions; the `signing_events` kind check keeps every kind of 20261013190247 and adds `handed_off`. Only two migrations were added, no committed one changed. |
| 16 | Design: WCAG, 390 px, plain words | Pass with Minors. The hand-off form works without JavaScript; Replace is a native modal `<dialog>` (focus trap, Escape); labels, hints and errors are linked; most targets are 44 px and none are under 24 px; the 390 px table moves "When"/"Why" under the status. The built pages match the mocks. |

## Findings

### Critical

**C1. The signer row changes person, but the signing steps still address it by id: a step in flight lands on the new person's place.**
`resolveSigningLink` (src/lib/signing/link.ts:122-131) turns the token into `signerId` once. Every later step is then an id-only RPC:
`signing_consent` (sign/route.ts:100), `signing_field_fill` (:117), `signing_complete` (:138), and the same for decline, paper and view.
Each one calls `signing_open(client, signer_id)`, which checks status and expiry but never the token. Before Task 87 a row was always the
same person, so this was safe. Now `signing_hand_off` / `signing_replace_signer` (handoff.sql:95-98, :149-154) change its name, email and
token in place.
- *Forged signature, by the signer.* A has a link with status `sent`. A sends a hand-off to `ceo@victim.com` and, at the same moment,
  a sign post with `consent=on` and the typed name "Chris Executive". If the hand-off commits after the sign route resolved the token
  and before `signing_consent`, these steps all pass on the place that now belongs to the CEO:
  - `signing_consent` passes, because the status after the hand-off is `sent`. The consent is recorded with the CEO's email and A's IP.
  - `signing_field_fill` passes.
  - `signing_complete` passes, because the status is now `consented`.

  The certificate then reads `Signer 1: Chris Executive <ceo@victim.com>`, with consent "after the hand-off" and "Signed". The CEO
  never received a link. Proof that the signer holds the email address is gone, and this is exactly "the certificate misstates who
  signed". It needs one well-timed pair of requests. The window runs from resolve to the consent call, so a script can hit it.
- *Benign race.* A sender presses Replace while A's sign post is running. The same window applies, and A's signature is stored on the
  new person's place.
- *Reminder in flight.* `remindSigner` → `send()` runs `signing_message_begin`, which returns `to` = A's email (src/lib/signing/mail.ts:39).
  A hand-off or Replace commits next. Then `issue()` (mail.ts:47 → `signing_issue_token` by id) puts a fresh hash on what is now B's
  place, and the email goes to A (mail.ts:49). A now holds a live link to B's place, and B's hand-off link is dead.

*Fix.* Re-create from their newest bodies (grants restated, old signatures dropped, no overloads), with the identity each step acted for:
- **Signer-side steps:** `signing_consent`, `signing_field_fill`, `signing_complete`, `signing_decline`, `signing_paper_requested`,
  `signing_event_note`, and `signing_document_begin` if the sign route uses it. Each takes `p_token_hash bytea`. Under `signing_open`'s
  lock it must equal `token_hash` (or `in_person_token_hash` while a session lasts), else SG005. The routes pass `tokenHash(token)`.
- **`signing_issue_token`:** it takes `p_email`, the `to` that `signing_message_begin` returned. It refuses with SG005 when `s.email`
  differs. `issueSigningHash` passes it.
- **pgTAP:**
  - hand off, then consent, fill and complete with the old hash: SG005 each;
  - Replace, then complete with the old hash: SG005;
  - issue with the earlier email: SG005;
  - the right hash still works.

A new row per hand-off would also close it. It collides with `unique (client_id, request_id, position)` and needs more re-creation, so
the hash check is the smaller fix.

### Important

**I1. Bulk send can make two open requests for the same contact and template in a race.**
`signing_bulk_send` checks `private.signing_bulk_open` (bulk.sql:295) and later calls `signing_start` (:321), with no lock in between.
Scenario:
1. An admin sends template T to a saved list.
2. A minute later another admin sends T to picked contacts that overlap the list.
3. The cron tick and a `kickEngine` tick run at once. `runEngine` has no single-flight lock (src/lib/automation/run.ts), and each tick
   claims one of the two items for contact K.
4. Both ticks see no open request and both commit. K gets two documents and two emails.

The brief requires "no duplicate requests in a race". The engine key is per item, so it cannot help.

*Fix.* Before the check, take
`perform pg_advisory_xact_lock(hashtextextended('signing_bulk:' || p_client_id || ':' || k.id || ':' || b.template_id, 0));`.
This is the same pattern as `signing_message_begin`'s `send:<contact>` lock. Under READ COMMITTED the check that follows then sees the
other tick's committed request. Add a short comment. pgTAP cannot race, so pin the lock with a body grep (as the EN190 tests do) or a
dblink test if one exists.

**I2. The certificate does not say whose events they are once a place was handed on.**
`certificateLines` (src/lib/signing/pdf.ts:248-249, 266-269) prints the place's whole event list under `Signer N: <new name> <new
email>`. The list includes the earlier person's "Agreed to electronic records", "Opened" and their IPs. No line names the earlier person,
because `e.email` is not printed. For a sender's Replace, the hand-off line is `Handed to B <b> by <member>: reason`, so the person
replaced never appears at all (`Handoff` has no `from`).

Scenario: a reader of the signed PDF sees two consents and two IPs under B's name and attributes A's consent and device to B. This is
the brief's "consent/opened/IP on the certificate attribute to the right person".

*Fix.*
- Add `fromName`/`fromEmail` from the event detail to `Handoff`, and print `Handed from A <a> to B <b> by <who>: <reason>`.
- Mark each event before the latest `handed_off` with its own address. Either suffix it with `| for a@…`, or print it under a
  sub-heading "Before it was handed on (A <a@…>)".
- Add a unit test in `pdf.test.ts`.

The history page already does this (`whoDid`).

### Minor

1. **3 hand-offs used: the signer sees nothing.** When `handOffAllowed` returns `used`, the page shows nothing
   (src/app/(public)/s/[token]/page.tsx:197-228). Add one line: "This was handed on 3 times. Ask <business> if someone else should
   sign."
2. **Names accept invisible Unicode format characters** (bidi overrides U+202E, zero-width). The route's `CONTROL` is `\p{Cc}`
   (hand-off/route.ts:8), the replace schema likewise, and SQL uses `[[:cntrl:]]`. The name opens the new person's email ("Hello
   <name>") and is printed on the certificate. Refuse `\p{Cf}` in the route and in `replaceSchema`.
3. **Bulk form: a stale check.** While the new check runs (400 ms plus the RPC), the old check stays on screen and "Send to N contacts"
   stays enabled with the old count (src/components/bulk-send-form.tsx:68-82, 319). Call `setPreview(null)` when `key` changes.
4. **Bulk tick: claimed items left at the deadline lose a try.** Items claimed but not processed when the tick hits its deadline (`break`
   in `bulkSends`, run.ts:267) still cost an attempt. Three such ticks would read INTERRUPTED without one real try. The risk is low,
   because ordering puts them first next time. Release the leases of unprocessed items (`attempts - 1`), or document it with a
   `ponytail:` line.
5. **Progress bar: Skipped is invisible.** The "Skipped" segment and its swatch are `bg-border` on a `bg-secondary` track (bulk
   `[bulkId]/page.tsx:21`), so in `bulk-progress-390.png` the skipped third looks like empty track. The words carry the meaning, so this
   is not a WCAG failure. Use `bg-muted-foreground/25` with a 1 px outline, or a hatch.
6. **Test gap: another agency is not tested.** No pgTAP shows another agency's owner refused by `signing_replace_signer`,
   `signing_bulk_create` and `signing_bulk_pause` (the guards cover it; the brief asks). Add three `throws_ok … '42501'`.
7. **Replace is refused for a current signer whose link expired** (handoff.sql:141), which is a common reason to replace someone. Accept
   for now (Send again first, then Replace), or let Replace of the current signer set `expires_at = now() + 1 day 1 minute` so
   `signing_issue_token` can run.
8. **Bulk claim fairness.** The claim orders all clients by `not_before`, so one client's 500 items fill every tick's 20 slots for about
   25 ticks. Accept with a `ponytail:` comment (per-client round robin when it matters).

## Rulings on the report's concerns

1. **e2e one-offs:** accepted. Both passed on re-run and are not in this code.
2. **Earlier events on the same row:** accepted only with C1 and I2 fixed. Add one comment on `signing_signers`, or a small helper,
   saying a place's events after the latest `handed_off` are the current person's.
3. **`sent_by` after a member leaves:** accepted (existing behaviour).
4. **Progress page reads up to 500:** accepted (500 is the cap).
5. **Partner check in two places:** accepted. SQL is the authority and the page only words it.
6. **No per-item template hash:** accepted. A tampered file is still SG004 at signing. A template edited mid-send sends its new version,
   which is the expected behaviour.

## Rulings on the changes from the brief

1. **Same signer row:** accepted, conditional on C1 and I2.
2. **Name and email only; team address refused with words:** accepted.
3. **Handed-on person under the counsel-hold check only:** accepted (85a deviation 9). The bounced-address list is not checked for
   name-and-email signers. That gap already existed and is no carry for 87.
4. **Reason required; 3 hand-offs [A]:** accepted.
5. **Bulk send for owners and admins only; staff preview:** accepted (matches bulk add).
6. **Templates the contact does not sign are left out (SG019):** accepted.
7. **"Send window" = the send's own hours plus the gate's closed days:** accepted.
8. **Gate asked before the request is made:** accepted, and right: no link is used up while an item waits.
9. **Picked in the bulk page's own search:** accepted for now.
10. **The earlier signer is not emailed:** accepted.

## Fix round

1. C1: re-create the signer-side signing functions and `signing_issue_token` from their newest bodies, with the token hash or expected
   email checked under the row lock; route and mail changes; pgTAP for each refusal.
2. I1: per contact and template advisory lock in `signing_bulk_send` before the duplicate check.
3. I2: certificate names the earlier person on the hand-off line and marks their events; unit test.
4. Minors 1–6 (small); Minors 7–8 accept or one-line comments.

Then a scoped re-review of the fix diff.
