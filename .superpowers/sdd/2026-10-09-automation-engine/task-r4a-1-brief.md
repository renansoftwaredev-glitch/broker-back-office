### Task R4a-1: Conversations inbox — data, list, thread, badge (Ruling EN257; Renan: "do it just like go highlevel")

**Spec:** LEDGER\r4-conversations-spec.md. Read all of it; this task is the "R4a-1" line. GHL's behaviour is in GHL-PARITY.md §E. Read it with `git show origin/docs/ghl-research:docs/product/GHL-PARITY.md`, rows E1, E2, E5, E14 and E17.

**Builds on:** Task 102 (an inbound text writes its activity). The code map, with file:line, is in the spec's "Today's code" section.

**1. Data** (one migration, made with `npx supabase migration new conversations`):
- **`public.conversations`.**
  - Columns: `id`, `client_id`, `contact_id` (unique together), `last_at`, `last_direction` (in/out), `last_channel` (sms/email/call), `preview` (text, at most 140 characters, taken from the stored and already masked body; a call reads "Missed call", "Call, 3 min", "Voicemail, 0:42"), `unread` int ≥ 0, `last_inbound_at`, `archived_at`, `created_at`.
  - Index on `(client_id, last_at desc)`, plus a partial index where `unread > 0`.
- **The trigger.** `messages` insert and `calls` insert upsert the contact's conversation.
  - An inbound message, or an unanswered inbound call or voicemail, adds 1 to `unread`, sets `last_inbound_at` and clears `archived_at`.
  - Outbound rows only move `last_*`.
  - Rows without a `contact_id` are skipped.
  - The trigger is security definer in `private`, with `search_path ''`. It never lets a member write.
- **Backfill.** Build every conversation from the existing `messages` and `calls`, with `unread` = 0, so nothing old shows as unread on day one. Make it idempotent.
- **`public.conversation_stars`** (user_id, conversation_id), per person.
- **RLS.**
  - `conversations`: select for `client_id in client_ids_of(...)` (the existing pattern, with MFA through `accessible_client_ids`).
  - stars: select, insert and delete own rows only, and only on conversations the user can see.
  - No direct update of `conversations` by members.
- **Functions** (each checks membership; no oracle):
  - `conversation_read(p_id)` sets `unread = 0`.
  - `conversation_unread(p_id)` sets it to 1.
  - `conversation_archive(p_id, p_on bool)`.
  - `conversation_list(p_client, p_tab text 'mine'|'unassigned'|'all', p_unread bool, p_starred bool, p_awaiting bool, p_channel text, p_tag text, p_q text, p_before timestamptz, p_limit int ≤ 50)`. It is security invoker. It returns the rows plus the contact's name, owner and tags, and whether the current user starred it. "Awaiting reply" means `last_direction = 'in'`.
    - Mine = `contacts.owner_user_id = auth.uid()`; Unassigned = no owner.
    - `p_q` matches name, phone or email in R4a-1. Message-text search comes in R4a-3.
    - Archived rows show only with an `archived` tab.
  - `conversation_counts(p_client)` returns the unread count for each tab, for the tab badges.
- grants exact; `revoke … from public, anon`; schema.test pins the new tables.

**2. Screen** (`/clients/[clientId]/conversations`, with Next 16 conventions from node_modules/next/dist/docs/, and a `loading.tsx` in Task 99's style):
- **Mocks first.** Build HTML mocks at 1440 and 390 into LEDGER\design\mocks\r4a\, using the impeccable skill in Operate mode with the real demo data and the app's own tokens (navy sidebar, the serif page title, DataList rows). Then build to them.
- **1440: three panes.**
  - **List.** Tabs Mine / Unassigned / All, each with its unread count. Chips: Unread, Starred, Awaiting reply, a channel menu and a tag menu. A search box. Rows show the name, the preview, a channel icon, a relative time, an unread dot and a star. It loads more at 50.
  - **Thread.** The contact's messages and calls in time order, oldest first, scrolled to the newest.
    - Each entry shows its channel, direction, body or subject, time and delivery status in words (Sent, Delivered, Failed: <reason>, "Filtered by the carrier").
    - "Automated" marks a workflow message, using `enrollment_id` or `step_run_id`.
    - "Sent by <name>" marks one sent by staff (`sent_by`).
    - Calls show direction, duration, answered or missed, and players for the recording and voicemail through the existing audio route.
    - The header has the name, the phone, Star, "Mark unread", Archive, and "Open contact".
  - **Contact pane.** The contact card (phone, email, tags, owner with the existing OwnerForm, which is how you assign), the open deal and its stage, open tasks, and a link to the contact page.
- **390.** The list fills the screen; tapping a row opens the thread with a back link, and the contact pane sits behind a "Details" button. No sideways scroll.
- **Opening a thread** calls `conversation_read`. Selecting is URL state (`?c=<id>`), so a link opens a conversation.
- **Replying in R4a-1.** Reuse the existing contact-page `SendMessageForm` (src/components/request-payment.tsx:158 → `sendContactMessage`) under the thread, so the inbox is usable now. R4a-2 replaces it with the full composer.
- **Empty states, in words.** No conversations yet. No unread. Filters match nothing. Texting not connected yet: link to Settings → Connections, for owners and admins only.

**3. Menu badge.** `src/lib/nav.ts:60` replaces its placeholder with **Conversations** under Customers. Add an unread count: the number of accessible conversations with `unread > 0`, read through the existing shell read (`src/lib/shell-reads.ts`, `app_shell()` if it fits) and gated by the existing `inbox` module.

**Rules:**
- No AI or tool names in client-facing text, and every string passes `claimProblems`. Money values are never shown here.
- No new dependency in R4a-1.
- WCAG: the list is a listbox or list of links with names that include the unread state. Tabs use tab semantics. Live updates come later (R4a-3), so make no aria-live promise yet.
- Do not touch the engine `step.ts`/`run.ts`, the send gate or the payments files.

**Tests:**
- pgTAP:
  - the trigger (inbound adds to unread, outbound doesn't, a missed call adds, a contact-less row is skipped);
  - an idempotent backfill with unread 0;
  - RLS for another client's member and for staff not assigned;
  - stars are own only;
  - `conversation_list` tabs and filters;
  - read, unread and archive refuse what is not yours in the same way as an unknown id.
- Unit: the preview words for calls.
- e2e:
  - the three panes at 1440;
  - the 390 flow;
  - opening a thread clears its dot and the badge drops;
  - each tab and chip;
  - a reply through the reused form shows in the thread;
  - axe;
  - no sideways scroll.

**Gate, run each once:**
- db reset, then seed:packs, then demo:seed
- test:db
- unit
- int
- typecheck
- lint
- build
- gen:types (no diff)
- the e2e specs for conversations, contacts and messages
- demo:reset

The demo seed should give the demo client a few conversations, with some unread, so the screen is not empty.

**Report:** LEDGER\task-r4a-1-report.md, with the screenshots after the build at 1440 and 390 in LEDGER\design\built\r4a\, the commits, and the counts.
