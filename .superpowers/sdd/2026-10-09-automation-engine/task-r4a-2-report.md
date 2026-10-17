# Task R4a-2 report: the Conversations composer (lane 1)

**Status: DONE_WITH_CONCERNS** (concerns at the end; the first is a process breach of Ruling EN268)

## Commits (branch feat/automation-engine, from f6777285, not pushed)

| Hash | Part | Subject |
|---|---|---|
| a8c262de | rules | feat(conversations): the composer's rules: text segments (GSM-7 and UCS-2), the counter, one shortener list with the template lint, CC and BCC, Send later and quiet-hours words |
| e65b13ca | data | feat(conversations): data: saved replies (snippets), Send later (scheduled_messages: schedule, edit, cancel, the claim), the number a text used, packs seed their saved replies |
| 117bfabd | packs | feat(packs): packs ship saved replies: five shared ones, merged by name, none that can go by text in a status-only pack; 11 packs bumped |
| 4031e89a | send path | feat(conversations): Send later and the composer's send: actions, a text from a chosen number, CC and BCC, the number a text came in on, the engine tick's drain |
| f89cc824 | screen | feat(conversations): the composer in the inbox, scheduled messages in the thread (Edit, Cancel), Settings, Saved replies |
| 9ce9c607 | fix | fix(conversations): the engine's cross-client calls include Send later's claim; a send no longer tells the list a count it did not change |
| 77fa926f | test | test(navigation): Settings, Saved replies opens and is marked current |
| 49f0b01b | test | test(conversations): the 390 composer test opens the thread alone and uses the switch as a person does |
| caea7439 | gate | test(conversations): access.test has a saved reply and a scheduled message per client |
| b8ee2905 | gate | fix(conversations): ruling 53's guard pins the drain's service-role uses; the pack version pins follow the bump |
| 75e25a8e | gate | test(packs): the HVAC pack is v14 on the Packs page and the client's header |
| e2a124f0 | after gate | fix(conversations): the Text channel follows the texting notice (a demo agency too); the thread pane scrolls when Send later outgrows it |

One migration: `20261017065032_conversation_composer.sql` (made with `npx supabase migration new conversation_composer </dev/null`). No new
dependency. Not touched: engine `step.ts`, the send gate's rules (`private.send_gate`, `message_begin`), the payments files. `run.ts`: one
import and one call line. Nothing staged under `.superpowers/`, `docs/design/slogan-options.png`, `docs/screenshots/`, `scripts/walkthrough/`.

## 1. The composer (`src/components/conversations/composer.tsx`, in the thread in place of the contact page's form)

- **Text / Email**: a radio group ("Send by") that starts on `conversations.last_channel` (a call counts as a text). A channel the contact
  cannot take is disabled, with the reason beside it, tied by `aria-describedby`: "Text is off: no phone number", "they opted out of texts"
  (`contact_texts_stopped`), "Do not disturb is on for texts/email" (`contact_dnd`), "texting is not connected" (the same `sendingReady` the
  page's notice reads), "Email is off: no email address". Both off: the composer says so instead of showing a form.
- **Text**: "From" lists the client's numbers (`phone_numbers`); the default is the number this contact last texted with (the newest
  message's `client_number`), else the first. The counter (`counterWords`) reads "1 text · 98 left" or "3 texts", `aria-live="polite"`. A
  public short link shows "Carriers often filter texts with public short links. Use the full address."
- **Email**: "From <the connected address>" (Gmail's or Resend's `connections.account_ref`), Subject prefilled "Re: <last email subject>",
  "Add CC or BCC" opens two fields (comma-separated, checked by `addressList`, at most 10 each; errors under their field).
- **"/" snippets**: the message box is a `combobox` (`aria-autocomplete="list"`, `aria-expanded`, `aria-controls`, `aria-activedescendant`)
  over a `listbox` "Saved replies" that follows the text after a "/" at the start of a word (name and folder, the replies for this
  channel or both, 8 at most). Arrow keys move, Enter inserts, Escape closes, a click inserts and keeps focus. The inserted text stays
  editable; placeholders are filled at send, as today.
- **Send** (button, Ctrl+Enter or Cmd+Enter): `sendContactMessage`, the same `oneOffAction` → `sendOneOff` path with every gate. A refusal
  shows the gate's words in an alert above the composer and the text stays. A refused text whose email may go offers "Write it as an email".
- **Send later**: a `datetime-local` "Date and time (Chicago time)" (the client's zone), said in words under it ("Goes Tomorrow 9:00 AM,
  Chicago time"), never in the past. A text in the contact's quiet hours is not stored: "That time is in this contact's quiet hours for
  texts. The next allowed time is …" and a button "Schedule for <that time>". Stored, the thread shows it: "Text to Dex · Scheduled by
  <email>", a dashed bubble, "Scheduled for Tomorrow 9:00 AM, Chicago time" (with "(moved: quiet hours)" when the drain moved it), Edit
  (words, copies, time; until a minute before) and Cancel (until it starts to go). A failed one says "Failed: <reason>"; one a STOP or
  Do not disturb cancelled says "Cancelled: <reason>"; a sent one shows as its message; one a person cancelled is gone.
- **Drafts**: `localStorage` key `trifecta:draft:<user>:<conversation>:<channel>` (body, subject, CC, BCC); every read and write in a try.
  Restored after hydration ("Your unsent draft is back."), kept on each change, cleared on send or schedule. A channel switch keeps the words
  unless that channel has its own draft.
- **Contact page**: keeps its "Send a message" form (the composer needs a conversation for drafts and Send later). See Ruling proposals.

## 2. Data (`20261017065032_conversation_composer.sql`)

- **`public.snippets`** (id, client_id, folder, name ≤80, body ≤5000, channel sms|email|any, created_by default auth.uid(), timestamps,
  unique (client_id, name)). RLS: select, insert, update, delete for `accessible_client_ids()` (owners, admins, assigned staff, aal2).
  Grants: select and delete; insert and update by column only, never `created_by`.
- **`public.scheduled_messages`** (the brief's columns; `from` is `from_number`, see proposals; plus `request_id uuid unique`,
  `locked_until`, `attempts`, timestamps). RLS: select only. Writes through definers that check `accessible_client_ids()`:
  `scheduled_message_add` (CV001 for a contact not reached or without a conversation; 22023 bad shape; CV005 a number not the client's;
  CV003 not after now or more than a year out; a text in quiet hours returns `{quiet_until}` and stores nothing), `scheduled_message_edit`
  and `scheduled_message_cancel` (CV002 for another client's row and for an unknown id alike; CV004 once not scheduled, or for an edit
  within a minute of send_at).
- **The drain**: `scheduled_messages_claim(p_limit)` (service role): due rows across clients `for update of s skip locked`, a 120 s lease,
  attempts + 1; before handing one out a STOP (suppression, or the sms_stop/carrier switch) cancels it OPTED_OUT, any other Do not disturb on
  its channel cancels it DND, a text now in the contact's quiet hours moves to the next allowed time with QUIET_HOURS (the gate's own
  `private.quiet_until`). A lease run out is taken again (message_begin answers the request already made); after 5 tries [A] it fails as
  SEND_UNKNOWN. Trashed or paused clients wait. `scheduled_message_done(...)` records sent / failed / scheduled-again under the lease.
- **`messages.client_number`** (E.164, check NOT VALID so adding it reads no row): set by the Twilio inbound route (`To`) and by a send with a
  chosen number; the composer's default number.
- **`apply_pack`** re-created from its newest body (20261011091914) with one insert: the pack's snippets, once per name. Grants restated.
- **Packs**: schema `snippets` (name, folder, body, channel; names unique); `packs/shared/snippets.json` (5: Thanks for reaching out, Sorry we
  missed your call, Checking in (text or email); On our way, Running a little late (texts)) merged into every base by name; overlays replace
  by name. A status-only pack (funding, credit repair) ships no reply that can go by text, so both have none and keep their versions
  (funding 13, credit-repair 12). Bumped one past feat: appointment 14, b2b 13, consult 13, job-estimate 14, membership 13, visit 14,
  ai-agency 16, hvac 14, law-firm 13, plumbing 14, roofing 15. `seed:packs`: "Seeded 11 new pack(s); 2 already up to date".
- **Shortener list**: `SHORTENER_DOMAINS` / `SHORTENERS` in `src/lib/conversations/compose.ts`, now imported by Task 100's lint
  (`template-quality.test.ts`) with the GSM-7 tables (the lint's list plus rb.gy, t.ly, bl.ink from a2p-checks).

**Drain call site**: the engine tick (`runEngine`, every 30 s), after the invoice sends: `drainScheduled(admin, { providers, deadline, log })`
in `src/lib/conversations/drain.ts`. Chosen because the tick already sends customer messages (client messages, repeating invoices) with
the senders tests hand in and a budget; the sync worker only syncs GHL. Capped at 10 rows a tick and 1 s each of the time left [A]. Each
row goes through `sendOneOff` as its creator (`userId: created_by`, so `sent_by`), with its own `request_id`, number, CC and BCC. A gate hold
schedules it again for the gate's time; a refusal fails it with the gate's code; a provider refusal fails it with the provider's code and
links the message it made (the thread then shows that message, not the row); a creator who left the client fails it SCHEDULED_BY_GONE.

**Send path changes** (not the gate): `OneOff` takes `from`, `cc`, `bcc`; `SmsSender` takes `from` (Twilio: `From` beside
`MessagingServiceSid`, which picks that pool number); `EmailSender` takes `cc`, `bcc` (Resend's `cc`/`bcc`; Gmail's `Cc:`/`Bcc:` lines, every
address checked, no line breaks). The email offer after a refused text is made only when the contact has an address (it said "Send it by
email instead?" to contacts with none).

**Settings → Saved replies** (`/clients/<id>/settings/saved-replies`, under "Messages and connections", every member): by folder, each with
Texts and email / Texts only / Email only, Edit in place, Delete with a second press, "Add a saved reply" (name, folder with the existing
ones offered, use, reply). A name used twice says so on the name field.

## Tests (written first where the brief asks; seen failing)

- **Unit** `tests/unit/conversations/compose.test.ts` (47): GSM-7 160/153 edges (0, 1, 160, 161, 306, 307), extension characters counted
  twice and never split, UCS-2 70/67 edges (70, 71, 134, 135), one non-GSM character, emoji as two units never split, the counter words, the
  shortener list (and near misses), CC/BCC parsing, the time words in Chicago and New York (Today, Tomorrow, a weekday, another year), the
  quiet-hours words, the scheduled entry's words, and claimProblems over the composer's words. Seen failing first (module missing).
  Also: `words.test` (Tomorrow), `nav.test`, `merge.test` and `schema.test` (snippets), `template-quality.test` (every pack's saved reply:
  claims, no typed or shortened link, GSM-7 and ≤ 2 texts for text, only one-off placeholders, none by text in a status-only pack, 3 to 5
  shared, HVAC has them, funding and credit repair none), `gmail.test` (Cc/Bcc lines, injection refused), `polls.test` (the engine's
  cross-client calls), `admin-client-guard.test` (ruling 53 pins), describe (CV002–CV005, SCHEDULED_BY_GONE).
- **pgTAP** `supabase/tests/conversation_composer.test.sql` (67): snippets RLS (owner and assigned staff write, created_by not writable,
  unassigned staff / aal1 / another agency read and change nothing, unique name); scheduled_messages RLS (members read, never write the
  table); add (stored by the caller on the conversation; email at 3 AM fine; past, a year out, a foreign number, no subject, a bad copy, a
  text with copies refused; 3 AM text returns 9 AM, noon on Sundays, and stores nothing); not-yours = unknown for add (CV001), edit and
  cancel (CV002); edit within a minute and after sending (CV004), cancel after sending (CV004); the drain (first claim takes the three due
  rows of both clients, a second claim takes none, lease and tries, `skip locked` pinned, lease run out taken again, 5 tries then
  SEND_UNKNOWN, done under the lease: stale lock and another client false, sent with its message, a failure needs a code, held moves the
  time and resets tries); STOP cancels OPTED_OUT, Do not disturb cancels DND, a text due in the contact's night moves to 9 AM or noon with
  QUIET_HOURS; apply_pack seeds the pack's replies once and keeps the client's own; one security pin of every function (definer,
  `search_path=""`, members only add/edit/cancel, the service role only the drain). Mutations: the STOP check off and the one-minute rule
  off, each failing its test; restored, 67/67. `schema.test`, `rls.test` and `access.test` register the two tables.
- **Integration** `tests/integration/scheduled-messages.test.ts` (2, Twilio mock): the owner schedules a text with `scheduleMessage` from
  the client's number; due, two drains at once send it once (1 request to the mock, `from` = the number, `sent_by` = the owner,
  `client_number` set, row sent and linked, the conversation preview moves only now); later drains send nothing. A provider refusal
  (21211) records TWILIO_21211 on the row and its message, and is never tried again. Mutation: `userId: null` in the drain fails the first
  test; restored. The Twilio mock now takes `From` from the service's pool (else 21606).
- **e2e** `tests/e2e/conversations.spec.ts` (+4 tests, 1 rewritten; own "E2E Composer" HVAC client with a texting connection marked
  connected, Dex (texted in, no email, no consent) and Cara (emailed last), `seedComposer` in users.ts): the switch starts on Text for Dex
  and Email for Cara with the reason the other is off; the From number is the one he texted; "/on" lists On our way with
  `aria-activedescendant`, Enter inserts, " /" lists 5, ArrowDown moves, Escape closes; the counter 160 → "1 text · 0 left", 161 → "2 texts",
  an emoji → "1 text · 61 left"; the short-link warning; a draft survives opening another conversation and a reload; Ctrl+Enter on Dex is
  refused "This contact has not agreed to texts." and keeps the text; Send later shows "Goes …", "Scheduled.", "Scheduled for …" in the
  thread while the list's preview stays, and Cancel removes it; Settings → Saved replies: add, duplicate name refused on the field, edit,
  then "/gate" inserts it, delete with confirm; at 390 no sideways scroll with CC/BCC and Send later open; axe at each step. The reply test
  now uses the composer: Text off with its reason, "Re: Your estimate", a bad CC refused on its field, the email's `cc` at the Resend mock.
  `navigation.spec` opens Settings, Saved replies; `settings.spec` and `design.spec` pin HVAC v14.

## Gate (each once, in order; failures named, fixed, re-run noted)

- `npx supabase db reset` → `npm run seed:packs` ("Seeded 13 new pack(s)") → `npm run demo:seed` (Northside: "Conversations: 5 with texts
  and calls, 3 unread"; every demo client 5 saved replies, Trifecta Funding 0).
- `npm run test:db`: **133 files, 6409 tests, 4 failed**: `access.test` (no fixture row for the two new tables: tests 5, 7, 10, 12). Fixed
  (caea7439); access.test alone **38/38**.
- `npm test`: **237 files, 5497 tests, 3 failed**: `admin-client-guard` (ruling 53: the drain's service-role uses were not pinned),
  `proposals/build` and `packs/content` (pack versions pinned at the old numbers). Fixed (b8ee2905: the drain now takes the client as an
  argument and its two uses are pinned with reasons; the pins follow the bump). Re-run: **237 files, 5497 passed**.
- `npm run test:int`: **72 files, 727 passed**.
- `npm run typecheck`: clean. `npm run lint`: **0 errors**, 2 warnings (the old ledger mock sources 98-batch1.mjs and partners.mjs).
- `npm run build`: compiled; `/clients/[clientId]/settings/saved-replies` and `/clients/[clientId]/conversations` dynamic.
- `npm run gen:types`: no diff.
- e2e conversations + settings + navigation, under the EN268 lock ("R4a-2, lane 1", 04:19:46, removed after): **27 passed, 1 failed,
  3 did not run** (31): `settings.spec` "lists the packs" expected `/packs/hvac/13` (now 14). Fixed (75e25a8e). settings.spec alone: the
  first try stopped in global setup's warm-up ("1 page(s) failed"; the page was not captured); the next try **11/11**. design.spec alone
  (its HVAC pin changed): passed.
- `npm run demo:reset`: done (and after each screenshot run; last at the end: "Conversations: 5 with texts and calls, 3 unread").
- After the gate (e2a124f0, page and thread classes and one select): typecheck clean, lint clean on the files, conversations.spec alone
  **9/9**. Build not run again.

## Screenshots (after the build)

`LEDGER\design\built\r4a-2\` on the demo's Northside Heating & Air (Demo), Terrence Sandoval, as a temporary admin of the demo agency
(removed after), with a texting connection and one number added for the run (demo:reset after): `r4a-2-composer-picker-1440.png` (the "/"
list), `r4a-2-send-later-1440.png`, `r4a-2-quiet-hours-1440.png` (4 AM: "next allowed time is Today 11:00 AM", Terrence has no zone so New
York and Los Angeles both), `r4a-2-scheduled-1440.png`, `r4a-2-thread-390.png`, `r4a-2-saved-replies-1440.png`, `r4a-2-saved-replies-390.png`.
The spec ran axe (none) and checked scrollWidth ≤ width at each size; kept unstaged as `design\mock-src\shots-r4a2.spec.ts.txt`.

## Ruling proposals

1. Ruling proposal: Send later drains in the engine tick, not the sync worker: the tick already sends customer messages with test-supplied
   senders and a budget; cost: one more after-loop job sharing the tick's last 25%.
2. Ruling proposal: `scheduled_messages.from` is `from_number` (a text's chosen number, checked against `phone_numbers`); an email always
   goes from the connected account (Gmail and Resend have one address), shown read-only. Cost: no per-message email sender choice.
3. Ruling proposal: `messages.client_number` records the business number a text used (Twilio inbound `To`, composer sends with a number) so
   the composer can start from "the one this contact last texted with"; GHL texts and older messages have none (first number). Cost: one
   column on messages (check NOT VALID).
4. Ruling proposal: any member who reaches the client may edit or cancel a scheduled message (team inbox, as GHL); "not yours" means another
   client's row, refused like an unknown id (CV002). Cost: staff can cancel each other's scheduled messages.
5. Ruling proposal: a text in the contact's quiet hours is never stored at schedule time; the composer offers the next allowed time. At
   send time the claim moves it (QUIET_HOURS) and the gate's other holds (caps, zone) move it too. Cost: none found.
6. Ruling proposal: status-only packs (funding, credit repair) ship no saved reply that can go by text; the shared ones are left out for them,
   so their versions do not move. Cost: funding staff start with no saved replies.
7. Ruling proposal: the "by email instead?" offer after a refused text needs a contact email (one-off.ts, so the contact page too).
8. Ruling proposal: the contact page keeps "Send a message"; the composer lives in the inbox (it needs a conversation for drafts and Send
   later).
9. Ruling proposal: a demo agency's Text channel follows the texting notice like any client (no demo override), so the demo's unconnected
   clients offer email only (by the code, Terrence, with no email, gets "cannot get a text or an email from here"; not screenshotted).

## Concerns

- **EN268 breach**: at about 03:16–03:19 I ran `tests/e2e/conversations.spec.ts` alone while lane 2's full suite held `e2e.lock` (Merge
  92-10b, from 03:09:56). My check printed that the lock existed and I misread it. That run may have added load to lane 2's suite. Every
  later Playwright run checked the lock first; the three-spec gate run created and removed it.
- Gate first runs failed on new-table fixtures (access.test), ruling 53's guard and four pack-version pins (unit and settings.spec), all named
  above and fixed; full test:db and full e2e were not re-run end to end, only the failed file each time.
- During the gate e2e an `app_errors` row "/clients/[clientId]/contacts — Error" was recorded (08:21:55 UTC), beside many "[WebServer] Error:
  aborted" lines; settings.spec's next warm-up then stopped once on "1 page failed". Not traced; the following run passed 11/11.
- The counter counts what is typed: a contact's first text gets the business name and STOP line at send, which it does not count.
- CC and BCC go to the provider and stay on a scheduled row, but are not stored on the sent message.
- Edit of a scheduled message is covered by pgTAP (data) only; the e2e covers Cancel, not the Edit form.
- At 1440×900 with Send later and the quiet-hours offer open, the thread pane scrolls as a whole (the messages keep 8 rem); the "Schedule
  for …" button can need a scroll.
- No two-session pgTAP: the "claimed once under two concurrent claims" proof is the integration test (two drains at once against the
  database) plus pgTAP's sequential double claim and the `skip locked` pin.
- Packs: 11 versions bumped one past feat; lane 2 bumping the same packs would collide (controller's merge).

## Fix round 1 (review `task-r4a-2-review.md`: 2 Important, 9 Minor; Rulings EN279, EN280)

Work starts at d1d811f6 (the controller's rebase onto cdbd566a; code ends at 13a61c66). A NEW migration, `20261017085503_composer_fixes.sql`
(made with `npx supabase migration new composer_fixes </dev/null`). 20261017065032 is unchanged.

**Commits**
- 93d9f527 fix(conversations): fix round 1 data: CR020 on Send later and saved replies; copies kept on messages; an opt-out cancels scheduled
  messages at once; copies follow a contact's email opt-out (EN279); a row a day late is never sent (EN280); the claim's scan bounded by
  send_at; the number check validated
- e8d3465a fix(conversations): fix round 1: the counter counts a first text's business name and STOP line (the send's own rule); copies
  checked and kept at Send now and Send later; a time past a year and a sensitive number refused on their fields; too-late rows say so
- 9f2b1a24 fix(conversations): fix round 1: Ctrl+Enter schedules while Send later is open; Email off when no account is connected; the
  counter read out only when the number of texts changes; a send clears every channel's draft; the thread shows CC and BCC

| # | Done | How |
|---|---|---|
| I1 | Done | Ctrl+Enter or Cmd+Enter calls `requestSubmit()`, so it does what the form's main button does: Send, or Schedule while Send later is open. e2e: with the panel open, Ctrl+Enter in the message box shows "Scheduled." and no alert. The row is in the thread. |
| I2 | Done | Triggers `reject_sensitive_subject` and `reject_sensitive_body` on `scheduled_messages`, and `reject_sensitive_name`, `_folder` and `_body` on `snippets`, all calling `private.reject_sensitive('<column>')`. That function's only body is 20261009102656. This is the drafts' pattern. The actions put CR020 on its field: Send later and Edit on the words. The saved-reply form names the field that holds the number (`hasCardNumber`, the TS twin), and the database is the backstop. pgTAP: subject and words through `scheduled_message_add`, name, folder and words of a saved reply, and an edit. Mutation: dropping `reject_sensitive_body` on snippets fails 2 tests. e2e: an SSN in a saved reply is refused on "Reply". |
| M1 | Done | The first-text rule moved to `src/lib/automation/first-sms.ts` (`firstSmsText`); `contentCheck` and the counter both call it. When no text to the contact has gone (sent, delivered or demo, the gate's EN189 rule), the page passes the business name. The counter then counts what the send adds and says "(includes the business name and STOP line)". Unit tests: "Hi" gives 1 text · 121 left; 140 characters give 2 texts; a text that names the business and says Reply STOP counts as typed; not a first text counts as typed. e2e on Dex (no text yet) checks the same, plus the emoji case (1 text · 24 left). |
| M2 | Done | `messages.cc` and `messages.bcc` (text[], null when none) are set after `message_begin` for an email with copies, in the same non-fatal write as `client_number`. The thread shows "CC: …" and "BCC: …" above the words of a message, and of a scheduled row. Integration: a scheduled email's copies reach the sender and stay on the message. e2e: the reply shows "CC: office.e2e@example.test". |
| M3 | Done | e2e: Edit the scheduled text, change the words and the time (an hour later, typed), then Save. The thread shows the new words and "Scheduled for <that hour>", the old words are gone, and axe passes on the open form. |
| M4 | Done | `sendAt` refuses a time more than a year out under the date field with CV003's words. The database's CV003 (and CR020) also map to their fields (`refusal`), never a form alert. |
| M5 | Done | Email is off "email is not connected" when `sendingReady(...).email` is false, as Text is. The e2e composer client has a Resend connection marked connected. |
| M6 | Done | The visible counter is no longer live. A separate sr-only `aria-live="polite"` node holds only "1 text" or "N texts" (`textsWords`), so it is read when the number changes. Unit and e2e tests check it. |
| M7 | Done | `sent()` clears the draft keys of both channels of the conversation. |
| M8 | Done | These triggers run in the opt-out's own transaction: (1) `scheduled_on_consent` (after insert on consents, revoked, sms or email; a text's transactional consent, any purpose for email; only when it is the newest of its purpose); (2) `scheduled_on_dnd` (after insert or update of source on contact_dnd, sms or email). Both call `private.scheduled_cancel`, which sets the contact's still-scheduled rows on that channel to cancelled: OPTED_OUT, or DND (OPTED_OUT when a STOP, the carrier or an unsubscribe turned it on). A row already sending is the gate's. The thread already words them "Cancelled: they opted out" (unit). pgTAP: a marketing text opt-out leaves the text; `sms_opt_out` (STOP) cancels the text and leaves the email; an unsubscribe cancels the email; Do not disturb on email cancels the email; a sending row is untouched; nothing else changes. Mutation: dropping `scheduled_on_consent` fails 2 tests. A STOP alone still cancels through the Do not disturb switch it turns on. |
| M9 / EN279 | Done | `public.message_copies_check(p_client_id, p_addresses)` (definer, service role only) returns the first copy that is the email (any case) of a contact of the client with Do not disturb on email (COPY_DND) or with a revoked newest email consent of a purpose (COPY_OPTED_OUT). Any other address goes. `sendOneOff` calls it before `message_begin` for a new request only (a request already begun is message_begin's), and refuses with words that name the address: "A copy goes to a contact with Do not disturb on for email: <address>. Take it out of CC and BCC." Send later and Edit check at schedule time and put the words under CC. pgTAP: DND case-insensitive, unsubscribe, no contact, another client's contact, and a newer consent lifting it. Integration: refused at Send later (on CC) and at Send now (by name), nothing stored; another address goes. Mutation: the send-time refusal off fails the test. |
| M9 / EN280 | Done | The claim cancels a scheduled row more than 24 hours [A] past its send_at as TOO_LATE, shown "Too late: it was due over a day ago" (unit). pgTAP: 23 hours late is handed out, 25 hours late is cancelled. |
| N1 | Done | The scan is `s.send_at <= now() and (scheduled or (sending and lease out))`. EXPLAIN (seqscan off) shows `Index Scan using scheduled_messages_due_idx`, Index Cond `send_at <= now()`. pgTAP pins the bound. |
| N2 | Left | As the brief asked. |
| N3 | Done | `alter table messages validate constraint messages_client_number_check` (SHARE UPDATE EXCLUSIVE: reads and writes go on). pgTAP checks `convalidated`. |

New reason codes, with words: TOO_LATE, COPY_OPTED_OUT, COPY_DND. Words with "CC" or "BCC" in capitals cannot be reason sentences (the run
log's rule), so the reasons say "a copy"; the composer's refusal adds "Take it out of CC and BCC."

**Tests**
- `conversation_composer.test.sql`: 67 → 92.
- `compose.test.ts`: 47 → 55.
- `scheduled-messages.test.ts`: 2 → 3.
- e2e `conversations.spec`: the same 9 tests, with I1, M1, M2, M3, M6 and the CR020 step added.
- Before the gate, conversations.spec alone: 9/9.

**Gate (each once, in order, under the lock for e2e)**
- `db reset` → `seed:packs` ("Seeded 13 new pack(s)") → `demo:seed` ("Conversations: 5 with texts and calls, 3 unread").
- `test:db`: 133 files, 6434 passed.
- unit: 240 files, 5522 passed.
- int: 72 files, 728 passed. The verbose log is `LEDGER\task-r4a-2-fix-1-int.log`.
- typecheck clean. lint 0 errors, 2 warnings (the old ledger mock sources).
- build compiled. `gen:types` no diff.
- e2e conversations + settings + navigation, lock "R4a-2 fix round 1, lane 1" from 05:33:54, removed after: 31 passed.
- `demo:reset` done.
- Every Playwright run this round checked for the lock first; none was found.

**Concerns**
- The copies check is skipped for a request that `message_begin` already began, so a lost-outcome retry is never refused after the fact. A
  copy whose contact opted out between that first try and the retry still goes on the retry.
- The M8 consent trigger reads "newest" by `(captured_at, id)`. A revoked consent imported with an older `captured_at` than a granted one
  cancels nothing, which is correct for the gate.
- Email unsubscribe now cancels Send later emails (as asked), although the gate still lets a transactional email reach a
  marketing-unsubscribed contact at Send now. The two paths differ by design of the ruling.
- `messages.cc`/`bcc` are recorded by a non-fatal update after `message_begin` (as `client_number` is). If that write fails, the email still
  goes and the copies are only logged as not recorded.
- The demo agency has no texting or email connection (checked: no messaging settings, no connections on its 6 clients), so in the demo the composer offers neither channel to any contact. This follows EN278 and M5. (Superseded by EN283; see Fix round 2.)

## Fix round 2 (Ruling EN283, which supersedes EN278: a demo agency's composer offers Text and Email as if connected)

**Commits**
- 72f254ef fix(conversations): fix round 2 (Ruling EN283): a demo agency's composer offers Text and Email as if connected, a text from
  "Demo number"; the notices still say what is not connected
- 44215577 test(conversations): fix round 2: a demo agency's Send now and Send later reach no provider and are recorded Demo: not sent

**1. Is the demo recorder already in the path? Yes, so no send-path change was needed.**
- No `recordingProviders` exists in the code. A demo agency's path is `agencies.is_demo`.
  - `readRecipient` reads it as `client.demo`.
  - `sendOneOff` then skips the CONNECTION_MISSING refusal.
  - After `message_begin` (every gate), it records `providerId = "demo"`, and `message_finish` stores `status = 'demo'` with no provider id.
- That is the engine tick's own path (`step.ts`: `ctx.demo` → `providerId = "demo"`).
- The Send later drain sends through `sendOneOff` with `readRecipient`'s `client.demo`, so it takes the same path.

**2. Composer.**
- The page reads the agency's `is_demo`. For a demo agency, Text and Email are on whenever the contact has a phone or an email: `texting || demo` and `emailing || demo`.
- The page's "Texting is not connected yet" notice still shows. Do not disturb, a STOP and a missing phone or email still turn a channel off, as for any client.
- With no number of its own, From offers one choice, "Demo number". It sends no number, so `client_number` stays empty.

**3. Gates.**
- Every gate still runs, because `message_begin` comes before the demo path.
- A demo text therefore meets consent, DND, STOP, A2P and quiet hours as stored. The demo seed's clients have no sending rules (no A2P approval, as before: `tests/integration/demo.test.ts` says "the gate runs before the demo path"), so a demo text without them is held: "Texts wait for A2P approval." A demo email (no consent needed for a member's transactional email) is recorded "Demo: not sent".

**Tests**
- Integration (`scheduled-messages.test.ts`, 3 → 4): with the fixture's agency marked demo, a Send now text and a Send later text due and drained are both recorded `demo` with no provider id, read "Demo: not sent", the scheduled row is linked, and nothing reached the sender or the Twilio mock.
- e2e (`conversations.spec`, 9 → 10): the suite's own demo agency (`createMemberInDemoAgency`, as `demo-badge.spec` makes one; never the demo script's Northside, which an e2e run cannot count on). Mara has a phone and an email. Her conversation opens on Email, the texting notice is shown, Text is enabled with From "Demo number", and an email send shows "Demo: not sent." in the composer and "Demo: not sent" under it in the thread. axe runs, and the agency and user are removed after.
- Before the gate, conversations.spec alone: 10/10.

**Gate (each once; e2e under the lock)**
- `test:db`: 133 files, 6434 passed.
- unit: 240 files, 5522 passed.
- int: 72 files, 729 passed. The verbose log is `LEDGER\task-r4a-2-fix-2-int.log`.
- typecheck clean. lint 0 errors, 2 warnings (the old ledger mock sources).
- build compiled. `gen:types` no diff.
- e2e conversations + settings + navigation, lock "R4a-2 fix round 2, lane 1" from 06:09:07, removed after: 32 passed.
- `demo:reset` done ("Conversations: 5 with texts and calls, 3 unread").
- No `db reset` this round (not in the round's gate list). The local database was reset in fix round 1 and has every migration.

**Concerns**
- In the seeded demo, Text is offered but a demo text is held by A2P ("Texts wait for A2P approval"), because the demo clients have no approved sending rules. EN283 asks that every gate still runs, and A2P is gate 5. For demo texts to show "Demo: not sent", the demo seed would need approved sending rules per client (the funding client on GoHighLevel, as gate 2a requires). That is a demo-data change I did not make. Ruling proposal: seed approved texting rules for the demo's clients. Cost: the demo's workflows would then record their texts as "Demo: not sent" instead of being held.
- The e2e uses its own demo agency, not Northside: e2e specs make their own data, and the demo script's agency is not guaranteed during a run.

## Fix round 3 (Ruling EN284: the proposal above is accepted; every demo client's texting is approved)

**Commits**
- 526eb7f6 feat(demo): fix round 3 (Ruling EN284): every demo client's texting is approved (the funding client through GoHighLevel), so a
  demo text meets every gate and is recorded Demo: not sent; nothing is connected
- 7667ab04 test(conversations): fix round 3: the demo composer's text is recorded Demo: not sent, with the demo's approved texting

**Change**
- `scripts/demo-data.ts` has a new `demoSendingRules(client)`. It returns `{ sms_provider, a2p_status: 'approved', a2p_provider }`: Twilio, or GoHighLevel for a status-only pack (funding), the only provider gate 2a lets it text through. This is the same approved state `tests/integration/demo.test.ts` sets up.
- `scripts/seed-demo.ts` upserts it into `messaging_settings` as each client's last step, after its workflows, folders and conversations. The pack's workflows are therefore published exactly as before (their needs still read no sending rules), and the seeded sample runs are unchanged.
- The seed prints one more line per client: "Texting: approved through Twilio (no account connected; every text is recorded, never sent)", or "… through GoHighLevel …" for Trifecta Funding (Demo). Checked after the seed: all 6 demo clients approved (5 Twilio, 1 GoHighLevel), with 0 connections each. The conversations line still prints ("Conversations: 5 with texts and calls, 3 unread" for Northside), and the HQ check still holds ("Workflow failing" on Clearflow only).

**What the demo shows differently**
- A demo text the gate lets through (consent, Do not disturb, STOP, quiet hours, caps) is now recorded "Demo: not sent" like an email. Before, it was refused "Texts wait for A2P approval." This covers the composer's Send and Send later, and the demo's workflows whenever the engine runs.
- The holds that come from consent stay. Northside's Speed to lead texts to web leads are still "Blocked: no SMS consent" with their tasks: the seed writes those runs as before, and consent (gate 3) comes before the registration (gate 5).
- Funding: the funding client texts through GoHighLevel, so its texts stay status updates only (gate 2a's content class). No offer goes by text, and that content rule is unchanged.
- Settings, Connections: still no account connected on any demo client. The texting registration now reads approved (Twilio's registration card on five clients, GoHighLevel's on the funding client), and the workflow builder's texting need reads the registration as approved.
- `docs/demo.md`: the engine paragraph now says each demo client's texting registration is recorded as approved, no account is connected, and a text is held only by the contact's own consent, Do not disturb, STOP or quiet hours. Northside's row says the reply box offers Text (from "Demo number") and Email, and records what it sends.

**Tests**
- Unit (`tests/unit/scripts/demo-data.test.ts`, 104 → 105): every plan gets approved texting, the funding plan through GoHighLevel. It was seen failing first (no such function), then once on my own mistake (I used `pack` where the field is `packKey`), then green.
- e2e (`conversations.spec`, the demo-agency test): the suite's demo agency client gets the same approved rules (`seedDemoConversation`). Mara agreed to texts and lives where it is afternoon now. A Text send shows "Demo: not sent." in the composer, the text appears in the thread, and the thread shows "Demo: not sent" twice (the seeded email and the text), then three times after the email. Alone: 1/1.

**Gate (each once; e2e under the lock)**
- `demo:reset` first: done, with the conversations line and the HQ check as above.
- `test:db`: 133 files, 6434 passed.
- unit: 240 files, 5523 passed.
- int: 72 files, 729 passed. The verbose log is `LEDGER\task-r4a-2-fix-3-int.log`.
- typecheck clean. lint 0 errors, 2 warnings (the old ledger mock sources).
- build compiled.
- e2e conversations + settings + navigation + demo-badge, lock "R4a-2 fix round 3, lane 1" from 06:41:45, removed after: 35 passed. No lock was held before.
- `demo:reset`: done ("Conversations: 5 with texts and calls, 3 unread"; HQ check held).

**Concerns**
- Hartley & Cole Law (Demo) is in onboarding (Build), and the agency's own onboarding deal for it still reads A2P "Not started", while its texting is now approved. Two Northside and Summit renewal deals read "Submitted" or "Not started". Those are the agency's deal fields (`demo-data.ts` picks them), not the client's sending rules. Making them agree would change the Trifecta (Demo) pipeline story. I left it as the ruling asked ("each demo client").
- The demo's Connections page now shows an approved registration beside "not connected", a combination a real client would not have.

## Fix round 4 (re-review: R1, R2, R3, and R5's BCC mapping; R4, the rest of R5 and R6 accepted as they are)

**Commits**
- 2a4e91dc fix(conversations): fix round 4: a copy refused for an address in BCC is shown under BCC; tests for Send later past a year (the
  action's bound and the database's CV003, both on the date field)
- 8ccc042c test(conversations): fix round 4: Email off when no email account is connected, and words sent by email leave no Text draft (a
  reply's subject alone is no draft)

| # | Test (each one fails when its fix is reverted; each revert was restored after) |
|---|---|
| R1 (M4) | Integration `scheduled-messages`, "Send later past a year…". The member's session is wrapped so `scheduled_message_add` is counted and can be made to answer CV003. (a) `at` 395 days out: `{ fieldErrors: { at: CV003's words } }`, and the database was never asked. Reverting `sendAt`'s one-year bound fails it. (b) The database answers CV003: `fieldErrors.at` again. Reverting `refusal`'s CV003 → `at` mapping fails it. |
| R2 (M5) | e2e (composer test, first step): the composer client's email connection is taken away (`emailConnected(client, false)`: no Resend row, no email provider), then restored in a finally. Cara has an email and was emailed last, yet Email is disabled with "Email is off: email is not connected." and Text is chosen. With the page's `emailing` forced on, the test fails at `toBeDisabled`. |
| R3 (M7) | e2e (demo-agency test): on Text, type "See you Thursday.", switch to Email (the words go with it), add a subject and send ("Demo: not sent" in the thread), switch back to Text: the box is empty. After a reload there is no "Your unsent draft is back." and Text is empty. With `sent()` clearing only the current channel, the test fails at the empty Text box. |
| R5 (part) | Fix: `precheck` puts a copy refusal under the field that holds the address: CC when the address is in CC, else BCC. Integration: an address in BCC (any case) with a clean CC is refused under `bcc`, and `cc` has no error. Reverting to CC-only fails it. |

**A bug the R3 test found, fixed:** a reply's prefilled subject on its own ("Re: …") was saved as an email draft when the person switched
away from an empty Email box. A reload then said "Your unsent draft is back." over an empty box. A draft is now kept only when it has words,
CC or BCC; a typed subject with nothing else is not kept.

**Runs**
- `tests/integration/scheduled-messages.test.ts`: 5/5.
- `tests/unit/conversations/`: 92/92.
- No pgTAP file was touched.
- `conversations.spec.ts` alone: 10/10, after the draft fix. The run before it failed on that bug.
- Each Playwright run (the spec and the two targeted revert checks) checked `e2e.lock` first; none was held.
- typecheck clean, lint clean on the touched files.
- `demo:reset` done ("Conversations: 5 with texts and calls, 3 unread"; HQ check held).

**Concerns**
- A subject typed with no words, copies or BCC is no longer kept as a draft.
- An address in both CC and BCC is refused under CC.
- The R1 test reaches the database's CV003 through a wrapped session: the action's own bound refuses every time the database would, so a real database CV003 cannot be reached through the action.
