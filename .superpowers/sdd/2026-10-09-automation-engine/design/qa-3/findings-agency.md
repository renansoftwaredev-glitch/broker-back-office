# QA-3 phase B, area 5: Agency level and Settings

Run 2026-11-12 (12:15 to 14:15 UTC) on release-1 at `137a094c`, with `next start` on http://localhost:3300 and every vendor at a dead port.

**Members** (made with the e2e helpers, as `signin.spec.ts.txt` does; all deleted at the end, 0 rows `qa3-agency-%` left):
- `qa3-agency-admin@example.com` (admin) and `qa3-agency-staff@example.com` (staff on QA3 agency HVAC and Trifecta Funding (Demo)).
- `qa3-agency-owner@example.com`: made as an admin and raised to owner by SQL. Delete client, Plans and prices, Incidents, the own-account switch and the do-not-call upload are owner-only, and the UI cannot make an owner without the demo owner's sign-in.
- For the sign-in items: `qa3-agency-signin@example.com` (authenticator enrolled by the helper) and `qa3-agency-enroll@example.com` (no authenticator). For Team: `qa3-agency-invitee-1440@example.test` and `-390@`, invited through the UI.
- Two short-lived non-demo agencies, "QA3 agency Other Agency" and "QA3 agency Other Agency 2", each with its own owner (`createMemberInEmptyAgency`) and an HVAC client. Used for what a demo agency never shows or must not change: the owner's Plans and prices edit, state rules, incidents, the monthly results email, the one-agency invite rule, no Demo badge, System health, and the vendor refusals. Both were deleted.

**Records:**
- Clients of the demo agency made for this run, all deleted at the end:
  - QA3 agency HVAC (51), with `create_client_with_pack` as the admin;
  - QA3 agency New 1440 and New 390 (52, 53), typed in New client;
  - QA3 agency Own (54), an AI agency client switched to the own account by the owner in the UI (SET-063). Audits, prospecting, Sending and Data sources ran there.
- Made by SQL, as preconditions the UI cannot make:
  - two alerts for the admin (a workflow's Notify the team step makes them);
  - one System health problem (the health check makes them), on a non-demo agency set as the platform owner for that one test, then put back (own_agency_id back to 1);
  - a Twilio connection with a stored token and three numbers on QA3 agency HVAC (`seedCallingClient`, as Twilio's purchase leaves them);
  - a Resend connection marked connected on Other Agency 2's client (so SET-021 could be pressed);
  - the AI add-on on that client (SET-044);
  - the own account's outreach mailbox and seed test (`seedProspectingAccount`);
  - two leads being checked and one flagged lead in each QA3 run (`seedFindingLeads`, `seedFlaggedLead`);
  - a call, a receptionist session and two knowledge gaps (`receptionist_gap_add`, as receptionist-knowledge.spec.ts makes them);
  - one deal in QA3 agency HVAC's New Lead stage (the stage-delete guard).
- **Demo records changed and put back:**
  - HQ's "Stop all prospecting email": turned on, then off again (`outreach_stopped` false after).
  - Client 5's Ready leads: Kestrel approved and Marlowe skipped, then the lead and first-email rows were restored from a snapshot taken before. After: approved 1, check 1, ready 4, skipped 6, as before.
  - The structured editor and the LinkedIn note were typed into on demo leads, never saved. No first-email revision was left.
  - The do-not-call upload on client 5 (3 numbers, area code 312) was removed by the clean-up.
  - Demo Plans and prices: typed in each browser, then left unsaved (reload).
  - Site opt-outs: added and removed by the UI.
- The QA3 audit log rows stay: the log cannot be edited.

**How it was driven:**
- Real input only: mouse clicks, `page.keyboard.type` and `press`, real `page.mouse` drags, and `setInputFiles` for the screenshot and the do-not-call file.
- No `fill`, no values set by `evaluate`, no server action called directly. `evaluate` only read values, focus and scroll width.
- Native selects were focused and moved with the arrow keys.
- Date and time boxes were typed from their first segment, after a click on it (scrolled into view first).
- Sign-in, the code and the new password were typed by hand. The TOTP code was made from the member's secret (and from the setup key read off the enrol page) and typed.
- Every page that leaves the machine was stopped by a route guard (only Stripe Connect tried: `connect.stripe.com/oauth/authorize`).
- Chromium at 1440 and 390 for every item. The EDITOR items (AGY-003, 007, 009, 044, 087, SET-010, 014, 016, 017) also ran in Firefox and WebKit at 1440.
- SET-007's "reorder drag" does not exist: services move by the row menu.

**Console:**
- Chromium was clean on every page, except:
  - the expected 400/422 for a wrong password or code;
  - 404 on the not-found checks;
  - the 500s of F02;
  - F15's invalid-pattern error on Check these.
- Firefox once logged "could not load the alerts" on HQ right after sign-in.
- WebKit logged `/api/shell ... due to access control checks` when Find anything navigated away during a search (an aborted fetch).
- No page scrolls sideways at 390 (checked on HQ, Team, Alerts, Audit log, Settings home, the auth pages and the pack pages).

## 1. Results

C is Chromium, F is Firefox, W is WebKit. 1440 and 390 are the widths. "Non-demo" means the short-lived agency.

| ID | Result | Run | Note |
|---|---|---|---|
| AGY-001 | PASS | C 1440, C 390 | Typed by hand. A wrong password: "Email or password is wrong.", stays on /login with the email kept; the right one goes to /mfa |
| AGY-002 | PASS | C 1440, C 390 | No email: "Enter your email address above, then choose Forgot password." An unknown and a known email get the same words. The reset email reached the local mail viewer |
| AGY-003 | PASS | C 1440, C 390; F, W 1440 | Typed code. A wrong one: "That code is wrong or has expired…", stays. Enter submits. The right one goes to /hq. The code page's Sign out works |
| AGY-004 | PASS | C 1440, C 390 | QR code and setup key shown. A wrong code is refused. The key's code typed goes to /hq. The next sign-in asks for the code, not a new setup |
| AGY-005 | PASS | C 1440, C 390 | Reset link → code first → New password (11 characters stopped by the box's own rule; "Use at least 12 characters" shown) → /hq. The old password is refused and the new one works. An invited member: email link → set password → set up the authenticator → HQ |
| AGY-006 | PASS | C 1440, C 390 | A bad link and a used link: /login with "That link has expired or was already used. Ask for a new one." |
| AGY-007 | PASS | C 1440, C 390; F, W 1440 | Menus differ by pack (Funding group, Audits and Find customers on the own account) and by role (staff: no Run the agency except Industry packs). Current page marked. Switcher by mouse, and by Enter + typed name + Enter. Staff see only their 2 clients. The sidebar fills the window (C488 closed). Rail at 1100 |
| AGY-008 | PASS | C 390 | The sheet holds the switcher, menus, My tasks, alerts and account. Close and Escape close it; focus back on Open navigation. "Open navigation, 2 unread alerts" |
| AGY-009 | PASS | C 1440, C 390; F, W 1440 | Ctrl K and "/" open it. Contacts, deals, workflows and pages found. Arrows, Ctrl Home/End, Enter opens. Escape and Close (Esc). The words go only in POST bodies. F06 |
| AGY-010 | PASS | C 1440, C 390 | Dark kept after reload, Light back. Sign out → /login; /hq then → /login |
| AGY-011 | PASS | C 1440, C 390 | "Alerts, 2 unread"; Latest alerts lists both; See all alerts |
| AGY-012 | PASS | C 1440, C 390 | /alerts lists them. Mark all read → "All alerts are marked read."; 0 unread after reload. The alert's link opens its page |
| AGY-013 | PASS | C 1440, C 390 | The first Tab is Skip to content, which focuses main. 404s in the app's words. "Loading contacts" on a slow network. F17 |
| AGY-014 | PASS | C 1440, C 390 | Hide for now hides the card for that user only (staff still see it); Show the checklist brings it back. HQ's Show all steps / Hide the steps |
| AGY-015 | PASS | C 1440, C 390 | "Demo data" on every demo page tried; none on the non-demo agency |
| AGY-020 | PASS | C 1440, C 390 | MRR $2,988 over 5 billed clients matches SQL. Each tile filters the table. Show 2 more, See every client's flags, Show all clients, row link. Staff HQ shows no MRR or renewals |
| AGY-021 | PASS | C 1440, C 390 | Non-demo agency as platform owner (by SQL, put back). The problem shows with its fix; Mark done → gone after reload. The errors list shows ("6 kinds of app error in the last 30 days"). A demo agency's owner sees no System health, by design |
| AGY-022 | PASS | C 1440, C 390 | Stop all prospecting email: words and state; Settings, Sending shows Off; turned back on (put back) |
| AGY-023 | PASS | C 1440, C 390 | "A workflow is failing" opens the client's workflows, which names the failing one |
| AGY-024 | PASS | C 1440, C 390 | Owner: "All 13 / Deleted 0" tabs and a row ⋮ with Open and Delete client. Admin: neither, and ?status=deleted shows the normal list |
| AGY-025 | PASS | C 1440, C 390 | The dialog asks for the name; a wrong one gets "Type the client's name exactly as it is shown." Gone from the list and switcher; its page says it was deleted. In Deleted with the date it goes; Restore brings it back |
| AGY-026 | PASS (F01) | C 1440, C 390 | Empty: 3 field errors, focus on Name. Time zone, pack and plan by keys. "(720) 555-0142" refused: F01. Made with +17205550142: Plumbing pack, 5 pipelines, 25 workflows all off, Growth fee $997, Denver. Create client pressed 3 times |
| AGY-027 | PASS | C 1440, C 390 | Northside: open pipeline $88,294.50 and 23 deals, as SQL says. The empty client shows zeros. The pipeline link opens the board |
| AGY-028 | PASS | C 1440, C 390 | Month by keys, then Show → `?month=2026-09`. "Open these contacts" → the contacts list with "Leads that came in during September 2026" |
| AGY-029 | PASS | C 1440, C 390 | Demo: "This is a demo agency: no email is sent." Non-demo (after SET-021): Stop emailing me this / Email me this each month, each held after reload. The audit log says only "Another change": F05 |
| AGY-040 | PASS | C 1440, C 390 | An admin is offered Admin and Staff only. A bad email is refused at the field. Staff with no client is allowed. Words: "… is invited. Someone new gets an email…". An existing member: "… is already on the team.", role unchanged. Invite again. **One-agency rule:** from the other agency, a demo-agency member gets the same words as a new email and is not added; the demo admin inviting the other owner, the same |
| AGY-041 | PASS | C 1440, C 390 | To Admin, then back to Staff: announced, held after reload; the new admin can open Team |
| AGY-042 | PASS | C 1440, C 390 | Save clients → the member's switcher shows only Trifecta Funding (Demo); another client says "You do not have access to this client" |
| AGY-043 | PASS | C 1440, C 390 | Asks first ("Their account stays…"); gone and announced; gone after reload. F16 |
| AGY-044 | PASS (F04) | C 1440, C 390; F, W 1440 | Admin: read only ("Only an owner can change plans and prices"). Owner (non-demo): name and fee typed. Lines ≠ fee refused: "The line prices add up to $497.00; the monthly fee is $529.00. Make them equal." Add a group puts focus in its title. Typed group and line. Remove group asks "Yes, remove / No". Saved; held after reload. A bad reply email refused. The client's fee unchanged. F, W: typed, "Unsaved changes" shown. F04 |
| AGY-045 | PASS (F05) | C 1440, C 390 | Who, Client, Area by keys; From typed; the URL keeps the filter; Older and Newer entries. Invite, role and removal under Team. F05 |
| AGY-046 | PASS | C 1440, C 390 | Non-demo: "11 added; 0 already loaded, left as they are." Note: this page stays in the menu although Renan said "no state warnings" (2026-11-07) |
| AGY-047 | PASS | C 1440, C 390 | Owner, non-demo. Empty: "Use a date", "Say what happened". Recorded with the notices and their basis. Edit → "Saved the incident." |
| AGY-048 | PASS | C 1440, C 390 | Record notices sent → date typed → "Saved the notices."; "Sent Nov 10, 2026" after reload. A note for counsel, not a finding: TX 300 listed no Texas notice |
| AGY-049 | PASS | C 1440, C 390 | Empty refused. A pasted URL is kept as its domain. An audit of that site: "This site asked not to be read." Remove asks, then removes |
| AGY-050 | PASS (F11, F20) | C 1440, C 390 | Search "plumb": 1 pack, with a status line. No match: "No pack matches …" with Clear the search. Use for a new client preselects HVAC |
| AGY-051 | PASS | C 1440, C 390 | Version 20, On this page jumps (`#workflows`), sections in plain words. Only one version, so no Versions list |
| AGY-060 | PASS | C 1440, C 390 | Own account. Empty refused. Website, name, city typed; industry by keys. Find on Google: "Demo: Google is not searched for demo prospects." Not on Google. Started; "Every automated check has finished. 2 checks wait on a person." |
| AGY-061 | VENDOR | C 1440, C 390 | Demo audit: "Demo: Google data is not fetched for demo prospects." Audits run only in the own account, which is the demo agency here |
| AGY-062 | PASS | C 1440, C 390 | Test call logged: after hours, rang out. No call back yet makes the task "Audit: check for a call back". No Test text section (the account cannot text) |
| AGY-063 | PASS | C 1440, C 390 | Ads check with counts typed: "Saved. The findings are updated." No reviews or social section: no listing and no social links on this prospect |
| AGY-064 | PASS | C 1440, C 390 | PNG chosen on the call form; View screenshot shown and opens a new tab |
| AGY-065 | PASS | C 1440, C 390 | Dismiss with no reason: "Say why, in 3 to 300 characters"; with one, dismissed; Open again (under Dismissed) brings it back |
| AGY-066 | PASS | C 1440, C 390 | Answers typed, Save draft; Save and finish too early lists 3 fixes; after reload "In progress… Continue the interview / Clear" |
| AGY-067 | PASS | C 1440, C 390 | Freeze report → "Reviewed … The report is frozen." |
| AGY-068 | PASS | C 1440, C 390 | The printed report with Download PDF; the dismissed gap left out; estimates say "Not a promise" |
| AGY-069 | PASS | C 1440, C 390 | Asks ("The company and its deal stay"); deleted; list empty again |
| AGY-070 | PASS | C 1440, C 390 | Demo deal 140, read only: Open the audit, Print report, and Run again (a New audit with the website filled in) |
| AGY-071 | PASS | C 1440, C 390 | Costs this month, for owner and admin (the panel says owners and admins; the map said owner only) |
| AGY-080 | PASS | C 1440, C 390 | Six steps. Next with nothing gives "3 things to fix". Texas counties disabled: "Texas needs registration first". Preview: "The preview stopped. Try again in a minute." (open map data on a dead port), nothing written. Start refused: "Clear Check these before starting the run." Save as draft lists a Draft. Start after clearing: Running |
| AGY-081 | PASS | C 1440, C 390 | Duplicate gives "(copy)"; Edit setup; Leads. Pause → Paused, Resume → Running, Stop asks ("A stopped run cannot run again") → Done. No status line on these, only the state word changes |
| AGY-082 | PASS | C 1440, C 390 | Demo leads, put back after. Search, Trade filter. Approve only after Read email. Skip asks why. Approve all shown counts the shown ones |
| AGY-083 | PASS (F15) | C 1440, C 390 | Licence with no board: stopped by the box's own required rule. Board and number typed → "… kept"; the licence is stored as a fact. F15 |
| AGY-084 | PASS | C 1440, C 390 | Demo lead page, read only: facts, why it is ready, phone, LinkedIn link |
| AGY-085 | BLOCKED | none | No QA3 lead reaches Ready: the first-email writer is the model on a dead port. Do not contact, Do not call and Erase on a demo lead cannot be put back |
| AGY-086 | BLOCKED | C 1440, C 390 | "Nothing to review": drafts come from the model |
| AGY-087 | PASS | C 1440, C 390; F, W 1440 | Demo first email: typed into a sentence box in all 3 browsers. "Rules check: 2 problems / Fact check: passed". Not saved, to keep the demo intact |
| AGY-088 | PASS | C 1440, C 390 | LinkedIn note page builds from phrases: "Rules check: passed". Mark sent and Log reply not pressed (demo lead) |
| AGY-089 | BLOCKED | C 1440, C 390 | "No replies yet": replies come from the outreach mailbox poll (Google) |
| AGY-090 | BLOCKED | none | No reply to answer; Draft the answer needs the model |
| AGY-091 | PASS | C 1440, C 390 | Own Sending today: mailbox, cap 25/100, window, nothing waiting. Pause and Resume run shown for running runs. Resume mailbox, Move to, Keep or Retire domain and gate 2 need a mailbox or domain problem: not reached |
| AGY-092 | PASS | C 1440, C 390 | Funnel, costs (entered and measured), budgets. No suggestion to use or ignore yet |
| JOB-AGY-1 | VENDOR | C 1440, C 390 | The audit worker finished the checks. The site reader and the speed test are dead ports ("audit kick failed … TEST_OVERRIDE_IN_PRODUCTION" in the server log) |
| JOB-AGY-2 | BLOCKED | none | Imports (open map data, licence files) are dead ports; the preview says so |
| JOB-AGY-3 | BLOCKED | none | Scheduled for the 2nd of the month, by an email vendor |
| JOB-AGY-4 | PASS | C 1440, C 390 | The errors list on HQ (non-demo platform owner) |
| SET-001 | PASS (F10) | C 1440, C 390 | 23 pages listed; every Settings address opens. F10 |
| SET-002 | PASS (F09) | C 1440, C 390 | "(312) 555-0188" taken and stored as +13125550188. Time zone saved. Another location added. All held after reload |
| SET-003 | PASS | C 1440, C 390 | Times typed. Overlapping Saturday hours refused: "These hours overlap other hours that day". Saved and held after reload (Mon 07:30–17:30, Sat 13:00–15:00) |
| SET-004 | PASS | C 1440, C 390 | Yearly closed day added. To before From: "End on or after the first day". Once range saved; Delete asks |
| SET-005 | PASS | C 1440, C 390 | Search, Type filter by keys. Copy link (the copied link answers 200), Copy embed code (an iframe). Turn off/on, Duplicate ("off until you turn it on"), Delete asks. Tabs by arrow keys + Enter |
| SET-006 | PASS (F12) | C 1440, C 390 | Personal (link name follows the name, 45 min, 30 days) and round robin (2 people, a priority) made and listed. Class: "Booking for this type opens soon". F12 |
| SET-007 | PASS | C 1440, C 390 | "1,249.50" taken. Move up held after reload. Archive, then Delete asks. Deposit choice off with words until a payment provider is connected |
| SET-008 | PASS (F09) | C 1440, C 390 | New schedule starts from the business hours. Special date added, edited, deleted (asks). Schedule deleted (asks) |
| SET-009 | PASS | C 1440, C 390 | Group made; its page answers 200 and lists its calendars; Turn off; Delete asks |
| SET-010 | PASS | C 1440, C 390; F, W 1440 | Status added; a duplicate name refused; Move up held after reload; rename; Remove asks |
| SET-011 | PASS | C 1440, C 390 | Week starts Monday, 30 minutes, Google busy off: saved, held after reload and in the database |
| SET-012 | PASS | C 1440, C 390 | "Busy times from Google are off for this business…" No Reconnect while Google is not connected |
| SET-013 | PASS | C 1440, C 390 | Own hours edited (Tue to 3 PM) and saved. Staff see only "Set your hours" |
| SET-014 | PASS (F13) | C 1440, C 390; F, W 1440 | Email kinds and "Also tell me" held after reload. Demo: "it sends no texts". Non-demo: "Texts to the team start once this business's texting registration is approved." So Text me a code was not offered: the code part is BLOCKED |
| SET-015 | VENDOR | C 1440, C 390 | "A demo client never connects to an outside account." |
| SET-016 | PASS | C 1440, C 390; F, W 1440 | Pipeline added. Stages added by type. Rename and Move up. **Mouse drag moves a stage in all 3 browsers** (held after reload). Only won stage: "…cannot be deleted. Rename it instead." Stage with a deal: "Move the 1 deal out of this stage first." Board shows it |
| SET-017 | PASS | C 1440, C 390; F, W 1440 | A bad key is named. Dropdown with typed options added. Key and type locked after. Up/Down held. The contact form offers it |
| SET-018 | PASS (F08) | C 1440, C 390 | Tag added (opens from "Add tag"); offered in the contacts filter; Remove → "Removed tag …". F08 |
| SET-019 | PASS | C 1440, C 390 | Suggested rules. 15 points, "take away", a switch: held after reload. "ten": "Enter a whole number from 1 to 100…" |
| SET-020 | FAIL (F02) | C 1440, C 390 | Demo: "A demo client never connects to an outside account." Non-demo: 500 and "Could not reach the server. Check your connection and try again." |
| SET-021 | PASS | C 1440 | Non-demo (Resend marked connected by SQL): "Use this client's email for agency alerts and the monthly results" sets the agency's alert client; the Results page then names that client's email account |
| SET-022 | FAIL (F02) | C 1440, C 390 | Demo words as SET-020; non-demo: the same 500 and words |
| SET-023 | VENDOR | C 1440, C 390 | Demo words; non-demo goes to connect.stripe.com (stopped here) |
| SET-024 | VENDOR | C 1440, C 390 | Keys typed. Non-demo: "Authorize.net did not answer. Try again in a minute." Demo: the demo words |
| SET-025 | VENDOR | C 1440, C 390 | "Calendly did not answer. Try again in a minute." |
| SET-026 | VENDOR | C 1440, C 390 | Typed SID and token: "Twilio did not answer…". Connected by SQL: Manage shows the details; Disconnect → "Disconnected. We deleted the saved Auth Token…" |
| SET-027 | BLOCKED | none | The registration form comes after a real Twilio account check |
| SET-028 | BLOCKED | C 1440, C 390 | "Still needed: Connect GoHighLevel first, in Settings → GoHighLevel." |
| SET-029 | VENDOR | C 1440, C 390 | "Resend did not answer. Try again in a minute." |
| SET-030 | PASS | C 1440, C 390 | Zapier and Make: address and key shown once; "Waiting for a test lead. Press “Test step” in Zapier."; Check again |
| SET-031 | PASS | C 1440, C 390 | Inbound webhook created: address and secret shown once, not after reload. Mapping saved: "Saved QA3 agency Form …". A signed POST was not sent |
| SET-032 | PASS | C 1440, C 390 | An http address refused: "Use an https address on the standard port…". Created; secret shown once |
| SET-033 | VENDOR | C 1440, C 390 | Send an invite link on Google and Stripe: "A demo client never connects to an outside account." Not tried on a non-demo client |
| SET-034 | PASS | C 1440, C 390 | A wider window refused: "You can make the window shorter, not longer." Rules saved and held |
| SET-035 | PASS | C 1440, C 390 | No reason refused. Paused with the reason, which the workflows page shows. Resume |
| SET-036 | PASS (F14) | C 1440, C 390 | Saved and held with https links. F14 |
| SET-037 | PASS | C 1440 | Twilio disconnect (above); the card turns to Not connected |
| SET-038 | PASS | C 1440, C 390 | Rename → "Renamed to …"; Make default held. Calls abroad: an admin reads the rule |
| SET-039 | VENDOR | C 1440, C 390 | "Twilio did not answer. Try again in a minute." |
| SET-040 | PASS (F01, F18) | C 1440, C 390 | A number abroad refused with words. "(312) 555-0177" refused: F01. +1 saved: F18 |
| SET-041 | PASS | C 1440, C 390 | "Checklist ready for (312) 555-0166." Mark done shows who and when after reload. A note added |
| SET-042 | PASS | C 1440, C 390 | Owner, own account: file and typed date → "Uploaded 3 numbers for area code 312." Counts until Dec 13 (removed after) |
| SET-043 | PASS | C 1440, C 390 | Added, edited, held after reload. Delete needs a second press ("Delete?") |
| SET-044 | PASS | C 1440, C 390 | Demo: "Demo businesses do not use AI replies." Non-demo with no AI: "This business's plan has no AI." With the AI add-on (SQL): Suggest a reply on, held after reload; Auto-pilot locked until 20 suggestions |
| SET-045 | PASS | C 1440, C 390 | Both; a bad cell refused; "(312) 555-0199" saved and held. "No microphone was found…" (headless) |
| SET-046 | PASS | C 1440, C 390 | Question and note added. A price refused ("Answers can't hold prices…"). Turn off, Edit, Remove asks. Characters used shown |
| SET-047 | FAIL (F02) | C 1440, C 390 | Add page: 500 and "Could not reach the server. Check your connection and try again." |
| SET-048 | PASS | C 1440, C 390 | Two gaps listed. A price answer refused. Answer saved: "Answer added. It is used from the next call or text." Dismiss. Database: answered, dismissed |
| SET-049 | VENDOR | C 1440, C 390 | "Domain added. The records could not be looked up just now. Try again in a minute." |
| SET-050 | BLOCKED | C 1440, C 390 | Connect a mailbox needs a domain whose records pass (DNS dead), then Google sign-in |
| SET-051 | PASS | C 1440, C 390 | Mode Off, postal address: saved and held. Stop all / Turn sending back on |
| SET-052 | PASS | C 1440, C 390 | Dollars an hour and costs saved and held. The seed test and spam rate rows were read, not recorded |
| SET-053 | PASS (F07) | C 1440, C 390 | 3 samples and Do saved: "Voice saved…". Reset asks, then clears. F07 |
| SET-054 | PASS | C 1440, C 390 | Read only: sources, facts, credits |
| SET-055 | PASS | C 1440, C 390 | Only "Manual (cash, check)" is offered with no provider connected; saved |
| SET-056 | PASS | C 1440, C 390 | A prefix with a space refused. Prefix, due days, state, business name and phone: saved and held after reload |
| SET-057 | PASS | C 1440, C 390 | Rate added; the same name refused; 120% refused ("at most 30") |
| SET-058 | PASS | C 1440, C 390 | Flat $25, 7 days of grace, every 30 days, 3 times: held after reload; back to none |
| SET-059 | PASS | C 1440, C 390 | Coupon "$10.00 off, 0 of 50, once per customer" added ("It is on."); Turn off |
| SET-060 | PASS | C 1440, C 390 | "1,299.00" taken and listed; removed |
| SET-061 | PASS | C 1440, C 390 | Money access given and taken back, announced. Staff cannot open Access |
| SET-062 | PASS (F19) | C 1440, C 390 | Growth: add-ons and one-time setup shown; AI Pro included; saved |
| SET-063 | PASS | C 1440, C 390 | Owner: the own-account switch saved; menu gains Audits and Prospecting; Settings gains Sending and Data sources |
| SET-064 | PASS (F03) | C 1440, C 390 | A bad Stripe ID refused ("starts with cus_"). "1,097.50" refused: F03. 1097.50, 12 months, a typed start date and notes: held after reload |
| SET-065 | FAIL (F02) | C 1440, C 390 | Test with no token: clear words. With a token, Test and Save: 500 and "Could not reach the server…" |
| SET-066 | BLOCKED | C 1440, C 390 | "GoHighLevel is not connected. Connect GoHighLevel first." |
| JOB-SET-1 | BLOCKED | none | The GHL sync worker needs a connection |
| JOB-SET-2 | BLOCKED | none | The Calendly webhook is signed by the vendor |
| JOB-SET-3 | VENDOR | C 1440, C 390 | Check again on the Twilio, Resend and domain cards: the vendor's words |

## 2. Findings

Shots are under `LEDGER\design\qa-3\shots\agency\`. Firefox and WebKit shots start with `firefox-` or `webkit-`. File:line is from release-1 at `137a094c`. No finding here is Broken.

### Confusing

**AGY-F01. Confusing: two phone boxes refuse a US number as people write it.**
- Items: AGY-026, SET-040.
- Pages: `/clients/new` (Location phone); Settings → Phone numbers → Call settings (Forward to).
- Steps: in New client, type a name, pick a time zone and pack, type Location phone `(720) 555-0142`, then press Create client. The same in Forward to: `(312) 555-0177` → Save call settings.
- What happened: "Use international format, for example +14155550123" and "Enter the number with + and the country code, like +13125550100". Only `+17205550142` is taken. Elsewhere the same number is taken and stored as E.164: Settings → Locations (the same "location phone"), My calls, contacts.
- Should: take a US or Canada number as typed and store E.164, as Locations does.
- Shots: `new-client-us-phone-390.png`, `call-settings-1440.png`.
- Console: clean.
- Code: `src/lib/actions/clients.ts:18` (an E.164-only regex); `src/lib/actions/connections.ts:1193` (`forwardNumber`).
- Fix: use the shared `phone` schema (`src/lib/actions/common.ts:448`), which Locations already uses.

**AGY-F02. Confusing: when a connector cannot start, five actions answer with a server error and "Could not reach the server. Check your connection and try again."**
- Items: SET-020 and SET-022 (non-demo), SET-047, SET-065.
- Pages: Settings → Connections (Connect Google, Connect Business Profile); Settings → GoHighLevel (Test connection, Save connection); Settings → Knowledge (Add page).
- Steps (non-demo client): press Connect Google. Or type a Location ID and a token, then press Test connection. Or type a page address, then press Add page.
- What happened:
  - The action throws `ProviderError TEST_OVERRIDE_IN_PRODUCTION` and the request gets a 500.
  - The screen blames the person's own connection.
  - The other cards catch the same refusal and say "Authorize.net / Calendly / Twilio / Resend did not answer. Try again in a minute."
  - The trigger here is the dead-port setup. In production the same path runs whenever a connector refuses to start (a misconfigured key or address).
- Should: say the service could not be reached, in the card's words, as the other cards do.
- Shots: `vendor-SET-020-1440.png`, `vendor-ghl-1440.png`, `knowledge-page-1440.png`.
- Console: `Failed to load resource: the server responded with a status of 500` on …/settings/connections and …/settings/receptionist-knowledge.
- Server log: "GOOGLE_BASE_URL is a test-only setting… ⨯ Error [ProviderError]: TEST_OVERRIDE_IN_PRODUCTION".
- Code:
  - `src/lib/actions/connections.ts:320` (`startGoogleConnect`: the OAuth URL is built after the try);
  - `connections.ts:456` (`findGbpLocations`);
  - `src/lib/actions/ghl.ts:61` (`ghlFailure` rethrows an unknown provider code);
  - `src/lib/actions/receptionist-knowledge.ts:147` (`readPage(reader(), …)` with no catch).
- Fix: catch `ProviderError` in these four actions and return "<Service> did not answer. Try again in a minute." (`connections.ts:451` already has Google's words).

**AGY-F03. Confusing: Billing's Monthly fee refuses "1,097.50".**
- Items: SET-064.
- Page: Settings → Billing.
- Steps: type `1,097.50` in Monthly fee ($), then Save billing.
- What happened: "Enter an amount like 497 or 497.50". On the same client, Services' price takes "1,249.50" and Saved items take "1,299.00".
- Should: take the thousands comma and a leading $ everywhere.
- Shot: `billing-1440.png`.
- Code: `src/lib/actions/billing.ts:39` calls `toCents` on the raw text, the same root as CRM-F05.
- Fix: as CRM-F05, strip `$` and `,` inside `toCents` (`src/lib/money.ts:13`).

**AGY-F04. Confusing: unsaved Plans and prices are lost without a question on reload or leaving.**
- Items: AGY-044 (C, F, W).
- Page: `/agency/offer` (owner).
- Steps: press Edit Growth, type in Name, press Add a group, type a title. The save bar says "Unsaved changes". Then reload, or click another menu item.
- What happened: the page reloads with no "Leave site?" question, and the typed work is gone. It is a long form, nested groups, 10 minutes by HQ's own estimate.
- Should: ask before leaving with unsaved changes, as the auto-save forms do.
- Shots: `offer-typed-chromium.png`, `firefox-offer-typed-firefox.png`, `webkit-offer-typed-webkit.png`.
- Code: `src/components/offer-form.tsx` has no `beforeunload`; `src/components/use-auto-save.ts:170` has one.
- Fix: add the same `beforeunload` guard while the save bar shows unsaved changes.

**AGY-F05. Confusing: the audit log shows database words.**
- Items: AGY-045, AGY-029.
- Page: `/agency/audit`.
- Steps: Area Settings → open "Show changes" on a client row; or toggle the monthly results email and open the log.
- What happened:
  - "status: archived → active", "deleted_at: 2026-11-12T12:41:20.851481+00:00 → (empty)", "deleted_from_status: active → (empty)".
  - The results-email switch is logged as "Another change".
  - About reads "Agencies #9".
- Should: name each field and action in words ("Restored from Deleted on Nov 12, 2026, 12:41 PM"; "Turned on the monthly results email").
- Shots: `audit-log-1440.png`, `audit-team-1440.png`.
- Code: `src/app/(app)/agency/audit/page.tsx:159` prints `change.field` and the raw values; `src/lib/audit/labels.ts:188` falls back to "Another change".
- Fix: a label per field in `auditDiff`, dates through the app's date format, and labels for the missing action codes.

**AGY-F07. Confusing: Writing voice with 2 samples says "Each sample needs at least 20 characters".**
- Items: SET-053.
- Page: own account → Settings → Sending → Writing voice.
- Steps: type two samples of 70 characters, leave Sample 3 empty, then Save voice.
- What happened: "Each sample needs at least 20 characters". The real rule is "at least 3 samples".
- Should: "Give at least 3 sample emails" (that message exists).
- Shot: `sending-1440.png`.
- Code: `src/lib/actions/review.ts:161`. The empty third box fails `min(20)` before the array's `min(3)`.
- Fix: drop empty samples before the check.

### Ugly

**AGY-F08. Ugly: Settings → Tags lists the stored keys ("new_lead", "estimate_sent", "do_not_contact").**
- Items: SET-018.
- What happened:
  - Everywhere else these read "New lead", "Estimate sent".
  - A tag typed here is kept as typed ("QA3 agency VIP 1440").
  - A tag typed in a contact's tag picker becomes a key (CRM-F14), so one list can hold both forms.
- Shot: `tags-1440.png`.
- Code: `src/components/tags-editor.tsx:79` prints `{tag}`.
- Fix: show `humanize(tag)` and store new tags in one form.

### Polish

**AGY-F06. Polish: Find anything never says "Nothing matches".**
- Items: AGY-009 (C, F, W).
- What happened: type `zzqqxx`; it says "4 results": the four "Do something" actions, which are always appended.
- Shot: `find-nothing-1440.png`.
- Code: `src/lib/palette.ts:97-108` (`filterEntries` appends the actions).
- Fix: count only matches for the status line, and say "Nothing matches…" when there are none.

**AGY-F09. Polish: raw time zone ids.**
- Items: SET-002, SET-008, SET-011, SET-013.
- What happened: Locations shows "America/New_York". Schedules, Preferences and Edit hours list about 400 zones starting with "Africa/Abidjan". New client already shows "Denver (Mountain)", US first.
- Shot: `locations-1440.png`.
- Code: `src/components/locations-editor.tsx:57-61`, `src/components/calendars/schedules.tsx:179`, `src/components/calendars/preferences.tsx:44`.
- Fix: reuse New client's zone list and words (as CRM-F15).

**AGY-F10. Polish: every Settings page's h1 is "Settings", and six pages open on another heading than their menu name.**
- Items: SET-001.
- What happened: Pipelines → "Service and install"; Fields → "Contact fields"; Tags → "Tag options"; Scoring → "Scoring rules"; GoHighLevel → "GoHighLevel connection"; Sync → "Start a sync".
- Shot: `settings-home-1440.png`.
- Fix: make each page's h1 (or first h2) its menu name.

**AGY-F11. Polish: Industry packs' "Clear the search" drops the focus to the page.**
- Items: AGY-050.
- What happened: the button disappears with the empty result and focus goes to `BODY`.
- Code: `src/components/pack-list.tsx:68`.
- Fix: move focus back to the search box.

**AGY-F12. Polish: the calendar wizard's Next passes "The details" with no name.**
- Items: SET-006.
- What happened: the missing name and link name are named only at Make calendar, which jumps back to step 2.
- Shot: `cal-wizard-no-name-1440.png`.
- Fix: check the step's own fields on Next.

**AGY-F13. Polish: My appointment alerts' "By text" boxes stay on and saveable where texts cannot go.**
- Items: SET-014.
- What happened: on a demo client, and before texting registration, the page says texts are off, yet the boxes can be ticked and saved.
- Shot: `my-alerts-1440.png`.
- Fix: dim them with the reason.

**AGY-F14. Polish: Links in messages refuses `qa3-agency.example.test/book`.**
- Items: SET-036.
- What happened: "Use a link that starts with https://…". New audit takes the same bare form.
- Fix: add `https://` to a bare domain.

**AGY-F15. Polish: Check these' licence number pattern is invalid, so the browser ignores it and logs an error.**
- Items: AGY-083.
- Console: `Pattern attribute value [A-Za-z0-9-]+ is not a valid regular expression … /[A-Za-z0-9-]+/v: Invalid character class` on …/leads?tab=check.
- Code: `src/components/prospecting/check-these.tsx:85`.
- Fix: `pattern="[A-Za-z0-9\-]+"`.

**AGY-F16. Polish: a member removed from the team still signs in to an empty Agency HQ with menus.**
- Items: AGY-043.
- What happened: "0 active clients… No clients are assigned to you yet. Ask an owner or admin", with Industry packs in the menu.
- Fix: a "You are not on a team" page.

**AGY-F17. Polish: an unknown deal answers HTTP 200.**
- Items: AGY-013.
- What happened: `/clients/51/opportunities/99999999` shows the app's "We could not find that page" with status 200. Other not-found pages answer 404.
- Fix: call `notFound()`.

**AGY-F18. Polish: Call settings' saved line prints the raw number.**
- Items: SET-040.
- What happened: "Saved. Calls to +13125558853 are not taken here." The rest of the page writes "(312) 555-8853".
- Code: `src/components/phone-number-settings.tsx:49`.
- Fix: format with the app's phone format.

**AGY-F19. Polish: an HVAC client's Plan lists "Lender matching, submissions and commissions: no monthly price set" among its add-ons.**
- Items: SET-062.
- Shot: `plan-1440.png`.
- Fix: leave a module with no price, or one of another pack, out of the add-on list.

**AGY-F20. Polish: Industry packs shows "Med spa" with no Use button and no reason.**
- Items: AGY-050.
- What happened: it is held (`HELD_PACKS`), so New client does not offer it either. The card does not say why.
- Code: `src/components/pack-list.tsx:188-194` (an empty `<span />`).
- Fix: "Not offered yet" with the reason.

## 3. Counts

- **Items run:** 135 (AGY-001 to 092 with JOB-AGY-1 to 4, SET-001 to 066 with JOB-SET-1 to 3).
  - **PASS 107.** This includes rows with a finding noted, and the partly reached rows AGY-091, AGY-092, SET-031 and SET-052.
  - **FAIL 4:** SET-020, SET-022, SET-047, SET-065 (all F02).
  - **VENDOR 12:** AGY-061, SET-015, SET-023, SET-024, SET-025, SET-026, SET-029, SET-033, SET-039, SET-049, JOB-AGY-1, JOB-SET-3.
  - **BLOCKED 12:** AGY-085, AGY-086, AGY-089, AGY-090, JOB-AGY-2, JOB-AGY-3, SET-027, SET-028, SET-050, SET-066, JOB-SET-1, JOB-SET-2.
  - **DEFERRED 0.**
- **Findings: 20.**
  - Broken 0.
  - Confusing 6: F01, F02, F03, F04, F05, F07.
  - Ugly 1: F08.
  - Polish 13: F06, F09 to F20.
- **EDITOR items in Firefox and WebKit at 1440:** AGY-003, 007, 009, 044, 087, SET-010, 014, 016 (the mouse drag moves a stage in both) and 017. All work in both. F04 is the same in all three.
- **Specs and run log:** `LEDGER\design\qa-3\scripts\agency\` (21 files, `qa3-agency-run-log.txt` is the full log). They were deleted from `release-1\tests\e2e`; `qa3.config.ts` was left there for the other tester.
