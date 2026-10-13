# Task 28b report: Do not disturb per contact and channel (EN127, EN128)

Status: DONE_WITH_CONCERNS (all built and green; concerns below are product calls and hand-offs).
Checkout `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch feat/automation-engine, BASE 2e4fd40 (controller's e0147c3 on top). Not pushed.
Staged by path only; nothing under .superpowers/, .claude/ or .env.local staged.

Commits:
- 4eee3d2 feat(db): Do not disturb per contact and channel, set by STOP, carrier opt-outs and the unsubscribe link, a block in the send gate
- e344a9a feat(contacts): Do not disturb per channel — set by STOP and unsubscribe, togglable by staff and workflows
- 3963803 test(e2e): Do not disturb on the contact page — one click per channel or all, a STOP's switch asks before it goes off

## Built, file by file

### SQL `supabase/migrations/20261013045153_contact_dnd.sql` (`npx supabase migration new contact_dnd`)
- `public.contact_dnd`: id, client_id (FK cascade), contact_id, channel (`sms|email|voice`), source (`manual|sms_stop|carrier_opt_out|unsubscribe_link|ghl|workflow`), set_by (auth.users, on delete set null, indexed), set_at, created_at, updated_at (+ set_updated_at trigger: schema.test requires it on every table), `unique (client_id, contact_id, channel)`, composite FK (client_id, contact_id) → contacts cascade. RLS on; members SELECT through `accessible_client_ids()`; no member insert/update/delete grant; service role full.
- Precedence (one helper, `private.dnd_on`): turning on keeps an opt-out's row as it is (a member, the import or a workflow turning on a STOP'd channel changes nothing); an opt-out (STOP, 21610, the link) takes over a row anyone else set, so the card says "They texted STOP" and START can take back what the STOP set.
- `public.contact_dnd_set(p_contact_id, p_channels text[], p_on boolean) returns void`: definer, `search_path=''`; 22023 for bad channels/on; contact not found → 42501; `require_client_access` (client_ids_of root) then aal2. On = source manual, set_by the member. Off removes ANY row, whatever its source (EN128). One audit row per row changed: `contact.dnd_on` (after `{channel, source}`) / `contact.dnd_off` (before `{channel, source}` = the source removed), actor the member. Execute: authenticated only.
- `public.contact_dnd_auto(p_client_id, p_contact_id, p_channels, p_on, p_source) returns jsonb` (service role only): on with `unsubscribe_link|ghl|workflow`, off with `workflow`; returns `[{channel, source}]` changed/removed. Workflow changes are audited (actor null); the link's and the import's are not (their consents are the record).
- `public.sms_opt_out` re-created from its newest body (20261013035149) + texts on for every contact of the client with that number (`sms_stop`, `carrier_opt_out`; `ghl_dnd` → `ghl`). `public.sms_opt_in` re-created from its newest body (20261013042540_sms_opt_in_fix) + deletes the `sms` rows whose source is `sms_stop`/`carrier_opt_out` for those contacts. Grants restated.
- `private.send_gate` re-created from its newest body (20261011050736_send_gate_fixes, copied by script; the diff is only the new block) with check 2b after the counsel hold: a DND row for the message's channel → block `DND`, fallback `email` for texts, `none` for email. Revoke restated. Consents and suppressions untouched by DND.

### SQL `supabase/migrations/20261013050848_contact_dnd_step.sql` (`npx supabase migration new contact_dnd_step`)
- `private.engine_effect` re-created from its newest body (20261011154034_engine_other_workflows; diff = a `v_dnd` variable, `dnd_set` in the needs-a-contact list, one new case). `dnd_set` calls `contact_dnd_auto(..., 'workflow')` and puts the first opt-out source it removed in the step's history detail (`dnd_removed`). Revoke restated.

### SQL tests
- `supabase/tests/contact_dnd.test.sql` (new, 55): table checks; RLS for staff/owner/outsider/other agency; members cannot insert/update/delete directly (42501); set on/off, idempotent on, bad channels, no MFA, other agency; audit rows; gate DND per channel (texts DND does not block email; email DND blocks marketing and transactional, fallback none; internal never meets the gate); STOP and 21610 turn texts on as theirs (a manual row taken over), another client untouched; a member turning all on keeps the STOP's source; START removes only the STOP's rows, never a person's; EN128: staff turn off a STOP's row, audit names `sms_stop`, suppression stays, gate then OPTED_OUT; contact_dnd_auto link/workflow/refusal and the workflow audit with no actor; definer/owner/search_path/grants; cascade on contact delete.
- `rls.test.sql`, `access.test.sql`: one contact_dnd fixture row per contact; rls verbs `contact_dnd` → SELECT. `schema.test.sql`: grant matrix row + description. Plans unchanged.

### TypeScript
- `src/lib/contacts/dnd.ts` (new, client-safe): channels and words (Texts, Email, Calls), `dndFrom` ("They texted STOP on …", "Their phone carrier reported they opted out on …", "They unsubscribed by email link on …", "Turned on by <email> on …" / "a former team member", "Turned on by a workflow on …", "From GoHighLevel import"), `dndSwitches`, `confirmOffWords` (EN128 sentence verbatim; several opt-outs listed by channel), `textsStillBlocked` (the amendment's sentence; a carrier variant).
- `src/lib/actions/dnd.ts` (new): `setDnd(contactId, channels, on)` → zod → `contact_dnd_set`; `dbFailure` words ("Could not change Do not disturb. Please try again.").
- `src/components/contact-dnd.tsx` (new): card with `<form method="post">`, native `<input type="checkbox" role="switch">` + `<label>` for All channels, Texts, Email, Calls; where-it-came-from text tied by aria-describedby; optimistic flip; `role="status"` outcome ("Do not disturb is on for texts."); `role="alert"` errors; the confirm step for opt-out rows is an inline group named by its sentence, focused when shown, "Yes, turn it off" / "Cancel", Escape cancels, focus returns to the switch; switches stay focusable while busy (no disabled fieldset).
- Contact page: reads `contact_dnd` with the other queries; team emails only when a row has set_by; "Do not disturb" section right after Consents.
- `/u/[token]` POST: after the consent, `contact_dnd_auto(email, on, unsubscribe_link)` (repeat changes nothing).
- GHL import: `SyncStore.turnOnDnd` → `contact_dnd_auto(…, 'ghl')` for the same channels `dnd` / `dndSettings.*.status=active` revoke (consents unchanged); fake store updated.
- Workflow action `contact.set_dnd` "Turn Do not disturb on or off": params `{channels: (sms|email|voice)[] 1–3 unique, on: boolean default false}`, internal delivery (effect `dnd_set`), builder fields (channel ticks with OPTION_WORDS Texts/Email/Calls; one tick "Turn Do not disturb on (untick to turn it off)"), describe "Turn Do not disturb on for all channels" / "…off for texts" / "…on for email and calls"; publish check needs a contact. Run log: "Done: <step> (it turned off the Do not disturb they set by texting stop)" etc. (`DND_REMOVED`).
- Gate words: `REASON_TEXT.DND` "Do not disturb is on for this channel". A DND block goes on like OPTED_OUT (no staff task) in step.ts and test-run.ts; a text with an email fallback still takes it.
- Audit labels `contact.dnd_on` "Turned Do not disturb on", `contact.dnd_off` "Turned Do not disturb off".

### Tests (TS)
- `tests/unit/actions/dnd.test.ts` (new, 12): action payload/refusals/error words; card words; switches; confirm sentence (one and several); texts-still-blocked sentence; card render (4 native switches with labels, post form, live region, STOP state, all-on state); step params and sentences; DND words, DND_REMOVED, audit labels, the done line.
- `tests/unit/sync/import-contacts.test.ts` (+3 assertions), `store-import.test.ts` (+1 test), `registry.test.ts` (label + 2 samples), `labels.test.ts` (2 codes).
- `tests/integration/contact-dnd.test.ts` (new, 5): STOP → texts on → queued text blocked DND, run goes on; staff turn email on from the action → email step blocked DND, audited, an unassigned staff refused; a member turns off a STOP's switch, audit names `sms_stop`, suppression stays, queued text blocked OPTED_OUT, START → the gate preview says send; the workflow step on/off with the opt-out named in history and audited with no actor; the link turns email on once, and the GHL import's switches keep the link's and STOP's sources.
- Updated: `connectors-twilio-inbound.test.ts` "STOP blocks a queued SMS" now expects `DND` (DND comes before the consent check) and the sms_stop row; `connectors-gmail.test.ts` one-click test expects `DND` for the next marketing email and the unsubscribe_link row.
- `tests/e2e/contact-dnd.spec.ts` (new, 2): one click per channel and All channels, where each came from, reload keeps it, axe; a STOP's switch on with its date, the question by keyboard (Space), focused, axe, Cancel returns focus, then Yes turns it off, the still-blocked sentence, the audit row.

## TDD evidence
- pgTAP RED: `contact_dnd.test.sql` → `relation "contact_dnd" does not exist` (0/50 ran). After the migration: one fixture bug of mine (column `a`), then 50 passed + 5 more counted (plan fixed to 55) with one assertion rewritten (proconfig comparison). GREEN 55/55. rls/schema/access then failed as expected (7, 12, 68 / 27, 29 / 5, 7, 10, 12) until fixtures/matrix and created_at/updated_at were added.
- Unit RED: `dnd.test.ts` failed to import (no module); after lib/action/card: 2 failed (catalog step missing, DND words) → GREEN 12/12. `import-contacts.test.ts` RED (store.turnOnDnd not a function, 10 failed) → GREEN.
- Full unit run then failed 5 (registry invariant "core non-sending actions are internal", samples, labels, describe guard on an upper-case word "STOP" in reason text). This made me move the step from an executor to an internal `engine_effect` effect (second migration) and the opt-out words out of REASON_TEXT into `DND_REMOVED`; then green.
- Order honesty: the integration file and the e2e spec were written after the implementation (both passed on their first complete run; the integration's one first failure was my call to send_gate_preview without its required args). The two updated integration tests failed on the new behaviour (OPTED_OUT → DND) before their expectations were changed.

## Counts (each once, after `npx supabase db reset && npm run seed:packs && npm run demo:seed`, all exit 0)
| Check | Result |
|---|---|
| `npm run test:db` | 69 files, 3897 tests, PASS |
| `npm test` | 165 files, 4369 passed |
| `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096) | 31 files, 284 passed |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npm run gen:types` | no diff (types committed in 4eee3d2; the step migration changes no signature) |
| `npm run build` | success |
| e2e: contact-dnd, clients-contacts, crm-flow, design, public-links, workflows (no shared helper or layout changed) | 94 passed |
| `npm run demo:reset` | exit 0 |

## Deviations (and why)
1. Unique key `(client_id, contact_id, channel)` instead of `(contact_id, channel)`: same rows (a contact has one client), covers the FKs, matches scopedDb's client-first conflict rule.
2. created_at / updated_at + trigger added (schema.test's rule for every public table); `set_at` keeps the brief's meaning.
3. The CR refusal is gone (EN128). A workflow's off removes opt-out rows too; its history detail `dnd_removed` names the first such source, shown on the done line.
4. The step is internal (engine_effect `dnd_set`), not an outside executor: the registry's invariant that core record changes are internal; it also works for demo clients and is atomic with the step.
5. An opt-out takes over a manual/ghl/workflow row (STOP over a member's switch): so START can remove it, and the card shows the STOP. Cost: a switch a person set before a STOP is gone after START.
6. DND is checked right after the counsel hold (gate 2b), before consents: after a STOP the queued text's reason is now `DND` (two existing integration tests updated). Texts fall back to email, email goes on with nothing; a DND block makes no staff task (like OPTED_OUT).
7. `contact_dnd_auto` returns jsonb (what changed) instead of void, for the run log.
8. No contact list filter: the list has no consent filter today (brief: only if one exists).
9. `setDnd` returns `data: true` (the submit hook reads null as failure).

## Concerns for later tasks / Renan
- The unsubscribe link turns email DND on (brief), which also blocks transactional email (appointment reminders) to that contact until a member turns it off; the link itself only revokes marketing. Product/lawyer call (EN128 risk note).
- `send_gate` still accepts only sms/email: Task 83 must pass `voice` for calls; the DND check is already by channel.
- A merge-contacts feature (none yet) must carry DND rows like consents.
- The builder's "on" tick defaults to off (unticked = turn it off); the step card's sentence shows which.
- Lawyer packet (EN128): staff/workflow override of opt-out switches; transactional email blocked after an email unsubscribe.
