# Task R4a-1 review: the Conversations inbox (data, list, thread, contact pane, menu badge) and the Task 102 review tests

Branch feat/automation-engine, 93f2ed20..a238aa3c (11 commits), reviewed in `AI CRM Platform Automations` (lane 1: stack 553xx, app 3100).
The DB was already at 20261016235507. Nothing was committed or staged. Every mutation was reverted: source files with `git checkout -- <file>`;
DB mutations ran inside a transaction that the test file's own `rollback` undid. Afterwards I re-checked the function ACLs, proconfig and trigger
definitions, and re-ran conversations (63/63), inbound_text_activity (15/15) and plans_entitlements (54/54). Throwaway probe files (an e2e spec, a
claimProblems unit test) were deleted. Scratch DB rows (agency `zz-review-r4a1`) were deleted. `git status` shows only the `.superpowers/` edits
that were there before.

## Verdicts

- **Spec verdict: MET.** Every item in the brief is built: the data, triggers, backfill, stars, RLS, functions, counts, screen, 390 flow, badge and
  tests. The six accepted departures hold as described.
- **Quality verdict: Needs fixes.** There are four Medium findings:
  - design.spec is red: the new menu link fails the link allow-list.
  - The backfill is quadratic and runs while it holds a write lock on messages and calls.
  - The Star state carries over from one conversation to the next.
  - Focus is lost when a thread opens or closes below 768 px.

Counts: Critical 0, High 0, Medium 4, Low 6, Info 7.

## Checks

1. **Triggers.**
   - Concurrency holds, on committed rows:
     - Three inbound texts at once for a contact with no conversation (two blocked behind the first) gave 1 row with unread 3. No lost
       increment, no duplicate. `on conflict do update` re-reads the locked row.
     - Three `call_record` callbacks at once on one call (answered false twice, plus a voicemail) gave unread 1. `call_record` locks the call
       `for update`, so the second update's OLD already has `answered = false`.
     - A retried callback still gave 1.
   - The update trigger does not double-count.
   - Orphans and leaks:
     - No contact-merge function exists in the code (no merge moves messages or calls).
     - Deleting a contact cascades the conversation and its stars. `calls.contact_id` is set to null, and the update trigger skips it
       (`when new.contact_id is not null`), so nothing is recreated.
     - The composite FKs on `messages`, `calls` and `conversations` (client_id, contact_id) make a cross-client conversation impossible.
     - Trashed clients drop out through `accessible_client_ids`.
   - The trigger's cost on insert is lost in the noise: 3,000 inserts took 5.4 s with it off, 5.5 s with it on, and 2.5 s on the update path.
2. **Backfill.**
   - It is idempotent with unread 0 (pgTAP, and mutations c11 and c12 are killed).
   - It is **not fast on a large table**: see M2.
3. **`conversation_list`.**
   - Mine, Unassigned, the chips, the tag, the archived tab and paging with ties are correct (mutations c6, c7, c13 and c23 are killed).
   - `p_q` is a bound value: no dynamic SQL, and `\`, `%` and `_` are escaped (c8 killed).
   - EXPLAIN on 10k conversations: see L4. It runs in 16–120 ms.
4. **Read, unread and archive** give the same `CV001 conversation not found` for another client's id and for an unknown id (pgTAP; c9 and c22
   killed).
   - `p_on` null is checked only after the membership check, so it is not an oracle.
   - A star insert on an unseen or unknown id fails RLS (42501), which the action maps to CV001. An unstar of either deletes nothing, with the
     same answer.
5. **EN260 (inbox is core).**
   - The five re-created functions differ from their newest bodies only by the inbox key. I diffed them against plans_entitlements,
     plans_own_accounts and lender_hub_gate.
   - `module_client_ids` goes through `client_has_module`.
   - Proposals decide "live" from the registry status (the inbox is still `planned`), not from plan includes. Nothing changes in proposals.
   - The billing fee is unaffected: the inbox was never an add-on and is in no `addon_prices`.
   - Saved offers drop the key (`BECAME_CORE`).
   - No side effect found.
6. **UI.**
   - The fast-click fix works for tabs, chips and menus (mutation u1 killed). It does not cover row links or the archived links (L2).
   - Load more is correct at 50, 51 and 55 rows ("5 more conversations loaded.", button gone), but one row vanishes after a refresh (L1).
   - The 390 flow passes, with no sideways scroll.
   - Focus management fails (M4, L5).
   - The badge drops after a read (mutation u2 killed).
   - Runs:
     - design.spec fails (M1).
     - conversations 4/4 and navigation 11/11.
7. **Task 102 tests**: they kill all three earlier survivors, M1, M2 and L2 (m6, m8 and m9, m10). See the mutation table.

## Findings

### Medium

- **M1. design.spec fails: the new Conversations link is not in the link allow-list.**
  - Where: `tests/e2e/design.spec.ts:84` (`ROUTE_WORDS`); the failure is at `:393`.
  - Failure: "dashboard: key numbers, stage panel and due today" fails with `segment "conversations" is neither a number nor a route word`.
    The menu now links to `/clients/<id>/conversations` from every client page. design.spec is serial, so the 15 tests after it never run.
    The report says design.spec "was updated … but not run".
  - Scenario: the merge gate's e2e run is red, and 15 design checks (sidebar, skip link, switcher, mobile navigation, theme) silently stop
    guarding.
  - Fix: add `"conversations"` to `ROUTE_WORDS`. Verified: with that one word, design.spec passes **41/41** (reverted after).

- **M2. The backfill is quadratic, and it runs inside the migration while it holds a write lock on `messages` and `calls`.**
  - Where: `supabase/migrations/20261016222251_conversations.sql:174`.
  - Cause: `(select max(i.at) from entries i where i.client_id = e.client_id and i.contact_id = e.contact_id and i.inbound)` scans the
    materialized CTE once per row. The migration creates the triggers on `messages` and `calls` (`:130`, `:147`, `:149`) and then runs the
    backfill (`:184`) in the same transaction. CREATE TRIGGER holds ShareRowExclusiveLock on both tables until commit.
  - Measured, rolled back:

    | Conversations | Messages | `conversations_backfill()` |
    |---|---|---|
    | 10k | 20k | 18.4 s |
    | 20k | 60k | 207.6 s |

    The same insert with `max(e.at) filter (where e.inbound) over (partition by e.client_id, e.contact_id)` took **0.43 s** on the 20k set
    (20,000 rows either way).
  - Scenario: hosted data with tens of thousands of contacts and their history makes the deploy's migration run for many minutes. Throughout
    it, every insert into `messages` and every `call_record` waits on the lock. Inbound-text webhooks and voice callbacks time out, and
    Twilio does not resend an inbound SMS, so those texts are lost.
  - Fix: use the window form. The pgTAP backfill assertions still apply.

- **M3. The Star button keeps the previous conversation's state.**
  - Where: `src/components/conversations/thread-actions.tsx:31` (`useState(starred)`). `ThreadActions` is not keyed per conversation
    (`thread.tsx:59`).
  - Probe (1440): star Theo, then click Uma's row. Uma's Star has `aria-pressed="true"`; after a reload it is `"false"`.
  - Scenario: staff see a conversation as starred when it is not. Pressing Star sends `on: false` (a no-op) and flips the button off, so a
    second press is needed. Screen readers announce the wrong state. The `problem` message also carries over.
  - Fix: `key={conversation.id}` on `ThreadActions`, or on the thread.

- **M4. Focus is lost when a thread opens or closes below 768 px (WCAG 2.4.3).**
  - Where: `src/app/(app)/clients/[clientId]/conversations/page.tsx:76` hides the list section (`max-md:hidden`) that holds the focused row
    link. `thread.tsx:46` does the same for the back link. Nothing moves focus.
  - Probe (390, keyboard):
    - Enter on a row: `document.activeElement` is BODY.
    - Enter on "← Conversations": BODY again.
  - Scenario: a keyboard or screen-reader user opens a conversation and lands at the top of the document. They must tab through the header to
    reach the thread, and are lost again when they go back.
  - Fix: when `c` changes, focus `#thread-name` (with `tabIndex={-1}`). On back, focus the row of the conversation just left.

### Low

- **L1. After Load more, a refresh can drop a row from the list.**
  - Where: `src/components/conversations/inbox-list.tsx:56` (`listed = [...rows, ...extra not in fresh]`).
  - Cause: when the refreshed first page gains a conversation from outside the loaded set, the old 50th row is in neither part.
  - Probe: 55 rows loaded; a new contact texts; opening a conversation (mark read, then `refresh()`) gives 55 rows with the newcomer, and
    "Bulk 47" is gone.
  - Scenario: the row stays missing until a reload, and Load more continues after `extra`, so it never comes back.
  - Fix: drop `extra` when the first page's last row changes, or fetch again from the new last row.

- **L2. Row links, "Show archived" and "Back to all" build on the rendered filters, not the ones asked for.**
  - Where: `inbox-list.tsx:270`, `:284` and `:243` use `filters`. `seen` and `filterKey` (`:108-115`) only re-sync `ui` when the arriving
    filters differ from the last rendered ones.
  - Probe: press "Awaiting reply", then a row at once. The URL is `?c=<id>` without `awaiting`, the chip stays `aria-pressed="true"`, and the
    list is unfiltered. The next chip press then adds `awaiting=1` that the list never showed.
  - Scenario: a fast user sees a pressed chip over an unfiltered list. This is the report's own remaining concern.
  - Fix: build these hrefs from `asked.current` (or `ui`), or re-sync `ui` and `asked` whenever a page arrives.

- **L3. Opening a thread clears texts the reader never saw.**
  - Where: `thread-actions.tsx:34-38` and `conversation_read` (`20261016222251_conversations.sql:212`), which sets unread 0 unconditionally.
  - Scenario: the page renders the thread, a second text arrives 200 ms later, and the mark-read after hydration zeroes both. With no live
    updates until R4a-3, the second text is neither shown nor counted (the badge says 0) until a reload.
  - Fix: pass the `last_inbound_at` the page showed and zero only when `last_inbound_at <= p_seen`. An id the caller cannot reach is still
    CV001.

- **L4. `conversation_list` scans every conversation of the client on each page.**
  - Where: `20261016235507_conversation_list_peek.sql:5-51`.
  - Plan (auto_explain, nested, 10k conversations, owner at aal2): Bitmap Heap Scan on contacts (10,002 rows), then a nested loop to
    `conversations_client_id_contact_id_key`, then a top-N heapsort. The `(client_id, last_at desc, id desc)` index is unused.
  - Why: a SQL function with `set search_path` is not inlined, so it gets a generic plan. The `p_x is null or …` branches make the planner
    expect 1 row.
  - Timings:

    | Read | Time |
    |---|---|
    | First page | 41 ms |
    | A later page | 16 ms |
    | Mine | 7 ms |
    | Unassigned + unread | 13 ms |
    | Search, no match | 49 ms |
    | Name search | 80 ms |
    | Phone search | 120 ms |
    | `conversation_counts` | 5 ms |

  - Scenario: this is fine at 10k, but it is linear. At 100k conversations every page load and every Load more costs about 0.4 s.
  - Fix, when needed: plpgsql `return query execute` composing only the active filters (values through `using`), or ids from the index first.
    Leave a `ponytail:` note now.

- **L5. The thread's action buttons drop keyboard focus while busy.**
  - Where: `thread-actions.tsx:58`, `:69`, `:88` (`disabled={busy}`).
  - Probe (1440): after pressing Star, `document.activeElement` is BODY.
  - Scenario: a keyboard user who stars a conversation (the button stays on screen) must tab back from the top.
  - Fix: `aria-disabled` and ignore presses while busy, instead of `disabled`.

- **L6. pgTAP gaps: five mutations survive `conversations.test.sql`.**
  - c21: Mark unread as `1` instead of `greatest(unread, 1)`. "Keeps its count" (`:203-204`) uses Bo, whose count is already 1, so the
    accepted departure is unpinned.
  - c20: `conversation_archive` ignoring `p_on`, so Bring back never un-archives. No un-archive assertion exists; e2e "Bring back" covers it.
  - c18: an older inbound moving `last_inbound_at` back. `:77-79` does not check it.
  - c27: the backfill's `last_inbound_at` taken from any entry. Dee's newest entry is inbound (`:135-147`).
  - c5: the message trigger without the `purpose <> 'internal'` filter. The staff notice fixture has no contact (`:83-84`).
  - Fix:
    - Raise Bo to 2 before Mark unread.
    - Assert an un-archive.
    - Check `last_inbound_at` after the older inbound.
    - Give the backfill fixture a newest outbound entry.
    - Insert one internal message with a contact.

### Info

- **I1.** `private.conversation_preview` and `private.call_preview` keep the default PUBLIC execute (proacl null; `:77-96` has no revoke).
  This is unreachable today, because anon and authenticated have no USAGE on `private`. The repo's pattern revokes. All other grants are
  exact, as pinned.
- **I2.** `call_record` allows `answered` to go from false to true. A missed callback followed by a late "answered" keeps the +1 unread with an
  answered preview. This matches the `call.missed` event, which also fired.
- **I3.** Two surviving mutations are equivalent today:
  - c4: `v_was` without the contact check. Only the voice route's `in` step sets `contact_id`, so it is never set after `answered = false`.
  - c16: the starred filter without the user. The stars' RLS already limits rows to one's own.
- **I4.** The thread reads the newest 200 messages and the newest 200 calls separately. In a long history, old calls can sit beside a period
  with no messages shown. The "Showing the latest 200" line says so.
- **I5.** The definers `conversation_read`, `conversation_unread` and `conversation_archive` live in `public`. They are RPC entry points
  (repo convention, as `call_record` and `client_plan_set`), with `search_path ''`, exact grants and the membership check in
  `private.conversation_mine`. That counts as justified. All other definers are in `private`.
- **I6.** No AI or tool names in the new client-facing strings. 57 component strings plus CV001 pass `claimProblems` (throwaway test, 1/1,
  deleted). No money is shown: deals show the name, pipeline and stage only.
- **I7.** Next 16 conventions are followed:
  - awaited `params` and `searchParams`;
  - `PageProps<…>`;
  - `refresh()` from `next/cache` in server actions (`node_modules/next/dist/docs/01-app/03-api-reference/04-functions/refresh.md`);
  - `loading.tsx`.

  The migrations carry CLI timestamps. Creation through `npx supabase migration new` cannot be checked from the tree.

## Mutations tried (each reverted)

### Task 102 (`inbound_text_activity.test.sql`, 15 assertions)

| # | Mutation | Result |
|---|---|---|
| m6 | Backfill without `direction = 'in'` | **killed** (10, 14) |
| m8 | Trigger function without `set search_path = ''` | **killed** (15) |
| m9 | Execute granted to authenticated and service_role on both functions | **killed** (15) |
| m9b | Execute granted to service_role only, on the backfill | **killed** (15) |
| m10 | Trigger writes `now()` instead of `new.created_at` | **killed** (9, 12) |
| m11 | Backfill made a definer | **killed** (15) |

### Conversations (`conversations.test.sql`, 63 assertions)

| # | Mutation | Result |
|---|---|---|
| c1 | `unread = excluded.unread` (lost increments) | killed (4) |
| c2 | inbound no longer clears `archived_at` | killed (7) |
| c3 | call adds unread on every write (`not v_was` removed) | killed (3) |
| c4 | `v_was` without the contact check | survived, equivalent (I3) |
| c5 | message trigger without the purpose filter | **survived** (L6) |
| c6 | mine = any owner | killed |
| c7 | paging `<=` | killed |
| c8 | `p_q` unescaped | killed |
| c9 | `conversation_mine` without the access check | killed (9) |
| c10 | counts include archived | killed |
| c11 | backfill counts inbound as unread | killed (2) |
| c12 | backfill without `on conflict do nothing` | killed (error on the second run) |
| c13 | unassigned filter removed | killed |
| c14 | call update trigger ignores `contact_id` | killed |
| c16 | starred without the user filter | survived, equivalent (I3) |
| c17 | preview moves only on `>` | killed (2) |
| c18 | `last_inbound_at` from the newest write, not the greatest | **survived** (L6) |
| c19 | `last_direction` always from the new entry | killed (2) |
| c20 | archive ignores `p_on` | **survived** in pgTAP (L6; e2e covers it) |
| c21 | Mark unread sets 1 | **survived** (L6) |
| c22 | read without `conversation_mine` | killed (4) |
| c23 | archived rows in every tab | killed |
| c24 | preview of 141 characters | killed (check violation) |
| c25 | every message counts as inbound | killed (8) |
| c26 | digits search removed | killed |
| c27 | backfill `last_inbound_at` from any entry | **survived** (L6) |
| c28 | backfill takes the oldest entry | killed |

### App code

| # | Mutation | Result |
|---|---|---|
| u1 | `inbox-list.tsx` `go()` builds on `filters`, not `asked.current` (the fast-click fix) | e2e "each tab and chip" **killed** |
| u2 | `thread-actions.tsx` mark-read without the `conversations:changed` event | e2e "three panes" **killed**: badge stayed "(2 unread)" |
| u3 | `inbox.ts` `more: found.length >= PAGE_SIZE` | unit `inbox.test` **killed** ("exactly 50") |

## Runs (one at a time; unit and e2e never together)

- **pgTAP (psql, each file in its own rolled-back transaction):** conversations 63/63, inbound_text_activity 15/15, plans_entitlements 54/54.
  These passed before the mutations and again after.
- **e2e run 1** (conversations, navigation, design): 28 passed, 1 failed, 27 did not run.
  - conversations 4/4 and navigation 11/11.
  - design's serial setup failed in `createClientInUi`: the URL stayed at `/clients/new` after 5 s while the dev server compiled. This is the
    same flake the report saw.
- **e2e run 2** (design alone): 25 passed, 1 failed (M1), 15 did not run.
- **e2e run 3** (design with "conversations" added to `ROUTE_WORDS`, reverted after): **41/41**.
- **Throwaway probe spec** (deleted): 4 tests. It gave the M3, M4, L1, L2 and L5 observations.
- **Unit:** conversations, nav, shell, plans, offer, offer-form, describe and demo-data: 12 files, 383 passed.
- **Not re-run:** full test:db, full unit, int, typecheck, lint, build, gen:types, demo:reset. The demo data was not touched; only scratch rows
  were added and then deleted.

## Re-review 1 (fix round 1: a238aa3c..9f489a23, two commits)

The fix round was reviewed in the same worktree after the implementer's `db reset`, `seed:packs` and `demo:seed`. The DB holds the edited
migrations: `conversation_read(bigint, timestamptz)`, and the preview helpers with ACL `postgres=X` only. Every mutation was reverted:
- source edits with `git checkout -- <file>`;
- DB mutations inside the test file's own rolled-back transaction.

The probe e2e spec was deleted. The scratch agency `zz-review-r4a1` and its auth user were deleted, along with the temporary files in the DB
container. `git status` shows only the `.superpowers/` edits that were there before.

### Verdict

- **Spec verdict: MET.**
- **Quality verdict: Needs fixes.**
  - All 4 Mediums are fixed (M1–M4), and Lows L1, L2, L5 and L6 are fixed. L4 is noted with a ceiling. I1 is fixed.
  - Ruling EN261 is built, but it does not hold "an unread message is never lost". It compares event times, and a missed call's time is
    when it started ringing, not when it became missed. Commits can also land out of order. See R1-M1.

Counts (this round): Critical 0, High 0, Medium 1, Low 2, Info 4.

### The first review's findings

| # | Status | Checked how |
|---|---|---|
| M1 design.spec | **Fixed** | `ROUTE_WORDS` has "conversations". Combined run: design 41/41. |
| M2 backfill | **Fixed** | See "In-place backfill" below. |
| M3 Star state | **Fixed** | The thread and the contact pane are keyed by conversation id. Mutation u4 (key removed): e2e killed at `conversations.spec.ts:172`. |
| M4 focus on a phone | **Fixed** for opening and going back | Probe at 390: Enter on a row puts focus on `H2 Theo Missed`. e2e: back puts focus on the row. A gap remains when Mark unread or Archive closes the thread (R1-L1). |
| L1 Load more after a refresh | **Fixed** | Probe: 55 rows; a new conversation arrives; the refresh shows 50 and Load more; then 56 rows, none missing, no duplicates. **No test pins it** (R1-L2). |
| L2 links on the asked filters | **Fixed** | Probe: "Awaiting reply", then a row at once, gives `?awaiting=1&c=<id>`, the chip pressed, the list filtered. Mutation u5 (row href on `filters`): e2e killed at `:146`. |
| L3 read clears unseen texts | **Partly**: EN261 | See R1-M1. |
| L4 list scans the client | **Noted** | A `ponytail:` note in `20261016235507_conversation_list_peek.sql:4-7` names the ceiling and the upgrade. Accepted. |
| L5 busy buttons drop focus | **Fixed** | `aria-disabled`, and presses are ignored. Mutation u6 (back to `disabled`): e2e killed at `:167`. |
| L6 pgTAP gaps | **Fixed** | c5, c18, c20 and c21 re-run: each killed. The c27 equivalent on the new window (e5: the inbound filter removed) is killed. |
| I1 preview helpers PUBLIC | **Fixed** | Revoked and pinned. Mutation i1 (execute to service_role on `call_preview`): killed (69). |

### In-place backfill

- **Same rows.** I ran the old body (from a238aa3c, as `pg_temp.old_backfill`) and the new one on the same data, in one rolled-back
  transaction. The data was 3,000 contacts:
  - messages with in and out, sms and email, empty bodies, null and internal purposes;
  - **1,029 groups of tied timestamps**;
  - calls inbound and outbound, answered null, true and false, some with voicemails, some tied with messages.

  Result: 2,380 rows each, **0 only in the old and 0 only in the new** (`except all` both ways).
- **No long lock.**

  | Data | New `conversations_backfill()` |
  |---|---|
  | 100,000 conversations, 300,000 messages, 33,333 calls | 3.07 s |

  It is linear. The migration still holds the triggers' ShareRowExclusiveLock on `messages` and `calls` during it, which is now about 3 s per
  100k conversations.
- **The in-place edit is safe here.** 295ed131..9f489a23 are only on local `feat/automation-engine`; `origin/feat/automation-engine` is at
  93f2ed20. A DB that ran the old file would keep `conversation_read(bigint)` and need a reset. No shared one did.

### EN261: can a newer inbound be lost?

- **Clock skew between the app and the DB: no.**
  - Messages and calls take `created_at` from the DB's `now()`. `handleInboundSms` and `call_record` never set it.
  - `p_seen` is the DB's own `last_inbound_at` string, passed through. There is no `Date` round-trip, and zod `iso.datetime({offset: true})`
    accepts 6 fractional digits.
  - Probe: an inbound stored with microseconds (`02:07:14.538978+00`) clears on opening (unread 1 → 0).
- **Same timestamp:** two inbound rows written by one transaction become visible together. A tie across two transactions can only happen in
  the out-of-order commit case (R1-M1 b).
- **Missed call: yes** (R1-M1 a).

### Findings (this round)

#### Medium

- **R1-M1. EN261's time watermark loses an inbound whose time is earlier than the newest one the page showed.**
  - Where:
    - `supabase/migrations/20261016222251_conversations.sql:222`: clears when `c.last_inbound_at <= p_seen`;
    - `:119`: `last_inbound_at` only moves forward, `greatest(...)`;
    - `src/components/conversations/thread.tsx:61`: `seen` is the rendered `last_inbound_at`.

  **(a) A missed call** counts as inbound only when its `answered = false` callback arrives, but it is dated at its ring time
  (`calls.created_at`).

  Reproduced in the DB, each step committed:
  1. The call rings (`call_record`, with the contact).
  2. The customer texts "calling you now". The page renders with unread 1, `seen` = the text's time, and the call shown as "Call in
     progress".
  3. The missed callback arrives: unread 2, and `last_inbound_at` stays at the text's time, because the ring time is earlier.
  4. `conversation_read(id, seen)` returns **0**, and unread is **0**.

  The missed call was never shown as missed and is now counted as read. The list's preview is still the text, so nothing points at it.
  - Scenario: a caller rings, texts while it rings, and hangs up. Staff open the conversation, and the no-answer callback lands between the
    page render and the mark-read call (the hydration window, about 0.5–3 s, longer on a phone). The missed caller is never flagged, and nobody
    calls back.

  **(b) Out-of-order commits.** `created_at` is the transaction's start, not its commit. I reproduced it with a deliberately slow transaction:
  1. Text A's statement started first (02:04:25.98).
  2. Text B started later (02:04:27.02) and committed first.
  3. The page rendered with B (unread 1, `seen` = B's time).
  4. A committed: unread 2, and `last_inbound_at` stayed at B's time.
  5. The read returned **0**. A was never shown.

  In production this window is milliseconds, for example A's insert waiting on a lock.

  - Fix: a per-conversation counter that moves in commit order instead of a time.
    - Add `inbound_count bigint`, +1 in `conversation_touch` whenever `p_new_inbound`, under the row lock that already serializes it.
    - The page passes the count it rendered.
    - The read sets `unread = least(unread, inbound_count - p_seen_count)`: 0 when nothing came after the page, otherwise exactly what came
      after.
    - The no-oracle CV001 path is unchanged.
    - Pin it with the missed-call sequence above.

#### Low

- **R1-L1. Mark unread, Archive and Bring back close the thread and drop keyboard focus, at every width.**
  - Where: `src/components/conversations/thread-actions.tsx:79` and `:93` (`router.push(listHref)`).
  - Probe: Enter on "Mark unread" gives `document.activeElement` = BODY at both 390 and 1440 px.
  - Scenario: a keyboard or screen-reader user who archives a conversation must find their place again from the top.
  - Fix: before `router.push`, record the id the way `BackToList` does (`cameFrom`). The list's effect then focuses that row, which is
    visible at 1440 and in the list at 390.

- **R1-L2. Test gaps: four pgTAP mutations survive, and the L1 fix has no test.**
  - e3: the `last_inbound_at is null` branch removed. A conversation with no inbound that was marked unread would never clear on opening.
  - e4: `conversation_read` returns 0. The list's dot uses that number.
  - e6: the backfill window partitioned by client only. Every contact would get the client's newest inbound time; the fixture backfills one
    contact per client.
  - e7: `<= p_seen + 1 second`. No boundary case below a minute.
  - The Load-more reset (`inbox-list.tsx`, `pageEnd`) is unpinned by unit or e2e.
  - Fix:
    - one read with `p_seen` null on an outbound-only conversation marked unread;
    - assert the returned counts;
    - a backfill fixture with two contacts in one client;
    - `p_seen = last_inbound_at - interval '1 microsecond'` keeps the count;
    - one e2e (or unit) for the reset.

#### Info

- **R1-I1.** A read that keeps a newer inbound refreshes the open thread with the new text. The thread then stays unread, because the read
  runs once per opening, until it is opened again. This is cautious and matches EN261.
- **R1-I2.** `FocusOnOpen` acts only below 768 px, by design. At 1440 focus stays on the clicked row (probe: `A Theo Missed…`).
- **R1-I3.** The combined run's navigation failure is not this task's code. `createPackClient` threw "Cannot coerce the result to a single
  JSON object" looking up the owner's agency while the review's scratch agency was being deleted alongside. navigation alone: **11/11**.
- **R1-I4.** `conversation_read` now returns the count after the read, and the action passes it to the list. The generated types call
  `p_seen` non-null, so the action casts `null as string`. PostgREST sends JSON null, and the function treats null as "showed no inbound".
  Checked by e1–e3.

### Mutations (this round; each reverted)

**pgTAP** (`conversations.test.sql`, 69 assertions; baseline 69/69):

| # | Mutation | Result |
|---|---|---|
| e1 | EN261 condition removed | killed (37) |
| e2 | `<` instead of `<=` | killed (39, 41) |
| e3 | `last_inbound_at is null` branch removed | **survived** (R1-L2) |
| e4 | read returns 0 | **survived** (R1-L2) |
| e5 | backfill window without the inbound filter | killed (16) |
| e6 | backfill window partitioned by client only | **survived** (R1-L2) |
| e7 | 1 s tolerance on `p_seen` | **survived** (R1-L2) |
| c5 | message trigger without the purpose filter | killed (6) |
| c18 | `last_inbound_at` from the newest write | killed (4) |
| c20 | archive ignores `p_on` | killed (7) |
| c21 | Mark unread sets 1 | killed (43) |
| i1 | execute on `call_preview` to service_role | killed (69) |

**e2e** (`conversations.spec.ts` "each tab and chip"):

| # | Mutation | Result |
|---|---|---|
| u4 | thread unkeyed | killed (`:172`) |
| u5 | row href on the rendered filters | killed (`:146`) |
| u6 | `disabled` while busy | killed (`:167`) |

### Runs (one at a time)

- pgTAP conversations 69/69, before and after the mutations.
- Backfill comparison and timing in rolled-back transactions (as `supabase_admin`, user triggers off while seeding).
- e2e conversations + navigation + design: **45 passed, 1 failed, 10 did not run**. conversations 4/4 and design 41/41; navigation's
  `beforeAll` failed (R1-I3). navigation alone: **11/11**.
- Probe spec, 3 tests, deleted. It gave the microsecond read, focus on opening and on closing at 390 and 1440, chip then row, and Load more
  after a refresh.
- **Not re-run:** full test:db, unit, int, typecheck, lint, build, gen:types.

## Re-review 2 (fix round 2: 9f489a23..701e906c, two commits)

The fix round was reviewed in the same worktree on the implementer's reset and reseeded stack. The DB holds `conversations.inbound_seq` and
`conversation_read(bigint, bigint)` (ACL: postgres and authenticated). The demo shows 7 conversations, 3 unread, `inbound_seq` total 4.

Cleanup:
- Every mutation was reverted: source edits with `git checkout -- <file>`; DB mutations inside the test file's rolled-back transaction.
- After the mutations the suite was back at 78/78.
- The probe spec was deleted. The scratch agency `zz-review-r4a1` was deleted. `git status` shows only the `.superpowers/` edits that were
  there before.

### Verdict

- **Spec verdict: MET.**
- **Quality verdict: Approved.** R1-M1, R1-L1 and R1-L2 are fixed, and nothing new is broken.

Counts (this round): Critical 0, High 0, Medium 0, Low 0, Info 3.

### R1-M1: EN261 by a counter

**Every path that adds unread adds to `inbound_seq` once, in the same statement.**
- `conversation_touch` is the only writer that adds to `unread`. It adds `p_new_inbound` to both columns, in its insert values and in the
  `on conflict` update, under the row's lock.
- `conversation_message` passes `direction = 'in'`. A duplicate provider id fails the insert, so it counts nothing.
- `conversation_call` passes `v_missed and not v_was`, so a call counts once, at the first write that makes it an unanswered inbound call
  with a contact. Later voicemail and duration callbacks pass false.
- Nothing else touches either column:
  - `conversation_unread` raises `unread` only (`greatest(unread, 1)`);
  - `conversation_read` lowers it;
  - the backfill leaves both at 0.
- Concurrency, committed rows: a held text, a second text, and a call that rings and goes unanswered, with its voicemail callback racing.
  Result: 1 row, `unread` 3, `inbound_seq` 3. Mutation s11 (the once-per-call guard removed) is killed by the voicemail and no-count-change
  cases.

**A stale page cannot clear newer events.**
- The read sets `unread = least(unread, greatest(0, inbound_seq - p_seen_seq))`. Events counted after the page are `k = inbound_seq -
  p_seen_seq`, and every one of them added to `unread`. So the result keeps every unread one of them, and clears only what the page could
  have shown.
- If another reader cleared some meanwhile, `least` keeps the smaller count. It never raises one (pinned: "a read from a page that showed
  nothing never raises the count").
- The page's number is safe: `readThread` reads `inbound_seq` before it reads the messages and calls, so the page shows at least every event
  its number counts. An event between the two reads stays unread, the cautious side.
- A back/forward page from the router cache carries its old number, which only keeps more unread.
- The read takes the row lock first (`conversation_mine ... for update`), so it serializes with the triggers.
- The re-review 1 cases are now pinned and pass:
  - (a) missed call: the read returns 1, `inbound_seq` 2;
  - (b) late commit: the read returns 1, and `last_inbound_at` did not move.
- `p_seen_seq` above the count clears everything, which a member may do anyway. A negative one changes nothing. The action takes only
  `z.int().nonnegative()`.

### R1-L1: focus when a thread closes

- `leaveThread(id, words)` comes before `router.push` for Mark unread, Archive and Bring back.
- The list focuses that row. If the row left the view, it focuses the row now in its place. If no row is left, it focuses the selected tab.
- Probes by keyboard:
  - Archive the middle row (Theo, of Rosa, Theo, Uma) at 1440: focus is on **Uma**, the row now in its place, and the status says "Archived.
    Show archived lists it."
  - At 390, archive Rosa: focus is on Uma's row, with the same words.
- The fix round's e2e covers Mark unread at 1440 and 390, Archive of the last row (focus on Theo), and Bring back into an empty view (focus on
  the All tab).
- Mutation u7 (the in-its-place choice replaced by the first row): e2e killed at `conversations.spec.ts:219`.

### R1-L2: tests

- The re-review 1 survivors are now killed or gone:
  - e4 (read returns 0): s8 killed (4).
  - e6 (backfill partitioned by client): s12 killed by the Eve case.
  - e7 (tolerance): its counter forms s6 (−1) and s7 (+1) are killed (6 and 12).
  - e3's path (no inbound event, marked unread, then opened) is pinned by the Cy case.
- The Load-more reset is pinned by the new e2e test (56 distinct rows, "Bulk 50" kept). The implementer's mutation of it was killed; I did not
  repeat it.

### Info

- **R2-I1.** Mutation s9 survives: a null `p_seen_seq` read as "saw everything" instead of 0. The function's comment says null reads as 0,
  and no test passes null. Every caller passes a number (the action's zod check, the demo seed). Pin it if another caller ever appears.
- **R2-I2.** Mutation s10 survives: the `if not found` re-select removed, so a read of a conversation already at 0 returns null instead of 0.
  The action's `unread ?? 0` makes the two the same for the app.
- **R2-I3.** On a phone the thread's closing words go into the list's status line while the list section is still `display: none`. Screen
  readers may not announce a change in a hidden region. Focus then lands on the row, which is announced. That is enough for WCAG 2.4.3, and
  the words are visible.

### Mutations (this round; each reverted)

**pgTAP** (`conversations.test.sql`, 78 assertions; baseline 78/78, after 78/78):

| # | Mutation | Result |
|---|---|---|
| s1 | `inbound_seq` never moves on conflict | killed (7) |
| s2 | `inbound_seq` +1 on every entry | killed (1) |
| s3 | a new conversation's insert counts 0 | killed (7) |
| s4 | read clears all | killed (8) |
| s5 | `least` removed | killed (1) |
| s6 | seq off by −1 | killed (6) |
| s7 | seq off by +1 | killed (12) |
| s8 | read returns 0 | killed (4) |
| s9 | null `p_seen_seq` means "saw everything" | **survived** (R2-I1) |
| s10 | no re-select when unread is already 0 | **survived**, equivalent for the app (R2-I2) |
| s11 | the once-per-call guard removed | killed (2) |
| s12 | backfill window partitioned by client | killed (1) |

**e2e:**

| # | Mutation | Result |
|---|---|---|
| u7 | focus after closing goes to the first row, not the row in its place | killed (`conversations.spec.ts:219`) |

### Runs (one at a time)

- pgTAP conversations: 78/78, before and after the mutations.
- e2e conversations + navigation + design: **57 passed** (conversations 5, navigation 11, design 41).
- Probe spec (deleted): 2/2 (the Archive focus cases above).
- Unit `tests/unit/conversations`: 2 files, 37 passed.
- **Not re-run:** full test:db, full unit, int, typecheck, lint, build, gen:types. The report gives 6341, 725 and clean.
