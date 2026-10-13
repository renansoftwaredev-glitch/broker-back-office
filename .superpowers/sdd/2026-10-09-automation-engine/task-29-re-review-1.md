### Finding Verdicts

- **I1: ADDRESSED.**
  - **The type and the EIN question are never reopened.** `a2p-checks.ts:532` (`NEVER_REOPENED` = has_ein, brand_type) and `:538` (`reopenFields(codes, step)`, which filters them out).
  - **Unknown or missing codes reopen only the rejected step's fields.** An unknown code now carries `fields: []` (`:520`), and the step's own `BRAND_FIELDS`/`CAMPAIGN_FIELDS` (`:524`/`:528`) are added only when there is no code or the code is unknown.
  - **The allowed set comes from the rejected step.** It is derived from the rejected step while that step is still marked done (`connections.ts:666-671`), not from the cleared code list. Once Fix and resubmit has run, `saveA2pForm` refuses every edit (`:774`), so the gap after the codes are cleared is closed.
  - **The accepted type is stored with the tick** (`:835`). A type changed around the form (a direct RLS write) resets the registration and gate 5 and asks for a new tick (`:805-809`).
  - **Tests:** campaign-only, unknown-code and type-changed integration tests, plus a unit test.
- **M2: ADDRESSED.**
  - **Every Twilio action is guarded.** `twilioAdmin` refuses packs in `twilioCard.hiddenForPacks` (`connections.ts:337-340`). I mapped every exported action at 8673d91: connectTwilio, checkTwilio, listTwilioNumbers, attachTwilioNumbers, findTwilioNumber, buyTwilioNumber, loadA2p, saveA2pForm, submitA2p, markA2pStepDone and setA2pStatusByHand all go through `twilioAdmin`. Only the generic `disconnectProvider` does not, and it is harmless here.
  - **SQL.** `a2p_status_set` keeps another provider's registration: `20261013071004_a2p_fixes.sql:36-40`.
  - **Tests:** pgTAP (GHL client unchanged) and the integration test for both packs.
- **M3: ADDRESSED.** `status_set_by` (FK set null, indexed) and `status_set_at` (`a2p_fixes.sql:15-19`), written at `connections.ts:942`. pgTAP shows members have no grant on the new columns. Integration test "traced".
- **M4: ADDRESSED.**
  - **Disconnect.** `private.twilio_disconnected` resets a live client through `a2p_status_set` (`a2p_fixes.sql:83-90`). A Deleted client, or one being cascade-deleted (whose row is invisible by then), is reset directly with no emit. Trash sets `deleted_at` without deleting connections, so no emit leaks from that path.
  - **Another-account Connect** goes through `setA2pStatus` (`connections.ts:423`).
  - **Tests:** pgTAP for the client and deal events; integration event counts 3 and 5.
- **M5: ADDRESSED.**
  - **The prefill is a placeholder.** The prefilled opt-in starts with a marked placeholder (`a2p-checks.ts:587`). `reviewA2p` blocks any field holding `[Describe …]` or `[Replace …]` (`:350-354`, `:561`); sample brackets such as `[first name]` are not caught.
  - **The reopen path cannot bypass it.** The resubmit review runs over the whole stored form, not only the reopened fields. A placeholder cannot reach a stored, ticked form, because the first Submit's review blocks it.
  - **Tests:** unit and e2e.
- **M6: ADDRESSED (tests only, as ruled).** The unit test "a direct lender's "loan offer" sample and a restaurant's wine or beer sample are refused…" pins 30942 and 30955 as blocking content_class problems with the reword words.
- **M7: ADDRESSED.** `brand_resubmissions` (`a2p_fixes.sql:18`) is incremented only on a brand resubmit (`connections.ts:825`), and the note appears from 3 (`:753`). Integration test "from the third brand resubmission…".

### New Breakage in the Fix Diff

None found. Checks:
- **`a2p_status_set` re-creation.** Copied from its newest body (20261013060609). The only change is the `sms_provider is distinct from 'twilio'` branch. `security definer`, `search_path=''` and owner postgres (`create or replace` keeps the owner) are unchanged. Revoking from public, anon, authenticated and service_role and granting to service_role are restated.
  - **Default.** `sms_provider` defaults to `'twilio'` and is not null (`send_gate.sql:94`), so an ordinary Twilio client still takes the insert/upsert branch.
- **`twilio_disconnected` re-creation.** Copied from its only earlier body (20261013022932); the revoke is restated, and the trigger binding is kept by `create or replace`.
- **Members cannot edit the stored accepted brand type.** No member grant exists on `fees_brand_type`, `status_set_by`, `status_set_at` or `brand_resubmissions`. pgTAP asserts that `column_privileges` returns 0, and the check constraint is tested.
- **Placeholder bypass.** Not possible (see M5).
- **EIN and representative details.** Nothing new is logged: there are no new `console` calls, and the new failures go through `dbFailure`/`fail`.
- **Gate 5's skip rule.** `setA2pStatus` no longer skips `not_started`. Its old callers keep the guard (`markA2pStepDone`, `setA2pStatusByHand`), and the new callers mean to send `not_started`.

### Out-of-Scope Observations

1. **The type check only runs on Submit.** The type-mismatch check (`connections.ts:805`) compares `form.brand_type` with `fees_brand_type`, and only inside `submitA2p`.
   - An owner who writes `form` or the `brand_type` column directly through RLS (allowed by the brief) and never presses Submit gets a step guide that follows the new form type.
   - `a2pStatus`/`brandApproved` read the `brand_type` column, which can differ from `form.brand_type`. That would skip the sole-proprietor identity requirement.
   - Only the owner's own direct API writes reach either case; the UI cannot. Low risk, given EN123 already lets the owner declare a status by hand.
   - For a later pass: derive the status and the guide from `fees_brand_type` once it is set.
2. **One `twilio_disconnected` path is untested.** No pgTAP covers the Deleted or cascade branch. The code is simple, so this is a gap in tests, not a defect.
3. **M1 is still open, as ruled.** The `A2P_SITE_BASE_URL`/`TWILIO_BASE_URL` production guard is a polish-pass carry.

⚠️ Not verified: the report's suite counts, and the claim that the `engine.test.ts` split failure is flaky and unrelated. Per instruction, I re-ran nothing.

### Verdict

**Approved.** I1 and M2–M7 are addressed, each with tests. The re-created functions start from their newest bodies with grants restated, and the fix diff introduces no new breakage.
