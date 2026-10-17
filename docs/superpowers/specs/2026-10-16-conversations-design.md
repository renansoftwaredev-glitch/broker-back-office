# R4 Conversations — design (approved by Renan 2026-10-16: "do what you think is best")

**Ask (Renan, 2026-10-16):** "do it just like go highlevel", "calls too". The Call button works both ways, and each person picks: in the browser, or ring my phone (Ruling EN257).

**Source:** GHL-PARITY.md (origin/docs/ghl-research) §E Conversations, §F Phone system, §G1 Conversation AI. Each row there gives GHL's behaviour, our same-or-better test, and its priority. This spec turns the Must and Should rows into a build. Where a row says "Better", we build the better version.

**Today's code** (code map 2026-10-16):
- `messages` holds texts and emails in both directions. `calls` holds calls, voicemails and recordings. `activities` is the contact timeline.
- There is no conversation table, no read state and no inbox. Inbound texts never reach the screen; that is C138, fixed first as Task 102.
- No inbound email: Gmail is send-only, and Resend reports delivery only.
- No realtime. The bell polls every 60 s.
- Calls ring up to 3 forward numbers at once, then go to voicemail, with optional recording. There is no outbound calling, no browser calling and no Twilio Voice SDK.
- AI: `runAiStep` (draft/summarize) with plan and cost guards. AI is blocked for funding and credit clients.

## Phases (each one ships on its own)

| Phase | What | GHL rows |
|---|---|---|
| **R4a** | The inbox: one thread per contact, the composer, notes, snippets, Send later, search, live updates | E1, E2, E3 (text), E10, E11, E12, E14, E17 |
| **R4b** | Calls: browser dialer and ring-my-phone, incoming calls to the browser, calls and voicemails in the thread, outcomes, transcripts and an AI summary per call | E5, F6 (part), F8, F10 (part), F13, F15 |
| **R4c** | AI replies: "Suggest reply" in the composer (suggest mode), then Auto-pilot with handover | G1 |
| Later (own specs) | Inbound email (Resend inbound), MMS photos, Facebook/Instagram, web chat (R5), hold/transfer, IVR, AI receptionist voice, call queues | E4, E3 media, E6, E9, F6 rest, F7 |

## R4a — the inbox

**Screen** (client menu → **Conversations**, under Customers, with an unread badge). It has GHL's three panes:
1. **The list (left).** Tabs: **Mine**, **Unassigned** and **All**, each with an unread count. Below them, chips for **Unread**, **Starred**, **Awaiting reply**, a channel (Text, Email, Call) and a tag. A search box covers names, phone numbers, email addresses and **message text** (GHL cannot search message text, E2).
   - Each row shows the contact's name, a one-line preview, a channel icon, the time and an unread dot.
   - Bulk actions: mark read or unread, star, archive, assign. GHL has no bulk assign (E14); we do.
2. **The thread (middle).** Every text, email, call, voicemail, workflow message and internal note for the contact, oldest at the top.
   - Each entry shows its delivery status: Sent, Delivered, Failed, or "Filtered by the carrier" with the reason.
   - Workflow messages are marked "Automated".
   - The thread menu has **Export conversation** to CSV (E17).
3. **The contact (right).** The contact card (phone, email, tags, owner), the open deal and its stage, open tasks, and a link to the full contact page.

**Composer** (bottom of the thread):
- A channel switch, **Text** or **Email**. It defaults to the last channel used (E1).
- For a text: the from-number and a segment counter ("2 texts"). For an email: the from-address, a subject, and CC/BCC without a beta switch (E4).
- Type **/** to insert a snippet (E11).
- **Send** (Ctrl+Enter), or **Send later** with a date and time. A scheduled message can be edited until it goes, and quiet hours still apply (E12).
- A **Note** tab writes an internal note. @name notifies that person, and the note never reaches the contact (E10). Notes can be edited or deleted for 15 minutes [A].
- Drafts are kept per person and per conversation, in the browser, and survive leaving the page.
- Every send goes through today's `sendOneOff` path and its gates (consent, DND, STOP, A2P, quiet hours, caps). A blocked send says why, in words: our "Better" over GHL (E1).

**Data (one migration per task, each made with `npx supabase migration new`):**
- **`conversations`:** one row per (client_id, contact_id), with `last_at`, `last_direction`, `last_channel`, `preview` (masked as `messages` is), `unread` (a shared count, as in GHL), `archived_at` and `last_inbound_at`.
  - A trigger on `messages` and `calls` keeps it up to date. An inbound message adds to `unread` and clears `archived_at`.
  - It is backfilled once from existing rows.
  - RLS: select for members of the client (`client_ids_of`). Writes go only through invoker or definer functions that check membership.
  - **Assignment is the contact's owner** (`contacts.owner_user_id`). There is no second owner field. Mine = I own the contact; Unassigned = no owner.
- **`conversation_stars`** (user_id, conversation_id): stars are per person.
- **`conversation_notes`** (author, body, mentions[], edited_at, deleted_at). Mentions call `notification_add`.
- **`snippets`** (client_id, folder, name, body with merge fields). Packs can ship snippets that pass `claimProblems` and the pack's compliance flags.
- **`scheduled_messages`** (conversation, channel, body, subject, send_at, status, created_by). It is drained by the existing every-minute job through the same send path, and cancelled if a STOP arrives first.
- **Message search:** a generated `tsvector` on `messages.body` with a GIN index. The search is an invoker function under RLS.
- **Live updates:** Supabase Realtime `postgres_changes` on `conversations`, filtered to the client, which RLS enforces. The list and the open thread refresh when a row changes, and the badge refreshes through the existing shell read.

## R4b — calls

**Each person's call settings** (Settings → My calls), stored as `user_call_settings` (user, mode, cell number):
- **How I take calls:** Browser, My phone, or Both.
- **My cell number:** for ring-my-phone and for incoming calls.

**Making a call:** a **Call** button on every phone number (the thread header, the contact page and the deal page). It works in two ways:
1. **Browser:** the Twilio Voice JS SDK (`@twilio/voice-sdk`, the one new dependency; no native alternative exists).
   - The server mints an access token per person and client (identity `u<user>-c<client>`, 1-hour TTL).
   - The first time it is needed, the client's own Twilio account gets one API key and one TwiML App, created through Twilio's API and stored in Vault.
   - Calls go out through the TwiML App to `/api/hooks/twilio/voice/out`, which returns `<Dial callerId=the client's number>` to the contact.
   - Controls: mute and keypad. Hold and transfer come later; they need conference calls.
2. **Ring my phone:** Twilio's API calls the person's cell. When they answer, it says "Connecting you to <name>" and dials the contact from the business number.

Both ways check the gate's `voice` channel (DND, closed day). Manual calls need no prior consent, because TCPA covers only automated or prerecorded calls; that is noted for the lawyer packet, not a gate. Both write a `calls` row (direction `out`, the user who placed it) and honour the number's recording setting and notice.

**Taking a call:** today's `<Dial>` also rings `<Client>` for every assigned team member on this client whose mode includes Browser and who has the app open, alongside the forward numbers.
- An incoming call shows a pop-up with the contact card and the open deal (F13 "Better"): **Answer** or **Decline**.
- If nobody answers, the call goes to voicemail as it does today.

**In the thread:** each call is an entry with its direction, duration and outcome, plus players for the recording and the voicemail (through the existing audio route), the transcript, and an **AI summary** (3 lines: what they wanted, what was agreed, next step) (E5 "Better").
- Transcripts come from Twilio's transcription of the recording.
- The summary comes from `runAiStep` (summarize, Haiku), under the existing AI guards and caps.
- On a funding or credit client, the transcript shows without a summary (the AI block stays).

**After a call:** outcome buttons: Connected, Left voicemail, No answer, Wrong number, Booked [A]. An outcome fires a new workflow trigger, `call.outcome`, and call duration becomes usable as a workflow condition (F15 "Better", which GHL has only planned).

## R4c — AI replies

- **Suggest reply** in the composer drafts a reply from the thread, the contact, the open deal and the client's business details. The person edits it and sends; nothing goes out by itself.
  - The reply is labelled "Suggested by AI" until edited.
  - It uses the existing AI guards: plan, cap, no funding or credit, no healthcare.
- **Auto-pilot** (later in R4c) is a per-client switch, off by default, available only after 20 suggest-mode replies were sent [A]:
  - The AI replies to inbound texts within business hours.
  - It hands over, with a task and a tag, when the contact asks for a person, when it is unsure, or when a staff member replies.
  - Every AI message is marked and shows its sources (G1).

## Rules

- Every gate applies to every send, including AI and scheduled ones.
- No AI or tool names in client-facing text.
- Money stays gated.
- No oracle on ids.
- Funding offers are never sent by text.
- Lawyer questions go to the packet and are not a gate.
- Plan gate: the existing `inbox` module, which is in every plan. AI suggest and summaries use the AI tier rules.

## Testing

- pgTAP for the trigger, the backfill, RLS on every new table, search, scheduled-send draining and STOP cancelling.
- Integration for each send path and Twilio voice route, against the Twilio mock.
- e2e for the inbox panes, tabs, filters, composer, notes and mentions, Send later, the dialer UI (with the SDK mocked), and the incoming-call pop-up.
- axe, and no sideways scroll at 390.
- Mocks first, at 1440 and 390.

## Tasks (plan to follow)

1. **Task 102** (hotfix, before R4a): inbound texts write an activity row (C138).
2. **R4a-1:** data, trigger and backfill, the inbox page with its tabs, list and thread (read only), and the badge.
3. **R4a-2:** the composer: channel switch, segments, snippets, drafts, Send later.
4. **R4a-3:** notes and mentions, search, bulk actions, export, live updates.
5. **R4b-1:** my call settings, ring-my-phone, the outbound route, calls in the thread, outcomes.
6. **R4b-2:** the browser dialer (SDK, tokens, TwiML App provisioning) and incoming calls to the browser.
7. **R4b-3:** transcripts and AI summaries.
8. **R4c-1:** Suggest reply. **R4c-2:** Auto-pilot with handover.
