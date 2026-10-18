# Task R4b-3 review: call transcripts and a three-line AI summary

**Verdict: Needs fixes.** 0 Critical, 3 Important, 9 Minor, plus EN325 (already ruled) in the fix round.

- **Reviewed:** bbb92f79, 1caba35e, ab8e8318, 4dbb465c and adbbf504 on feat/automation-engine (task-r4b-3-package.diff); the brief, the report, the spec R4b and Rules sections, rulings EN213, EN217, EN218, EN321 and EN325; mocks/r4b-3 and built/r4b-3.
- **Skills loaded:** security-review, claude-api, impeccable (critique).
- **Tests run:** none. `e2e.lock` was held for the whole review ("lane 2 Task 101 implementer, Step 0 (C158 picks): db reset, unit, build, hq+conversations e2e", from 14:31:03). The brief allows no runs under someone else's lock, so the counts below come from the report and were not re-run by me.

## Verified live (2026-10-18)

| Source | What it says | What it means here |
|---|---|---|
| twilio.com/docs/usage/webhooks/webhooks-security | "Twilio signs all HTTP requests to your app with an X-Twilio-Signature HTTP header." No product is named as an exception. A JSON body is signed through a `bodySHA256` query parameter. | The route's two shapes (form, or JSON with bodySHA256) are the documented ones. |
| twilio.com/docs/conversational-intelligence/api/service-resource, and the onboarding page | Nothing about signing. Onboarding's "signature of the Webhook request body" link points to the body's field list, not to a cryptographic signature. The list key is `services`; the examples show a `GA` sid. | Concern 1 cannot be closed from the docs. |
| Same onboarding page | Redaction removes Address, CVV, City, Country, CreditCard, CreditCardExpiration, DOB, **Date**, Email, **Name**, PhoneNumber, SSN and ZipCode. There is no bank-account or routing entity. The fields cannot be chosen one by one. Classic "isn't PCI compliant". | Bears on I-2 and on deviation 2. |
| twilio.com/en-us/changelog/conversational-intelligence-voice-rtt-video-hipaa-eligible0 | Conversational Intelligence for **Voice** has been HIPAA eligible since 2025-09-30, under a BAA. | Answers half of concern 3. |
| claude-api skill (models cached 2026-10-06) | `claude-haiku-5-5` is the current Haiku, at $0.10 / $0.50 per MTok. Effort `low` is valid. Haiku has no server-side fallback. | The "call" kind's model id, effort and no-fallback choice are all correct. |

## Rulings on the deviations

1. **The new runAiStep kind `call` on Haiku: Accept.** It has a fixed three-field schema, takes only `call.transcript` as input, refuses amounts, links and line breaks, and keeps the fixed rules and the guardrails. That is the right reading of the spec's "summarize, Haiku".
2. **Twilio AutoRedaction on: Accept for now, as the safe default.** It is the only defense against numbers spoken as words, CVVs and expiry dates. The catch is that Twilio redacts **Name and Date** too, so "Agreed: a visit Thursday 8 to 10" may come out as "[DATE]". Go-live check 1(d) must look at one real redacted transcript. Renan then decides whether clients that are neither status-only nor hipaa read `Redacted=false` and rely on our own masking (I-2). One form field does it.
3. **after(), not the engine queue: Accept, with I-1.** The engine queue is for workflow runs. Bending it for this is a bigger change than the problem needs. A bounded sweep (I-1) covers lost work.
4. **The Service found by listing its UniqueName: Accept,** plus M-2.
5. **Contact and Team from the channel order: Accept,** plus M-3 (a bug in how the parent channel is picked).
6. **No summary in internal task or alert text: Accept.** The brief says "may". Carry to Task 103d, which needs a call's summary in the engine anyway.
7. **`TimelineCall.notes` optional: Accept.**
8. **The `ANTHROPIC_BASE_URL` test-only override and a fake key in the e2e app server: Accept.** This is good hardening: before it, an e2e run with a real key in .env.local could reach Anthropic. The production refusal goes through `testBase`, as every other override does.
9. **adbbf504 (the seed window starts at 12): Accept.** I checked that the ten zones still cover all 24 UTC hours with a 12:00–17:59 window, both before and after the November DST changes (LA −8, London 0). The pick can never come back empty. It is the same class as C154, it is one number in two lines, and it blocked the gate.

## Rulings on the concerns

- **1. Unsigned callbacks.**
  - **Ruling: keep the X-Twilio-Signature check, and never accept an unsigned body.** Twilio's security page states it signs every request to your app, with no exceptions listed. The route already trusts nothing in the body but the GT id. It finds the row by that id, matches account_sid against the client's own account, checks the signature with that client's token, and then **fetches the text by SID from the client's own Twilio account**. That is already the "fetch by SID, never trust the body" design.
  - **What is missing is availability.** If the live webhook turns out to be unsigned, or signed in a way we compute differently, every transcript ends as "did not arrive". So I-1 adds a bounded sweep that fetches by SID. The webhook then becomes the fast path, and a mismatch delays transcripts by about 15 minutes instead of losing them.
  - **No per-account URL secret.** With the sweep in place it adds nothing.
  - Go-live check 1(a) stays as a check but is no longer a gate.
- **2. Cost without an opt-in:** covered by EN325 (in the fix round).
- **3. HIPAA and PCI:**
  - Voice Intelligence is HIPAA eligible (since 2025-09-30) under the client's BAA with Twilio. PCI: not compliant. Both go to the lawyer packet.
  - **Proposal for the controller (not ruled here):** EN325's switch defaults to **off** where the pack is hipaa, because the client must have a Twilio BAA that covers Intelligence. One condition.
- **4. No hipaa integration test: Accept.** `summarizeCall` uses `aiBlocked`, which is unit-tested, and no pack in the fixtures carries the hipaa flag.
- **5. A callback before the GT id is saved:** covered by I-1.
- **6. Other AI e2e specs now reach the stand-in: Accept.** It is the intended effect.
- **7. Old lint warnings: Accept.**

## Checked and found sound

- **Cross-client:** there is one lookup, by a unique GT id, joined to its own call and client. A client in Deleted, a missing account, an account_sid that is not the client's, or no token all get the same empty 200. A wrong signature gets 403 (the EN236 pattern). `scopedDb` handles everything after that.
  - The next-page URL is reduced to its path and query on Twilio's own host, so there is no SSRF.
  - The body is capped at 64 KB. The JSON hash is compared in constant time after a shape check.
  - Every write is scoped, and the FK `(client_id, call_id)` makes a cross-client row impossible (pgTAP 23503).
- **Idempotency:**
  - One row per call (PK, 23505 means "already asked").
  - The text is stored once (`where status='requested' … returning`).
  - Only the request that stored it schedules the summary.
  - `summarizeCall` re-reads `summary is null and summary_skip is null`, so a second run calls nothing (integration-tested).
- **Guards, in order:**
  1. status-only, before anything is read;
  2. `ai_step_facts`, then `aiBlocked` (add-on or tier, hipaa, dollar cap);
  3. a key;
  4. `usage_take('ai_messages', 1, false)` when `plan_counts`;
  5. the call;
  6. the cost is counted, refusals and bad output included.
  - Logs hold codes and ids only, and the afterEach test pins it.
  - Demo agencies cannot connect Twilio (connectTwilio throws EN004), so Trifecta's key is never spent for one.
- **The summary never reaches a customer:** no placeholder exists (pinned by a unit test), and only member screens read the summary.
- **RLS and grants:** the policy is the same as `calls_select`; authenticated has select only; the service role has all four; anon has nothing. The table is in the rls, schema and access sweeps.
- **Retention:** rows cascade from the call, so they follow `calls_trim` (status-only calls are kept for 5 years, and their transcripts with them) and `purge_deleted_clients`. pgTAP covers both.
- **The screens:**
  - Text is rendered as text only (the unit test pins escaped `<b>`).
  - The transcript sits in a collapsed `<details>`. Its scroll region is focusable and named. Copy has a status line.
  - The spinner is decorative and still under reduced motion.
  - axe passes and nothing scrolls sideways at 390 on both pages (e2e).
  - The build matches the mock. Copy is in plain words, with no vendor or model names.

## Important

**I-1. Nothing recovers lost work. A callback refused for its signature, one that arrives early, or a lost `after()` leaves a transcript at "did not arrive" for good, while Twilio has still billed the transcription.**
- **Where:** `src/lib/calls/transcripts.ts:33-41` (`later`, a ponytail comment with no upgrade path), `:75` (early callback) and `:113`; `src/app/api/hooks/twilio/transcript/route.ts:89`.
- **Failure scenario:** in production the Intelligence webhook arrives unsigned, or signed over another URL form, as concern 1 fears. Every callback gets 403, and every recorded call and voicemail on every client shows "The transcript did not arrive." after 30 minutes. Twilio has transcribed and billed each one at $0.024/min [A]. The same happens when Vercel drops an `after()` or the function is cut at maxDuration (M-4).
- **Fix: a bounded sweep in the existing per-minute engine tick** (`src/app/api/engine/route.ts`, after `runEngine`, inside its remaining budget, at most 10 rows a tick [A]):
  - **(a)** Rows with `status='requested'`, a `transcript_sid`, `created_at` older than 15 minutes [A] and younger than 24 hours [A]:
    - GET the Transcript with the client's own credentials;
    - `completed`: `receiveTranscript`, then `summarizeCall`;
    - `failed` or `canceled`: store failed;
    - otherwise: leave it.
  - **(b)** Rows with `status='done'`, no summary and no skip code, and `updated_at` between 10 minutes and 1 hour ago [A]: run `summarizeCall` (lost `after()`).
  - Move the 30-minute "did not arrive" to after the sweep window (24 h [A]), or keep 30 minutes and let a later arrival replace it. Pick one and say which.
  - **Tests:**
    - integration: a requested row whose callback never came is completed by the sweep; a done row with no summary gets one; a third sweep calls nothing;
    - unit: `transcriptView` timing.

**I-2. Bank account and routing numbers, and numbers spoken as words, are stored and sent to the AI unmasked.**
- **Where:** `src/lib/calls/transcript-text.ts:26`. `stripSensitive` covers only SSNs (dashed or spaced, or labelled) and Luhn-valid cards of network lengths. Twilio's redaction list has no bank or routing entity.
- **Failure scenario:** a funding client's caller says "routing 071000013, account 4822019377", or "four eight two two zero one nine three seven seven" if the recognizer leaves words.
  - The text is stored in `call_transcripts`, which every assigned staff member reads with no money grant.
  - For a status-only client it is kept for 5 years with the call.
  - Copy puts it on the clipboard.
  - The brief requires "card numbers, SSNs and other sensitive numbers removed".
- **Fix (transcripts only; the shared `stripSensitive` is not changed, so the SQL twin and the CR020 case table do not move):**
  - After `stripSensitive`, replace every run of **8 or more digits** with `[removed]`. Single spaces, dashes or dots between digits are allowed, the same joining CARD_PATTERN uses.
  - Before that, read a run of **8 or more number words** (zero, oh, one … nine, as words) as that run.
  - **Cost:** long order numbers are lost. Phone numbers are already removed by Twilio's redaction.
  - **Unit tests:** a routing number, a 10-digit account number, a card and an SSN said as words, `8 and 10` kept, `$1,500` kept.

**I-3. "Writing out the call. This takes a minute or two." never changes on screen. The thread and the timeline update only on a reload.**
- **Where:** `src/components/call-notes.tsx:15` and `:45`.
- **Why:** the inbox's Realtime subscription listens only to `conversations` (`src/components/conversations/live.ts:51`). A transcript or summary arriving does not touch that row. The e2e test passes only because it calls `page.reload()`.
- **Failure scenario:** an owner opens the thread right after a call and watches the spinner promising "a minute or two". Ten minutes later it still spins. The brief's "Transcribing… until the callback" is not met.
- **Fix:** in `CallNotes`, while `view.kind === "pending"` or `view.writing`, call `router.refresh()` every 20 s [A] in a `useEffect`, cleared on unmount or when the view settles. That covers the thread and the timeline in one place. Client state such as a composer draft survives `router.refresh()`.
- **Test:** a unit test with fake timers asserting refresh calls while pending and none when done. Drop the e2e reload loop, so the e2e test proves the update itself.

**EN325 (ruled; fix round).**
- **The switch:** a per-number "Write out recorded calls and voicemails", on by default where recording is on.
  - `requestTranscript` asks nothing when the switch is off, and no row is made, so the thread shows only the players.
  - Find the number from the call's `phone_number_id`, so browser and ring-my-phone calls out are covered too.
- **The hints:** the recording and voicemail hints say it is billed by Twilio to the client's own account, about $0.024 a minute [A].
- **The migration:** it re-creates nothing it does not need to and restates its grants.
- **Tests:** pgTAP for the column, integration for off meaning no Service and no Transcript, and e2e for the setting's label and hint.
- If the controller takes the hipaa-default proposal (concern 3), it belongs here.

## Minor

- **M-1** `src/lib/calls/transcripts.ts:113`: a callback that reads `queued` or `in-progress` (eventual consistency, a retried event) stores a **permanent** `TRANSCRIPT_NOT_COMPLETED`. Store failed only for `failed` or `canceled`; leave anything else requested, and I-1 picks it up.
- **M-2** `src/lib/calls/transcripts.ts:67`: an existing Service is fixed only when its webhook URL differs.
  - If someone turns AutoTranscribe on in the client's Twilio Console, every recording in the account is transcribed and billed (the webhook ignores the unknown GT ids).
  - If someone turns AutoRedaction off, Twilio's redaction stops silently.
  - Fix: compare `auto_transcribe` and `auto_redaction` too, and send all four fields when any differs.
- **M-3** `src/lib/calls/transcript-text.ts:15`: the parent leg is "the lowest channel **that spoke**".
  - On a two-channel call where the caller never speaks (hold, or the agent leaves a message), the team's channel 2 becomes "Contact".
  - Fix: take channel 1 as the parent (0 when any sentence carries channel 0) until go-live check 1(c) confirms the numbering, then hard-code it.
  - Unit test: only channel 2 spoke on a call in, labelled "Team".
- **M-4** `src/app/api/hooks/twilio/voice/[step]/route.ts:243`, with `maxDuration = 20` at :51.
  - The first transcript on an account runs a list, a create, a race re-list and the Transcript POST, at 5 s each, after the route's own work. That can pass 20 s.
  - A cut there leaves the row requested with no `transcript_sid` (I-1 cannot recover that), and Twilio may still bill.
  - Fix: raise the voice route's `maxDuration` to 60 (`after()` counts inside it) or bound the after-work to what remains. Note it in go-live.
- **M-5** `src/components/call-notes.tsx:30`: each call is a `<section aria-label="Call notes">`, so a thread with ten calls has ten landmarks with the same name. Axe's `landmark-unique` is best-practice, so it passes; a screen-reader user hears ten identical regions. Name each by its call (`Call notes, 4:12 pm`) or drop the landmark and label the card with its heading.
- **M-6** `src/components/call-notes.tsx:25`: where `navigator.clipboard` is undefined (an insecure origin, some embedded browsers), `writeText` throws synchronously. The status never says "Copy did not work…" and the click throws. Wrap the call in `try`.
- **M-7** Retention outside the app: the Twilio Transcript (unredacted with `Redacted=false`) stays in the client's Twilio account after `calls_trim` or the purge, as recordings do today. Add it to the lawyer packet and the go-live notes. Optionally DELETE `/v2/Transcripts/{GT}` once the masked text is stored; that is Renan's call, because it is the client's own account.
- **M-8** A transient AI failure (429, 5xx, 529, timeout) stores a **permanent** "could not be written". Accept for now and carry: if summaries go missing in practice, let the I-1 sweep retry transient codes once.
- **M-9** Copy: "The transcript did not arrive." leaves the reader with no next step. Add "Play the recording to hear the call."

## Carry (not this fix round)

- **R4c (Suggest reply):** if thread context ever feeds the AI, decide whether call transcripts and summaries are included. If they are, use the masked text only, and never for status-only or hipaa clients.
- **Task 103d:** the summary in internal task and alert text (deviation 6).

## Design critique (impeccable, Operate)

- **Matches the mock** at 1440 and 390: summary card first; a `dl` with Wanted, Agreed and Next step; transcript collapsed with a line count; Copy with a status line; the "why" line for funding.
- **Hierarchy:** the "AI summary" heading is xs and muted, right for a secondary card inside a thread. The 5.25 rem label column holds at 390 without wrapping the labels.
- **States:** pending, writing, the why line, failed, nobody spoke and too short are all written in plain words. Reduced motion is respected.
- **Gaps:** the open issues are I-3 (the state never moves), M-5 (landmark noise) and M-9 (no next step). There is no visual defect to fix.

## Fix round 1 list

1. I-1: the bounded sweep in the engine tick (requested rows fetched by SID; lost summaries), with tests.
2. I-2: transcript-only masking of runs of 8+ digits and 8+ number words, with unit cases.
3. I-3: `router.refresh()` every 20 s [A] while pending or writing; the e2e test drops its reload loop.
4. EN325: the per-number "Write out recorded calls and voicemails" switch and the cost hints (plus the hipaa default, if the controller rules it).
5. M-1, M-2, M-3, M-4, M-5, M-6, M-9.
6. Go-live and lawyer packet:
   - go-live check 1 (a) to (e) kept, with 1(a) no longer a gate;
   - Voice Intelligence is HIPAA eligible since 2025-09-30 under the client's BAA; not PCI;
   - M-7 (Twilio-side retention);
   - the AutoRedaction Name and Date effect for Renan (deviation 2).

Tests for the fix round: whatever each item names above, then the full gate under the lock, as EN321 defines it.
