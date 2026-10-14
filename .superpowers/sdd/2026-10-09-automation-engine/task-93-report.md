# Task 93 report: lift the counsel holds (EN179), lane 2

Status: DONE_WITH_CONCERNS. Checkout `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch feat/lane2. Not pushed. Staged by path
only; nothing under .superpowers/, .claude/, supabase/config.toml, demo-safety.test.ts, docs/design/, docs/screenshots/ or scripts/walkthrough/.

## Step 0 (rebase)

- `git rebase --onto feat/automation-engine 330c040` (feat's committed head bce3356). Task 31's lane-2 commits (9f8002f, bef236d) and the
  old re-stamp (330c040) dropped as already applied. Task 89's eight commits replayed as: bfd903c, 1bb47c4, 1825a2e, 44f27d5, f33ef1c,
  341e532, 73d9ade, 00f297e.
- Conflicts: `src/app/api/hooks/stripe/connect/route.ts` resolved as asked (main lane's `apply(..., connection)` and
  `connectEffects(..., connection.status !== "connected")` kept, plus Task 89's two lines: the comment and `export const POST = watched("stripe", receive);`).
  A second conflict in `tests/unit/admin-client-guard.test.ts` (ALLOWED list): both entries kept (Task 38's messages.ts, Task 89's record.ts).
- Re-stamp commit **5272b54** `chore(lane2): rebase onto the engine branch; Task 89 migrations re-stamped` (`git mv`, content unchanged):
  033352 -> 20261014054600_release_safety, 035944 -> 054601_release_safety_fixes, 041833 -> 054602_release_safety_stripe_refusal,
  050613 -> 054603_release_safety_review_fixes, 052825 -> 054604_release_safety_review_fixes_2. feat's newest was 20261014051422. Checked:
  no function those five create is re-created by feat's later migrations (034156, 041844, 050227, 051422), so the new order changes no body.
- Gate on the step-0 tree: db reset + seed:packs + demo:seed; gen:types no diff (line endings only); test:db 4747/92 PASS; unit 4725/189;
  int 466/47 (run twice; the second on a tree with nothing else changed); typecheck, lint clean; build OK; e2e calls, twilio, workflows, hq,
  payments, connections 73/73; demo:reset.

## Commits (after step 0)

- **b64af57** fix(release): R2-1 and R2-2.
- **7857f00** feat(engine): missed-call text-back on (part 1, part 4, EN189).
- **606691f** fix(rules): "Paused by the owner" (part 3).
- **f7f1515** feat(twilio): call recording per number; the card's text-back line (part 2).

## What was built

### R2-1 (b64af57)
- `src/lib/monitoring/webhooks.ts`: `watched(provider, handler, clears = true)`; with `clears = false` a 2xx clears nothing.
- The three Twilio routes use `watched("twilio", receive, false)` and clear the `app` streak themselves only where a signed request was
  handled to the end: inbound (after `receiveTwilioText` accepted it), status (`handled()` at its two returns after the signature check),
  voice (the step switch runs in one inner function; a 200 from it clears). Junk answered 200 (no Messaging Service, a bad `m`, the voice
  fallback, a signed request with no CallSid) leaves the streak alone. Stripe and Resend keep "any 2xx clears" (they refuse junk first).

### R2-2 (b64af57)
- Migration `20261014055341_health_check_held_alerts.sql`: `private.health_check` re-created from 054604's body; only the upsert's
  `returning` and the next line change: `continue when v_alerted is not null` (was `continue when not v_new`), so a problem held back by
  the cooldown alerts on a later check once its key has not alerted for 6 hours, once. Revoke restated.

### Part 1: missed-call text-back (7857f00)
- Migration `20261014055344_text_back.sql`:
  - `private.send_gate` from its newest body (20261013131014_calls.sql). Gate 1: a `transactional` text in a workflow whose `trigger_kinds`
    are non-empty and all `call.missed` skips gate 1; everything else in gate 1 is as it was (marketing, `call.ended`, mixed triggers,
    EN32b `from_call` runs still TEXT_BACK_BLOCKED). Every other gate untouched; `p_send_anyway` still skips only the closed-day hold
    (coordinator's carry; pgTAP proves quiet hours still hold with send_anyway). **EN189** (coordinator's carry): `v_first` counts only
    earlier texts with status sent, delivered or demo; `c_counted` and the caps unchanged.
  - `public.call_record` from its newest body (same file): when a call with a contact first becomes unanswered (same branch that emits
    call.missed, so once per call), inserts a consent `sms / transactional / granted`, source `missed_call`, evidence `call <id>`, unless the
    caller's latest SMS consent (any purpose) is `revoked` or their number is in `sms_suppressions` (STOP). Grants restated.
- `src/lib/automation/publish-check.ts`: `CALL_TRIGGER_SMS` exempts a transactional text when every trigger is `call.missed`; new words
  "After a call, only the missed-call reply can text: ..." (`describe.ts` short forms of both codes updated; `catalog.ts` comment).
- `packs/shared/workflows.json` `missed_call_text_back`: first step `send_sms` (transactional, "Sorry we missed your call at
  {{business.name}}. How can we help?", email fallback "Sorry we missed your call" for the shared-template rule, `on_fail: continue` so a
  block goes on to the alert and the call-back task). The existing reentry `after_end` + 20-minute wait is the repeat guard. The STOP line is
  added by the send path's content check (integration test reads it on the sent text).
- Pack versions bumped (EN64): every base and overlay 4 -> 5, ai-agency 7 -> 8 (the shared template is in every pack).
- Part 4, `src/lib/proposals/modules.ts`: `TEXT_BACK_CLEARED = true` (kept as a one-line switch in case the lawyer's answer is ever no);
  proposals may now name text-back. No module entry exists for text-back; no other module status changed (they ship with their own PRs).

### Part 2: call recording (f7f1515)
- Verify first: `task-93-verify.md` (13 rows: VERIFIED 10 incl. 2 not used, NOT FOUND 2, one in-page DIFFERS on `trim`'s default, not used).
- Migration `20261014055346_call_recording.sql`: `phone_numbers.record_calls boolean not null default false`, `record_notice text not null
  default 'This call may be recorded.'` (check: 1-200 characters after trimming, so never empty); `calls.recording_ref` (1-100),
  `recording_seconds` (>= 0); `call_record` from 055344's body with the two fields; `number_calls_set` dropped and re-created from its
  newest body (calls.sql) with two trailing arguments `p_record_calls boolean default null, p_record_notice text default null` (null keeps
  the stored value); grants restated, no overload left.
- `voice.ts`: `RECORD_NOTICE`; `voiceAnswer` says the number's notice first when recording is on (before the forward ring, or before the
  voicemail greeting when there is no forward number) and adds `record="record-from-answer-dual" recordingStatusCallback=<recording step>
  recordingStatusCallbackMethod="POST" recordingStatusCallbackEvent="completed"` to the Dial. The `after` voicemail does not repeat it.
- Voice route `recording` step: `RecordingSource=DialVerb` -> `recording_ref/recording_seconds`, else the voicemail as before (the callback's
  CallSid is the parent leg, so the existing lookup by CallSid finds it).
- Playback: the existing member-checked voicemail route with `?part=recording` (RLS read first, 404 otherwise, Twilio not asked; the same
  10 MB / 20 s limits; words say "recording"). Retention: as voicemails (audio stays in the client's Twilio account, the id goes with the
  call row at 13 months / 5 years status-only). Nothing deletes audio at Twilio, for voicemails or recordings (unchanged rule).
- `saveNumberCalls`: `record_calls`, `record_notice` (zod: <= 200; recording on with a blank notice -> "Write what callers hear first, or
  turn recording off."; blank while off keeps the stored words).
- UI: `phone-number-settings.tsx` "Record calls" checkbox (off by default) with the hint `Off unless you turn it on. Callers hear "This call
  may be recorded." first, then the call is recorded once someone answers. Recordings stay in your Twilio account and play on the contact's
  page, like voicemails.` and the field "What callers hear first". Staff sentence adds `Calls are recorded; callers hear "..." first.`
  The Twilio card's "Call recording is not offered yet." is replaced by `We text callers you miss: "Sorry we missed your call at <client>.
  How can we help?" (with how to stop texts), at most once every 20 minutes, while the "Answer a missed call" workflow is on.`
  Timeline: "Call, 4 min, answered, recorded" with a player (aria-label "Call recording, 3:05") and "Open the recording".

### Part 3: other counsel gates (606691f and the review below)
| Where | Decision |
|---|---|
| send_gate gate 1 `TEXT_BACK_BLOCKED`, publish `CALL_TRIGGER_SMS` | Lifted for the missed-call reply only (brief). Other call-triggered texts stay blocked (no other call trigger exists today). |
| send_gate gate 2 `COUNSEL_HOLD` (and its use in signing_multi's sends) | Kept: it is the owner's manual pause. UI words were "Paused (counsel hold)" / "Pause all messages for this client (counsel hold)": now "Paused by the owner" / "Pause all messages for this client". The code `COUNSEL_HOLD` and `holds` jsonb unchanged (describe already says "messages for this client are paused"). |
| `TEXT_BACK_CLEARED` / `TEXT_BACK_MESSAGE` (proposals) | Lifted (part 4). |
| `NO_RECORDING` "Call recording is not offered yet." | Lifted (part 2). |
| Authorization texts and lender agreements: "Counsel reviewed on" date | Kept: a record field, never a gate. |
| Offer form hint `OFFER_HELP.counsel` ("Counsel reviews the guarantee ... before the first send") | Kept: advisory hint, blocks nothing. Could be reworded later if Renan wants. |
| Pack compliance flag `gas_co_emergency_script_needs_owner_counsel_insurer_signoff` (hvac, plumbing) | Kept: a "keep in mind" note (safety and insurer), blocks nothing. |
| STOP not lifted by a later form opt-in (connectors-twilio-inbound test "until counsel confirms") | Kept: STOP handling is a carrier/TCPA safeguard the brief keeps. |
| Comments in migrations (business_calendar, submissions) and `connections.ts` ("counsel holds") | Comments only; no behaviour. |
| EN171 Google review-reply consent switch | Kept: Google's rule, not counsel. |

## Tests

Final (after db reset, seed:packs, demo:seed): test:db **4775 / 93 files PASS**; unit **4735 / 189**; int **472 / 47**; typecheck 0 errors;
lint clean; build OK; gen:types no diff after the last commit. Whole e2e suite: **305 passed, 2 failed, 6 did not run (25.1 min)**: both
failures were my own spec expectations (the pack already publishes version 1 of the template, so this publish is version 2; settings.spec
read pack v4 addresses), fixed; re-runs: calls + settings 17/17, calls + settings + connections 24 passed (the 1 failure there was the
second v4 address, fixed in the 17/17 run). The 6 "did not run" were the serial calls tests after the first failure; all ran in the re-run.
demo:reset after.

New or changed tests:
- pgTAP `text_back.test.sql` (21): consent recorded once per missed call and not for an answered call; gate 1 passes only the call.missed
  transactional case (send), marketing / call.ended / mixed triggers still TEXT_BACK_BLOCKED; quiet hours hold it, send_anyway does not skip
  quiet hours, DND, the owner's pause, A2P, STOP (no consent row, blocked), revoked latest consent (no consent row), funding client blocked
  by gate 2a (SMS_CONTENT_CLASS and SMS_PROVIDER_NOT_ALLOWED); EN189: an `unknown` earlier text still gets first_sms, the cap still counts
  it, a delivered one ends first_sms; call_record grants.
- pgTAP `release_safety.test.sql` +3 (R2-2), `calls.test.sql` +4 (recording defaults, notice never empty, settings kept when left out,
  recording id apart from voicemail) and the three regprocedure strings for the new number_calls_set signature.
- Unit: publish-check +3 (control: call.missed transactional publishes; marketing and mixed triggers refused) and the new words;
  twilio-voice +3 (notice first + Dial record, notice before greeting with no forward, off adds nothing); twilio-card (text-back line,
  recording controls, staff sentence, recorded call on the timeline); content (template shape, 11 texts per pack, versions 5/8); proposals
  (offer, draft, build, modules, actions/offer): text-back wording now accepted.
- Integration: release-safety "junk posts the routes answer 200 leave the streak alone"; connectors-twilio-voice: missed call -> one text
  through the Twilio mock with the STOP line, consent row, alert + task; a second missed call within 20 minutes sends nothing; a STOP
  caller gets no text and no consent but still the task; recording on -> `<Say>This call may be recorded.</Say>` before the recording Dial,
  DialVerb id stored, played via `?part=recording`, 404 to another agency, off -> no notice; empty notice refused in words; a handled voice
  request clears the app streak, a signed request with no CallSid does not.
- e2e calls.spec: card text-back line; recording toggle (off by default, notice shown, empty refused, saved, axe); the template publishes
  and turns on; staff sentence. connections.spec label; design.spec and settings.spec pack v5.

Seen failing first: R2-2 pgTAP (2 of 72: tests 62-63); text_back pgTAP before its migration (11 of 18); EN189 pgTAP (1 of 21, have false
want true); publish-check unit (2); R2-1 integration on the old routes ("expected +0 to be 3"); twilio-voice recording unit tests on the
old voice.ts (2). Written after the code (not seen failing): the voice integration tests, card unit, e2e.

## Untested
- Real Twilio: `record` with three `<Number>`s ringing at once (verify row 7 NOT FOUND), dual-channel media playback with the Auth Token
  (verify row 11, same go-live check as Task 83 row 57), and the real recording callback's RecordingSource value.
- The email fallback of the missed-call reply was not exercised end to end (callers made from a call have no email).

## Concerns
1. **Shared functions re-created here**: `private.send_gate` and `public.call_record` (055344, then call_record again in 055346),
   `public.number_calls_set` (signature changed), `private.health_check`. Any main-lane task that re-creates send_gate (e.g. Task 72 for
   EN189) must start from 20261014055344_text_back.sql's body; EN189 is already in it.
2. **Migration order at the cherry-pick**: the three new stamps are 20261014055341/055344/055346; if the main lane commits a migration
   stamped later than 0546 before these land, re-stamp them after it (as step 0 did).
3. The missed-call reply's email fallback will email a caller whose texts are blocked (e.g. a STOP caller with an email on file): the same
   rule as every other template; say if the reply should be text only.
4. A transactional reply in a workflow whose only trigger is Missed call passes gate 1 for any transactional text step in it (not only the
   first); the template has one, and the 20-minute reentry guard limits it to one per caller, but an owner could add more text steps.
5. Commit f7f1515 also carries the text-back integration tests and settings.spec's v5 address (they live in the same files as part 2's).

## Release notes
- **Run `npm run seed:packs`** on staging after the migrations: every pack bumps (bases and overlays v5, ai-agency v8).
- Migrations: 20261014054600-054604 (Task 89, re-stamped), 055341, 055344, 055346.
- Clients already on v4 keep their installed "Answer a missed call" (alert + task only); applying v5 or adding the template from the
  gallery gets the text step. Turning it on texts every missed caller once per 20 minutes once A2P is approved.
- Go-live: confirm recording media plays with the Auth Token and that one forwarded, recorded call stores its id (verify rows 7, 11).

## Carry -> lawyer packet (not written to progress.md: this lane writes report files only; controller please append)
- Missed-call text-back (EN32, EN179): may a business text a caller it did not answer, on the consent of the call alone (source
  missed_call, transactional, STOP line, quiet hours, DND)? Lifted without counsel.
- Call recording (lawyer question 9, EN179): one-party vs all-party consent states; is "This call may be recorded." before the ring enough
  notice; the owner can edit the words (never empty); retention as voicemails. Lifted without counsel.
- Proposals may now promise missed-call text-back (TEXT_BACK_CLEARED).
- Kept, for the packet's list: the offer form's "Counsel reviews the guarantee ..." hint; the gas/CO script flag.

## Final message

Status: DONE_WITH_CONCERNS
Step 0: rebased onto feat/automation-engine bce3356 (Task 89 now bfd903c..00f297e), re-stamp 5272b54 (054600-054604); stripe/connect resolved as asked.
Commits: b64af57 (R2-1, R2-2), 7857f00 (missed-call text-back, EN189), 606691f ("Paused by the owner"), f7f1515 (call recording, card line).
Tests: test:db 4775/93, unit 4735/189, int 472/47, typecheck/lint/build clean, gen:types no diff; whole e2e 305 passed / 2 failed (own spec expectations, fixed; re-runs 17/17 and 24) / 6 not run (re-run); demo:reset done. seed:packs needed (every pack v5, ai-agency v8).
Concerns: send_gate, call_record, number_calls_set (new signature) and health_check re-created here, so later re-creations start from 055344/055346/055341; the three new stamps (055341-055346) may need re-stamping at the cherry-pick; the missed-call reply's email fallback can email a blocked caller; recording with simultaneous forward numbers and media auth unverified on real Twilio; lawyer-packet carries are in this report for the controller to append to progress.md.

## Fix round 1 (review I1, I2, M1–M3)

Commit **fa21bbe** fix(engine): missed-call alert and call-back task first, then one text-only reply with its own STOP line; a transactional opt-out is never overridden (Task 93 review I1, I2, M1-M3; EN197).

- I1: `missed_call_text_back` is now internal_notice -> create_task -> send_sms -> wait 20 minutes. A held text (quiet hours, closed day, zone needed, caps) no longer delays the alert or the task. Content test shape updated. New integration test: a missed call in quiet hours gives the alert and the task at once; the text is not sent and the run waits on `n_sorry001` with QUIET_HOURS. It was seen failing on the old template ("expected [] to deeply equal [ Array(1) ]").
- I2: the reply's `email_fallback` is removed. A blocked text goes on (`on_fail: continue`; OPTED_OUT and DND already go on). content.test exempts `missed_call_text_back` by name from "every text has an email fallback" (count back to packs x 10).
- M1: migration `20261014124901_missed_call_consent_transactional.sql` (`npx supabase migration new`). `call_record` is re-created from 055346's body with one added condition: skip when the latest **transactional** SMS consent is revoked. Grants restated. pgTAP +1 in text_back.test.sql: a caller with transactional revoked and a later marketing grant gets no consent row. It was seen failing first (test 19).
- M2: the body is now "Sorry we missed your call at {{business.name}}. How can we help? Reply STOP to opt out." `contentCheck` only appends when "reply stop" is missing. The integration test asserts the sent body ends with that line and holds exactly one "Reply STOP".
- M3: publish-check: in a workflow whose triggers are all Missed call, only the first text step may be a transactional reply, and only if no wait comes before it. Any other text step there gets CALL_TRIGGER_SMS with "A workflow started by Missed call sends one text, before any wait: this one sends another or sends it after a wait." Unit tests: a second text refused; a text after a wait refused; text then wait allowed; the words. All seen failing first (3).
- Not touched: health_check (the controller rebuilds it from feat's 095729 body). M4 is in the lawyer packet (EN197).
- Packs: v5 / ai-agency v8 edited in place (unreleased; no further bump). Locally: db reset, seed:packs, demo:seed. **seed:packs still needed on staging.**
- Tests: test:db 4776 / 93 PASS; unit 4742 / 189; int 473 / 47; typecheck 0; lint clean; build OK; gen:types no diff.
- E2E, first run of calls, twilio, workflows, settings: 50 passed, 1 failed, 8 did not run. The failure was workflows.spec:1097 (folder menu "New folder…" timed out, a part this round did not touch). The 8 that did not run were the serial workflows tests after it. Re-run of workflows.spec alone: 39/39.
- demo:reset done.

Status: DONE
Commit: fa21bbe (on top of b64af57, 7857f00, 606691f, f7f1515)
Tests: test:db 4776/93, unit 4742/189, int 473/47, typecheck/lint/build clean, gen:types no diff, e2e calls+twilio+settings passed and workflows 39/39 on re-run (one folder-menu timeout in the first run), demo:reset.
Concerns:
- New migration 20261014124901 re-creates call_record. Re-stamp it after feat's newest at the merge, with 055344 and 055346.
- seed:packs is needed on staging (v5 / ai-agency v8).
- The missed-call consent scope (M4) is in the lawyer packet.
