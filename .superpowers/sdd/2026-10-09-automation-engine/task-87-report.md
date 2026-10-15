# Task 87 report: Signing, more: hand-off and bulk send (EN175)

**Status: DONE_WITH_CONCERNS**

Lane 2, branch `feat/lane2d`, on top of 11751e8a. Not pushed.

| Commit | Subject |
|---|---|
| 0c8412da | feat(db): signing hand-off and bulk send (migrations, pgTAP, types, codes, audit labels) |
| 68b0a17f | feat(signing): "Someone else should sign this", Replace signer, the hand-off on the certificate and in the history, the bulk send's progress words |
| 43f5d482 | feat(signing): Send to many and its progress page with Pause and Resume; the engine tick sends the items |
| 0e24dc2c | fix(signing): a hand-off's name is a person's name, never a link or an address |
| 8a1bf080 | test(engine): the tick's cross-client calls include the bulk sends' claim |
| f2875773 | test(signing): the signing page and the handed-on page at 1440 too |

## Step 1: mocks and spec (before the code)
- Spec notes: `design/signing-87-spec.md`.
- Mocks (impeccable, Operate mode, the incumbent Ink and Brass world; 390 drawn first): `design/mock-sign-hand-off.html`, `mock-sign-handed-end.html`, `mock-replace-signer.html`, `mock-bulk-send.html`, `mock-bulk-progress.html`. PNGs at 390 and 1440 are in `design/mocks/87/`. The source is `design/mock-src/signing-87.mjs`.
- Impeccable's interview step was not run, for the same reasons as 94c: there is no PRODUCT.md, no channel to Renan in this lane, and no subagents. The brief was the direction.
- The detector found nothing (`[]`) on every changed UI file.

## What was built

### Database
**`20261015013544_signing_handoff.sql`**
- **Event kind.** `signing_events.kind` gains `handed_off`. The constraint was dropped and added again by name.
- **`private.signing_partner_document`.** A request counts as a partner document if a partner's `agreement_request_id` or `w9_request_id` points at it, or if it was made from one of the program's three partner templates.
- **`private.signing_hand_check`.** It refuses each of these:
  - a partner document (SG014);
  - a fourth hand-off of one place (SG016; the limit is 3 [A]);
  - a malformed name, email or reason (22023);
  - a team member's address (SG011);
  - an email already on the request, matched case-insensitively against any signer in any status (SG015).

  It returns the event detail. The reason and the new name pass through `private.redact_text`.
- **`public.signing_hand_off`** (service role only). It takes the server's new hash and runs `signing_open` (SG009 out of turn, SG005 not open). In the same signer row it then:
  - sets the new person's name and email;
  - clears `contact_id` and `user_id`;
  - sets the status back to `sent`;
  - puts in the new token hash, so the old link dies at once;
  - sets the expiry to the old one, but at least 1 day and 1 minute away;
  - clears any in-person session.

  It then writes a `handed_off` event followed by a `sent` event, alerts the sender (`signing:<id>:handed_off:<n>`) and audits `signing.handed_off` (ids only, actor null).
- **`public.signing_replace_signer`** (members, MFA, `require_client_access`). It is allowed for the sender, or for an owner or admin through `is_client_admin`; anyone else gets CR007. The request must be sent, viewed or partly signed, and the signer must be waiting, sent, viewed or consented with an unexpired link (else SG005).
  - The place keeps its row and position.
  - If it was the current signer, it gets a hash nobody holds, so the server issues the new link (EN153). A waiting signer gets no link until their turn.
  - Events: `handed_off` (with `by: sender`, the member's name or email) and, for the current signer, `sent`. Audited as `signing.signer_replaced` with the member as actor.
  - It takes no token hash.
- **No signing function was re-created.** send_gate, call_record and health_check are untouched.

**`20261015013939_signing_bulk.sql`**
- **Tables.**
  - `public.signing_bulk_sends`: template, title, selection label, total (1–500 [A]), optional `send_window`, `paused_at`, `created_by`.
  - `public.signing_bulk_items`: contact, status (queued / made / skipped / failed), reason, request, `not_before`, lease, attempts.
  - Row-level security: members who reach the client may select. Only the definers write (the service role has the full grant, as for enrollment_jobs).
- **`signing_bulk_preview`** (members): the total, how many have no email, how many already have this template open, and the skipped people by name.
- **`signing_bulk_create`** (owners and admins, MFA):
  - The template must have the contact as a signer (SG019).
  - Sending hours are validated (22023).
  - The selection is resolved once through the bulk add's `private.enrollment_job_contacts`. Over 500 is SG017; nobody is SG018.
  - It makes one item per contact: NO_EMAIL and DUPLICATE are skipped at once.
  - Audited as `signing.bulk_started`.
- **`signing_bulk_pause`** (owners and admins, MFA): pause and resume, audited.
- **`signing_bulk_claim`** (service role). It first marks as failed (INTERRUPTED) any item claimed 3 times [A] whose lease ran out. Then it claims due items with the EN190 CTE claim (`materialized`, `for update of i skip locked`, `limit`). It skips paused sends and clients in Deleted, and gives each claimed item a 2-minute lease [A].
- **`signing_bulk_send`** (service role, for the holder of the lease). In order:
  1. A demo client sends nothing (DEMO).
  2. The contact is checked again: gone is NO_CONTACT, no email is NO_EMAIL, an open request of the template is DUPLICATE.
  3. The template is checked: archived, or its file gone, is TEMPLATE_GONE.
  4. The send's own hours are checked, in the contact's time zone (else the business's), with `private.window_open_at`. Outside them the item waits (SEND_WINDOW).
  5. `private.send_gate` is called (not re-created) for the contact's transactional email. A block fails the item with the gate's reason and makes no request. A hold (a closed day) makes the item wait, when the contact signs first.
  6. Otherwise `private.signing_start` runs as the engine step's path does: the server's first link hash, engine key `bulk:<item>`, sent by the member who started the send, audit detail `{template_id, bulk_id}`.

  A refusal of the request becomes words: SIGNER_NOT_MEMBER, MISSING_VALUE, SIGNER_TWICE, SIGNER_INVALID, TEMPLATE_GONE or SEND_FAILED. A 40xxx error is re-raised, so the lease runs out and a later tick takes the item. A wait does not count as a try.

### App
- **Signing page.** The signing page (`/s/[token]/page.tsx`) gets a disclosure, "Someone else should sign this". It is a plain form that works without JavaScript and opens again on a refused hand-off. It is not offered in person or after 3 hand-offs; on a partner document a plain line says why instead. The check is `handOffAllowed` in `link.ts`.
- **Hand-off route** (`/s/[token]/hand-off/route.ts`). It accepts a body of at most 4 KB and checks the name, email and reason. The name may not contain a link, `www.`, `@` or `<`, because it opens the new person's email. The route then:
  - calls `signing_hand_off` with the new link's hash;
  - sends the request email, or the turn email after signer 1, through the gate, with the line "<earlier name> passed it on to you to sign." The reason is never put in an email;
  - answers a form with its own page ("Handed to <name>") or answers JSON.

  `next.config.ts` gives it the private-link headers.
- **Certificate** (`pdf.ts`). `StampSigner.handoffs` prints "Handed to <name> <email> by <name>: <reason> (<UTC>)" under the signer, and the event list says "Handed to someone else". The sign route counts consent and "opened" only from events after the latest hand-off.
- **Replace signer.**
  - A `replaceSigner` action (zod checks, words for CR007 and SG011). For the current signer, the server issues the new link and emails it through `emailLink`.
  - A `ReplaceSignerButton`: a modal `<dialog>` with "Now: …", the new name, email and why, and the consequence in words.
  - On the request page it shows for the sender, owners and admins on each signer who has not signed.
  - The history words each hand-off (`handoffWords`), and an earlier person's events are named by their own address.
- **Bulk send.**
  - Actions `previewBulkSend`, `startBulkSend` and `pauseBulkSend` in `actions/signing.ts`. `startBulkSend` checks the template's file against its hash once and starts a short engine run (`kickEngine`).
  - `/documents/bulk/new` uses `BulkSendForm`:
    - pick a template (only templates the contact signs);
    - choose people by picking them from a search (`searchContacts`, a POST), a saved list, or everyone who matches (`FilterRows`, which now also takes `fields` outside the builder);
    - set the sending hours (default Monday to Friday, 9 to 5);
    - check and send.
  - `/documents/bulk/[id]` shows the progress: a stacked bar plus a legend in words, "Each contact" with All / Not sent / Skipped filters, and when and why for each contact (under the status on a phone). `BulkSendControls` gives owners and admins Pause and Resume and refreshes the page every 5 s [A] while anything waits to go.
  - The Documents page gets a "Send to many" link and a "Sent to many" list of the latest 5.
  - `src/lib/signing/bulk.ts` turns each item into its group and words.
- **Engine.** `run.ts` gets `bulkSends()` after the reminders: at most 20 items per tick [A], with a 1-second budget each [A]. `mail.ts` gets `sendBulkItem`.
- **Words.** REASON_TEXT and CODE_MESSAGES for SG014–SG019, DUPLICATE, DEMO, BLOCKED and HELD. Five new audit labels.

## Tests (lane-2 stack, exact counts)
| Gate | Result |
|---|---|
| `npm run test:db` | 109 files, 5478 tests, PASS. New: `signing_handoff.test.sql` 41, `signing_bulk.test.sql` 44 |
| Unit (`npx vitest run`) | 212 files, 5058 tests, all passed |
| `npm run test:int` | 58 files, 541 tests, all passed. New: `signing-handoff.test.ts` 3, `signing-bulk.test.ts` 3 |
| typecheck | clean |
| lint | 0 errors. 1 warning, in lane2's own `.superpowers/.../mock-src/partners.mjs` (not mine) |
| `npm run build` | compiled; the routes `/s/[token]/hand-off`, `/documents/bulk/new` and `/documents/bulk/[bulkId]` are listed |
| `gen:types` | no diff (regenerated in 0c8412da; line endings only) |
| e2e signing (signing, signing-signer, signing-signers, signing-fields, signing-handoff) + partners + design | 65/65 |
| e2e `workflows.spec.ts` | 49/49 (FilterRows changed) |
| impeccable detector | `[]` |
| `npm run demo:reset` | done at the end |

Unit and e2e were never run at the same time. No `db reset` was run: migrations went in with `supabase migration up`, and one local `grant` matched the uncommitted grant edit before the migration was committed.

### Tests seen failing first
- **pgTAP.** `signing_handoff.test.sql` ran 0 of 41 (no `signing_hand_off`). `signing_bulk.test.sql` ran 0 of 44 (no `signing_bulk_items`). `schema`, `rls` and `access` failed 4 + 3 + 1 on the new tables until their lists and fixtures were updated.
- **Unit.** These failed first:
  - `pdf.test.ts` (the hand-off lines);
  - `labels.test.ts` (the 5 labels);
  - `next-config.test.ts` (the hand-off headers);
  - `bulk.test.ts` (no module);
  - `admin-client-guard.test.ts` and `polls.test.ts` (the new cross-client claim).
- **Integration.** Both files were written after the code and passed on their first run, so they are not RED evidence. Two mutation checks were run instead:
  - With the certificate's `handoffs` removed, the hand-off test failed.
  - With `bulkSends()` removed from the tick, 2 of 3 bulk tests failed.
  - Both were restored.
- **E2E.** `signing-handoff.spec.ts` was written after the UI. Its first runs failed on the test's role name ("Client") and on a real axe violation: `role="status"` on a `<ul>` broke its `<li>` items. That was fixed in the page.

## Screenshots
`design/built/87/` (from the real e2e run):
- `sign-hand-off-390`, `sign-hand-off-1440`
- `sign-handed-end-390`, `sign-handed-end-1440`
- `replace-signer-1440`, `replace-signer-390`
- `bulk-send-1440`, `bulk-send-390`
- `bulk-progress-1440`, `bulk-progress-390`

One batched design round: at 390 the progress table hid the "When" and "Why" columns behind a horizontal scroll. They now sit under the status on a phone.

## Deviations
1. **Same signer row, not a new row.** A hand-off or replacement changes the place's own row, which keeps its position and fields. Earlier events stay on that row. The certificate splits them at the latest `handed_off` event (consent and "opened" count only the current person's), and the history names the earlier person by the address each event recorded. Adding a new row per person would have meant re-creating most signing functions; this way none were re-created.
2. **Name and email only.** The new person is always a name and an email, as a "someone else" signer at send. A team member's address is refused (SG011), with words telling the sender to void the request and send again with them as a signer.
3. **Whose send rules apply.** A handed-on or replaced signer is not the contact, so their email goes through the counsel-hold check only. This is the existing rule for name-and-email signers (Task 85a deviation 9).
4. **Reason is required, and capped.** The reason is required (it is printed on the certificate). A place may be handed on at most 3 times [A].
5. **Bulk send is for owners and admins only.** Staff may preview, as with bulk add to a workflow.
6. **Templates the contact does not sign are left out** of bulk send (SG019).
7. **"Send window" means the send's own sending hours** (a workflow's Task 81 hours, default Monday to Friday 9 to 5, in the contact's zone) plus the gate's closed days. For email the gate has no quiet hours; those are SMS only.
8. **The gate is asked before the request is made.** A block makes no request, and a hold delays the request, so a link is not used up while the item waits. The gate is asked again when the email goes.
9. **Picked rows are picked in the bulk page's own search**, not by ticking rows on the Contacts list.
10. **The old signer is not emailed** that their link stopped working. Only the person's own page says so on a signer hand-off.

## Concerns
1. **Two one-off e2e failures, both passed on re-run.**
   - In the first combined run, signing.spec "Send again" stayed "Sending…" past 5 s, probably a cold dev compile of the larger signing actions module. It passed alone (6/6) and in the next combined run (65/65).
   - workflows.spec's folder keyboard-focus test (Task 97) failed once, then the whole spec passed 49/49.
2. **An earlier person's events stay on the same signer row** after a hand-off. The certificate and history separate them, but any future feature that reads a signer's events must look at the latest `handed_off` event.
3. **Created-by after a member leaves.** A bulk request's `sent_by` is the member who started the send. If they later leave the client, alerts for those requests stop (`notification_add` checks membership); this is existing behaviour for sent_by.
4. **The progress page lists up to 500 items** and reads their email states in one call (the cap of `signing_email_states`). 500 is the cap, so nothing is cut today.
5. **Partner documents are checked in two places.** The page's hand-off check (`handOffAllowed`) mirrors `private.signing_partner_document` in TypeScript. Both must change together if the partner tables change.
6. **The engine executor does not re-check the template's file hash per item.** It is checked once at send. A file changed mid-send is still caught at signing (SG004).

## Lawyer packet (add)
- Hand-off and replacement: is a signer's own hand-off (name, email, reason, recorded with IP and browser), or a sender's replacement, enough to attribute the new person's signature? Should the certificate keep the earlier person's events, as it does now?
- Bulk send: one consent form per request, as for any single send. No new wording.

## Release notes
- Migrations, in order after 94d's: `20261015013544_signing_handoff.sql`, then `20261015013939_signing_bulk.sql`.
- No pack change, no environment variable, no cron job (the engine tick runs bulk sends).
