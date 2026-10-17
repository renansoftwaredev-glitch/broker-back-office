# Task R4a-3 report: Conversations notes and @mentions, message search, bulk actions, export, live updates (lane 1)

**Status: DONE_WITH_CONCERNS.** The gate ran once, in order, after the usage pause, with the EN292 lock around each full suite. Every step passed
but integration: 732 of 733, the one failure being a calendar bug in a Task 72 test (`client-messages`, a Saturday night gives Sunday's noon),
which fails alone too and which R4a-3 does not touch. Details in "Gate"; the concerns are at the end.

## Commits (branch feat/automation-engine, from 66d1c68f, not pushed)

| Hash | Part | Subject |
|---|---|---|
| 5fa352a8 | data | feat(conversations): Task R4a-3 data: internal notes with mentions (EN264), message and note search through GIN indexes (EN265), bulk actions with bulk assign, the export's audit line, conversations in the Realtime publication (EN266) |
| 7933130b | rules | feat(conversations): Task R4a-3 rules: the mention parser and the @ picker's trigger, the search snippet's highlighter, the export's rows (formula-safe CSV through the invoice export's escaping) |
| 2e3e85bc | export | feat(conversations): Task R4a-3 export: Export conversation (CSV) as a same-origin POST, the newest 10,000 entries in the client's zone with notes marked, formula-safe cells, conversation.exported recorded first (id and row count only) |
| d58c10b3 | live | feat(conversations): Task R4a-3 live updates: one Realtime subscription to the client's conversations (EN266), at most one refresh per 500 ms, silent when Realtime cannot connect; the page's policy lets the browser open Supabase's Realtime socket (ws/wss beside http/https) |
| 2fc8e5aa | screen | feat(conversations): Task R4a-3 screen: the composer's Note tab with an @ picker of the team, internal notes in the thread (edit or delete for 15 minutes), search snippets with the matching words marked, a checkbox per row and a toolbar for bulk actions and Assign to, Export conversation (CSV) in the thread's menu, live refresh of the list and the open thread |
| f2edea77 | test | test(conversations): Task R4a-3: the export test's stored messages are typed as messages rows |
| f71e2ce0 | test | test(conversations): Task R4a-3: every bulk action answers 0 for another agency's conversations and for an unknown id, and changes nothing |
| e4227527 | fix | fix(conversations): Task R4a-3: opening a thread marks it read as before, even in a tab opened in the background; only a live update's new text waits for the page to be in view |
| fe151630 | fix | fix(conversations): Task R4a-3: live updates join with the member's own token (the publishable key alone was refused by the database, "invalid column for filter", and heard nothing), and say they are live only once the database confirms |
| 56a1b4c4 | e2e | test(conversations): Task R4a-3 e2e: a note with an @mention in the thread and the mentioned person's bell, search, three marked read at once, bulk assign, export downloads a CSV, a second browser sees a new text without reloading, 390, axe |

One migration: `20261017122949_conversation_notes_search.sql` (made with `npx supabase migration new conversation_notes_search </dev/null`).
No new dependency. Not touched: the send gate's rules, the engine's `step.ts`/`run.ts`, the payments files. Nothing staged under
`.superpowers/`, `docs/design/slogan-options.png`, `docs/screenshots/` or `scripts/walkthrough/`. Temporary debug and screenshot specs
(`tests/e2e/zz-*.spec.ts`) were deleted after use and never staged; the screenshot spec is kept as `design\mock-src\shots-r4a3.spec.ts.txt`.

## 1. Data (`20261017122949_conversation_notes_search.sql`)

- **`public.conversation_notes`**: id, client_id, conversation_id, author_user_id (no foreign key: a note outlives its author's account, as
  `audit_log` rows do), body, mentions uuid[], edited_at, deleted_at, created_at, updated_at (the schema test requires both and the
  trigger). Check: 1 to 5,000 characters while not deleted, `''` once deleted. Indexes: (client_id), (conversation_id, created_at) and the
  GIN `to_tsvector('simple', body)`. RLS: select for `accessible_client_ids()` (membership and aal2); authenticated has SELECT only, the
  service role all.
- **Masking**: trigger `redact_note` (before insert or update of body) applies `private.redact_text`, the function `private.redact_message`
  applies to messages (newest body 20261017014903). An SSN or a card number is stored as "[number removed]".
- **`conversation_note_add(p_conversation_id, p_body, p_mentions)`**, **`conversation_note_edit(p_id, p_body, p_mentions)`** and
  **`conversation_note_delete(p_id)`**: definers, `search_path ''`, revoked from public and anon, granted to authenticated.
  - Add: the conversation of a client the caller reaches is checked first. Another client's conversation and an unknown id both get CV001,
    before the body is looked at. Then the body is checked (22023). The mentions kept are each person once, never the author, and only
    people who reach the client now (`private.client_ids_of`), at most 50 in a call. Anyone else is dropped silently.
  - Edit and delete: only the caller's own note on a client they reach. Another member's note, another client's and an unknown id all get
    CV006. CV007 comes 15 minutes [A] after writing, or once the note is deleted. A delete keeps the row ("Note deleted"), with body `''` and
    no mentions.
  - Alerts (`private.note_alerts`): one `notification_add` per person mentioned.
    - Text: "<author email> mentioned you in a note about <contact>: <the note's first 120 characters>".
    - Link: `/clients/<id>/conversations?c=<conversation>`.
    - Engine key `note:<note>:<person>`, so an edit alerts only the newly mentioned and nobody twice. `notification_add` again skips anyone
      who does not reach the client.
  - Ruling EN264: none of the three touches `conversations`. Preview, unread, last_at, last_direction, inbound_seq and updated_at stay the
    same, which pgTAP pins.
- **Message search (EN265)**:
  - `messages_body_search_idx`: a GIN index on `to_tsvector('simple', body)`. It holds a SHARE lock while it builds, seconds at today's
    sizes. `ponytail:` build it CONCURRENTLY in a migration of its own when messages nears millions of rows.
  - The notes get the same index.
  - `conversation_list` is dropped and created again from its newest body (20261017031645) with two new columns (no overload; grants
    restated):
    - The search also matches message text (with a contact, never a staff notice) and the text of notes that are not deleted.
    - Every word but the last goes through `websearch_to_tsquery('simple', …)`. The last word is a prefix when it has 3 or more characters
      and is not in a quoted phrase, a "-word" or "or". A search under 2 characters matches names, phones and emails only.
    - `match`: the newest matching message or note text of the row's contact, as stored (so masked).
    - `inbound_seq`: what the row shows.
  - It stays an invoker under RLS. `ponytail:` a common word reads the whole index (every client's matches); add `btree_gin` with
    (client_id, to_tsvector) if a search gets slow.
- **`conversations_bulk(p_client, p_action, p_ids, p_seen, p_owner)`** (definer):
  - Actions: read, unread, star, unstar, archive, unarchive, assign. An unknown action is 22023, more than 100 [A] ids is CV008, and read
    needs one `p_seen` per id.
  - The caller's rows (`client_id = p_client`, with `p_client` reached) are locked in id order. Every other id is skipped, so another
    client's id and an unknown id give the same answer.
  - Read sets `unread = least(unread, inbound_seq - seen)` (EN261). An id sent twice uses the lower seen.
  - Unread sets 1 where it was 0. Star and Unstar touch only the caller's stars.
  - Assign refuses someone who does not reach the client with CR038 ("That person does not work on this client."), the contact page's
    rule and words, even when nothing would change. `owner_guard` and `owner_timeline` run as they do on the contact page.
  - It returns how many conversations were the caller's.
- **`conversation_export_audit(p_id, p_rows)`** (definer): CV001 when not reached, and 22023 outside 0 to 10,000. It writes
  `conversation.exported` (object `conversation`, the id, `{"rows": n}`, the caller as actor). The label "Exported a conversation" is in
  `src/lib/audit/labels.ts`.
- **EN266**: `alter publication supabase_realtime add table public.conversations`.
- `src/lib/actions/common.ts` gets three codes:
  - CV006: "This note was not found, or it is not yours to change."
  - CV007: "Notes can be changed for 15 minutes after they are written. This one can no longer change."
  - CV008: "Choose 100 conversations or fewer at a time."
  - `describe.test` registers them as CODE_MESSAGES codes.

## 2. Screen

- **Composer** (`composer.tsx`):
  - The radio group, now named "Write as", has a third choice, **Note**. It is open even when the contact can get neither a text nor an
    email, and is then the one chosen; the "cannot get a text or an email from here" line stays above it.
  - On Note, the box is "Note for your team", tinted.
  - "@" at the start of a word opens the same combobox and listbox pattern as "/". It lists the client's team except the writer
    (`getClientTeam`: owners, admins, assigned staff), filtered by what follows the "@", and inserts "@<email> ".
  - The hint says "Only your team sees notes. Type @ to mention someone; they get an alert." The button is "Add note" (Ctrl+Enter too).
  - Note has no From, subject, CC, counter, short-link warning or Send later.
  - The note's draft is kept like the others (key `…:note`), and "Note added." shows in the status line.
- **Note actions** (`addConversationNote`, `editConversationNote`, `deleteConversationNote`): the server parses the mentions from the words
  against the client's team (`mentionsIn`), and the database filters them again.
- **Thread** (`thread.tsx`, `note.tsx`):
  - Notes sit in time order with the messages, calls and scheduled messages, as a centred tinted card.
  - Each card says "Internal note by You · 2:05 PM" (or the author's email, or "Someone no longer on this client"), "· edited" once edited,
    and "Note deleted" in place of a deleted note.
  - The author's Edit (the words in place; Save, Close) and Delete (asks "Delete this note?", focus on "Delete note") show for 15 minutes
    from the page's time. After that the database refuses with CV007's words.
- **List** (`inbox-list.tsx`):
  - The search box ("Search names, numbers and messages"; label "Search conversations by name, phone, email or message") also finds
    message and note text.
  - A row found that way shows the matching text under the preview, cut around the first match with "…", the words in `<mark>`.
    `snippetParts` returns plain text, which React escapes. The row's link name adds "Matches: …".
  - Each row has a checkbox named "Select <contact>". The toolbar "Act on the chosen conversations" (role toolbar; arrow keys, Home, End
    and Tab) holds:
    - "Select all on this page": the first 100 [A] shown, with a mixed state when some are chosen;
    - "N selected";
    - icon buttons with names and tooltips: Mark read, Mark unread, Star, Unstar, Archive (Bring back in the archived view) and
      "Assign to…" (Nobody, then each team member).
  - Each action is one call (`bulkConversations`). The polite status line says what happened ("3 marked read.", "4 assigned to <email>.",
    "1 assigned to nobody."). The choice is cleared, focus goes to "Select all on this page" (the tabs when no row is left), and the badge
    reads its count again.
  - Every member who reaches the client sees Assign: the contact page's owner field lets each of them change the owner (RLS update on
    contacts plus `owner_guard`), so today nobody is kept from it.
- **Thread menu** (`thread-actions.tsx`): "More for this conversation" opens "Export conversation (CSV)". It submits a hidden
  `method="post"` form to `/clients/<id>/conversations/export` with the conversation in the body. The browser saves
  `conversation-<YYYY-MM-DD>.csv` and the page stays where it was.
- **Live updates** (`live.ts`, `useLiveConversations`):
  - The list subscribes with the browser client to `postgres_changes` on `conversations`, filtered `client_id=eq.<id>`, after setting the
    member's own token.
  - Changes heard within 500 ms [A] are handled together. When the page already shows them (the person's own action refreshed it), nothing
    more happens. Otherwise it runs `router.refresh()` (the list, the counts and the open thread), tells the badge, and runs an open search
    again.
  - The selection, the scroll and the search box stay.
  - The open thread marks a newly arrived inbound text read when the page is in view (its `seen` grew).
  - Without a connection nothing is shown and the page works as before. It unsubscribes on unmount.
  - `ponytail:` a change between the page's render and the database's "Subscribed" is not heard.
  - `next.config.ts`: `connect-src` also lists the Supabase origin's `ws:`/`wss:` twin. Without it the browser refused the Realtime socket
    ("violates … connect-src 'self' http://127.0.0.1:55321"), so live updates never ran. The unit test pins both forms.

## 3. Export (`src/app/(app)/clients/[clientId]/conversations/export/route.ts`)

- Requests:
  - POST only, from the same origin only (403 otherwise).
  - The conversation id is in the form body; a non-number is 404.
  - Reads use the member's session, so a conversation they do not reach gets the same 404 "Not found." as an unknown one.
- The file holds the newest 10,000 [A] entries, oldest first. Each source is read newest first in pages of 1,000, up to one past the cap.
- Columns:
  - "Date and time (<city> time)": the client's zone, `YYYY-MM-DD HH:MM`.
  - Direction: Incoming, Outgoing or Internal note.
  - Channel: Text, Email, Call or Note.
  - From and To: the contact's phone or email on one side; on the other, the business's number for a text that used one, else the
    business's name.
  - Status: Received; the thread's delivery words; Answered or Not answered for a call; "Internal note", with ", edited" when edited.
  - Subject.
  - Text: as stored (masked); "Note deleted" for a deleted note; a call's words.
  - Who sent it: the member's email; "Automated" when no member sent it; the contact for incoming.
- Cells go through the invoice export's `csvText`, so `=`, `+`, `-`, `@`, tab and CR get a leading `'`. A capped file ends with "This export
  stopped at the newest 10,000 entries. Older ones are not in it."
- `conversation_export_audit` runs before the file is sent; if it fails, no file is sent. The file name holds neither an id nor a name.

## Tests (written first where they could be; each seen failing)

- **pgTAP** `supabase/tests/conversation_notes.test.sql` (105). Seen failing first: no function, 95/95 not run.
  - Notes:
    - add and its stored row; mentions (only those who reach the client, never the author, once);
    - the alert's exact text and link; nobody else alerted; a note without mentions alerts nobody;
    - EN264 pinned against a snapshot of every conversation, after add, edit and delete;
    - masking of an SSN and a card number;
    - the body's bounds (empty, 5,001, 5,000) and the 50-mention cap;
    - CV001 for another client's conversation, an unknown id, unassigned staff and aal1, with membership checked before the body.
  - RLS: assigned staff read; no direct insert, update or delete; unassigned staff, another agency and aal1 read none.
  - Edit and delete:
    - CV006 for another member, another agency and an unknown id;
    - an edit alerts only the newly mentioned;
    - CV007 at 16 minutes, for a delete twice and for an edit after a delete;
    - a deleted note keeps its row, without words.
  - Search:
    - message text, a prefix, an email, any case, a note's text with the note as the match;
    - a deleted note, a masked SSN or card number and a staff notice are never found;
    - a name with no match text; another client never searched; every word, "-word" and a quoted phrase; no prefix under 3 characters;
    - `inbound_seq` per row; another agency finds nothing in A;
    - EXPLAIN shows `Bitmap Index Scan` on both indexes (sequential scans off on the test's few rows);
    - the function holds the indexes' own expressions.
  - Bulk:
    - Mark read skips another client's and an unknown id; EN261 keeps the text that came after the list;
    - read needs one seen per id; CV008 at 101 ids, 100 fine; Mark unread; an unknown action is refused;
    - a client not reached gives 0; Star (twice fine); stars are the caller's own; Unstar, Archive, Bring back;
    - every one of the 7 actions by another agency on A's ids, and on an unknown id in its own client, gives 0 and changes nothing;
    - aal1 acts on nothing;
    - assign as assigned staff, with the timeline lines; CR038 for unassigned staff, another agency, and someone kept as owner after leaving;
      Assign to nobody.
  - Export audit: recorded with id and count only; CV001 for another client and an unknown id; 22023 above the cap.
  - Realtime: `conversations` is in `supabase_realtime`, and messages and notes are not. A subscriber's own select (what Realtime checks):
    assigned staff see A only, a filter on C gives none, unassigned staff none, another agency only C, aal1 none.
  - Security pin: the five definers, the invoker list and the five private helpers, each with prosecdef, `search_path=""`, owner postgres,
    and EXECUTE for anon, authenticated and service_role as meant; one `conversation_list` signature.
  - `schema.test`, `rls.test` and `access.test` register the new table. Each was seen failing first (grant matrix, fixture rows, policy
    verbs).
  - **Mutations** (applied inside the test's transaction, so rolled back), each killed:
    - author not filtered from mentions (3 failures);
    - the 15-minute lock removed (2);
    - Mark read ignoring seen (EN261, 1);
    - the reach filter removed from bulk (5);
    - the masking trigger dropped (4);
    - the cap raised to 1,000 (1);
    - the owner check removed from assign. It first survived, because `owner_guard` refuses too; the "kept as owner after leaving" case
      now kills it.
- **Unit** `tests/unit/conversations/notes.test.ts` (12): the mention parser (case, the sentence's full stop, a longer address, an address
  without "@", glued to a word, not on the team), the "@" trigger, the 15-minute rule, `searchTerms` and `snippetParts` (marks, prefix,
  "-word", the window with "…", markup stays text), the export's rows and columns, the CSV's formula guard (`=`, `+`, `-`, `@`, tab, CR),
  and the cap's last line. Seen failing first (modules missing). Also `labels.test` (conversation.exported, seen failing),
  `next-config.test` (the ws/wss origin, seen failing), and `describe.test` (CV006 to CV008, seen failing).
- **Integration** `tests/integration/conversation-export.test.ts` (3). Seen failing first (route missing).
  - Columns, the Chicago zone, the injection guard on `=HYPERLINK`, `+Your quote` and `-1 for the quote`, a masked SSN, the note,
    who sent each, and the audit row (`{"rows": 5}`, the actor, nothing else).
  - The same 404 for another member's and an unknown id, a non-number 404, another origin and no origin 403, nothing recorded.
  - The cap on 10,005 entries: the newest 10,000, oldest first, and the last line.
- **e2e** (`conversations.spec.ts`, a new serial block of 6 with its own owner, staff and client; `seedTeamInbox` in `users.ts`):
  - a note with an @mention through the picker, axe with the picker open, the thread's "Internal note by You", the list unmoved (EN264),
    the staff member's bell "Alerts, 1 unread" and its link to the note;
  - search by a word in a message, a prefix, a word only in a note, with `<mark>`;
  - three marked read at once (the tab count and the badge drop, focus stays in the toolbar), Select all and Assign to staff (Unassigned
    empty), then Nobody;
  - Export downloads `conversation-<date>.csv` with the text and the note;
  - a second browser (the staff member) sees a new text in the list's order and in the open thread, with no reload;
  - 390 with the toolbar, the arrow keys, marked search words and the Note tab: no sideways scroll, axe.
  - The e2e tests were written after the screen code (the unit, pgTAP and integration tests came first).
- Every new client-facing string went through `claimProblems` in a throwaway unit test (60 strings, 1/1 passed, deleted).

## EXPLAIN (Ruling EN265: the index is used)

On 100,000 messages (10 clients × 500 contacts × 20 texts, seeded in a rolled-back transaction), the search's message part, unforced:

```
Bitmap Heap Scan on messages m (actual rows=2000 loops=1)
  Recheck Cond: ((client_id = (InitPlan 1).col1) AND (to_tsvector('simple'::regconfig, body) @@ (InitPlan 2).col1))
  Filter: ((contact_id IS NOT NULL) AND (purpose IS DISTINCT FROM 'internal'::text))
  ->  BitmapAnd (actual rows=0 loops=1)
        ->  Bitmap Index Scan on messages_client_id_request_id_key (actual rows=10000 loops=1)
              Index Cond: (client_id = (InitPlan 1).col1)
        ->  Bitmap Index Scan on messages_body_search_idx (actual rows=20000 loops=1)
              Index Cond: (to_tsvector('simple'::regconfig, body) @@ (InitPlan 2).col1)
Execution Time: 2.694 ms
```

`conversation_list` itself, through `auto_explain` (nested statements), searching "boiler valv" on the same data (1 row found, 10.9 ms):

```
->  Bitmap Heap Scan on messages m  (actual rows=1 loops=1)
      Recheck Cond: ((client_id = $1) AND (to_tsvector('simple'::regconfig, body) @@ (InitPlan 11).col1))
      ->  BitmapAnd  (actual rows=0 loops=1)
            ->  Bitmap Index Scan on messages_client_id_request_id_key  (actual rows=10000 loops=1)
                  Index Cond: (client_id = $1)
            ->  Bitmap Index Scan on messages_body_search_idx  (actual rows=10 loops=1)
                  Index Cond: (to_tsvector('simple'::regconfig, body) @@ (InitPlan 11).col1)
```

(`conversation_notes` was empty there, so a seq scan; pgTAP shows its index serving the same expression.)

## Gate (after the usage pause; each step once, in order; the EN292 lock around test:db, int, build and e2e)

- `npx supabase db reset`, then `npm run seed:packs` ("Seeded 13 new pack(s)"), then `npm run demo:seed` ("Conversations: 5 with texts and
  calls, 3 unread"; the HQ check holds).
- `npm run test:db` under the lock: **134 files, 6539 passed.**
- `npm test`: **241 files, 5540 passed.**
- `npm run test:int -- --reporter=verbose` under the lock (it first waited about 58 minutes for lane 2's e2e lock): **73 files, 732 passed,
  1 failed** (1,299 s). The log is `LEDGER\task-r4a-3-int.log`.
  - The failure: `client-messages.test.ts` "a text due at 21:00 local waits for 09:00" expected 09:00 and got 12:00.
  - The cause is a calendar bug in that Task 72 test, not load and not R4a-3. Its `zone(false)` picks a zone where it is night now. It was
    Saturday evening (18:28 UTC), so that zone's next morning is Sunday, and the send gate's Sunday start is 12:00 (`sunday_start` default,
    send_gate migration).
  - Run alone once, it fails the same way (8/9), as expected. CPU was at 100% (8 logical CPUs) with Renan's apps busy: Roblox Studio about
    0.8 of a core, TextInputHost 0.7, three Blender processes about 0.5 each, Discord, Docker.
- `npm run typecheck`: clean. `npm run lint`: **0 errors**, 2 warnings (the old ledger mock sources).
- `npm run build` under the lock: compiled; `/clients/[clientId]/conversations/export` is a dynamic route.
- `npm run gen:types`: **no diff.**
- e2e `conversations`, `settings` and `navigation` under the lock (holder "R4a-3, lane 1", removed after): **38 passed** (8.1 min).
- `npm run demo:reset`: done ("Conversations: 5 with texts and calls, 3 unread"; the HQ check holds), and again after the screenshots.

**The gate's first attempt, before the usage pause** (before EN292 reached me, so int ran without the lock): test:db 6539, unit 5540, int
727/733, typecheck, lint, build and gen:types all as above; the e2e step was cut off by the pause.
- The 6 int failures were all timing failures under the same load: `connectors-stripe-connect` 4 (three 30 s timeouts and one extra
  chase), `connectors-twilio-inbound` 1 (a 30 s timeout) and `connectors-ghl-sms` 1 (the deadline-bound poll read 500 of 1,000).
- Each file run alone once: stripe-connect **21/21**, twilio-inbound **18/18**, and ghl-sms still failing on the poll.
- A/B on that poll: with `messages_body_search_idx` dropped it read 700/1000, with it back 900/1000. The new index is not the cause (C141
  class: a deadline-bound poll under load). The index was re-created with the migration's exact definition (checked in `pg_indexes`).

**Pre-gate e2e findings (fixed before the gate):**
1. The CSP blocked the Realtime socket, so live updates never ran.
2. The channel joined with the publishable key before the session loaded; the database refused the filter ("invalid column for filter
   client_id": anon cannot read `conversations`) and the channel heard nothing. The token is now set before joining, and the list says live
   only after "Subscribed to PostgreSQL".
3. A search row lost its match text when the page's own row replaced it.
4. A row checkbox right beside its link failed axe's target-size rule; it now has 4 px of space.
5. A live change the page already showed caused a second refresh; it is now skipped.

R4a-1's "each tab and chip" e2e test went past its 30 s in some pre-gate runs at 100% CPU (each filter change about 2 s). It passed alone
and in the gate.

## Screenshots

`LEDGER\design\built\r4a-3\`, taken after the gate on the seeded demo's Northside Heating & Air (Demo), Terrence Sandoval's conversation.
They were taken as a temporary admin of the demo agency (removed after), with `demo:reset` after. The spec ran axe (no violations) and
checked scrollWidth ≤ width at each size, with each menu fully closed before axe. It is kept unstaged as `design\mock-src\shots-r4a3.spec.ts.txt`.

1440:
- `r4a-3-note-picker-1440.png`: the Note tab with the "@" list of team members.
- `r4a-3-note-1440.png`: the internal note in the thread, with Edit and Delete, and "Note added.".
- `r4a-3-thread-menu-1440.png`: More → Export conversation (CSV).
- `r4a-3-search-1440.png`: "furnace" found in Kofi's text, marked.
- `r4a-3-bulk-1440.png`: three chosen, with the Assign to… menu open.

390:
- `r4a-3-bulk-390.png`: two chosen, the toolbar and the mixed "select all" box.
- `r4a-3-search-390.png`.
- `r4a-3-note-390.png`: the thread on its own with the Note tab, full page.

The first try's axe failed while the Assign menu was still closing: its focus guards and half-faded items (aria-hidden-focus,
color-contrast). The spec now waits for the menu to close, and the retake ran clean.

## Ruling proposals

1. Ruling proposal: bulk Assign is shown to every member who reaches the client, because the contact page's owner field lets every such
   member change the owner today — cost: none; if owners are later limited to owners and admins, both places change together.
2. Ruling proposal: Export is a same-origin POST with the conversation id in the form body (the client id stays in the path, as on every
   client page), and the file is `conversation-<YYYY-MM-DD>.csv` — cost: the export cannot be bookmarked or linked.
3. Ruling proposal: a capped export keeps the newest 10,000 entries, includes calls, and says "Automated" for any outgoing message no member
   sent (a workflow, an invoice or review send) — cost: the oldest history of a very long thread is not in the file.
4. Ruling proposal: a mention alert names the contact and quotes the note's first 120 characters (masked as stored), so two notes are two
   alerts rather than one "(2 times)" — cost: the contact's name sits in the bell of everyone mentioned (they reach the client).
5. Ruling proposal: `connect-src` adds the Supabase origin's ws:/wss: twin (Realtime cannot run without it; production gets
   `wss://<project>.supabase.co`) — cost: one more allowed origin, the same host.
6. Ruling proposal: a live change the page already shows does not refresh it again, and an inbound text that arrives while its thread is
   open and in view is marked read up to what the page now shows (EN261 holds) — cost: a thread open in a background tab stays unread until
   it is looked at again.
7. Ruling proposal: a deleted note keeps its row with no words and no mentions, and `author_user_id` has no foreign key (a note outlives
   its author's account) — cost: an alert already sent still names the deleted note's conversation.
8. Ruling proposal: the Note tab is open when the contact can get neither a text nor an email (it is then the one chosen) — cost: none.
9. Ruling proposal: `client-messages.test.ts` "waits for 09:00" should pick its night zone so the next morning is not a Sunday, or expect
   12:00 on Sundays — cost: a test-only change in a Task 72 file (not made here).

## Concerns

- **The int gate is not green**: 732/733. The failure is the Task 72 test's Sunday bug above. It fails on any run whose chosen night zone
  wakes on a Sunday, so on Saturday evenings US time it fails every time. Not touched (out of scope); see ruling proposal 9.
- **Load**: the PC sat at 100% CPU through every run, from Renan's own apps. The first int attempt had 6 timing failures, and R4a-1's
  "each tab and chip" e2e test sometimes needed more than its 30 s before the gate. The gate's e2e passed 38/38.
- `ponytail:` with no search, the list's message part still runs. On a large client it is a BitmapAnd that reads nothing (measured: 0 rows,
  under 2 ms at 10,000 messages). On a tiny client the planner may scan the client's messages and work out `to_tsvector` for each, which is
  cheap at that size. A one-time gate (`(select tsq) is not null`) would end it, in a new migration if a reviewer wants it.
- A note changes no conversation row (EN264), and Realtime watches only conversations (EN266), so another member's new note shows on the
  next refresh, not live.
- The Edit form of a note has no "@" picker (a plain box); "@<email>" typed by hand still mentions, and the server parses it.
- Members have no display names, so a mention is "@<their email>".
- After a bulk action, pages loaded with Load more are dropped (Load more reads them again), so the list starts at the top 50.
- A change between the page's render and Realtime's "Subscribed to PostgreSQL" is not heard; the next change or any action brings it.
- The e2e tests were written after the screen code; the unit, pgTAP and integration tests were seen failing first.
- EN292 reached me after the first gate attempt's int run, which had no lock; every later full suite took the lock.

## Fix round 1 (review `task-r4a-3-review.md`: 3 Important, 5 Minor, 5 Nit; Rulings EN302, EN303)

**Status: DONE_WITH_CONCERNS.** Every finding asked for is fixed and tested. The gate's first e2e run had 2 failures, named below; both were
fixed, and after the final rebase the e2e passed 38/38.

### Rebases and re-stamps (Step 0, N-1, and the controller's later move to 851fdc60)

- Rebased onto origin feat twice: 3d601b0e, then 851fdc60. The ledger changes were autostashed both times (origin had not changed the
  ledger).
- Both of my migrations sorted before origin's new `20261017200203_vault_orphans`, so each was re-stamped with `npx supabase migration new
  … </dev/null`, keeping the order, and folded into the commit that added it (fixup plus autosquash).
  - `conversation_notes_search`: 20261017122949, then 20261017191913, now **20261017204337**. Byte-identical each time (checked with
    `git diff` between the blobs).
  - `conversation_search_fixes`: 20261017192627, now **20261017204340**. Identical except its three comment references to the notes
    migration's file name, which now name 20261017204337.
- 92-13's proxy: `/clients/1/conversations/export` is listed among the paths that go through the proxy (`tests/unit/proxy-matcher.test.ts`),
  so the export's POST gets the member's session. The matcher's route-list test lists `/api` routes only, and this route is not one.
  89/89. The export int test passed 3/3 after each rebase.

### Commits (after the final rebase; the 10 R4a-3 commits above were rebased too, now c6fced39 to 12b11994)

| Hash | Subject |
|---|---|
| b04f0db5 | test(conversations): Task R4a-3 fix round 1: the export route goes through the proxy, so its POST carries the member's session |
| fdef7e08 | fix(conversations): Task R4a-3 fix round 1 data (I-1, I-2, M-2): the search reads the GIN indexes through a definer helper that checks the caller's reach first and reads only that client; a list with no search reads no message or note; a note too long once masked is CV009 |
| 156fd0df | fix(conversations): Task R4a-3 fix round 1 (M-2): a note too long once private numbers are hidden is refused under its box with plain words |
| 8b0362d7 | fix(conversations): Task R4a-3 fix round 1 (I-3, M-3): the list reads everything once each time Realtime confirms the subscription; "N selected" is said politely |
| 9249e6dd | fix(conversations): Task R4a-3 fix round 1 (M-4, N-3): Export conversation fetches the file and says a refusal in the thread's alert; after "Delete note" focus goes to the "Note deleted" line |
| ccb5543f | test(messaging): Ruling EN302: the quiet-hours client message test expects the send gate's own next opening, pinned for every day of the week |
| 6775bce6 | test(conversations): Task R4a-3 fix round 1 e2e: deleted note focus, polite count, a refused export in the inbox's alert |
| 02b279e7 | fix(conversations): Task R4a-3 fix round 1: a note's Save and Delete read the action's own result (both answer null on success), so the edit box closes and the deleted line takes focus |
| fda7fd86 | test(conversations): Task R4a-3 fix round 1 e2e: a note's author edits it before deleting it; the export says so |
| 6abd9701 | fix(conversations): Task R4a-3 fix round 1 gate findings: after a (re)subscription the list reads the page again only when a conversation changed since it was drawn; a live re-read never overtakes the person's own search |

New migration: `20261017204340_conversation_search_fixes.sql`.

### Findings

**I-1: the search now uses the GIN indexes on the member's path.**
- What: `public.conversation_search_hits(p_client, p_q)`, a definer with `search_path ''`, revoked from public and anon and granted to
  authenticated.
  - It runs `private.require_client_access(p_client)` first. That covers membership and aal2, through `accessible_client_ids`, so a
    separate aal2 check would repeat it; aal1 is pinned. Anything not reached gets 42501.
  - It then reads only `p_client`'s messages (with a contact, never a staff notice) and notes not deleted, through the two GIN indexes.
  - It lives in `public` because `authenticated` has no USAGE on `private`.
  - `private.search_query(p_q)` holds the tsquery rule, moved unchanged out of the list.
  - `conversation_list` is re-created from its newest body (same signature and return type; grants restated) and joins the helper.
- pgTAP: 4,000 texts and 1,000 notes are seeded on A and 1,000 "zeppelin" texts on C (user triggers off for the seed only, then ANALYZE).
  As the member, at aal2:
  - the one matching text on A is found, never C's 1,000;
  - EXPLAIN ANALYZE of the list call is under 1 s (the bound);
  - `pg_stat_get_xact_numscans` shows **both GIN indexes scanned** during the member's call.
  - The scan count is how index use is asserted: the definer's own plan does not appear in the caller's EXPLAIN, and `auto_explain` needs a
    superuser.
  - The helper called directly: A's matches only; C, aal1 and unassigned staff refused (42501); no search, no rows.
  - Another agency searching A through the list gets 0 rows: RLS empties its list before the helper is called.
- RED before the fix: the scan-count test failed on the old body (the member's search never touched the GIN index).
- Measured as a member at aal2 on 100,000 messages (10 clients × 500 contacts × 20 texts, rolled back):

  | Query (member, aal2) | Before (review) | After |
  |---|---|---|
  | list, search "furnace" (2,000 matches) | 121–131 ms | **16.4 ms** |
  | list, search "boiler valv" (1 match) | — | **5.5 ms** |
  | list, no search | 135–162 ms | **2.6 ms** |
  | helper alone, "furnace" | — | **3.3 ms** |

- The helper's own plan for a member's call, captured with `auto_explain` (nested statements):

  ```
  Bitmap Heap Scan on messages m  (actual rows=2000 loops=1)
    Recheck Cond: ((to_tsvector('simple'::regconfig, body) @@ '''furnace'':*'::tsquery) AND (client_id = '32'::bigint))
    ->  BitmapAnd  (actual rows=0 loops=1)
          ->  Bitmap Index Scan on messages_body_search_idx  (actual rows=40007 loops=1)
                Index Cond: (to_tsvector('simple'::regconfig, body) @@ '''furnace'':*'::tsquery)
          ->  Bitmap Index Scan on messages_client_id_request_id_key  (actual rows=10000 loops=1)
                Index Cond: (client_id = '32'::bigint)
  ```

**I-2: no search, nothing read.**
- The list calls the helper only under `where (select length(t.q) >= 2 from terms t)`, a one-time filter, and the helper also returns at
  once when the query is null.
- pgTAP as the member: EXPLAIN of the gated call without a term shows `Function Scan on conversation_search_hits h (never executed)`, and
  the transaction's scan counts of `messages` and `conversation_notes` (every index and sequential scan) do not move during a list with no
  search.
- The gate is pinned in `prosrc`. Mutations, each killed: the gate removed (the pin fails), the helper's reach check and client filters
  removed (4 failures), the masked-length check removed (2). A helper made invoker crashes the file (no USAGE on `private`).

**I-3: no change lost to the subscribe gap or a reconnect.**
- The subscription logic is now `watchConversations` (a plain function, `live.ts`). Each `postgres_changes` "Subscribed" (the first join
  and every rejoin) sends `changed("all")`.
- Unit test with a fake client and channel (`tests/unit/conversations/live.test.ts`, 6):
  - the token is set before joining, with the client filter;
  - each confirmation, including after a CHANNEL_ERROR and rejoin, gives one "all", and an error says not live;
  - a 500 ms batch;
  - no session, or a failed session read: no channel, nothing thrown;
  - stop removes the channel, nothing is heard after, and a stop before the join never joins;
  - `changedSince` (below).
- RED first: the module had no `watchConversations`.
- Gate finding 1 (below) changed what "all" does: the list first asks `changedSince`, one small RLS read: "did any of this client's
  conversations change after the page was drawn?" (the page passes its draw time, 5 s early [A] for clock skew). It reads the page again
  only then. An unanswered question counts as yes.

**M-1, Ruling EN303 (carried as C148), no code.**
- `conversations` has replica identity default (`relreplident = 'd'`).
- A probe confirmed it: a member of one agency opened an unfiltered `postgres_changes` subscription, then another agency's contact (and its
  conversation) was deleted.
  - The member received `{"eventType":"DELETE","new":{},"old":{"id":10097},"commit_timestamp":"…"}`: the conversation's id and the time,
    nothing else (no client, contact, preview or text).
  - The UPDATE for that agency's new text just before was not received, because RLS applies to it.
- The app's own channel filters on `client_id`, which a DELETE's old record lacks, so it never gets deletes. The probe was a temporary int
  file, deleted after.

**M-2: masked length.**
- I chose to validate the masked length in the definer. `private.note_body` (newest body; grants restated) also checks
  `char_length(private.redact_text(p_body)) > 5000` and raises CV009 with "This note is too long once private numbers are hidden. Shorten
  it."
- Why: checking the masked text is exact. A check sized for the worst case would have to follow every pattern of `redact_text` and change
  whenever they do.
- Tests:
  - pgTAP for add and edit: 312 SSNs make 4,992 characters typed and 6,552 masked, giving CV009.
  - Int `tests/integration/conversation-notes.test.ts` (2): the action puts CV009's words under the note box (`fieldErrors.body`) for add
    and edit, nothing is stored, and a note that fits is stored masked.
  - RED first: both failed (generic failure). CV009 is registered in `describe.test` and `CODE_MESSAGES`.

**M-3**: "N selected" now sits in an always-present `aria-live="polite"` region outside the checkbox's label, so the box keeps the name
"Select all on this page". e2e checks the region and its text.

**M-4**: Export conversation now fetches the file (POST, the conversation in the body) and saves it through a temporary link.
- A refusal is said in the thread's alert and the inbox stays: `exportProblem`.
  - 404: "This conversation was not found. Open the inbox again."
  - 403: "The export could not start from this page. Reload it and try again."
  - a page instead of the file (a session sent to sign in): "Your session has ended. Sign in again, then export the conversation."
  - otherwise the route's own short plain words, or "Could not export the conversation. Please try again."
  - a network failure: the app's offline words.
- Unit-tested, words through `claimProblems`. e2e: a 404 from the route shows the alert and the h1 stays.

**M-5**: carried as C149 (inbound email must cap or truncate the stored or indexed body). No code.

**N-3**: after "Delete note", focus goes to the "Note deleted" line, a client component that takes focus when it replaces the note just
deleted here.
- Writing its e2e found a real bug: `NoteActions` took the action's `null` data on success for a failure. A note's Save never closed the
  edit box, and Delete never refreshed. Both now read the action's own `ok`.
- e2e: the author edits a second note (the box closes, "· edited"), deletes it, and "Note deleted" is focused. The export then lists it as
  "Internal note, edited" with "Note deleted".

**EN302**: `client-messages.test.ts` now expects the send gate's own next opening (`firstOpening`: Monday to Saturday 09:00, Sunday 12:00,
the next day from 20:00).
- A pure check pins it for all seven weekdays at 21:30 and 05:00 on fixed dates. The test has no fixed clock (the gate reads the database's
  `now()`), so the live check compares against `firstOpening(now)`.
- It failed before (expected 09:00, got 12:00, a Saturday) and passes now (10/10).

N-2, N-4 and N-5 are parked in C142, as ruled.

### Gate (fix round 1; each step once, in order; the EN292 lock around each full suite)

- `db reset`, `seed:packs` (13), `demo:seed` ("Conversations: 5 with texts and calls, 3 unread"; the HQ check holds).
- test:db: **134 files, 6550 passed.**
- unit: **244 files, 5565 passed.**
- int (verbose, `LEDGER\task-r4a-3-fix-1-int.log`): **74 files, 744 passed** (1,534 s).
- typecheck clean; lint 0 errors, 2 warnings (the old ledger mock sources); build compiled; gen:types no diff.
- e2e conversations, settings, navigation: **24 passed, 2 failed, 12 did not run** (6.3 min). Two findings:
  1. **The R4a-3 search test**: "1 conversation matches." never appeared. It was a race: the I-3 "all" refresh arrived a moment after the
     page loaded (when the subscription confirmed), and its search re-run took the newer ticket, so the person's own search answer, which
     sets that status, was dropped. Fix: a live re-run never starts while the person's search is on its way.
  2. **R4a-1's "each tab and chip"**: it went past its 30 s, and the 12 tests after it in that serial block did not run. It has about 25
     page round trips. Under this PC's load it was already near 30 s before this round, and the I-3 refresh on each inbox opened added a
     full page render each time. Fix: the "all" refresh first asks `changedSince` and reads the page only when something changed since it
     was drawn.
  - Both fixed in 6abd9701, with `changedSince` unit-tested. conversations.spec alone afterwards: **16/16 in 3.7 min** (it took 4.2 to 5.8
    min before).

**After the rebase onto 851fdc60** (controller's request; test:db, the proxy test and the export test, plus the rest of what my last
commits touch):
- `db reset`, `seed:packs`, `demo:seed`; gen:types no diff.
- test:db under the lock: **135 files, 6597 passed.**
- Proxy test **89/89**. Int `conversation-export`, `conversation-notes` and `client-messages`: **15/15.**
- unit **245 files, 5576 passed**; typecheck clean; lint 0 errors, 2 warnings; build under the lock compiled.
- e2e under the lock:
  - first try: stopped in global setup's warm-up ("/partners/0/documents answered 500" after `next dev`'s Windows "EPERM … rename
    build-manifest.json"), so no test ran;
  - next run: **38 passed** (7.3 min).
- `demo:reset` done ("Conversations: 5 with texts and calls, 3 unread"; the HQ check holds).

### Concerns (fix round 1)

- The full int suite was not re-run after the final rebase; the controller asked for test:db and the proxy and export checks there, and I
  added the notes and client-messages files. Before that rebase it was 744/744.
- `changedSince` uses the page's draw time, taken 5 s [A] early. If the app's clock ran more than 5 s ahead of the database's, a change in
  that gap would wait for the next change. If it runs behind, there is at worst one extra refresh.
- A search by someone who does not reach the client, sent straight to the helper, is refused (42501). Through the list it is 0 rows,
  because RLS empties the list first. The two answers differ, but neither tells anything about the client.
- The "each tab and chip" test (R4a-1) remains long for a 30 s budget at 100% CPU. It passed in both later runs.
- The note Edit box still has no "@" picker.
