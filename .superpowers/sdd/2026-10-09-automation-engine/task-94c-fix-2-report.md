# Task 94c fix round 2 report

**Status: DONE**

Lane 2, branch `feat/lane2c`, on 52624b75. Not pushed. This round adds no migration and no database change.

| Commit | Subject |
|---|---|
| c391bb0a | fix(engine): a partner's agreement goes from the template the database uses (no-commission when No) with that file checked, and staff can send a new one after a change of person or a switch to commission (Task 94c fix round 2: R1, R2) |

## R1: the template the database uses

**What changed**
- New pure helper `neededTemplate(kind, earnsCommission, program)` in `src/lib/partners/documents.ts`. It picks the template the same way `partner_document_send` does:
  - the W-9 template for a W-9;
  - for the agreement, the template with commission when the partner earns commission, else the one without.
- `sendPartnerDocument` (`src/lib/actions/signing.ts`) now reads the partner's `earns_commission` and the program's three template ids, then picks the template with `neededTemplate`.
  - On that template it runs the file integrity check (`checkTemplateFile`, the M8 hash check) and takes the link days.
  - A W-9 for a partner who earns no commission is refused with PD009 before any file is read.

**Proof (integration, `partner-documents.test.ts`)**
- Setup: the program has only "Partner agreement (no commission)" chosen, and a new partner, Meridian, is on No.
- First, the no-commission template's stored hash is broken. The send then refuses with the template-changed message, which shows that this template's own file is the one checked.
- With the hash put back, the agreement sends, and the request's `template_id` is the no-commission template.
- Seen failing first: before the fix, the action refused with PD003 ("Choose the templates…").

## R2: send a new one after a change of person, or after a switch to commission

**What changed**
- New pure helper `canSendAgain(request, neededTemplate, currentEmail)`. It allows a new send when:
  - nothing was sent yet;
  - the last one closed unsigned (declined, voided, expired, paper asked);
  - the request's signer email differs from the current sign-in email (signed or still open);
  - the signed one was made from a template other than the one now needed (signed without commission, partner now on Yes).
- An open request to the same person still waits. The database refuses a second open one (PD004), and Send again lives on the request page.
- The staff card uses `canSendAgain`, shows "Send a new one", and reads each request's `template_id` and signer email.

**Proof**
- Unit (`documents.test.ts`, 2 new tests): every case above, including both review cases.
  - (a) Dana → Sam, signed or open: may send.
  - (b) Signed without commission, then switched to Yes: may send.
  - Also: an open one on the old template waits; a signed one on the right template is done.
  - Seen failing first: `neededTemplate` and `canSendAgain` did not exist.
- Integration:
  - (b) Meridian signs the no-commission agreement through `/s/`. It is then switched to Yes, and a new agreement sends from the template with commission.
  - (a) After `updatePartnerPerson` changes Lakeshore's person to Sam, the signed agreement sends again, and the new signer's email is Sam's.
  - The database already allowed both sends, as the reviewer noted. The pgTAP Dana → Sam case from fix round 1 still covers read, save and send.
- e2e (`partners.spec.ts`):
  - With both of Northgate's documents signed, there is no "Send a new one".
  - The owner then changes the sign-in person to ana@….
  - Both rows show "Send a new one", and the agreement row still reads "by marcus@…".
  - Pressing it sends to ana@…, and that row's button goes away.
  - Screenshot: `staff-partner-documents-new-person-1440.png`.

## Tests (exact counts, lane-2 stack)
| Gate | Result |
|---|---|
| `npm run test:db` | 105 files, 5217 tests, PASS |
| Unit (`npx vitest run`) | 206 files, 4995 tests, all passed (`documents.test.ts`: 11) |
| `npm run test:int` | 56 files, 534 tests, all passed (`partner-documents.test.ts`: 6) |
| typecheck, lint | clean |
| `npm run build` | compiled |
| `gen:types` | no diff |
| e2e `partners.spec.ts` | 4/4 (twice: once while building, once at the gate) |
| e2e signing (4 specs) | 18/18 |
| e2e `design.spec.ts` | 40/40 |
| impeccable detector | `[]` |
| `npm run demo:reset` | done at the end |

Unit and e2e were never run at the same time.

## Screenshots
`design/built/94c/` was refreshed from the final e2e run. New: `staff-partner-documents-new-person-1440.png`. The others were re-shot by the same run.

## Notes
- **Carry to Task 94d:** the payout gate must count only an agreement signed from the commission template, and a W-9 signed by the current person.
- **Carry to Task 94d (Minor 1):** after a change of person, the staff Taxpayer ID row still shows the former person's "On file" until the W-9 is sent again. The new screenshot shows it, next to "Signed … by marcus@…".
- **Carry to Task 92 (Minor 2):** an open request to a former person stays open.
- **Accepted (Minor 3):** the no-commission starter's signing page keeps the title "Partner agreement".
