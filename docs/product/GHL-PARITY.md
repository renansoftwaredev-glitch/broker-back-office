# GoHighLevel feature-parity checklist

Last updated: 2026-10-07. Status: research for owner review. Nothing in `src/` was changed.

Goal: Trifecta must work like GoHighLevel (GHL), or better, for HVAC, plumbing, roofing and law-firm clients. This file lists what GHL does, what Trifecta has today, what "works like GHL" means in testable terms, where Trifecta can honestly do better, and what to add to the core CRM before launch.

## How to read this

**Sources.** Every GHL fact links to where it came from: HighLevel's help center (`help.gohighlevel.com`), pricing page, developer docs (`marketplace.gohighlevel.com`), its ideas and changelog board (`ideas.gohighlevel.com`) or its blog. All were fetched on 2026-10-07. GHL text is paraphrased. Third-party claims are marked **[3P]**. Anything I could not confirm is marked **unverified**.

Internal sources, cited by short name:
- **GHL research**: `docs/research/cross-cutting/ghl-export-and-competitors.md` (section numbers follow that file)
- **Compliance research**: `docs/research/cross-cutting/compliance-and-hosting.md`
- **Spec**: `docs/superpowers/specs/2026-10-07-core-crm-design.md`
- **Design**: `docs/design/DESIGN-DIRECTION.md`
- Industry notes such as `hvac.md` and `law-firm.md` under `docs/research/industries/`

**Trifecta status.** I read the code on `feat/core-crm` on 2026-10-07 but did not run it, and I also used the ROADMAP and the spec.
- **Done**: the capability exists in core-CRM code today. **Done (partial)** means only part of GHL's behaviour exists, and the row names the missing part.
- **Planned #N**: the ROADMAP gives this area to sub-project N. **(not specified)** means no spec names this exact capability yet, so it must be added to that sub-project's spec.
- **Not planned**: no sub-project covers it.

**Priority** for the first niches:
- **Must**: blocks a client from switching off GHL.
- **Should**: expected within the first months.
- **Later**: these niches do not need it soon.

### Totals

98 GHL capabilities:

| Status | Rows |
|---|---|
| Done | 18 (5 complete, 13 partial) |
| Planned | 48 |
| Not planned | 32 |

Done rows are A1–A4, A6, A9–A12, B1, B2, B6, B7, C1, O1, O2, P1 and Q1.

---

## A. Contacts

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| A1 | Contact record with name, email, phone, owner, source and company. A contact can have extra phones and emails ([multiple phones](https://help.gohighlevel.com/support/solutions/articles/155000000448-adding-multiple-phone-numbers-for-a-contact), [multiple emails](https://help.gohighlevel.com/support/solutions/articles/48001237029-how-to-manage-multiple-email-addresses-for-a-contact)). | Done (partial). One email and one phone (stored in E.164 format), plus owner, source, company and location. No second email or phone. | 1) Create, edit and delete a contact from the list and the detail page.<br>2) A US phone typed in any format saves as E.164.<br>3) The owner can be any team member and shows in the list.<br>4) A second phone or email can be stored (gap). | GHL's API cannot write additional emails, drops gender on upsert, and is missing multiple phones (GitHub issues #262, #313, #331; GHL research §2). Trifecta validates every field on write and rejects bad input instead of dropping it. | Must: every other module hangs off the contact. |
| A2 | Custom fields on contacts and opportunities. Types include text, number, money, dropdown, radio, checkbox, date, file upload and signature. Fields can be grouped in folders. A field's object cannot be changed after creation ([custom fields](https://help.gohighlevel.com/support/solutions/articles/155000008030-how-to-use-custom-fields)). | Done (partial). `field_definitions` for contact, company and opportunity, with 10 types, a required flag and an order. Values are validated server-side. No file upload, signature or folders. | 1) Adding a field in Settings → Fields shows it on the detail page and in CSV import mapping.<br>2) A required field blocks saving, with a plain-language message.<br>3) Dropdown values can be used in segment filters.<br>4) Reordering fields changes the display order. | Fields arrive with the industry pack on day one (HVAC equipment, law conflict-check status) instead of a bought snapshot (GHL research §6). Companies also have custom fields; GHL's article lists contact and opportunity only. | Must: packs depend on it. |
| A3 | Tags on contacts, plus a central tag list. Tags can be created, renamed and deleted, and deleted tags can be restored for 60 days ([tags management](https://help.gohighlevel.com/support/solutions/articles/155000006702-revamped-tags-management-in-highlevel)). | Done (partial). Tags on contacts, a tag list per client in Settings → Tags, and a tag filter on Contacts. I did not check in the code whether renaming or deleting a tag updates contacts that already carry it. | 1) Add and remove a tag on a contact.<br>2) Filter contacts by tag.<br>3) Renaming a tag renames it on every contact.<br>4) Deleting a tag asks for confirmation and shows how many contacts carry it. | Pack-suggested tags with readable labels. Tags stay visually neutral so they never compete with status badges (Design §6). | Must. |
| A4 | Smart Lists: saved contact filters that update automatically. AND/OR nested filters, with operators that depend on the field type. Filters can use opportunity pipeline, stage and status, appointments and DND. Users can choose columns, show 20/50/100 per page, and share lists ([smart lists](https://help.gohighlevel.com/support/solutions/articles/48001062094-how-to-create-manage-smart-lists), [advanced filters](https://help.gohighlevel.com/support/solutions/articles/155000007530-advanced-filters-in-smart-lists)). | Done (partial). A segment engine (`contacts_in_segment`) supports AND-only conditions on email, phone, source, tags, created date and custom fields. Pack segments can be picked on Contacts. There is no builder screen (`saveSegment` has no UI), no OR, no owner, opportunity or consent filters, and no column chooser or sorting. | 1) Build a filter in the UI (field, operator, value), see a live count, and save it as a named list.<br>2) AND/OR groups.<br>3) Filter by owner, opportunity stage or status, and consent status.<br>4) Choose and order columns, and sort by any column. | Packs ship ready-made lists on day one (for example "Unsold estimates older than 7 days"). Each filter is also shown as a plain-English sentence. | Must: daily work and campaign targeting (#5) both depend on it. |
| A5 | Bulk actions on contacts: add or remove tags, delete (restorable for about 60 days), bulk SMS, email and WhatsApp, email verification, assign to a company, add to a workflow. Drip mode, scheduling, and a bulk-action log where queued sends can be paused or cancelled ([bulk actions](https://help.gohighlevel.com/support/solutions/articles/48001167703-bulk-actions-for-contacts-smartlists), [drip mode](https://help.gohighlevel.com/support/solutions/articles/155000006472-new-drip-mode-architecture-for-bulk-actions), [bulk add to workflow](https://help.gohighlevel.com/support/solutions/articles/155000007595-how-to-add-contacts-in-bulk-to-a-workflow)). | Not planned. Bulk sends belong to #5. Bulk actions that send nothing (tag, owner, delete, export) are in no spec. | 1) Select rows, or "all N matching this filter".<br>2) Add or remove a tag, set the owner, delete or export the selection.<br>3) Each run is logged with who, when, how many and how many failed.<br>4) Bulk sends (#5) skip contacts without consent and report how many were skipped. | Select every record that matches the filter, across pages. GHL's opportunity "select all" only covers the current page ([opportunity bulk actions](https://help.gohighlevel.com/support/solutions/articles/155000005536-bulk-actions-for-opportunity-cards)). Bulk sends check consent. | Must. |
| A6 | CSV import of contacts and opportunities. Column mapping; create, update or both; matching by email first, then phone; tags and workflows applied on import; files under 30 MB; admins only ([CSV import](https://help.gohighlevel.com/support/solutions/articles/155000003905-importing-contacts-and-opportunities-via-csv)). | Done (partial). Contact CSV import with column mapping, a 20-row preview, deduplication by email then phone, and row warnings. Import from GHL through its API. No CSV import of opportunities and no update-only mode. | 1) Upload a file, map columns (custom fields included), preview, and import.<br>2) A contact with the same email (or, failing that, the same phone) is updated, not duplicated.<br>3) Failed rows are listed with their row number and the reason.<br>4) 10,000 rows import with no manual steps (Spec success criterion 3). | GHL do-not-disturb flags are imported as consent records (Spec §7), so the opt-out history needed for TCPA survives the move (GHL research §5). | Must. |
| A7 | Contact CSV export of the visible columns for a filter or selection. It runs in the background and can be downloaded for 30 days. Only agency and location admins can download. Notes are cut to 255 characters, and automation history is not included ([export](https://help.gohighlevel.com/support/solutions/articles/48001238482-contacts-export-as-csv-upgrade)). | Not planned. | 1) Export the current filter, segment or selection to CSV, with chosen columns including custom fields and tags.<br>2) Only an owner or admin can export, and each export is logged.<br>3) Large exports run in the background and notify the user when ready. | A complete export: full notes, consents with evidence, and activities. Weak data portability is a known GHL complaint (GHL research §7). | Must. |
| A8 | Duplicate management. Duplicates are found by email, phone or name; the user picks a master record; notes, conversations, tags, appointments, payments and invoices move to it; up to 10 contacts per merge; admins only; merges cannot be undone. An "Allow duplicate contacts" setting also exists ([merge](https://help.gohighlevel.com/support/solutions/articles/48001202210-how-to-manage-and-merge-duplicate-contacts)). | Not planned. Only import deduplication exists. | 1) A "Possible duplicates" view groups contacts that share an email or a phone.<br>2) Merging lets the user choose each conflicting field.<br>3) Tasks, activities, opportunities and consents move to the kept contact, and the merge is logged.<br>4) A phone shared by a family is not merged automatically (Spec §5). | Field-by-field choice, plus a merge log with an undo window. GHL merges are permanent. | Should: GHL imports bring duplicates, but this does not block the first week. |
| A9 | Do Not Disturb (DND) per channel: email, SMS, calls, Facebook, Google Business Profile (GBP) and WhatsApp. Inbound DND covers calls and SMS. A STOP reply sets DND, and workflows can set or clear it. Some transactional emails bypass email DND ([DND](https://help.gohighlevel.com/support/solutions/articles/48001214849-how-to-use-do-not-disturb-dnd-)). | Done (partial). `consents` stores each channel and purpose (marketing or transactional) with source, evidence and full history. GHL DND imports as revoked. Enforcement when sending and STOP handling are Planned #3. | 1) Record a grant or revocation per channel and purpose, with its source.<br>2) The contact page shows the current status and its history.<br>3) (#3) A STOP reply revokes SMS marketing consent and blocks further sends.<br>4) (#3) A blocked send is visible, never silent. | Consent is recorded per purpose, with evidence. It is designed around the FCC revocation rules: any reasonable method, honored within 10 business days, with "revoke-all" delayed to Jan 31, 2027 (Compliance research §3). | Must: TCPA risk for every niche. |
| A10 | Contact detail page with an activity timeline, notes, tasks, opportunities and documents ([new contact detail page](https://help.gohighlevel.com/support/solutions/articles/155000006651), [activity section](https://help.gohighlevel.com/support/solutions/articles/155000005155)). | Done. Fields, a timeline (notes, stage changes, imports), tasks, opportunities and consents. | 1) The timeline shows events newest first, with who did each and when.<br>2) Add a note and a task from the page.<br>3) See and open the contact's opportunities. | An assistant brief at the top that says which records it read (Design §6, preview). Pack fields grouped as trade details. | Must. |
| A11 | Companies: an object that groups contacts ([companies](https://help.gohighlevel.com/support/solutions/articles/48001223777-company-object-feature-a-manual-way-to-organize-contacts)). | Done. `companies` with custom fields, and create and update actions. | 1) Create a company and link contacts and deals to it.<br>2) Company custom fields come from the pack. | Companies have custom fields. | Should: law-firm corporate clients and commercial HVAC. |
| A12 | Deleting contacts. Deleted contacts can be restored for about 60 days ([bulk actions](https://help.gohighlevel.com/support/solutions/articles/48001167703-bulk-actions-for-contacts-smartlists), [deleting contacts](https://help.gohighlevel.com/support/solutions/articles/155000000583-how-to-delete-contacts-and-their-data)). | Done (partial). Hard delete only, chosen on purpose so privacy requests can be honored (Spec §5). No restore. | 1) Deleting asks for confirmation and names the contact.<br>2) A deleted contact can be restored for 30 days.<br>3) A separate "erase for a privacy request" deletes permanently and logs who did it and when. | Two clear paths: an undoable delete, and a logged privacy erase. | Should. |
| A13 | Global search with Cmd/Ctrl+K across contacts, opportunities, products, calendars, funnels, workflows, social posts and conversations. It is fuzzy and respects permissions. It is a Labs (beta) feature ([Global Search V2](https://help.gohighlevel.com/support/solutions/articles/155000008323-global-search-v2)). | Planned in 1c. The design shows a Ctrl K command palette, but no search backend is specified. Today, contacts can be searched by name, email or phone within one client. | 1) Ctrl K opens search from any page.<br>2) It finds contacts by name, email or phone, and deals by name, in the current client in under 1 second.<br>3) Agency staff can search all clients, and each result shows its client.<br>4) Works with the keyboard alone. | Available to everyone, not a Labs toggle. Agency staff can search across clients. | Must. |

## B. Opportunities and pipelines

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| B1 | Several pipelines per account. Pipelines and stages can be created, edited and reordered; stages have colors; pipelines can be copied to other sub-accounts ([creating pipelines](https://help.gohighlevel.com/support/solutions/articles/155000001985-step-by-step-guide-creating-pipelines), [copying pipelines](https://help.gohighlevel.com/support/solutions/articles/155000007506-how-to-duplicate-copy-pipelines-to-sub-account-s-)). | Done. Pipelines and stages come from packs. Settings → Pipelines can edit, reorder and delete stages. Each stage is open, won or lost. | 1) Add, rename and reorder stages.<br>2) Deleting a stage that holds deals is blocked, or asks where to move them.<br>3) A new client gets its pack's pipelines. | Pipelines are versioned in packs. In GHL's API, updating a pipeline replaces its whole stage list, and deleting a pipeline deletes its opportunities (GHL research §2). Trifecta never deletes deals silently. | Must. |
| B2 | Board (kanban) and list views. Deals are dragged between stages. Cards show up to 7 chosen fields and quick-action icons, in a compact or an unlabeled layout. Columns can be collapsed and resized ([card customization](https://help.gohighlevel.com/support/solutions/articles/155000003910-customize-opportunity-cards-in-board-view), [list view](https://help.gohighlevel.com/support/solutions/articles/155000002432-list-view-for-opportunities)). | Done (partial). A board with drag-and-drop and a "Move to stage" menu, plus a list view. It shows only the newest 500 deals per pipeline, has no stage totals or counts, and card fields are fixed. | 1) Dragging a deal, or using the menu, moves it and updates its status and close date.<br>2) Each column shows its deal count and total value.<br>3) All deals in the pipeline can be reached through paging or load-more, not just the newest 500.<br>4) A card shows value, contact, owner and next task. | A stage rail with totals for every stage, including Sold and Lost. Cards flag "No next task" and "Overdue" and show days in stage (Design §8). Whether GHL shows stage totals is **unverified**. | Must. |
| B3 | Filters and search for opportunities. Filters include owner and followers (with "me"), status, source, value, stage-change and status-change dates, created, won and lost dates with presets, custom fields and tags, combined with AND/OR ([filters](https://help.gohighlevel.com/support/solutions/articles/155000001241-how-to-filter-opportunities), [search](https://help.gohighlevel.com/support/solutions/articles/155000002043-searching-for-opportunities)). | Not planned. | 1) Filter the board and list by owner ("me"), status, value range, date ranges, tag and custom field.<br>2) Search by deal name or contact name.<br>3) Filters are kept in the URL, so a view can be bookmarked. | Views defined in the pack, for example "Unsold estimates 7+ days" or "Conflict check pending". | Must. |
| B4 | Saved opportunity views ("Smart Lists"): saved filters, sorting and columns, in board or list layout. A view can be the default for a pipeline, shared with view or edit rights, and exported to CSV ([opportunity smart lists](https://help.gohighlevel.com/support/solutions/articles/155000007734-smart-lists-in-opportunities)). | Not planned. | 1) Save the current filters as a named view.<br>2) Set a default view per pipeline.<br>3) Export a view to CSV. | Same as B3. | Should. |
| B5 | Bulk opportunity actions: assign an owner, change pipeline and stage, change status, edit fields. "Select all" covers only the current page, and dragging is disabled while selecting ([bulk actions](https://help.gohighlevel.com/support/solutions/articles/155000005536-bulk-actions-for-opportunity-cards), [bulk edit](https://help.gohighlevel.com/support/solutions/articles/155000003097-bulk-edit-opportunities)). | Not planned. Deals also cannot move to another pipeline: `move_opportunity` rejects a stage from a different pipeline. | 1) Select deals in the list or on the board, then move them to a stage or another pipeline, or set their owner or status.<br>2) Select every deal that matches the filter, across pages.<br>3) Each change writes a stage-change activity. | Select everything that matches, not just one page. | Should. |
| B6 | Four fixed statuses: open, won, lost and abandoned. Their names cannot be changed ([statuses](https://help.gohighlevel.com/support/solutions/articles/48000982199-editing-opportunities-status)). | Done (partial). Open, won and lost follow the stage's kind and are saved together with the close date and an activity. No "abandoned" status. | 1) Moving a deal to a won stage sets it to won and records the close date.<br>2) Moving it back to an open stage reopens it and clears the close date.<br>3) The board and the status never disagree. | Status follows the stage's kind, so a deal can never be "Won" while sitting in a Proposal stage. | Must. |
| B7 | Lost reasons: a managed dropdown chosen when a deal is marked lost. Reasons can be added, renamed and deleted, and appear as a column in exports ([changelog, Dec 22, 2023](https://ideas.gohighlevel.com/changelog/the-lost-reason-field-is-now-available-in-opportunity-custom-fields-settings)). Lost reasons are also used in workflows and dashboard filters (changelog titles: [automations](https://ideas.gohighlevel.com/changelog/lost-reason-in-opportunity-automations), [dashboard filter](https://ideas.gohighlevel.com/changelog/sub-account-dashboards-lost-reason-filter-for-opportunity-widgets)). | Done (partial). Every base pack defines a `lost_reason` dropdown on opportunities, but nothing asks for it when a deal moves to a lost stage. | 1) Moving a deal to a lost stage asks for a reason from the pack's list. Each pipeline can make the reason required.<br>2) The reason shows on the lost card.<br>3) Lost deals can be filtered and reported by reason. | Reasons fit the trade (law: conflict, statute expired; HVAC: financing declined). Whether GHL can make a reason required is **unverified**. | Must: the reason feeds reporting (#6). |
| B8 | Forecasting: expected revenue weighted by stage probability or a manual override, expected close dates, risk flags, and a week, month or quarter timeline ([forecasting](https://help.gohighlevel.com/support/solutions/articles/155000007688-opportunity-forecasting-in-highlevel)). | Planned #6 (not specified). | 1) Each stage has a probability, and the dashboard shows the weighted pipeline.<br>2) Each deal has an expected close date.<br>3) Stalled deals are flagged. | Probabilities come from the business's own win rates per stage, not guesses. | Later: owners first need plain totals. |
| B9 | Pipeline permissions. A pipeline can be shared with everyone or with chosen users or roles, as view-only, edit or no access. Admins always have full access, and changes are logged for 60 days ([pipeline permissions](https://help.gohighlevel.com/support/solutions/articles/155000006523-how-to-manage-pipeline-permissions)). | Not planned. | 1) Hide a pipeline from a role.<br>2) View-only users can move deals but cannot edit stages. | (none) | Later: only agency staff log in today. |

## C. Tasks

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| C1 | Tasks linked to a contact, or internal tasks with no contact, with an assignee and a due date. Workflows can create tasks, and tasks can trigger workflows (added, reminder, completed) ([internal tasks](https://help.gohighlevel.com/support/solutions/articles/155000001703), [trigger list](https://help.gohighlevel.com/support/solutions/articles/155000002292-a-list-of-workflow-triggers)). | Done. Tasks with an optional contact or opportunity, an assignee and a due date, which can be completed. "My tasks" lists tasks across clients, with a client filter. Reminders and triggers are Planned #4. | 1) Create a task with a due date and assignee from a contact or a deal.<br>2) Overdue tasks show an icon and the word "Overdue".<br>3) "My tasks" lists tasks across all clients.<br>4) (#4) A reminder arrives before the due date. | A single "My tasks" list across clients for agency staff. Board cards show the next task (Design §8). | Must. |

## D. Conversations

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| D1 | Unified inbox with one thread per contact across email, SMS, Google Business Profile, website chat, WhatsApp, Facebook Messenger, Instagram DMs, calls and voicemail ([HighLevel blog](https://www.gohighlevel.com/post/unified-conversations)). "My Inbox", "Team Inbox" and internal chat; filters by tag, channel, owner and date; starred, unread and archived threads ([conversations](https://help.gohighlevel.com/support/solutions/articles/155000006610-getting-started-with-the-conversations-tab)). | Planned #3. | 1) One thread per contact across SMS, email, calls and web chat, and a reply goes out on the chosen channel.<br>2) Unread counts and an "Assigned to me" view.<br>3) The contact's details and deals show next to the thread.<br>4) A message to a contact without consent is blocked, with the reason shown. | Targets weaknesses a competitor reports in GHL: a weak mobile app and weak Instagram DM handling (Inflowave **[3P]**, GHL research §7). | Must. |
| D2 | Assigning conversations, internal comments with @mentions, and private team chat ([comments](https://help.gohighlevel.com/support/solutions/articles/155000003877-conversations-how-to-add-internal-comments-mention-users), [internal chat](https://help.gohighlevel.com/support/solutions/articles/155000004686-internal-chat-private-team-communication)). | Planned #3 (not specified). | 1) Assign a conversation to a user.<br>2) An internal note with an @mention notifies that user and is never sent to the contact. | (none) | Should. |
| D3 | Snippets, saved drafts, a full-screen email composer, and CC/BCC ([snippets](https://help.gohighlevel.com/support/solutions/articles/155000003707-conversations-snippets), [drafts](https://help.gohighlevel.com/support/solutions/articles/155000003395-how-to-save-draft-messages-in-conversations), [CC/BCC](https://help.gohighlevel.com/support/solutions/articles/155000000444-how-to-cc-carbon-copy-and-bcc-blind-carbon-copy-for-email-composer)). | Planned #3 (not specified). | 1) Insert a saved snippet with merge fields.<br>2) An unsent draft survives leaving the page.<br>3) Send an email with CC and BCC. | Pack snippets written for the trade and checked against its compliance flags, for example Reg Z rules on financing terms (`hvac.md`). | Should. |
| D4 | Website live-chat widget, installed with embed code or a WordPress plugin. Chats land in Conversations and can be assigned by workflow. If no one replies in time, the widget asks the visitor for contact details ([live chat](https://help.gohighlevel.com/support/solutions/articles/155000001320-live-chat)). | Planned #3 (not specified; also touches #7). | 1) Pasting one script tag shows the widget on the site.<br>2) Chats arrive in the inbox in real time.<br>3) If no one replies within N minutes, the AI or a short form collects the visitor's name and phone. | AI answers chat around the clock within the pack's guardrails (law: never gives legal advice). | Must: chat intake replies in under 5 minutes, which only 25% of firms manage today, is a law-firm pack promise (`law-firm.md`). |
| D5 | Exporting conversation history. GHL has no native export; the request is an open idea, merged with others on the ideas board, and a third-party app was suggested in March 2026 ([idea](https://ideas.gohighlevel.com/conversations/p/conversation-history)). | Not planned. It appears as a positioning claim in GHL research §7 but in no spec. | 1) Export one contact's messages, or a date range, to CSV or JSON with channel, direction, time and sender.<br>2) Conversations are included in the full account export. | A full export that includes conversations (GHL research §7). | Should. |
| D6 | Missed-call text-back: switched on in Phone System → Voice, with a custom message and merge fields. If the called number cannot text, another number is used. It respects DND and fires on every missed call ([missed-call text-back](https://help.gohighlevel.com/support/solutions/articles/48001239140)). | Planned #3. | 1) An unanswered call gets an SMS within 60 seconds from the number that was called.<br>2) No text is sent if SMS consent is revoked.<br>3) Repeat calls within X minutes get only one text.<br>4) The text is logged on the timeline. | Repeat callers are de-duplicated automatically. GHL's docs suggest building a workflow for that. | Must: it is in the Starter offer for all four niches (`hvac.md`, `law-firm.md`). |

## E. Phone system

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| E1 | Phone numbers through LeadConnector (LC) Phone or Twilio: local numbers $1.15/month and toll-free $2.15/month. Numbers can be moved between accounts, and A2P 10DLC brand and campaign registration carries fees ([LC Phone](https://help.gohighlevel.com/support/solutions/articles/48001223546-what-is-the-highlevel-s-native-phone-system-lc-phone-), [pricing](https://help.gohighlevel.com/support/solutions/articles/48001223556-phone-system-pricing-billing-guide), [A2P](https://help.gohighlevel.com/support/solutions/articles/155000007237-how-to-get-your-phone-number-a2p-approved-in-2026)). | Planned #3 (not specified). | 1) Buy or port a local number for each location.<br>2) A2P registration status is visible, and texting is blocked until it is approved.<br>3) Each number is linked to a location. | The agency handles A2P registration as part of setup, and number costs are included in the flat fee. | Must. |
| E2 | Calling: web and mobile dialer, call scripts, call-tracking number pools, ringless voicemail drops and call forwarding ([phone system](https://help.gohighlevel.com/support/solutions/48000415161), [number pools](https://help.gohighlevel.com/support/solutions/articles/48000981393-how-to-set-up-call-tracking-number-pool-)). | Planned #3 (not specified). Number pools also relate to attribution (#6). | 1) Click-to-call from the contact page; the call is logged with its duration and outcome.<br>2) An inbound call shows the caller's contact card.<br>3) A tracking number per ad source records that source on the contact. | (none) | Should. |
| E3 | Call recording ($0.0025/min plus storage) and transcription ($0.024/min). Transcription is opt-in and does not apply to calls recorded before it was enabled ([pricing](https://help.gohighlevel.com/support/solutions/articles/48001223556-phone-system-pricing-billing-guide), [transcription](https://help.gohighlevel.com/support/solutions/articles/155000002841-how-to-enable-call-transcriptions-for-recorded-calls)). | Planned #3/#4 (not specified). "Summarize a call" is listed as an AI step in #4. | 1) Recording can be turned on or off per number.<br>2) A recording disclosure plays where the law requires it.<br>3) A transcript and an AI summary appear on the timeline. | The disclosure depends on the state: all-party consent states include CA, FL, PA and WA (Compliance research §4). Summaries are included, not billed per minute. | Should. |
| E4 | IVR phone menus built in workflows. A "Start IVR" trigger, then gather keypad input, play a message, connect to up to 10 numbers, or take a voicemail. One IVR per number; no blind or warm transfer ([IVR](https://help.gohighlevel.com/support/solutions/articles/155000001200-interactive-voice-response-ivr-guide-triggers-actions)). | Not planned. The AI receptionist (#3) replaces keypad menus. | 1) A caller can press a key, or say "emergency", and reach the on-call tech.<br>2) After hours, calls go to the AI or to voicemail. | Callers say what they need instead of navigating a menu. | Later. |

## F. Calendars and booking

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| F1 | Calendar types: service, simple, round robin, class booking and collective. Weekly and date-specific hours, plus buffers before and after appointments ([calendar types](https://help.gohighlevel.com/support/solutions/folders/155000000686), [availability](https://help.gohighlevel.com/support/solutions/articles/155000001716-calendar-availability-weekly-working-hours-date-specific-hours), [buffers](https://help.gohighlevel.com/support/solutions/articles/155000001019-pre-and-post-buffers)). | Planned #8. | 1) A calendar per user, with working hours and buffers.<br>2) Round-robin across techs or attorneys.<br>3) A booking creates the contact, the appointment and a timeline event. | Calendars come with the pack (HVAC: diagnostic visit with a 2-hour arrival window; law: consult by practice area). | Must: only 23% of solo and 18% of small law firms offer online consult booking (`law-firm.md`). |
| F2 | Booking widget and links: embed code, one-time links, a cancellation and reschedule policy, a consent checkbox, and widget styles ([embed](https://help.gohighlevel.com/support/solutions/articles/48000982201), [one-time link](https://help.gohighlevel.com/support/solutions/articles/155000001692-one-time-link), [policy](https://help.gohighlevel.com/support/solutions/articles/155000002738-cancellation-reschedule-policy-booking-widget-), [consent checkbox](https://help.gohighlevel.com/support/solutions/articles/155000001032-how-to-enable-consent-checkbox-calendars)). | Planned #8. | 1) The public booking page shows only free slots, in the visitor's time zone.<br>2) Booking captures SMS consent and stores the wording as evidence.<br>3) Customers can reschedule or cancel themselves within the policy. | Every booking writes its consent to `consents`, with evidence. | Must. |
| F3 | Appointment notifications by email, in-app, SMS and WhatsApp ([notifications](https://help.gohighlevel.com/support/solutions/articles/155000003441-calendar-email-in-app-sms-whatsapp-appointment-notifications)). | Planned #8 (reminders also in #5). | 1) A confirmation is sent on booking.<br>2) Reminders go out at set times before the appointment, for example 24 hours and 1 hour.<br>3) Replying C or R confirms or reschedules and updates the appointment's status. | Reminder timing is set by the pack, because fewer no-shows is one of the ROI lines. | Must. |
| F4 | Sync with Google, Outlook and iCloud calendars, Calendly, Zoom and Microsoft Teams ([calendar integrations](https://help.gohighlevel.com/support/solutions/folders/155000000574)). | Planned #8 (not specified). | 1) Two-way Google and Outlook sync, where busy events block slots.<br>2) An alert when a connection breaks. | (none) | Must (Google and Outlook). |
| F5 | Payments and deposits when booking, through Stripe, PayPal or buy-now-pay-later ([payments in calendars](https://help.gohighlevel.com/support/solutions/articles/155000000875-collecting-payments-in-calendars), [deposits](https://help.gohighlevel.com/support/solutions/articles/155000002184-partial-payment-collect-deposit-amount)). | Planned #8/#9 (not specified). | 1) A paid consult is confirmed only after payment.<br>2) The deposit is recorded on the opportunity. | (none) | Should: law-firm consult fees. |
| F6 | Reserve with Google for Local Services Ads ([LSA](https://help.gohighlevel.com/support/solutions/articles/48001217374-setting-up-reserve-with-google-for-local-services-ads)). Details are **unverified** (I only saw the article title). | Not planned. | 1) Bookings from Local Services Ads arrive as appointments. | (none) | Later. |

## G. Workflows and automation

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| G1 | Workflow builder: a trigger followed by actions, with If/Else, Wait, Goal, Split, Go To, Drip, "remove from workflow", text and number formatters, and a math step. Workflows can be tested before publishing, and they have statistics and notes ([action list](https://help.gohighlevel.com/support/solutions/articles/155000002294), [introduction](https://help.gohighlevel.com/support/solutions/articles/155000002445), [stats](https://help.gohighlevel.com/support/solutions/articles/155000003972)). | Planned #4. | 1) Build trigger → condition → action → wait visually.<br>2) Test with a sample contact without sending real messages.<br>3) Each contact's run history shows every step and any error.<br>4) Workflows can be saved as drafts or published. | Fewer, opinionated building blocks, and a plain-language run log for each contact. | Must. |
| G2 | Triggers: 89 are listed, in 14 categories. They cover contacts (created, changed, tag, DND, birthday, custom date, notes, tasks); events (form, survey or quiz submitted, customer replied, inbound webhook, scheduler, call details, trigger link clicked, Facebook, TikTok, LinkedIn and Google lead forms, new review); appointments; opportunities (created, changed, status or stage changed, stale); payments; IVR; courses and e-commerce ([trigger list](https://help.gohighlevel.com/support/solutions/articles/155000002292-a-list-of-workflow-triggers); I counted on 2026-10-07). | Planned #4. The ROADMAP lists new lead, form submitted, stage changed, missed call, date reached, tag added and payment failed. | 1) Each ROADMAP trigger fires exactly once per event.<br>2) A "stale deal" trigger fires after N days in a stage.<br>3) A date trigger can be relative to a custom date field, for example maintenance due. | Only the triggers the packs use, each documented with an example. | Must. |
| G3 | Actions: 71 are listed, in 14 categories. They include sending email, SMS, WhatsApp, Messenger and Instagram DMs; internal notifications and Slack; review requests; creating or updating contacts; tags; assigning a user; DND; notes and tasks; creating or updating opportunities; webhooks and custom webhooks; Google Sheets; Stripe charges; sending invoices and documents; ad audiences ([action list](https://help.gohighlevel.com/support/solutions/articles/155000002294), [custom webhook](https://help.gohighlevel.com/support/solutions/articles/155000003305-workflow-action-custom-webhook)). | Planned #4. | 1) Send an SMS or email that respects consent and quiet hours.<br>2) Create a task, move a deal, update a field or add a tag.<br>3) An outbound webhook retries on failure and its response is logged. | Quiet hours (no marketing before 8 am or after 9 pm local time; Compliance research §3) are enforced on marketing sends by default. | Must. |
| G4 | AI and code steps: an AI Prompt action, a Conversation AI action, actions for HighLevel's AI agent platform, and a Custom Code step (JavaScript, with AI help) ([action list](https://help.gohighlevel.com/support/solutions/articles/155000002294)). | Planned #4 (AI agent steps and sandboxed code steps). | 1) An AI step classifies a request or drafts a reply within the pack's guardrails, and its output is saved on the contact.<br>2) AI-written text can require human approval before it is sent.<br>3) A code step runs sandboxed, with a time limit. | AI steps are included in the flat fee, not charged per run (see "Where copying GHL would be a mistake"). | Should. |
| G5 | Ready-made workflows, through snapshots and workflow recipes ([snapshots](https://help.gohighlevel.com/support/solutions/articles/48000982511-snapshots-overview), [recipes](https://help.gohighlevel.com/support/solutions/folders/155000001063)). | Planned #4. Workflows ship in packs. | 1) A new HVAC client gets the maintenance-renewal and unsold-estimate workflows, switched off but ready to use.<br>2) Turning one on asks only for the settings it is missing. | Packs are maintained and versioned, unlike static third-party snapshots (GHL research §6). | Must. |
| G6 | Adding many contacts to a workflow at once ([bulk add to workflow](https://help.gohighlevel.com/support/solutions/articles/155000007595-how-to-add-contacts-in-bulk-to-a-workflow)). | Planned #4/#5 (not specified). | 1) Enroll a whole segment, in drip batches.<br>2) A preview shows the count, and how many are excluded for lack of consent. | (none) | Should: reactivation campaigns. |

## H. Forms and surveys

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| H1 | Form builder with custom fields; conditional logic v2 (show or hide fields, redirect, show a message, disqualify); payments in forms; address autocomplete; sticky contact; a source field; notifications; analytics; a submissions page ([forms](https://help.gohighlevel.com/support/solutions/folders/48000665899), [conditional logic v2](https://help.gohighlevel.com/support/solutions/articles/155000001314-conditional-logic-v2-in-forms-and-surveys-)). | Planned #7. | 1) Build an intake form from pack fields and embed it with a script.<br>2) A submission creates or updates the contact (deduplicated by email or phone), the opportunity and the consent records.<br>3) Fields can be shown or hidden based on earlier answers.<br>4) Spam is blocked. | Pack intake forms (law: conflict-check data and a disclaimer; roofing: insurance claim details). | Must. |
| H2 | Surveys and quizzes: several steps, branching ("jump to"), disqualification ([conditional logic v2](https://help.gohighlevel.com/support/solutions/articles/155000001314-conditional-logic-v2-in-forms-and-surveys-); survey and quiz triggers in the [trigger list](https://help.gohighlevel.com/support/solutions/articles/155000002292-a-list-of-workflow-triggers)). | Planned #7 (not specified). | 1) Several steps, with branches.<br>2) A disqualified visitor sees a polite ending, and the contact is tagged. | (none) | Should: law-firm screening. |
| H3 | Data quality on forms: SMS verification and email validation ([SMS verification](https://help.gohighlevel.com/support/solutions/articles/155000003195-setup-sms-verification-in-forms-and-surveys), [email validation](https://help.gohighlevel.com/support/solutions/articles/155000002668-email-validation-feature-in-forms-and-surveys)). | Planned #7 (not specified). | 1) Bot submissions are blocked.<br>2) An invalid email or phone is rejected as it is typed. | (none) | Must: spam leads waste staff time. |

## I. Funnels and websites

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| I1 | Funnel and website builder: pages, global sections, element templates, navigation menus, popups, click-to-call and click-to-text buttons, two-step order forms, and import from ClickFunnels ([funnels and websites](https://help.gohighlevel.com/support/solutions/folders/48000666011), [builder](https://help.gohighlevel.com/support/solutions/folders/155000001282)). | Planned #7. | 1) Publish a mobile-first landing page from a pack template.<br>2) A click-to-call button records which page the call came from.<br>3) A form on the page feeds the CRM. | Templates per trade, checked for speed and accessibility before they publish. | Should. |
| I2 | Domains, SEO and tracking. A root domain or subdomain can be connected with automatic SSL (also used for email authentication and client portals). SEO meta tags, tracking scripts and pixels, and funnel statistics ([domains](https://help.gohighlevel.com/support/solutions/articles/155000005132-connecting-your-domain-on-ghl-a-guide), [SEO meta](https://help.gohighlevel.com/support/solutions/articles/48000980312), [tracking code](https://help.gohighlevel.com/support/solutions/articles/48000980311), [funnel stats](https://help.gohighlevel.com/support/solutions/articles/48001190447)). | Planned #7 (not specified). | 1) Connecting the client's domain issues SSL automatically.<br>2) Each page has its own title and description.<br>3) Page views and conversions are shown per page. | (none) | Should. |
| I3 | AI website and funnel builder that drafts a site from the industry, goal and tone. **Unverified**: I found only third-party descriptions. | Not planned. | (none) | Pack templates make this less necessary. | Later. |
| I4 | E-commerce store ([e-commerce](https://help.gohighlevel.com/support/solutions/155000000059)), with Shopify and store triggers ([trigger list](https://help.gohighlevel.com/support/solutions/articles/155000002292-a-list-of-workflow-triggers)). | Not planned. | (none) | Connect to existing stores instead of replacing them. | Later: not a need for the first niches. |
| I5 | Blog ([blog](https://help.gohighlevel.com/support/solutions/folders/48000686613)). | Not planned. | (none) | (none) | Later. |

## J. Payments, invoices and documents

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| J1 | Payment setup: Stripe and other providers (PayPal, NMI), products, taxes, refunds, saved cards, receipts and buy-now-pay-later ([payments](https://help.gohighlevel.com/support/solutions/folders/48000682654)). | Planned #9. | 1) Connect the client's own Stripe account.<br>2) Create products and prices.<br>3) Refund from the CRM, logged on the timeline. | (none) | Should. |
| J2 | Invoices: one-time and recurring, partial payments, payment plans, ACH and SEPA, Apple Pay and Google Pay, PDFs, CSV import, attachments, automatic reminders, and QuickBooks and Xero sync ([invoices and estimates](https://help.gohighlevel.com/support/solutions/folders/155000000900)). | Planned #9 (not specified). | 1) Create an invoice and send it by SMS or email; the client pays by card or ACH.<br>2) A paid invoice is logged on the timeline and can optionally mark the deal won.<br>3) Reminders go out before and after the due date. | (none) | Should: HVAC and plumbing businesses usually invoice from their field-service software, which #10 connects to. |
| J3 | Text-to-pay: a payment link sent by SMS from a conversation. It needs Stripe, a phone number and a product ([text-to-pay](https://help.gohighlevel.com/support/solutions/articles/48001202185)). | Planned #9 (not specified). | 1) "Request payment" in an SMS thread, with an amount and a due date.<br>2) The payment status shows in the thread. | (none) | Should. |
| J4 | Subscriptions and recurring billing, including what happens when a payment fails ([failed payments](https://help.gohighlevel.com/support/solutions/articles/155000004507-what-happens-in-case-of-a-payment-failure-for-a-subscription-), [recurring invoices](https://help.gohighlevel.com/support/solutions/articles/48001219440-how-to-create-and-manage-recurring-invoices-in-highlevel)). | Planned #9. | 1) A maintenance plan is billed monthly or yearly.<br>2) A failed payment starts a follow-up workflow.<br>3) The renewal date drives reminders. | Maintenance-plan billing as a pack module (the HVAC Complete tier, `hvac.md`). | Should. |
| J5 | Estimates and proposals linked to opportunities, with several documents per deal and several recipients ([linking to opportunities](https://help.gohighlevel.com/support/solutions/articles/155000005621-how-to-link-opportunities-with-invoices-and-estimates), [multiple recipients](https://help.gohighlevel.com/support/solutions/articles/155000003712-multiple-recipient-support-on-proposals-and-estimates)). | Not planned. Estimates usually live in the field-service software, which #10 connects to. | 1) The estimate's status from the field-service software (sent, approved, declined) moves the deal's stage.<br>2) The unsold-estimate workflow starts automatically. | Sync estimates from Housecall Pro, Jobber or ServiceTitan instead of adding a second estimate tool (ROADMAP #10). | Should. |
| J6 | Documents and contracts with e-signature: templates with dynamic fields, several signers in a set order, a signature certificate (IP address and timestamps), payments inside the contract, and workflow triggers when a document is sent, viewed or signed ([documents and contracts](https://help.gohighlevel.com/support/solutions/articles/155000000594-how-to-use-documents-contracts-), [multiple signers](https://help.gohighlevel.com/support/solutions/articles/155000008358-how-to-add-multiple-signers-for-documents-and-contracts)). | Not planned. | 1) Send an engagement letter or a roofing contract for e-signature from a deal.<br>2) Once signed, the deal moves to "Retained" or "Sold". | Connect an e-signature provider, or Clio for law firms, instead of building one. | Should: the law-firm pack has a fee-agreement stage. |
| J7 | Accounting sync with QuickBooks and Xero ([QuickBooks](https://help.gohighlevel.com/support/solutions/articles/48001153903-setting-up-quickbooks-integration), [Xero](https://help.gohighlevel.com/support/solutions/articles/155000006078-xero-integration-with-highlevel)). | Not planned. ROADMAP #10 lists field service, POS, payroll and access control, but not accounting. | 1) Paid invoices sync to QuickBooks. | (none) | Later. |

## K. Reputation and reviews

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| K1 | Review requests by SMS or email, sent by hand or by workflow. They link to Google Business Profile or a custom review URL, with statuses Queued, Sent, Delivered and Failed ([review requests](https://help.gohighlevel.com/support/solutions/articles/48001222668-how-to-send-review-requests)). | Planned #5. | 1) A completed job or won deal sends a request after a set delay.<br>2) Each contact is asked at most once every N days.<br>3) Each request's status is visible. | Requests follow FTC rules (`hvac.md` compliance note). | Must: in the Starter offer for every niche. |
| K2 | Review dashboard and website review widget ([reputation](https://help.gohighlevel.com/support/solutions/48000449583), [widget](https://help.gohighlevel.com/support/solutions/articles/48001222766-reputation-management-customizing-displaying-the-review-widget)). Whether reviews from several platforms are combined in one dashboard is **unverified** (only third-party descriptions say so). | Planned #5 (not specified). | 1) A new Google review appears within an hour, with its rating and text.<br>2) The owner is alerted about low ratings.<br>3) Embed a widget showing recent 4 and 5 star reviews. | (none) | Should. |
| K3 | "Reviews AI" agents draft or automatically post replies, set by sentiment, tone and language. Using them needs a specific permission ([Reviews AI](https://help.gohighlevel.com/support/solutions/articles/155000005156)). | Planned #5 (not specified). | 1) A draft reply is ready for every new review.<br>2) Replies post automatically only for 4 and 5 star reviews, if enabled; negative reviews need approval. | Negative reviews need human approval by default. | Should. |
| K4 | Video testimonials, GBP optimization, a GBP post scheduler, business listings and competitor analysis ([reputation](https://help.gohighlevel.com/support/solutions/48000449583)). | Not planned. | (none) | (none) | Later. |

## L. Reporting and attribution

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| L1 | Custom dashboards, unlimited on every plan. Widgets cover contacts, appointments, opportunities, calls and revenue, as scorecards, time series, bar, donut and table charts. Dashboards can be private or shared by role, sent as scheduled email reports (including to people who are not users), and cloned to other sub-accounts ([custom dashboards](https://help.gohighlevel.com/support/solutions/articles/155000001531-how-to-create-a-custom-dashboard), [dashboards](https://help.gohighlevel.com/support/solutions/folders/48000679140)). | Planned #6. | 1) An owner dashboard with leads, bookings, won value, speed to lead and missed calls recovered.<br>2) Every number links to the list it counts.<br>3) A report arrives by email every month. | Every month it shows "time given back" and "money recovered and saved", calculated from the business's own data (ROADMAP mission). | Must. |
| L2 | Attribution: first and latest touchpoint, with UTM source, medium, campaign, content, keyword and ad IDs, on contact and opportunity widgets ([attribution](https://help.gohighlevel.com/support/solutions/articles/155000002549-how-to-add-attribution-and-utm-parameters-as-filters-on-custom-widgets)). | Planned #6. | 1) Forms, bookings and calls record UTM parameters and the source.<br>2) Revenue by source, by first and by latest touch.<br>3) Cost per signed case or job, once ad spend is entered. | Attribution goes all the way to revenue won, not just to leads. | Should. |
| L3 | "Dashboard Summary AI" writes a plain-language summary of trends and risks. It is billed through the AI Employee plan ([Dashboard Summary AI](https://help.gohighlevel.com/support/solutions/articles/155000006814-dashboard-summary-ai)). | Planned #6. The design reserves a slot for the assistant's brief. | 1) The brief names the records it read and links to them. | Included in the fee, not billed per use, and always states its sources (Design §6). | Should. |
| L4 | Reporting per user and per agent, included only in the Agency Pro plan ([pricing](https://www.gohighlevel.com/pricing)). | Planned #6 (not specified). | 1) Response time, calls handled and deals won, per user. | Included in every plan. | Should. |

## M. Memberships and courses

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| M1 | Course and membership sites: products, categories, lessons and offers. Buying grants access automatically ([course offer](https://help.gohighlevel.com/support/solutions/articles/155000000213), [memberships](https://help.gohighlevel.com/support/solutions/155000000006)). | Not planned. In ROADMAP #9, "memberships" means recurring plans such as HVAC maintenance, not courses. | (none) | (none) | Later. |
| M2 | Communities: groups, channels and leaderboards ([communities](https://help.gohighlevel.com/support/solutions/folders/155000000024)). | Not planned. | (none) | (none) | Later. |
| M3 | Client portal for sharing documents with contacts ([client portal documents](https://help.gohighlevel.com/support/solutions/articles/155000005199)). | Not planned. | (none) | (none) | Later. |

## N. AI Employee (Voice AI, Conversation AI, Content AI)

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| N1 | Voice AI agents for inbound and outbound calls, with working hours and after-hours handling. During a call they book appointments, transfer to people, update contact fields and start workflows; afterwards they can send an SMS or email. Calls are logged. Requires LC Phone or Twilio ([Voice AI](https://help.gohighlevel.com/support/solutions/articles/155000003911-overview-of-voice-ai-agents)). The AI Employee add-on costs $50 or $97/month per sub-account ([pricing](https://www.gohighlevel.com/pricing)), and usage is metered beyond the included amount **[3P]** (GHL research §6). | Planned #3. | 1) Answers every call, day and night, and books into the calendar.<br>2) Transfers emergencies to the on-call number.<br>3) Writes a summary, the fields it collected and a next task to the contact.<br>4) Never gives legal advice, and says it is an AI where the law requires. | Pack scripts and guardrails (Reg Z, ABA Rule 7.3). Usage is included or capped, which answers the main GHL cost complaint (GHL research §7). | Must. |
| N2 | Conversation AI with three modes: off, suggestive (drafts a reply for a person to send) and auto-pilot (replies by itself). It works on several channels, learns from knowledge bases, documents, URLs and FAQs, and can book, cancel and reschedule ([Conversation AI](https://help.gohighlevel.com/support/solutions/articles/155000001335-conversation-ai-bot-explained), [auto-pilot](https://help.gohighlevel.com/support/solutions/articles/155000008094-auto-pilot-mode-in-conversation-ai-for-efficient-communication)). | Planned #3. | 1) Suggestive mode puts a draft in the reply box.<br>2) Auto mode replies within 1 minute and hands over to a person on set keywords or when unsure.<br>3) Every AI message is marked as AI in the thread. | Same as N1. | Must. |
| N3 | Content AI. Image generation in the Social Planner costs $0.06 per image, with no free credits ([changelog](https://ideas.gohighlevel.com/changelog/power-of-content-ai-with-image)). Pricing for text generation is **unverified** (third-party only). | Planned #5 (the AI campaign builder; not specified). | 1) Draft SMS, email or social copy from a short brief, checked against the pack's compliance flags. | Included in the fee, with compliance checks on the copy. | Later. |
| N4 | "Ask AI" assistant in the mobile app: drafts content, creates and edits contacts, and runs supported actions ([mobile app v4](https://help.gohighlevel.com/support/solutions/articles/155000006707-the-revamped-mobile-app-experience-mobile-v4-0-0)). | Not planned. The design reserves a read-only assistant brief; no sub-project covers an assistant that takes actions. | 1) Asking "Who hasn't been called back today?" returns a linked list. | Answers name the records they come from. | Later. |

## O. Snapshots (industry setup)

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| O1 | Snapshots copy one sub-account's setup (workflows, funnels, forms, calendars, dashboards, custom fields, pipelines, templates, AI agents) to others. Contacts, conversations and integrations are not copied. Snapshots can be shared by link ([snapshots](https://help.gohighlevel.com/support/solutions/articles/48000982511-snapshots-overview); GHL research §3). | Done (partial). Industry packs (6 base packs and 4 overlays) create pipelines, stages, fields, tags and segments in one transaction, and are versioned. Workflows, forms and calendars join the packs in #4, #7 and #8. | 1) A new client with the HVAC pack is ready in under 2 minutes (Spec success criterion 1).<br>2) A pack's contents can be viewed, read-only, under Packs.<br>3) A client's own edits never change the pack. | First-party, maintained, versioned packs with compliance flags. GHL relies on static snapshots of varying quality, often from third parties (GHL research §6). | Must. |
| O2 | Snapshot updates: refresh a snapshot, then push the chosen changes to the sub-accounts linked to it ([snapshots](https://help.gohighlevel.com/support/solutions/articles/48000982511-snapshots-overview)). | Done (partial). The `apply_pack` database function adds only missing items when re-applied (Spec §6), but no screen calls it yet. | 1) The agency sees which clients run an older pack version.<br>2) An upgrade adds new items, never deletes or renames the client's own items, and shows the differences first. | Upgrades only ever add, and preview their changes first. | Should. |

## P. Agency view and sub-accounts

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| P1 | Agency view: a list of sub-accounts, switching between them, and creating new ones ([agency view](https://help.gohighlevel.com/support/solutions/155000000148), [what a sub-account is](https://help.gohighlevel.com/support/solutions/articles/155000007979-what-is-an-agency-sub-account-in-highlevel-)). The API identifies each sub-account by a `locationId` (GHL research §1–2). | Done. A client list, a "new client" form with a pack, and a workspace per client. Each client can have several locations. A searchable client switcher is in the design (1c). | 1) Agency staff see every client, with its pack and status.<br>2) One click switches client, and the current client is always visible.<br>3) One client can have several locations. | A business with several locations is one client with several locations, not several separate accounts. | Must. |
| P2 | Onboarding checklists ("launchpads") for the agency and for each sub-account ([agency launchpad](https://help.gohighlevel.com/support/solutions/articles/155000005494-agency-launchpad), [sub-account launchpad](https://help.gohighlevel.com/support/solutions/articles/155000005436-subaccount-launchpad)). | Planned in 1b. | 1) A checklist per client: pack, contacts, phone, A2P, calendar and GHL connection. | The checklist comes from the pack. | Should. |
| P3 | Agency dashboard with a summary, SaaS monthly recurring revenue and rebilling figures ([agency dashboard](https://help.gohighlevel.com/support/solutions/articles/155000007327-agency-dashboard-overview-summary-saas-and-reselling-metrics)). | Not planned. | 1) A health view across clients: sync errors, overdue tasks, missed calls and last activity. | Shows client health instead of reseller revenue. | Later. |

## Q. Users, roles and permissions

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| Q1 | Agency users with roles and permissions ([agency roles](https://help.gohighlevel.com/support/solutions/articles/155000002543-how-to-manage-agency-user-roles-and-permissions-in-highlevel)). Every plan includes unlimited users ([pricing](https://www.gohighlevel.com/pricing)). | Done (partial). `agency_members` has the roles owner, admin and staff, and deleting a client needs owner or admin. Two-factor login (TOTP) is required for every team login. Every member sees every client, and there is no screen to invite people or set roles. | 1) The owner invites a team member and chooses a role.<br>2) Staff can be limited to the clients assigned to them.<br>3) Only admins and owners can export or delete.<br>4) Two-factor login is enforced. | Two-factor login is mandatory (Spec §4). | Must. |
| Q2 | Sub-account users are either Admin or User. Permissions cover 25+ modules. "Only Assigned Data" limits a user to their own contacts, deals, appointments and tasks. Permissions can be copied from another user ([sub-account roles](https://help.gohighlevel.com/support/solutions/articles/155000002544-sub-account-user-roles-permissions-and-assigned-data)). | Not planned. The spec says client logins come later (an additive `client_members` table), but no sub-project schedules them. | 1) Roles for the client's owner, office staff and technicians or attorneys.<br>2) A technician sees only their assigned jobs.<br>3) The database enforces every permission (row-level security), not just the UI. | Role templates per job instead of two roles plus 25+ switches. | Should: needed once clients log in. |
| Q3 | Audit logs at agency and sub-account level: who, what and when, with before and after values. They can be filtered and exported to CSV, and are kept for 60 days, then deleted ([audit logs](https://help.gohighlevel.com/support/solutions/articles/155000006667-audit-logs)). | Not planned. Activities record stage changes and imports only. | 1) Every create, update and delete on contacts, deals and settings, and every export, is recorded with who did it and the before and after values.<br>2) Filter by user, area and date, and export. | Keep audit history for at least a year instead of 60 days. | Should. |

## R. Mobile app

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| R1 | Mobile app (HighLevel or LeadConnector) covering conversations, calls (including incoming calls for several locations), contacts, opportunities, calendar, tasks due, notifications, invoices, the social planner, a business-card scanner and "Ask AI" ([mobile app](https://help.gohighlevel.com/support/solutions/folders/155000001378), [v4](https://help.gohighlevel.com/support/solutions/articles/155000006707-the-revamped-mobile-app-experience-mobile-v4-0-0)). | Not planned. Design §9 has only a responsive web layout. | 1) On a phone, the owner can read and answer messages, call, and see today's jobs and the pipeline.<br>2) A push notification arrives for each new lead and missed call. | A competitor calls GHL's mobile app weak **[3P]** (GHL research §7). Start with a responsive web app that can be installed on the phone. | Should. |
| R2 | White-label mobile app: $497/month add-on, included in Enterprise ([pricing](https://www.gohighlevel.com/pricing), [white-label app](https://help.gohighlevel.com/support/solutions/folders/48000666028)). | Not planned. | (none) | (none) | Later. |

## S. Integrations, API and webhooks

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| S1 | Public REST API using OAuth 2.0 or Private Integration Tokens. It covers contacts, conversations, calendars, opportunities and payments, and is versioned ([developer docs](https://marketplace.gohighlevel.com/docs/)). Limits: 100 requests per 10 seconds and 200,000 per day (GHL research §1). | Planned #4. | 1) API keys per client, with scopes.<br>2) Create, read, update and delete contacts, deals and tasks.<br>3) Documented and versioned, with at least 12 months' notice before anything is retired. | A stable, documented API. GHL users complain about docs lagging behind releases and about the v1 API being retired (GHL research §4 and §7). | Should. |
| S2 | Webhooks with 50+ events, signed and retried on failure ([developer docs](https://marketplace.gohighlevel.com/docs/); GHL research §4). | Planned #4. | 1) Subscribe to contact, deal and task events.<br>2) Payloads are signed, retried with backoff, and logged. | Complete payloads. GHL research §4 lists payload bugs in GHL's webhooks. | Should. |
| S3 | Zapier integration ([Zapier](https://help.gohighlevel.com/support/solutions/folders/48000666021)). | Planned #4. | 1) A new contact or deal triggers a Zap, and a Zap can create a contact. | (none) | Should. |
| S4 | App marketplace. Developers can add their own workflow triggers and actions, which are charged per run ([marketplace modules](https://marketplace.gohighlevel.com/docs/marketplace-modules/WorkflowActionsAndTriggers/index.html), [marketplace](https://help.gohighlevel.com/support/solutions/155000000049)). | Not planned. | (none) | No per-run fees. | Later. |
| S5 | Lead sources: Facebook, TikTok, LinkedIn and Google lead forms as triggers; the Facebook Conversion API; Google Ads and Analytics actions ([trigger list](https://help.gohighlevel.com/support/solutions/articles/155000002292-a-list-of-workflow-triggers), [action list](https://help.gohighlevel.com/support/solutions/articles/155000002294)). | Planned #4 (the integrations hub; not specified). | 1) A Facebook or Google lead-form entry becomes a contact and a deal within 1 minute.<br>2) The source is recorded for attribution. | (none) | Should: roofing and HVAC ads. |
| S6 | MCP connectors ([MCP connectors](https://help.gohighlevel.com/support/solutions/articles/155000008709-new-mcp-connectors), title only). An official MCP endpoint is reported **[3P]** (GHL research §1). | Not planned. | (none) | (none) | Later. |

## T. White label and SaaS mode

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| T1 | White-label domain for the web app: a CNAME subdomain, the agency's logo and legal links ([white-label domain](https://help.gohighlevel.com/support/solutions/articles/48000982207-white-label-the-desktop-app)). | Not planned. Trifecta is already the agency's own brand. | (none) | (none) | Later. |
| T2 | SaaS mode: sub-accounts sold as Stripe subscriptions, with plans, feature limits and contact and user limits. Phone, email and AI usage are re-billed to clients with a markup. Requires Agency Pro ($497/month) ([SaaS mode](https://help.gohighlevel.com/support/solutions/articles/48001177740-activate-saas-mode-request-payment-and-configure-phone-rebilling), [pricing](https://www.gohighlevel.com/pricing)). | Not planned. The business model is one flat monthly fee for a done-for-you service. | (none) | A flat fee instead of metered re-billing (see "Where copying GHL would be a mistake"). | Later. |

## U. Marketing

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| U1 | Email marketing: a bulk email builder (quick compose, smart builder or templates), scheduling and drip sending, with opens, clicks, bounces and spam reports ([bulk email](https://help.gohighlevel.com/support/solutions/articles/155000006551-new-ui-for-email-creation-via-bulk-action-in-contacts), [email statistics](https://help.gohighlevel.com/support/solutions/articles/48001215386)). | Planned #5. | 1) Send to a segment; unsubscribed or revoked contacts are skipped and counted.<br>2) Every email has a CAN-SPAM footer with the postal address and a working unsubscribe link.<br>3) Opens, clicks and bounces per campaign. | CAN-SPAM compliance is built in (Compliance research). | Should. |
| U2 | Bulk SMS campaigns with drip sending and scheduling ([bulk actions](https://help.gohighlevel.com/support/solutions/articles/48001167703-bulk-actions-for-contacts-smartlists)). | Planned #5. | 1) Only contacts with SMS marketing consent receive it.<br>2) Quiet hours are enforced.<br>3) STOP replies are honored. | Consent and quiet hours are enforced by default (Compliance research §3). | Should: database reactivation is a paid offer. |
| U3 | Social planner: scheduled posts to Facebook, Instagram, GBP, LinkedIn, TikTok and Pinterest, recurring posts and RSS ([social planner](https://help.gohighlevel.com/support/solutions/folders/48000684282)). | Not planned. | (none) | (none) | Later. |
| U4 | Ad Manager (a help folder exists: [ad manager](https://help.gohighlevel.com/support/solutions/folders/155000000587)). What it does is **unverified**. | Not planned. | (none) | (none) | Later. |

## V. Custom objects

| # | GHL capability (source) | Trifecta status | "Works like GHL": acceptance criteria | "Better than GHL" angle | Priority |
|---|---|---|---|---|---|
| V1 | Custom objects: up to 10 per location on every plan, with 300,000 records each. They can be linked to other records with labels and used in workflows, forms, smart lists, dashboards and the API. They cannot be used in conversations, calendars or payments ([custom objects](https://help.gohighlevel.com/support/solutions/articles/155000006631)). | Planned #4. | 1) Define "Equipment" (HVAC) or "Matter" (law) with its own fields.<br>2) Link records to contacts and deals.<br>3) Filter on them and use them to start workflows. | Objects defined in packs (HVAC equipment; roofing property and insurance claim). | Should. |

---

## Core-CRM parity gaps (candidates to add before launch)

These are things a GHL user expects on day one in contacts and opportunities that the current core CRM does not have. They are ordered by importance. None of them appears in `docs/superpowers/plans/2026-10-07-core-crm.md`. All follow the existing rules: server actions validate input with zod, every query filters by `client_id`, row-level security does the access checks, and no personal data goes in URLs.

### 1. Segment (smart list) builder and a usable contacts list

**Scope.** Add a filter builder to Contacts that writes the existing `segments.filter`. Extend `segmentFilterSchema` beyond AND-only to OR groups, each containing AND conditions. Add these fields to filter on:
- owner and location
- company
- latest consent status per channel and purpose
- has an open opportunity in a given pipeline or stage
- opportunity status
- date of last activity

Also add a column chooser, sorting and a page-size choice. Staff can save, rename and delete their own segments; pack segments stay. Filtering stays on the server (`contacts_in_segment`).

**Acceptance criteria**
- In the UI, build "tag is Maintenance member AND last activity older than 300 days", see the count, and save it. Reopening it shows the same contacts.
- An OR group returns the union of its conditions.
- The list sorts by name and by date created.
- Filtering by "SMS marketing consent: revoked" works.
- An invalid filter shows a plain-language error.
- A database test proves a segment for client A never returns a contact of client B.

### 2. Opportunity filters, search and saved views

**Scope**
- A filter bar on both the board and the list, covering:
  - owner (including "me")
  - status and stage
  - value range
  - date created and date closed
  - the contact's tags
  - custom fields
- Search by deal name or contact name.
- Filters live in the URL. They are IDs and words, not personal data.
- Saving a view reuses the segments pattern for opportunities.
- Remove the silent cap of the 500 newest deals: page the list, and load each board column with "load more".
- Add a count and a total value to every stage column (Design §6, the stage rail).

**Acceptance criteria**
- Filter the board to "my open deals over $5,000 created this month". The column counts and totals reflect the filter.
- Opening a bookmarked URL reproduces the same view.
- A pipeline with 2,000 deals is fully reachable, with no silent truncation.
- A saved view reopens with the same filters.

### 3. Bulk actions on contacts

**Scope**
- A checkbox column and a "select all N matching" option.
- Actions: add tag, remove tag, set owner, set location, delete, and export (gap 4).
  - Delete needs owner or admin and a typed confirmation.
- Selections over 500 rows run as a background job, like `sync_jobs`, with a progress display.
- Each run writes one summary activity and appears in a bulk-action log.
- Bulk messaging waits for #5.

**Acceptance criteria**
- Tag 3 selected rows: all 3 contacts get the tag, and the log shows the run.
- "Select all 2,400 matching", then set the owner: the log shows 2,400 updated and 0 failed.
- A staff user cannot bulk-delete.
- A failed row is reported with the reason, and the other rows still complete.

### 4. CSV export of contacts and opportunities

**Scope**
- Export the current filter, segment or selection with chosen columns:
  - custom fields as separate columns
  - tags in one column
  - latest consent status per channel
- Large exports run in the background, and the file is reached through a short-lived signed link.
- Only owners and admins can export, and every export is logged with who, when and how many rows.
- Cells that start with `=`, `+`, `-` or `@` are escaped, so spreadsheet formulas cannot run (CSV injection).

**Acceptance criteria**
- Exporting a 10,000-contact segment returns 10,000 rows with their custom-field values.
- Commas, quotes, line breaks and accented characters survive a round trip through the existing CSV import.
- A staff user is refused.
- The export is logged.
- The download link expires.

### 5. Global search (Ctrl K)

**Scope.** A command palette in the top bar searches contacts (by name, email or phone in any format), opportunities (by name) and tasks (by title) in the current client. Agency staff can switch to all clients. Search goes through a server action, matching how the contacts page keeps search text out of URLs. It starts at 2 characters, waits briefly while the user types, and row-level security applies.

**Acceptance criteria**
- Ctrl K opens search on every app page.
- Searching "312-555-0142" finds a contact stored as +13125550142.
- Results appear in under 1 second with 10,000 contacts.
- Arrow keys and Enter work.
- No result comes from a client the user cannot access (database test).

### 6. Asking for a lost reason

**Scope.** Moving a deal to a lost stage, by dragging, by menu or in bulk, opens a prompt for the pack's existing `lost_reason` dropdown, with an optional note. Each pipeline can make the reason required. The reason is saved in `custom.lost_reason` and in the stage-change activity, shown on the lost card, and available as a filter (gap 2). The GHL export maps it to GHL's lost-reason field, which its API supports (GHL research §2).

**Acceptance criteria**
- Dragging a deal to Lost opens the prompt. Cancelling leaves the deal in its old stage.
- When the reason is required, the move cannot complete without one.
- The reason appears on the card and in the timeline.
- The list can be filtered by lost reason.

### 7. Bulk opportunity actions and moving between pipelines

**Scope**
- Selection on both the list and the board, with these actions:
  - move to a stage
  - move to another pipeline and stage
  - set the owner
- Extend `move_opportunity` so it accepts a stage from another pipeline of the same client. It then updates `pipeline_id` and `stage_id` together, sets status and close date from the new stage's kind, and writes the stage-change activity.
- The existing composite foreign keys still reject stages that belong to another client.

**Acceptance criteria**
- Moving 20 deals from the "Service" pipeline to "Install" keeps their contact, value and custom fields, and logs an activity for each.
- A stage that belongs to another client is rejected by the database.
- "Select all matching" works across pages.

### 8. Finding and merging duplicate contacts

**Scope**
- A "Possible duplicates" view groups contacts that match on either:
  - the same normalized email
  - the same E.164 phone and the same last name, so families sharing a phone (Spec §5) are not flagged
- Merging 2 to 10 contacts:
  - pick the record to keep, and choose each conflicting field
  - tags are combined
  - opportunities, tasks, activities and consents move to the kept record; all consent rows are kept, and the newest decides
  - `sync_map` is updated so the next GHL export does not re-create the merged record
- Mapping rule for `sync_map`: it is unique on `(client_id, record_type, local_id)`. When both contacts are mapped to GHL, decide which GHL ID is kept. This needs the owner's decision.
- Save a snapshot of the merged contacts so a merge can be undone for 30 days. Only owners and admins can merge.

**Acceptance criteria**
- Two contacts with the same email appear in the duplicates view.
- After a merge, every child record points to the kept contact, and the timeline shows the merge.
- The next GHL export creates no new contact.
- Undo within 30 days restores both records.
- Staff are refused.

### 9. Team roles, client assignment and audit log

**Scope**
- A Team screen where the owner invites people by email and sets their role (owner, admin or staff).
- An optional table of assigned clients per member; `private.has_client_access` then limits staff to those clients.
- Export, bulk delete, merge and settings changes are limited to owners and admins.
- An `audit_log` table records settings changes, exports, deletes and merges with before and after values, and keeps them for at least a year.
- New members must set up two-factor login the first time they sign in.

**Acceptance criteria**
- A database test shows that staff assigned to client A cannot read client B.
- A staff export is refused.
- Every export, delete and merge appears in the audit log with who did it and when.
- An invited member cannot reach any client until two-factor login is set up.

### 10. Trash and restore for deleted contacts

**Scope.** Deleting moves a contact to the trash (a `deleted_at` column). Trashed contacts are hidden from lists, segments, search, exports and GHL sync, and a cron job purges them after 30 days. A separate "erase now" action, for owners and admins only, keeps today's hard delete for privacy requests and logs it. This changes the spec's choice of hard delete only, so it needs the owner's approval. Every query and row-level security policy must exclude trashed rows.

**Acceptance criteria**
- A deleted contact can be restored within 30 days with its tasks, activities and consents intact.
- After 30 days it is purged.
- "Erase now" removes it immediately, and the audit log records it.
- A trashed contact is never exported to GHL.

### 11. CSV import of opportunities

**Scope.** Extend the CSV import so it can create opportunities:
- each row links to a contact (matched by email, then phone)
- pipeline and stage are matched by name
- value, owner and custom fields are imported
- an optional external-ID column lets a re-run update rows instead of duplicating them

**Acceptance criteria**
- Importing 500 deals creates 500 opportunities.
- Rows with an unknown stage name are reported with their row number.
- Running the same file again with external IDs creates no duplicates.

---

## Where copying GHL would be a mistake

1. **Fees that grow with usage.**
   - What GHL charges:
     - "Premium" workflow steps cost $0.01 each after 100 free for the account's lifetime, or come in $10/$25/$50 monthly tiers, per sub-account ([Workflows Pro](https://help.gohighlevel.com/support/solutions/articles/155000003971)).
     - Marketplace workflow actions are charged per run ([marketplace](https://marketplace.gohighlevel.com/docs/marketplace-modules/WorkflowActionsAndTriggers/index.html)).
     - The AI Employee costs $50 or $97/month per sub-account ([pricing](https://www.gohighlevel.com/pricing)), with metered use beyond that **[3P]**.
     - Call transcription costs $0.024/min ([transcription](https://help.gohighlevel.com/support/solutions/articles/155000002841-how-to-enable-call-transcriptions-for-recorded-calls)) and AI images cost $0.06 each ([changelog](https://ideas.gohighlevel.com/changelog/power-of-content-ai-with-image)).
     - Phone, email and AI usage is re-billed with a markup ([SaaS mode](https://help.gohighlevel.com/support/solutions/articles/48001177740-activate-saas-mode-request-payment-and-configure-phone-rebilling)).
   - Agencies report that usage adds 30–50% to the bill, and one ran about 30% over budget **[3P]** (GHL research §6–7).
   - **Better:** one flat monthly fee per location that includes normal messaging, AI and automation use. Usage caps and alerts are visible in the app, and there is never a charge per workflow step. This matches the ROADMAP business model.
2. **Breadth over depth.**
   - GHL lists 89 workflow triggers and 71 actions, each in 14 categories ([triggers](https://help.gohighlevel.com/support/solutions/articles/155000002292-a-list-of-workflow-triggers), [actions](https://help.gohighlevel.com/support/solutions/articles/155000002294)). It adds courses, communities, affiliates, e-commerce, a social planner and ads on top.
   - Third-party estimates say it takes 1–3 weeks to feel natural and 60–90 days to feel confident **[3P]** (GHL research §7).
   - **Better:** the industry pack decides which modules and blocks are shown. Ship fewer building blocks that are finished, and hide what a trade never uses.
3. **Core features left in beta.** Global search is a Labs toggle ([Global Search V2](https://help.gohighlevel.com/support/solutions/articles/155000008323-global-search-v2)), and lost reasons first shipped through Labs ([changelog](https://ideas.gohighlevel.com/changelog/the-lost-reason-field-is-now-available-in-opportunity-custom-fields-settings)). **Better:** a feature is either fully released or not shipped. Agencies should not have to manage beta switches for each account.
4. **Static snapshots as the industry layer.** Snapshots do not update by themselves, must be refreshed by hand, and third-party ones vary in quality (GHL research §3 and §6). **Better:** versioned packs whose upgrades only add, with a preview (O2).
5. **Two roles plus many switches.** Sub-account users are only Admin or User, with 25+ module toggles ([roles](https://help.gohighlevel.com/support/solutions/articles/155000002544-sub-account-user-roles-permissions-and-assigned-data)). **Better:** role templates per job (owner, office manager, dispatcher or intake, technician or attorney), with safe defaults that the database enforces.
6. **Safety nets that cannot be undone or do not last.**
   - What GHL does:
     - Merges are permanent ([merge](https://help.gohighlevel.com/support/solutions/articles/48001202210-how-to-manage-and-merge-duplicate-contacts)).
     - Audit logs are deleted after 60 days ([audit logs](https://help.gohighlevel.com/support/solutions/articles/155000006667-audit-logs)).
     - Exports include only visible columns, cut notes to 255 characters, and are admin-only ([export](https://help.gohighlevel.com/support/solutions/articles/48001238482-contacts-export-as-csv-upgrade)).
     - There is no native conversation export ([idea](https://ideas.gohighlevel.com/conversations/p/conversation-history)).
   - **Better:**
     - merges that can be undone
     - audit history kept for at least a year
     - a complete export, conversations included
7. **Building every vertical tool inside the CRM.** GHL builds its own estimates, invoices, IVR menus, stores and courses. **Better:** connect to the field-service software or Clio for estimates, jobs and matters (ROADMAP #10), and let the AI receptionist replace IVR menus (E4). Build only what these niches lack.
8. **Reseller machinery.** White-label domains, SaaS mode, re-billing markups and a white-label mobile app (T1, T2, R2) serve agencies that resell software. Trifecta is a done-for-you service under its own brand. **Better:** skip this machinery and keep one flat fee per client.

---

## Unverified or open

- Whether GHL boards show a total value per stage column (B2).
- Whether GHL can make a lost reason required (B7). The lost-reason changelog pages for automations and dashboard filters were confirmed by title only.
- Details of the AI website builder (I3) and whether review monitoring combines several platforms (K2). Only third-party sources describe them.
- Voice AI and Conversation AI per-minute and per-message rates, and Content AI text pricing. These come from third parties via GHL research §6 and were not confirmed on official pages.
- The details of Reserve with Google (F6), Ad Manager (U4) and MCP connectors (S6). I saw only article or folder titles.
- What plan the white-label domain requires (T1). The help article does not say. A third party says Agency Pro.
- The SaaS mode article (T2) still uses the old plan names "Freelancer $297" and "Pro $497". The pricing page uses "Unlimited" and "Agency Pro".
- That GHL's mobile app and Instagram DM handling are weak (D1, R1) is a competitor's claim (Inflowave).
- One help-center page returned 404: `155000005502` (conditional logic in the survey builder). It was replaced by the Conditional Logic v2 article.
- On the Trifecta side, I did not check in code whether renaming or deleting a tag updates contacts that already carry it (A3), or whether deleting a stage that still holds deals is blocked or asks where to move them (B1). Nothing was run: per instructions, no tests, servers or Supabase commands.
