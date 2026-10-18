# Task R4b-1 review: My calls, ring-my-phone, voice/out, calls in the thread, outcomes and After a call (lane 1)

Package `82e8507d..d2cd9dce` (5 commits, feat/automation-engine, unpushed). Migration `20261017212339_calls_outbound.sql`.
Reviewer: opus, 2026-10-17. No code edited, nothing committed. No Playwright (EN292: lane 2 holds `e2e.lock`); focused runs only.

**Spec: NOT MET on one item.** The brief says a `call.outcome` workflow's texts follow the normal consent rules and "the missed-call
exception does not extend to them". Gate 1 is right, but the missed-call consent row lets After a call transactional texts through (I-2).
Everything else in the brief is built.
**Quality: Needs fixes** (0 Critical, 2 Important, 5 Minor, 7 Nit).

## What I ran (553xx, HEAD d2cd9dce)

- pgTAP `calls_outbound.test.sql`, `calls.test.sql` and `text_back.test.sql`: **143/143** across the 3 files.
- Unit, 9 files: `calls/words`, `twilio-voice`, `twilio-card`, `conditions`, `proxy-matcher`, `admin-client-guard`, `registry`,
  `conversations/words` and `nav`. **437/437.**
- Integration `calls-outbound` and `connectors-twilio-voice`: **34/34** (77 s).
- I checked the live catalog for the seven functions this task makes or re-creates:
  - **Definers:** `call_start`, `call_connect`, `call_record`, `call_outcome_set` and `enrollment_from_call` are `prosecdef`, owned by postgres, with `search_path=""`.
  - **Invokers:** `send_gate` and `call_preview` are invokers with `search_path=""`.
  - **EXECUTE grants:**
    - `call_start` and `call_outcome_set`: authenticated only.
    - `call_connect` and `call_record`: service_role only.
    - gate, preview and trigger: nobody.
  - One `send_gate` and one `call_record` exist, so there are no overloads.
- `user_call_settings`:
  - Four policies, each `user_id = (select auth.uid())` and aal2. Update has the same with-check.
  - Grants: authenticated has SELECT and DELETE, plus column INSERT and UPDATE on (user_id, mode, cell_e164) only. anon has none.
- `calls`: authenticated has no write privilege.
- Two probes in rolled-back transactions on the test file's own fixtures (results under I-2 and M-1).
- Newest bodies: each re-created function was extracted and diffed against its previous definition (below).
- Twilio pages read for the voicemail question:
  - https://www.twilio.com/docs/voice/answering-machine-detection
  - https://www.twilio.com/docs/voice/twiml/gather
  - https://www.twilio.com/en-us/voice/pricing/us

## Focus answers

### 1. Security: holds

- **voice/out** (`src/app/api/hooks/twilio/voice/out/route.ts`). The checks run in this order:
  1. The id, key and `part` are checked by format. The body is read raw, capped at 64 KB.
  2. One cross-client lookup of the call out by id (pinned in ENGINE_DIRECT_CALLS).
  3. The key's sha-256 is compared in constant time (`keyMatches`) with `out_key_sha256`; only the hash is stored.
  4. The client must not be in Deleted, and its `twilio_account_sid` must equal the form's AccountSid. Every refusal so far is the same 404.
  5. Only then is the client's own Auth Token read: from Vault through scopedDb, for this request only.
  6. `X-Twilio-Signature` is checked over `outUrl(call, key, part)` (built with appUrl, never `request.url`) plus the posted fields. A failure gets 403, and a signed failure counts toward "webhooks failing".
  7. `call_connect` runs last.
  - Logs hold only `{code, clientId}`. GET gets 405.
- **Replays and unknown calls.**
  - `call_connect` reads the row with `for update` and moves `ringing_agent → connecting` once, storing the sid.
  - A second request blocks on the lock, then re-reads the row (READ COMMITTED), finds `connecting` and returns null, so the route answers 404 and never dials twice.
  - It also returns null for another call's sid or another client's call, and when the contact, number or phone is gone.
  - Integration and pgTAP prove the replay case, and the reported mutation (no status check) was killed.
- **Route list (EN285):** `/api/hooks/twilio/voice/out` is in `proxy-matcher.test.ts`, both in the outside-the-proxy examples and in API_ROUTES as `false`. The static `out` segment wins over `[step]`, and VOICE_STEPS has no `out`.
- **Secrets:** both routes and `startCall` call `twilioCredentials` (Vault RPC) per request, with no cache. `providerFetch` makes one attempt and logs only codes. No token, key or number reaches a log line, and the integration suite asserts this after each test.
- **The cell:**
  - It is stored only in the person's own row. RLS keeps it to its owner, so no other member can read it.
  - It goes to the browser only as its last four digits ("ending 0190").
  - The one log line that holds it uses `maskPhone` (`+1******0190`). `calls` never stores it.
  - I-1 is the exception: the contact can hear the person's own voicemail greeting.
- **Definers:**
  - `call_start` and `call_outcome_set` check reach first, through `accessible_client_ids()`, which covers membership, aal2 and not Deleted. An unknown id, another client's, an unassigned member's and an aal1 session all get the same code (CL001 or CL005). The body's checks follow.
  - `call_connect` is service-role only and `search_path=''`. Grants are restated for every re-created function.

### 2. Exactly once and money: one call per press holds; two presses ring twice (M-1)

- `startCall` makes one Calls-create POST and never retries (`providerFetch` is a single attempt).
- A double click on one button is stopped client-side: `if (busy) return` plus `setBusy(true)` before the first await. React flushes the discrete-event update before the next click runs.
- The server has no guard of its own (M-1). These all ring the cell twice and make two Twilio calls:
  - two tabs;
  - the header's Call and an entry's Call back;
  - a retry after "We could not confirm…".
- **Probe:** two `call_start` calls back to back, by the same person for the same contact, gave two `ringing_agent` rows (10123, 10124).
- **Callbacks that never arrive** (the report's concern 2, called concern 6 in the dispatch): acceptable for this task, as a carry (M-2). Such a row cannot be dialed later: only a request Twilio signs with the client's token can run `call_connect`, and Twilio asks the Url only during its own call. The cost is a thread entry stuck on "starting" or "in progress". The likeliest source is the "unsure" path, where the request timed out after leaving and Twilio never made the call. Task 83's calls in already accept the same "some never come" (EN144).

### 3. The gate and consent: gate 1 and marketing hold; the missed-call consent leaks (I-2)

- **Gate 1 is right.**
  - A workflow whose only trigger is `call.outcome` is not blocked.
  - A workflow with Missed call among its triggers is still blocked: Mixed gives TEXT_BACK_BLOCKED.
  - The exemption for the Missed-call-only transactional reply is unchanged.
  - `enrollment_from_call` leaves `call.outcome` out the same way, so EN32b is unchanged for Missed call.
  - `CALL_TRIGGER_SMS` matches, because `call.outcome` has no `call` flag.
- **Marketing needs marketing consent.** Gate 3 looks up `(channel, purpose)`. The missed-call row is `transactional`, so After a call marketing gives NO_CONSENT (pgTAP, and my probe).
- **Transactional: not correct against Task 93's ruling** (I-2). EN32 lifted text-back as "one transactional text answering the caller's own inbound call". Task 93 writes `sms/transactional/granted/missed_call` for that reply, and gate 3 cannot tell it from any other transactional grant. My probe used a contact whose only SMS consent is the missed-call row:

  | Workflow | transactional | marketing |
  |---|---|---|
  | After | **SEND** | NO_CONSENT |
  | Missed | SEND | TEXT_BACK_BLOCKED |
  | Tagged | SEND | NO_CONSENT |

  "Tagged" is the existing M4 (EN197, lawyer packet). "After" is new. It is the most direct path back to a missed caller: call them back, choose "No answer", and an After a call text goes on the call consent alone. That is a second text-back.
- **`send_gate` against its newest body (20261014131504), line by line.** I extracted both bodies and diffed them: 2 lines differ.
  - The gate-1 comment gains one sentence.
  - The call-trigger subquery gains `and t.kind <> 'call.outcome'`.
  - Every other line is byte-identical, from the declare block through gates 2, 2b, 2a, 3, 4, 4b, 5, 6 and 7 and the exception handlers. That includes EN189's `v_first` and the voice handling: `v_sms` guards and `p_channel = 'email'` for 4b.
  - The ponytail comment owed by Task 83 review M1 is added above. The revoke is restated (the same list as 131504).
- **The voice gate in `call_start`** is `send_gate(..., 'voice', 'transactional', null, 'call', null, false, now())`. For voice:
  - gates 1, 2a, 4, 5 and the quiet hours are skipped (`v_sms` false);
  - `holds->'workflows' @> to_jsonb(null)` is null, then false;
  - gate 3 refuses only a revoked voice/transactional consent (it needs none);
  - gate 6's closed day applies, since `send_anyway` is false (see M-4);
  - gate 7 is skipped (kind `call`).
  - So the gate checks the owner's pause, DND on calls, a revoked call consent and a closed day, as the brief asks.
- **`call_record`'s fix** against 20261014131506. The diff is exactly:
  - the `status` CASE (`ended`: connecting → ended, ringing_agent → not_connected);
  - `c.direction = 'in'` added to the missed branch, which emits call.missed and inserts the missed-call consent;
  - `call_id` in call.missed's vars.
  - Revoke and grant are restated (the same as 131506).
  - Only calls in count as missed. I checked every other reader of "missed": the inbox icon reads the preview, the thread's PhoneMissed reads `direction = 'in'`, `conversation_call` bumps unread only for `in`, and the results count `text_back` sends. None counts `answered = false` on its own.

### 4. Newest bodies: all four hold

| Function | Previous definition | Difference |
|---|---|---|
| `private.send_gate` | 20261014131504_text_back | 2 lines (above) |
| `public.call_record` | 20261014131506_missed_call_consent_transactional | the 3 intended changes (above) |
| `private.call_preview` | 20261017031025_conversations | `create` → `create or replace`; 2 new first WHEN arms (demo, not_connected); the rest identical; revoke restated |
| `private.enrollment_from_call` | 20261013131014_calls | `create` → `create or replace`; `and t.kind <> 'call.outcome'`; revoke restated |

- No later migration re-creates any of the four; `20261017212339` is the newest migration in the tree.
- The 0c2c3695 in-place edit of the unpushed migration changes only the `call_id` var and comments. It ran nowhere shared, so it is allowed.
- The conversation update trigger (`conversation_call_update`) does not fire on `status` alone. Every status change that matters also changes `answered` or the duration (not_connected and ended), so the preview updates. `call_connect`'s status-only change leaves "Call in progress", which is correct.

### 5. Words and UI: hold, with N-2 and N-5

- **Provider names:** I grepped the code strings this task adds. No client-facing string names the provider. CL001 to CL007, `MY_CALLS_WORDS`, `callRefusal` and the trigger help all say "texting and calling".
- **The Call button:**
  - Its accessible name is "Call (312) 555-0111", and the visible "Call" leads it (label in name).
  - Call back is named the same way.
  - Status goes in `role=status` (polite); a refusal goes in `role=alert`.
- **The outcome buttons:** a `role=group` named "Outcome of this call", with `aria-pressed` on the chosen button and a polite "Outcome saved: Booked."
- **390:** the e2e checked no sideways scroll on My calls and the thread. The 390 thread screenshot fits: the header Call, entries, outcome group and Call back wrap inside the panel.
- The capital in "Outgoing call by you, Demo: not called" shows in the screenshot (N-2).

## The known Important: a cell's voicemail counts as answered (I-1, confirmed)

- **What happens.** Twilio requests the Calls resource's `Url` when the called party answers. A carrier voicemail is an answer, so the chain is:
  1. The person's cell goes to voicemail. It does so on a timeout, and also at once when they press Decline, which both iOS and Android send to voicemail.
  2. `voice/out` runs `call_connect`.
  3. The contact is dialed from the business number.
- **Timeout 25 does not prevent it.** Many carriers pick up at 20 to 30 seconds, and Twilio may add about 5.
- **Effects:**
  - The contact answers a call from the business and hears the person's personal voicemail greeting. Such a greeting often holds their name or cell number, which breaks the My calls promise: "The contact sees the business number, never this one."
  - The contact's words are recorded on the person's private voicemail, outside the number's recording setting and its notice.
  - The call reads "answered", the outcome buttons offer it, and an After a call workflow can start from it.

### Press 1 (Gather) against machine detection

| | `<Gather numDigits="1">` "Press 1 to connect" | MachineDetection on Calls create |
|---|---|---|
| Accuracy | Deterministic: a voicemail cannot press 1 | Twilio: "it's possible that AMD will not always return the right answer"; a short greeting can read as human; `unknown` on its timeout (default 30 s) still needs a rule |
| Delay for the person | One key press; Gather waits for input (`timeout` default 5 s) | Without AsyncAmd, "Twilio blocks the call" until it decides: the person says hello into silence |
| Cost | None | $0.0075 per call (Twilio US pricing) |
| Failure mode | No press: Gather falls to the next verb (`actionOnEmptyResult` false), so `<Hangup/>`; the call ends `not_connected`, already mapped | A human read as a machine drops the person's own call; a machine read as human is today's bug |
| Code | One more `part` on the existing route; no schema change | A new Calls param, reading `AnsweredBy` (5 values), unverified on real Twilio |
| Also covers | A pocket answer, a family member answering, a declined call | Only machines |

**Recommendation: Gather.** The fix, in about 20 lines plus tests:

1. **The Url request** (the person answered). Verify as now, but write nothing and answer:
   `<Gather numDigits="1" timeout="8" action="<outUrl(call,key,'connect')>" method="POST"><Say>Press 1 to call Ann.</Say></Gather><Hangup/>`.
   A replay of this request only plays the prompt again.
2. **`part=connect`.** Verify the signature over `outUrl(call, key, "connect")`. Only when `Digits === "1"`, run `call_connect` (once, under the lock, as now) and answer the existing `outboundTwiml`. Any other digit gets `<Hangup/>`. A replay still gets 404 from `call_connect`.
3. **Voicemail, a decline or no press.** The Gather times out and the call hangs up. The status callback finds `ringing_agent` and marks it `not_connected`: "Call, not connected", with no contact dialed. That is the existing mapping, so nothing new is needed.
4. **Tests:**
   - unit: the Gather TwiML;
   - integration: the first request does not connect; connect with Digits 1 dials once and a replay gets 404; Digits 2 or no digits hangs up and gives not_connected.
   - Words: "Press 1 to call <first name>." passes `claimProblems`.
5. **Brief sentence.** Update "Answer, and we connect you" to "Answer and press 1…" in MY_CALLS_WORDS and the status line.

Machine detection is not needed on top. If Renan ever wants no key press, `MachineDetection=Enable` can be added later as an option, with `unknown` treated as human.

## Findings

### Important

**I-1 (confirmed; the controller's known finding).** A cell that goes to voicemail, or a call the person declines, counts as answered, so the contact is dialed into the person's voicemail. The detail and the fix are above: Gather "Press 1", with `call_connect` moved to `part=connect` on `Digits=1`. This must be fixed before go-live, and it can be fixed now at almost no cost.

**I-2: After a call transactional texts pass on the missed-call consent alone** (`20261017212339_calls_outbound.sql`, send_gate gate 3, unchanged).
- EN32 allowed the missed-call exception as one transactional reply. Task 93 writes that reply's consent (source `missed_call`), and gate 3 counts it for any transactional text.
- The probe above shows an After a call workflow's transactional text going to a caller whose only SMS consent is the missed-call one. Example: they call back, choose "No answer", and a "Sorry we missed you" text goes out. That is the missed-call exception extended, which the brief says it must not be.
- The report states this as a ruling proposal ("M4, now wider"), but the brief already decided it.
- **Fix (about 3 lines plus pgTAP):** re-create `send_gate` from this migration's body. In gate 3's consent lookup, skip a granted row with `source = 'missed_call'` when the workflow's triggers include `call.outcome`:
  `and not (c.source = 'missed_call' and exists (select 1 from public.workflows w where w.id = p_workflow_id and w.client_id = p_client_id and 'call.outcome' = any (w.trigger_kinds)))`
- **pgTAP:**
  - After + only `missed_call` consent gives NO_CONSENT;
  - After + a form consent gives send;
  - Missed + only `missed_call` gives send.
- The wider form, which counts `missed_call` only for the Missed-call-only reply, would also close M4 for every workflow. That is the controller's call, since it changes other workflows; leave M4 with the lawyer otherwise.

### Minor

**M-1: No server guard against a second ring** (`call_start`).
- One button's busy flag stops a double click. Nothing stops these from creating a second `ringing_agent` row and a second Twilio call while the first still rings the cell (the probe gave 2 rows):
  - two tabs;
  - the header's Call and an entry's Call back;
  - a retry after "We could not confirm…".
- **Fix:**
  - In `call_start`, after the reach check, `perform pg_advisory_xact_lock(hashtext('call_start:' || auth.uid()))`.
  - Refuse with a new CL008 ("A call is already ringing your phone. Answer it, or wait a minute.") when this person has a call out in `ringing_agent` created within the last 45 s (RING_AGENT_SECONDS + Twilio's ~5 s + margin).
  - pgTAP: back to back gives CL008, and a call after 45 s is allowed.

**M-2 (report concern 2): a call out whose callbacks never come stays "starting" or "in progress"** forever. It is acceptable for this task, as a carry, for the reasons in focus 2.
- **Carry:** the existing `calls-trim` cron (or a new nightly line) closes `ringing_agent` older than 1 hour as `not_connected`, and `connecting` older than 4 hours (Twilio's default longest call) as `ended`. Then the thread and preview stop reading "in progress".

**M-3: Outcome buttons appear on every call made or answered, with no end until one is chosen**, including calls still starting or connecting and calls months old.
- Choosing during the call starts After a call before Twilio has sent the length. `call.duration_seconds` is then empty, so a "≥ 60 s" branch is false.
- Choosing on an old call starts a workflow days late.
- **Fix:**
  - Offer the buttons once the call has ended: status `ended`, `not_connected` or `demo` for a call out; for a call in, `answered` with its length stored.
  - If none was chosen, offer them only for a day [A].
  - Or keep this behaviour, and have the trigger help say the length is known only after the call ends.

**M-4 (ruling proposal 6): a person's own call is refused on a closed day, while their own text is not** (EN187 `send_anyway`).
- An HVAC owner cannot call back a booked customer on a closed Sunday.
- **Suggest:** treat calls like texts. Either pass `p_send_anyway` for a person's own call, or offer "Call anyway" after the CLOSED_DAY words. Renan decides.

**M-5 (report concern 3): quiet hours do not apply to calls** (Task 83 review M3 is still open). Agree it goes to the lawyer packet; manual calls are not automated calls.
- A cheap step now: when the contact's local time is before 8 am or after 9 pm, the status line names that time ("It is 9:40 pm for Ann."), with no block.

### Nit

**N-1 (report concern 6).** The `leg` and `recording` steps build `call` with `direction: "in"` for a call out. This is harmless today: those steps find the row first, so `call_record`'s insert always conflicts and direction is never updated. It is fragile, though. Drop `direction` from the object for the by-call steps (`BY_CALL[step]`), since they never create a row.

**N-2 (report concern 8).** "Outgoing call by you, Demo: not called" has a capital in mid-line. `callStateWords` should return "demo, not called".

**N-3 (report concern 7).** `calls-out.spec.ts` runs axe right after pressing Booked. Add `page.mouse.move(0, 0)` and a short wait, as the screenshot spec does, so axe never measures the color change.

**N-4.** `call.duration_seconds` is the person's leg: Twilio's CallDuration on the parent call. It includes "Connecting you to…" and the contact's ring time, so "≥ 60 s" can hold for a short talk. Say "from when you answered" in the field's words, or note it. The inbound calls count the same way (Task 83).

**N-5.** Both new status lines use `role=status` with `empty:hidden`. The region is `display:none` until it has text, and some screen readers miss the first announcement of a region that appears together with its words. This is a pre-existing pattern (`move-next-button`, `new-deal-dialog`, `new-invoice-button`, `results-email-toggle`, `subscription-list`). Fold it into the C142 sweep: keep the region rendered and empty.

**N-6.** The brief says `engine_event_add`; the code uses `private.engine_emit` (source `db`, random id), as the other in-database events do. Once per outcome set still holds: the row lock plus "same outcome returns" stop a repeat, and each change emits once (pgTAP). This is a deviation the report does not list. Accept it.

**N-7.** "My cell" is not verified as the person's own: any US or Canada number can be saved, and the business number then rings it. The risk is member-only and low. A one-time code can come later, if wanted.

## The report's concerns: verdicts

1. **The cell's voicemail.** Confirmed as I-1; fix now with Gather (above).
2. **Callbacks never come.** Acceptable as a carry (M-2).
3. **Quiet hours for calls.** Agree; lawyer packet, plus an optional time hint (M-5).
4. **Lawyer packet.** Agree, with three items: manual calls without prior consent, the notice in all-party states, and the missed-call consent. If I-2 is fixed as proposed, the third item stays M4 as it was, not wider.
5. **Unverified on real Twilio.** Agree, as go-live checks. Add Gather's `Digits` on a real call once I-1 is fixed. `callerId` is the business number, a Twilio number of the same account, which the `<Dial>` page allows.
6. **`direction: "in"` on leg and recording.** Harmless; N-1.
7. **e2e axe after Booked.** N-3.
8. **"Demo: not called" capital.** N-2.
9. **Lane 2 overlap.** Accept: `nav.ts`, `navigation.spec.ts`, `rls.test.sql` and `schema.test.sql` change by one line or one row each, and none is on 98-4's hands-off list. Note it for the merge.
10. **No audit line for saving a cell.** Accept: it is the person's own row, holds no client data, and RLS limits it to them.

## The report's deviations: verdicts

1. **The contact hears the recording notice** (`<Number url>`). Accept: the contact is the recorded party, and `<Number url>` allows only `<Say>` and `<Play>`.
2. **StatusCallback is the voice `status` step with `?call&k`.** Accept: the texts' status route cannot find a call, and this reuses `call_record` with no fork.
3. **A per-call random key, only its hash stored.** Accept: it is stronger than a fixed path key.
4. **Preview words.** Accept: they match R4a-1's style.
5. **15 minutes from the first choice.** Accept: otherwise the outcome never locks.
6. **The `calls_outcome_choice` check.** Accept. Put the cost in Tasks 51 and 57's briefs (CallRail and Retell must map to the five). No code writes `outcome` today.
7. **After a call is no call trigger for gate 1, the publish check or EN32b.** Accept, but see I-2: the consent part.
8. **A demo agency needs no cell or number.** Accept (EN283). The gate still runs.
9. **Outcome buttons on any call out and on answered calls in.** Accept the scope; see M-3 for timing.
10. **My calls under each client's Settings.** Accept: it is one row per person.

## Ruling proposals: verdicts

- **The notice to the contact:** accept.
- **The per-call key:** accept.
- **15 minutes from the first choice:** accept.
- **Five outcomes only:** accept, with the Task 51 and 57 note.
- **After a call is no call trigger:** accept for gate 1, publish and EN32b. **Reject** the consent cost: fix it per I-2, or rule it explicitly.
- **A manual call is refused on a closed day:** Renan's call (M-4). I suggest "Call anyway", as texts have.

---

# Fix round 1 re-review (d2cd9dce..82048506; Rulings EN310 to EN313)

Commits 5050a092 (data), 59817d26 (press 1, Call anyway, code and words) and 82048506 (e2e). Unpushed: 8 ahead of origin feat, and no
remote branch contains 06d2e4ce. Reviewer: opus, 2026-10-17. No code edited. No Playwright.

**Verdict: Needs fixes** (1 Important, 2 Minor, 2 Nit). The EN311 clause skips null-source consents, so a staff revoke is ignored for After a call.

## What I ran (553xx, HEAD 82048506)

- pgTAP `calls_outbound` (83), `calls` and `text_back`: **157/157**.
- Unit, 9 files (calls/words, twilio-voice, twilio-card, conditions, describe, registry, proxy-matcher, admin-client-guard, conversations/words): **392/392**.
- Integration `calls-outbound` and `connectors-twilio-voice`: **37/37**.
- Live catalog checks:
  - One `call_start(bigint,bigint,bigint,text,boolean)`: definer, `search_path=""`, EXECUTE for authenticated only.
  - `call_outcome_set`: unchanged grants.
  - `calls_trim`: an invoker, executable by nobody; cron `calls-trim` is `53 3 * * *`.
  - The live `send_gate` holds the EN311 clause.
- Body diffs:
  - `send_gate` against round 0 and against 131504.
  - `call_outcome_set` against round 0.
  - `calls_trim` against 20261013131014.
  - `call_record`, `call_preview`, `enrollment_from_call` and `call_connect` are byte-identical to round 0.
- Three probes on the test file's fixtures, all rolled back (below).

## Answers

### 1. I-1 (EN310): holds

- **The Url request** (no part) is verified as before, then answered only while the call is `ringing_agent`. The answer is `<Gather numDigits="1" timeout="8" action=outUrl(..,'connect') method="POST"><Say>Press 1 to call Ann.</Say></Gather><Hangup/>`. That holds no `<Dial>`, and nothing is written.
- **`part=connect`** is verified over its own address, and its rules run in this order:
  1. `Digits !== "1"` gets `<Hangup/>`;
  2. the CallSid format is checked;
  3. `call_connect` runs: once, under the row lock (body unchanged), and only then is `outboundTwiml` (the Dial) returned.
- **When nothing connects:**
  - no key, another key, another account or an unknown id: 404 before any read of the token;
  - a voicemail, a decline or no press: the Gather times out and falls to the Hangup, and the status step closes the call as `not_connected`;
  - a replay of connect: `call_connect` returns null, so 404;
  - the Url after connecting: 404.
- **The contact is never dialed before the press:** the only `<Dial>` is in the connect answer. The integration mutation without the Digits rule was killed.

### 2. I-2 (EN311): the clause is the only change, but it has a NULL bug (I-3)

- Against round 0, `send_gate` differs by the gate-3 comment and the 2-line clause only.
- Against 131504, the round-0 gate-1 lines are kept. The rest is byte-identical, and the revoke is restated.
- **Probe A (only the missed-call consent):**
  - After / transactional: NO_CONSENT (was SEND);
  - Missed / transactional: passes consent (reaches QUIET_HOURS, the fixture's zone);
  - Tagged: unchanged (M4);
  - marketing: unchanged.
- So EN311 holds for the case it targets. See I-3 for its NULL logic.

### 3. M-1: holds; the 45 s window is acceptable

- **The lock:** `pg_advisory_xact_lock(hashtextextended('call_start:'||uid, 0))`, taken after the reach check, so a member cannot block another person without reaching a client.
- **CL008:** refused while the person has a call out `ringing_agent` or `connecting` created in the last 45 s.
- **Why 45 s is enough:** it covers ringing (25 s, plus about 5 s from Twilio), the prompt and Gather's 8 s, about 40 s in all. After that, the first call is either live or over.
- **A second call after 45 s** rings a busy cell, and thanks to press 1 it can never reach a contact without a key press.
- **Stuck rows** from the "unsure" path block the person for only 45 s, which matches "try again in a minute".
- **Cost:** see M-7, the missing index.

### 4. M-3: enforced in the database

`call_outcome_set` refuses with CL006 in three cases:
- a call out not in `ended`, `not_connected` or `demo`;
- a call in that is not answered with its length;
- a first choice more than 24 h after `created_at + duration`.

It never returns null. The UI's `callFinished` and `outcomeOffered` match it exactly, and pgTAP covers the three cases.

### 5. EN312 and EN313

- **One signature:** `p_anyway boolean default false`. `create function`, not replace, with an in-place edit. Exactly 1 `call_start` exists, and the grants name the 5-argument signature. `database.types.ts` has `p_anyway?`.
- **DND always blocks:** `send_anyway` skips only gate 6's closed day. DND (2b), the owner's pause (2) and a revoked call consent (3) return earlier and come back as `refused` with any `p_anyway`. pgTAP and integration prove "never past DND".
- **The ask path** writes nothing, and asks once for a closed day plus quiet hours.
- **The no-zone wording is not quite honest:** M-6.

### 6. The in-place migration edit: safe

- **It never ran anywhere shared.** The migration is unpushed, and Release 5 shipped 82e8507d, before it.
- **Grants restated:**
  - `call_start` on its new signature, with no stale 4-argument reference anywhere in supabase, src or tests;
  - the `send_gate` revoke;
  - the `calls_trim` revoke, as in 20261013131014.
- `calls_trim` is 20261013131014's body plus the new update first. No later migration re-creates it.

### 7. Regressions

- **I-3**, below.
- **N-1's change is sound.** The by-call steps send no `direction`, so `call_record` updates the row the lookup found and never inserts one.
- **Unchanged:** the inbound steps, `call_record`, the preview, EN32b and the Missed-call reply.

## Findings

### Important

**I-3: EN311's clause drops consents with no source for After a call workflows, and that can send to a contact who revoked consent.**
- Where: `send_gate` gate 3 in `20261017212339_calls_outbound.sql`.
- `consents.source` is nullable, and the contact page's consent form says "Source (optional)": `recordConsent` stores `source ?? null`.
- With `p_workflow_id` an After a call workflow, `not (c.source = 'missed_call' and true)` is `not null` when `source` is null, so the WHERE drops that row.
- **Probe C:** granted on a form 2 days ago, then revoked by staff yesterday with no source:
  - **After / transactional: SEND**; the revoke is skipped and the older grant counts;
  - Tagged: OPTED_OUT.
- **Probe B:** a staff grant with no source gives After NO_CONSENT. That over-blocks: it is safe, but wrong.
- **Fix:**
  - Write `coalesce(c.source, '') = 'missed_call'` (or `c.source is not distinct from 'missed_call'`) inside the `not (...)`.
  - Add pgTAP: After with a no-source revoke after a grant gives OPTED_OUT; After with a no-source grant passes consent.

### Minor

**M-6: the question's words are wrong or unexplained in common cases.**
- A contact with no zone is asked whenever either coast is outside the texting window. On weekdays that is every morning before noon Eastern, and those calls read "It may be late for Ann…". Early, not late; the demo's Terrence has no zone.
- With a zone, a call at 8 to 9 am, 8 to 9 pm or on a Sunday morning asks "It's 10:00 AM for Ann. Call anyway?", with no reason given.
- **Fix:** "It may be outside calling hours for Ann, whose time zone is not set." and "It's 10:00 AM Sunday for Ann, outside this business's texting hours. Call anyway?"

**M-7: CL008's check has no usable index.** `calls` has indexes only on (client_id, contact_id), (client_id, id), (client_id, provider, provider_call_id) and (client_id, phone_number_id). The `placed_by` + `status` + `created_at` check therefore scans every client's calls on every Call press, and calls are kept for 13 months.
- **Fix:** `create index calls_out_live_idx on public.calls (placed_by, created_at) where direction = 'out' and status in ('ringing_agent', 'connecting');`. It stays tiny because it holds only live rows.

### Nit

**N-8: the 2-hour close can mislabel a real long call.** `calls_trim` closes a `connecting` call older than 2 h as `not_connected`, even when it is answered.
- A real 2-hour-plus call that spans 03:53 UTC ends up reading "Call, not connected" for good, because `call_record` moves only `connecting` or `ringing_agent`.
- **Fix:** use 4 h for `connecting` (Twilio's default longest call), or set `ended` when it was answered.

**N-9: one exception handler catches every error.** `exception when others then v_quiet := false` around `quiet_until` turns any error into "no question". Narrow it to `sqlstate 'ZN001'` (a non-US contact with no zone), so a real fault surfaces.
