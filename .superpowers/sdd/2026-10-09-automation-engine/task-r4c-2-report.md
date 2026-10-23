# Task R4c-2 report: Auto-pilot with handover, business hours, the suggestion nonce and unlock count, and auto-suggest

**Status:** DONE_WITH_CONCERNS. The code was written by the first implementer (stopped mid-gate 2026-10-19). A gate implementer rebased it
and ran the full gate once on 2026-10-22, under the lock. Every step is green except one int test: `engine-waits.test.ts`, "a recurring
wait resumes at the next Tuesday 9:00". That test is a calendar time bomb in Task 74's test (details under Concerns, item 1). It is not
R4c-2 code and was not changed.

## Rebase (Ruling EN357)

- `git rebase --onto origin/feat/lane2-c171m 891d641d feat/automation-engine`: no conflicts. C171 (9c6230e7, 3 commits) sits under R4c-2.
- R4c-2 does not re-create `health_check` or touch `release_safety.test.sql` or `tests/e2e/helpers.ts`.
- Migration order is correct: `20261019225124_health_check_new_job_grace` (C171) comes before `20261020000632_ai_replies` (R4c-2).
- Checked: `git diff 59989de8 HEAD -- . ':!.superpowers'` shows only C171's 3 files.
- The controller appended a line to the working-tree `progress.md` while the rebase ran. The pick of ce0e1a24 stopped because of it. The fix:
  1. saved the line;
  2. restored the file and continued the rebase;
  3. re-appended the line.

  It is still uncommitted in the working tree, as the controller left it.
- Backup branch: `origin/feat/lane1-r4c2b` = c3cdba2e, a new branch. No force push; feat itself was not pushed.

## Commits (feat/automation-engine, on origin/feat/lane2-c171m 9c6230e7; unpushed to feat)

| new | was | what it does |
|---|---|---|
| 6abde683 | c9e28701 | Data and rules. **Migration `20261020000632_ai_replies`:**<br>• `client_business_hours` and `business_hours_set` (owner/admin, at most 3 ranges a day, no overlaps).<br>• `messages.ai_assist` may be `auto`; `messages.ai_nonce` has a unique partial index; `messages.ai_sources`.<br>• `scheduled_messages.ai_assist`/`ai_nonce`.<br>• `ai_unlock_count`/`ai_replies_unlock`: one count per nonce; rows from before the nonce count once per member+contact+channel+local day.<br>• `client_ai_replies` and `ai_replies_set`: AR001 not for funding, credit-repair, hipaa, no-AI or demo; AR002 below 20.<br>• `conversations.ai_pause`/`ai_paused_at` and `conversation_ai_pause`.<br>• `private.ai_reply_queue`: add, claim with a 2-minute lease, done.<br>• `ai_reply_handover`: pause, tag `needs_a_person`, idempotent task.<br>• `conversation_suggestions` and `ai_suggestion_store`.<br>**Code:** `runAiStep` kind `autopilot` on Haiku with `{action, text, reason}`; `hours.ts`; `autopilot-rules.ts`; unit tests and pgTAP `ai_replies.test.sql` (plan 55). |
| 88ade79f | 739ddbfe | The suggestion proof becomes `<nonce>.<mac>` with the nonce inside the HMAC. A sent message stores the nonce. A nonce used a second time (23505) is recorded without the mark. Send later stores the mark and nonce on `scheduled_messages`, and the drain copies them over. Suggest reply gets `business.hours`. |
| 70649844 | 0471e346 | `handleInboundSms` queues the conversation: a fresh text only (10 min), no reminder C/R, and only when either switch is on. The engine tick runs `drainAiReplies` after Send later's drain. Auto-pilot then decides: hand over, or one AI call, then the checks, then `sendOneOff` through every gate with a per-burst request id, marked `auto` with its sources. Auto-suggest stores one suggestion. Integration tests in `autopilot.test.ts` (11). |
| 3a6186cb | f5310aec | UI:<br>• the Settings pages "Business hours" and "AI replies": switches, the unlock count "N of 20 suggested replies sent", disabled with the count when locked;<br>• the thread's "Sent by Auto-pilot" and "What it used";<br>• the pause note, plus "Pause Auto-pilot here" / "Turn Auto-pilot back on here" in More;<br>• the waiting "Suggested reply" card above the composer with Edit and Send;<br>• a nav entry. |
| 5122bbe5 | ff957c35 | e2e `conversations-autopilot.spec.ts` (4 tests); `users.ts` seeds; an inbound text read late is never answered (unit). |
| a55e9085 | 81f10c3c | The suggestion card gets a plain border with no side accent (impeccable detector). |
| 2b8c9b1b | 59b250e9 | The AI replies switches move at once and go back on a refusal. The settings actions answer `true` so the saved words show. |
| bc92623c | 59989de8 | The new tables follow the schema rules: `created_at`/`updated_at` with its trigger, an index per foreign key, writes by the service role. The catalog tests' fixtures and grant lists (access/rls/schema pgTAP) are updated. |
| 040a0f36 | ce0e1a24 | ledger only (drop before merge) |
| c3cdba2e | 49aac145 | ledger only (drop before merge) |

## Per section (from the code; checked by the tests below)

1. **Business hours.**
   - Weekly ranges are stored in the client's zone. Closed days count as closed, read the same way the send gate reads them, including yearly ranges across New Year.
   - Owners and admins edit them in Settings, Business hours.
   - Suggest reply and Auto-pilot get `business.hours` ("Open now, until 5:00 PM. Hours (zone): Monday …"). The key is left out when no hours are set.
2. **Nonce and unlock count.**
   - The nonce is inside the proof's HMAC, and a unique index allows one marked message per nonce.
   - Send later keeps the mark.
   - The unlock count follows the brief's rule. The settings card shows "N of 20 suggested replies sent".
3. **Auto-pilot.**
   - The switch is off by default and owner/admin only. It is refused in the database below 20 (AR002) and for status-only, hipaa, no-AI and demo clients (AR001).
   - The sweep claims due conversations after the 60 s settle time. It skips:
     - a contact that is STOP-ed, DND or opted out (dropped at claim, no AI spent);
     - a paused conversation;
     - a time outside business hours;
     - the contact's quiet hours.
   - It hands over before any AI call for:
     - a person keyword;
     - a money, price, funding or credit word;
     - 3 auto replies in 24 h;
     - the month's AI used up.
   - After the call it hands over for:
     - the model's `handover`;
     - a failed output check (link, amount, `[removed]`, length, empty);
     - a day or time the thread does not hold;
     - a money word in the reply.
   - A handover sets the pause and the tag `needs_a_person`. It also makes one task: for the contact's owner, or for each agency owner when the contact is unassigned.
   - A team member's message pauses Auto-pilot 24 h. A handover's pause lasts until a team member replies.
   - What is sent carries `ai_assist='auto'` and `ai_sources` (the input keys plus the thread's message ids, never the prompt).
4. **Auto-suggest.**
   - Its own switch, off by default.
   - One `reply` call per burst, counted. Nothing is sent.
   - The suggestion is stored with its nonce and shown above the composer while it is newer than the last message.

Mocks: `design/mocks/r4c-2/` (1440 and 390). Built screenshots: `design/built/r4c-2/` (12: hours, locked, on, auto, handover, suggestion,
each at 1440 and 390).

## Deviations (as built; for review)

- "3 a day" is a rolling 24 hours, not a calendar day.
- An unassigned contact's handover task goes to each **agency** owner (`agency_members.role='owner'`). The brief said "the client's owners".
- During the contact's quiet hours (inside business hours), Auto-pilot does not answer and the burst is let go (`ai_reply_done` removes
  it). The answer is not delayed until the quiet hours end. Auto-suggest may still write a suggestion. The migration comment on
  `ai_reply_claim` says "Auto-pilot waits", which does not match.
- A text read more than 10 minutes late (a poll catching up) is never queued. A reminder's C/R keyword text is never queued.
- Business hours have no overnight ranges (`closes > opens`) and at most 3 ranges a day.
- The model's `handover` with reason `none` counts as `unsure`.

## Gate (once each, on c3cdba2e; one lock held 14:25:28Z–15:38:43Z, holder "lane 1 R4c-2 gate")

| step | result |
|---|---|
| supabase | already up (engine stack, 553xx) |
| db reset | ok (35 s); then seed:packs (13 packs) and demo:seed ok |
| test:db | **146 files, 7055 tests, PASS** (187 s) |
| unit | **5802/5802** |
| int | **831 passed / 1 failed (832), 81 files** (1014 s). CPU 40% average over the run (33 samples, every 30 s). The failure is below. |
| int failure alone | `tests/integration/engine-waits.test.ts` run alone once: **6 passed / 1 failed**, the same assertion |
| typecheck | ok |
| lint | 0 errors, 2 warnings (unused vars in ledger mock scripts `design/mock-src/98-batch1.mjs`, `partners.mjs`; not app code) |
| build | ok |
| gen:types | no diff (the working copy's bytes matched HEAD's blob; only the line-ending form changed, restored) |
| full e2e | **430/430 passed** (48.3 min). CPU 74% average, max 100% (93 samples). It includes `conversations-autopilot.spec.ts` 4/4, `signing-fields.spec.ts` 3/3 (C168) and `grants.spec.ts:51` (C172 watch) |
| demo:reset | ok |

## Concerns

1. **The int failure is a calendar time bomb in Task 74's test, not R4c-2.**
   - The test: `engine-waits.test.ts:114`, "a recurring wait resumes at the next Tuesday 9:00 in the contact's zone".
   - The cause:
     - The test ticks with a fixed `NOW = 2026-10-14T15:00Z`, so the wait sets `next_run_at = 2026-10-20T16:00Z`.
     - That time is now in the real past. The engine's claim loop (`while (Date.now() < loopEnd)` in `run.ts`) claims due runs by the database clock.
     - So the same tick picks the run up again and completes it.
   - What it showed: received `completed` / `n_tag00001` / `next_run_at` = real time, where the test expected `active` / `n_wait0001` / 2026-10-20T16:00Z.
   - Not a timeout and not load (EN321: a wrong value, CPU 40%).
   - It fails alone. It would have started failing after 2026-10-20 16:00Z on any branch.
   - R4c-2 only adds `drainAiReplies` after that loop, and the sweep never touches enrollments. This attribution is reasoned; the file was not run on the base.
   - Fix (a carry): set `NOW` relative to the real clock, for example the next Wednesday 15:00Z after `Date.now()`, so the derived Tuesday is always in the future. Other fixed-date tests in that file may need the same.
2. **The quiet-hours behavior does not match the comment.** The deviation above: a burst during the contact's quiet hours is dropped, not
   delayed. Pick one: re-queue it for when the quiet hours end, or fix the comment.
3. **A retry can count a written reply twice.** `usage_take` (the plan's written replies) runs before the AI call. If Claude does not answer (a
   retryable error), the claim's lease runs out, and the next claim takes another reply for the same burst. This is small; it happens only on provider errors.
4. **An auto reply can stay unmarked.** `sendOneOff` writes `ai_assist='auto'` and `ai_sources` in an update after the send. If that update fails, the AI-sent message
   is unmarked (G1) and does not count toward the 3-a-day limit. The failure is only logged.
5. **The keyword lists are broad on purpose (EN354).** `estimate`, `quote`, `pay`, `agent` and "in person" all hand over. For trade clients (HVAC,
   plumbing), "can I get an estimate" will hand over often. This is safe, but the handover rate is worth watching after go-live.
6. **The new e2e spec does not use the shared axe helper.** `conversations-autopilot.spec.ts` (and 20 older specs) use their own `AxeBuilder`, not `helpers.axe`, which waits for
   transitions since C171 (C168). The new spec passed, but it misses that guard.
7. **The rebase hit a ledger write.** The controller wrote `progress.md` while the rebase ran (see Rebase). Nothing was lost.

## [A] numbers used

| value | where |
|---|---|
| 20 suggested replies sent unlock Auto-pilot (EN339) | `UNLOCK_AT`; `ai_replies_set` AR002 |
| 60 s settle time per burst | `SETTLE_SECONDS`; `ai_reply_queue_add` accepts 0–600 |
| 3 auto replies per conversation per rolling 24 h, and 1 per burst (request id per newest text) | `AUTO_PER_DAY`; `autoRequestId` |
| a team member's reply pauses it 24 h | `STAFF_PAUSE_MS` |
| a text is queued only while 10 min fresh | `AI_REPLY_WITHIN_MS` |
| 5 conversations claimed per tick; 3 s of tick time budgeted per claim | `AI_REPLY_BATCH`, `AI_REPLY_MS` |
| queue lease 2 min; given up after 3 tries without a done | `ai_reply_claim` |
| at most 3 business-hours ranges a day (21 a week) | `business_hours_set`, `MAX_RANGES` |
| reused from R4c-1 | `REPLY_SMS_MAX` 320, `THREAD_MESSAGES` 20, `INPUT_MAX` 4,000 per value |
| reused, existing | contact tags at most 50 |

## Cost notes ([A], estimated, not measured)

- One Claude Haiku 5.5 call per inbound burst when either switch is on, and none when a handover is decided before the call. Haiku 5.5 is
  $0.10 / $0.50 per million input/output tokens (`prices.ts`).
- Input is at most about 2,000 tokens (system prompt, a thread of at most 4,000 characters, the other keys). Output is typically a few hundred tokens,
  capped at 4,096.
- About $0.0005 per burst typical, about $0.0025 at most, or roughly $0.50 per 1,000 inbound bursts. Each call also takes one of the plan's AI replies.

## Ruling proposals (unnumbered)

- Accept R4c-2's gate on this run. The single int failure is the Task 74 calendar time bomb above (a wrong value, fails alone, not R4c-2 code).
  On green, feat moves 891d641d → the lane 1 head (minus the ledger commits as usual), as EN357 says.
- Carry: make `engine-waits.test.ts` independent of the calendar (concern 1).
- Carry: decide quiet hours for Auto-pilot (delay or drop) and make the comment match (concern 2).
- Carry: move `conversations-autopilot.spec.ts` (and the other own-`AxeBuilder` specs) to `helpers.axe` (concern 6).

## Go-live checks

- Staging: push migrations `20261019225124` (C171) and `20261020000632_ai_replies`. No new cron: the sweep runs inside the engine tick, so the real
  latency is the 60 s settle time plus the tick interval.
- Real Twilio: an inbound text queues the conversation, and the reply goes from the number the contact texted (`client_number`).
- Real Claude Haiku 5.5: the `autopilot` structured answer parses, and the handover rate on real threads.
- Lawyer packet: automated AI replies to inbound texts sent as the business (TCPA/A2P campaign use case; the business-hours limit).

## Pre-review fixes (2026-10-22, the coordinator's rulings on the concerns; on feat/automation-engine, unpushed)

| item | commit | what |
|---|---|---|
| 1 (C175) | 0744c926 | `engine-waits.test.ts`: the Wednesday (at least 1 day ahead) and the next Tuesday 9:00 in Los Angeles and Chicago come from the real clock, with Intl only (as C167). Red with the old fixed date: the gate's run and the run alone (14:47Z), `completed`/`n_tag00001` where `active`/`n_wait0001` was expected. Green 3 times: 7/7, 7/7, 7/7. |
| 2 (EN358) | 90407143 | A text while the business is closed or in the contact's quiet hours waits. `ai_reply_done(…, p_wait_until)` keeps it queued, due at the later of the opening and the end of the quiet hours, but never past 12 hours [A] after the burst's newest text. When both allow, it is answered, unless a team member replied since: then neither answered nor handed over. At 12 hours `ai_reply_claim` returns it as `late`, and it is handed over (reason `late`) with the usual task and tag. `ai_reply_claim` now returns `quiet_until` and `late` instead of `quiet`. The comment and the code agree. pgTAP: the morning answer and the 12-hour handover. Int: closed then answered the next morning; quiet hours then answered; late handover; a staff reply while waiting. |
| 3 | e98ba9e4, 5947a97c | The plan's written reply is taken once per burst. `ai_reply_take` is keyed on the burst's newest text id, under the claim's lease (new column `ai_reply_queue.taken_for`; AR004 when the lease was lost; its words in `describe.test.ts`). A retry after Claude did not answer reuses the take. pgTAP (same key once, new key again, lost claim). The int test was seen red on the old take (2 taken where 1 was expected), then green. |
| 4 | 0a9546f9 | `message_begin` (re-created from its newest body, 20261014050227, grants restated) writes `ai_assist='auto'` and `ai_sources` with the message, in the same claim under the contact's send lock, before the provider call. An Auto-pilot message can no longer be unmarked, and it counts toward the 3-a-day limit at once (the limit is read from these marks). A failed send keeps the mark (`message_finish` sets it failed). Any other mark there is refused (22023); a suggestion's mark is still set after the begin, as before. pgTAP was seen red on the old body (4 failures), then green. Int test: a Twilio failure leaves the message `failed`, marked `auto`, with its sources. |
| 5 | none | The handover keywords stay broad (EN354), as ruled. |
| 6 | f4fe3307 | `conversations-autopilot.spec.ts` uses the shared `axe()` from `tests/e2e/helpers.ts`. The 20 older specs are C176. |

Notes:
- The migration `20261020000632_ai_replies` was edited in place (unpushed, as C171 did).
- Readings of the rulings, for review:
  - "otherwise it hands over" is applied to the 12-hour case only. A team member's reply since means the burst is dropped with no task, because a person already answered.
  - While Auto-pilot waits, auto-suggest writes no suggestion for that burst (one AI call per burst).
  - The burst's age counts from its newest text.
  - A failed Auto-pilot send still counts toward the 3 a day.

Focused checks (on 5947a97c; db reset, seed:packs and demo:seed after the migration edits):
- pgTAP: 16 files, 808 tests, PASS. The files are `ai_replies` (74), `one_off_messages` (31), the 9 `engine_*` files, `access`, `rls`, `schema`, `release_safety` and `reply_suggest`.
- int: `engine-waits`, `autopilot` (16), `reply-suggest`, `scheduled-messages` and `payments-text-to-pay`: 5 files, 45/45.
- unit: 5802/5802. The first run had 1 failure: `describe.test.ts` needed AR004's words, fixed in 5947a97c.
- typecheck ok; lint 0 errors (the same 2 ledger mock warnings); gen:types no diff.
- e2e `conversations-autopilot.spec.ts` alone, under the lock: 4/4 passed (1.0 min; lock 16:51:53Z–16:53:16Z, after lane 2's C174 gate released it); demo:reset ok
- Not re-run: the full test:db, int and e2e suites, and build.

## Fix round 1 (2026-10-22; review `task-r4c-2-review.md`: 0 Critical, 3 Important, 10 Minor, 1 Nit; on feat/automation-engine, unpushed)

| finding | commit | what |
|---|---|---|
| I1 | 4ab24dd3 | Every Auto-pilot answer passes `claimProblems` (AI and tool names, promises, the funding claims), else it is handed over with the reason in the task (new reason `claim`). An auto-suggestion that fails it is never stored. Int test seen failing first. |
| I2 | 61ae79e6 | One shared detector, `src/lib/ai/link-like.ts`: a link, a bare domain, an email address or a phone number. A text the AI writes (Auto-pilot, or a suggested text) is refused for any of them, so Auto-pilot hands it over; other kinds keep the scheme check. Suggest reply's masking reuses its EMAIL/PHONE. Unit tests with the review's examples (and passes for a.m., decimals, dates, Dr., zip codes) seen failing first; int handover for each. No exceptions for the client's own link, phone or email: the brief allows none and FIXED_RULES forbid all four. |
| I3 | b331c50d | An Auto-pilot send carries `reply_to` (the burst's newest text). `message_begin`, under the contact's send lock, returns `STAFF_REPLIED` when a team member's message came after it. pgTAP and a race test (a staff message inserted during the AI call) seen failing first. |
| m1 | dcedb322 | `ai_sources.messages` holds the ids of the lines the AI read (`threadIds`, one loop with `replyInput`). Unit test seen failing first. |
| m2 | 8f6e9fe4 | (a) A gate refusal or a failed send after the call hands over (`blocked`; STAFF_REPLIED stays skipped). (b) A burst given up after 3 stopped tries is handed over by `ai_reply_claim` first (`failed`, Auto-pilot on, not paused). (c) A text that came in while Auto-pilot was answering hands over (`crossed`: the newest message is an Auto-pilot reply and no reply exists under this text's request id). Int tests seen failing first. |
| m3 | 041bd9f9 | Relative times (today, this afternoon or weekend, noon, in an hour, in 20 minutes…) are checked too. The business's own hours count as held for times and "today", never for a day or month name. `business.hours` says "Open now, until 5:00 PM today". Unit tests seen failing first. |
| m4 | 6f13147b | Added expensive, cheap, afford(able), rate(s), dollar(s), budget, cash, and "free" as a price (not "free to"). Unit tests seen failing first. |
| m5 | 4e28f0d8 | `{action: reply, reason ≠ none}` is that reason's handover. Unit test seen failing first. |
| m6 | 81c6c9e1 | `scheduled_message_edit` (re-created from its newest body, grants restated) marks a scheduled suggestion `edited` when its words change; a new time alone keeps `suggested`. Int test seen failing first. |
| m7 | b82ef7ac | The no-hours warning says each text waits 12 hours, then goes to a person as a task. The note and the handover list name the wait. Copy only, no test. |
| m8 | d127063f | `ai_replies_set` checks only a switch going from off to on, so an on switch can always be turned off. The UI leaves an on switch enabled. pgTAP seen failing first; the demo test now turns the switches on. |
| m9 | 0803b5e3 | Auto-pilot's input leaves out `stage.name`; auto-suggest keeps it. Int test seen failing first. |
| m10 | 4721d17d | Tests that kill T1, T9, T15 and T18, each checked by mutating and reverting (int autopilot 1 failed/23, 1/23, 1/23; reply-suggest 1/5). Plus pgTAP for S12 (the claim drops a DND contact). Not added: a UI test for the switches going back on a refusal (m10 was scoped to the four mutations). |
| n1 | 7753b20e | A refused send gives its suggestion's nonce back (the failed message keeps the mark), so a resend of the same words is marked and counted. Int test seen failing first. |

Notes:
- The migration `20261020000632_ai_replies` was edited in place again (unpushed):
  - new handover reasons `claim`, `blocked`, `failed`, `crossed`;
  - `scheduled_message_edit` re-created;
  - `message_begin` checks `reply_to`.
- The new code `STAFF_REPLIED` has its words in `describe.test.ts`.
- The `failed` handover words live in both `ai_reply_claim` (SQL) and `HANDOVER_WORDS.failed`; the int test asserts the task title against the TS words.

Focused checks (on 7753b20e; db reset and seeds after each SQL change):
- pgTAP: 8 files, 458 tests, PASS. The files are `ai_replies` (81), `one_off_messages` (34), `conversation_composer`, `reply_suggest`, `access`, `rls`, `schema` and `release_safety`.
- int: `autopilot` (24), `reply-suggest` (7), `scheduled-messages`, `payments-text-to-pay` and `client-messages`: 5 files, 58/58.
- unit: 5810/5810 in 258 files.
- typecheck ok; lint 0 errors (the same 2 ledger mock warnings); gen:types no diff.
- e2e `conversations-autopilot.spec.ts` alone, under the lock: 4/4 (1.1 min), lock 17:51:43Z–17:53:03Z, demo:reset ok.
  - The first start (lock 17:50:16Z–17:50:45Z) ran no test: `next dev` exited 1 on Next.js 16.4.0's own "agent upgrade nudge" (`node_modules/next/dist/lib/upgrade/nudge.js`).
  - That nudge prints a security-upgrade recommendation and tells the agent to retry, then to offer to run `next upgrade --agent=security`.
  - Not acted on: no upgrade was run or offered. The second start went through. Renan may want to look at the Next.js advisory.
- Not re-run: the full test:db, int and e2e suites, and build.

## Fix round 2 (2026-10-22; re-review 1 Approved, with 6 Minor and 2 Nit; on feat/automation-engine, unpushed)

| finding | commit | what |
|---|---|---|
| r1-1 | 5f4f7375 | The business's hours hold a time or "today" only in a sentence that states the hours as hours and promises no visit. "A technician can be there at 8:00 AM" and "We can come today at 5:00 PM" hand over; "We close at 5:00 PM today" goes. A time the thread holds is fine anywhere. Unit test seen failing first. |
| r1-2 (EN363) | b60b79db | `message_begin` refuses an Auto-pilot text that would leave 0 under the daily cap (LAST_TEXT: send_gate's CAP_SMS count, under the send lock). The sweep hands over (`cap`). Int test seen failing first: 2 reminders and 2 auto replies, the third hands over, then the staff text goes. |
| r1-3 | d77976c7 | SEND_UNKNOWN hands over as `unknown` ("its reply may have gone … check the thread"). SEND_FAILED, CONNECTION_INVALID, TEXT_TOO_LONG and ALREADY_FAILED hand over as `unsent`. Only a sending rule is `blocked`. Int test seen failing first (Twilio 500 and 400). |
| r1-4 | f7e5f088 | The claims check drops the business's own name first, so "Gemini Hair Studio" can be answered; an AI claim beside the name still hands over. Int test seen failing first. |
| r1-5 (EN364) | 88797072 | Auto-pilot's prompt: asked whether this is a person, a bot or an automated reply, it says truthfully that it is the business's automated assistant and that a person can reply; it never names a model, a vendor or a tool. `claimProblems` still hands over "AI" and tool names. Unit test seen failing first. |
| r1-6 (Nit) | 7f2946ec | `linkLike` reads the folded text (fullwidth dot and at sign), the ideographic dots, and a spelled-out "dot com" or "[at]". Unit test seen failing first. |
| r1-7 (Nit) | c1efbd71 | A burst given up after 3 tries is handed over only where Auto-pilot would answer: not in a conversation a person paused, nor within 24 hours of a team member's reply. pgTAP seen failing first. Also kills Q5. |
| r1-8 | 85038a6d | Tests for R6 (int: a staff reply from the day before), R9 (int: the race hands nothing over), R13 (unit, reply side), Q2 (pgTAP: a workflow's message does not stop it) and Q7 (pgTAP: Auto-pilot already on stays on when the count fell). Each mutation checked killed: R6 1 failed/28, R9 1/28, R13 unit 1/21, Q2 pgTAP #28, Q7 pgTAP #39, Q5 pgTAP #74–75 (r1-7 commit). |

Skipped, with why:
- r1-6: vanity numbers ("1-800-FLOWERS") and spelled digits. No detector reads them without refusing ordinary words; only a sender who injects them gets them back.
- r1-8: the e2e for the m8 switch (enabled while on), and the revert on a refusal. A refusal can't be reached from the UI without a race; m8 is covered by pgTAP.
- r1-5: an Auto-pilot-only check for "virtual assistant", "bot" or "language model", and the Cyrillic "АI". EN364 rules that saying it is automated is honest; the prompt forbids naming the technology. "AI" and the tool names stay refused by `claimProblems`.

Lawyer packet (EN364, not a gate): California's bot-disclosure law (Bus. & Prof. Code §17940, SB 1001). Does Auto-pilot's "automated assistant when asked" meet it, or must it disclose up front?

Notes:
- The migration `20261020000632_ai_replies` was edited in place again (unpushed):
  - new handover reasons `cap`, `unknown`, `unsent`;
  - LAST_TEXT in `message_begin`;
  - the 24-hour staff check in `ai_reply_claim`'s give-up.
- LAST_TEXT has its words in `describe.test.ts`.

Focused checks (on 85038a6d; db reset and seeds after each SQL change):
- pgTAP `ai_replies` (92) and `one_off_messages` (35): 2 files, 127 tests, PASS.
- int `autopilot` (28) and `reply-suggest` (7): 35/35.
- unit: 5812/5812 in 258 files.
- typecheck ok; lint 0 errors (the same 2 ledger mock warnings); gen:types no diff.
- e2e `conversations-autopilot.spec.ts` alone, under the lock: 4/4 (57 s), lock 18:25:18Z–18:26:31Z, demo:reset ok.
  - The first start (lock 18:24:48Z–18:25:08Z) again ran no test: Next.js 16.4.0's agent upgrade nudge stopped `next dev` (exit 1), the same notice as in fix round 1.
  - Its instructions (run `next upgrade --agent=security`, offer it to the user) were not acted on.
- Not re-run: the full test:db, int and e2e suites, and build.
