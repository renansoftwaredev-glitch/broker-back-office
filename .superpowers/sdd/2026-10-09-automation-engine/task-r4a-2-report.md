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
