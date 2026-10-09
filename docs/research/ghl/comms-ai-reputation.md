# GoHighLevel deep dive: conversations, phone system, AI agents, reputation (2026)

Checked 2026-10-08 (web fetches and searches). Facts marked "seen in app" come from Renan's own sub-account, viewed read-only on 2026-10-09 and written up in `docs/research/agency-ops/ghl-seen-in-app.md`. Nothing here needed a login. Nothing in `src/` was changed.

Purpose: Trifecta's CRM must work "exactly like GHL or better" for HVAC, plumbing, roofing and law firms. This file extends `docs/product/GHL-PARITY.md` (rows D, E, K, N) and `docs/research/agency-ops/automation-engine.md`. It does not repeat facts those files already hold unless a number changed (see "Corrections to GHL-PARITY").

## How to read the tags

| Tag | Meaning |
|---|---|
| **V** | Official page (help.gohighlevel.com, gohighlevel.com, ideas.gohighlevel.com) fetched on 2026-10-08. The fetch tool returns a digest of the page, not raw text, so wording is paraphrased and a number I could not see is marked "not stated". |
| **S** | Search-result excerpt only. The page was not fetched, or the fetch was blocked. Lower confidence. |
| **3P** | Third-party page. Used only where GHL is silent. Many 3P pages are agency marketing or competitor blogs. |
| **seen in app** | First-hand, Renan's sub-account, 2026-10-09. Menu names and screens only. |
| **D** | Derived by me (arithmetic or inference), not a vendor statement. |
| **repo** | An internal Trifecta document. |
| **unverified** | Could not be checked. |

Blocks met and not bypassed: the Reviews AI help article (`.../articles/155000005156`) redirected to a login page on three attempts, so Reviews AI settings rest on S and 3P. Three URLs returned 404 (voicemail-drop article `155000006808`, the ideas post slug for "search inside contact conversations", the ideas board slug `/reputation`). The Sept 2026 weekly-radar page I tried returned unrelated content.

Votes on the ideas board are as read on 2026-10-08 and change daily.

---

## Summary: what matters for the four niches

1. **Inbox.** GHL's inbox is a four-panel layout with My Inbox, Team Inbox and Internal Chat [V]. Its gaps are search inside message text (125-vote request), two-way IMAP/SMTP email sync (92 votes), group texting (17 votes) and conversation export (none native) [V].
2. **Texting is gated by a ramp.** A new sub-account starts at 500 SMS per 24 hours and must send the full limit to unlock the next of 8 levels, with a 24-hour send block after each step. Missed-call text-back and one-to-one messages count toward the cap [V]. A reactivation campaign for an HVAC base is slow in week one.
3. **Phone routing is a fixed priority list**, ring-more is capped at 6 users, one call lasts at most 2 hours, and there is no call queue or ring group (74 and 12 votes) [V].
4. **Voice AI is a metered stack.** Engine $0.045/min plus text-to-speech $0.015 to $0.170/min plus tokens plus telephony [V]. The two top owner requests are more natural voices (310 votes) and recognising returning callers (290 votes) [V].
5. **Conversation AI is well instrumented**: Response Info shows the prompt, intent and up to 3 knowledge sources behind each reply; handover, follow-up and message-cap controls exist [V]. Trifecta must match that transparency.
6. **Agents are moving to "describe it" builders** (Managed Agents, formerly Super Agents), billed by tokens and capped at 100 or 1,000 runs per month on the bundles [V]. Agent Studio has no export or import between sub-accounts [V].
7. **Reputation is thin where owners care most.** The review-request improvement thread has 546 votes and has been open since 2019; "track who left a review" has 193 votes [V]. Reviews AI replies do not show in the Conversations tab (6 votes) [V].
8. **Review gating is a compliance trap.** GHL-adjacent guides teach a pre-review satisfaction gate [3P]. Google bans selectively soliciting positive reviews, and the FTC says it could violate the FTC Act [V].
9. **AI pricing changed again** (Content AI image $0.063, words $0.0945 per 1,000, Reviews AI $0.01 per reply) [V]. Flat-fee AI remains Trifecta's clearest price advantage.
10. **GBP chat no longer exists.** Google ended it on 2024-07-31 [V]. Do not promise a "Google Business messages" channel.

---

## Corrections to GHL-PARITY

| Row | GHL-PARITY said | Now |
|---|---|---|
| N1 | Voice AI usage "metered beyond the included amount **[3P]**" | Official: Growth includes 100 AI-agent minutes per month, Unlimited is fair use; engine $0.045/min, TTS $0.015 to $0.170/min [V, AI pricing page]. |
| N3 | Image generation $0.06 each | Now $0.063 per image and $0.0945 per 1,000 words on pay-per-use; unlimited (fair use) on both bundles [V]. Text pricing is no longer unverified. |
| K3 | Reviews AI permission | Reviews AI is $0.01 per AI-assisted reply on pay-per-use [V]. Official setup article is login-gated. |
| D1 | Google Business messages in the unified inbox | GBP chat ended 2024-07-31 [V]; GHL pages still list GBP as a channel filter [V]. What remains is unverified. |
| E1 | A2P fees "carry fees" | Sole proprietor $22.50 one time plus up to $2.10/month; low volume $22.50 plus $1.50 to $10.50/month; high volume $64.00 plus $10.50/month [V]. |

---

# 1. Conversations

## 1.1 Unified inbox, views, shortcuts

- **Does:** one place for every thread with a contact. Four collapsible panels: inbox switcher, chat list, message history, right-hand contact panel [V].
- **Operate:** pick a tab. **My Inbox** = conversations assigned to you or followed by you. **Team Inbox** = every conversation (needs full data access). **Internal Chat** = team-only chat. Click a thread, choose a channel in the composer, send [V].
- **Settings and options:** sort newest or oldest activity; timeline filter inside a thread (All, Conversations, Activities, message types); search; live unread counter on every tab; a "New" divider marks the first unread message (from messages dated 2026-04-23 on); archive removes a thread from Recents but keeps history and a new message re-surfaces it [V]. Views: Unread, Recent, All, Starred [S].
- **Shortcuts:** Ctrl/Cmd+K global search, Ctrl/Cmd+Enter send, Ctrl/Cmd+Shift+E full-screen composer, "?" lists shortcuts, not customisable [V].
- **Limits:** My Inbox versus Team Inbox depends on "Assigned Data Only" permission [V].
- **Price:** included with every account [V].
- **Weak spots:** Search inside message text is a 125-vote request ("Search inside Contact Conversations") and "Search Past Conversations for Specific Text" has 50 votes, In Progress [V]. A "Conversations chat box" idea has 0 votes. Third-party reports of mismatched previews and wrong threads loading [3P].
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/155000006610-getting-started-with-the-conversations-tab · [V] https://www.gohighlevel.com/post/unified-conversations · [V] https://ideas.gohighlevel.com/conversations · [V] https://ideas.gohighlevel.com/ · [S] https://consultevo.com/gohighlevel-conversation-glitch-fix/ [3P]

## 1.2 Channels

| Channel | What GHL does | Settings, limits, price | Weak spots | Source |
|---|---|---|---|---|
| **SMS** | Text in the thread. Over 160 characters, or any media, changes billing and format. A STOP reply sets SMS DND. | $0.00747 per segment plus carrier fees $0.0035 to $0.0100 per message (LC Phone). Needs A2P 10DLC registration. Daily ramp, see 2.1. | Delivery can show "sent" while a carrier filters the message (automation-engine A2 #14). Alphanumeric sender ID is an 83-vote request. | [V] https://help.gohighlevel.com/support/solutions/articles/48001223556-phone-system-pricing-billing-guide · [V] https://ideas.gohighlevel.com/lcphonesystem |
| **MMS** | A message with media becomes MMS and loses the 160-character limit. | Outbound $0.0220 per segment, inbound $0.0165 to $0.0200. Keep media under 500 KB for broad delivery. Carrier limits: 10DLC long code AT&T 1.0 MB, T-Mobile 1.5 MB, Verizon 1.0 MB; toll-free 0.6 MB on all three; short code up to 5 MB. Oversized files are sent as a Media Library link. JPEG, PNG, GIF are safe; MP3, MP4, PDF "may be handled differently". | Android shows media inline, iPhone may split it from the text. | [V] https://help.gohighlevel.com/support/solutions/articles/48001208913-what-is-the-file-size-limit-of-an-attachment-to-an-sms-or-an-email- · [V] https://help.gohighlevel.com/support/solutions/articles/48001205243-using-media-in-sms-campaign-how-will-it-look-on-receiver-s-device- |
| **Email** | Send and receive in the thread. Providers: LC Email, custom SMTP, Gmail and Outlook sync, custom conversation providers. CC and BCC in the new composer. | $0.675 per 1,000 emails; validation $2.50 per 1,000. Attachments up to 20 MB, then a link. Dedicated sending IP $59/month. | CC/BCC works only in the Labs "New Message Composer"; the thread shows under the To contact only; reply-all only; recipients cannot be removed once added. 2-way IMAP/POP3/SMTP sync: 92 votes; reply-to address: 68 votes (Upcoming); exclude domains from Gmail/Outlook sync: 44 votes (Planned). | [V] https://help.gohighlevel.com/support/solutions/articles/155000001156-highlevel-pricing-guide · [V] https://help.gohighlevel.com/support/solutions/articles/155000000444-how-to-cc-carbon-copy-and-bcc-blind-carbon-copy-for-email-composer · [V] https://www.gohighlevel.com/pricing · [V] https://ideas.gohighlevel.com/conversations |
| **Calls and voicemail** | Calls and voicemails land in the thread with a player. Recorded calls have a "View Transcript" link. | See section 2. | Transcribe and summarise calls is a 63-vote idea marked In Progress, so summaries are not native to every call yet. | [V] https://help.gohighlevel.com/support/solutions/articles/155000002841-how-to-enable-call-transcriptions-for-recorded-calls · [V] https://ideas.gohighlevel.com/lcphonesystem |
| **Facebook Messenger and Instagram DM** | Settings > Integrations > Connect Facebook & Instagram, pick the Page (linked to the Instagram account), Sync Leads. First message creates or updates a contact by the account's duplicate-contact preferences. | Instagram must be a Business or Creator account [S]. Meta's 24-hour window limits automated replies; one-time-notification is not supported [S][3P]. | Connect more than one Facebook account: 115 votes, In Progress. Bring in Instagram username: 37 votes. Automatic message to new followers: 36 votes. Outbound IG message requests: 4 votes. | [V] https://help.gohighlevel.com/support/solutions/articles/155000005068 · [V] https://ideas.gohighlevel.com/fb-ig-messenger · [S] https://ideas.gohighlevel.com/fb-ig-messenger/p/add-otn-one-time-notification-support-for-messenger-and-instagram-dm-channels |
| **WhatsApp** | A 24-hour customer-service window opens when the customer messages; inside it, free-form replies; outside it, only approved templates. A workflow condition "Customer Service Window Check" branches on the window. Free entry point (click-to-WhatsApp ad) opens 72 hours. | Per-message pricing. US/Canada through 2026-09-30: marketing $0.0263, utility $0.0036. From 2026-10-01 the first 1,000 service messages per number per month are free and in-window utility is charged. Agency fee $10/month per sub-account, default markup 1.05x (settable 1x to 10x). Business-initiated calling not available in US or Canada. | The 5% processing fee is removed from 2026-10-01 [3P]. | [V] https://help.gohighlevel.com/support/solutions/articles/155000003235 · [V] https://help.gohighlevel.com/support/solutions/articles/155000001428-whatsapp-pricing-billing-and-rebilling-guide · [3P] https://netpartners.marketing/highlevel-updates-week-june-15-19-2026/ |
| **Google Business Profile chat** | Google ended GBP Chat: no new chats from 2024-07-15, feature removed 2024-07-31. | GHL still lists GBP in the channel filter and the unified-inbox page. What GHL still receives from GBP is **unverified**. A help article "Call Tracking and Missed Call Text Back Through Google Business Profile" exists (title only). | A channel that no longer exists upstream. | [V] https://help.gohighlevel.com/support/solutions/articles/155000002560-google-business-profile-chat-sunset-starting-jul-15-2024 · [V] https://help.gohighlevel.com/support/solutions/folders/48000449583 (title list) |
| **Live chat and web chat** | Sites > Chat Widget > New > type Live Chat. Install a code snippet in the site footer or the LeadConnector WordPress plugin (Shopify, Wix, Weebly, Squarespace, Duda also listed). Chats arrive in the inbox; assign manually or by workflow; "End Chat" closes. | Settings: intro message, agent avatar and bubble styling, inactivity fallback message, chat timeout message, inactive period before auto-close. If no agent replies in time the widget asks the visitor for contact details so staff can follow up by email or SMS. Other widget types: Facebook chat, Instagram chat [S], Conversation AI chat [V, via bot setup], Voice AI widget (Deploy tab) [V]. | UTM tracking in live chat 16 votes; page tracking 0; notify by email/SMS/Slack when a chat is submitted 22 votes (Upcoming); email the transcript 11 votes (Under Review); GDPR/privacy screen 1 vote; AI-to-live handover with notification 2 votes. Push-to-talk Voice AI widget: 308 votes, In Progress. | [V] https://help.gohighlevel.com/support/solutions/articles/155000001320-live-chat · [V] https://ideas.gohighlevel.com/chat-widget · [S] https://help.gohighlevel.com/support/solutions/articles/155000007164 |
| **Custom conversation providers** | Add a non-native provider to the inbox. | Settings > Conversation Providers [seen in app]; mobile support article exists (title) [V]. | Details not read. | [seen in app] · [V] https://help.gohighlevel.com/support/solutions/folders/155000001378 (title list) |
| **Group text** | Not supported. | Group MMS idea: 17 votes, Under Review. | A gap for crews and families. | [V] https://ideas.gohighlevel.com/lcphonesystem |

## 1.3 Internal comments and internal chat

- **Does:** comments are notes in the customer thread that the contact never sees. Internal Chat is a separate team chat.
- **Operate (comments):** open the thread, switch the channel to "Internal Comment", type, add @mentions, send. Quick filters find threads where you are mentioned [V].
- **Settings and limits:** comments cannot be edited or deleted after posting; no attachments; notification delivery follows each user's notification settings. Drafts of internal comments persist across channel switches and threads [V]. Internal Chat supports text, emoji, attachments and group chats; a subject can be added; once a user is added they cannot be removed; only sub-account users can join; agency admins can create chats [V].
- **Price:** free ("will not incur any cost") [V].
- **Weak spots:** no edit, no delete, no attachments on comments; no removal from group chats.
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/155000003877-conversations-how-to-add-internal-comments-mention-users · [V] https://help.gohighlevel.com/support/solutions/articles/155000004686-internal-chat-private-team-communication

## 1.4 Snippets, templates, drafts, scheduling, attachments

- **Snippets:** Conversations > Snippets. Two types, Text and Email. Folders, search by name or keyword, filter by type. Custom Values and Trigger Links work inside. Messages filled from a snippet stay editable before sending. Needs the permission "Conversations > View & manage conversation". No quantity limit documented [V]. Snippets also appear under Marketing in the sidebar [seen in app].
- **Drafts:** unsent text saves automatically and returns when you come back; the composer remembers the last channel. Retention time and cross-device sync are not stated [V].
- **Scheduled send:** a timer or arrow beside Send sets date, time and time zone for SMS, email and WhatsApp; editing a scheduled message is a separate request [S][V for the idea board titles]. Source: https://ideas.gohighlevel.com/conversations/p/ability-to-edit-scheduled-email-sms-in-conversations [S].
- **Email templates and review templates:** built in the drag-and-drop email builder [V, see 4.1].
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/155000003707-conversations-snippets · [V] https://help.gohighlevel.com/support/solutions/articles/155000003395-how-to-save-draft-messages-in-conversations

## 1.5 Manual actions (the call/SMS to-do queue)

- **Does:** a workflow creates a call or SMS task for a person. The task appears in Conversations > Manual Actions with a status ("Yet to Call", "Completed") and a "Let's Start" button.
- **Operate:** add a "Manual Call" or "Manual SMS" action to a workflow (trigger: tag, form, pipeline change, appointment). Choose "Assign To" a user, or round robin; if the chosen user lacks contact access the task falls back to the contact owner, then to Unassigned. After the call, log notes and a result [V].
- **Limits:** no expiry or due time is documented. The workflow advances only when the task is **deleted**; calling the contact another way does not advance it [V].
- **Power dialer:** this queue is GHL's "power dialer". Outcomes: No Answer, Busy, Voicemail, Completed, with a progress bar [V]. A 3P review calls it single-line, 60 to 80 calls a day [3P]. "Power Dialer Updates": 12 votes [V].
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/48000979920 · [V] https://help.gohighlevel.com/support/solutions/articles/155000003376 · [V] https://www.gohighlevel.com/post/did-you-know-theres-a-power-dialer-in-highlevel · [3P/S] https://aloware.com/blog/gohighlevel-power-dialer

## 1.6 Filters, search, bulk actions, star, read and unread

- **Filter builder (V):** Assigned (supports "Logged In User"), Follower, Mention, Last Message Direction (inbound/outbound), Last Outbound Message Type (manual or automated), Last Message Channel (SMS, Email, Calls, Voicemail, Live Chat, WhatsApp, Facebook, Instagram, GBP), Tag. Conditions: Is and Is Not; AND/OR inside a group and between groups.
- **Bulk actions (V):** Mark read, Mark unread, Star, Unstar, Delete (permanent). Bulk assign is not listed.
- **Starred tab, Unread/Recent/All views** [V, S].
- **Limits:** none stated.
- **Weak spots:** "Filter by phone number" in Conversations: 9 votes; "Allow users to filter inbox for contact reply": exists as an idea [S]; star/unstar from workflows is a request [S].
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/48001222121-overview-of-conversation-filters · [V] https://ideas.gohighlevel.com/lcphonesystem

## 1.7 Assignment, followers, SLA

- **Assign:** a workflow action "Assign to User" supports one user, **round robin**, equal split, or weighted split (for example 5:2), plus a toggle "Only apply to unassigned contacts". The page documents **contact** assignment and does not say it assigns conversations [V]. Conversation AI's human-handover action does assign a conversation to a chosen user [V].
- **SLA:** enable under Conversations > Settings > SLA. Four dashboard widgets: SLA met trend, SLA breached trend, average response time trend, SLA by user and channel. Filters: assigned user, channel, day/week/month. Maximum range 1 year. The fetched page does not say how the SLA target or working hours are set [V]. "Allow SLA to be calculated only during specific working hours": 0 votes [V].
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/155000003300-workflow-action-assign-to-user · [V] https://help.gohighlevel.com/support/solutions/articles/155000008084-sla-widgets-for-dashboards-reporting · [V] https://help.gohighlevel.com/support/solutions/articles/155000005615-conversation-ai-human-handover-action

## 1.8 Do Not Disturb and STOP in the inbox

- **Does:** DND per channel: Email, SMS, Calls, Facebook Messenger, Google My Business, WhatsApp. Replying "STOP" or "UNSUBSCRIBE" sets SMS DND; "START" or a similar opt-in lifts a temporary SMS DND. Permanent DND needs manual action or support. Inbound DND blocks calls and blocks inbound SMS at system level, **so charges still occur**. Payments (invoices), calendar notifications and system notifications bypass email DND. Every DND change records whether a workflow, a user or the contact made it [V].
- **Weak spots:** a contact who is on DND and later subscribes through a new form is not un-DND'd (5 votes, "needs to be fixed ASAP") [V].
- **Source:** [V] https://help.gohighlevel.com/support/solutions/articles/48001214849-how-to-use-do-not-disturb-dnd- · [V] https://ideas.gohighlevel.com/conversations

## 1.9 Mobile view and mobile app

- **Does:** the HighLevel and LeadConnector apps (and white-label apps) carry Conversations, calls, contacts, opportunities, calendar, notifications. Version 4 moved notifications to the top right with an unread indicator and added universal search across conversations, contacts and opportunities. Ask AI on mobile is limited to Agency Admins [V].
- **Calls on mobile:** receive calls from up to **10 locations** at once (mobile only, user must be a member of each, opt-in under Settings > Calls/Voice, no extra minute charge); switch to the right location mid-call. Inbound transfer: warm (stay on the line) or blind; after transferring you cannot rejoin. Outbound: in-app VoIP, or through the phone's native dialer by choosing HighLevel; local-presence caller ID applies [V].
- **Folder also lists:** spam tagging, DND on mobile, custom conversation providers, invoices, business-card scanner, social planner, unified contacts workspace [V title list].
- **Weak spots:** notification and badge-count sync problems, missing messages, feature parity behind web, slow loads [3P, anecdotal]. The mobile ideas board lists small items (custom menu links 13 votes, address autocomplete, bulk upload) [V]. Voice-note attach to Instagram DM: 11 votes [V].
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/155000006707-the-revamped-mobile-app-experience-mobile-v4-0-0 · [V] https://help.gohighlevel.com/en/support/solutions/articles/155000006710-multi-location-incoming-calls-on-the-mobile-app · [V] https://help.gohighlevel.com/support/solutions/articles/155000005438 · [V] https://help.gohighlevel.com/support/solutions/articles/155000005543 · [V] https://help.gohighlevel.com/support/solutions/folders/155000001378 · [3P] https://www.thestackinsiders.com/blog/gohighlevel-complaints-reddit · [V] https://ideas.gohighlevel.com/mobile-app

## 1.10 Conversation history export

- GHL has no native export. The request has 16 votes (Jan 2024). In March 2026 a staff-adjacent commenter pointed to a marketplace app that exports SMS, email, WhatsApp, Messenger, Instagram and GBP messages to CSV or JSON [V].
- Conversation AI action logs cannot be exported either (screenshots only) [V].
- **Source:** [V] https://ideas.gohighlevel.com/conversations/p/conversation-history · [V] https://help.gohighlevel.com/support/solutions/articles/155000005004-ai-action-logging-filtering-in-conversations

---

# 2. Phone system

## 2.1 Numbers, A2P, ramp, price table

- **Does:** LC Phone is HighLevel's own telephony, so SMS and calls work without a separate Twilio account. It includes sender-ID tools, opt-out management, DND logic from error thresholds, number pools, voicemail drops, webhooks, number ramp-up protection [V]. A Twilio connection is the alternative.
- **Operate:** Settings > Phone Numbers > buy a local or toll-free number; Settings > Phone System for voice and SMS settings. US/CA/PR numbers may need Persona identity verification on first purchase [V].
- **Price (LC Phone, US/Canada) [V]:**

| Item | Price |
|---|---|
| Local number | $1.15/month |
| Toll-free number | $2.15/month |
| SMS | $0.00747 per segment, plus carrier fee $0.0035 to $0.0100 per message |
| MMS out / in | $0.0220 / $0.0165 to $0.0200 per segment |
| Calls out / in (standard) / in (toll-free) | $0.0166 / $0.01165 / $0.0198 per minute |
| Recording / storage | $0.0025 per minute / $0.0005 per minute per month |
| Transcription | $0.024 per minute (needs recording on) |
| Voicemail drop | $0.0180 per minute |
| Conference | $0.0018 to $0.0040 per minute per participant |
| Number validation / spam test / name lookup | $0.005 / $0.005 / $0.01 |
| Answering machine detection | $0.0075 per call |
| Text-to-speech (Amazon Polly) | $0.00084 per 100 characters |
| A2P sole proprietor | $22.50 one time + up to $2.10/month |
| A2P low volume | $22.50 one time + $1.50 to $10.50/month |
| A2P high volume | $64.00 one time + $10.50/month |
| Rebill markup | 5% on A2P, carrier and verified caller ID fees when rebilling is on |

- **Derived (D):** an outbound SMS segment costs about $0.011 to $0.0175 all in. A 5-minute recorded and transcribed inbound call costs about $0.058 (inbound) + $0.0125 (recording) + $0.12 (transcription) = $0.19 before storage.
- **Ramp [V]:** 8 levels. Level 1 = 500 SMS per 24 hours; Level 8 = 5,000+ per day. To advance, send the full limit within 24 hours; outbound is then blocked for 24 hours as a safeguard, and the next level unlocks. SMS and MMS count; one-to-one messages and missed-call text-back count; WhatsApp is separate. The ramp starts at the first successful message. Inbound keeps working during a block. A 3P page dated 2024 lists 100 to 3,000+ per day; the official page (updated 2026-09-09) shows 500 to 5,000+, so the older table is out of date [3P, V]. The per-level table is an image, so levels 2 to 7 are **unverified**.
- **A2P opt-in rules [V]:** separate checkboxes for marketing and non-marketing; never pre-selected; consent optional even when phone is required; privacy policy and terms links, with "Text STOP" language; wording must match the registered campaign. About a third of self-submitted registrations are rejected the first time, usually for opt-in evidence or sample quality [3P, S].
- **Weak spots:** Twilio alphanumeric sender ID: 83 votes; messaging analytics: 5 votes, Planned; low answer rates because calls are flagged by carriers [3P].
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/48001223556-phone-system-pricing-billing-guide · [V] https://help.gohighlevel.com/support/solutions/articles/48001223546-what-is-the-highlevel-s-native-phone-system-lc-phone- · [V] https://help.gohighlevel.com/support/solutions/articles/155000005572-messaging-ramp-progress-card · [V] https://help.gohighlevel.com/support/solutions/articles/155000007237-how-to-get-your-phone-number-a2p-approved-in-2026 · [3P] https://ecosire.com/blog/gohighlevel-a2p-10dlc-compliance-guide · [3P/S] https://support.fgfunnels.com/article/1888-sms-ramp-up-model

## 2.2 Porting numbers in

- **Steps:** US numbers: in-app workflow that creates the Letter of Authorization, or a manual form. International: contact support. Documents: signed LOA, a bill not older than 90 days, PDFs under 4 MB, numbers in E.164, destination Location ID; wireless numbers need the account number and PIN; name and address must match the carrier record exactly, no PO boxes.
- **Time:** fewer than 50 numbers, 2 to 4 weeks; 50 or more, 6 to 8 weeks; carriers do not guarantee dates [V]. A search excerpt says a Twilio-to-LC transfer takes up to 3 business days and Canadian ports 4 to 6 weeks [S].
- **After the port:** register A2P (US local) or verify toll-free [V]. Fees are not stated.
- **Source:** [V] https://help.gohighlevel.com/support/solutions/articles/48001211919-porting-your-us-telephone-number-non-twilio-number-to-a-location · [S] https://help.gohighlevel.com/support/solutions/articles/155000006369-moving-phone-numbers-migration-guide

## 2.3 Call routing (inbound)

- **Does:** one fixed priority list decides who answers.
- **Operate:** Settings > Phone Numbers > three dots > Edit Configuration (Basic Details tab) [V].
- **Order (page 155000006881):** 1) workflow or IVR attached to the number; 2) user assigned to the number; 3) user assigned to the contact; 4) ring-all of several users; 5) forwarding number. The routing guide (155000007498) lists IVR/workflow, Voice AI direct answer, owner-based, team devices, forwarding, then backup, so the two pages differ on where Voice AI sits [V].
- **Settings:** "Calls Go To" (primary user); ring devices: web app, mobile app, personal phone number, VoIP deskphone; **Ring More Team Members: up to 6**; incoming-call timeout (about 20 seconds advised; under about 15 seconds leaves too little time, over about 20 lets carrier voicemail answer); backup after timeout = Voice AI or CRM voicemail; Call Connect (the recipient must confirm so a machine does not take the call); Whisper message; caller ID shown; "Prefer forwarding calls to" (contact owner or number owner); call recording with optional disclosure; private/anonymous callers handled in sub-account settings [V].
- **Limits:** a call is cut after **2 hours** [V]. Forwarding to an LC or Twilio number is blocked to avoid loops (number pools) [V].
- **Weak spots:** call queues with hold: 74 votes; ring groups: 12 votes; supervisor monitor/whisper: 22 votes; call transfer to other users during an incoming call is an idea [V][S]; the external forwarding number "is not guaranteed to ring first" [V].
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/155000007498-how-inbound-calls-work-a-complete-guide · [V] https://help.gohighlevel.com/support/solutions/articles/155000006881-phone-number-edit-configuration-incoming-calls-settings- · [V] https://ideas.gohighlevel.com/call-tracking

## 2.4 IVR

- **Does:** keypad phone menus built in a workflow. Trigger "Start IVR"; actions Gather Input on Call, Say/Play Message, Connect Call, Record Voicemail, End Call [V].
- **Settings:** gather timeout 5 to 30 seconds, max digits, match conditions plus a "None" branch; message: US English text-to-speech (male or female) or audio (WAV advised) with repeat loops; Connect Call: up to **10** numbers, timeout 1 to 600 seconds (default 10), optional recording and voicemail detection; Record Voicemail: 1 to 14,400 seconds, silence cutoff default 5 seconds, optional stop key [V].
- **Limits:** one IVR per number; **no blind or warm transfer inside an IVR**; voicemails go to the Conversations tab [V].
- **Weak spots:** IVR with number pools: 37 votes; IVR buttons that route to a Voice AI agent mid-call is a request [V][S].
- **Source:** [V] https://help.gohighlevel.com/support/solutions/articles/155000001200-interactive-voice-response-ivr-guide-triggers-actions · [V] https://ideas.gohighlevel.com/lcphonesystem

## 2.5 Recording, transcription, disclosure

- **Does:** record calls per number; optionally transcribe; read the transcript in the thread.
- **Operate:** Settings > Phone System > Voice > Call Recording & Transcription; turn on recording for the numbers; toggle "Enable Call Transcription" under Voice Intelligence [V].
- **Settings and limits:** transcription needs recording on, covers inbound and outbound, works only for calls recorded after you switch it on, no retroactive transcripts. Languages and retention are not stated [V]. Recording disclosure message can be switched on or off per number; the "message control" request (4 votes) was marked Complete on 2025-05-27, after an update broke turning the message off [V]. The Voice tab has six sub-tabs: Call Recording & Transcription, Voicemail & Missed Call TextBack, Call Scripts, Custom Dispositions, VoIP Deskphone (SIP), Other Settings [S].
- **Price:** recording $0.0025/min, storage $0.0005/min/month, transcription $0.024/min [V].
- **Weak spots:** no legal guidance in the doc; state law is the owner's problem. The repo's compliance doc §4 lists the all-party-consent states [repo].
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/155000002841-how-to-enable-call-transcriptions-for-recorded-calls · [V] https://ideas.gohighlevel.com/lcphonesystem/p/call-recording-message-control · [S] https://help.gohighlevel.com/support/solutions/articles/155000006881

## 2.6 Voicemail, voicemail drops, missed-call text-back

- **Voicemail:** Settings > Phone System > Voice > Voicemail & Missed Call Text Back. Upload a custom greeting (mp3 or wav). User voicemail and a company voicemail exist [S]. A Voicemail tab on the dialer lists, plays and transcribes voicemails (Oct 2025) [S]. Voicemail notification per number was a request [S].
- **Missed-call text-back (MCTB):** tick the box, write the message (custom values such as the contact name work only if the caller is a known contact), send a test, save. Sender fallback order: the called number if SMS-capable; numbers used with that contact before; the default outbound number; other location numbers. Call timeout (typically 10 to 20 s) sets how long it rings before the text. Respects DND. Needs one verified SMS-capable number. **Every missed call triggers a text, even repeats**; the doc's workaround is a workflow with a wait or a call-count filter [V]. MCTB messages count toward the daily ramp cap [V].
- **Ringless voicemail / voicemail drop:** a workflow action "Voicemail" delivers a prerecorded MP3 or WAV (64 kbps) to the contact's voicemail. Needs LC Phone or Twilio, a valid number and **consent for prerecorded or automated calls**; not for cold outreach. Delivery is not guaranteed; sending limits grow with account history. Price $0.0180/min. How it works: two quick calls, the first held to keep the line busy [V, S].
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/48001239140 · [V] https://help.gohighlevel.com/support/solutions/articles/48000981430-ringless-voicemail-and-voicemail-drops-in-highlevel-setup-guide · [S] https://ideas.gohighlevel.com/changelog/voicemail-tab-on-the-dialer · [S] https://consultevo.com/gohighlevel-voicemail-setup-guide/

## 2.7 Number pools and call tracking

- **Does:** a group of tracking numbers that all forward to one business line. The website shows each visitor a number chosen by source, so each call is attributed.
- **Operate:** Settings > Phone Numbers > Add Number Pool > "Visitors Activity" > name it > pool size (**minimum 4 numbers**, more for high volume) > forwarding number and swap number > choose numbers (local matching the forwarding area code, toll-free, or any area code) > whisper message and recording > copy the snippet into the Body Tracking code (site-wide) or Footer Tracking (page-specific) [V].
- **How it matches:** cookies and URL parameters such as `gclid`; add `?keyword={keyword}` to Google Ads URLs to capture the search keyword. Attribution shows the keyword and the landing page [V].
- **Limits:** the forwarding number cannot be an LC or Twilio number; the number in the page and in `tel:` links must match exactly; one pool per Voice AI agent. Management: move numbers between pools, remove, delete (not recoverable), audit-logged; tracking pools are usually 4 to 8 numbers [V].
- **Price:** each pool number is billed like a standard number [V].
- **Weak spots:** IVR with pools: 37 votes [V]. Third parties sell CallRail integrations [3P].
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/48000981393-how-to-set-up-call-tracking-number-pool- · [V] https://help.gohighlevel.com/support/solutions/articles/155000005490-enhanced-number-pool-management-for-visitor-activity-tracking

## 2.8 Dialers, dispositions, local presence, deskphones

- **Web and mobile dialer:** click-to-call from conversations and contacts; call controls: speaker, mute, hold, keypad, transfer; notes, tasks, scheduling during the call [V]. Local presence dialing picks the caller ID by ZIP, then area code, overlay, nearest number, region, then account default; supported in US, Canada, UK, Australia; up to 50 numbers can be reserved from automatic choice; repeat calls to a contact reuse the same number [V]. Cost not stated.
- **Custom dispositions:** Settings > Phone System > Voice > Call Dispositions; up to **10**; one per call; they fire the Call Details workflow trigger (message, task, opportunity, tag, re-queue); renaming is safe, deletion needs workflow updates; web and mobile [V].
- **SIP deskphones:** register any SIP hard phone to the sub-account; needs SIP over UDP/TCP/TLS, ports 5060/5061 and UDP 10000 to 20000; agency admins and sub-account admins provision [S].
- **Weak spots:** mandatory disposition before the next call: 5 votes; disposition widget: 20 votes; "Call Duration" workflow condition: 345 votes, Planned; caller ID "last number used": 12 votes; full call-center dialer with live monitoring: 5 votes [V].
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/155000003371-local-presence-dialing-with-the-highlevel-phone-system · [V] https://help.gohighlevel.com/support/solutions/articles/155000007191-custom-dispositions-for-voice-calls · [V] https://help.gohighlevel.com/support/solutions/articles/155000005543 · [S] https://help.gohighlevel.com/support/solutions/articles/155000005487-physical-voip-deskphones-sip- · [V] https://ideas.gohighlevel.com/call-tracking

## 2.9 Call reporting

- **Does:** Reporting > Call Reporting (also "Call report" and "Agent report" in the sidebar [seen in app]). Incoming and outgoing sections; filter by all numbers or one number; donut of answered, missed, busy; first-time callers; average and total duration; Top Call Sources; deals won per source; top agents; CSV export with chosen columns; multi-recording for IVR calls [V].
- **Limits and price:** requires the Agency Pro plan ($497/month) per the help page; the pricing page lists "User/Agent Reporting" under Agency Pro [V]. Retention not stated.
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/155000002705-call-reporting · [V] https://www.gohighlevel.com/pricing

---

# 3. AI agents

## 3.0 The product map and what it costs

**Sidebar, as seen in app:** AI Agents > Getting Started · Agent Studio · Voice AI · Conversation AI · Knowledge Base · Agent Templates · Content AI · Agent Logs. The Marketplace also has an "AI Agents" filter [seen in app]. The Getting Started page shows unsourced sales figures; do not reuse them [seen in app].

| Product | What it is | Billing |
|---|---|---|
| Conversation AI | Customer-facing chatbot on SMS, email, social, web chat | Tokens (pay-per-use) or bundle |
| Voice AI | Phone agent, inbound and outbound | Per minute plus tokens plus telephony |
| Agent Studio: Managed Agents (formerly Super Agents) and Flow Agents | Builds agents that act on CRM events | Tokens only; not in any bundle |
| Knowledge Base | Shared sources for agents | Included on all plans |
| Content AI | Text and image generation | $0.063/image, $0.0945/1,000 words, or bundle |
| Reviews AI | Replies to reviews | $0.01 per AI-assisted reply, or bundle |
| Workflow AI | Workflow steps (Decision Maker, Intent Detection, Summarize, Translate) | $0.01 per execution |
| Ask AI | In-app copilot | Included (Growth), 3x (Unlimited), tokens (pay-per-use) |
| Email AI, Funnel AI | Drafting helpers | Included on all plans |
| Dashboard Summary AI | Plain-language dashboard summary | Billed per AI Employee pricing |

**Plans [V]:** Pay-per-use (tokens only, no monthly fee); **AI Employee Growth $50 per location per month**; **AI Employee Unlimited $97 per location per month** (fair use). Growth includes 1,000 Conversation AI responses, 100 combined Voice AI minutes, 100 Managed Agent runs; Unlimited includes unlimited Conversation AI and Voice AI (fair use) and 1,000 Managed Agent runs. Conversation AI Prompt Optimizer: 100 messages per day on all plans. Token rates per 1M tokens: GPT-5 $1.25 in / $10.00 out; GPT-5 Mini $0.25 / $2.00; GPT-4.1 $2.00 / $8.00; GPT-4.1 Mini $0.40 / $1.60; external models $0.05 to $3.00. Reselling AI Employee needs the $497 plan [V]. The July 2026 release lets agencies resell the $50 tier [3P].
**Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/155000006652-ai-product-pricing-update · [V] https://www.gohighlevel.com/pricing · [V] https://help.gohighlevel.com/support/solutions/articles/155000001156-highlevel-pricing-guide · [3P] https://netpartners.marketing/gohighlevel-july-2026-releases-super-agents-unified-client-portal-and-ai-employee-reselling-tiers/

## 3.1 Conversation AI

- **Does:** an always-on bot that answers inbound messages, qualifies leads, collects contact details and books, cancels or reschedules appointments. Channels: SMS, Email, Facebook, Instagram, WhatsApp, Chat Widget/SMS chat, Live Chat [V].
- **Operate:** AI Agents > Conversation AI > + Create Bot. Three ways: **Guided Form** (General Q&A or Appointment Booking; pick a Brand Voice; Bot Settings; Bot Goals; save), **Prompt Based** (template General Q&A, Appointment Booking, Marketplace or blank; model GPT-4.1 or a GPT-5 variant; Personality, Goal/Intent, Additional Information, Custom Values; real-time test panel), **Flow Based** (visual builder). Then set status: Off, Suggestive or Auto-Pilot [V].
- **Modes:** Off; **Suggestive** (drafts a reply for a person to send); **Auto-Pilot** (sends by itself). The Auto-Pilot article says the mode is on by default [V].
- **Primary and non-primary:** one primary bot handles general inbound messages; non-primary bots reply only when a workflow step calls them, and only on channels assigned to them [V].
- **Settings:**
  - Maximum bot messages per conversation **1 to 100** (default 100); human, workflow and inbound messages do not count; one limit for all channels. When reached the bot sleeps [V].
  - Minimum and maximum response delay in seconds (2 to 5 s advised for the minimum); fallback message; content filters; auto-escalation after the limit or on frustration [V].
  - Response Style: Concise (about 30 words), Balanced (about 80), Detailed (about 200); soft guidance, not a cap [V].
  - Wake: mark the conversation as Read, or use the workflow action "Update Conversation AI Bot and Status". Per-contact status Active, Inactive or Snooze (optional auto reactivation); STOP, message limit, manual agent message and handover each switch the bot off for that contact [V].
- **Actions:** Appointment Booking, Trigger Workflow, Contact Info (will not overwrite existing field values), Human Handover, Stop Bot, Auto Follow-up, Transfer Bot [V].
  - **Human Handover:** triggers Human Requested, Lack of Information, Failed Resolution (max 2 retries); assigns a user, sends a closing message, pauses the bot for a set time, creates a task due in 24 hours, tags `human_handover`; **max 6 handover actions per bot** [V].
  - **Auto Follow-up:** 3 scenarios (stopped responding, marked busy, asked for follow-up), up to **5 follow-ups each**; AI or manual text; working hours in business or contact time zone; can switch channel (live chat to SMS; social to SMS after 24 hours); stops when the contact is disqualified, uninterested, opts out, is angry, or ends the chat [V].
  - **Booking:** one bot calendar for new bookings; cancel and reschedule work across calendars (Labs, cannot be turned off once enabled) [V].
- **Training:** Knowledge Base sources: Web Crawler (exact URL, all URLs under a path, whole domain; auto-refresh daily, weekly or monthly), FAQ, Rich Text, File Upload, Tables, Google Drive (manual re-sync). No size or count limits stated. Prompt word limit exists; raising it is a 1-vote request [V].
- **Transparency and guardrails:** **Response Info** per AI message shows the AI response, the prompt, the intent and up to three knowledge sources, and lets you edit the sources (future replies only). AI action logs in the thread: "Workflow triggered by Bot", "Contact field updated", "Bot Stopped", with an AI Employee label; filter "AI Action Logs"; no export. Bookings are tagged source "Conversations AI". Four permissions: View & Manage Agents, View & Manage Goals, View Goals, View & Manage Training; plus "View Conversation AI Dashboard" [V].
- **Dashboard (V and seen in app):** unique contacts, total messages, average messages per contact, total actions, appointment links shared, workflows triggered, bookings, cancellations, reschedules, transfers, handovers, time saved; filters date, channel, agent; per-conversation summary and transcript. In the app each figure is compared to last month [seen in app].
- **Email:** a 3-step wizard (sender and CC/BCC and wait time; plain text or HTML with an AI placeholder; review). Only a primary bot in Auto-Pilot answers email on its own; the Conversation AI workflow action does not support email; CC/BCC replies can be delayed up to 12 hours; language detection [V].
- **Also:** answer images and audio (titles); public API (title); multi-bot channel management in Labs [V titles][3P].
- **Price:** see 3.0. Raising the message limit from 25 to 100 "can increase costs" [V].
- **Weak spots:** MCP servers for the bot: 14 votes; "Conversation AI Context" (read the contact record and history) 4 votes, Planned; pause when a native Instagram or Facebook reply is detected 4 votes, In Progress; direct webhook 5 votes; let AI send files 9 votes; suggestive mode for email 1 vote [V]. Reported: invents prices and details, offers the default calendar link, mishandles back-to-back inbound messages [3P]. One guide advises 50 reviewed conversations in Suggestive mode before Auto [3P].
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/155000001335-conversation-ai-bot-explained · [V] https://help.gohighlevel.com/support/solutions/articles/155000004401-how-to-set-up-a-conversation-ai-bot · [V] https://help.gohighlevel.com/support/solutions/articles/155000004415-conversation-ai-advanced-settings-overview · [V] https://help.gohighlevel.com/support/solutions/articles/155000008094-auto-pilot-mode-in-conversation-ai-for-efficient-communication · [V] https://help.gohighlevel.com/support/solutions/articles/155000007421-configure-response-settings-in-conversation-ai · [V] https://help.gohighlevel.com/support/solutions/articles/155000004414-conversation-ai-primary-vs-non-primary-bots · [V] https://help.gohighlevel.com/support/solutions/articles/155000004096-bot-status-for-individual-contacts · [V] https://help.gohighlevel.com/support/solutions/articles/155000005615-conversation-ai-human-handover-action · [V] https://help.gohighlevel.com/support/solutions/articles/155000005500-conversation-ai-auto-follow-up-action · [V] https://help.gohighlevel.com/support/solutions/articles/155000004417-bot-goals-overview-conversation-ai · [V] https://help.gohighlevel.com/support/solutions/articles/155000008470-training-your-conversation-ai-bot · [V] https://help.gohighlevel.com/support/solutions/articles/155000003706-response-info-for-your-ai-message · [V] https://help.gohighlevel.com/support/solutions/articles/155000005004-ai-action-logging-filtering-in-conversations · [V] https://help.gohighlevel.com/support/solutions/articles/155000006054-managing-granular-permissions-for-conversation-ai-agents · [V] https://help.gohighlevel.com/support/solutions/articles/155000005427-conversation-ai-agents-dashboard · [V] https://help.gohighlevel.com/support/solutions/articles/155000007621-conversation-ai-email-channel-support · [V] https://help.gohighlevel.com/support/solutions/articles/155000005503-cancellation-and-rescheduling-of-appointments-in-form-based-bots · [V] https://help.gohighlevel.com/support/solutions/articles/155000006515-conversation-ai-flow-builder · [V] https://ideas.gohighlevel.com/conversation-ai · [V] https://ideas.gohighlevel.com/ai-employee · [3P] https://autogencrm.com/gohighlevel-ai-review/ · [3P] https://ecosire.com/blog/gohighlevel-ai-conversational-bot

## 3.2 Voice AI

- **Does:** AI phone agents that answer calls 24/7, qualify leads, book appointments, transfer to people, update the contact and start workflows; they also make outbound calls. Works only on LC Phone or Twilio numbers [V].
- **Operate:** AI Agents > Voice AI > Agent List > + Create Agent: Browse Marketplace (prebuilt), Create Custom Agent, or Flow Based Builder. Set name, voice, model, language, time zone, prompt, welcome message (inbound and outbound), who speaks first, pause before speaking; connect a Knowledge Base; add actions; test; deploy. In the app the builder starts with "describe your business, we'll build the right agents", suggested tasks (book, qualify, route after-hours, answer service questions, support), industry templates and a talk-to-test button [V, seen in app].
- **Actions:** during the call: Call Transfer, Trigger Workflow, Send SMS, Book Appointment, Custom Action (beta, webhook), Agent Transfer. After the call: Update Contact Fields, notifications, workflow, call summary, contact notes. Limits: **15 during-call actions per agent**, only **one** appointment-booking action, **25** post-call field updates (needs Labs setting "Separate During and Post Call Actions") [V].
- **Booking:** single calendar (days offered, slots per day, hours between slots) or multiple calendars (the AI picks one by intent). The Services calendar is **not** supported; "Voice AI does not support Service Calendar V2" appears as an urgent board post [V].
- **Advanced settings:** call duration limit, idle reminder (**1 to 20 seconds, default 8**; the call ends after 15 seconds of silence following the reminder), silence handling, response speed, interruption sensitivity, response style, speech recognition keywords and pronunciation, voice speed and volume, translation of transcripts [V]. June 2026 added "User Speaks First" (silence threshold 0.2 to 19.8 s) and Dynamic Response Speed, and call-log export at 50 rows per export [3P].
- **Deploy:** assign a number or a Number Pool; **Direct Answer** (the agent always answers if call forwarding is off) or **Backup** (after the ring timeout); Working Hours = All Hours or Custom Schedule per day (can cross midnight), after-hours = custom message, redirect or "unavailable"; hours do not update by themselves. If the caller reaches the carrier's voicemail first, HighLevel marks the call complete and the agent never answers, so set the ring timeout to 0 to 3 seconds [V].
- **Guardrails:** AI Disclosure and a verbal opt-out for outbound (S2S agents) [V]; outbound calling needs an agency Labs switch and ID verification [3P]; **Smart Call Ending and Spam Protection** (Labs): during-call and after-call spam analysis, a threshold of spam flags within 24 hours that triggers inbound DND, an email alert, a customisable hang-up prompt [V]; **Agent Transfer** hands a live call to up to 3 other agents, no loops, root agent keeps working hours, max call time and backup [V]. Call Transfer to a human does not run in a web-call test [V].
- **Testing and logs:** web call (no number) or phone call; call logs with transcripts, recordings, summaries; dashboard of call volume and outcomes [V]. In the app: Voice AI, Conversation AI and Agent Logs are separate screens [seen in app].
- **Price [V]:** engine $0.045/min; TTS $0.015/min (OpenAI/Cartesia), $0.035/min (ElevenLabs V2.5), $0.170/min (ElevenLabs V3); plus LLM tokens; plus LC Phone ($0.01165/min inbound, $0.0166/min outbound). Bundles: 100 minutes (Growth) or fair use (Unlimited). **D:** $0.060 to $0.215 per minute before tokens; $0.07165 to $0.22665 per inbound minute with telephony.
- **Weak spots (ideas board, V):** Improve realism 310 votes (Under Review; merged with "no emotion"); push-to-talk widget 308 (In Progress); **recognise returning callers 290** (Under Review; workaround is contact-field variables in the prompt); AI voice cloning 170 (Under Review); send call summary and recording after the call 138 (Upcoming); block spam callers 132 (Under Review); transfer to another Voice AI bot without a phone number 113 (Upcoming); make the outbound "I'm an AI assistant" disclaimer optional 59 (Under Review); book on the new Service calendar 32; warm transfer with a private whisper and accept or decline (1 vote, Aug 2026): today the human is connected immediately [V]. Billing runs four meters at once and confuses owners [3P].
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/155000003911-overview-of-voice-ai-agents · [V] https://help.gohighlevel.com/support/solutions/articles/155000004107-creating-voice-ai-agents · [V] https://ideas.gohighlevel.com/changelog/separate-during-and-post-call-actions-in-voice-ai · [V] https://help.gohighlevel.com/support/solutions/articles/155000005293 · [V] https://help.gohighlevel.com/support/solutions/articles/155000005207-how-to-keep-callers-engaged-with-the-voice-ai-idle-reminder-timer · [V] https://help.gohighlevel.com/support/solutions/articles/155000003431-voice-ai-how-to-configure-inbound-call-flow · [V] https://help.gohighlevel.com/support/solutions/articles/155000004139-how-to-set-working-hours-for-voice-ai-agents · [V] https://help.gohighlevel.com/support/solutions/articles/155000007796-voice-ai-agent-transfer · [V] https://help.gohighlevel.com/support/solutions/articles/155000008622-how-to-use-smart-call-ending-spam-protection-in-voice-ai · [V] https://ideas.gohighlevel.com/voice-ai · [V] https://ideas.gohighlevel.com/voice-ai/p/voice-ai-caller-recognition-request · [V] https://ideas.gohighlevel.com/voice-ai/p/improve-voice-ai-realism · [V] https://ideas.gohighlevel.com/voice-ai/p/ai-voice-agent-block-spam-callers · [V] https://ideas.gohighlevel.com/voice-ai/p/warm-transfer-with-private-whisper-accept-decline-before-connecting-caller · [3P] https://netpartners.marketing/gohighlevel-june-2026-releases-voice-ai-listens-first-python-workflows-and-super-agents.md · [3P] https://www.thestackinsiders.com/blog/gohighlevel-voice-ai-problems · [3P/S] https://growwstacks.com/blog/gohighlevel-outbound-voice-ai-compliance-guide

## 3.3 Agent Studio: Managed Agents and Flow Agents

- **Does:** a builder for agents that act on CRM events and take actions across HighLevel and connected apps. **Managed Agents** (formerly Super Agents) are created by describing the job in plain English; **Flow Agents** are built on a node canvas. Super Agents was in Labs in June 2026 [V, 3P].
- **Operate (Managed):** AI Agents > Agent Studio > Managed Agents tab > + Create Agent > describe the goal > review the generated summary and refine by chat > define triggers > optional media generation > test in the built-in panel > Publish [V].
- **Triggers:** Tag Changed, Form Submitted, Chat interface, Facebook Lead Form, Survey Submitted; schedules, appointments, contact and opportunity events are mentioned. July 2026: scheduled triggers and event triggers, MCP connectors (Make, Fathom, Calendly, Canva, OpenArt), AI audit logging, edit-by-request instead of regenerate [V, 3P]. In the app: prompt-based agents with knowledge, web search and integrations, run in chat or on triggers, organised in folders [seen in app].
- **Actions:** update fields and tags, trigger workflows, create tasks, notes and appointments, send email, generate images (10 aspect ratios, Low/Medium/High), audio, 8-second 16:9 video, web search with citations, call external APIs, use the Knowledge Base [V].
- **Guardrails:** written as instructions, for example "only suggest CRM changes for human approval" or "never apply discounts over 10%". There is **no native approval node**; the doc says approvals work by instruction [V]. Permissions follow agency and sub-account roles [V].
- **Flow Agents / canvas builder:** AI Agent node (prompt, tools: web search, Knowledge Base, GenAI, external APIs) and Sequential node (rules, API calls, validation, webhooks); conditional routing on edges (expressions or AI intent); global variables; Draft to Production with rollback; test panel runs the whole agent including LLM calls. Deployment target at the time: Ask AI, with widgets and API endpoints "forthcoming" [V]. "SuperAgents is now the recommended experience for all new agents"; Agent Studio stays for existing flow agents [S].
- **Limits:** **100 runs per month (Growth), 1,000 (Unlimited)**; Agent Studio itself is **never in a bundle** and bills tokens at API rates; **no export or import between sub-accounts**; agents cannot call other agents directly [V].
- **Weak spots:** audit logging and human approval "not comprehensively documented" [V]; Conversation AI flow-builder snapshot (13 votes, Planned) [V].
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/155000007609-agent-studio-multi-agent-system-builder · [V] https://help.gohighlevel.com/support/solutions/articles/155000007931-how-to-setup-and-use-super-agents-in-agent-studio · [V] https://help.gohighlevel.com/support/solutions/articles/155000008362-managed-agents-conversation-ai-ask-ai-what-s-the-difference- · [S] https://help.gohighlevel.com/support/solutions/articles/155000006058-overview-of-agent-studio · [3P] https://netpartners.marketing/gohighlevel-july-2026-releases-super-agents-unified-client-portal-and-ai-employee-reselling-tiers/

## 3.4 Knowledge Base, Agent Templates, Agent Logs (seen in app)

- **Knowledge Base [seen in app]:** several knowledge bases per business (a quota is shown; 15 in this account), "AI search across your knowledge base", and a **"KB gaps" count per knowledge base**: questions the agent could not answer. [V] for sources and crawling modes: see 3.1. Auto-refresh daily, weekly, monthly [V]. Ask AI can create and attach a knowledge base from a prompt [S]. "Allow bot training to be per bot or shared": 7 votes, Planned [V].
- **Agent Templates [seen in app]:** a marketplace of agents filterable by category, use case, business niche, pricing, actions; first-party and third-party; examples include HVAC service booking, home-services lead qualifier, legal assistant, dental booking. The sidebar also has an "AI Agents" filter in the App Marketplace [seen in app]. Conversation AI bot snapshots exist (title) [V].
- **Agent Logs [seen in app]:** a menu entry; content not opened. Conversation AI also writes action logs in each thread [V].
- **Sources:** [seen in app] `docs/research/agency-ops/ghl-seen-in-app.md` · [V] https://help.gohighlevel.com/support/solutions/articles/155000008470-training-your-conversation-ai-bot · [S] https://help.gohighlevel.com/support/solutions/articles/155000007960-create-and-attach-knowledge-bases-with-ask-ai · [V] https://ideas.gohighlevel.com/ai-employee

## 3.5 Content AI

- **Does:** text and image generation in the places owners work: Social Planner, email builder, funnels, websites, blogs, conversations. Text options: tone, keywords, variations, fix grammar, longer or shorter, simplify, blog outlines; a default Brand Voice fills the tone [S, 3P]. Images: click an image placeholder > "Create Image Using AI" > prompt > number of variations > style (realistic photo, 3D model, digital art) in email templates, funnels, websites, Social Planner and the central Content AI dashboard [V].
- **In the app:** the Content AI screen shows words generated, cost and words per day, split by where the content was used (social planner, blog, funnel, website, email, conversation), for text and image [seen in app].
- **Price [V]:** pay-per-use **$0.063 per image and $0.0945 per 1,000 words**; unlimited (fair use) on Growth and Unlimited. Image-model and rate-limit details are not stated.
- **Weak spots:** none sourced beyond pricing movement (the earlier $0.06 per image became $0.063).
- **Sources:** [V] https://www.gohighlevel.com/post/ai-image-generation · [V] https://help.gohighlevel.com/support/solutions/articles/155000006652-ai-product-pricing-update · [S] https://ideas.gohighlevel.com/changelog/introducing-content-ai-generate-your-social-media-content-2x-faster · [seen in app]

## 3.6 Reviews AI

- **Does:** watches Google Business Profile and Facebook Page reviews, classifies sentiment, and drafts or posts a reply in the chosen tone. **Suggestive** = queued for approval; **Auto-Pilot** = posts without a person. Agents can be assigned by sentiment (Positive, Neutral, Negative); tone options such as Friendly, Professional, Empathetic; a short prompt; response length; star-rating thresholds; approval workflow [S, 3P].
- **Operate:** guided setup wizard (about five minutes): enable AI replies in Reputation settings, connect Google and Facebook, create an agent, set reply rules, test [3P]. The official article is login-gated. GHL-PARITY K3 records that using Reviews AI needs a specific permission [repo].
- **Price:** **$0.01 per AI-assisted reply** on pay-per-use; bundles include it [V].
- **Weak spots:** AI replies to a Google review do not appear in the Conversations tab (6 votes, In Progress) [V]. A 3P guide recommends Auto-Pilot for 4 to 5 stars and Suggestive for 1 to 3 stars; the mode is the owner's choice, not a platform default [3P].
- **Sources:** [S] https://help.gohighlevel.com/support/solutions/articles/155000005156 (blocked, login redirect) · [3P] https://getautomized.com/gohighlevel-reviews-ai/ · [3P] https://consultevo.com/gohighlevel-reviews-ai-getting-started/ · [V] https://ideas.gohighlevel.com/reputation-management

## 3.7 Workflow AI

- **Does:** AI steps inside workflows: Decision Maker (map text to one of your predefined paths), Intent Detection (POSITIVE, NEGATIVE or NONE), Summarize, Translate, AI Prompt (GPT), Conversation AI action (ask a question, wait for a reply with a timeout, branch) [repo: automation-engine.md G5, G16, G17, A1.7].
- **Price [V]:** premium AI actions $0.01 per execution; Workflow Pro bundles $10 to $50 per month; external models by tokens.
- **Also in the app:** a **Workflow AI builder** in Global Workflow Settings ("describe what you want to automate and AI generates the workflow") [seen in app]. Python custom code joined JavaScript in June 2026 with a 60-second limit [3P].
- **Weak spots:** no confidence score or reason is exposed (automation-engine A1.7) [repo].
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/155000006652-ai-product-pricing-update · [repo] `docs/research/agency-ops/automation-engine.md` · [seen in app]

## 3.8 Ask AI, Dashboard Summary AI, other

- **Ask AI:** a copilot in the sidebar and mobile that creates content and acts on the CRM: create, update, search and delete contacts; opportunities and pipelines; associations; custom objects; bulk SMS and email campaigns; image generation. Workflows and campaigns are read-only; it cannot build IVR or call routing or read automation logs. **Every write, update or delete shows a confirmation screen** [V]. Sub-account use needs pay-per-use or a bundle; mobile is limited to Agency Admins. Up to 10 parallel conversations (June 2026) [3P].
- **Dashboard Summary AI:** an agency admin turns on AI Employee for the sub-account, then clicks Summarize on any dashboard; follow-up questions work only on custom widgets [V].
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/155000005327-ask-ai-assistant · [V] https://help.gohighlevel.com/support/solutions/articles/155000006814-dashboard-summary-ai

## 3.9 Owner complaints about AI (summary)

| Complaint | Evidence | Source |
|---|---|---|
| Robotic voice, no emotion | 310 votes, Under Review | [V] ideas.gohighlevel.com/voice-ai/p/improve-voice-ai-realism |
| No caller recognition | 290 votes, Under Review | [V] ideas.gohighlevel.com/voice-ai/p/voice-ai-caller-recognition-request |
| Spam callers create contacts and burn credits | 132 votes | [V] ideas.gohighlevel.com/voice-ai/p/ai-voice-agent-block-spam-callers |
| No call summary or recording sent after the call | 138 votes | [V] ideas.gohighlevel.com/voice-ai |
| Forced "AI assistant" disclaimer on outbound hurts answers | 59 votes | [V] ideas.gohighlevel.com/voice-ai |
| Human is connected the moment they answer; no screening | 1 vote (Aug 2026) | [V] ideas.gohighlevel.com/voice-ai/p/warm-transfer-with-private-whisper-accept-decline-before-connecting-caller |
| Billing on several meters | anecdotal | [3P] thestackinsiders.com/blog/gohighlevel-voice-ai-problems |
| Hallucinated prices, wrong calendar link | anecdotal | [3P] autogencrm.com/gohighlevel-ai-review/ |

---

# 4. Reputation

**Menu as seen in app:** Reputation > Overview (My Stats, Competitor Analysis) · Requests · Reviews · Video Testimonials · Widgets · Settings, plus a "Send Review Request" button [seen in app].

## 4.1 Review requests

- **Does:** ask customers for a review by SMS, email or (since the multi-channel update) WhatsApp, with a link to Google Business Profile or a custom review URL.
- **Operate:** three ways. (1) Quick action from the top-left shortcuts; the signed-in user is the sender. (2) Workflow action "Send Review Request" with Email or SMS; if the contact has an assigned user, the request comes from that user. (3) Reputation > Requests for single requests and the list of all requests [V]. Before the first send: integrate Google Business Profile (or use a third-party review link) and enable review requests in sub-account settings [V].
- **Settings:** SMS and email templates (the email builder has a Review Link element; SMS may carry an image, which can trigger MMS fees); the token `{{reputation.review_link}}`; initial send timing; retry cadence until the link is clicked; typical maximum 2 to 3 retries; the repeat stops for that channel once a click is seen; review link can balance across platforms or point to one custom URL [V]. Multi-channel: choose SMS, Email, WhatsApp or all three, with per-channel delivery, open and engagement analytics [V]. July 2026 added location-level phone and email in requests and a target-window control for timing [3P].
- **Statuses:** Queued, Sent, Delivered (SMS only, via Twilio), Failed [V].
- **Limits and price:** SMS and email at normal messaging rates; no review-specific fee found. Bulk sending and rate limits are not described in the article [V].
- **Weak spots:** "Review Request System Enhancements": **546 votes, In Progress since 2019-11-11**: trigger-based requests, custom follow-up messaging, a "new review" trigger, stop on click, remove the "check-in" button, multi-location segmentation (on the roadmap per staff, 2025-05-30). **"Track who left a review": 193 votes, Under Review**; Google and Facebook do not return a contact ID, so matching is by name. Show open rates for review workflows: 2 votes, Planned [V].
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/48001222668-how-to-send-review-requests · [V] https://help.gohighlevel.com/support/solutions/articles/48000980328 · [V] https://ideas.gohighlevel.com/changelog/new-feature-multi-channel-review-requests-sms-email-whatsapp · [V] https://ideas.gohighlevel.com/reputation-management/p/review-request-system-enhancements · [V] https://ideas.gohighlevel.com/reputation-management/p/track-who-left-a-review · [3P] https://netpartners.marketing/gohighlevel-july-2026-releases-super-agents-unified-client-portal-and-ai-employee-reselling-tiers/

## 4.2 Reputation overview and sentiment

- **Does:** a dashboard: Invite Goals (fixed increments you cannot edit), Reviews Received, Average Rating, **AI sentiment** (4 to 5 stars Positive, 3 Neutral, 1 to 2 Negative, or from the comment text), invite trends (SMS and email), review trends by month, Online Listings (shows Yext status), latest requests (recipient, channel, date), latest reviews from Facebook and Google; each tile has a time filter [V].
- **June 2026:** the tool scans more than 52 review sites for existing listings, including Google Business Profile, Facebook, Yelp and Trustpilot [3P].
- **Weak spots:** "about 50% of the overview page is dedicated to review requests" and cannot be hidden [S]; agency-level multi-account view: 1 vote [V]; local heat map: 11 votes [V].
- **Sources:** [V] https://help.gohighlevel.com/en/support/solutions/articles/48001222767 · [3P] https://netpartners.marketing/gohighlevel-june-2026-releases-voice-ai-listens-first-python-workflows-and-super-agents.md

## 4.3 Reviews, replies, disputes

- **Reviews:** Reputation > Reviews lists Google and Facebook reviews and lets you reply [V, S]. Reviews AI drafts or posts replies (3.6).
- **Dispute a Google review:** in Conversations, confirm the Google email and business account, choose "report a new review" or check status, submit a takedown, and appeal if denied. It works only for Google Business accounts with few listings (reports of failure at 33 or more) and only for reviews that originated from the system [V].
- **Workflow trigger "New Review Received":** contactless (not linked to a contact). Filters: Review SPAM (yes or no), Review Source, Review Rating (1 to 5). Passes data to webhooks, internal notifications and routing. No "reply to review" action is documented. Now covers Trustpilot, Yelp and TripAdvisor as well as Google and Facebook [V].
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/48001180761 · [V] https://help.gohighlevel.com/support/solutions/articles/155000003873-how-to-setup-workflow-triggers-for-google-and-facebook-reviews · [V] https://ideas.gohighlevel.com/changelog/new-review-received-trigger-now-supports-all-integrated-review-platforms

## 4.4 Review widget

- **Does:** shows Facebook and Google reviews on a site through the "Review Widget Element" in funnels and websites, or by embed code copied from Sub-account Settings > Reputation Management > Copy Code for third-party sites. Menu entry "Widgets" [V, seen in app].
- **Limits:** the help article is incomplete (some sections empty) and gives no filter or rating options [V].
- **Source:** [V] https://help.gohighlevel.com/support/solutions/articles/48001222766-reputation-management-customizing-displaying-the-review-widget

## 4.5 Competitor analysis (seen in app and V)

- **Does:** benchmark against **up to three competitors** on Google star rating, review volume and response time, using Google, Facebook, TripAdvisor and other platforms, with automatic updates and no manual entry; you can change competitors at any time. In the app it sits under Reputation > Overview > Competitor Analysis [V, seen in app]. Plan or price not stated [V].
- **Source:** [V] https://help.gohighlevel.com/support/solutions/articles/155000005344 · [seen in app]

## 4.6 Video testimonials

- **Does:** collect video testimonials from customers and trigger a workflow when one arrives ("Workflow Trigger: Video Testimonial Received"). The collector is limited to **3 questions** (a 0-vote request asks to raise it) [V titles, V board]. In the app: Reputation > Video Testimonials [seen in app]. Detail beyond titles was not read.
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/155000007009 (title) · [V] https://help.gohighlevel.com/support/solutions/articles/155000008582 (title) · [V] https://ideas.gohighlevel.com/reputation-management

## 4.7 Listings, GBP tools, local audit

- **Listings:** syncs business name, address, hours and contact details to directories such as Google, Bing and Yelp. Plans: Monthly, Smart Saver (6 months), Annual Advantage. Agencies set a markup through the SaaS Configurator [V]. 70+ directories and **$30 per month per sub-account** are reported by a third party [3P/S]. Food and Healthcare add-ons add specialist fields and publishers (MenuPix, OpenTable; WebMD, Vitals); price "contact your representative"; changing entity type needs archive and recreate [V]. The Reputation Overview shows Yext status [V].
- **Other Reputation articles (titles only):** GBP optimisation, GBP post scheduler, performance reports for listings, call tracking and missed-call text-back through GBP [V title list]. Reporting has a "Local Marketing Audit" [seen in app].
- **Sources:** [V] https://help.gohighlevel.com/support/solutions/articles/48000984066-highlevel-listings · [V] https://help.gohighlevel.com/support/solutions/articles/155000007004 · [3P/S] https://netpartners.marketing/gohighlevel-listings-70-directories-for-30-a-month/ · [V] https://help.gohighlevel.com/support/solutions/folders/48000449583

## 4.8 Compliance trap: review gating (not a GHL feature, but taught around it)

- A third-party GHL guide describes an internal 1 to 5 rating prompt that sends satisfied customers to the public review request and unhappy ones to private contact [3P].
- **Google's policy [V]:** merchants must not "discourage or prohibit negative reviews, or selectively solicit positive reviews"; incentives such as payment or discounts are barred; staff may not be told to solicit a set number of reviews; on-premises review requirements are barred.
- **FTC [V]:** the rule on consumer reviews (16 CFR Part 465, effective 2024-10-21 [S]) "does not contain a specific prohibition" on selective solicitation, but the practice "could violate the FTC Act". Organising reviews by rating is not suppression; truthful public replies to negatives are allowed. Courts can impose civil penalties for knowing violations; amounts not given in the Q&A.
- **Sources:** [V] https://support.google.com/contributionpolicy/answer/7400114 · [V] https://www.ftc.gov/business-guidance/resources/consumer-reviews-testimonials-rule-questions-answers · [3P] https://getautomized.com/gohighlevel-reviews-ai/ · [S] https://www.morganlewis.com/pubs/2024/08/ftc-issues-final-rule-on-consumer-reviews-and-testimonials

---

# 5. Where owners complain most (ideas board, read 2026-10-08)

| Rank | Request | Votes | Status | Board |
|---|---|---|---|---|
| 1 | Review request system enhancements (trigger, follow-ups, new-review trigger) | 546 | In Progress (since 2019) | reputation-management |
| 2 | Call duration condition in workflows | 345 | Planned | call-tracking |
| 3 | Improve Voice AI realism | 310 | Under Review | voice-ai |
| 4 | Push-to-talk Voice AI widget | 308 | In Progress | voice-ai |
| 5 | Voice AI caller recognition | 290 | Under Review | voice-ai |
| 6 | Track who left a review | 193 | Under Review | reputation-management |
| 7 | AI voice cloning | 170 | Under Review | voice-ai |
| 8 | Send call summary and recording after Voice AI call | 138 | Upcoming | voice-ai |
| 9 | Block spam callers on Voice AI | 132 | Under Review | voice-ai |
| 10 | Search inside contact conversations | 125 | not stated | conversations |
| 11 | Connect multiple Facebook accounts | 115 | In Progress | fb-ig-messenger |
| 12 | Voice AI transfer to another bot without a number | 113 | Upcoming | voice-ai |
| 13 | 2-way IMAP/POP3/SMTP email sync | 92 | no status | conversations |
| 14 | Twilio alphanumeric sender ID | 83 | not stated | lcphonesystem |
| 15 | Call queues | 74 | not stated | call-tracking |
| 16 | Reply-to email address | 68 | Upcoming | conversations |
| 17 | Transcribe and summarise phone calls | 63 | In Progress | lcphonesystem |

Boards: https://ideas.gohighlevel.com/reputation-management · /call-tracking · /voice-ai · /conversations · /fb-ig-messenger · /lcphonesystem · /conversation-ai · /ai-employee · /chat-widget · /mobile-app [all V].

---

# 6. Open items, blocks and unverified

- Reviews AI official article: login-gated, not read. Settings in 3.6 are S and 3P.
- GBP: what GHL still receives after Google ended GBP Chat is unverified.
- SMS ramp levels 2 to 7 (table is an image). A 3P table is outdated.
- Whether Conversation AI per-reply cost appears per message in the UI; only token rates and the bundle count are known.
- SLA target setup (how the response-time goal is set) is not in the fetched page.
- Voice AI: maximum call time value, concurrent-call limit and holiday-schedule detail are not stated on the pages read.
- Video testimonials, Agent Logs, Local Marketing Audit: menu names seen in app; behaviour not opened.
- Review widget filters and sort options: the help article is incomplete.
- Number of Listings directories and price come from a third party.
- All "V" facts are from a page digest. Any number that decides a build should be re-read on the live help page.

---

# Acceptance tests for Trifecta

One line per feature. "Match" is what Trifecta must do to equal GHL. "Beat" is where it can pass GHL, grounded in the facts above. IDs: C = conversations, P = phone, A = AI, R = reputation.

## Conversations

- **C1 Unified inbox.** Match: one thread per contact with My Inbox (assigned or followed), Team Inbox (all, permission-gated) and Internal Chat, a live unread count on every tab, archive that keeps history and re-surfaces on a new message, Ctrl+K and Ctrl+Enter. Beat: full-text search inside message bodies (GHL: 125-vote and 50-vote requests).
- **C2 SMS and MMS.** Match: 160-character SMS segments, media converts to MMS, files over the carrier limit (0.6 to 1.5 MB by number type) go as a link, delivery states Queued, Sent, Delivered, Failed. Beat: show segment count and cost before send, warn on oversize media instead of silently linking, and surface carrier-filtered failures (GHL can show "sent" for filtered texts).
- **C3 Email.** Match: send and receive in the thread with CC and BCC, attachments to 20 MB then a link, Gmail, Outlook and SMTP providers. Beat: reply-to address and two-way IMAP/SMTP sync (92 and 68 votes), and CC/BCC without a Labs switch.
- **C4 Calls and voicemail in the thread.** Match: each call and voicemail is a thread entry with a player and a transcript. Beat: an AI summary on every call and the recording sent to the owner after the call (138 votes).
- **C5 Facebook and Instagram.** Match: connect a Page plus Instagram, first message creates or updates the contact by duplicate rules, the 24-hour reply window is respected. Beat: more than one Page per client (115 votes) and Instagram username stored on the contact (37 votes).
- **C6 WhatsApp.** Match: show whether the 24-hour service window is open; outside it allow only approved templates; branch workflows on window state. Beat: show the per-message cost before sending and pass Meta cost through with no per-location fee (GHL charges $10 per sub-account per month plus markup). Priority is the owner's call; none of the four niches is WhatsApp-led.
- **C7 Google Business messages.** Match: nothing as chat, because Google ended GBP Chat on 2024-07-31. Beat: treat Google Business Profile as a call and lead source with call tracking, and do not advertise a GBP chat channel.
- **C8 Live chat and web chat.** Match: one script tag, intro message, inactivity fallback that asks for name and contact details, auto-close timeout, End Chat, assign by workflow. Beat: record UTM source and landing page on every chat (16 votes), notify staff by email, SMS or Slack when a chat starts (22 votes) and email the transcript (11 votes).
- **C9 Internal comments and chat.** Match: private note with @mention that is never sent to the contact; team chat with groups and subjects. Beat: allow edit or delete within a window and attachments (GHL forbids all three), and allow removing a person from a group chat.
- **C10 Snippets, drafts, scheduled send.** Match: text and email snippets in folders with custom values, editable after insert; drafts that survive channel switches; schedule send with a time zone. Beat: edit a scheduled message before it goes (requested in GHL) and check snippet text against the pack's compliance flags.
- **C11 Manual actions.** Match: a workflow creates a call or SMS task for a user or by round robin, listed with a status and a Start button, and the contact shows in the list until done. Beat: add a due time and an Overdue state (GHL documents no expiry) and advance the workflow when the call is logged, not only when a task is deleted.
- **C12 Filters, search, bulk.** Match: filter by assigned, follower, mention, last direction, manual versus automated, channel and tag with Is, Is Not, AND and OR; bulk read, unread, star and delete. Beat: saved filters, bulk assign, and an "unanswered for N minutes" view.
- **C13 Assignment and SLA.** Match: assign a thread to a user, round-robin and weighted lead assignment, SLA met and breached, average first response by user and channel, one-year range. Beat: count SLA only in business hours (a 0-vote GHL idea) and alert the owner on breach.
- **C14 DND and STOP.** Match: STOP and UNSUBSCRIBE set SMS DND, START lifts it, DND is per channel, transactional email bypass is explicit, every change records who or what made it. Beat: a new form opt-in after STOP restores consent with evidence (GHL does not, 5 votes) and every blocked send shows its reason.
- **C15 Mobile.** Match: inbox, calls with warm and blind transfer, local-presence caller ID, calls from several locations (GHL allows 10), push for new messages. Beat: an installable app with reliable push and unread counts (GHL's badge sync is a 3P complaint) and a "today" view for the owner.
- **C16 Conversation export.** Match: nothing (GHL has none). Beat: export one contact or a date range to CSV or JSON, and include conversations in the full account export.

## Phone system

- **P1 Numbers, A2P, ramp.** Match: buy a local number ($1.15 in GHL) or toll-free ($2.15), A2P brand and campaign status visible, consent checkboxes separate and never pre-selected, and the daily send cap visible (GHL: 500 SMS on day one rising through 8 levels, with one-to-one and missed-call texts counted). Beat: Trifecta files A2P as part of setup (GHL: $22.50 to $64.00 one time plus $1.50 to $10.50 monthly) and shows a forecast of when a reactivation list will clear the cap.
- **P2 Porting.** Match: collect the LOA, a bill under 90 days old, the carrier PIN and exact name and address; plan 2 to 4 weeks for fewer than 50 numbers. Beat: a status checklist per port and no cancelling the old carrier until test calls pass.
- **P3 Call routing.** Match: a fixed priority list (IVR or workflow, number user, contact owner, ring-all, forwarding), ring up to 6 more people, devices web, mobile, personal phone and SIP, a roughly 20-second ring timeout, backup to AI or voicemail, Call Connect, whisper, 2-hour call cap. Beat: call queues with hold music (74 votes), ring groups (12) and an emergency on-call escalation that stops when someone accepts.
- **P4 IVR.** Match: key-press menu with 5 to 30 second input timeout, up to 10 connect numbers, voicemail up to 14,400 seconds, one flow per number. Beat: let the AI receptionist replace menus, and allow transfers from inside the flow (GHL IVR has no blind or warm transfer).
- **P5 Recording and transcription.** Match: per-number recording toggle with an optional disclosure message, transcription only for calls recorded after it is enabled. Beat: disclosure defaults on, with a state-aware rule for all-party consent states (repo compliance §4), and transcripts included in the flat fee (GHL: $0.024 per minute).
- **P6 Voicemail and missed-call text-back.** Match: MCTB with a custom message and test send, sender fallback (called number, previous number, default, other location number), DND respected, counts toward the send cap. Beat: send once per caller per window (GHL texts every missed call), and push a voicemail transcript to the on-call phone. Do not ship ringless voicemail without a consent gate.
- **P7 Number pools and call tracking.** Match: a pool of at least 4 numbers, swap by cookie and `gclid`, capture keyword and landing page, forward to the real line, a pool movable between sources with an audit trail. Beat: tie each tracked call to the booked job and its revenue.
- **P8 Dialers, dispositions, local presence.** Match: click-to-call on web and mobile, local-presence caller ID (ZIP, area code, nearest), up to 10 dispositions that fire workflows, a manual call queue. Beat: required disposition option (5 votes), a call-duration workflow condition (345 votes) and supervisor listen-in (22 votes).
- **P9 Call reporting.** Match: answered, missed, busy; first-time callers; average duration; top sources; deals won per source; agent ranking; CSV export. Beat: available on every plan (GHL: Agency Pro) and a "missed calls recovered by text-back and booked" line.

## AI agents

- **A1 Conversation AI.** Match: Off, Suggestive and Auto modes; a 1 to 100 message cap; reply delay; handover on request, missing information or failed resolution with user assignment, a 24-hour task and a tag; follow-ups (3 scenarios, up to 5 each) in working hours; knowledge from web crawl, FAQ, files, tables; Response Info showing prompt, intent and up to 3 sources; AI action log in the thread. Beat: pause the bot when a human replies from the native app (4 votes), read the contact's history (4 votes), and add trade guardrails (law: no legal advice; HVAC: gas smell ends the chat) under a flat fee.
- **A2 Voice AI.** Match: answer 24/7 on a number or pool in direct or backup mode, working hours with an after-hours message, knowledge base, actions (transfer, workflow, SMS, field update, booking, webhook), an idle reminder, a web-call test, a post-call summary, spam screening. Beat: recognise returning callers (290 votes), send the summary and recording after each call (138), screen warm transfers with a whisper and accept or decline, and more natural voices (310 votes), at a flat price instead of $0.06 to $0.215 per minute plus tokens.
- **A3 Agent builder (Managed Agents and Flow Agents).** Match: build from a plain-English description, triggers on tag, form, chat, lead form and survey, tool access, a test panel before publish, draft and production with rollback. Beat: a real approval step (GHL has none), a per-run audit log kept at least a year, and export or import between clients (GHL lacks both).
- **A4 Knowledge Base, templates, logs.** Match: several knowledge bases, crawl modes with scheduled refresh, a "gaps" count of questions the agent could not answer, templates by niche, a log of agent runs. Beat: turn each gap into a task with a one-click "add answer to the knowledge base", and ship templates inside the industry pack.
- **A5 Content AI.** Match: text and image generation in social, email, funnels, blog and conversations, with a usage view of words and cost by channel. Beat: no per-word or per-image charge (GHL: $0.0945 per 1,000 words, $0.063 per image) and a compliance check on generated copy.
- **A6 Reviews AI.** Match: draft or auto-post replies by sentiment and star rating, in a chosen tone and length. Beat: negative reviews always need approval, and every AI reply appears in the contact's timeline (GHL gap, 6 votes).
- **A7 Workflow AI.** Match: classify intent as positive, negative or none, map text to a branch, summarise, translate, and describe-a-workflow building. Beat: expose a confidence score and a short reason (GHL exposes none), created switched off for review, included in the fee (GHL: $0.01 per run).
- **A8 Ask AI and summaries.** Match: a copilot that asks for confirmation before any write, update or delete, and a plain-language dashboard summary. Beat: every statement names the records it read.
- **A9 AI metering.** Match: counts of responses, minutes, runs and time saved against last month. Beat: caps and alerts per client, a usage export (a 0-vote GHL request), and the per-minute formula shown before a client turns Voice AI on.

## Reputation

- **R1 Review requests.** Match: send by hand, from a workflow or in bulk by SMS or email, with a review-link token, a send delay, retries that stop on click (maximum 2 to 3), and statuses Queued, Sent, Delivered, Failed. Beat: fire on "job completed" or "deal won" (the 546-vote GHL request), a per-location review link, and a send window.
- **R2 Reputation overview.** Match: average rating, total, new reviews, growth, sentiment by stars (4 to 5 positive, 3 neutral, 1 to 2 negative), invite trends, latest requests and reviews. Beat: tie reviews to the job and revenue, and show where the rating moved.
- **R3 Reviews and replies.** Match: pull Google and Facebook reviews, reply from the app, dispute a Google review from the app. Beat: dispute works at any number of listings (GHL reports failure at 33 or more).
- **R4 Review widget.** Match: an embed code that shows Google and Facebook reviews on any site. Beat: sort by recency and allow a rating filter (the FTC says organising reviews is not suppression) while keeping low ratings visible by default.
- **R5 New-review trigger.** Match: a trigger with spam, source and rating filters that notifies staff and posts to a webhook. Beat: carry the reviewer name and match it to a contact when possible (193-vote request).
- **R6 Competitor analysis.** Match: compare up to three competitors on Google rating, review count and response time with automatic updates. Beat: write the gap in one plain sentence and show the trend.
- **R7 Video testimonials.** Match: a collector link and a trigger when a video arrives. Beat: more than 3 questions (GHL cap); mark Later, since none of the four niches asks for it first.
- **R8 Listings.** Match: sync name, address, hours and phone to major directories (GHL charges about $30 per location per month [3P]). Beat: connect a provider and show sync status in the monthly report instead of building directory feeds.
- **R9 Review compliance.** Match: nothing (GHL does not block gating). Beat: send every request to every completed customer, never gate by satisfaction (Google bans selective solicitation; the FTC says it could violate the FTC Act), and offer no incentive tied to a rating.
