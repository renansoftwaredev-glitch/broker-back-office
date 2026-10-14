# Task 93 re-review 1 (lane 2, fix base f7f1515, head fa21bbe; Ruling EN197)

### Finding Verdicts

- **I1 (alert and call-back task first): ADDRESSED.**
  - Where: packs/shared/workflows.json, `missed_call_text_back` nodes (diff l.16–52).
  - The step order is now `n_alert001` → `n_callbk01` → `n_sorry001` → `n_quiet001`, so a gate hold on the text no longer delays the alert or the task.
  - content.test.ts pins the order: `["0:internal_notice", "0:create_task", "0:send_sms", "0:wait"]`.
  - New integration test, connectors-twilio-voice.test.ts (diff l.347–356): a missed call in a 00–06 zone gives the alert and the task at once. No text goes out, and the run sits on `n_sorry001` with `QUIET_HOURS`.
- **I2 (text-only): ADDRESSED.**
  - `email_fallback` is removed from `n_sorry001` (workflows.json; diff l.49), and `on_fail: continue` is kept.
  - content.test.ts exempts `missed_call_text_back` by name, with the reason (diff l.488–489), and the count is back to `packs.length * 10`.
  - With no fallback, a blocked text goes on to the 20-minute wait. OPTED_OUT and DND go on, and the other blocks continue through `on_fail`. Nobody is emailed instead.
- **M1 (transactional revocation not overridden): ADDRESSED.**
  - Migration 20261014124901_missed_call_consent_transactional.sql adds the condition at l.67–69: skip when the latest `sms/transactional` consent is revoked.
  - A mechanical diff against 055346's body shows only those three added lines.
  - Grants are restated (l.80–81).
  - New pgTAP case in text_back.test.sql (diff l.243–253): transactional revoked, then a later marketing grant, gives no consent row. The plan count is 22.
- **M2 (STOP line always): ADDRESSED.**
  - The body is "Sorry we missed your call at {{business.name}}. How can we help? Reply STOP to opt out." (workflows.json, diff l.49).
  - `contentCheck` appends the line only when `/reply\s+stop/i` is missing (content.ts:65), so a first text is not doubled.
  - The business name is already in the text, so no prefix is added.
  - The integration test asserts the body ends with the line and holds exactly one "Reply STOP" (diff l.336–337).
  - The card's "(with how to stop texts)" (spec.ts:52) is now always true.
- **M3 (one text, before any wait): ADDRESSED.**
  - publish-check.ts:81–84 computes `replyId`: the first SMS step in walk order, and only if no `wait` node comes before it.
  - publish-check.ts:149–156: any other SMS step in a Missed-call-only workflow gets CALL_TRIGGER_SMS, with its own words.
  - Unit tests cover a second text, a text after a wait, and the control (text, then wait).
  - Two gaps, both Minor; see Out-of-Scope.
- **M4: carried to the lawyer packet (EN197), not reviewed here.**

### New Breakage in the Fix Diff

None found.

- **call_record:** re-created from its newest body (055346) with only the transactional check added. It is still `security definer`, `search_path = ''`, `revoke … from public, anon, authenticated` and `grant … to service_role`. The signature is unchanged, so no overload.
- **The publish rule cannot block other workflows.** The new branch sits inside `callTrigger && spec?.sends === "sms"`. A workflow with no call trigger never reaches it. A workflow with another call trigger was already refused before this fix. Only a Missed-call-only workflow's extra or after-a-wait texts are newly refused. The pack template passes: its one text comes before its wait, and content.test runs `publishErrors` on the packs.
- **Packs:** v5 and ai-agency v8 were edited in place. That is acceptable because they are unreleased; Release 1 shipped v4 and v7. `seed:packs` is still needed on staging.

### Out-of-Scope Observations

- **Minor, M3 gap 1:** `firstWait` counts only `type: "wait"`. An `approval` step (definition.ts:62) also waits, for a person, up to `timeout_hours`. So a text after an approval in a Missed-call-only workflow still passes as the reply, hours later. Suggest treating `approval` as a wait in publish-check.ts:83.
- **Minor, M3 gap 2:** a `go_to` back to an earlier step (allowed by GOTO_TARGET) can loop a run back over `n_sorry001` after the wait, sending the reply again. Suggest refusing a `go_to` in a Missed-call-only workflow whose target is at or before the reply step. Either gap can go to Task 92.

**Updated merge-risk table** (feat/automation-engine's newest migration is now 20261014121639_approvals.sql):

| Function Task 93 re-creates | Lane 2 migrations | Newest body on feat | What the merge must do |
|---|---|---|---|
| `private.health_check()` | 055341 | **20261014095729_authorize_net_webhook_health.sql** | Re-create from 095729 plus only R2-2's two lines (`v_alerted` instead of `v_new`; `returning h.id, h.alerted_at …; continue when v_alerted is not null`). Never lane 2's body. |
| `private.send_gate(...)` | 055344 | 20261013131014_calls.sql (no newer) | Lane 2's body is right; re-stamp. |
| `public.call_record(bigint, jsonb)` | 055344 → 055346 → **124901** (newest) | calls.sql (no newer) | Lane 2's 124901 body is the right final one. **Re-stamp all four Task 93 migrations together, in their order, after feat's newest:** 055341, 055344, 055346, then 124901. 124901 already sorts after 121639 today. If only the three 0553xx files are re-stamped (for example to 13xxxx), they land *after* 124901, 055346's body wins, and M1 is silently lost. |
| `public.number_calls_set(...)` | 055346 (new signature) | calls.sql (no newer) | Lane 2's body is right; re-stamp. |

- Bring only b64af57, 7857f00, 606691f, f7f1515 and fa21bbe. Lane 2's Task 89 commits and 054600–054604 are already on feat as 090200–090204.
- Small text conflicts as before: describe.ts, publish-check.ts (the Task 32 import), webhooks.ts comment, connections-panel.tsx, connections.ts and publish-check.test.ts. Regenerate database.types.ts.

### Verdict

**Approved.** I1, I2, M1, M2 and M3 are ADDRESSED, and the fix diff introduces no breakage. The two M3 gaps (approval as a wait, go_to looping back over the reply) are Minor and can go to Task 92. At the merge, re-create health_check from feat's 095729, and re-stamp all four Task 93 migrations together in order so 124901's call_record stays last.
