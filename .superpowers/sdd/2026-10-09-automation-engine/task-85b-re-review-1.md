### Finding Verdicts

Scope: fix diff cb0f87b..ac7c949, read in full: the migration, the signer page and route, the form, pdf.ts, the actions, the executor and the tests. Outside the diff I made these checks:
- I diffed the recreated bodies against their previous newest bodies.
- I ran read-only `pg_proc` queries for overloads and ACLs.
- I compared money formatting between SQL and Node on sample values.
- I read signing_due_reminders, mail.ts send/remindSigner and stepKey.

- **I1 Signers sign content they never saw: ADDRESSED.**
  - `src/app/(public)/s/[token]/page.tsx:78–87` builds `filled` from every field that holds a value and is either filled from the record or another signer's.
  - Labels are "Filled in from the record: …" and "Filled by signer N (role): …". The list is shown at every width (`FilledFields`, page.tsx:111–118). The same values are drawn on the pages on wide screens (`SignerPages`, signing-fields-form.tsx:530–548).
  - The values are the stored `value`s, the same rows `stampLast` stamps (sign/route.ts:263, `!own ? f.value`).
  - The e2e checks that the countersigner sees the client's company name.
- **I2 The signed copy can silently differ from what was typed: ADDRESSED.**
  - A cut value now ends in "…" (pdf.ts:1174–1177 in the diff).
  - The certificate prints each value whole: "Field filled: …: <value>" and the record block. It goes through `wrap`, which splits over-long words, and `winAnsi`.
  - Typed inputs carry the masking hint (signing-fields-form.tsx, `MASKED`, `aria-describedby`).
  - Values are the stored, already-redacted ones: signing_field_fill and signing_put_fields both apply `private.redact_text`. The certificate therefore prints no unmasked card or SSN.
- **I3 The certificate attributes record values to the signer: ADDRESSED.**
  - `StampField.prefill` exists and is carried from the route (sign/route.ts:275).
  - Prefilled values go in a request-level "Filled in from the record when sent: …" block (pdf.ts certificateLines).
  - They are excluded from the signer's lines (`&& !f.prefill`).
- **I4 Prefill values trusted from the caller: ADDRESSED.**
  - Migration 20261013214752:1217–1231 adds `private.signing_prefill_value`. It reads only from the request's own contact and deal (taken from the inserted `signing_requests` row, :1257–1259), the client and its first location, all scoped by `client_id`. It is not callable by any API role.
  - `p_prefill` is gone from every signing function. Checks: pgTAP signing_fields_fixes ("no signing function takes values to fill in from its caller", "a member's own prefill values are not used"), and `grep p_prefill src tests` finds only test comments.
  - A member can steer the deal only to one of the contact's own deals (signing_start's check).
  - The `opportunity.value` format matches `formatMoney`. Read-only SQL against Node on 0, 5, 99, 466000, 123456789 and 100000000000 cents gave identical strings ("$0.00" … "$1,000,000,000.00"). The value is ≥ 0 and capped at 1e11 cents by checks, so the `FM999,999,999,990.00` pattern cannot overflow.
- **M1 Initials and date computed twice: ADDRESSED.**
  - The route computes `initials` and `dateSigned` once (sign/route.ts:170–171). It uses them for the stamp (:263) and passes them as `p_initials`/`p_date_signed`. signing_complete stores `btrim` of them, checked for 1–20 or 1–40 characters with no control characters.
  - There is an edge case; see New Breakage N2.
- **M2 Initials not shown, drawing in initials boxes: ADDRESSED.**
  - `InitialsPreview` shows "Your initials: JD" live from the same `initialsOf`, with the rule in words otherwise.
  - Initials boxes always get typed text: the drawing goes only into `field.kind === "signature"`.
  - The certificate notes "Initials: typed from the signed name" for a signer who drew.
- **M3 Lost engine response makes a duplicate request: ADDRESSED.**
  - `signing_requests.engine_key` has `unique (client_id, engine_key)`.
  - signing_send_from_template returns the existing request for the same key (migration :1482–1489).
  - The executor pre-checks by key (executors.ts:813–815).
  - The key is `stepKey` = `${enrollment.id}:${node_id}:${visit_no}`. Enrollment ids are global identities and the lookup is client-scoped (scopedDb, and `q.client_id = p_client_id`), so the key cannot collide across clients or across visits.
  - The "tick retries an email that never went" claim holds. signing_due_reminders picks an un-emailed signer 15 minutes after its `sent` event, whatever `remind_every_days` is, and remindSigner issues a fresh link.
  - The 22023 refusals now map to coded words: SIGNER_TWICE, DEAL_NOT_CONTACTS, SIGNER_INVALID, MISSING_VALUE.
  - The executor's SIGNING_ALREADY_SENT branch has no test of its own; see N1.
- **M4 Canvas shows more than the signed copy: ADDRESSED.** pdf-pages.tsx renders with `annotationMode: AnnotationMode.DISABLE`.
- **M5 pagePoint box differs from pdf.js: ADDRESSED.** `shownBox` (pdf.ts) normalises the corners, intersects the CropBox with the MediaBox and falls back to the MediaBox, as pdf.js does. A unit test covers a CropBox larger than the MediaBox.
- **M6 Small field boxes below the 2.5.8 target size: ADDRESSED.** The editor has a "Placed fields" list of buttons ("Choose …", `min-h-6`, `aria-pressed`) that wrap at 375 px (the overflow fix).
- **M7 Exclusions pre-ticked on edit: ADDRESSED.** The tick is never pre-ticked (signing-field-editor.tsx:331).
- **M8 Template hash and page count not checked at send: ADDRESSED.**
  - stampSigned throws `FIELD_PAGE` instead of skipping a field. The route answers "FIELDS" (409) and removes the drawing.
  - sendFromTemplate re-reads the template's file and refuses a hash mismatch (actions/signing.ts:718–726). That needs signing_document_key to admit a live template's document (migration :1639); see the observation below.
- **M9 Audit volume on template save:** deferred by the controller.

Recreated functions:
- No overloads. `pg_proc` shows exactly one each of signing_create, signing_create_from_template, signing_send_from_template, signing_complete, signing_start, signing_put_fields and signing_document_key, plus the new signing_prefill_value.
- Grants are correct:
  - signing_create and signing_create_from_template: authenticated.
  - signing_send_from_template, signing_complete and signing_document_key: service_role only.
  - private helpers: postgres only.
- Bodies diffed against the newest:
  - signing_complete against 20261013203551: only the new arguments, the check and the coalesces.
  - signing_start against 20261013203551: only `p_prefill` removed and `engine_key` added.
  - signing_document_key against 20261013200806: one added `or exists (… signing_templates …)`.
  - signing_put_fields, signing_create, signing_create_from_template and signing_send_from_template: the 203551 bodies minus prefill.

### New Breakage in the Fix Diff

No Critical or Important issues.

- **N1 (Minor) A repeat that reaches the database's early return can email a link that does not work.**
  - Where: executors.ts:813–845, migration :1486–1489.
  - What: when the executor's pre-check misses but signing_send_from_template finds the step's request (two executors racing one step after a lease takeover), the function returns the existing id. The executor then sets `sent`, rewrites the reminders and emails the token it just made. That token's hash was never stored; the stored hash is the first attempt's. The signer gets a dead link next to the first attempt's working one.
  - How likely: rare, since only a concurrent duplicate gets here; a sequential retry stops at the pre-check.
  - The SIGNING_ALREADY_SENT pre-check has no test of its own. The database side has pgTAP coverage ("a repeat of the same step returns the request it already made … nor changes its link").
  - Fix:
    - Have the function tell a repeat apart (for example return the id and a `repeated` flag, or raise a distinct code), and have the executor return SIGNING_ALREADY_SENT on it without emailing.
    - Add one integration or unit test that runs the step twice with the same key and asserts one request and one email.
- **N2 (Minor) Astral initials can block signing.**
  - Where: fields.ts `initialsOf` (`.slice(0, 5)` on UTF-16 units) and the route's `name.slice(0, 1)` fallback.
  - What: a name whose fifth initial is an astral character (for example a mathematical letter or an emoji starting a word) is cut mid-surrogate. A lone surrogate in the JSON is refused by Postgres, so that signer gets "Something went wrong" on every try.
  - Fix: `Array.from(...).slice(0, 5).join("")` in both places.
- **N3 (Minor) A test failure was not identified.**
  - What: the first signing e2e run had 2 failures. The 375 px overflow is explained and fixed; the other failure was not identified. Two clean reruns of the signing specs reduce but do not remove the doubt.
  - The decision not to re-run the whole e2e suite is defensible: no shared helper changed in this round.
  - I could not judge the unidentified failure further without its output.

### Out-of-Scope Observations

- **signing_document_key is wider.** It now admits any live template's document to any member who reaches the client (`v_on_request` includes templates; the actor is still checked as a member of the client). The bytes stay on the server: sendForSignature's later signing_create C2 check refuses. The pattern matches the existing "on a request" rule, so it is not a leak. But a staff member's failed one-off send logs a `download` in vault_access_log for a document they may not open. Acceptable; note it for the vault access report wording.
- **The signer sees characters the record prints as "?".** The signer sees the exact characters, while the stamp and the certificate print "?" for anything outside Windows-1252 (the pre-existing `winAnsi` ponytail from 84a). The table keeps them exact. This is a Unicode-font follow-up, not this task.
- **The initials preview announces every keystroke.** `InitialsPreview` is `aria-live="polite"` and updates on each key, which can be chatty for screen-reader users. Consider announcing only on blur.

### Verdict

**Fix round quality:** Approved

**Reasoning:** All twelve ruled-in findings (I1–I4, M1–M8) are addressed with file-level evidence. Values from the record are now read and masked only by the database, match formatMoney exactly, and cannot be steered by members. Signers see exactly the stored values that are stamped, and the certificate prints them whole and attributed correctly. Recreated functions are single-signature, from the newest bodies, with their grants restated. The remaining items are Minor: N1 (rare dead link on a concurrent repeat, and no executor test), N2 (astral initials) and N3 (one unexplained, unreproduced e2e failure).
