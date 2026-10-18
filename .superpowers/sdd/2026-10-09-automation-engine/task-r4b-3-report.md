# Task R4b-3 report: call transcripts and a three-line AI summary per call (lane 1)

**Status: DONE_WITH_CONCERNS.** The whole build is committed on feat/automation-engine and is not pushed. The concerns are at the end. The first one, whether Twilio signs these webhooks, must be checked before go-live.

## Step 0: the two picked commits (C152 64d30414, C154 0fe514fd on fdf4ef48, plus ledger commit edb52264)

All four checks passed. The controller was messaged at once.

| Check | Result |
|---|---|
| typecheck | 0 errors |
| unit, whole suite | 5637/5637 passed, 250 files |
| pgTAP `supabase/tests/conversation_composer.test.sql` | 93/93, PASS |
| e2e `tests/e2e/conversations.spec.ts`, whole spec, under the lock (13:18:41 to 13:21:46) | 16/16 passed in 2.8 min, CPU average 88%; `demo:reset` done |

## Commits (feat/automation-engine, from edb52264, not pushed)

| Hash | Part |
|---|---|
| bbb92f79 | data: `call_transcripts` (migration, pgTAP, sweep fixtures, types) |
| 1caba35e | server: the Twilio request, the signed transcript route, the masking, the Haiku summary under the guards, the mocks, the test-only `ANTHROPIC_BASE_URL` |
| ab8e8318 | screens: CallNotes in the thread and on the contact timeline |
| 4dbb465c | e2e spec, plus a real space after the speaker label (found by e2e) |
| adbbf504 | test-helper fix outside this task (the Sunday-morning zone pick); see deviation 9 |

- **Size:** 36 files changed, 1498 insertions(+), 25 deletions(-).
- **Migration:** one, `20261018172436_call_transcripts.sql`, made with `npx supabase migration new call_transcripts </dev/null`. It was changed in place once before its first commit (the index became `(client_id, call_id)` so it covers the foreign key). It has run nowhere shared.
- **Functions:** no function is created or re-created. `send_gate`, `health_check`, `call_record` and `call_preview` are untouched.
- **Staging:** nothing under `.superpowers/`, `.claude/`, `docs/design/slogan-options.png`, `docs/screenshots/` or `scripts/walkthrough/` was staged. The temporary screenshot spec was never staged; it is kept as `design\mock-src\shots-r4b3.spec.ts.txt`.

## Verified first (live docs, WebFetch, 2026-10-18)

| Page | What it says that the build uses |
|---|---|
| https://www.twilio.com/docs/conversational-intelligence/api/transcript-resource | Create a transcript with `POST https://intelligence.twilio.com/v2/Transcripts`.<br>• `ServiceSid` and `Channel` are required, e.g. `{"media_properties":{"source_sid":"RE…"}}`; `CustomerKey` is optional and comes back in the webhook.<br>• Status: queued, in-progress, completed, failed, canceled.<br>• Recordings: up to 3 GB and 8 hours. Recordings under 2 seconds are not transcribed. One Transcript per Recording. Encrypted recordings cannot be transcribed.<br>• The webhook is "preferable to polling". |
| https://www.twilio.com/docs/conversational-intelligence/api/transcript-sentence-subresource | `GET …/v2/Transcripts/{GT}/Sentences`.<br>• `Redacted` defaults to true when redaction is on. `PageSize` defaults to 50, max 5,000.<br>• Each sentence has media_channel, sentence_index, transcript, confidence and more.<br>• The list key is `sentences`; the next page is `meta.next_page_url`. |
| https://www.twilio.com/docs/conversational-intelligence/api/service-resource | `POST /v2/Services` takes UniqueName (required), FriendlyName, AutoTranscribe, AutoRedaction, LanguageCode (default en-US, cannot be changed later), WebhookUrl and WebhookHttpMethod.<br>• DataLogging cannot be turned on through the API.<br>• The webhook body has account_sid, service_sid, transcript_sid, customer_key, event_type `voice_intelligence_transcript_available` and encryption_credential_sid.<br>• **The page says nothing about signing.** |
| https://www.twilio.com/docs/conversational-intelligence/onboarding | Covers 16 language codes. Create Transcript is for a specific recording; Auto Transcribe does every recording.<br>• "Conversation Intelligence (classic) isn't PCI compliant".<br>• Recordings from PCI-mode accounts cannot be transcribed.<br>• The webhook's content type and signing are not stated. |
| https://www.twilio.com/docs/conversational-intelligence | Describes "Conversation Intelligence (classic)". It names no deprecation date and no successor. Its tutorial uses `transcripts.create` with the Recording SID as `source_sid`. |
| https://www.twilio.com/docs/voice/twiml/record | `transcribe` covers only recordings of 2 to 120 seconds, "only supported in American English", is a paid feature, and works only on `<Record>` (voicemail). The page points to `<Transcription>` for live transcription. |
| https://www.twilio.com/docs/usage/webhooks/webhooks-security | "Twilio signs all HTTP requests to your app."<br>• A form body: HMAC-SHA1 of the URL plus the sorted parameters.<br>• A JSON body: Twilio adds `bodySHA256` (the SHA-256 of the raw body) to the URL and signs that URL. |
| https://www.twilio.com/docs/voice/twiml/dial | "The parent call will always be in the first channel and the child call will always be in the second channel" (dual-channel recordings). |
| https://www.twilio.com/en-us/voice/pricing/us | Conversation Intelligence batch transcription (post-call): **$0.024/min [A]**; streaming $0.027/min. Recording $0.0025/min. "Transcription" under call recording $0.05/min (the older one). |
| https://platform.claude.com/docs/en/about-claude/models/overview | `claude-haiku-5-5` is current: from $0.10 / $0.50 per million tokens, default effort medium. The call sets effort low. There is no server-side fallback on Haiku. |

**Choice: Conversation Intelligence Transcripts of the Recording resource,** for both answered recorded calls (`<Dial record>`) and voicemails. Why:
- One path serves both.
- It is not limited to 2 minutes or to American English.
- It does not need a TwiML change, so nothing new is recorded.
- It is billed to the client's own Twilio account at $0.024/min [A].

The old `<Record transcribe>` covers voicemail only, at most 2 minutes, in English only. AutoTranscribe stays off, so only what the app asks for is written out. Twilio's AutoRedaction is on.

## Built, file by file

### Data

**`supabase/migrations/20261018172436_call_transcripts.sql`** creates `public.call_transcripts`.
- **Columns:**
  - `call_id` (primary key: one transcript per call) and `client_id`;
  - `source_ref` (`^RE[0-9a-f]{32}$`) and `transcript_sid` (unique, `^GT[0-9a-f]{32}$`);
  - `status` (requested, done or failed), `failure` (a code), `body` (at most 60,000 characters);
  - `summary` (exactly three lines, at most 900 characters) and `summary_skip` (a code);
  - created_at and updated_at, with the set_updated_at trigger.
- **Checks:**
  - text exists only when the status is done;
  - a summary or a skip code exists only when the status is done;
  - a failure exists only when the status is failed;
  - a summary and a skip code never appear together.
- **Retention:** the foreign key `(client_id, call_id)` references `calls (client_id, id)` on delete cascade. The row goes with its call: the 13-month `calls_trim` and a deleted client's purge both take it. An index covers the key.
- **RLS and grants:** members read through `client_id = any(array(select private.accessible_client_ids()))`, exactly as they read calls. No money grant is needed (calls are not money). `authenticated` has select only; the service role has all four; anon has nothing.

### Server

- **`src/lib/calls/transcript-text.ts`** (pure). `transcriptText(sentences, direction)`:
  - sorts the sentences and puts each speaker's run on one line;
  - labels the lowest channel as the parent leg: a call in is `Contact:`, a call out is `Team:`; a voicemail (one channel) is `Contact:`;
  - masks every line with `stripSensitive` (cards and SSNs become `[removed]`);
  - stays within 60,000 characters [A], cutting at a line with "[The rest of the call is not shown.]".
- **`src/lib/calls/transcripts.ts`** (server-only):
  - `later(work)`: runs work after the answer (`next/server` `after`); with no request scope (tests) it runs at once.
  - `requestTranscript`:
    - inserts the row (a 23505 conflict means already asked, so nothing happens);
    - under 2 seconds it stores `failed` / `TOO_SHORT` and asks Twilio nothing;
    - finds or creates the account's Service, named `trifecta-call-transcripts`. It finds it by listing; a create that loses a race lists again. The webhook follows `APP_URL`;
    - `POST /v2/Transcripts` with ServiceSid, Channel and CustomerKey = the call id, then stores the GT id. A failure is stored as a code.
  - `receiveTranscript`:
    - reads the Transcript; not completed gives `TRANSCRIPT_NOT_COMPLETED`;
    - reads its Sentences (`Redacted=true`, PageSize 5,000, at most 5 pages [A], following `next_page_url` on the same path);
    - stores the masked text once (`update … where status = 'requested'`). Empty text stores `summary_skip NO_SPEECH`.
  - `summarizeCall`:
    1. status-only (funding or credit) gives `AI_PACK_EXCLUDED` before anything is read;
    2. it reads only a done transcript with no summary and no skip code yet, so a second run calls nothing;
    3. `ai_step_facts` then `aiBlocked`: AI_ADDON_NEEDED, AI_HEALTHCARE_EXCLUDED or AI_CAP_REACHED;
    4. no key gives AI_NOT_CONFIGURED;
    5. on a plan that counts (EN217), `usage_take('ai_messages', 1, false)` runs first; at the limit, AI_REPLIES_USED_UP;
    6. `runAiStep({kind: "call"})` on Haiku with the pack's never lines and jobs;
    7. `ai_usage_add` counts the cost, also for a refused or unusable answer;
    8. it stores the summary, or the AiError code.
  - It never throws. Logs hold codes and ids only.
- **`src/lib/ai/step.ts`:**
  - **New kind `call`:** model `claude-haiku-5-5`, no fallback or betas (no Haiku fallback exists). The schema is `{wanted, agreed, next_step}` and the task names the three lines.
  - **Inputs:** only `call.transcript` is sent (up to 40,000 characters [A]). Other kinds never send a transcript.
  - **Output checks:** each line is non-empty, at most 300 characters [A], with no line break, control character or link; an amount gives `AI_AMOUNT` (still counted). The result is the three lines joined.
  - **Test-only override:** `ANTHROPIC_BASE_URL` goes through `testBase` (refused in production unless it is Anthropic's own address, giving AI_NOT_CONFIGURED).
- **`src/lib/automation/step.ts`:** one type line, so the engine's AI kinds exclude `call`.
- **`src/app/api/hooks/twilio/voice/[step]/route.ts`:** in the `recording` step, `record` now returns the call id from `call_record`. After the recording or voicemail is stored, `later(requestTranscript(…))` runs with the client's own account and token.
- **`src/app/api/hooks/twilio/transcript/route.ts`** (new; outside the proxy; `maxDuration` 60):
  - The body is capped at 64 KB. A form body or a JSON body is taken; for JSON, `bodySHA256` must equal the body's SHA-256 (constant-time), else 403.
  - A `transcript_sid` that is not GT… gets 403.
  - **One cross-client lookup** (call_transcripts by GT id, joined to its call and its client's account). An unknown id, a client in Deleted, no account, another AccountSid, no Vault token or an unconnected account all get the same empty 200.
  - The signature is checked over `transcriptHookUrl()` plus the query, with form parameters (JSON: none). A mismatch gives 403 and counts as a refused webhook.
  - Only `voice_intelligence_transcript_available` on a requested row is handled. Then `receiveTranscript`, and the summary through `later`.
  - Errors go through `failedInside` and are watched; logs hold codes and ids only.
- **`src/lib/connectors/twilio/client.ts`:** host `intelligence` added. **`test-override.ts`:** the intelligence origin, and `ANTHROPIC_BASE_URL` (vendor Anthropic).
- **`.env.example` and `docs/go-live.md` section 11 (a):** `ANTHROPIC_BASE_URL` added to the "never in production" row.

### Screens

**`src/components/call-notes.tsx`** (client) shows one of these:
- **While writing it out:** "Writing out the call. This takes a minute or two." (or "the voicemail") as a polite `role=status` with a spinner (still when reduced motion is set).
- **A failure, in words:** "The transcript did not arrive." (after 30 minutes [A]), "The recording is too short to write out.", or "The transcript could not be made."
- **When done:**
  - "AI summary" (h3) as a `dl` with **Wanted / Agreed / Next step**;
  - or "Writing the AI summary." (status, for 10 minutes [A]);
  - or why there is none, from `transcriptView` in `words.ts`. The reasons:
    - No AI summary: AI is off for funding and credit clients / for healthcare clients;
    - No AI summary: this client's plan has no AI;
    - No AI summary: this month's AI spending cap is reached / written replies are used up;
    - No AI summary: AI is not set up yet;
    - Nobody spoke on this recording;
    - No AI summary: it could not be written for this call.
  - **Transcript:** a collapsed `<details>` with "N lines". It opens to a scrollable, focusable region "Transcript of the call", with the speaker in bold and a real space after it. Plain text only.
  - **Copy:** "Copy transcript" leads to the status "Transcript copied." or "Copy did not work. Select the text and copy it."

Where it is wired in:
- **`thread.tsx` CallEntry:** under the players, before the outcome buttons. `inbox.ts` `readThread` embeds `call_transcripts(…)` in the calls read, as the member.
- **`contact-sections.tsx` Timeline:** under the call line and its player. `load.ts` `timelineCalls` embeds the same columns and computes the view (`TimelineCall.notes`, optional).

Staff without the money grant see exactly what members see. RLS is the calls rule; there is no grant check.

### Workflow use (brief point 5)

The summary and the transcript are never placeholders. A unit test pins that no placeholder key names them, and that `{{call.summary}}` is `UNKNOWN_PLACEHOLDER`. Internal task or alert text with the summary was not added; the brief says "may". See deviation 6.

### Tests and mocks

- **`tests/integration/mocks/twilio.ts`** gains Intelligence:
  - `GET|POST /v2/Services`, with UniqueName unique per account, else 409;
  - `POST /v2/Services/{GA}`;
  - `POST /v2/Transcripts`: one per Recording, else 409; `failTranscript` makes the next ones fail;
  - `GET /v2/Transcripts/{GT}` and `/Sentences`, paged, recording the Redacted flag.
- **`tests/integration/mocks/anthropic.ts`** (new): the Claude stand-in for e2e. It records only the model of each request.
- **The e2e app server** gets `ANTHROPIC_BASE_URL` set to the stand-in (port 4692) and a test-only `ANTHROPIC_API_KEY` (`app-url.ts`, `playwright.config.ts`). The unit and integration configs point `ANTHROPIC_BASE_URL` at `127.0.0.1:9`. The test-config-overrides test enforces all three.

## Tests (exact counts)

### New tests

**pgTAP** `call_transcripts.test.sql` (36):
- RLS: the owner, assigned staff, unassigned staff, the other agency, aal1 and anon;
- members cannot insert, update or delete;
- every check (one per call; same-client foreign key; unique GT; RE and GT formats; status; no text or summary before done; three lines; summary xor skip; code shape; failure only when failed; ceiling; empty text allowed);
- the grants;
- retention: `calls_trim` takes the 14-month-old call's transcript, a deleted call takes its own, and `purge_deleted_clients` takes the client's while another client's stay.

**pgTAP fixtures:** `rls.test.sql`, `access.test.sql` and `schema.test.sql` gain the table in their fixtures, the policy-verbs list, the grant matrix and its description.

**Unit:**
- `ai/step.test.ts` +2: Haiku with no fallback, the whole transcript, three lines; empty, line break, link, too long and amount refused; a transcript never reaches another kind.
- `calls/transcript.test.ts` (11): speakers in and out, voicemail, masking, empty, the cut, every view state and reason, labels, no placeholder.
- `calls/call-notes.test.ts` (4): summary dl, collapsed transcript, text never markup, Copy, statuses, timeline.
- `admin-client-guard` and `proxy-matcher`: the new route.

**Integration** `call-transcripts.test.ts` (5, against the Twilio mock and a fake Anthropic client):
- one Service with this app's webhook, AutoTranscribe false, AutoRedaction true and en-US;
- one Transcript per call, with CustomerKey = the call id; a repeated recording callback asks nothing more;
- the callback refused (403) when wrongly signed or unsigned; an unknown GT or another account gets 200 and nothing happens;
- stored once, masked, with speakers; Sentences read redacted, once;
- the summary on `claude-haiku-5-5` from the masked text only (no 4111); `ai_usage` +1; a second run calls nothing;
- JSON callback: a changed body is refused and the right one is taken;
- pages; nobody spoke gives NO_SPEECH; a failed transcript is stored as such; under 2 s gives TOO_SHORT with no request; Twilio's 400 gives TWILIO_20001; the Service is found again;
- funding gives AI_PACK_EXCLUDED with nothing called; cap 0 gives AI_CAP_REACHED; an amount gives AI_AMOUNT (counted); Starter at the limit gives AI_REPLIES_USED_UP with nothing called;
- after every test, no log line holds a token, the words, the card, the summary or the caller.

**e2e** `calls-transcripts.spec.ts` (2):
- Twilio's signed requests record a call. The thread says "Writing out the call…". After the signed callback, the AI summary appears with three terms and three definitions, and the stand-in was asked once on Haiku. The transcript is collapsed, then opens with speakers and `[removed]` (no 4111). Copy gives "Transcript copied." and the clipboard holds it. The contact timeline shows the same. axe passes and nothing scrolls sideways at 390 on both pages.
- On a funding client, "No AI summary: AI is off for funding and credit clients.", the transcript shows, and nothing is sent to the stand-in. axe passes; 390 holds.

### The gate (each step once, in order, under one lock "R4b-3 full gate", 13:57:42 to 14:27:08)

| Step | Result |
|---|---|
| `supabase db reset`, `seed:packs` (13 packs), `demo:seed` | OK |
| `npm run test:db` | **6776 tests / 138 files, PASS** |
| unit | **5657 / 252 files passed** |
| `npm run test:int` | **772 / 77 files passed** |
| typecheck | 0 errors |
| lint | 0 errors, 3 warnings, all in ledger mock files. Mine (`r4b3-calls.mjs` NOW_WORDS) is fixed since; the other two are older. |
| build | compiled |
| `gen:types` | no diff |
| e2e: calls, calls-out, calls-browser, calls-transcripts, conversations, design | **68 passed, 1 failed, 1 did not run (70)** in 6.6 min. CPU average 68.6% over 108 samples. |
| `demo:reset` | done |

**The one failure** was conversations.spec `:544` "a demo agency's composer…" (the serial test after it did not run).
- **Not load (EN321):** a wrong value, not a timeout. The quiet-hours alert came instead of "Demo: not sent.", at 18:26 UTC on a Sunday.
- **Root cause:** `seedDemoConversation` and `seedComposer` in `tests/e2e/users.ts` pick the first zone where it is 11:00 to 17:59. At 18:00 to 18:59 UTC that is Los Angeles at 11, and Sunday's quiet hours run until 12:00. This is the same class as C154.
- **Fix:** the window starts at 12 (adbbf504).
- **Re-run:** conversations.spec whole, alone under the lock at 18:28 to 18:30 UTC (inside the failing hour): **16/16 passed**. `demo:reset` done.

### Focused runs before the gate (under the lock)

- calls-transcripts + shots: 3/3 on the 4th run. The first three failures were this task's own bugs:
  1. the spec's `after` and `status` requests had no `To` (403);
  2. the spec did not wait for the `after()`-scheduled request;
  3. the `getByText("Transcript", exact)` locator; then a missing real space after the speaker (a product fix).
- Integration and unit files ran alone throughout.

### Seen failing first

| Test | How it failed first |
|---|---|
| pgTAP `call_transcripts` | Planned 36, ran 0 (no table). Then 1 of 36: a fixture of mine gave 23505 instead of 23503; fixed with an extra call. |
| rls, schema and access sweeps | rls tests 7, 12, 68; schema 28, 29; access 5, 7, 10, 12. Fixed with fixtures and lists. |
| unit `ai/step` | 2 of 23 failed (AI_NO_ANSWER: the kind did not exist). |
| unit `calls/transcript` | The module was missing. |
| `test-config-overrides` (e2e row) | Failed until the e2e environment had the variable. |
| `docs/env-checklist` | 2 failed. |
| `admin-client-guard`, `proxy-matcher` | Each failed. |
| integration | 5/5 failed (`deadline` passed as a duration, not an epoch: TWILIO_TIMEOUT). Then 1/5 (a second run called the AI again). Both fixed in code. |
| e2e | As listed above. |

Written after the code, not seen failing: `calls/call-notes.test.ts`, and the placeholder test (nothing to make fail).

## Screenshots

- **Mocks first** (Operate; rendered by `design\mock-src\r4b3-calls.mjs` and `r4b3-render.mjs` from the R4a mock base): `design\mocks\r4b-3\mock-r4b3-thread-1440.png` and `mock-r4b3-thread-phone-390.png`.
- **Built** (`design\built\r4b-3\`, taken by the temporary shots spec): `r4b-3-pending-1440/390`, `r4b-3-thread-1440/390` (transcript open), `r4b-3-timeline-1440/390`, `r4b-3-funding-1440/390`.
- **Match:** the build matches the mock (summary card, collapsed transcript, Copy, "No AI summary…" for funding).
- **Impeccable detector** on `call-notes.tsx`: no findings.

## Deviations (and why)

1. **The summary is a new `runAiStep` kind `call` on Haiku.** The existing `summarize` is a free-form note on Sonnet; the brief asks for Haiku and three fixed lines. It still meets every `runAiStep` rule (fixed rules, guardrails, input as data, amounts and links refused, nothing logged).
2. **Twilio's AutoRedaction is on, as well as our own `stripSensitive`.** Spoken numbers that our regex misses (words, CVV) are redacted by Twilio before we read. The cost: names may be redacted in what we store and summarize. It is one form field to turn off.
3. **The work runs after the answer (`after()`), not in a job queue.** It needs no new infrastructure. A lost `after()` shows "The transcript did not arrive." after 30 minutes [A], or "could not be written" after 10 [A]. There is no retry or backfill (ponytail comment in transcripts.ts).
4. **The Service is found by listing its UniqueName.** Fetching by UniqueName in the path is not confirmed by the page. A create that loses a race lists again.
5. **Speaker labels are "Contact" and "Team",** from Twilio's channel order (parent leg first, verified) and the call's direction.
6. **No summary in internal task or alert text yet.** The summary arrives minutes after `call.ended` / `call.missed` fire, so a workflow step would need to wait for it. This is left for when the engine can read a call's summary (Task 103d's call grader needs that too).
7. **`TimelineCall.notes` is optional,** so the existing timeline fixtures are unchanged.
8. **A new test-only override, `ANTHROPIC_BASE_URL`,** and a fake key in the e2e app server. Before this, an e2e run with a real key in `.env.local` could have reached Anthropic from any AI step.
9. **The test-helper fix (adbbf504) is outside this task's scope.** It blocked this gate, it is one number in two lines, and it is the same class as C154.

## Ruling proposals (unnumbered)

- Transcripts use Twilio Conversation Intelligence (batch) for answered recorded calls and voicemails, not `<Record transcribe>`. Why: one path, no 2-minute or English-only limit, nothing new recorded. Cost: $0.024/min [A] on the client's own Twilio.
- Every recorded call and every voicemail is transcribed, with no per-client switch. Why: the brief asks for transcripts wherever there is a recording, and GHL transcribes by default. Cost: the client's Twilio bill (voicemails are always recorded). Renan may want a switch in the number's settings.
- A call summary is a `runAiStep` kind `call` on Claude Haiku 5.5. On a plan that counts, it takes one written reply (EN217). It is held by the dollar cap (EN218).
- The e2e app server always uses the Claude stand-in and a test-only key.
- e2e seed zones for text tests start at 12:00, not 11:00 (Sundays open at noon).

## Concerns

1. **Real Twilio is untested. Go-live checks:**
   - (a) whether Intelligence webhooks carry `X-Twilio-Signature`, and as a form or as JSON with `bodySHA256`. The pages are silent. If they are unsigned, every callback is refused and every transcript ends as "did not arrive";
   - (b) the Service list key `services` and the Service SID shape (checked only as two letters plus 32 hex);
   - (c) the `media_channel` numbering, and which leg is channel 1 on ring-my-phone and browser calls;
   - (d) what AutoRedaction replaces (names?), and whether it costs extra;
   - (e) the real time to a callback.
2. **Cost without an opt-in:** each recorded call and voicemail costs the client $0.024/min [A] at Twilio. The recording hint in number settings does not mention transcription yet (copy pass).
3. **HIPAA and PCI:** hipaa clients get no summary, but their recordings are still sent to Twilio Intelligence for the transcript (the brief keeps the transcript). Twilio's onboarding page says the classic product "isn't PCI compliant". Whether Voice Intelligence is HIPAA-eligible is not stated. For Renan and the lawyer packet.
4. **HIPAA test coverage:** the healthcare exclusion is covered by `aiBlocked`'s unit tests, not by an integration test. No pack carries the hipaa flag in the fixtures.
5. **A callback that arrives before the GT id is saved finds nothing.** Twilio's batch processing takes minutes, so this is not expected; the thread says "did not arrive" after 30 minutes.
6. **Other AI tests:** with a fake key in the e2e app server, an e2e spec that runs a real AI step on a client with AI would now reach the stand-in (or get no answer when it is not started), not `.env.local`'s key. No current spec does.
7. **Old lint warnings:** two warnings in ledger mock files (`98-batch1.mjs`, `partners.mjs`) predate this task.

## Lawyer packet note

Transcription and an AI summary of recorded calls and voicemails:
- in two-party-consent states, callers hear "This call may be recorded." and not "transcribed" or "summarized";
- voicemails are now sent to Twilio's transcription service;
- an AI (Anthropic) reads the masked transcript of non-funding and non-healthcare clients;
- Voice Intelligence's HIPAA and PCI status (concern 3).

None of this is a gate.
