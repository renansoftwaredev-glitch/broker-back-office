# Task R4a-1 report: the Conversations inbox, data, list, thread and badge (lane 1)

**Status: DONE_WITH_CONCERNS** (concerns at the end; none blocks review)

## Commits (branch feat/automation-engine, from 93f2ed20, not pushed)

| Hash | Part | Subject |
|---|---|---|
| 295ed131 | data | feat(conversations): Task R4a-1 data: one conversation per contact kept by triggers on messages and calls, read state, archive, stars, the list and its counts |
| a9681422 | demo | feat(demo): Task R4a-1: Northside opens Conversations with five customers who texted or called, three unread |
| 885cdd96 | Task 102 review | test(messaging): Task 102 review — pin the backfill, the function security and the activity time (coordinator's extra, its own commit) |
| 6bef6c9c | data tests | test(conversations): Task R4a-1: pin each conversations function's security mode, search_path, owner and grants |
| d515e154 | demo | fix(demo): Task R4a-1: the owner's booking text and its reply fit any service deal |
| 128bcc5c | screen | feat(conversations): Task R4a-1: the Conversations inbox: list with tabs, chips and search, the thread with the contact page's reply form, the contact pane, and the menu badge |
| f6395806 | gate | test(conversations): Task R4a-1: rls.test covers the conversations and the stars (a fixture row each, their policy verbs) |
| e4f11f2a | gate | test(conversations): Task R4a-1: CV001 is a CODE_MESSAGES refusal, never a run's reason |

One migration (`20261016222251_conversations.sql`, made with `npx supabase migration new conversations`). No new dependency. Not touched: engine
`step.ts`/`run.ts`, the send gate, payments files. Nothing staged under `.superpowers/`, `docs/design/slogan-options.png`, `docs/screenshots/`,
`scripts/walkthrough/`.

## Mocks (first)

`LEDGER\design\mocks\r4a\`: `mock-r4a-inbox` (1440: list, thread, contact), `mock-r4a-list` and `mock-r4a-thread` (390), each `.html` + `.png`.
Source `design\mock-src\r4a-inbox.mjs`, renderer `r4a-render.mjs` (the 98-3 pattern: `base-local.mjs` shell and tokens, navy sidebar, Petrona
title, data-list rows). Real demo data from the local stack: Northside Heating & Air (Demo) with the seeded conversations (Kofi Gillespie's
furnace question, Dashiell Lovett's missed call, Terrence Sandoval's reply to the owner's booking text with his open deal "AC not cooling:
Sandoval" in New Lead, the Speed to lead emails to Marcus Lindqvist and Hannah Nakamura, Dashiell Hollander, Ingrid Navarro's answered call).
Impeccable used in Operate mode on the incumbent system (no PRODUCT.md/DESIGN.md exists; context ran, extension of the existing world, no
interview possible from a subagent, so the brief stood in for it). Built to the mocks; differences under Deviations.

## 1. Data (migration 20261016222251_conversations.sql)

- **`public.conversations`**: id, client_id, contact_id (unique together, composite FK to contacts, cascade), last_at, last_direction (in/out),
  last_channel (sms/email/call), preview (≤140, checked), unread int ≥ 0 (checked), last_inbound_at, archived_at, created_at, updated_at (the
  schema test requires updated_at and its trigger on every public table). Indexes: `(client_id, last_at desc, id desc)` and the partial
  `(client_id) where unread > 0`.
- **Triggers** (definers in `private`, `search_path ''`, execute revoked from every API role):
  - `conversation_message` after insert on messages, for rows with a contact and not purpose internal. Inbound: +1 unread, last_inbound_at,
    archived_at cleared. Outbound: last_* only. The preview is the stored body (masked by `redact_message`, which runs before insert), one
    line, ≤140; an email with an empty body shows its subject.
  - `conversation_call_insert` / `conversation_call_update` on calls. `call_record` inserts a call with its direction only and sets the contact,
    the answer and the voicemail in later writes (one per Twilio callback, any order), so an insert-only trigger would never see a contact;
    the update trigger fires only when one of contact_id, answered, duration, voicemail_ref, voicemail_seconds changes. A call adds 1 to unread
    once: the first write that makes it an unanswered inbound call with a contact (a missed call or a voicemail).
  - Both go through `private.conversation_touch` (one upsert): an entry at or after the newest moves last_* and the preview; an older one (a
    call's late callback after a text came in) leaves them; unread adds.
  - Call words: `private.call_preview` = `callPreview` in `src/lib/conversations/words.ts`: "Missed call", "Call, 3 min", "Call, 45 sec",
    "Voicemail, 0:42", "Call in progress", "Call, answered", "Call, no answer" (outbound).
- **Backfill** `private.conversations_backfill()`: every conversation from stored messages and calls, newest entry for last_* and preview, the
  newest inbound for last_inbound_at, **unread 0**; `on conflict do nothing`, so a second run adds and changes nothing. Ran in the migration.
- **`public.conversation_stars`** (user_id default auth.uid(), conversation_id, PK both, cascade both ways). Grants: select, insert
  (conversation_id only), delete to authenticated. Policies: own rows only and only on a conversation the caller can see (the subquery runs
  under conversations' RLS).
- **RLS on conversations**: select `client_id = any(array(select private.accessible_client_ids()))` (client_ids_of + aal2). Members: select
  only; no insert, update or delete grant.
- **Functions**: `conversation_read(p_id)` (unread 0), `conversation_unread(p_id)` (`greatest(unread, 1)`), `conversation_archive(p_id, p_on)`:
  definers that check the caller reaches the conversation's client; anything else, and an unknown id, is the same `CV001 conversation not
  found` (no oracle). `conversation_list(...)` and `conversation_counts(p_client)`: invokers. Each `revoke … from public, anon`, granted to
  authenticated.

## 2. Screen (`/clients/[clientId]/conversations`)

- `page.tsx` + `loading.tsx` (Task 99's style: the real header, static blocks in the inbox's own layout). Gated by the `inbox` module
  (`moduleOn`), the locked page otherwise.
- **1440**: three panes in one card filling the viewport (list 22 rem, thread, contact 19 rem); each pane scrolls on its own.
  - **List** (`components/conversations/inbox-list.tsx`): tabs Mine / Unassigned / All with unread counts (tab semantics: tablist, tab with
    aria-selected and aria-controls, tabpanel, arrow keys, Home/End); chips Unread, Starred, Awaiting reply (buttons, aria-pressed); a channel
    menu and a tag menu (the client's tag options); a search box (name, phone or email, as you type) that goes to a **server action**, never the
    address (R48); rows are links named with their unread and starred state (`"Rosa Inbound, unread, Text, 10 min: Can you come …"`), with
    initials, preview, channel icon, relative time ("25 min", "3:56 PM", "Yesterday", "Wed", "Oct 9"), unread dot and star; Load more at 50
    (cursor `(p_before, p_before_id)`); "Show archived" / "Back to all".
  - **Thread** (`thread.tsx`, `thread-actions.tsx`): header with the name, phone, owner ("you" for the signed-in owner), Star, Mark unread,
    Archive (Bring back when archived), Open contact (icon buttons with names and tooltips). Messages and calls oldest first under a heading per
    day, in a column-reverse box that starts at the newest with no script; each entry: channel and direction in words ("Text from Terrence",
    "Text to Terrence"), time, "Automated" (enrollment_id or step_run_id), "Sent by <email>" (sent_by), delivery in words (`status.ts`: Sent,
    Delivered, "Failed: <run log reason>", "Filtered by the carrier" for Twilio 30007, "Blocked: <reason>", "Demo: not sent"). Calls: words,
    "Incoming call, answered / not answered", players for recording and voicemail through the existing audio route. Under it, the contact page's
    `SendMessageForm` (radios in a row here).
  - **Contact pane** (in `page.tsx`): phone, email, tags, the existing OwnerForm (assigning), open deals with pipeline and stage (no money),
    open tasks, "Open the contact page".
- **768–1279**: list and thread; the contact pane behind **Details** (a panel over the thread; Close details or Escape, focus back).
- **390**: the list fills the screen; a row opens the thread alone with "← Conversations" (the page header hides), Details opens the contact
  pane over the card; no sideways scroll.
- **Opening a thread** calls `conversation_read` once (only when unread > 0) through a server action that calls `refresh()`; the list's dot,
  the tab counts and (through the `conversations:changed` event) the menu badge drop. Selecting is `?c=<id>`.
- **Empty states**: No conversations yet; No unread conversations; No conversations match these filters / this search; Nothing archived; per-tab
  ("No conversations here"); "Texting is not connected yet" (sendingReady, as the Workflows list reads it) with "Open Settings, Connections" for
  owners and admins only, "An owner or admin can connect it." for staff; "Choose a conversation"; "This conversation was not found".

## 3. Menu badge

`src/lib/nav.ts`: the placeholder comment is replaced by **Conversations** under Customers (after Deals), `module: "inbox"`, `count: "unread"`.
The count is read through the existing shell read: `shellRequest` gains `what: "unread"` (POST /api/shell → `conversation_counts(p_client).all`,
under RLS), `askUnread` in shell-client; the sidebar's count hook is shared by Workflows and Conversations and reads the unread count again on
each page and on the inbox's `conversations:changed` event. The link's name says it: "Conversations (2 unread)". `app_shell()` was not used:
it is read once per layout render, and the badge must drop without a reload.

## Demo seed

`scripts/demo-data.ts` `demoConversations` (pure; Northside only) and `scripts/seed-demo.ts` `seedConversations`: five customers with a phone
made at least three days ago, two of them the owner's (so Mine is not empty): an answered call (5 min, read), a thank-you the owner answered
(read), the owner's booking text and the reply (unread), a missed call (unread), a furnace question (unread). Stored as the app stores them
(inbound texts as handleInboundSms, the owner's text as a one-off "Demo: not sent" with sent_by and its timeline line, calls with their
timeline line); read ones marked through `conversation_read` as the owner. Seed prints "Conversations: 5 with texts and calls, 3 unread".
docs/demo.md updated (the Northside row; receiving texts and calls are no longer in the "not in the demo" line). Unit test in
`tests/unit/scripts/demo-data.test.ts` (7 cases, one per "now").

## Tests

- **pgTAP** `supabase/tests/conversations.test.sql` (63): the message trigger (outbound only moves last_*, inbound adds and unarchives, the
  masked preview, 140 characters, an older inbound adds but leaves last_*, a contact-less text and a staff notice make none); the call trigger
  through `call_record`'s real callback order (ringing 0, missed +1, voicemail and duration change words not count, answered 0, contact-less
  none, a late write to an older call keeps a newer text's preview); the nine call words; the backfill (adds the missing one with unread 0 and
  the newest inbound time, a second run adds 0, no count changes); RLS (owner, assigned staff, aal1 none, unassigned staff none, another agency
  only its own; members cannot update/insert/delete or reach the private upsert); read/unread/archive refuse another client's id and an unknown
  id with the same CV001 and change nothing; stars own only (never for someone else, never on an unseen conversation, others' unseen and
  undeletable); `conversation_list` tabs, chips, channel, tag, search (name, phone digits, email, a `%` is literal), paging, an unknown tab,
  another client; archive and the archived tab; counts; an inbound text unarchives. Plus one pin of every function's security mode,
  search_path '', owner and grants. Mutation checks: the once-per-call rule removed → 3 failures; a grant to anon / a dropped search_path →
  the pin fails; all reverted.
- `schema.test.sql` (grant matrix: conversations read-only for members; conversation_stars as registrations: select, delete, column insert)
  and `rls.test.sql` (a fixture star per client; conversations SELECT only; stars DELETE, INSERT, SELECT; stars excluded from the client_id
  sweep, which only reads tables with a client_id).
- **Unit**: `tests/unit/conversations/words.test.ts` (33: call words, time words in Chicago, the filters in the address and their links,
  delivery words, claimProblems over the tab, intro and empty-state words); `nav.test.ts` (Conversations under Customers with its count and
  module); `describe.test.ts` (CV001 named as a CODE_MESSAGES code); demo-data (7). Seen failing first: words.test (module missing), then 1
  failure (the week boundary: 6 days ago reads "Sat", test corrected), then green.
- **e2e** `tests/e2e/conversations.spec.ts` (4, own owner and HVAC client on Starter, `seedConversations` helper in users.ts): three panes at
  1440 (pane boxes side by side), opening a thread clears its dot, the All count and the badge ("Conversations (2 unread)" → "(1 unread)"),
  a reload opens the same conversation, Mark unread brings the dot and badge back; every tab, chip, menu, the search (and that the text is not
  in the address), star, archive, Show archived, Bring back; a reply by email through the reused form (Resend mock) shows in the thread with
  "Sent by" and moves the row's preview; at 390 the list alone, the thread alone with the back link, Details with focus on Close, Escape back
  to Details, back to the list; axe at each step; scrollWidth ≤ width.
- All new client-facing strings (about 60, from the components and CODE_MESSAGES.CV001) through `claimProblems` in a throwaway unit test: 1/1
  passed, deleted.

## Gate (each once, in order; re-runs noted)

- `npx supabase db reset` → `npm run seed:packs` (13 packs) → `npm run demo:seed` ("Conversations: 5 with texts and calls, 3 unread").
- `npm run test:db`: first run **132 files, 6322 tests, 3 failed** (rls.test: no fixture row for conversation_stars, the stars in the
  client_id sweep, the policy verbs of the two new tables); fixed (f6395806); re-run **132 files, 6322 passed**.
- `npm test`: first run 235 files, **5431 passed, 2 failed**: describe.test (CV001 had no words; fixed in e4f11f2a) and
  `proposals/what-if.test.ts` (its 30 s timeout under load: 33.1 s; another lane's full e2e was running, CPU at 93%). Re-run: **5432 passed,
  1 failed**, what-if again at 35.3 s; alone it passes **19/19**. Not touched by this task.
- `npm run test:int`: **71 files, 725 passed**.
- `npm run typecheck`: clean. `npm run lint`: **0 errors**, 2 warnings (the old ledger mock sources, as before).
- `npm run build`: compiled; `/clients/[clientId]/conversations` is a dynamic route.
- `npm run gen:types`: **no diff**.
- e2e `conversations`, `clients-contacts`, `client-messages` (+ `navigation`, as the menu changed): **16 passed, 1 failed, 6 did not run**.
  The failure: clients-contacts' first test, `createClientInUi` waiting 5 s for the new client's contacts page ("Creating…" still showing,
  the dev server compiling that page while lane 2's full e2e held the CPU at 93%); failed the same way alone. Re-run once lane 2's load
  dropped: **clients-contacts 7/7 passed**. conversations 4/4, client-messages 1/1, navigation 11/11 in the first run.
- `npm run demo:reset`: done (and again after the screenshots, which open a conversation and so mark it read).
- Impeccable detector over the new UI files: `[]`.

## Screenshots (after the build)

`LEDGER\design\built\r4a\`: `r4a-inbox-list-1440.png` (no conversation open), `r4a-inbox-1440.png` (Terrence open: three panes),
`r4a-list-390.png`, `r4a-thread-390.png`, `r4a-details-390.png`. Demo agency, Northside Heating & Air (Demo), signed in as a temporary admin of
the demo agency (removed after), dev badge hidden. The spec that took them ran axe (no violations) and checked scrollWidth ≤ width at each
size; it was never staged and is kept as `design\mock-src\shots-r4a.spec.ts.txt`.

## Deviations

1. **`conversation_list` takes `p_before_id`** beside `p_before`: the cursor is `(last_at, id)`, so rows sharing a timestamp (one seed
   transaction stores many at the same `now()`) are never skipped or repeated between pages.
2. **`conversations` and `conversation_stars` have `updated_at`** and its trigger: the schema test requires it on every public table.
3. **The call trigger is on insert and on update** of the call's facts (see Data): `call_record` sets the contact after the insert.
4. **Mark unread is `greatest(unread, 1)`**, not "set to 1": a conversation already at 3 keeps 3.
5. **Archived is reached by "Show archived"** under the list (and "Back to all"), not a fourth tab; the brief names three tabs.
6. **The contact pane is a column from 1280 px**; from 768 to 1279 px it is behind Details too (three panes do not fit beside the rail).
7. **Mark unread and Archive close the thread** and go back to the list (otherwise the open thread would mark it read again on the next
   visit's mount); Star stays.
8. **The menu badge is read through `/api/shell`, not `app_shell()`**, so it drops without a reload.
9. Thread entries are the newest 200 messages and 200 calls; beyond that a line points to the contact page.

## Concerns

- **A client with no plan row sees no Conversations** (menu item hidden, the page locked): the inbox module is in every plan, but a client on
  no plan gets the core modules only. Real clients created before plans may have none. The e2e client is put on Starter for that reason.
- **Fast double clicks act on the screen as it was**: a chip or menu pressed again before the first change has been applied builds its address
  from the old filters (the e2e waits for each to apply). Same for a thread action pressed while another thread is still opening.
- **Load more** says "more" whenever a page is full, so exactly 50 rows show a Load more that finds none ("That is every conversation.").
- **Awaiting reply = last_direction 'in'**, so an answered inbound call counts as awaiting, as the brief defines it.
- A contact merge would not move a conversation (merges do not move messages today; the merged-away contact's conversation goes with it).
- The `what-if` unit test's 30 s timeout fails under the other lane's load (not this task's code); it passes alone.

## Task 102 review tests (coordinator's extra, commit 885cdd96)

`supabase/tests/inbound_text_activity.test.sql`, 12 → 15 assertions, no migration change:
1. **Backfill direction (M1)**: a failed and a blocked outbound text with no line get none from the backfill. Mutation m6 (`direction = 'in'`
   removed): **2 failures** ("adds the two missing lines", the new case). Reverted.
2. **Security (M2)**: one pin: the trigger function a definer, the backfill an invoker, both postgres-owned with `search_path=""` (`coalesce`d,
   so a missing proconfig fails; `bool_and` skipped nulls and let the first version pass a dropped search_path), and no EXECUTE for anon,
   authenticated or service_role on either. Mutations: definer without search_path, backfill without search_path, trigger function as
   invoker, execute granted to authenticated on the backfill, execute granted to anon on the trigger function: **each fails the pin**. Reverted;
   both functions checked again after (`prosecdef` t/f, `search_path=""`, ACL `postgres=X` only).
3. **Activity time (L2)**: an inbound text stored 4 days back gets its line at that time. Mutation m10 (`now()`): **2 failures** (the new case
   and the every-line check). Reverted.
Run after all reverts: 15/15; in the full test:db run, green.

## Pre-review fixes

**Commits:**
- e7162a99 feat(plans): Ruling EN260: Conversations is core: every client has the inbox, plan or no plan; a saved offer that lists it still reads
- e1801929 fix(conversations): Task R4a-1 pre-review: quick presses build on the filters last asked for, and the list stays mounted while they apply
- a238aa3c fix(conversations): Task R4a-1 pre-review: Load more shows only when another conversation follows (51 asked, 50 shown)

**1. Ruling EN260: Conversations is core.**
- Migration `20261016235142_inbox_core.sql` (made with `npx supabase migration new inbox_core`). The core keys are now crm, automations and inbox in:
  - `private.client_has_module`;
  - `private.client_setup`, whose 'modules' never lists a core key;
  - `public.client_entitlements`;
  - `public.client_plan_set`, which refuses the inbox as an add-on;
  - the `client_plans.addons` check. Any 'inbox' add-on is dropped first; none was expected, since the inbox was never sellable.
- `private.default_setup` drops the inbox from the plans' includes. Each function is re-created from its newest body with that one change, and its grants are restated.
- TS: `CORE_MODULE_KEYS` = crm, automations, inbox. `DEFAULT_SETUP`'s includes lose the inbox, matching the SQL literal.
- An offer saved while the inbox was a plan module still reads. `offerSchema` leaves the inbox out of a saved plan's or tier's includes and out of the add-on prices (`BECAME_CORE`), and never refuses it. crm and automations are still refused as before.
- The offer form shows "Conversations inbox and texting: Always included" on each plan.
- The menu item keeps `module: "inbox"`, which is now always on. The e2e client is on no plan, which proves it.
- Pins updated:
  - unit setup (core list, `noEntitlements`, `hasModule`, pinned defaults);
  - unit entitlements (`moduleOn` for the inbox with no read; the "off" example is now courses);
  - unit shell (the gated example is now courses; a core item shows with no plan);
  - unit offer-form (9 "Always included", none ticked);
  - unit offer (the round-trip uses courses; a new case: a saved offer listing the inbox reads without it, which failed on the old schema);
  - pgTAP plans_entitlements (default literal; the core on for a client with no plan; the entitlements list; client_setup never lists a core key; client_plan_set and the column refuse the inbox; 50 → 54);
  - pgTAP usage.test (the entitlements list);
  - e2e navigation and design (Customers: Contacts, Deals, Conversations, Reviews).

**2. Fast clicks.**
- `inbox-list.tsx` keeps the filters last asked for in a ref. Every tab, chip and menu change is built on them, so a second press before the first change applies builds on it. The tabs, chips and menus show the asked state at once.
- The channel and tag menus are now menu items that call the same function (they were links whose addresses came from the last render). Tabs are still links (open in a new tab works); a plain click goes through the same function.
- The list is no longer remounted on each change of filters (the page dropped its `key`), so a menu opened while a change is applying stays open. When the page arrives with other filters, the extra pages loaded for the old ones go (the "store what the last render saw" pattern), and an active search runs again for the new filters.
- e2e: Unread then Awaiting reply pressed at once gives `?unread=1&awaiting=1`, the right rows, and both still pressed after a reload. A chip then a menu choice pressed at once gives `?awaiting=1&channel=call`.
- Run against the old list, the test failed (only `?awaiting=1` was applied). Restored after.

**3. Load more.**
- Migration `20261016235507_conversation_list_peek.sql`: `conversation_list`'s cap is 51; the default stays 50. `readInbox` asks for 51, shows 50, and says "more" only when the 51st row exists.
- Unit `tests/unit/conversations/inbox.test.ts` (4 cases):
  - asks for 51;
  - exactly 50 rows: 50 shown, no more;
  - 51 rows: the first 50 shown, more;
  - 12 rows: no more.
- Seen failing first: 3 of 4 failed before the change.

**Gate:**
- `npm run test:db`:
  - First run: **132 files, 6326 tests, 1 failed**. usage.test pins the entitlements list, which now holds the inbox; fixed.
  - Re-run: **132 files, 6326 passed**.
- Unit (conversations, plans, proposals, shell, nav, the plans and offer actions, demo data): **25 files, 644 passed**.
- `npm run test:int`: **71 files, 725 passed**.
- `npm run typecheck`: clean. `npm run lint`: **0 errors**, 2 warnings (the old ledger mock sources).
- `npm run gen:types`: no diff.
- e2e conversations + navigation:
  - First run: **12 passed, 1 failed, 2 did not run**. The chip-then-menu step lost its open menu, because the list remounted when the first change applied. That is why the list now stays mounted.
  - Re-run: **15 passed** (conversations 4/4, navigation 11/11).
- design.spec was updated for the menu (Customers now 4 links) but not run; the gate did not name it.

## Fix round 1 (review `task-r4a-1-review.md`: 4 Medium, 6 Low, 7 Info)

**Commits:**
- f124b603 fix(conversations): Task R4a-1 fix round 1: a linear backfill, a read that clears only what was seen (EN261), per-conversation thread state, phone focus, refresh-safe Load more, links on the asked filters, busy buttons keep focus, the pgTAP gaps
- 9f489a23 test(design): Task R4a-1 fix round 1: conversations is a route word of the menu's links

`20261016222251_conversations.sql` and `20261016235507_conversation_list_peek.sql` were edited in place (feat is unpushed and the migrations have run
nowhere shared). The local stack was reset (`db reset`, `seed:packs`, `demo:seed`: "Conversations: 5 with texts and calls, 3 unread"), and
`database.types.ts` was regenerated (`conversation_read(p_id, p_seen)` returns the unread count).

| # | Finding | Done | How |
|---|---|---|---|
| M1 | design.spec: the menu link fails the allow-list | **Done** | "conversations" added to `ROUTE_WORDS`. design.spec in full: **41/41**. |
| M2 | Quadratic backfill under the triggers' lock | **Done** | One set-based statement: `max(e.at) filter (where e.inbound) over (partition by client_id, contact_id)` with `distinct on`. Timed on 20,000 seeded conversations (60,000 messages and 4,000 calls, one rolled-back transaction, triggers off while seeding): **old 254.9 s, new 1.17 s**, both 20,000 rows. Compared as sets (`except` both ways): **0 rows only in the old, 0 only in the new**. |
| M3 | The Star state carries over | **Done** | `ConversationThread` and the contact pane are keyed by conversation id, so the Star, a problem message, the reply form and the OwnerForm status all start fresh. e2e: star Theo, open Uma (not starred), back to Theo (starred). With the key removed, the test fails (`aria-pressed` "true" on Uma). |
| M4 | Focus lost below 768 px | **Done** | `thread-focus.tsx`: on a phone, opening a thread focuses its heading (`#thread-name`, `tabIndex=-1`); the back link records the conversation it leaves, and the list focuses that row (`data-conversation`). e2e at 390, by keyboard: Enter on a row puts focus on the heading; Enter on "← Conversations" puts focus back on that row. Without `FocusOnOpen`, the test fails. |
| L1 | A row lost after Load more plus a refresh | **Done** | When a refresh's first page ends on another row, the pages loaded after it are dropped (they were cut at the old end), and Load more goes on from the new end. |
| L2 | Links build on the rendered filters | **Done** | Row links, "Show archived" and "Back to all" build on the filters as asked. The two archive links and the tabs go through the same `go`; a new tab or window still opens the address. e2e: Unread off, then a row at once, opens `?awaiting=1&c=<id>` with the chip off. |
| L3 | A read clears texts never seen (Ruling EN261) | **Done** | `conversation_read(p_id, p_seen)` zeroes only when `last_inbound_at` is null or not newer than `p_seen` (the page's `last_inbound_at`). It returns the count after, which the list's dot uses. pgTAP: a read from an older page keeps 2; a read with the newest inbound clears. Mutation (the condition removed): killed. The demo seed passes the time it read. |
| L4 | The list scans every conversation | **Noted** | A `ponytail:` comment in `conversation_list_peek.sql` names the ceiling (41 ms at 10k, linear, about 0.4 s at 100k) and the upgrade (`return query execute` with only the active filters so the order index serves, plus an index on unread and the owner join). |
| L5 | Busy buttons drop focus | **Done** | `aria-disabled` while busy, and presses are ignored; the buttons stay mounted. e2e: Star is still focused after it is pressed. |
| L6 | Five surviving pgTAP mutations | **Done** | Each now killed, then reverted. **c21** (Mark unread sets 1): Bo is raised to 2 first, and "keeps its count (2, not 1)" fails. **c20** (archive ignores `p_on`): archive then bring back Cy; "not archived" and five list cases fail. **c18** (`last_inbound_at` from the newest write): after the older inbound, the check that `last_inbound_at` stays fails. **c27** (backfill inbound from any entry): Dee now has a newest outbound reply, and the newest-inbound check fails. **c5** (no purpose filter): an internal message naming Ann must change nothing, and fails. |
| I1 | The preview helpers kept PUBLIC execute | **Done** | Revoked from public, anon, authenticated and service_role; added to the closed list of the security pin. |

conversations.test.sql: 63 → **69** assertions.

**Gate (each once):**
- `npm run test:db`: **132 files, 6332 passed**.
- Unit (conversations): **2 files, 37 passed**.
- `npm run test:int`: **71 files, 724 passed, 1 failed**. The failure is `connectors-ghl-sms` "the poll reads every page up to its bound", which got 600 of 1,000. That poll stops reading pages near its deadline, and the CPU was at 87–93% from the other lane. Re-run alone: **19/19**. It passed in the two earlier int runs, and this round changes no inbound path.
- `npm run typecheck`: clean. `npm run lint`: **0 errors**, 2 warnings (the old ledger mock sources).
- `npm run gen:types`: no diff after the commit.
- e2e conversations, navigation and design, in full: **56 passed** (conversations 4, navigation 11, design 41).
- Mutation runs this round: 6 pgTAP (the five L6 mutations and EN261), each killed, then reverted. The restored suite: 69/69. Two e2e mutations (the thread unkeyed for M3, no `FocusOnOpen` for M4), each failing its test, then restored.

## Fix round 2 (re-review 1: 1 Medium, 2 Low)

**Commits:**
- a16e760e fix(conversations): Task R4a-1 fix round 2: EN261 by a commit-order inbound counter: a read clears only the inbound events its page showed
- 701e906c fix(conversations): Task R4a-1 fix round 2: Mark unread, Archive and Bring back keep focus on the row (or the one in its place) and say what happened; Load more reset pinned

`20261016222251_conversations.sql` was edited in place again (still unpushed). The local stack was reset and reseeded, with "Conversations: 5 with texts and calls, 3 unread". The types were regenerated.

| # | Finding | Done | How |
|---|---|---|---|
| R1-M1 | EN261's time mark loses a missed call or a late-committing text | **Done** | `conversations.inbound_seq bigint not null default 0`. `conversation_touch` adds `p_new_inbound` to `unread` and `inbound_seq` in the same upsert statement, under the row's lock, so the count follows the order the events reach the row. That covers the missed-call update too. The backfill leaves it at 0. The page renders the `inbound_seq` it showed. `conversation_read(p_id, p_seen_seq)` sets `unread = least(unread, greatest(0, inbound_seq - p_seen_seq))`. The `least` is added to the coordinator's formula: a read from an old page never raises a count that another read cleared (pinned). It returns the count after; the CV001 path is unchanged. The time condition is gone. |
| R1-L1 | Mark unread, Archive and Bring back drop focus | **Done** | Before closing the thread, `leaveThread(id, words)` records the conversation and announces what happened through the list's status line: "Marked unread.", "Archived. Show archived lists it.", "Brought back to the inbox." The list then focuses that row. If the row has left the view, it focuses the row now in its place (the last row when it was last). If no row is left, it focuses the selected tab. This works at every width. |
| R1-L2 | Four surviving pgTAP mutations; Load more reset unpinned | **Done** | See below. |

**pgTAP** (conversations.test.sql, 69 → **78**):
- **The reviewer's two cases, each reproduced:**
  - (a) Gus's call rings, he texts, the page renders (seq 1), and the no-answer callback lands. The read returns **1**, leaving unread 1 of 2 inbound events.
  - (b) Hal's text B, then the page, then text A dated a minute earlier. The read returns **1**, and `last_inbound_at` did not move.
- **Further cases:**
  - Ann's read from a page one event behind returns 1 and keeps 1. The read having seen everything returns 0.
  - Mark unread on Cy (no inbound event), then a read with its seq, clears it (the old e3 path).
  - A read from a page that showed nothing never raises the count (`least`).
  - `inbound_seq` counts only inbound events (Ann: 2 in, not the text and email out).
  - Eve, a second contact of client C with only an older inbound, keeps her own newest inbound after the backfill (e6).
- **Mutations, each killed, then reverted:**
  - read clears all;
  - read returns 0 (e4);
  - off by one on the seq (e7's counterpart);
  - `least` removed;
  - `inbound_seq` never moves;
  - `inbound_seq` counts every entry. This one first survived; the "only inbound events count" case kills it;
  - backfill window partitioned by client only (e6).
- The restored suite: 78/78.

**e2e:**
- 1440:
  - Mark unread by keyboard: focus is on Rosa's row, and "Marked unread." is shown.
  - Archive Uma (the last row) by keyboard: focus is on Theo, the row now last, and the archive words are shown.
  - Bring back from the archived view, which leaves it empty: focus is on the All tab, and "Brought back to the inbox." is shown.
- 390: Mark unread by keyboard puts focus on Theo's row in the list, with the words.
- New test, "Load more stays whole when a refresh brings a new conversation":
  - 55 conversations; Load more gives 55 and no button.
  - A new contact texts, and opening a row draws the page again: Newcomer first, and Load more shows again.
  - The result is **56 distinct rows**, with "Bulk 50" and "Bulk 55".
- Mutations, each restored:
  - The reset removed: 55 rows, "Bulk 50" lost: **killed**.
  - `leaveThread` removed from Mark unread: focus is not on the row: **killed**.

**Gate (each once):**
- `npm run test:db`: **132 files, 6341 passed**.
- Unit (conversations): **2 files, 37 passed**.
- `npm run test:int`: **71 files, 725 passed**.
- `npm run typecheck`: clean. `npm run lint`: **0 errors**, 2 warnings (the old ledger mock sources).
- `npm run gen:types`: no diff.
- e2e conversations, navigation and design: **57 passed** (conversations 5, navigation 11, design 41).
