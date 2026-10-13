# Task 83 verification: calls on the client's Twilio numbers (forwarding, voicemail, missed calls) checked against Twilio's own pages

Checked on 2026-10-13. Sources: twilio.com/docs and Twilio's Help Center (support.twilio.com / help.twilio.com) only. Docs pages were downloaded with curl and read as text; Help Center articles were read through the Help Center's own article JSON. No API was called. VERIFIED = a page says it; DIFFERS = a page says something different; NOT FOUND = no official page I read says it. Quotes are copied from the pages (each under 15 words). Rows already verified in `task-27-verify.md` (signature algorithm, Account, IncomingPhoneNumber basics) are referenced, not repeated.

Short names (all `https://www.twilio.com/docs/` unless noted): DIAL = `voice/twiml/dial`; NUM = `voice/twiml/number`; REC = `voice/twiml/record`; SAY = `voice/twiml/say`; TTS = `voice/twiml/say/text-speech`; TWIML = `voice/twiml`; CALL = `voice/api/call-resource`; RCRD = `voice/api/recording`; IPN = `phone-numbers/api/incomingphonenumber-resource`; WSEC = `usage/webhooks/webhooks-security`; HOOKOV = `usage/webhooks/webhooks-connection-overrides`; REQ = `usage/requests-to-twilio`; TROUBLE = `voice/troubleshooting`; HANG = `voice/twiml/hangup`; SVCAPI = `messaging/services/api`; ERR(n) = `api/errors/n`. Help Center (`https://support.twilio.com/hc/en-us/articles/`): H-FWD = `223132367`; H-LEGS = `223179868`; H-CID = `223180148`; H-13214 = `48555635637403`; H-REC = `360014252253`; H-TTS = `50491891659291`; H-APPERR = `223132427`; H-NOANS = `15274106349723`.

Counts: see the last section.

## A. TwiML `<Dial>` and `<Number>`

| # | Fact as the brief states it | What the official page says | URL | Status |
|---|---|---|---|---|
| 1 | Several `<Number>`s inside one `<Dial>` ring at once; the first to answer wins | NUM: "up to ten <Number> nouns within a <Dial> verb to simultaneously call all of them at once." "The first call to pick up is connected ... and the rest are hung up." | NUM | VERIFIED |
| 2 | A limit on how many numbers (brief caps forward_to at 3, its own choice) | NUM: "You can specify up to ten numbers within a <Dial> verb to dial simultaneously." The 3 is the brief's cap, inside Twilio's 10. | NUM | VERIFIED |
| 3 | (extra) Risk of simultaneous ring | NUM: a phone that "may pick up after a single ring" (office system, voicemail) can stop the others ringing. | NUM | VERIFIED |
| 4 | `timeout` is the ring time in seconds (brief: 10 to 60) | DIAL: "timeout's default value is 30 seconds, the minimum allowed value is five seconds, and the maximum value is 600 seconds." Brief's 10-60 sits inside. | DIAL | VERIFIED |
| 5 | (extra) Ring time is exactly `ring_seconds` | DIAL: "Twilio always adds a five-second timeout buffer to your <Dial>". A 20 s setting rings about 25 s. | DIAL | VERIFIED |
| 6 | `action` + `method`: Twilio requests the URL when the Dial ends; method default POST | DIAL: "Twilio will make a GET or POST request to the action URL (if provided) when the <Dial> call ends." method: "POST as its default value." | DIAL | VERIFIED |
| 7 | Parameters sent to `action` | DIAL table: DialCallStatus, DialCallSid, DialCallDuration, DialBridged (and RecordingUrl only if `record` is set). The standard call parameters (CallSid, AccountSid, From, To) also come on action requests (TWIML: after a verb "you've provided an action URL"). | DIAL; TWIML | VERIFIED |
| 8 | With `action`, the response TwiML takes over the original call; verbs after `<Dial>` never run | DIAL: "Twilio will continue the initial call after the dialed party hangs up." "Any TwiML verbs ... after this <Dial> will be unreachable". | DIAL | VERIFIED |
| 9 | `DialCallStatus` values: completed, answered, busy, no-answer, failed, canceled | DIAL: "completed, answered, busy, no-answer, failed, canceled". `answered` is only for a conference ("When calling a conference"), so a phone number never returns it. Brief's `after` rule (completed means answered true, anything else false) fits. | DIAL | VERIFIED |
| 10 | (extra) `completed` means a person picked up | DIAL: "The called party answered the call and was connected to the caller." CALL: a completed call "can occur when answered by ... even voicemail". So a forward number's own voicemail makes `completed`, i.e. `answered true`; no flag tells them apart on `<Dial>`. | DIAL; CALL | VERIFIED |
| 11 | `callerId`: a forwarded call can show the original caller's number | DIAL: "the dialed party sees the inbound caller's number as the caller ID." Default is the caller's number; the brief sets no `callerId`, so this is the behaviour. | DIAL | VERIFIED |
| 12 | `callerId` may be changed to which numbers | DIAL: "Either the To or From number ... Any incoming phone number you have purchased from Twilio ... Any phone number you have verified". | DIAL | VERIFIED |
| 13 | (extra) Conditions on a custom `callerId` | DIAL: for an inbound SIP call it "cannot be the To or From number"; H-13214: a `callerId` that is not E.164 and owned or verified is refused with "Error 13214: Dial: Invalid callerId value". | DIAL; H-13214 | VERIFIED |
| 14 | A forwarded call is guaranteed to show the original number on the receiving phone (carrier passthrough, spam labels) | No page promises carrier display. H-CID says only that inbound caller IDs "may have the Caller ID altered, or display a restricted number code", and the original number is a default, not a guarantee. | DIAL; H-CID | NOT FOUND |
| 15 | `answerOnBridge` | DIAL: default false; "answerOnBridge="true" will cause the inbound call to ring until the dialed number answers" (when `<Dial>` is the first verb). Brief's `voiceAnswer` leaves it false. | DIAL | VERIFIED |
| 16 | `answerOnBridge` changes what is billed or whether the caller leg is answered | No page says it. DIAL states only the ringing behaviour. | DIAL | NOT FOUND |
| 17 | `action` is still requested when the caller hangs up during the ring | Not stated. DIAL: "If the initial caller hangs up, the Twilio session ends". Brief's `status` step (a call that ended without reaching `after`) is the right net. | DIAL | NOT FOUND |
| 18 | Twilio calls the `action` URL with POST from a relative or absolute URL | DIAL attribute table: action "Relative or absolute URL", None by default. An `&` in the URL is written `&amp;` in the XML (DIAL example), so the brief's "every value XML-escaped" is right. | DIAL | VERIFIED |

## B. TwiML `<Record>` and `<Hangup>`

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 19 | `maxLength`: brief uses 120 | REC: "Integer greater than 1 and less than or equal to 14400 ... or 86400". "The defaults are 3600 seconds (one hour) for a normal recording, and 120 seconds ... for a transcribed recording." | REC | VERIFIED |
| 20 | `playBeep` | REC: default `true`; "If you set the value to false, no beep sound will be played." | REC | VERIFIED |
| 21 | `timeout` | REC: "end the recording after a number of seconds of silence"; default 5; 0 disables. Brief omits it, so 5 s of silence ends the voicemail. | REC | VERIFIED |
| 22 | `finishOnKey` | REC: default `1234567890*#`, "ie. any key will end the recording". Brief omits it, so any key press ends a voicemail. | REC | VERIFIED |
| 23 | `action`: requested when the recording is done; the call goes on with the TwiML returned | REC: "When recording is finished, Twilio will make a GET or POST request to this URL". Default is the current document URL, which loops; the brief sets `recordedUrl`. | REC | VERIFIED |
| 24 | Parameters that arrive on `action` | REC table: RecordingUrl, RecordingDuration, Digits ("or hangup if the caller hung up"), plus the standard call parameters. | REC | VERIFIED |
| 25 | `recorded` step stores `voicemail_ref` = the `RE...` id from the `action` request | The `action` table has no RecordingSid. RecordingSid is listed only for `recordingStatusCallback` (REC) and on the REST resource (RCRD). | REC; RCRD | DIFFERS |
| 26 | The `RE...` id is the last path part of RecordingUrl (so it could be parsed) | No page shows a sample RecordingUrl. RCRD shows only `.../Recordings/RE....json` for the REST `uri`, and says "append .mp3" to RecordingUrl. | REC; RCRD | NOT FOUND |
| 27 | `recordingStatusCallback` and its parameters | REC: AccountSid, CallSid, RecordingSid, RecordingUrl, RecordingStatus ("completed, failed"), RecordingDuration, RecordingChannels, RecordingSource. Event default `completed`; method default POST. | REC | VERIFIED |
| 28 | RecordingDuration on `action` is the voicemail length shown on the timeline | REC: on `action` it is before trimming: "To get a final accurate recording duration after any trimming of silence, use recordingStatusCallback." Trim default is `trim-silence`. | REC | VERIFIED |
| 29 | The file is playable at once when `action` arrives | REC: "The recording file may not yet be accessible when the action callback is sent." RCRD: media only when status is `completed`, else "Not Found". H-REC: `processing` can last minutes. | REC; RCRD; H-REC | VERIFIED |
| 30 | `.mp3` address | REC: "append ".mp3" to the RecordingUrl value" (default is WAV). RCRD: `GET .../Recordings/{Sid}.mp3` returns "audio/mpeg". | REC; RCRD | VERIFIED |
| 31 | `transcribe` (not used by the brief) | REC: default false; "Transcription is a paid feature."; "only supported in American English"; only recordings "greater than two seconds and less than 120 seconds". `transcribeCallback` gives TranscriptionSid, TranscriptionText, TranscriptionStatus, TranscriptionUrl. | REC | VERIFIED |
| 32 | A caller who hangs up during the greeting leaves no recording | H-REC: status `absent` when "too short to be processed" (Error 16101) or silent and the account deletes silent ones (16102). REC: `action` may report Digits=hangup. | H-REC; REC | VERIFIED |
| 33 | `<Hangup/>` is a valid answer to a Record/Dial `action` | HANG: "When receiving a Twilio request to an 'action' URL within <Gather>, <Record>, <Dial> ... return a response containing the <Hangup> verb". | HANG | VERIFIED |
| 34 | (extra) Legal note on recording | REC: "you need to comply with certain laws and regulations, including those regarding obtaining consent to record". Counsel point; matches the brief's "recording is not built". | REC | VERIFIED |

## C. TwiML `<Say>`

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 35 | `<Say>` language default | SAY: `language` default "en-US (English with United States locale)". | SAY | VERIFIED |
| 36 | `<Say>` voices | SAY: `voice` is `man`, `woman`, a Polly voice (`Polly.Joanna-Generative`) or a Google voice. "Twilio provides Basic voices at no cost"; the default "depends on your account-level Text-to-Speech settings". | SAY | VERIFIED |
| 37 | (extra) Cost of non-Basic voices | TTS: "Basic voices are free of charge." Others billed "in blocks of 100 characters". TTS says not to use Basic voices for production apps. The brief names no `voice`, so the client's account default applies (could be a paid voice). | TTS; SAY | VERIFIED |
| 38 | (extra) Bad voice and language pair | SAY: "may result in error and <Say> instruction failure". | SAY | VERIFIED |
| 39 | A length limit on `<Say>` text (brief caps the greeting at 300 characters, its own limit) | No limit stated on SAY or TTS. | SAY; TTS | NOT FOUND |

## D. Call statuses and status callbacks

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 40 | Call status values | CALL: queued, ringing, in-progress, canceled, completed, busy, no-answer, failed. TWIML adds `initiated` to CallStatus: "queued, initiated, ringing, in-progress, completed, busy, failed, no-answer, or canceled". | CALL; TWIML | VERIFIED |
| 41 | Status callback events initiated, ringing, answered, completed | CALL `StatusCallbackEvent`: "initiated, ringing, answered, and completed"; default "completed". This is a parameter of Create Call (outbound). | CALL | VERIFIED |
| 42 | A number's `StatusCallback` fires once, when the inbound call ends | TWIML: "After receiving a call ... and finally ending the call, Twilio will make an asynchronous HTTP request to the StatusCallback URL configured for the Twilio number". IPN has no event setting. | TWIML; IPN | VERIFIED |
| 43 | Ringing / answered events for inbound calls on a number | No page offers them for a number's `StatusCallback`. | TWIML; IPN | NOT FOUND |
| 44 | Parameters on the status callback | CALL: CallSid, AccountSid, From, To, CallStatus, ApiVersion, Direction, ForwardedFrom, CallerName, ParentCallSid, Caller, Called, plus `CallDuration` (seconds, terminal events), Timestamp, CallbackSource, SequenceNumber. | CALL; TWIML | VERIFIED |
| 45 | `Direction` for our calls is `inbound` (brief stores `'in'`) | TWIML: "inbound for inbound calls, outbound-api ..., outbound-dial for calls initiated by a <Dial> verb". The forwarded leg is `outbound-dial`. | TWIML | VERIFIED |
| 46 | A withheld caller shows a non-E.164 `From` | TWIML: "you may receive a string that contains anonymous, unknown, or other descriptions." Also: Twilio may "report the raw caller ID string". | TWIML | VERIFIED |
| 47 | `To` on the inbound request is the called Twilio number; `AccountSid` is the account | TWIML: "To: the phone number ... of the called party", E.164; AccountSid "Your Twilio account ID". | TWIML | VERIFIED |
| 48 | Order of callbacks | CALL: "no guarantee they will arrive in the same order." The brief's steps must not rely on order between `status` and `recorded`. | CALL | VERIFIED |
| 49 | Status callbacks need no TwiML | TWIML: "use status code 204 No Content or 200 OK ... and an empty <Response/>". | TWIML | VERIFIED |

## E. IncomingPhoneNumber (voice fields)

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 50 | Update parameters `VoiceUrl`, `VoiceMethod`, `StatusCallback`, `StatusCallbackMethod` on `POST .../IncomingPhoneNumbers/{Sid}.json` | IPN update lists voiceUrl, voiceMethod, statusCallback, statusCallbackMethod; methods "GET or POST and defaults to POST". Example body shows `"VoiceUrl"`, `"StatusCallback"`. | IPN | VERIFIED |
| 51 | Setting `VoiceUrl` alone makes Twilio use it | IPN: "The voice_url will not be called if a voice_application_sid or a trunk_sid is set." A number with an Application or Trunk ignores our `VoiceUrl`. | IPN | DIFFERS |
| 52 | Reading the number first shows what answers now | IPN fetch returns `voice_url`, `voice_application_sid`, `trunk_sid` for the number. | IPN | VERIFIED |
| 53 | Clearing `VoiceUrl` switches calls off | Pages disagree on what a number without one does. TROUBLE: "Without a Voice Request URL, this phone number is considered 'out of service' for inbound calls." H-TTS: "If a Twilio phone number does not have a custom Voice URL configured, Twilio assigns a default demo TwiML application" (Polly charges). | TROUBLE; H-TTS | NOT FOUND |
| 54 | A number on a Messaging Service keeps its own VoiceUrl (voice is per number, not per service) | The Messaging Service resource has only message fields (`inboundRequestUrl`: "when a message is received") and no voice fields. No page says outright that a service leaves voice alone. | SVCAPI | NOT FOUND |

## F. Recording resource (voicemail audio)

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 55 | Media address `.mp3` on the client's account | RCRD: `GET https://api.twilio.com/2010-04-01/Accounts/{AccountSid}/Recordings/{Sid}.mp3`. | RCRD | VERIFIED |
| 56 | The media needs credentials | RCRD: "Twilio enforces HTTP Basic Authentication for all media URLs." | RCRD | VERIFIED |
| 57 | Fetch with the account's Auth Token (what the app holds, Task 27) | RCRD names an API key: "Use an API key SID as the username and its API key secret as the password." REQ lists "Use your Account SID and Auth Token" as a valid sign-in for the API, but the media section does not say it works there. Test on a real account. | RCRD; REQ | DIFFERS |
| 58 | Public access can be enabled on recording media | None. RCRD says Basic auth is enforced "for all media URLs"; no public-access setting appears. | RCRD | DIFFERS |
| 59 | Deletion API | RCRD: `DELETE .../Recordings/{Sid}.json`, "returns HTTP 204 (No Content)"; "Only completed recordings can be deleted"; metadata kept "40 days"; "You will no longer be billed for storage". | RCRD | VERIFIED |
| 60 | Recording statuses | RCRD: "processing, completed, absent or deleted" (and in-progress, paused, stopped). Media for a deleted or absent one answers Not Found. | RCRD | VERIFIED |

## G. Webhook signing, timeouts, fallback

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 61 | Voice webhooks signed with `X-Twilio-Signature`, same algorithm as messaging | WSEC: "Twilio signs all HTTP requests to your app with an X-Twilio-Signature HTTP header." HMAC-SHA1 with the account auth token (see task-27 rows 1-6, 14). Sign over every parameter received. | WSEC | VERIFIED |
| 62 | Voice request timeout | HOOKOV: "Twilio imposes a hard upper timeout of 15 seconds on all call-related HTTP requests." | HOOKOV | VERIFIED |
| 63 | Connect and read limits | ERR(11205): "two 5-second attempts" to connect, "a total of 15 seconds to receive an HTTP response"; then "try your fallback URL, if one is specified." | ERR(11205) | VERIFIED |
| 64 | (extra) Retry default | HOOKOV: retry count `rc` default 1, retry policy `rp` default `ct` (connect failure only). | HOOKOV | VERIFIED |
| 65 | Fallback URL on the number | IPN: `voiceFallbackUrl` "when an error occurs retrieving or executing the TwiML requested by url"; `voiceFallbackMethod` default POST. ERR(11200): set one "ideally hosted on separate infrastructure". The brief sets none. | IPN; ERR(11200) | VERIFIED |
| 66 | No fallback and the primary fails | H-APPERR / TROUBLE: the caller meets "An application error has occurred" on the call. | H-APPERR; TROUBLE | VERIFIED |
| 67 | The number's fallback also covers a failing `<Dial action>` or `<Record action>` URL | Not stated. IPN's fallback is described for the TwiML requested by the number's `url`. | IPN | NOT FOUND |
| 68 | A non-2xx or slow answer is an error | ERR(11200): "non-2xx response, a connection failure, or a response it could not parse"; "Your server takes too long to respond". | ERR(11200) | VERIFIED |

## H. Cost notes (note only)

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 69 | Forwarded minutes are billed to the client's own Twilio project, two legs | H-FWD: "An inbound leg ... An outbound leg ... Each leg is billed separately to your Twilio project on a per-minute basis." Rounded up to the minute (US numbers: $0.0085 in, $0.013 out in the article's example). | H-FWD; H-LEGS | VERIFIED |
| 70 | Voicemail-only call is one inbound leg | H-LEGS: an inbound-only application "would only be a single inbound call leg". | H-LEGS | VERIFIED |
| 71 | A completed call is charged even when answered by voicemail | CALL: "Completed calls, regardless of the outcome, are charged against your project balance." | CALL | VERIFIED |
| 72 | Recordings cost storage until deleted | RCRD (delete): "You will no longer be billed for storage of those minutes". Rate not on the page. | RCRD | VERIFIED |

## Counts and what the build must do differently

Counts: VERIFIED 59, DIFFERS 4, NOT FOUND 9 (72 rows). Counted by script from the tables above.

What the build must do differently (DIFFERS and NOT FOUND rows only):

1. Row 25 (DIFFERS): the Record `action` request has no `RecordingSid`. In `recorded`, do not read an RE id from it. Set `recordingStatusCallback` on the `<Record>` (a new route step, or the same `recorded` route) and take `RecordingSid`, `RecordingDuration` and `RecordingStatus` from there; fall back to the REST list by `CallSid` if it never arrives. Row 26: do not parse the RE id out of RecordingUrl.
2. Row 51 (DIFFERS): `setNumberVoice` must read the number first. If `VoiceApplicationSid` or `TrunkSid` is set, `VoiceUrl` is ignored; either refuse with a plain message or clear that field in the same update (setting one deletes the other per IPN). Say it on the card.
3. Row 57 (DIFFERS): the media page documents an API key, not the Auth Token. The voicemail route uses the stored token (all the app holds) and must be tested against a real account (mock tests cannot prove this). If it fails, the connection needs an API key; the plan has none.
4. Row 58 (DIFFERS): no public-access setting exists; keep streaming through the authenticated route, as planned.
5. Row 29 (verified note, affects tests): the `.mp3` may be 404 or `processing` right after the call; the voicemail route answers a short "still processing, try again" instead of an error, and plays only when the recording is `completed`.
6. Rows 53 and 54 (NOT FOUND): what a number with a blank VoiceUrl does is unclear (out of service vs. a paid demo message). `setNumberVoice(off)` should store the previous `VoiceUrl` and restore it (or clear it only if it was empty) rather than blank it, and the card should not promise "calls stop" either way. That a Messaging Service leaves voice alone is not stated; the Task 27 live check should read back `voice_url` after adding a number to a service.
7. Rows 17 and 43 (NOT FOUND): `action` on caller hang-up and inbound ringing/answered events are not documented; keep the planned `status` (end of call) fallback as the only guarantee, and treat `after`, `recorded` and `status` as possibly out of order or missing (row 48).
8. Rows 14 and 16 (NOT FOUND): do not promise the owner that the caller's number shows on the forwarded phone, and do not claim `answerOnBridge` saves cost. Row 10 (verified): an owner's own voicemail answering counts as "answered"; say so in the settings text.
9. Row 39 (NOT FOUND): no `<Say>` length limit on the pages; keep the 300-character cap as the app's own limit. Name a `voice` (a Basic one such as `woman` is free, but Twilio says not to use Basic voices in production) so the client does not pay for the account default (row 37).
10. Row 67 (NOT FOUND): set `voiceFallbackUrl` on the number to a second TwiML that says the greeting and records, so a failed `in` step still reaches voicemail; do not rely on it for `after` or `recorded` errors. Return the voicemail TwiML or `<Hangup/>` fast: the hard limit is 15 seconds (row 62).
