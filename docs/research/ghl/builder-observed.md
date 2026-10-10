# GHL workflow builder: what it offers (seen live, read only, 2026-10-10)

The goal is to build our own builder with the same or better mechanics. Renan: "i want to be able to create my own if need to and so will my clients". Never copy GHL branding or text.

## Builder screen
- Top bar:
  - back to Workflows list, plus a side panel toggle
  - workflow name, renamed inline
  - icons: version history (?), undo and redo
  - "Saved" auto-save state
- Second bar:
  - "Standard builder" dropdown
  - tabs: Builder, Settings, Enrollment history, Execution logs
  - Test workflow
  - Draft/Publish switch
- Left rail of icons: comments, tasks, stats, and similar. Names still to check.
- Canvas:
  - vertical flow, with branches drawn side by side
  - "+ Add" menu with Add trigger and Add action
  - a "+" between steps
  - zoom controls (pan, +, %, −, fit), a minimap and a keyboard-shortcuts button
- More than one trigger can start the same workflow; they sit side by side at the top.

## Trigger picker
- Layout: search box, then Triggers and Apps tabs, then collapsible groups. Each trigger opens filters with a ">".
- **Contact:** birthday reminder, contact changed, contact created, contact DND (do-not-disturb) changed, contact tag, custom date reminder, note added, note changed, task added, task reminder, task completed, contact engagement score.
- **Events:**
  - Data in: inbound webhook (premium), scheduler (time based), call details, email events (open, click and so on), customer replied, inbound email.
  - Forms and sites: form submitted, survey submitted, quiz submitted, trigger link clicked, funnel or website page view.
  - Lead sources: Facebook, TikTok, LinkedIn and Google lead forms; click-to-WhatsApp ads; prospect generated.
  - Other: video tracking, number validation, SMS messaging error, external tracking event, user replied, AI form submitted, new review received, video testimonial received.
  - Shown greyed out: Conversation AI trigger, Custom trigger.
- **Appointments:** appointment status, customer booked appointment, service booking, rental booking.
- **Opportunities:** opportunity status changed, opportunity created, opportunity changed, **pipeline stage changed**, **stale opportunities** (no movement for X days).
- **Affiliate:** affiliate created, new affiliate sale, affiliate enrolled in campaign, lead created.
- **Courses / memberships:** category started or completed, lesson started or completed, new signup, offer access granted or removed, product access granted or removed, product started or completed.
- **Payments:** invoice, payment received, order form submission, order submitted, documents and contracts, estimates, subscription, refund, coupon applied, coupon limit reached, coupon expired, coupon redeemed.
- **E-commerce:** Shopify triggers, order fulfilled, product review submitted, abandoned checkout, add to cart, product viewed.
- **IVR:** start IVR.
- **Facebook / Instagram:** comment on a post.
- **Communities:** channel or group access granted or revoked, leaderboard level change, join request rejected, event registration, group comment, group post, join request.
- **Certificates:** badge issued, certificate issued.
- **Events management (greyed out):** checked in, registration.
- **Client portal:** client portal file uploaded, user login.
- **Communication:** TikTok video comment, call transcript generated, conversations SLA (reply-time breach).
- **Google Ads:** Google lead form submitted.

## Action picker
Layout: search box, then Actions and Apps tabs, then collapsible groups. A crown marks a premium action; BETA and greyed-out items are also marked.

- **Contact:** create, find, update field, add tag, remove tag, assign to user, remove assigned user, DND on/off, add to notes, copy contact (premium), edit conversation, add task, delete contact, change engagement score, add or remove followers, merge contact, email verification.
- **Custom objects:** create, update, or clear fields on an associated record.
- **Communication:** send email, send SMS, call, voicemail drop, Messenger, Instagram DM, manual SMS action (a task for a person), manual call action, GMB messaging (greyed out), send internal notification, send review request, Conversation AI, WhatsApp (window check, flows, message, media, interactive), live chat message, AI booking bot, update AI bot status, book appointment, log external call, TikTok messenger, RCS and opt-in (beta), add internal comment.
- **Slack:** Slack message (premium).
- **Send data:** webhook; custom webhook (premium).
- **Google Sheets (premium):** create, look up, update, clear, format and remove rows, singly or in bulk.
- **Internal (logic):** if/else, wait, goal event, split (A/B), update custom value, go to, date/time formatter, number formatter, math operation, set event start date, add to workflow, remove from workflow, array formatter, drip (batch release), text formatter, custom code (premium).
- **Workflow AI:** AI agent (premium).
- **External AI models:** GPT (premium), AI image generation.
- **Eliza AI:** appointment booking, send to the agent platform.
- **Appointments:** update appointment status, create a booking note, generate a one-time booking link.
- **Opportunity:** create or update, remove, add or remove owner, add or remove followers, find, create, update, and associated records (beta).
- **Payments:** Stripe one-time charge, send invoice, send estimate, send documents and contracts, send a recurring invoice, update inventory.
- **Marketing:** Google Analytics, Google Ads, Facebook custom audience (add or remove), Meta conversion API, generate a marketing audit report.
- **Affiliate:** add to the affiliate manager, update an affiliate, add to or remove from a campaign, add leads under an affiliate, add manual sales.
- **Membership:** grant or revoke an offer, grant or revoke course access.
- **IVR (greyed out):** gather input, say or play, connect, end call, record voicemail.
- **Certificates:** issue a certificate, issue a badge.
- **Agent studio:** invoke flow agents, invoke managed agents.
- **AI actions (premium):** translate, summarize, intent detection, decision maker, extract data (beta), analyze image, email parser (beta, greyed out).
- **Associations:** add or remove associated records in a workflow, associate records (beta).
- **Communities:** smart push notification, grant or revoke group access, grant or revoke private channel access, grant leaderboard points.
- **Company:** create and associate, update, clear fields.
- **Conversation AI bot steps (greyed out):** capture info, book, end, splitter, AI message, custom message, transfer, continue, services booking.
- **Events management (beta):** register for a ticketed event, register for an RSVP event.
- **Voice AI:** outbound call (beta).

## Seen on the canvas
- An "If/else" step is a node ("Trigger Is?") with branch cards. Each card has a name and a condition summary, for example "Tag Added/Lead Status Changed: If "Workflow trigger" is not "Form Submitted"". There is a "When none of the conditions are met" branch, and each branch ends in an END pill.
- The steps are cards with an icon and a name, for example "Email", "SMS" and "Wait 1 Day", and each has a "…" menu.
- A "+" sits between steps. An empty branch shows "Please select action".

## Step panels (opened, then cancelled; nothing saved)
- **Every step panel** has:
  - up and down arrows to move between steps, Learn more, expand and close;
  - the step's name and a one-line description;
  - an editable "Action name";
  - Delete, Cancel and Save action.
  - Number fields have a "⋮" to insert a custom value.
- **Wait types**, each with an example:
  - until the contact replies (SMS, email and so on);
  - for a set period (2 days, 6 hours, 30 minutes);
  - until a specific date and time;
  - until a recurring window opens (every Tuesday, the 15th of each month; marked new);
  - until a scheduled date and time (for example 1 hour before an appointment);
  - until a team member replies;
  - until the contact takes an action (clicks a link, opens an email);
  - until conditions are met (a custom segment on any field).
  - There is also "Set up with AI" and an "Advance window" toggle.
- **If/else:**
  - action name;
  - "Scenario recipe" (pre-built condition templates, or "Build your own");
  - BRANCHES: each branch is named and holds condition rows (field, operator, value, with "⋮" for custom values). Rows join with AND/OR and "+".
  - "Add segment" (groups of conditions), "Add branch", "Reorder branches";
  - a fixed "None branch" (when no condition is met), which can be renamed;
  - "Workflow trigger is / is not <trigger>" is a condition, so one workflow can branch on which trigger started it.

## Settings tab (per workflow)
- **Contact:**
  - Allow re-entry.
  - Allow multiple opportunities: each deal of a contact runs separately.
  - Stop on response: end when the contact replies to a message from this workflow.
- **Communication:**
  - Time zone (the account's, or the contact's).
  - Time window ("Specific time": send only inside set hours and days).
  - Sender: default from-name, from-email and from-number (each step can override them).
  - Conversations: mark as read.

## Enrollment history tab
- Filters: date range, events and contact search; a refresh button.
- Columns: record, enrollment reason, date enrolled, current action, current status, next execution on, actions. History is kept 60 days.

## Execution logs tab
- Filters: date range, all actions, all statuses and contact search.
- Columns: record, action, status, executed on, actions. Logs are kept 60 days.

## Workflows list page
- Create folder, "Build using AI", and Create workflow.
- Tabs: All workflows, Needs review (count), Deleted (restore), Active workflows, and "+ New smart list" (saved filters); Customize list.
- Advanced filters, a list/recent toggle and search. Breadcrumb folders (Home > folder).
- Columns: name, status, total enrolled, active enrolled, last updated, created on and stats. Each row has a "⋮" menu.
- A separate page holds global workflow settings.

Chrome froze on GHL's canvas three times, so the left-rail icons, version history, the test panel and the create-workflow chooser were not seen. The researcher's notes from the help center cover these (ghl-builder-gaps.md).
