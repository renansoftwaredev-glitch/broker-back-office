### Task R4a-2: Conversations composer — channel switch, segments, snippets, drafts, Send later (Ruling EN257)

**Spec:** LEDGER\r4-conversations-spec.md, the "Composer" and "Data" sections (snippets, scheduled_messages). The GHL rows are E1, E3 (text), E4 (CC/BCC on send), E11 and E12, in `git show origin/docs/ghl-research:docs/product/GHL-PARITY.md`.

**Builds on:** R4a-1. The thread currently uses the contact page's `SendMessageForm`; this task replaces it in the inbox only. The contact page keeps its form unless the composer drops in cleanly. If it does, use the composer there too and say so.

**1. The composer** (under the thread):
- **Text / Email switch.** It defaults to the conversation's `last_channel` (a call counts as text). A channel the contact cannot take is disabled with the reason in words: no phone, no email, opted out (STOP or DND), or texting not connected.
- **Text:**
  - the from-number (the client's numbers; the default is the one this contact last texted with);
  - a live counter, "1 text · 98 left" or "3 texts", using GSM-7 vs UCS-2 segment rules; put the counter in a shared helper with unit tests;
  - a warning when a link-shortener domain is used, reusing Task 100's lint list.
- **Email:** the from-address, a subject (a reply prefills "Re: <last subject>"), CC and BCC (comma-separated, validated), and the body.
- **Snippets:** typing **/** at the start of a word opens a picker. The arrow keys move through it, Enter inserts, and Esc closes. Merge fields such as `{{contact.first_name}}` are filled at send, as today. The inserted text stays editable.
- **Send** (Ctrl+Enter or Cmd+Enter) goes through today's `sendContactMessage` → `sendOneOff` path, with every gate. A refusal shows the gate's words above the composer and keeps the text.
- **Send later:** a date and time in the client's time zone, shown in words ("Tomorrow 9:00 AM, Chicago time"), and never in the past.
  - If the time falls in quiet hours, say so and offer the next allowed time.
  - The message appears in the thread as "Scheduled for …", with Edit and Cancel.
- **Drafts:** per user, per conversation and per channel, in localStorage. Wrap reads and writes in try/catch, because a browser can block storage. A draft is restored when you come back and cleared on send.

**2. Data** (one migration, made with `npx supabase migration new conversation_composer`):
- **`public.snippets`** (id, client_id, folder text null, name, body, channel 'sms'|'email'|'any', created_by, updated_at). RLS: members of the client read; owners, admins and staff write.
  - The settings page is Settings → **Saved replies**: a list, add, edit, delete and folder.
  - Packs may ship snippets in their JSON (the pack schema gets an optional `snippets` array). They are seeded to a new client like templates. Each must pass `claimProblems` and Task 100's lint. Bump any pack you add them to, one past feat's version. Ship 3 to 5 sensible snippets in the shared base, and none for funding by text.
- **`public.scheduled_messages`** (id, client_id, conversation_id, contact_id, channel, from, subject, body, cc, bcc, send_at, status 'scheduled'|'sending'|'sent'|'failed'|'cancelled', error_code, created_by, sent_message_id).
  - RLS: members read. Writes go through functions that check membership: schedule, edit (only while 'scheduled' and at least 1 minute before send_at), and cancel.
- **The drain.** Use the existing every-minute job (sync-worker or engine-tick; pick the one that already does sends and say why).
  - Claim due rows with `for update skip locked`, so a row never sends twice, and send each through the same `sendOneOff` path as its creator, keeping `sent_by`.
  - A STOP or DND received before send_at cancels the row with a reason. Quiet hours at send time move it to the next allowed time and record why.
  - A failure records `error_code` and shows "Failed: <reason>" in the thread.
  - Cap the work per tick and fit the existing tick budget.
- The scheduled rows appear in `conversation_list` previews only after they are sent.

**3. Rules:**
- Every send uses the same gates; Send later skips nothing.
- No AI or tool names in client-facing text, and every string passes claimProblems.
- Funding offers are never sent by text: the funding pack ships no SMS snippets about offers.
- No new dependency.
- WCAG:
  - the picker is a combobox and listbox with `aria-activedescendant`;
  - the counter is announced politely;
  - the switch is a radio group;
  - errors are tied to their fields.
- Do not touch the engine `step.ts`/`run.ts` beyond the drain's call site, and do not touch the send gate's rules or the payments files.

**Tests:**
- Unit: segment counting (GSM-7, UCS-2, emoji, the 160/153 and 70/67 edges) and the time-zone and quiet-hours words.
- pgTAP:
  - snippets RLS;
  - scheduled_messages RLS;
  - schedule, edit and cancel refuse not-yours the same way as unknown;
  - edit refuses after sending;
  - the drain claims each row once under two concurrent claims;
  - STOP cancels;
  - quiet hours move the time.
- Integration: a scheduled text sends once through the mock, keeping sent_by; a failure records its code.
- e2e:
  - the switch defaults to the last channel;
  - "/" inserts a snippet;
  - the counter updates;
  - Send later shows "Scheduled for…", and Cancel removes it;
  - a draft survives navigating away;
  - a refused send keeps the text and shows the reason;
  - axe;
  - 390 with no sideways scroll.

**Gate, run each once:**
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

**Report:** LEDGER\task-r4a-2-report.md, with screenshots at 1440 and 390 in LEDGER\design\built\r4a-2\, the commits and the counts.
