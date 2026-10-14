# Task 94c review: partner portal, agreement and W-9

Reviewer, 2026-10-14. Lane 2, `feat/lane2c`, commits 7929cddf, cdb033c4, b03dd1ec on 5007352f. Read-only: the brief, the report (Concerns 1–8,
deviations 1–8), `task-94c-package.diff`, review §6 "94c", spec §10, EN181/EN182/EN207/EN210/EN211, the mocks and `design/built/94c/`, plus the
newest bodies of `vault_value_set`, `vault_open`, `signing_create_from_template`, `signing_issue_token`, the 94a/94b partner session queries and
the `engine_contact_created` trigger in the lane-2 checkout. Skills: security-review, impeccable (critique only). No tests were run by me.

## Verdict: Changes needed

The vault path is right: the TIN is sealed in the server action under `valueContext(client, contact, kind)` with a fresh data key, the same
code path as `saveVaultValue`; `partner_tin_save` writes the same three rows as `vault_value_set`; only kind and last 4 are stored openly;
audit holds `{"kind": ...}` only; no event, message, timeline, URL, error text or React prop carries a digit. The fix round is needed for
EN211 (already ruled) and for the two Important findings below.

## Checks

| # | Check | Result |
|---|---|---|
| 1 | TIN never leaves the vault | Pass. Sealed in `src/lib/partners/document-actions.ts:38-39` before the RPC; the RPC gets ciphertext, wrapped key and last 4. Errors log `error.code` only; a refused number is not returned (`TinState` has no value field) and the input remounts. Redirect is `?saved=1`. Audit `{"kind"}` only. pgTAP checks audit, engine events, activities, notifications and messages for the last 4 and the sealed bytes. Page props: `TinForm` gets the action, CSRF and program name; `partnerDocuments` ids stay on the server. Staff see `•••• 6789`; Reveal is the existing `VaultOpenDialog` → `vault_open` (vault power, reason, MFA under 5 min, logged; pgTAP `upload,NO_ACCESS,STEP_UP,REASON,reveal`). |
| 2 | `partner_tin_save` | Pass, with I2 and Minor 3/4. Auth: the session hash joined through program code, partner user, partner (active), client (not deleted), the same join 94b uses; contact must equal the partner's; only after a W-9 was sent; only once (`on_file`). Origin + CSRF in the action (mutation-tested). Shape: 9 digits (`normalizeVaultValue`, same as the vault). Legal hold 55000 like `vault_value_set`. No rate limit (Minor 2). |
| 3 | RLS and definers | Pass. All four functions `security definer set search_path = ''`; `private.partner_document_state` is invoker, revoked from every role. Grants: staff functions to `authenticated` only (revoked from public, anon, service_role); portal functions to `service_role` only. No overloads (pgTAP counts). Staff functions start with `private.require_client_admin`; pgTAP: other agency's owner gets 42501, staff CR007, aal1 42501. Tables gain columns only; existing select-only policies hold. |
| 4 | `signing_create_from_template` and Sign | Pass, with I2. Called as is with (client, template, contact, null, expires, null, true) under the member's own JWT (its `require_client_access` and aal2 check run). Sign route: Origin, CSRF, session's own partner, `to_sign`, W-9 needs a TIN; `issueSigningLink` keeps the one-use hash pattern (token only in the Location header; `signing_issue_token` replaces the hash and refuses closed links). |
| 5 | No re-creation of send_gate, call_record, health_check, signing or vault functions | Pass (only the five new `partner_*` functions in the diff). |
| 6 | Committed migrations untouched | Pass (`git diff --name-status 5007352f b03dd1ec`: two added migrations, no modified one). |
| 7 | No amounts, fees, rates for partners | Pass. Documents page, home hint and starter texts contain none (e2e string check). |
| 8 | Design | Plain words, icon + word chips, labels and errors linked, focus moved on error, 44 px targets. Fails at 390 px (I1). |

## Findings

### Critical
None.

### Important

**I1. On a phone the Documents link is off screen, and on the Documents page the current link cannot be seen (Concern 8).**
`src/components/partners/portal-frame.tsx:80` (`overflow-x-auto` nav) with the fourth link added at :46. Screenshots `partner-documents-390.png`,
`partner-documents-done-390.png`: the bar ends at "My referrals"; nothing shows it scrolls. The mock (`mock-partner-documents-390.png`) has the
same gap, so the design never covered four links at 390.
Failure: Dana signs both documents on her phone. The home hint only shows while something is waiting, so the next time she wants to check her
W-9 or see that her taxpayer ID is on file she has no visible way to the page; and while on it, no link is marked as current.
Fix now: make the four links fit at 390 without scrolling (short labels below `sm`, e.g. "Home", "Refer", "Referrals", "Documents", or a
four-column icon-over-word bar), keep `aria-current`; re-shoot the 390 screenshots of every portal page.

**I2. After the sign-in email changes, the new person signs and gives a taxpayer ID as the old contact (Concern 4).**
`supabase/migrations/20261014212145_partner_documents_codes.sql:68` (`v_contact := v_partner.contact_id`, never re-checked);
`20261014210405_partner_documents.sql:146` (state matched by contact only) and `:203` (TIN saved onto the stored contact);
`src/app/(public)/partners/[code]/documents/[kind]/sign/route.ts:25`; staff card `src/app/(app)/clients/[clientId]/funding/partners/[partnerId]/page.tsx:119`.
Failure: Lakeshore's Dana leaves; staff change the partner's person to Sam (`partner_user_update` ends Dana's sessions). Sam signs in, sees the
W-9 "Ready to sign", saves his SSN onto Dana's contact and presses "Sign the W-9": the portal issues Dana's signer link to Sam, and the signed
certificate names Dana and dana@… for a signature Sam made after proving only sam@…. The e-sign's identity evidence is wrong and the 1099 pairs
Sam's SSN with Dana's name. The staff card meanwhile says "Sent … to sam@…", which it was not.
Fix now: (a) `partner_documents_read` reports a document as the partner's only when the request's signer email equals the session user's email
(else `closed`, "ask … to send a new one"), and `tin` likewise only when the partner contact's `email_key` equals it; (b) `partner_tin_save`
returns `none` when the contact's `email_key` differs from the session user's email; (c) `partner_document_send` re-resolves the contact
(find by the current email or make) when the stored contact's `email_key` differs from the partner user's email; (d) the staff card names the
signer's email from the request, not the current sign-in email. pgTAP: change the email, then read, sign and save are refused and a new send
goes to the new contact. All in the same new migration as EN211 (functions from their newest bodies, grants restated, no overloads).

### Minor

1. **"Typed by the partner in their portal" can be false; "On file" may be a number the partner never gave.** `page.tsx:157`;
   `20261014210405_partner_documents.sql:162`. Failure: a past funding client becomes a partner; their contact (found by email) already holds
   the SSN from the funding application. The portal says "On file (SSN)", the partner cannot give the EIN they want paid under, the staff card
   says the partner typed it, and the W-9 they sign certifies "the number I entered in the partner portal" (`src/lib/partners/documents.ts:47`).
   Fix now: staff card wording "On file" without a source. Carry → Task 92: record which value the partner gave (e.g. `partners.tin_value_id`)
   so the partner can give a different kind. Lawyer packet: the certification's wording when the TIN was given elsewhere.
2. **No throttle on the Sign route or the TIN action.** Each POST to `/documents/<kind>/sign` writes a new token hash. Failure: a scripted
   signed-in session posts thousands of times and churns the signer row. Bounded by a valid session and CSRF; the TIN saves once. Carry → Task 92
   (reuse the sign-in tries table pattern, per session).
3. **SSN shape is 9 digits only** (`src/lib/vault/files.ts:154`, shared with the vault). Failure: a partner types an ITIN (9xx) or
   000-00-0000 as an SSN and it is stored as a valid SSN for 1099 reporting. Carry → Task 92 for both vault and portal (refuse area 000, 666,
   900–999, group 00, serial 0000 for SSN; ITIN stays a lawyer-packet question).
4. **A TIN can be saved after the W-9 was declined or voided.** `20261014210405_partner_documents.sql:203` checks only that a W-9 was sent; the
   page hides the form but a direct POST works. Failure: harmless extra save, once. Carry → Task 92 (refuse unless the W-9 is `to_sign`).
5. **"Add the starter documents" twice makes two more templates each time; not atomic.** `src/lib/actions/signing.ts:530`. Failure: a double
   press leaves four "(starter)" templates; a failure on the W-9 leaves an orphan agreement template. Carry → Task 92.
6. **The partner's new contact fires `contact.created`** (`engine_contact_created`; insert at `..._codes.sql:76`). Failure: a client's "New
   contact" workflow treats the partner as a lead (task, owner assignment, any non-marketing step). Carry → Task 92 (document that workflows
   can exclude tag `partner`, or skip the event for source "Partner").
7. **`message("PT001")`** at `src/lib/actions/signing.ts:527`. Fix now with EN211: point it at the renamed code.
8. **Staff rows lost the mock's state chip** (icon + word) and use "Open the agreement" for "Open the request". Text still says the state;
   accept.

## Rulings on Concerns 3–8

| Concern | Ruling |
|---|---|
| 3 Portal upload logged as "Client link" | Carry → Task 92 (the log needs a source to say "Partner portal"; facts are right: no team member did it). |
| 4 Sign-in email change keeps the old contact | **Fix now** as I2. |
| 5 No countersignature | Accept; lawyer packet (already listed). |
| 6 No platform sender (EN207) | Accept; as ruled in EN207, until the Trifecta sender exists. |
| 7 Dev-only hydration note on the TIN form | Accept (dev only, same as 94b). |
| 8 Documents link off screen at 390 | **Fix now** as I1. |

## Rulings on the deviations

| Deviation | Ruling |
|---|---|
| 1 PD codes | Accept (EN211 extends it to 94a/94b). |
| 2 "Sign" issues a fresh link; under a day left gets a day | Accept (only hashes are stored; EN152). Gated by I2's email check. |
| 3 W-9 waits for the TIN | Accept. |
| 4 TIN once by the partner, after the W-9 is sent | Accept (Minor 1 and 4 carried). |
| 5 Staff actions owners and admins only | Accept. |
| 6 Contact made at first send | Accept (Minor 6 carried; I2 re-resolves it on email change). |
| 7 Own collapsible on Partners | Accept. |
| 8 No Documents column on the Partners list | Accept; carry → Task 94d (payouts need "agreement and W-9 on file" at a glance). |

## Fix-round list

1. EN211 (Concern 1): re-create `partner_program_save`, `partner_add`, `partner_user_update`, `partner_link_issue`, `partner_referral_submit`
   from their newest bodies with non-PT codes (grants restated, no overloads), CODE_MESSAGES, a pgTAP/integration check that every partner
   refusal answers 4xx fast, and a repo grep for `PT` + digits (today: only the four partner migrations). Include Minor 7.
2. I2: email-bound documents and TIN (read, sign, save, send) plus the staff card's signer email; pgTAP for the email-change case.
3. I1: four portal links that fit at 390 px with the current one visible; re-shoot the 390 screenshots.
4. Minor 1 (wording only): staff card says "On file", not "Typed by the partner in their portal".

Carry → Task 92: Concern 3; Minors 1 (source tracking), 2, 3, 4, 5, 6. Carry → Task 94d: deviation 8. Lawyer packet: Minor 1's certification
wording. Concern 2 is resolved at the lane-2 merge (EN211).
