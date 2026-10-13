### Finding Verdicts

The diff file task-28b-fix1-3963803..40e1bf4.diff (1724 lines) was read in full. Outside it, I made four focused checks:
- each re-created body against its newest predecessor (awk extract and diff);
- the `private.sms_suppressions` definition;
- whether `params.parse` runs before `buildEffect`;
- that CR037 is unused elsewhere on this branch and on main.

No suites were re-run.

- **I1 (EN129): ADDRESSED.**
  - `src/app/(public)/u/[token]/route.ts`: the `contact_dnd_auto` call is gone. The comment at :12-13 now says the link turns no switch on, and the POST records only the revoked email marketing consent.
  - `supabase/migrations/20261013053455_contact_dnd_fixes.sql`:
    - :18-21 deletes the `unsubscribe_link` rows and tightens the source check to five sources.
    - :99 `contact_dnd_auto` accepts `ghl`/`workflow` only, and pgTAP asserts 22023 for the link.
    - The `engine_effect` `dnd_removed` list drops the link.
  - Card:
    - `src/lib/contacts/dnd.ts:10` `OPT_OUT_SOURCES` drops it.
    - :75 `emailUnsubscribed` gives "Unsubscribed from marketing email on <date>" from the consent in force.
    - Rendered as a note under Email, not a switch state (`page.tsx:208`, `contact-dnd.tsx` `notes()`).
  - Tests:
    - The Gmail one-click test is back to `OPTED_OUT` with no row.
    - The integration test proves the link makes no row, revokes the marketing consent, and a transactional email still sends.
- **I2: ADDRESSED.**
  - `src/lib/automation/catalog.ts:237` is `.default(true)`, and the field is `checked: true` (:247).
  - `src/components/step-card.tsx:407` shows the tick while the value is undefined, which matches what the run does: `step.ts:578` parses params, so the default reaches `buildEffect`.
  - Other one-tick checkboxes are unchanged (`field.checked` is undefined, so the box shows unticked as before).
- **M1: ADDRESSED.**
  - New `public.contact_texts_stopped` (fixes.sql:169-192) reads the unlifted suppression for the contact's own number within the contact's own client.
  - `page.tsx:78,94` feeds `textsNotes` (`dnd.ts:61`); `textsStillBlocked` and its consent read are gone.
  - Integration: a member's new consent keeps the note, and START ends it. `stopped_at` is re-dated when a lifted suppression becomes active again (fixes.sql:143; pgTAP-asserted).
- **M2: ADDRESSED.**
  - `contact_dnd_set` gains `p_confirmed default false`. Off with an `sms_stop`/`carrier_opt_out` row in the channels, unconfirmed, raises CR037 before anything is deleted (fixes.sql:72-76).
  - The old three-argument overload is dropped (:41), so no unguarded signature is left. pgTAP asserts one function of each name, and that both single-channel and all-channel calls are refused with nothing removed.
  - A direct RPC call without `p_confirmed` is refused the same way. Passing `true` is the member's explicit confirm, which is a UX guard; EN128 lets any member remove it.
  - `setDnd` maps CR037 to `"confirm"` (`actions/dnd.ts:21`). The card shows the question (`CONFIRM_ANY` when the page lacked a date) and re-calls with `confirmed=true` (`contact-dnd.tsx:36-42`).
  - The workflow path goes through `contact_dnd_auto`, which removes without a confirm, as EN128 allows. In effect it is always confirmed, and it is audited with the removed source.
- **EN130 (M3): ADDRESSED.**
  - `private.dnd_on` is now `on conflict ... do nothing` (fixes.sql:34), so neither a STOP, a 21610, a member, the import nor a workflow takes over a row.
  - `sms_opt_in` (unchanged, newest body 20261013045153) deletes only `sms_stop`/`carrier_opt_out` rows. pgTAP shows a member's texts switch is still `manual` after STOP and START.
  - The card adds "They texted STOP on <date>" from the suppression under a texts switch someone else set (`contact-dnd.tsx` `notes()`, `textsNotes().on`).

### New Breakage in the Fix Diff

None found. Checked:
- **Newest bodies, grants restated.** Diffs against their newest bodies show only the intended lines:
  - `dnd_on`: the conflict clause.
  - `contact_dnd_set`: the signature and the CR037 block.
  - `contact_dnd_auto`: the source test.
  - `sms_opt_out`: `stopped_at = now()`.
  - `engine_effect` (vs 20261013050848): the one `dnd_removed` line.

  Grants are restated as before: `dnd_on` and `engine_effect` revoked from all; `contact_dnd_set` (4-arg) authenticated; `contact_dnd_auto` service_role; `sms_opt_out` service_role. `send_gate` and `sms_opt_in` are not re-created and did not need to be.
- **`contact_texts_stopped`** is a postgres-owned definer with `search_path=''`.
  - It looks up the contact, then calls `require_client_access` (42501 "client not found" for a missing contact and for no access alike), then checks aal2.
  - It filters `s.client_id = v_client` and the contact's own phone hash, and returns only `(source, stopped_at)`, never the number or another client's data.
  - Execute is granted to authenticated only. pgTAP covers staff, carrier, aal1 and outsider.
  - The proxy and RLS already require aal2 for app pages, so the contact page's new call cannot newly fail for a signed-in member.
- **Hosted safety.**
  - The `unsubscribe_link` delete touches a table that exists only on this unmerged branch. Those rows were made only by the wrong behaviour, and the consent stays as the record.
  - The constraint drop uses Postgres's default name (`contact_dnd_source_check`).
  - `sms_suppressions.stopped_at` is added, back-filled from `created_at` (which exists: 20261011050735:128), then set to default `now()` and not null. The table is tiny, so the brief lock is negligible.
- **CR037** is unused elsewhere on this branch and on main. The funding branch is unchecked; the merge carry is already logged.
- **Card.** The confirm flow resets the optimistic state before asking. The notes are tied to each switch by `aria-describedby`.

### Out-of-Scope Observations

- `contact_dnd_set` checks for opt-out rows and then deletes in two statements. A STOP committed between them could insert a new `sms_stop` row that the delete then removes unconfirmed. The window is microseconds, and the audit names the source. If wanted later: delete `where p_confirmed or source not in (...)` and raise CR037 when an opt-out row remains.
- `src/lib/actions/dnd.ts:11`: the `confirmed` field's zod message says "Choose on or off". This is a nit and unreachable from the card.
- The implementer reports no failing run on record for the `/u/` integration expectations (they were edited after the route). The behaviour is pinned anyway: pgTAP's 22023 refusal of the link was RED first, and the old route would answer 500 against the new SQL.
- M4 (the GHL re-sync re-sets `ghl` switches) remains the Task 70 carry.

### Verdict

All five items (I1, I2, M1, M2, EN130) are ADDRESSED, with no new Critical or Important issues. Task 28b fix round 1 is clean.
