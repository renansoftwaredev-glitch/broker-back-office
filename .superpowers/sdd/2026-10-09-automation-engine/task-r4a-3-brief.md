### Task R4a-3: Conversations — notes and @mentions, message search, bulk actions, export, live updates (Ruling EN257)

**Spec:** LEDGER\r4-conversations-spec.md: the R4a "Screen" (list search, bulk actions, Export), the composer's **Note** tab, and the "Data" lines for `conversation_notes`, message search and live updates. The GHL rows are E2, E10, E14 and E17, in `git show origin/docs/ghl-research:docs/product/GHL-PARITY.md`.

**Builds on:** R4a-1 (the inbox: `conversations`, `conversation_stars`, `conversation_list`, `conversation_read`, `inbound_seq`, EN260 and EN261) and R4a-2 (the composer). Read their reports and reviews in LEDGER first.

**1. Internal notes with @mentions (E10)**
- The composer gets a third tab, **Note**, next to Text and Email. A note never reaches the contact and passes no send gate.
- Typing **@** opens a picker of the team members who can open this client. Use the same combobox and listbox pattern as R4a-2's `/` snippet picker. Nobody without access to the client is ever offered or notified.
- A saved note sends one notification to each person mentioned, through `public.notification_add` (service-role only, so call it from inside a definer function). The notification links to the conversation. Mentioning yourself sends nothing.
- In the thread, a note sits in time order with the messages. It is marked "Internal note" with its author, so it can never be mistaken for a message.
  - Ruling EN264: a note does not change the conversation's preview, `unread`, `last_at` or "Awaiting reply". Notes are internal and must not move the customer list — cost: a note-only change does not float a conversation to the top.
- The author can edit or delete a note for 15 minutes [A]. After that it is locked. A deleted note leaves "Note deleted" in place, so the thread does not silently change.
- **Data** (one migration: `npx supabase migration new conversation_notes_search`):
  - `public.conversation_notes`: id, client_id, conversation_id, author_user_id, body (1–5,000 characters), mentions uuid[], created_at, edited_at, deleted_at.
  - The body passes the same sensitive-data masking as messages (`redact_message`, newest body) before it is stored.
  - RLS: members of the client read. Writes go only through definer functions — `conversation_note_add`, `conversation_note_edit` and `conversation_note_delete` — with `search_path=''`, a membership check first, aal2 as the existing conversation functions do, and explicit grants.
  - Not-yours and unknown are refused the same way.

**2. Message search (E2: GHL cannot search message text)**
- The list's search box also matches **message text**, and note text.
- A matching row shows a short snippet of the match, with the match marked using `<mark>`, under the preview.
- Ruling EN265: use an **expression GIN index** `to_tsvector('simple', body)` on `messages`, plus one on `conversation_notes`, instead of a generated stored column. A stored column rewrites the whole `messages` table under a lock on push. The 'simple' config keeps names and numbers searchable in any language — cost: no English stemming.
- Query with `websearch_to_tsquery('simple', …)` and prefix matching on the last word. Run it through an **invoker** function under RLS, or extend `conversation_list`'s search from its newest body. Prove with EXPLAIN that the index is used.
- The stored bodies are already masked, so search can never find an SSN or a card number.

**3. Bulk actions (E14: we also bulk-assign; GHL cannot)**
- Each list row gets a checkbox, plus a "Select all on this page" box. A bar then offers: **Mark read**, **Mark unread**, **Star**, **Unstar**, **Archive**, **Bring back** and **Assign to…** (a team member, or "Nobody").
- Assignment is the contact's owner (`contacts.owner_user_id`), as R4a-1 rules. Bulk assign follows the same rule as the contact page's owner field for who may change it. People who may not change it don't see the Assign action.
- One action takes up to 100 conversations [A]. It runs as one call, and the bar says what happened ("12 marked read").
  - Rows that are not yours are skipped the same way as unknown rows, so no oracle on ids.
  - Mark read follows EN261: it clears only up to each row's `inbound_seq` as shown.
- Focus stays on the bar after an action, and the result is announced politely.

**4. Export conversation (E17)**
- The thread menu gets **Export conversation (CSV)**.
- Columns: date and time in the client's zone, direction, channel, from, to, status, subject, text, and "who sent it" (a person, "Automated" or the contact). Include notes, marked "Internal note".
- Reuse the CSV escaping the invoice export already uses (`src/app/(app)/clients/[clientId]/invoices/export/route.ts`). Guard against formula injection: a cell starting with `=`, `+`, `-`, `@`, tab or CR gets a leading `'`.
- The bodies come out masked, as stored. Cap the export at 10,000 rows [A], and say so in the file's last line when the cap is hit.
- Audit `conversation.exported` with the conversation id and the row count only, and add its label in `src/lib/audit/labels.ts`.
- Who may export: every member who can open the conversation. Never put an id or a name in a URL that holds contact data.

**5. Live updates**
- Add `public.conversations` to the `supabase_realtime` publication in the migration. RLS already limits each subscriber to their clients; prove in pgTAP that the policy filters as expected.
- The inbox subscribes with the browser client (`src/lib/supabase/browser.ts`) to `postgres_changes` on `conversations`, filtered `client_id=eq.<id>`.
  - On a change, refresh the list, debounced to about 500 ms, without losing selection, scroll or search.
  - Refresh the open thread when its conversation changes.
  - Refresh the menu badge through the existing shell read.
- If Realtime cannot connect, the page keeps working exactly as it does today; no error is shown to the user. Unsubscribe on unmount.
- Ruling EN266: Realtime on `conversations` only, not on `messages`. The conversation row changes on every message, so one subscription covers the list and the thread — cost: the thread reloads its last page instead of receiving the single new row.

**6. Rules**
- Migrations only via `npx supabase migration new`, with newest bodies and grants restated; no overloads.
- No AI or tool names in client-facing text. Every new string passes `claimProblems`.
- No new dependency.
- WCAG: the checkboxes have labels naming the contact; the bulk bar is a toolbar; the @ picker is a combobox; live announcements are polite; no sideways scroll at 390.
- Do not touch the send gate's rules, the engine's `step.ts`/`run.ts`, or the payments files.
- Read the relevant guide in `node_modules/next/dist/docs/` before writing Next.js code.

**Tests**
- Unit: the mention parser, the CSV escaping (formula injection) and the snippet highlighter.
- pgTAP:
  - notes RLS and the three functions (membership first, aal2, not-yours = unknown, the 15-minute lock, masking);
  - a mention notifies only members with access, and never the author;
  - a note leaves preview, `unread` and `last_at` unchanged;
  - message search finds text and notes and never another client's, and EXPLAIN uses the index;
  - each bulk action refuses not-yours like unknown, caps at 100 and keeps EN261;
  - bulk assign follows the owner rule;
  - `conversations` is in `supabase_realtime`.
- Integration: an export has the right columns, the zone and the injection guard, and records the audit.
- e2e:
  - a note with @mention shows in the thread and the mentioned person's bell;
  - searching a word only in a message finds the conversation;
  - select three and Mark read;
  - bulk assign;
  - export downloads a CSV;
  - a second browser context sees a new inbound text appear without reloading (insert through the existing test helper);
  - axe;
  - 390 with no sideways scroll.

**Gate, run each once, in order:**
- db reset, then seed:packs, then demo:seed
- test:db
- unit
- int
- typecheck
- lint
- build
- gen:types (no diff)
- the e2e specs for conversations, settings and navigation
- demo:reset

**Report:** LEDGER\task-r4a-3-report.md, with screenshots at 1440 and 390 in LEDGER\design\built\r4a-3\, the commits, the counts and the EXPLAIN output.
