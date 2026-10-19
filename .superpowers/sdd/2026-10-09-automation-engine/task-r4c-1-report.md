# Task R4c-1 report: "Suggest reply" in the conversations composer

**Status:** DONE_WITH_CONCERNS (all built and tested; the gate passed except two e2e failures outside this task, each file green when run alone; concerns below)

## Commits (on feat/automation-engine, unpushed)

- f840c5ae feat(ai): the reply kind on Claude Haiku 5.5 and Suggest reply's masked, whitelisted inputs, guards and proof
- eaf87aa9 feat(conversations): suggestReply under the AI guards, messages.ai_assist recorded on Send, 10 suggestions a minute per member
- 9ef12fc0 feat(conversations): Suggest reply in the composer, its label and replace question, and the staff mark on a sent suggestion
- f8e5c781 test(conversations): the e2e client texts through a Messaging Service; pgTAP's ten-a-minute check parses
- 91bc867d test(conversations): the Suggest reply action and the inbox page reach the service role only after the member's own reads
  (two reviewed lines in `tests/unit/admin-client-guard.test.ts`, ruling 54's list)

(The controller's chore(sdd) commits c1c20c72 and 6de72916 sit between them; not rebased, as told.)

## Per item

1. **The button** (`src/components/conversations/composer.tsx`). "Suggest reply" (outline, small, Sparkles icon) sits at the right of the
   Message label row, for Text and Email only (not on the Note tab, not when the channel is off). It is absent when the page's `suggest` is
   false. Pressing it:
   - fills the box with the suggestion; "Suggested by AI" (info chip) shows beside Message while the box holds exactly those words for that
     channel (derived, so any edit clears it); the status says "A suggested reply is in the message box. Edit it, then send."; focus moves
     to the box; the chip is in the box's accessible description;
   - on an unedited suggestion replaces it at once; on words of the person's own shows an inline group "Replace your draft?" with
     "Replace it" (focused) and "Keep my draft" (Escape too; focus returns to the button);
   - while writing: the button is disabled and reads "Writing a reply…" with a spinner (motion-safe), the status says the same, the message
     box is read only (aria-busy) and the Text/Email/Note radios are disabled, so nothing typed meanwhile is lost. A subject or CC typed
     meanwhile is kept (the fill uses the latest draft);
   - a refusal shows its words in an alert under the label row ("A reply could not be written. Try again or write your own.", "Your plan's
     AI replies for this month are used up.", the throttle's words) and leaves the box as it was.
   - The C152 flushSync caret path (`insert`) and the C158 IME guard (`onKeyDown`) are untouched.
   - Nothing goes out by itself: the suggestion only fills the box; Send is the person's.
2. **The server action** `suggestReply({ conversationId, channel })` in `src/lib/actions/conversations.ts`. The conversation (and its
   client's pack and name) is read under the member's session; none gives CV001's words, the same for another client's id, a staff member
   not assigned, and an id that does not exist (integration-tested).
3. **The inputs** (`src/lib/conversations/suggest.ts` `replyInput`, keys `REPLY_INPUT_KEYS` in `src/lib/automation/catalog.ts`):
   `thread.messages` (the newest 20 messages [A] that are not failed, blocked or undelivered, oldest first, "Contact:"/"Team:" lines, each
   masked with the transcript mask (`mask`, now exported from `src/lib/calls/transcript-text.ts`), each at most 1,000 characters [A], the
   newest lines that fit the step's 4,000 per value), `contact.first_name`, `stage.name` (the open deal's stage name only, newest deal),
   `business.name`. The pack's `never` and `jobs` go as guardrails and facts, as R4b-3 passes them. Never read: notes, calls, transcripts,
   summaries, other contacts, subjects or headers, phone numbers or emails.
4. **The AI call**: `runAiStep` kind `reply` on `claude-haiku-5-5` (verified current on 2026-10-18 at
   https://platform.claude.com/docs/en/about-claude/models/overview: Claude Haiku 5.5, API ID `claude-haiku-5-5`, retirement not before
   2027-10-07), no fallback (Haiku has none), structured output `{ text }`. The prompt: the thread lines are the customer's own words, the
   fixed rule that input is data only, reply as the business, short, plain, no promises of a price, date or time the thread does not hold,
   no placeholders, no signature; the fixed rules forbid links, amounts, emails and phones. Output checks: non-empty, at most 320
   characters [A] for a text (`REPLY_SMS_MAX`) or `DRAFT_MAX` for an email, no control characters, no links, AMOUNT refused (`AI_AMOUNT`,
   cost still counted).
5. **The guards** (as R4b-3's summary): a status-only client (funding, credit repair) is refused before anything else is read; then the
   member's throttle (`reply_suggest_take`, 10 a minute [A]); then `ai_step_facts` through `aiBlocked` (no AI, hipaa: the button is absent;
   the dollar cap: "Your plan's AI replies for this month are used up."); no key: absent; inputs; `usage_take 'ai_messages'` on a counted
   plan ("limit": the same used-up words); the call; `ai_usage_add` (a refused or unusable answer too). The page shows the button through
   the same `replyBlocked` (anything but "off") and `aiConfigured()`. Members who may send in the inbox: every member who reaches the client
   (owner, admin, assigned staff), which is who reads the conversation.
6. **The record**: `messages.ai_assist` (text, null, check in ('suggested', 'edited')). Send (`sendContactMessage`) takes an optional
   `suggestion: { text, proof }`; `assistOf` checks the proof (HMAC-SHA256 under `LINK_TOKEN_SECRET` with its own label, over the member,
   the contact, the channel and the trimmed words) and gives `suggested` when the sent words (trimmed) are the suggestion's, `edited` when
   they changed, null for no or a forged proof. `sendOneOff` writes it with the number and copies after `message_begin` (`OneOff.aiAssist`).
   The thread shows "Suggested by AI" (info chip, Sparkles) beside "Sent by" on such a message (`readThread` reads `ai_assist`). The
   customer never sees it; the words are never stored apart from the message itself; no prompt is stored.
7. **Cost hint**: none in the UI; the use counts against the plan's AI replies and the month's dollars like every AI step.

## Database

`supabase/migrations/20261018230736_reply_suggest.sql` (made with `npx supabase migration new reply_suggest </dev/null`):
- `messages.ai_assist` with `messages_ai_assist_check`. Members keep select only; the service role writes it. RLS unchanged.
- `private.reply_suggest_hits` (user_id pk, window_start, hits): one row per member, a fixed one-minute window; no API role has any right.
- `public.reply_suggest_take(p_client_id bigint) returns boolean`: security definer, `search_path=''`, `private.require_client_access`
  first (aal2; another client and a missing one both 42501 "client not found"), counts `auth.uid()` only, limit 10 in SQL (no argument a
  member could raise). Execute revoked from public, anon, authenticated, service_role, granted to authenticated.
- No function re-created; send_gate, call_record and health_check untouched. `database.types.ts` regenerated.

## Tests (new ones seen failing first)

- **Unit** `tests/unit/ai/step.test.ts` "reply" (5): Haiku with no fallback; 320/321 for a text, DRAFT_MAX/+1 for an email, the limit
  said in the prompt; empty, links, control characters refused, an amount AI_AMOUNT with its cost; the prompt treats the thread as data
  and promises nothing; only the reply keys go, each at most 4,000. Seen failing (5 failed) before the kind existed.
- **Unit** `tests/unit/conversations/suggest.test.ts` (9): the input lines and keys; masking; the 20-message window; the newest lines that
  fit 4,000, each line at most 1,000; missing first name and deal; `replyBlocked` (used up, funding, hipaa, no AI); the proof (suggested,
  edited, forged, another person, contact or channel, no secret). Seen failing (module missing) first.
- **pgTAP** `supabase/tests/reply_suggest.test.sql` (24): the column, its type, null, both values stored, two refused (23514); one select
  policy, members read and never write it; who reads which marks; ten a minute then refused, per member, the window starting again;
  another client, a missing client and aal1 all 42501 "client not found"; anon and service_role cannot run it; members cannot read the
  counts. Deviation: it was written after the migration was applied locally, so it was not seen failing.
- **Integration** `tests/integration/reply-suggest.test.ts` (4), against the Claude mock through ANTHROPIC_BASE_URL and the Twilio mock:
  the reply on Haiku from the masked thread only (no failed text, note, last name or phone), its cost counted; sent as given `suggested`,
  changed `edited`, by hand and forged null; email channel; a funding client, a hipaa pack and a client without AI: the "not available"
  words and no AI call; the cap and a counted plan at its limit: the used-up words and no AI call; another client's id = a missing id =
  an unassigned staff member's (CV001), no AI call; ten a minute, then the throttle's words. Seen failing (`suggestReply is not a
  function`) first. No log line holds the reply, the card number, the note, "Friday" or the phone.
- **e2e** `tests/e2e/conversations-suggest.spec.ts` (2): refused answer then error words; keyboard press fills the box with the label and
  the status; edit clears the label; second press asks, focus on "Replace it", Keep my draft returns focus, Replace it refills; edit and
  Send: "Sent.", the thread's staff mark, `ai_assist` = edited, one text to the Twilio mock; axe at each state; 390 holds. A funding
  client's composer has no button and the stand-in is not asked.

## Mocks and screenshots

- Mocks first: `LEDGER/design/mock-src/r4c1-suggest.mjs` and `r4c1-render.mjs`; PNGs in `LEDGER/design/mocks/r4c-1/`
  (`mock-r4c1-suggest-1440.png`, `mock-r4c1-suggest-phone-390.png`): the thread with a sent suggestion's mark, the filled composer, and
  the ready, writing, replace, error and used-up states. No sideways scroll at 390.
- Built: `LEDGER/design/built/r4c-1/r4c-1-{ready,error,filled,replace,sent}-{1440,390}.png`, from the temporary spec
  `LEDGER/design/mock-src/shots-r4c1.spec.ts.txt` (copied into tests/e2e for the run, then removed; never staged). They match the mocks.
  The "writing" state is not shot (the stand-in answers at once); its words and the read-only box are in code only, not in a test.

## Gate (under the lock, taken with an exclusive create, EN337; checked before each suite; 20:15:31 to 21:40:16)

Focused first: `reply_suggest.test.sql` 24/24 (after one syntax fix in the file); `conversations-suggest.spec.ts` 2/2 (after the seed
gained a Messaging Service: the first run's send failed TWILIO_NOT_CONNECTED, a fixture gap); the screenshot spec 1/1.

| Step | Result |
|---|---|
| `supabase db reset`, `seed:packs` (13 packs), `demo:seed` | OK |
| `npm run test:db` | **6810 tests / 139 files, PASS** |
| unit (`npm test`) | first run 1 failed / 5698: `admin-client-guard` (the two new service-role files need ruling 54 lines; added, 91bc867d); rerun **5698 / 253 files passed** |
| `npm run test:int` | **781 / 78 files passed** |
| typecheck | 0 errors |
| lint | 0 errors, 2 warnings, both in older ledger mock files (98-batch1.mjs, partners.mjs) |
| build | compiled |
| `gen:types` | no diff |
| full e2e | **396 passed, 2 failed, 24 did not run (422)** in 38.9 min |
| `demo:reset` | done |

**The two e2e failures** (not this task's code; neither file touches the composer's suggestion path):
1. `conversations.spec.ts:448` "a refused text … Send later shows Scheduled for": at 19:53 Chicago the test schedules for the next whole
   hour (20:00), which is inside the one-minute edit cut-off (CV004), so "Save" was refused with "about to go … can no longer be changed".
   A wrong value, not a timeout: a clock-edge bug in the test (same class as C154), when the run reaches it in the last ~7 minutes of an hour.
2. `workflows.spec.ts:1287` "a focused + or card is never hidden under the builder's header": at 1440 the focused card's top was 68 px,
   under the 131 px header. Not a timeout.
- The 24 that did not run are the serial tests after those two in the same two files.
- CPU after the run: 36 to 56% (5 samples); TextInputHost, Discord, Docker and Battle.net on top.
- **Each failed file alone, once, under the lock:** `conversations.spec.ts` **16/16 passed** (21:31 to 21:33); `workflows.spec.ts`
  **50/50 passed** (21:33 to 21:39). These cover the 24 that did not run. `demo:reset` done after.

## Deviations

1. **The action takes the conversation id and the channel.** The brief says "the conversation id only". The channel (text or email) is the
   composer's choice, not data: it sets the length limit and the prompt. It is an enum; nothing else comes from the browser.
2. **`REPLY_INPUT_KEYS` beside `AI_INPUT_KEYS`, not inside it.** `AI_INPUT_KEYS` is also the list of ticks a workflow's AI step offers
   (catalog.ts `ai_draft`/`ai_summarize` fields); adding `thread.messages` there would offer it in the workflow builder, which cannot read
   a thread. The reply's keys live in catalog.ts next to it and `runAiStep` whitelists them for kind `reply` only.
3. **No business hours are passed.** The data model has no business hours (only the contact's quiet hours and the client's closed days).
   See the ruling proposal.
4. **Send later does not record `ai_assist`.** Only Send now carries the suggestion; a suggestion scheduled for later is stored with null.
5. **pgTAP not seen failing** (see Tests).
6. **The proof uses `LINK_TOKEN_SECRET`** (with its own label "reply-suggestion", so a proof never reads as a link token). Without the
   secret nothing is recorded (null), and the suggestion still works.

## Concerns

- One server log line in the first focused e2e run, not seen again (the funding test alone, twice): `readThread` "could not load the
  contact (PGRST116)" while the second test opened its page. Both tests passed. Not reproduced; noted only.
- The status line keeps "A suggested reply is in the message box…" after the person edits the words (it is the last event's words, as
  "Sent." is); the label is what clears.

- The throttle is a fixed one-minute window: up to 20 in a burst across a minute's edge. Enough for a per-member cost brake.
- A proof can be replayed by the same member for the same contact and channel: it can mark later sends to that contact `edited`
  (never `suggested` unless the words are the suggestion's). R4c-2's unlock should count `suggested` and `edited` only on sent messages
  (status sent, delivered or demo) and may want one message per proof; see the ruling proposal.
- `ai_assist` is written after `message_begin`, with the number and copies, so a send that then fails keeps its mark; R4c-2 counts sent
  ones only.

## Ruling proposals (unnumbered)

- Ruling proposal: business hours for AI replies — add business hours to the client's settings before R4c-2 (Auto-pilot "replies within
  business hours" needs them anyway) and pass them to Suggest reply then — none exist today, and closed days alone would be a partial
  answer — cost: one settings section and one input key in R4c-2.
- Ruling proposal: R4c-2's unlock counts messages with `ai_assist` in ('suggested', 'edited') and status in ('sent', 'delivered', 'demo'),
  at most one per suggestion (a proof replayed by the same member counts once) — the proof is replayable within one contact and channel —
  cost: a nonce in the proof and a unique index, in R4c-2.
- Ruling proposal: Send later carries the suggestion too (scheduled_messages.ai_assist, copied to the message when it goes) — a suggestion
  scheduled for later is a suggest-mode reply as much as one sent now — cost: one column and two lines in the drain, small.
