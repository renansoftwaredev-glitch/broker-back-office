# Task 93 verify first: call recording (Twilio, official docs only)

Read 2026-10-14. Sources: https://www.twilio.com/docs/voice/twiml/dial , https://www.twilio.com/docs/voice/twiml/say ,
https://www.twilio.com/docs/voice/twiml , https://www.twilio.com/docs/voice/api/recording .

| # | Claim the build relies on | Result | Source and what it says |
|---|---|---|---|
| 1 | `<Dial record="...">` records the forwarded call; values `do-not-record` (default), `record-from-answer`, `record-from-ringing`, `record-from-answer-dual`, `record-from-ringing-dual` | VERIFIED | twiml/dial, attribute `record` |
| 2 | Dual-channel keeps each leg on its own channel ("both legs use separate channels within a single recording file") | VERIFIED | twiml/dial; build uses `record-from-answer-dual` (only the talk after someone picks up; no ringing recorded) |
| 3 | `recordingStatusCallback` (URL), `recordingStatusCallbackMethod` (GET/POST, default POST), `recordingStatusCallbackEvent` (`in-progress`, `completed`, `absent`; default `completed`) | VERIFIED | twiml/dial; build sends POST to the existing `recording` step, event `completed` only |
| 4 | The recording callback sends AccountSid, CallSid ("will always refer to the parent leg of a two-leg call"), RecordingSid, RecordingUrl, RecordingStatus, RecordingDuration, RecordingChannels, RecordingStartTime, RecordingSource (`DialVerb` for `<Dial record>`) | VERIFIED | twiml/dial, recordingStatusCallback parameters. CallSid is the inbound call `in` recorded, so the route's existing lookup by CallSid (Task 83 review C1) finds it |
| 5 | The callback has no `To` | NOT FOUND (not listed) | twiml/dial lists no `To`; the route already finds the call by CallSid for the `recording` step |
| 6 | `RecordingSource` tells a call recording (`DialVerb`) from a voicemail (`RecordVerb`) | VERIFIED | twiml/dial (`DialVerb`), api/recording `source` values include `DialVerb` and `RecordVerb` |
| 7 | `record` with several `<Number>`s ringing at once records the leg that answers | NOT FOUND | twiml/dial does not say; the build relies only on CallSid being the parent leg (row 4). Go-live check on a real account |
| 8 | `recordingTrack` (`inbound`, `outbound`, `both`; default `both`); `trim` | VERIFIED (not used) | twiml/dial; `trim` default stated as `do-not-trim` in text, no default in the table (DIFFERS inside the page; not used) |
| 9 | `<Say>` speaks text; `voice` takes Polly voices (the app already uses `Polly.Joanna`, EN145) | VERIFIED | twiml/say |
| 10 | Verbs run top to bottom, so `<Say>` before `<Dial>` plays the notice first | VERIFIED | twiml: the interpreter "starts at the top of your TwiML document and executes instructions (verbs) in order from top to bottom" |
| 11 | Media: append `.mp3` to the Recording URI; only when status is `completed`; HTTP Basic auth on every media URL | VERIFIED | api/recording. The page names an API key SID and secret; the app holds the Auth Token (same open go-live check as Task 83 verify row 57) |
| 12 | Delete: `DELETE /2010-04-01/Accounts/{AccountSid}/Recordings/{Sid}.json` → 204; only `completed`; metadata kept 40 days | VERIFIED (not used) | api/recording. Voicemails are not deleted at Twilio today (Task 83: the audio stays in the client's account, the id goes with the call row at 13 months); recordings follow the same rule |
| 13 | Call recordings default to dual-channel media; `<Record>` recordings are mono | VERIFIED | api/recording `channels` |

Build decisions from this table:
- `voiceAnswer`: when a number records calls, `<Say>` the notice first (it plays before the forward ringing and before the voicemail
  greeting), then `<Dial record="record-from-answer-dual" recordingStatusCallback=".../voice/recording" recordingStatusCallbackMethod="POST"
  recordingStatusCallbackEvent="completed" ...>`.
- The `recording` step stores `RecordingSource=DialVerb` as `recording_ref`/`recording_seconds`, anything else (RecordVerb) as the voicemail as
  today.
- Playback through the same authenticated route as voicemails (`/clients/<id>/calls/<id>/voicemail?part=recording`), the same 10 MB and
  20-second limits, nothing stored in Trifecta.
