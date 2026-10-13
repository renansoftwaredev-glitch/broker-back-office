# E-sign plan amendment (EN122, EN148–EN151), 2026-10-13

Docs-only amendment to `docs/superpowers/plans/2026-10-09-automation-engine.md`. Applies `esign-plan-review.md` (C1–C3, I1–I30, M1–M18). The briefs `task-84a/84b/85a/85b-brief.md` replace `task-84-brief.md` and `task-85-brief.md` (EN151).

## Tasks

### Task 84a: Documents & Contracts — signing core
Tables, service and user definers, the vault class `contract`, the PDF helpers (`textToPdf`, `checkPdf`, `stampSigned` built flat), the `/s/` random-token link (EN148) with copy mode, the public routes and the signer page (one-post signing without JavaScript).
Tests: pgTAP, unit, integration, and a signer e2e on a seeded request. Commit: `feat(signing): signing core: consent and sign by link, signed PDF with a certificate`.

### Task 84b: Documents & Contracts — staff side
Documents tab and sidebar link, the send form on deal and contact, the request page, the staff download through `vault_open` (EN149), the `document.*` triggers, reminders in the tick, `agency_contract_signed` installed Off, the delete-dialog line, audit labels.
No migration; the full staff e2e. Commit: `feat(signing): Documents tab, send for signature from a deal or contact, reminders and the document triggers`.

### Task 85a: Documents & Contracts — several signers in order, decline, void, in-person
Up to 10 signers signing one at a time (member countersigners included), each signer's name, method, time and drawn PNG kept for the final stamp, decline, void, paper for everyone, in-person signing with a recorded host.
`signing_create`/`signing_complete` dropped and re-created (no overloads); disclosure v2. Commit: `feat(signing): several signers in order, decline, void and in-person signing`.

### Task 85b: Documents & Contracts — fields on any PDF, templates and the Send for signature step
`signing_fields` and `signing_templates`, the keyboard-accessible field editor on `pdfjs-dist@6.3.289` (canvas only), prefill keys resolved in TS, rotation- and CropBox-aware stamping.
The workflow action `signing.send` through the service-role `signing_send_from_template` (review C2). Commit: `feat(signing): fields on any PDF, templates and the Send for signature step`.

## Build order

After calls (Task 83): **84a → 84b → 85a → 85b**, then payments (Task 24) and the rest of the order unchanged.

## Dropped tasks

- Task 52 (BoldSign e-signature): dropped (Ruling EN122, own e-sign).
- Task 64 (DocuSign and Dropbox Sign as e-sign provider options): dropped (Ruling EN150); Task 84b removes the `esign_provider` need.

## ROADMAP row 4d (add after row 4c in `docs/product/ROADMAP.md`)

| 4d | Documents & Contracts, later (automation plan, EN122 amendment): signing in parallel; a "Sign" button on proposals; payment inside the contract (Task 24's "Collect a deposit when signed" template); a Unicode font for names outside Windows-1252; a signer code by text, if the lawyer asks for it (lawyer line 5) | Later (ruled 2026-10-13) |

## Lawyer packet: e-sign lines (one question, EN122)

1. Do ESIGN/UETA (and NY ESRA) cover our clients' typical documents in every state they serve, and which types must they never send (beyond rows 14, 14b and 18)? (84a)
2. Does per-document consent with disclosure v1 and an on-page PDF view "reasonably demonstrate" access (§7001(c)(1)(C)(ii)), and the record of whether the PDF was opened? (84a)
3. Is an emailed download link (90 days [A]) plus an immediate download enough for §7001(e), or must the PDF be attached? (84a)
4. How long must signed contracts be kept, and may an owner dispose of one (now: kept until the client is deleted, with no dispose path; a client delete removes them after 30 days unless on legal hold)? (84a)
5. Is an email link alone enough attribution (UETA §9) for high-value contracts, or is a code by text needed? (84a)
6. May a funding client send contracts to its customers this way, and must F's `e_records` authorization be in force first? (84a)
7. May a business charge for paper copies (we say free)? (84a)
8. Which of our clients' documents need a notary or witness? (84a, review I29)
9. Is in-person signing on the business's device, with the member recorded as host, enough attribution (UETA §9) and consent for the signer? (85a)
10. May a business countersign through a workflow step that sends on its behalf, or must a person press Sign each time (today a person always signs; the step only sends)? (85b)
