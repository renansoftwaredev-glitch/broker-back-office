### Task R4b-1: Calls — my call settings, ring-my-phone, the outbound route, calls in the thread, outcomes (Ruling EN257; LANE 1)

**Spec:** `docs/superpowers/specs/2026-10-16-conversations-design.md`, "R4b — calls". The GHL rows are E5, F8, F13 and F15, in `git show origin/docs/ghl-research:docs/product/GHL-PARITY.md`. Renan: "calls too"; the Call button works both ways and each person picks. R4b-1 builds the **ring-my-phone** way; R4b-2 adds the browser.

**Builds on:**
- R4a: the inbox, thread and composer (`conversations`, the triggers on `calls`);
- Task 83: inbound calls, forwarding, voicemail, recording and `call.missed`;
- Task 93: missed-call text-back on, recording per number with its announcement.
Read their reports first: `task-83-report.md`, `task-93-report.md` (if present) and `task-r4a-1..3-report.md`.

**1. My call settings** (Settings → **My calls**, per person, not per client):
- `public.user_call_settings` (user_id pk → auth.users on delete cascade, mode `'phone'|'browser'|'both'`, cell_e164, updated_at).
  - RLS: a person reads and writes only their own row.
  - The cell is validated with the app's existing phone normalisation (US/Canada E.164) and masked in every log.
- Ruling EN309: R4b-1 offers only **My phone**. Browser and Both appear in R4b-2 when they work; no "coming soon" — cost: none.
- The words explain: "When you press Call, we ring your cell first. Answer, and we connect you to the contact from the business number."

**2. Call button** on every phone number: the conversation thread header, the contact page and the deal page.
- Shown only when the client has a connected texting/voice number (its own Twilio account, PR1) and the person has a cell saved; otherwise a plain line says what is missing, with a link to My calls or Connections.
- Demo agencies (EN283): the Call button records a demo call ("Demo: not called") and never reaches Twilio.

**3. Ring my phone** (server action `startCall`):
1. Membership, then the voice-channel gate: DND and closed day, from the send gate's newest body. Manual calls need no prior consent (TCPA covers automated calls); add that to the lawyer packet list, not as a gate.
2. Insert a `calls` row: direction `out`, `placed_by` = the user, status `ringing_agent`.
3. Call Twilio's REST API from the client's own account (secrets from Vault, read for one call):
   - `POST /2010-04-01/Accounts/{AccountSid}/Calls.json`
   - `To` = the person's cell, `From` = the client's number
   - `Url` = `appUrl('/api/hooks/twilio/voice/out?call=<id>&k=<path key>')`
   - `StatusCallback` = the existing status route, with its key
   - `Timeout` = 25 [A]
   Verify the exact parameters on Twilio's docs first and record the URL in the report.
4. `/api/hooks/twilio/voice/out`:
   - verify the Twilio signature on the raw body with that client's auth token, and the path key;
   - answer TwiML: `<Say>Connecting you to <first name>.</Say>`, then the recording announcement if the number records (Task 93's rule), then `<Dial callerId="<client number>" record=… recordingStatusCallback=…><Number><contact E.164></Number></Dial>`.
   - A replay or an unknown call id gets 404, never a second dial.
   - Exactly once: the call row moves `ringing_agent → connecting` once, under a row lock.
5. The status callbacks update duration and status as Task 83's inbound path does. Reuse it; do not fork it.
6. The `/api/*` route list test (92-13, EN285) must list the new route with its choice. The route authenticates by signature plus path key, not the proxy.

**4. Calls in the thread:** each call is an entry with:
- direction (In or Out, and who placed it), duration and status;
- the outcome;
- players for the recording and the voicemail (the existing audio route);
- a "Call back" button.
The conversation preview shows "Call · 3 min" or "Missed call".

**5. Outcomes:**
- After an outgoing or answered call, the thread shows outcome buttons: **Connected**, **Left voicemail**, **No answer**, **Wrong number**, **Booked** [A].
- One click stores `calls.outcome` (+ `outcome_by`, `outcome_at`); it can be changed for 15 minutes [A].
- New workflow trigger **`call.outcome`** "After a call" (params: outcome?, direction?).
  - It fires through `engine_event_add` once per outcome set.
  - Changing the outcome within 15 minutes fires once more with the new outcome; say so in the trigger help.
- Call duration becomes a workflow condition fact: `call.duration_seconds` on call-started runs. GHL only plans this (F15 "Better").
- **Send gate:** check gate 1's `t.kind like 'call.%'` rule in the send gate's NEWEST body (Task 93 lifted the block only for the missed-call text-back).
  - Make sure a `call.outcome` workflow's texts follow the normal consent rules: marketing texts need marketing consent; the missed-call exception does not extend to them.
  - Re-create the gate from its newest body only if needed, with grants restated, and test both ways.

**Data:** one migration (`npx supabase migration new calls_outbound </dev/null`):
- `user_call_settings`;
- calls columns: `placed_by`, `outcome`, `outcome_by`, `outcome_at`, and any status values needed;
- the outcome function (definer: membership, then aal2);
- the `call.outcome` event.
Re-create every function and trigger from its NEWEST body; no overloads.

**Rules:**
- The client's own Twilio account only (PR1). Secrets only in Vault, read for one call, never logged.
- Every address through `appUrl` (EF14). Twilio mocked in tests (`tests/integration/mocks/twilio.ts` style), with the base URL from an env var read at call time.
- No AI or tool names in client-facing text (say "texting and calling provider" where a name is needed; the Connections page names Twilio). Every string passes `claimProblems`.
- Funding and credit-repair clients: calls work; no funding offer is ever sent by text (unchanged).
- WCAG: the Call button names the number; the outcome buttons are a group with the chosen one pressed; the status is announced politely.
- Hands off: lane 2's files (Task 98-4: agency/offer, clients list, audit log, state rules, settings pipelines/fields/connections), so keep Connections changes to a link only.

**Tests:**
- Unit: the TwiML builder (with and without recording), outcome rules, phone masking.
- pgTAP: `user_call_settings` RLS (own row only); the outcome function (not-yours = unknown, the 15-minute window, one event per set); the gate rule for `call.outcome` texts.
- Integration against the Twilio mock:
  - `startCall` rings the cell with the right parameters;
  - the voice/out route verifies the signature, refuses a bad one or a replay, and dials once;
  - the status callbacks store duration;
  - a demo agency never calls the mock.
- e2e: My calls saves a cell; the Call button on a contact; an outcome click shows in the thread and fires a test workflow (`call.outcome` → add a tag); axe; 390 with no sideways scroll.

**Gate, run each once:**
- db reset, then seed:packs, then demo:seed
- test:db
- unit
- int (verbose to a file)
- typecheck
- lint
- build
- gen:types
- the e2e specs for conversations, calls, settings and navigation
- demo:reset

Every full suite takes the EN292 lock.

**Report:** LEDGER\task-r4b-1-report.md, with screenshots at 1440 and 390 in LEDGER\design\built\r4b-1\, the Twilio doc URLs checked, the commits and the counts.
