# Task R4c-2 review: Auto-pilot with handover, business hours, the nonce and unlock count, auto-suggest

Reviewer: task reviewer (lane 1), 2026-10-22. Package: `9c6230e7..5947a97c` (feat/automation-engine), ledger commits excluded.
Read: the spec (R4c, Rules), the brief, Ruling EN354, the report (including "Pre-review fixes" and EN358), the package diff, and the
code it touches (`autopilot.ts`, `autopilot-rules.ts`, `hours.ts`, `suggest.ts`, `step.ts`, `one-off.ts`, `drain.ts`, `messages.ts`,
`ai-replies.ts`, `sms-inbound.ts`, the migration, the settings and thread components, `send_gate`/`scheduled_quiet_until` in the DB).
Accepted by the controller and not re-raised: a staff reply during a wait ends it with no handover; no auto-suggest while waiting; a failed
auto send counts toward the 3 a day; the broad handover keywords (EN354).

## Verdicts

- **Spec: not fully met (2 gaps).** Sections 1–4 of the brief are built as specified, with the deviations the report lists. Two
  requirements are not enforced on the unattended send: "Nothing AI-related is shown to the customer" (I1) and the output check for
  links (I2).
- **Quality: Needs fixes.** Critical 0, Important 3, Minor 10, Nit 1.

## What holds (checked)

- **Concurrency.**
  - A burst of texts gets one reply: `ai_reply_queue_add` moves `due_at` on each text, and the request id is keyed on the newest text.
  - Two sweeps at once (a probe, `Promise.all` of two `drainAiReplies`) gave 1 reply, 1 AI call and 1 take. The claim uses
    `for update skip locked` plus the lease.
  - `ai_reply_take` is keyed on the burst and refuses a lost lease (AR004).
  - `ai_reply_done` keeps a row that got a new text after the claim.
- **Nonce.** The nonce is inside the HMAC and bound to member, contact and channel. A unique partial index stops a second marked
  message; a reuse is recorded unmarked (23505). New marks always carry a nonce, and members have only SELECT on `messages` and
  `scheduled_messages`.
- **Unlock count.**
  - Only sent, delivered or demo messages count, one per nonce, so failed sends and edits do not inflate it.
  - Send later copies the nonce, so it counts once.
  - Rows from before the nonce follow the brief's rule.
- **Handover.**
  - One task per burst (an `engine_key` with the newest text id), the tag once, and the pause.
  - The pause holds until a staff reply, then 24 h more.
  - The 12-hour "late" handover follows EN358.
- **Cost.**
  - One Haiku call per burst. The plan's reply is counted once per burst, mutation-checked.
  - The dollar cap and the plan count are both checked before the call, and person, topic and limit hand over before any call.
- **Settings.**
  - `business_hours_set` and `ai_replies_set` require owner or admin (CR007 for staff, 42501 for another agency).
  - The UI disables writes for non-admins.
  - The AI switches flip at once and go back on a refusal (`setOn(before)`); the actions answer `true`.
- **Data.**
  - `message_begin` is re-created from its newest body (`20261014050227`): the diff is only the `auto` mark, and grants are restated.
  - The new definers use `search_path ''` and exact grants.
  - Member functions check membership: conversation access (CV001), client admin, or client access.
  - The queue is private.

## Findings

### Critical

None.

### Important

**I1. An Auto-pilot reply is never checked for AI or tool names before it goes to the customer.**
- Where: `src/lib/conversations/autopilot.ts:159-162`; `src/lib/ai/step.ts:253-255`.
- The output checks are LINK, CONTROL, length, `[removed]`, AMOUNT, then `replyProblem` (topic words and dates). `claimProblems`
  (TOOL_WORDS: "AI", "chatbot", "Claude", "ChatGPT", "CRM"…) is never run.
- `sendOneOff`'s `contentCheck` does not run it either: only `clientCopyProblem` does, and that is for status-only clients.
- The brief says "Nothing AI-related is shown to the customer". The global rule says every client-facing string passes `claimProblems`.
- Failure: the contact texts "are you a bot?" ("bot" is not a person keyword). The model answers "Yes, I'm an AI assistant for the
  shop, happy to help." It goes out as the business, unattended.
- Probe: with that answer, and with "This is our chatbot…", 1 text was sent each time and nothing was paused. `claimProblems` flags
  both ("AI", "chatbot" name a tool).
- Fix: `if (claimProblems(out.output).length > 0) return handover("checks")` after `replyProblem`. `claims.ts` is pure.

**I2. The link check misses links without a scheme, and email addresses and phone numbers pass.**
- Where: `src/lib/ai/step.ts:101` (`LINK = /https?:\/\/|\bwww\./i`), `:253`.
- The brief lists links among the output checks that hand over, "never a bad send". FIXED_RULES tell the model "Never write a link, an
  email address or a phone number", but nothing checks it after the call. Suggest reply has a person between the model and the
  customer; Auto-pilot does not.
- Failure: the model makes up the business's site or inbox, or an injected text pushes it there ("See acmehvac.com/prep",
  "Send photos to help@acmehvac.com"). That goes to the customer as the business's word. An undeclared link in A2P traffic can also get
  the number filtered by carriers.
- Probe: "See acmehvac.com/prep…", "Send photos to help@acmehvac.com…" and "Call 212 555 0199…" were each sent (1 text, no pause).
- Fix, for the autopilot kind (and arguably sms replies):
  - refuse a bare domain, e.g. `\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/\S*)?\b`, tuned so "a.m." and decimals pass;
  - reuse `suggest.ts`'s EMAIL and PHONE patterns on the output;
  - hand over with `checks`.

**I3. A staff reply that lands while the model is writing does not stop the auto send.**
- Where: `src/lib/conversations/autopilot.ts:104,132` (the staff check is read once, before the call); `:165` (the send);
  `supabase/migrations/20261020000632_ai_replies.sql:121-135` (`message_begin` takes the contact's send lock but does not look at it).
- Failure:
  1. A team member sees the text in the live inbox and answers about 60–120 s after it ("We can't do Sunday, I'll call you").
  2. The claim fired just before, and the Haiku call (1–20 s) is in flight.
  3. The AI's reply, written without the staff answer, still goes ("Sure, see you then!").
- The customer gets two answers that can contradict. The brief's "a staff member replies → Auto-pilot pauses" holds only for replies
  made before the claim's reads.
- Probe: a staff message inserted during the mocked AI call. Result: both messages exist, and the auto one went to Twilio.
- Fix (closes the race): pass the burst's newest text id in `p_send` (for example `reply_to`). In `message_begin`, for an `auto` send,
  under the `send:<contact>` lock it already takes, return `go: false` (a new reason, for example `STAFF_REPLIED`) when an outbound
  message with `sent_by is not null` exists for the contact with `id > reply_to`. Auto-pilot then returns `skipped`. Staff sends take
  the same lock, so the check is exact.
- A re-read just before `sendOneOff` only narrows the window.

### Minor

**m1. "What it used" over-claims the thread.**
- Where: `src/lib/conversations/autopilot.ts:178` and `src/lib/conversations/suggest.ts:37`.
- `ai_sources.messages` lists every non-empty message read from the database (up to 20). `replyInput` stops at THREAD_MAX (4,000
  characters), so the model may read fewer.
- Probe: 6 lines were read and 12 ids recorded. Staff see "The last 12 messages in this conversation" (G1 says sources are shown
  truthfully).
- Fix: have `replyInput` return the ids of the lines it kept, and store those.

**m2. Some bursts end with neither a reply nor a handover, so with Auto-pilot on nobody is told.**
- Where: `src/lib/conversations/autopilot.ts:182`; `:67` plus migration `:327`; migration `:369,:378`.
- The text stays in the inbox, unread, but no task or tag is made:
  - (a) a send-gate refusal after the call returns `skipped` and the row is deleted. In a probe, with five texts to the contact
    minutes earlier, the AI was called and counted, then nothing was sent, with no pause and no task. CAP_SMS and ZONE_NEEDED would
    do the same.
  - (b) after 3 tries that throw (for example a 6-minute Claude outage), `ai_reply_claim` deletes the row silently.
  - (c) a text that arrives during the AI call is folded into the answered burst. The next claim sees the AI's reply as the newest
    message and skips. In the probe, "Also, do you service boilers too?" was never answered or handed over.
- Fix: hand over (`unsure` or a new `blocked`) on a gate refusal and on the last try. For (c), compare the inbound ids since the
  reply's `ai_sources.messages`.

**m3. The date and time check misses relative times, and it hands over when the reply quotes the business's own hours.**
- Where: `src/lib/conversations/autopilot-rules.ts:43,47-51`; `autopilot.ts:161` (only `thread.messages` counts as held).
- "A technician can come by this afternoon" was sent (probe): "today", "this afternoon", "this morning", "this weekend", "noon" and
  "in an hour" are not matched.
- "We're open until 5:00 PM today", which is true from `business.hours`, was handed over as `unsure` (probe). So business-hours
  questions always hand over.
- Fix: add the relative words; count `input["business.hours"]` as held for times.

**m4. Money words: the burst and reply checks miss common phrasings.**
- Where: `src/lib/conversations/autopilot-rules.ts:27-28`.
- Not matched: "expensive", "cheap", "afford(able)", "rate(s)", "dollar(s)", "budget", "cash".
- On the reply side, "free" price claims are not matched either: "free of charge", "no charge", "at no cost", "for free".
- Failure: "is it expensive?" goes to the model, and "The first visit is free" is sent. "Money is never mentioned by the AI" then rests
  on the prompt alone.
- EN354 already chose a broad list; these extend it.

**m5. A self-contradictory model answer is sent.**
- Where: `src/lib/ai/step.ts:243`.
- `{action: "reply", reason: "unsure"}` (or "topic" or "person") is treated as a reply. Probe: sent, no pause.
- Fix: treat any reason other than `none` as that handover.

**m6. Send later: editing a scheduled suggestion keeps the mark "suggested".**
- Where: `src/lib/actions/messages.ts:173-190` and `scheduled_message_edit` (untouched); `src/lib/conversations/drain.ts:77`.
- The edited words go out labelled "Suggested by AI". The spec labels a reply that way only until it is edited.
- The count is not affected (suggested and edited both count).
- Fix: the edit sets `ai_assist = 'edited'` when the body changes.

**m7. The no-hours warning does not say what happens.**
- Where: `src/components/ai-replies-settings.tsx:79-82` against `autopilot.ts:143`.
- The warning says "No business hours are set, so Auto-pilot does not reply". Under EN358, every new texting conversation then waits
  12 h and is handed over as "late", with a task.
- Fix: say so, or refuse Auto-pilot (or skip the queue) while no hours are set.

**m8. The switches cannot be turned off once the client is no longer eligible.**
- Where: migration `:222-234`; `src/components/ai-replies-settings.tsx:47`.
- `ai_replies_set` re-validates whichever switch stays on: it refuses `(true, false)` and `(false, true)` when the client lost AI, and
  `(true, *)` once the count fell under 20. The UI disables both switches when the client is unavailable.
- Failure: a client whose AI add-on lapses keeps both switches on and can never turn them off. Auto-pilot comes back by itself when AI
  returns. The comment says "Turning a switch off is always allowed".
- Fix: validate only a switch going from off to on, and leave the off switch enabled in the UI.

**m9. The deal's internal stage name can reach the customer unattended (design question).**
- Where: `src/lib/conversations/autopilot.ts:119`.
- Auto-pilot reuses R4c-1's inputs, including `stage.name`. A contact who asks "where is my job at?" can get the internal label back
  ("You're at the Lost - too pricey stage").
- With Suggest reply a person reads it first; Auto-pilot has no person in between.
- Consider leaving `stage.name` out of the autopilot kind, or confirm it is wanted.

**m10. Test gaps (from the mutations that survived).**
- T1 and T18: a random request id, and no "already answered" pre-check, both pass all 16 autopilot int tests. "One reply per burst on
  a retried claim after a send" (crash or lost `done`) has no test.
- T9: the 23505 fallback that keeps `client_number` is untested.
- T15: the newest-message check is covered only through the staff pause.
- No test triggers a refusal of the AI switches, so the revert is unchecked (read, not run: no e2e).
- pgTAP does not cover the claim dropping a DND contact (S12); the int test does.

### Nit

- **n1.** A failed send consumes the suggestion's nonce (the mark is written before the provider call). A retry with the same proof is
  then unmarked, so the count can under-count by one. It never inflates.

## Mutations

Each mutation was reverted:
- TypeScript: `git checkout -- <file>`. `git status` was clean afterwards except the controller's `progress.md` and the existing
  `client-audits/`.
- SQL: injected as `create or replace` inside a copy of the pgTAP file's own transaction (rolled back). S12 was applied to the live
  engine DB for one int run, then restored byte-exact from the migration's bytes (CRLF kept, md5 of `prosrc` checked).

| # | mutation | result |
|---|---|---|
| S0 | identity (same body, `int`→`integer`), harness check | PASS (harness sound) |
| S1 | `ai_reply_claim` without the lease filter | killed (pgTAP 42) |
| S2 | `ai_reply_done` deletes even after a newer text | killed (pgTAP 44, 45) |
| S3 | `ai_reply_take` never reuses the burst's take | killed (pgTAP 48, 50) |
| S4 | `ai_reply_take` ignores the lease | killed (pgTAP 51, AR004) |
| S5 | `ai_unlock_count` any status | killed (pgTAP 20, 30) |
| S6 | `ai_unlock_count` without distinct | killed (pgTAP 20, 30) |
| S7 | `ai_replies_set` without AR002 | killed (pgTAP 22) |
| S8 | `ai_replies_set` allows a demo agency | killed (pgTAP 33) |
| S9 | wait without the 12-hour cap | killed (pgTAP 60) |
| S10 | claim never `late` | killed (pgTAP 61) |
| S11 | handover without `on conflict do nothing` | killed (pgTAP 69) |
| S12 | claim keeps a DND contact | survived pgTAP; killed by int (AI called: 1 ≠ 0) |
| S13 | `ai_reply_queue_add` does not move `due_at`/`queued_at` | killed (pgTAP 44, 45) |
| S14 | wait keeps `tries` | killed (pgTAP 56) |
| S15 | `message_begin` accepts any mark | killed (one_off_messages 24) |
| T1 | `requestId = randomUUID()` | **survived** (16/16) |
| T2 | no `late` handover | killed (int, 12 hours) |
| T3 | the model's handover ignored | killed (int, money/unsure) |
| T4 | `replyProblem` without the topic check | killed (unit) |
| T5 | no staff 24-hour pause | killed (unit, 2 tests) |
| T6 | `autoToday: 0` | killed (int, at most 3) |
| T7 | `[removed]` allowed for autopilot | killed (unit step) |
| T8 | nonce outside the HMAC | killed (unit suggest) |
| T9 | no 23505 fallback | **survived** (reply-suggest 5/5) |
| T10 | a late inbound text is queued | killed (unit sms-inbound) |
| T11 | drain drops the nonce | killed (int reply-suggest) |
| T12 | no dollar-cap check before the call | killed (int, used up) |
| T13 | a take on every try | killed (int, Claude does not answer) |
| T14 | quiet hours ignored | killed (int, quiet hours) |
| T15 | the newest-is-inbound check removed | **survived** (the staff tests pass through the pause) |
| T17 | Send later drops the mark | killed (int reply-suggest) |
| T18 | no "already answered" pre-check | **survived** (16/16) |

Probes (a temporary `tests/integration/zz-r4c2-review.test.ts` on the autopilot harness, deleted after):
- two sweeps at once: 1 reply, 1 AI call (holds);
- a staff reply during the call: both sent (I3);
- answers with "AI", "chatbot", a bare domain, an email address or a phone number: all sent (I1, I2);
- "this afternoon": sent; "open until 5:00 PM today": handed over as unsure (m3);
- reply with reason unsure: sent (m5);
- long thread: 6 lines read, 12 ids recorded (m1);
- a text during the call: never answered or handed over (m2c);
- a gate refusal after the call: no pause, no task (m2a).

## Tests run (focused, lane 1 stack 553xx; no Playwright, the e2e lock was not taken)

- pgTAP `ai_replies`, `one_off_messages`, `reply_suggest`: 3 files, 129 tests, PASS (baseline and again after all reverts).
- unit `conversations/autopilot`, `hours`, `suggest`, `ai/step`, `connectors/sms-inbound`: 5 files, 75/75.
- int `autopilot` 16/16 and `reply-suggest` 5/5 (21/21 after all reverts).
- Not run: the full suites, e2e, build, typecheck and lint (no code was changed).

---

# Re-review 1 (fix round 1: `5947a97c..7753b20e`, 14 commits; 2026-10-22)

Scope: the fix-1 package and the report's "Fix round 1" section, checked against each finding above, with probes and mutations. Lane 1
stack (553xx). No Playwright (the e2e lock was not taken; the report ran `conversations-autopilot.spec.ts` 4/4 at 7753b20e).

## Verdict

**Approved.**
- All 14 findings are resolved; I1, I2 and I3 hold under probes and mutations.
- New: Critical 0, Important 0, Minor 6, Nit 2. They are proposed as carries; none blocks.

## The three Important findings

**I1: resolved.**
- Every Auto-pilot answer passes `claimProblems` before the send (`autopilot.ts:177`), and an auto-suggestion that fails it is never
  stored (`:214`).
- Probe: "I'm an AI assistant…" is handed over as `claim`, nothing sent. Mutations R1 and R2 were killed.
- What still passes is outside TOOL_WORDS: see r1-4 and r1-5.

**I2: resolved for every text the AI writes.**
- `linkLike` (scheme, bare domain, email, phone) now refuses autopilot and SMS replies (`step.ts:257`).
- Probe: "acmehvac.com/prep", "help@acmehvac.com" and "212 555 0199" are handed over as `checks`. Uppercase, `.io`, `.co.uk`, `bit.ly`,
  punycode and "212.555.0199" are caught. "a.m.", "Dr.", decimals, "e.g." and short numbers pass.
- Mutations R3 and R4 were killed.
- Still passes, all obfuscated forms (r1-6): "acmehvac dot com", a fullwidth or ideographic dot, "1-800-FLOWERS", and spelled digits.
- The R4c-1 manual Suggest reply on email keeps the scheme-only check, and no Suggest reply runs `claimProblems`. A person reads and
  sends those, so they are out of this scope.

**I3: resolved; a staff reply no longer loses to an auto send under concurrency.**
- `message_begin` checks `reply_to` under the contact's `send:` advisory lock (`20261020000632_ai_replies.sql:149-152`).
- Every member send takes the same lock: the composer, Send later (`sent_by = created_by`) and email. In READ COMMITTED, the statement
  after the lock sees the staff row as soon as that send has committed.
- Probe, 8 rounds of a real `sendContactMessage` racing a sweep (random 0–60 ms offsets): the auto message never came after the staff
  one. The outcomes were 4 times staff-only (the auto was stopped) and 4 times auto-then-staff, both sent.
- The pgTAP and int race tests were killed by Q1 and R5.
- The one way a staff reply still loses is not concurrency: the shared text cap (r1-2).

## m1–m10 and n1

| finding | status | evidence |
|---|---|---|
| m1 | resolved | `threadIds` shares `kept()` with `replyInput`; R7 killed |
| m2 | resolved | (a) R8 killed; (b) Q4 killed by int; (c) R10 killed. See r1-3 (the words for a lost send) and r1-7 |
| m3 | resolved, with a regression | relative times caught; R11 and R12 killed. See r1-1 |
| m4 | resolved | words added; see r1-8 (`free to` untested, R13) |
| m5 | resolved | R14 killed |
| m6 | resolved | `scheduled_message_edit` diff against `20261017065032` is only the `ai_assist` case; grants restated (authenticated, as before); Q8 killed by int |
| m7 | resolved | copy matches EN358 (the conversation pauses after the first `late`, so "each text" really means each conversation's first; fine) |
| m8 | resolved | only off→on is checked; Q6 killed. See r1-8 (Q7: AR002 once the count fell, untested) |
| m9 | resolved | `autoInput` without `stage.name`; the keys stored match; R15 killed |
| m10 | resolved | T1, T18, T15, T9 and S12 re-run against the new tests: all killed |
| n1 | resolved | nonce released on a refused provider send, not on `unknown`; R16 killed |

## New findings

### Minor

**r1-1. The m3 fix lets appointment times through.**
- Where: `src/lib/conversations/autopilot-rules.ts:60-64`.
- Any time that appears in the week's hours is now "held", so a reply's 8:00 AM or 9:00 AM is held as an opening time. "today" is held
  while the business is open (the ponytail note).
- Failure: "A technician can be there at 8:00 AM." and "We can come today at 5:00 PM." are both sent (probe), where round 0 handed
  them over. The brief says dates and times the thread does not hold hand over.
- Fix: hold an hours time only when the reply talks about hours (`open|close|closes|hours`), or only the "until <closing> today"
  phrase.

**r1-2. Auto-pilot's replies use up the contact's daily text cap, so the person it hands over to may not be able to text.**
- Where: `send_gate` CAP_SMS (default `sms_per_day` 5, every purpose); `AUTO_PER_DAY` 3.
- Probe: 3 auto replies and 2 reminders in 24 h, then a `limit` handover. The owner's reply is refused: "The daily limit of texts, so it
  cannot go now. It can go Oct 23…".
- This needs a ruling. Options:
  - keep Auto-pilot under the cap with room left for staff (for example `AUTO_PER_DAY ≤ sms_per_day − 2`, or hand over when a send
    would leave fewer than 2 texts);
  - or exempt a member's reply to an inbound text from CAP_SMS.

**r1-3. The `blocked` handover says "nothing was sent" when the send may have gone.**
- Where: `src/lib/conversations/autopilot.ts:201`; `autopilot-rules.ts` HANDOVER_WORDS.blocked.
- A provider timeout or 5xx comes back as SEND_UNKNOWN; message status `unknown` means it may have gone.
- Probe: Twilio 500 → status `unknown`, task "Reply to Ana: a sending rule stopped its reply, so nothing was sent". A person may then
  answer twice.
- Fix: for SEND_UNKNOWN use its own words ("its reply may not have gone; check the thread"); SEND_FAILED is not a sending rule either.

**r1-4. Clients whose name contains a tool word always hand over.**
- Where: `autopilot.ts:177` (`claimProblems` on the reply).
- The model is given `business.name` and often uses it. Probe: "Thanks for texting Gemini Hair Studio!", "Hi from Claude's Bakery…"
  and "Copilot Auto Repair here…" each have 1 claim problem.
- Every such reply is handed over as `claim`. This errs on the safe side, but Auto-pilot is unusable for those clients.
- Fix: drop the client's own name from the text before the check, as `claims.ts` drops LENDER_NAME.

**r1-5. AI self-descriptions outside TOOL_WORDS still pass (needs a decision).**
- "I'm the shop's automated assistant" was sent (probe). "virtual assistant", "this is a bot", "I'm a language model" and the Cyrillic
  "АI" (the known ponytail in `claims.ts`) also pass.
- They pass the global rule as `claimProblems` defines it, but the brief says "Nothing AI-related is shown to the customer".
- Bot-disclosure laws (for example California SB 1001) may want the opposite. Lawyer packet: should Auto-pilot say it is automated
  when asked? If not, add these phrases to an autopilot-only check.

**r1-8. Test gaps (mutations that survived this round).**
- R6 `replyTo: 0` survives: no test has a staff reply older than 24 h followed by an Auto-pilot answer. Every such conversation would
  then be refused STAFF_REPLIED and skipped in silence.
- R9 STAFF_REPLIED handed over instead of skipped: survives (the race test checks no send, not the pause).
- R13: "free" with no `(?!\s+to)` survives ("feel free to" untested).
- Q2: any sender counts as staff, which survives pgTAP and int.
- Q5: the give-up handover even in a paused conversation, which survives pgTAP and int.
- Q7: AR002 checked again for Auto-pilot already on, which survives pgTAP.
- No e2e covers the m8 enabled-while-on switch or the revert on refusal.

### Nit

- **r1-6.** `linkLike` does not fold the text first (`claims.ts` uses NFKC), so "acmehvac．com" (U+FF0E) passes. "dot com", "[at]",
  vanity and spelled numbers also pass. Only a sender who injects them gets them back.
- **r1-7.** The give-up handover in `ai_reply_claim` (migration `:372-384`) checks `ai_pause is null` but not the 24-hour staff pause. So with
  auto-suggest on, 3 Claude failures in a staff-paused conversation become an Auto-pilot "could not answer after 3 tries" handover and
  task.

## Mutations (re-review 1)

Each was reverted:
- TypeScript: `git checkout -- <file>`.
- SQL: in a copy of the pgTAP file's own transaction (rolled back). For the int runs, applied to the live engine DB and restored from
  the migration's exact bytes. At the end every function in `20261020000632_ai_replies` was checked against the DB by md5 of `prosrc`:
  all 13 match.
- `git status` at the end: only the controller's `progress.md` and the existing `client-audits/`.

| # | mutation | result |
|---|---|---|
| R1 | Auto-pilot without `claimProblems` | killed (int) |
| R2 | auto-suggest without `claimProblems` | killed (int) |
| R3 | texts back to the scheme-only check | killed (unit step, 2) |
| R4 | `linkLike` without DOMAIN | killed (unit link-like, step) |
| R5 | `replyTo: MAX_SAFE_INTEGER` | killed (int race) |
| R6 | `replyTo: 0` | **survived** (24/24) |
| R7 | `threadIds` lists every id | killed (unit suggest) |
| R8 | a gate refusal → skipped | killed (int blocked) |
| R9 | STAFF_REPLIED → handover | **survived** |
| R10 | no `crossed` handover | killed (int) |
| R11 | hours never held | killed (unit) |
| R12 | no CALENDAR guard | killed (unit) |
| R13 | "free" anywhere | **survived** |
| R14 | reply with a reason sent | killed (unit step) |
| R15 | `stage.name` kept for Auto-pilot | killed (int) |
| R16 | the nonce kept on a refused send | killed (int reply-suggest) |
| T1, T18, T15, T9 (again) | round 0's survivors | all killed |
| Q0 | identity (harness) | PASS |
| Q1 | `message_begin` without the staff check | killed (pgTAP 27) |
| Q2 | the staff check counts any sender | **survived** (pgTAP, int) |
| Q3 | `reply_to` optional | killed (pgTAP 26) |
| Q4 | no give-up handover | survived pgTAP; killed by int |
| Q5 | give-up handover even when paused | **survived** (pgTAP, int) |
| Q6 | `ai_replies_set` back to the old check | killed (pgTAP 35) |
| Q7 | AR002 for Auto-pilot already on | **survived** (pgTAP) |
| Q8 | the scheduled edit keeps "suggested" | survived pgTAP; killed by int |
| S12 (again) | the claim keeps a DND contact | killed (pgTAP 71, 72) |

29 mutations (not counting Q0): 23 killed, 6 survived (R6, R9, R13, Q2, Q5, Q7; all listed in r1-8).

Probes (a temporary int file and tsx scripts, deleted):
- two sweeps at once: 1 reply, 1 AI call;
- 8 concurrent staff and sweep rounds: never an auto after a staff reply;
- outputs:
  - "AI" → `claim`;
  - domain, email and phone → `checks`;
  - "automated assistant" and "dot com" → sent;
- Twilio 500 → `blocked` with "nothing was sent";
- the cap after a `limit` handover: the staff reply is held;
- detectors on 28 strings and the date check on 10 replies (results above).

## Tests run (focused, after all reverts)

- pgTAP `ai_replies`, `one_off_messages`, `reply_suggest`, `conversation_composer`: 4 files, 232 tests, PASS.
- unit `ai/link-like`, `ai/step`, `conversations/autopilot`, `hours`, `suggest`, `connectors/sms-inbound`, `automation/describe`: 7
  files, 113/113.
- int `autopilot` (24), `reply-suggest` (7) and `scheduled-messages`: 3 files, 36/36.
- Not run: the full suites, e2e, build, typecheck and lint (no code changed by the review).

---

# Re-review 2 (fix round 2: `7753b20e..85038a6d`, 8 commits; 2026-10-22)

Scope: the fix-2 package and the report's "Fix round 2" section against r1-1 to r1-8, under Rulings EN363 and EN364. The skips the
controller accepted (vanity and spelled digits, the m8 e2e, the bot-word check) are not re-raised. Lane 1 stack (553xx); no Playwright.
Before the review the live DB matched the migration (md5 of every function's `prosrc`).

## Verdict

**Approved.**
- r1-1 to r1-8 are resolved, r1-1 in part (see r2-1).
- New: Critical 0, Important 0, Minor 1, Nit 4. The Minor is proposed as a carry.

## r1-1 to r1-8

| finding | status | evidence |
|---|---|---|
| r1-1 | resolved in part | per sentence: hours hold a time or "today" only in a sentence about hours with no visit word. "A technician can be there at 8:00 AM" and "We can come today at 5:00 PM" hand over again; "We close at 5:00 PM today" goes (probe). V1 killed. Gap: r2-1 |
| r1-2 (EN363) | resolved | `message_begin` returns LAST_TEXT for an `auto` SMS when the count + 1 ≥ `sms_per_day`, under the send lock. The statuses match send_gate's `c_counted`, over 24 h, SMS only. The sweep hands over `cap`. W1, W2 and W4 killed by int (V3 too); W3 survived (n2) |
| r1-3 | resolved | `unknown` for SEND_UNKNOWN and `unsent` for the provider's refusals; only the rest are `blocked`. V4 and V5 killed |
| r1-4 | resolved | the client's own name is removed before `claimProblems`. "Gemini Hair Studio" is answered, and "…! I'm an AI helper." beside it still hands over (probe). V6 killed. See n1 |
| r1-5 (EN364) | resolved | the prompt says it is the business's automated assistant when asked, never names a model, vendor or tool, and never writes AI or chatbot. `claimProblems` still refuses those. V10 killed |
| r1-6 | resolved (within the accepted skips) | text folded (NFKC), ideographic dots, "(dot)", "[at]" and " dot com" are all caught (probe: 10 forms). V8 and V9 killed. See n4 |
| r1-7 | resolved | the give-up handover skips a conversation with a staff reply in the last 24 h; W5 killed (pgTAP 79, 80) |
| r1-8 | resolved | R6, R9, Q2, Q5 and Q7 now have tests. **Correction to re-review 1:** R13 was a false survivor. My mutation never applied: `sed` rewrote the CRLF file as LF, and the runner counted that as a change. The unit test already kills R13 (checked again with a literal replacement: 1 failed/21). The other round 0 and round 1 survivors (T1, T9, T15, T18, R6, R9) were checked: their mutations did apply |

## New findings

### Minor

**r2-1. The visit check still lets appointment promises through.**
- Where: `src/lib/conversations/autopilot-rules.ts:62` (VISIT, per sentence).
- An hours sentence with a promise in words outside VISIT holds the opening time. Probe (hours 8:00 AM–5:00 PM, a thread with no
  time), all passed:
  - "We open at 8:00 AM, and we can send someone out then."
  - "We open at 8:00 AM and our plumber can head over then."
  - "We open at 8:00 AM; someone will be at your place then."
  - "We're open today, so someone can swing by." ("today" held)
- Same backstop as r1-1. The prompt forbids these, and only a prompt slip gets here.
- Fix: test VISIT against the whole reply rather than the sentence, and widen it ("send someone", "head over", "swing by", "your
  place|home|house", "someone will").

### Nit

- **n1.** The own-name removal is a substring match without word bounds (`autopilot.ts:139`):
  - a client named "Chat" lets "chatbot" through;
  - "Pilot" lets "Copilot" through;
  - a one-letter name such as "A" strips every "a", so "AI" passes (probe).
  - Bounding the name with `(?<![\p{L}\p{N}])…(?![\p{L}\p{N}])` (flag `u`) closes this.
- **n2.** Two mutations survive:
  - W3: LAST_TEXT not counting `sending`. This only matters while a staff text is in its provider call.
  - V2: no sentence split. This is stricter, so it errs on the safe side.
  - No test covers either.
- **n3.** LAST_TEXT is checked after the AI call, so a `cap` handover still spends one Haiku call. Only one per conversation, since
  the handover pauses it. A pre-check of the same count before the call would save it.
- **n4.** Link-like text that still passes:
  - "acmehvac dot shop" (the spelled-out form only knows 9 top-level domains);
  - "acmehvac . com" (spaced dot).
  - "the dot com era" reads as a domain, which errs on the safe side.
  - Like the accepted skips, only a sender who writes it gets it back.

## Mutations (re-review 2)

The runner's "applied" check now strips carriage returns (that was the R13 fault). Literal replacements were done with a Python tool
that keeps line endings.

Each was reverted:
- TypeScript: `git checkout -- <file>`.
- SQL: inside the pgTAP file's own transaction. For int, on the live engine DB, restored from the migration's exact bytes.
- At the end every function in `20261020000632_ai_replies` matched the DB by md5, and `git status` showed only the controller's
  `progress.md` and the existing `client-audits/`.

| # | mutation | result |
|---|---|---|
| V1 | VISIT ignored | killed (unit) |
| V2 | no sentence split | **survived** (stricter) |
| V3 | LAST_TEXT → `blocked` | killed (int) |
| V4 | SEND_UNKNOWN → `unsent` | killed (int) |
| V5 | provider refusals → `blocked` | killed (int) |
| V6 | own name kept | killed (int) |
| V8 | no NFKC fold | killed (unit) |
| V9 | no "dot"/"(dot)" reading | killed (unit) |
| V10 | EN364 sentence removed from the prompt | killed (unit step) |
| R13 (again, applied) | "free" with no `free to` exception | killed (unit) |
| W1 | no LAST_TEXT | survived pgTAP; killed by int |
| W2 | `>` for `>=` (takes the last text) | survived pgTAP; killed by int |
| W3 | `sending` not counted | **survived** (pgTAP, int) |
| W4 | LAST_TEXT for any sender | survived pgTAP; killed by int (the staff text must go) |
| W5 | the give-up ignores a staff reply | killed (pgTAP 79, 80) |

15 mutations: 13 killed, 2 survived (V2, W3; n2).

Probes (tsx, deleted):
- the date check on 10 replies;
- `linkLike` on 12 forms;
- the own-name claims check on 7 name and text pairs (results above).

## Tests run (focused, after all reverts)

- pgTAP `ai_replies` (92), `one_off_messages`, `reply_suggest`, `conversation_composer`: 4 files, 244 tests, PASS.
- unit `ai/link-like`, `ai/step`, `conversations/autopilot`, `hours`, `suggest`, `connectors/sms-inbound`, `automation/describe`: 7
  files, 115/115.
- int `autopilot` (28), `reply-suggest` (7) and `scheduled-messages`: 3 files, 40/40.
- Not run: the full suites, e2e, build, typecheck and lint (no code changed by the review).
