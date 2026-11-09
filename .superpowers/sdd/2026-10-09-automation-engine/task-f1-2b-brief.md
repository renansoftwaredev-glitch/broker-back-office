# Task F1-2b: stips, approved messages, offer figures (LANE 1; M; review: fresh reviewer; re-review: yes)

**Why now (spec §23).** Lane 1's next task after F1-2c. It gives the desk its stip engine (what is missing, per lender and per
phase), the person-approved system messages that reach the client, and the offer figures as the lender states them. F1-6b (the
deal page's Missing band, Send dialog and offer cards) and F1-10 (the portal's offer cards) draw on it. Start after Merge F1-2c,
from the feat that holds it.

**Read first:**
- the funding spec `LEDGER\funding-f1-spec.md` revision 1.7: §14 (the stip engine: §14.1 catalogue, §14.2 per-lender items and
  conditions to fund, §14.3 what is missing, §14.4 the portal's first requests, with C421), §15 (system messages after a person
  approves: §15.1 to §15.5, FN003 and the two system emails' exception, D23), §17.6 R5 (the offer figures), §18 and §18.2's F1-2b part,
  §18.4 (codes), §19, §20, §21's F1-2b lines, §23's F1-2b row and the lane file table; the revision notes' R4 and I15, I16 lines;
- as built: `src/lib/connectors/client-messages.ts` (F1-2a's system-email send path: token row, `{link}` filled at send, email only,
  footer, the gate), `src/lib/funding/client-messages.ts` and `templates.ts`, `src/lib/actions/client-messages.ts`, `offers.ts`,
  `links.ts`, `src/lib/funding/offers.ts`, `missing.ts` if it exists, the F1-2a, F1-2d and F1-2e migrations and their fix migrations
  (`client_messages`, `submission_stips`, `lender_criteria`, `offers`, `private.funding_item_keys()`), `src/lib/funding/money.ts`
  (the lender agreement's commission rule);
- memories: funding-offer-policy (offers only to businesses, never by text), funding-no-state-rules (no state rules, warnings or
  disclosure gate), three-goals (no promised results), deliver-what-we-promise;
- skills: `supabase`, `supabase-postgres-best-practices`, `security-review`, `test-driven-development`.

**The bar:**
- (a) Migration `funding_f1_stips` (one, from `npx supabase migration new`, sorting after feat's newest) with exactly §18.2's F1-2b
  part: `lender_criteria.required_items`, `submission_stips.item_key` and `phase`, the `client_messages` columns, `skipped` status and
  the `{link}` check (FN003, I16), `client_message_approve` (refuses the two system templates) and `client_message_cancel`, the claim
  function's `link_id` and `item_keys`, and the offer figure columns with their bounds and the published-offer edit rule (M9). Any
  function re-created starts from its newest body (F1-2a's fix migrations, F1-2d, F1-2e, F1-2c).
- (b) `missing.ts`: what is missing for a file per §14.3 (the lender's required items, the phase, received or accepted items out),
  pure and unit tested.
- (c) The send path (`src/lib/connectors/client-messages.ts`) extended to person-approved messages: email for link templates, the
  template key on sends, token rows, the footer, reminders and their received-or-accepted skip read at send (I15); `values` keeps only
  staff-typed values, system values filled at send. Never a one-time-link task (§15.3). Who may approve: §15.4.
- (d) `templates.ts` gains `application_ready`; `src/lib/actions/client-messages.ts`, `offers.ts` (phase, item, ask through approval;
  the offer figures) and `links.ts` (item keys) as §23's row says.
- (e) `src/lib/funding/offers.ts`: cost per $1 (total cost ÷ amount, labelled computed), the commission estimate from the lender
  agreement's rule (rate × offer amount when the basis is the funded amount; otherwise "not stated"), number over text ("as stated"
  under it when both are set).
- (f) C421: if a staff link can carry an `application` request, that link asks no separate `e_records` box. Also fix the stale comment
  at `tests/unit/funding/offers.test.ts:540`.
- (g) C439 (from F1-2c's re-review 2, R2-M1): one pgTAP case in `supabase/tests/funding_f1_hq.test.sql` for a future-dated deal with no
  stage change, stuck only by an overdue condition, showing `stuck.oldest`'s `nulls last` order, plus a killed mutant that drops
  `nulls last`. Test only; no change to the route unless the case shows a bug (then stop and hand back).
- (h) Security: every definer `search_path = ''`, explicit revoke and grant; RLS on anything new in the R8 form; a member without client
  access gets nothing; approval refused for the system templates and for members §15.4 does not name; money and commission figures
  only for the money grant; nothing secret in a URL or log; no text path for funding offers.

**Scope (lane 1 only):** the migration; `src/lib/database.types.ts` (only your migration's change); `missing.ts`; `templates.ts`;
`src/lib/connectors/client-messages.ts`; `src/lib/actions/client-messages.ts`, `offers.ts`, `links.ts`; `src/lib/funding/offers.ts`;
`CODE_MESSAGES` if a code is new; pgTAP, unit, integration. `tests/unit/funding/offers.test.ts:540` (comment only, C421) and
`supabase/tests/funding_f1_hq.test.sql` (C439) are lane 1's.

**Out of scope:** every screen and e2e (F1-6b and F1-10 draw them); the statement reader (F1-3b); any lane 2 file (if the work needs
one, stop and hand back).

**Tests:** pgTAP for every new column check, the approve and cancel definers (grants, refusals: no access, system templates, the wrong
member), the `{link}` check, the claim function's new fields; unit for `missing.ts`, the offer helpers and the send path's skip; an
integration file through the server path for approve, send and the reminder skip (the Resend mock, as `client-messages.spec.ts` reads
it). One mutant per rule, each killed; failing first with counts.

**Extras at dispatch:** branch: lane 1, local `feat/automation-engine` at the head the controller names; backup
`origin/feat/lane1-f1-2b`. Gate (EN501): your own files green; test:db for your files and every funding, money, lender and
client-message pgTAP file; the WHOLE unit suite once and the funding, money, lender and client-message integration files under the lock
(EN688: a game may be open; any failure rerun alone at once; passes alone = load flake, listed; fails alone = red, stop and hand back);
typecheck and lint clean (clear `.next` first); gen:types only your migration. Lock, never-rules, commits, report
(`task-f1-2b-report.md`, `task-f1-2b-package.diff`): exactly as in `LEDGER\task-f1-2d-brief.md`'s "Extras at dispatch".

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.

**Added after F1-5b's review (lane 1 reads the portal needs; lane 2 draws them in F1-10, which already waits for F1-2b):**
- **C440 (release condition: before feat goes to staging or main):** `link_portal_view`'s `signed` rows gain `stopped_at` (null while in
  force), by `authorization_in_force`'s rule, so a revoked permission can show as "Stopped on {date}" under What you signed. Today a
  revocation is a separate row and the view keeps every granted row, so a revoked permission looks the same as one in force. pgTAP:
  a granted then revoked permission carries its revoke date; one in force carries null.
- **C441:** the view gives the signed application's exact text version (the version the client signed, never the deal's current
  fields), so the application's card in What you signed can offer View like the others. If F1-2d's records cannot give it, stop and
  hand back with what they do hold.
- **C442:** a stip leaves the client's link when its submission ends (declined, withdrawn, or another lender funded), so the portal
  never asks for an item no lender is waiting for. F1-5b drops lender items on a funded file in lane 2 meanwhile.

**Named one-time exception (EN700, C443, test-only):** `tests/integration/payments-authorizenet.test.ts:142` asserts the logs never
match `\b1111\b` (a card's last four) and fails whenever the test's client gets `clientId` 1111, which appears in a logged code (seen in
Merge F1-2c's integration run). Change that test only, so no id can ever collide (a last four that no id the run can reach takes, or a
match on the card digits only in the card's own context); never a looser check that would let a real card number through. Its own commit.
