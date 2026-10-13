# Task 70 verification: texting through the client's GoHighLevel account (checked against HighLevel's own pages)

Checked on 2026-10-13. Official sources only: the live developer docs (marketplace.gohighlevel.com/docs, read as the site's own `.md` pages and `llms` files), the official docs repository the docs come from (github.com/GoHighLevel/highlevel-api-docs, OpenAPI files for the 2021-04-15 and v3 versions), and the HighLevel Support Portal (help.gohighlevel.com, read as page text). highlevel.stoplight.io was not needed (the same content is in the repository). Nothing was sent to HighLevel's API; the `ghl` MCP tools were not used. VERIFIED = a page says it; DIFFERS = a page says something different; NOT FOUND = no official page I read says it. Quotes are copied from the pages (each under 15 words).

Short names. DOCS = `https://marketplace.gohighlevel.com/docs/`. SEND = `DOCS ghl/conversations/send-a-new-message.md` (v3) and repo `apps/conversations.json` (2021-04-15). GETMSG = `DOCS ghl/conversations/get-message.md`. EXPORT = `DOCS ghl/conversations/export-messages-by-location.md`. SEARCH = `DOCS ghl/conversations/search-conversation.md`. RL = `DOCS other/rate-limits.md`. PIT = `DOCS Authorization/PrivateIntegrationsToken.md`. GUIDES = `DOCS llms/guides.txt` (Authorization page: "When should I use a Private Integration Token?", and the Webhooks pages). VER = `DOCS Versioning.md`. SCOPES = repo `docs/oauth/Scopes.md`. WHEV = `DOCS webhook/<Event>.md`. Help Center (all `https://help.gohighlevel.com/support/solutions/articles/`): H-COMP = `155000004684`; H-DND = `48001214849`; H-TDND = `155000002673`; H-OUT = `155000003299` (Webhook action); H-CWH = `155000003305` (Custom Webhook action); H-REPLY = `155000002677`; H-INB = `48001156789`; H-ERR = `155000005526`; H-A2P = `155000004539`; H-PIT = `155000003054`.

Client the CRM already has (`src/lib/ghl/types.ts`, `client.ts`, read only): base URL `https://services.leadconnectorhq.com`, `Authorization: Bearer <token>`, `Version: v3`, 20 s timeout, 429 read from `Retry-After` (10 s default).

## A. Send message (brief item 1)

| # | Fact as the brief states it | What the official page says | URL | Status |
|---|---|---|---|---|
| 1 | Endpoint is `POST /conversations/messages` | SEND: "POST https://services.leadconnectorhq.com/conversations/messages". | SEND | VERIFIED |
| 2 | The existing client's base URL, Bearer header and `Version: v3` also fit this call | SEND (v3 spec): `Version` header enum is `["v3"]`; VER lists v3 (released June 11, 2026) as the latest. The 2021-04-15 spec for the same call lists only `2021-04-15`; the older date versions also still work. | SEND; VER | VERIFIED |
| 3 | Body fields `type: "SMS"`, `contactId`, `message` | SEND schema: `type` enum includes `SMS`; `contactId` "ID of the contact receiving the message"; `message` "Text content of the message". | SEND | VERIFIED |
| 4 | Those three are all the body needs | SEND v3 schema `required` is `["type","contactId","status"]` (the 2021-04-15 spec: `type, subType, contactId, status`). `message` is not required; `status` (enum delivered/failed/pending/read, "Message status") is required. No page says what an SMS send does without `status`, or what value a real send takes. Cannot be settled without calling the API. | SEND | DIFFERS |
| 5 | `fromNumber` / `toNumber` exist | SEND: `fromNumber` "Phone number used as the sender number for outbound messages"; `toNumber` "Recipient phone number for outbound messages". Both optional. | SEND | VERIFIED |
| 6 | Without `fromNumber` GHL picks the location's default sender | No page says which number is used when `fromNumber` is omitted. | SEND; H-COMP | NOT FOUND |
| 7 | Response gives `messageId` and `conversationId` | SEND v3 `SendMessageResponseDto`: required `conversationId` and `messageId`; `messageId` "This is the main Message ID". (2021-04-15 spec also requires `status`; v3 does not.) | SEND | VERIFIED |
| 8 | Error codes on send | SEND documents only 400 (BadRequestDTO) and 401 (UnauthorizedDTO). No 403, 422, 429 or 5xx is listed for this call, and RL never mentions a 429 status or `Retry-After`. | SEND; RL | NOT FOUND |
| 9 | Scope needed is `conversations/message.write` | SEND: "Scopes: `conversations/message.write`". SCOPES lists the same string for `POST /conversations/messages`. | SEND; SCOPES | VERIFIED |
| 10 | A private integration token may hold that scope | SEND: "Sub-Account token: OAuth access token or Private Integration Token." The security scheme text says "Private Integration Token of Sub-Account". | SEND | VERIFIED |
| 11 | The brief's "Conversations permission" is one permission | There are separate scope strings: `conversations/message.write` (send), `conversations/message.readonly` (read one message, export messages), `conversations.readonly` (search/get conversations), `conversations.write` (create/update/delete a conversation). Sending needs the first; the poll path needs the second. No page says what the private-integration screen calls them in the UI. | SCOPES; EXPORT; SEARCH | DIFFERS |
| 12 | `enableGhlTexting` can check the permission with a read | Nothing in the API docs reports which scopes a token holds (the OAuth service has only `token`, `location-token`, `installed-locations`). A read such as the export (`message.readonly`) proves only that scope, never `message.write`. | repo `apps/v3/oauth-v3.json` | NOT FOUND |
| 13 | No idempotency mechanism (delivery stays at most once) | The send schema has no idempotency key, header or dedupe field (`scheduledTimestamp` only schedules). Consistent with the assumption. | SEND | VERIFIED |

## B. Do-not-disturb (brief item 2)

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 14 | Contact has `dnd` (boolean) | Contacts spec `GetContectByIdSchema` / `UpdateContactDto` / `UpsertContactDto`: `dnd` type boolean. ContactDndUpdate: "If the global `dnd` field is not present, please treat it as false." | repo `apps/v3/contacts-v3.json`; WHEV ContactDndUpdate | VERIFIED |
| 15 | `dndSettings.SMS.status` is `active` or `inactive` (brief tests `=== "active"`) | `DndSettingSchema`: `status` enum `["active","inactive","permanent"]`, with optional `message` and `code`. A third value, `permanent`, exists and must block too. | repo `apps/contacts.json` | DIFFERS |
| 16 | The API can read and set them | Read: `GET /contacts/{contactId}` returns `dnd` and `dndSettings`. Set: `PUT /contacts/{contactId}` and `POST /contacts/upsert` accept `dnd`, `dndSettings` and `inboundDndSettings` (scope `contacts.write`). So an upsert that carries those fields could clear an opt-out; the build must never write them. | repo `apps/contacts.json` | VERIFIED |
| 17 | A STOP reply sets DND automatically | H-DND: "DND is enabled if a contact replies with opt-out keywords". The compliance page lists carrier-compliant words: "STOP, STOPALL, CANCEL, UNSUBSCRIBE, END, or QUIT." | H-DND; H-COMP | VERIFIED |
| 18 | Any SMS DND means consent was revoked (`sms_opt_out(..., 'ghl_dnd')`) | H-DND: SMS DND also turns on "if specific error codes (30003, 30004, 30005, 30006) are received". Those are number-unreachable, blocked, inactive and landline errors (H-ERR), not a consent withdrawal. Temporary DND "Can be updated directly within the contact's record"; permanent needs an opt-in text. No page says which `dndSettings.SMS.code` values mark an opt-out reply. | H-DND; H-ERR | DIFFERS |
| 19 | Inbound DND changes reach Trifecta | Webhook `ContactDndUpdate`: "Called whenever a contact's `dnd`, `dndSettings`, or `inboundDndSettings` field is updated" (a Marketplace app event, row 29). A workflow trigger "Contact DND" also exists: "Fires when DND is enabled/disabled". For a private integration the only API route is reading the contact. | WHEV ContactDndUpdate; H-DND | VERIFIED |
| 20 | GHL refuses to text a DND contact | H-ERR 21610: the person "has Do Not Disturb (DND) status enabled in their contact profile". Whether the send call fails at once or the message is accepted and then fails is not stated. | H-ERR | NOT FOUND |

## C. Rate limits (brief item 3)

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 21 | Burst 100 requests per 10 seconds | RL: "Burst \| 100 API requests \| per 10 seconds". | RL | VERIFIED |
| 22 | Daily 200,000 | RL: "Daily \| 200,000 API requests \| per day". | RL | VERIFIED |
| 23 | The limits apply per location | RL: counted "per Marketplace app (client) per resource", a resource being "a single Location (sub-account) or Company". The page speaks of "endpoints authenticated with OAuth" and of apps. A private-integration token is not a Marketplace app (PIT calls it a "static/fixed OAuth2 Access Token"); no page says whether, or per what, a PIT call is counted. | RL; PIT | NOT FOUND |
| 24 | Headers report the limits | RL: `X-RateLimit-Limit-Daily`, `X-RateLimit-Daily-Remaining`, `X-RateLimit-Interval-Milliseconds`, `X-RateLimit-Max`, `X-RateLimit-Remaining`. | RL | VERIFIED |
| 25 | A rejected call is a 429 with `Retry-After` | RL says nothing about the status code or `Retry-After` (see row 8). The client's 10 s default stands; `X-RateLimit-Interval-Milliseconds` is the only documented timing. | RL | NOT FOUND |

## D. A2P (10DLC) brand and campaign status (brief item 4)

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 26 | A location's brand and campaign status can be read through the API | None of the 773 v3 endpoints (index read in full) covers brand registration, campaign registration or Trust Center. LC Phone has four endpoints: number pools, available numbers, purchase number, active numbers. No A2P term appears in the OpenAPI repository or the guides. (`brand-boards` is design, `CampaignStatusUpdate` is contact-in-campaign status.) | DOCS llms/v3/llms.txt; repo | NOT FOUND |
| 27 | The status is visible in HighLevel at Settings → Phone System → Trust Center | H-A2P: "Navigate to Settings > Phone System > Trust Center." The A2P Messaging (SMS) card opens "Brand & Campaigns". | H-A2P | VERIFIED |
| 28 | "Approved campaign" is enough to text | H-A2P: an approved campaign works only when "the applicable sending phone number" is linked to it (label "A2P Verified"); otherwise error 30034, "Message from an Unregistered Number". H-ERR also lists 30033 "Campaign Suspended" and 30037 "Outbound Messaging Disabled". The confirm checkbox must also cover the linked number. | H-A2P; H-ERR | DIFFERS |

## E. Inbound replies and STOP (brief item 5)

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 29 | A private integration can receive webhooks | GUIDES: use a private integration token "If you don't need webhooks or custom design or pages." Webhook URLs are set in a Marketplace app ("Advanced Settings" → "Webhooks"). | GUIDES | DIFFERS |
| 30 | `InboundMessage` webhook exists and carries phone, body, message id | WHEV InboundMessage: "Called whenever a contact sends a message to the user." Fields include `body`, `contactId`, `conversationId`, `messageId`, `messageType`, `direction`, `status`, `dateAdded`, `locationId`. There is no phone number in the schema. Scope `conversations/message.readonly`. | WHEV InboundMessage; SCOPES | DIFFERS |
| 31 | The GHL workflow action is "Webhook" with a custom header | The "Webhook" action (H-OUT) lists Action Name, Method, URL, Custom Data; no header field is described. The separate "Custom Webhook" action (H-CWH): "Configure auth, headers, query parameters, and JSON/form payloads"; option "No Auth + Custom Header" with the example `X-Signature: <secret>`; "place secrets in headers". The action to name in the app is "Custom Webhook". | H-OUT; H-CWH | DIFFERS |
| 32 | A trigger named "Customer replied (SMS)" | H-REPLY: trigger "Customer Replied"; filter "Reply Channel" with channel SMS (the brief's name is a combination of the two). | H-REPLY; H-INB | VERIFIED |
| 33 | The webhook payload gives phone, body, message id | H-OUT payload: standard contact fields (`phone`, `email`) plus `message { type, body, direction, status }` "if applicable"; H-INB: Message → Message Body "inserts {{message.body}}". No message id appears in the payload or in any listed merge value. Custom Webhook values such as `{{contact.id}}`, `{{contact.phone}}` are shown in its examples. | H-OUT; H-INB; H-CWH | NOT FOUND |
| 34 | A GHL workflow retries a failed webhook call / signs it | The retry policy and `x-wh-signature` apply to Marketplace app webhooks (up to 12 retries). No page gives a retry or signing rule for workflow webhook actions; H-OUT says only that Execution Logs show "Executed". | GUIDES; H-OUT | NOT FOUND |
| 35 | Every reply runs the workflow | H-INB: "A contact cannot re-enter while they are still active in the workflow"; "Allow Re-entry" must be on for repeat replies. | H-INB | VERIFIED |
| 36 | A STOP reply fires the Customer Replied trigger | No page says whether the opt-out keyword reply runs it. | H-REPLY; H-DND | NOT FOUND |
| 37 | Polling messages is possible (filter by date) | EXPORT: `GET /conversations/messages/export`, scope `conversations/message.readonly`, PIT allowed. Params: `locationId` (required), `channel` (SMS), `contactId`, `conversationId`, `startDate`, `endDate`, `sortBy` (`createdAt`/`updatedAt`), `sortOrder`, `limit` 10 to 500, `cursor`. Items carry `id`, `contactId`, `body`, `direction`, `status`, `dateAdded`, `from`, `to`, `error`. No direction filter (filter client side). "Cursor validity is 2 minutes from the last request made." | EXPORT | VERIFIED |
| 38 | The format of `startDate` / `endDate` | Typed only as `string` ("Start date to filter messages by"); no format or timezone is given. | EXPORT | NOT FOUND |
| 39 | Conversation search is a second way to poll | SEARCH: `GET /conversations/search` (scope `conversations.readonly`) with `lastMessageDirection` (`inbound`/`outbound`), `lastMessageType` (`TYPE_SMS`), `startDate`/`endDate` (ms, on `dateAdded`), `sortBy` `last_message_date`, `limit`, `startAfterDate`. It shows only each conversation's last message. | SEARCH | VERIFIED |
| 40 | How a STOP shows up | The contact's DND is set automatically (row 17). The message status enum includes `opt_out`, but no page says it marks the STOP message. The poll sees the STOP as an inbound message; the contact read sees the DND. | H-DND; GETMSG | VERIFIED |

## F. Opt-out line added by GHL (brief item 6)

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 41 | GHL appends its own opt-out line | H-COMP: settings add opt-out language "(e.g., “Reply STOP to unsubscribe”)" and "sender identification (e.g., “Thanks, Alex at Main Street Dental”)" when missing. "The first outbound SMS in a conversation automatically includes" both; optional re-insert every 1 to 60 days. So there are two lines, not one. | H-COMP | DIFFERS |
| 42 | It is not added twice when the text already has one | H-COMP: no duplicate "if it detects a complete opt-out instruction"; examples "Reply STOP to unsubscribe." and "Text STOP to opt out."; "Individual words such as stop do not." Our exact line "Reply STOP to opt out." is not among the examples. | H-COMP | VERIFIED |
| 43 | The rule applies to texts sent through the API | The article does not say whether API-sent messages are covered. | H-COMP | NOT FOUND |
| 44 | It can be turned off | H-COMP: toggles under Settings → Phone System → Messaging. Cannot be turned off for "Agencies in Trial Mode", sub-accounts "created within the last 15 days", or users without permission. New sub-accounts default on; existing ones default off. | H-COMP | VERIFIED |

## G. Message status and delivery webhooks (brief item 7)

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 45 | Status values of a message | GETMSG `status` enum: connected, delivered, failed, opened, pending, read, scheduled, sent, undelivered, clicked, opt_out, queued. Send-response and send-body `status`: delivered, failed, pending, read. | GETMSG; SEND | VERIFIED |
| 46 | A delivery-status webhook exists | WHEV OutboundMessage: "Called whenever a user sends a message to a contact"; it has a `status` field (example `delivered`) and `source`. There is no separate delivery-status event, the full status list for SMS and the moments it fires are not given, and it is a Marketplace app event (row 29). | WHEV OutboundMessage | NOT FOUND |
| 47 | Delivery can be read by polling | `GET /conversations/messages/{id}` (scope `conversations/message.readonly`) returns `status`; the export returns `status` and `error`. Failure codes (30003 to 30007, 30034 and others) are explained in H-ERR but no page maps them to an API field. | GETMSG; EXPORT; H-ERR | VERIFIED |

---

Counts: VERIFIED 25, DIFFERS 9, NOT FOUND 13 (47 rows).

## What the build must do differently (DIFFERS and NOT FOUND rows only)

DIFFERS
- Row 4: the v3 schema lists `status` as required in the send body. Treat the body as open: send `type`, `contactId`, `message` only, record that a 400 `GHL_HTTP_400` (permanent) on the first real send means `status` is needed, and do not invent a value. The mock must accept the three-field body.
- Row 11: the card and `enableGhlTexting` text name the exact scopes: `conversations/message.write` (send) and, on the poll path, `conversations/message.readonly`; not just "the Conversations permission".
- Row 15: block on `dndSettings.SMS.status` of `active` or `permanent`, plus `dnd === true`.
- Row 18: GHL also sets SMS DND after delivery errors 30003 to 30006. Record `ghl_dnd` as a suppression (blocking is right) but do not word it as "revoked consent"; keep the reason `ghl_dnd`, separate from a STOP seen as an inbound message.
- Row 28: the confirm checkbox and card say the campaign is approved AND the sending number is linked to it ("A2P Verified"); a send can still fail 30034/30033/30037 after approval.
- Row 29: a private integration cannot receive webhooks (Marketplace app only). The inbound path cannot use the Marketplace `InboundMessage` or `ContactDndUpdate` events.
- Row 30: that event has no phone; resolve the phone with `getContact(contactId)`. (Moot for a private integration.)
- Row 31: the action to name is "Custom Webhook" (with a header), not "Webhook" (no header field described).
- Row 41: GHL may add two lines (opt-out and sender identification) on the first message of a conversation; texts must always carry our own opt-out line and sender name so nothing is appended, and the segment count should assume the longer text.

NOT FOUND
- Rows 6, 8, 25: no documented default sender, no documented 429/403/422 for send, no `Retry-After`. Keep the client's 429 handling as a guess, not a fact; unknown statuses map to the existing generic classes.
- Row 12: no way to check the `message.write` scope without sending; `enableGhlTexting` can verify read access only (`message.readonly` via the export with `limit=10`) and must say the send permission is confirmed on the first text.
- Row 20: the send call's reaction to a DND contact is unknown; keep the pre-send contact read.
- Row 23: whether a private-integration call counts against 100 per 10 s and 200,000 per day, and per what, is unknown; the per-location throttle stays and should also read `X-RateLimit-Remaining` / `X-RateLimit-Interval-Milliseconds` when present.
- Row 26: no API reads A2P status. Create `ghl_a2p_confirm` and the `confirmGhlA2p` checkbox; do not build the daily `PollSpec`.
- Rows 33, 34, 36: workflow payload has no message id, no stated retries, and no statement that a STOP runs the trigger. If the webhook path is used, dedupe on contact id plus a hash of body and time, and do not rely on it for STOP.
- Rows 38, 43, 46: the export date format, API-sent coverage of the compliance lines, and the OutboundMessage status list are unknown; test the date format with the first poll (try Unix milliseconds and ISO 8601 in the mock only as an assumption).

Recommendation: poll path (private integration cannot receive webhooks; export every 5 minutes for inbound SMS, read the contact's `dnd` before every send as the STOP backstop).
