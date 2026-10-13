1. **Spec Compliance:** ❌. The brief plus EN128 is met, but Ruling EN129 (a required fix, made after the build) is not: the /u/ unsubscribe link still turns on email DND, and the card does not show "Unsubscribed from marketing email on <date>" (I1). Everything else in the brief and the EN128 amendment is built.
   ⚠️ Could not verify (not re-run, per the dispatch): the reported counts (test:db 3897/69, unit 4369/165, int 284/31, e2e 94/94, build, gen:types with no diff); the axe results; that the contact list really has no consent filter (report deviation 8); whether the GHL import runs again on later syncs (M4).

   The diff file (task-28b-review-package.diff, 2571 lines) was read in passes: migrations, TypeScript, SQL tests, then integration, e2e and unit tests. Outside the diff I made four checks, one per named risk. (a) Each re-created body against its newest predecessor, using an awk extract and diff. (b) The original grants. (c) `getClientTeam` for staff, because of the contact page's second team read. (d) How `engine_effect` is reached.

2. **Strengths.**
   - **Re-created bodies verified exact.** `send_gate` matches 20261011050736_send_gate_fixes.sql apart from block 2b. `sms_opt_out` matches 20261013035149 apart from one `dnd_on` call. `sms_opt_in` matches 20261013042540_sms_opt_in_fix.sql (the newest) apart from one delete. `engine_effect` matches 20261011154034 apart from `v_dnd`, the needs-a-contact list and the `dnd_set` case. Every grant and revoke is restated exactly as in the originals: send_gate and engine_effect revoked from all; the opt-in and opt-out functions run by service_role only.
   - **DND is never a grant.** `contact_dnd_set`, `contact_dnd_auto` and `dnd_off` touch only `public.contact_dnd`. Consents and `private.sms_suppressions` are untouched, as EN128 requires. pgTAP and the integration test both prove that after a member turns off a STOP's switch the suppression stays and the gate still says OPTED_OUT until START.
   - **Definers are hardened.** Both are postgres-owned with `search_path=''` (pgTAP-asserted). `contact_dnd_set` looks the contact up as definer, then calls `require_client_access` (same 42501 "client not found" either way, so nothing leaks that a contact exists), then aal2. Execute grants are split: members get `_set`, service_role only gets `_auto`. Private helpers are revoked from all.
   - **The table is select-only for members.** A composite FK (client_id, contact_id) → contacts with cascade means a row can never point at another client's contact, and `contact_dnd_auto` cannot cross clients. RLS uses `= any(array(select private.accessible_client_ids()))`.
   - **Audit rows are clean.** One per row actually changed, with ids, channel and source only; turning on what is already on adds none. The `dnd_off` audit row names the source removed (EN128). Workflow changes are audited with a null actor.
   - **The card is well built.** Native checkboxes with `role="switch"` and labels; `method="post"`; a `role="status"` live region; `role="alert"` errors; switches stay focusable while busy. The EN128 confirm step is in plain words, focused when shown, Escape cancels, and focus returns to the switch. The amendment's still-blocked sentence is used verbatim.
   - **The workflow step as an internal `engine_effect`** (deviation 4) is the right call. It is atomic with the step, works for demo clients and matches the registry's invariant. The run log names the opt-out source removed.

3. **Issues**

   **Critical:** none.

   **Important**

   - **I1: the /u/ unsubscribe link turns on email DND (EN129 required fix: the diff does the opposite).**
     - Where:
       - `src/app/(public)/u/[token]/route.ts:143-145`: `contact_dnd_auto(email, on, 'unsubscribe_link')`.
       - The comment at :11-12.
       - `supabase/migrations/20261013045153_contact_dnd.sql:133`: `contact_dnd_auto` accepts `unsubscribe_link`.
     - Why: an email unsubscribe covers marketing email only. This change blocks appointment reminders and receipts (the email DND blocks transactional mail, fallback `none`), and it makes the gate report DND instead of the Task 21 OPTED_OUT record. The card also lacks EN129's line "Unsubscribed from marketing email on <date>".
     - Tests now pin the wrong behaviour:
       - `tests/integration/connectors-gmail.test.ts:246` and its `reason_code: "DND"`.
       - `tests/integration/contact-dnd.test.ts:174-210`.
       - `supabase/tests/contact_dnd.test.sql:160-168`.
     - Fix:
       - (a) Remove the RPC call and its comment from the /u/ POST. It keeps only the revoked email marketing consent.
       - (b) Add a new migration that re-creates `contact_dnd_auto` from its newest body (20261013045153). On-sources become `ghl` and `workflow` only. Restate the revoke and grant. Optionally tighten the table's source check, after deleting any `unsubscribe_link` rows.
       - (c) Drop `unsubscribe_link` from `OPT_OUT_SOURCES` and the `dndFrom` case (`src/lib/contacts/dnd.ts:9,22`), from `DND_REMOVED` (`src/lib/automation/describe.ts:16`), and from `engine_effect`'s `dnd_removed` list in the same new migration, or leave it as dead and say so.
       - (d) In the card, show "Unsubscribed from marketing email on <date>" from the consent in force: email/marketing, `revoked`, source `unsubscribe_link`. It is a note beside the Email switch, not a switch state.
       - (e) Tests:
         - Gmail one-click goes back to `OPTED_OUT` with no `contact_dnd` row.
         - Integration: the link makes no row, the consent is revoked, and a transactional email still sends.
         - The workflow-step test gets its opt-out row from `sms_opt_out` instead of the link.
         - pgTAP: `contact_dnd_auto(..., true, 'unsubscribe_link')` raises 22023.
         - Unit: the card's unsubscribed sentence.

   - **I2: the workflow step defaults to turning DND OFF.** `src/lib/automation/catalog.ts:237` has `on: z.boolean(...).default(false)`, and the builder field is labelled "Turn Do not disturb on (untick to turn it off)" at :243.
     - Why: one missed tick publishes a step that silently removes switches from every contact the workflow enrols. That includes STOP and carrier rows, with no confirm step (EN128 allows the removal, but not by default), plus members' and the GHL import's email and call switches. For a compliance switch the safe default is "on" (dispatch-common: safe defaults). The implementer flagged it as a concern.
     - Fix: `.default(true)`, with the field ticked by default (or an explicit On/Off choice with no default). Add a unit test that an empty `on` parses to `true`, and a describe test.

   **Minor**

   - **M1: the still-blocked sentence is read from consents, not from the suppression.** `src/lib/contacts/dnd.ts:55-60` (`textsStillBlocked(inForce)`, page.tsx:205).
     - (a) After START, a purpose that START does not restore (one never granted before the STOP) keeps `revoked/sms_stop` as its consent in force. The card then still says "They can text START…" after they did.
     - (b) If a member records a new SMS consent after a STOP, the sentence disappears while the suppression still blocks every text.
     - Fix: base it on whether an unlifted suppression exists for the contact's number (a small member-callable definer returning a boolean, access-checked). Or at least hide it once a later `sms_start` grant is in force.
   - **M2: the confirm step relies only on the page's data.** `src/components/contact-dnd.tsx:46-50` and `contact_dnd_set`.
     - Scenario: the page loads with a member-set texts switch, a STOP then takes it over (`dnd_on`'s takeover), and a click on "off" removes the STOP's row with no question.
     - The audit still names `sms_stop`, so the record is kept.
     - Fix: an optional `p_confirmed boolean`. Without it, the definer refuses (a new code) to remove an opt-out row, and the UI then asks.
   - **M3: a STOP takes over a member's texts switch, and START then deletes it** (deviation 5; `20261013045153_contact_dnd.sql:62-67` and the `sms_opt_in` delete).
     - A switch a member set for a reason of their own (for example a request made by phone) is gone after START, with no trace on the card.
     - This is a product call for Renan: keep it, or remember the prior source and `set_by` and restore the `manual` row on START.
   - **M4: the GHL import turns a `ghl` switch back on whenever it runs again.** `src/lib/sync/store.ts` `turnOnDnd` on every import of a DND contact, so a member's "off" is undone by the next sync if the import repeats. Carry to Task 70: set `ghl` rows only when GHL's DND changes.
   - **M5: process.** The integration and e2e tests were written after the code (the report says so). Both now cover the required behaviour, and the two changed integration expectations failed first. Noted, no action.
   - **Carry to Task 83:** `send_gate` still rejects `voice` (22023, so a GATE_ERROR hold). Calls must pass `voice` and widen the check. The DND block is already per channel.

4. **Assessment**

   **Task quality:** Needs fixes

   **Reasoning:** The core is sound and compliant: exact re-created bodies with grants restated, DND never touching consents or suppressions, hardened definers, and audits that name the removed source. However, the /u/ link must stop setting email DND and the card must show the marketing-unsubscribe line (EN129), and the workflow step must not default to removing switches.
