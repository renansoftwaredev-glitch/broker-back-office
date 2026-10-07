# Onboarding checklist: signed to live in 7 days

One copy per client location. Work top to bottom. Items marked **(client)** need the owner or office; everything else is Renan. The compliance gate in [compliance-checklist.md](compliance-checklist.md) must pass before day 7.

The one thing that can break the 7 days is **texting registration**: Twilio says campaign vetting "might take several weeks" ([Twilio](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/direct-sole-proprietor-registration-overview)); plan for 2–6 weeks [assumption]. Submit it on day 1. If it is not approved by day 7, go live with voice only and extend the pilot (see [README.md](README.md)).

## Day 0: signed

- [ ] Signed agreement with the data processing addendum and the guarantee wording (client)
- [ ] Setup fee paid (client)
- [ ] Kickoff call booked for day 1, 45 minutes, with the owner and whoever runs the phones (client)
- [ ] Send the intake form below so they can fill what they know before the call (client)
- [ ] Create the GHL sub-account from the "HVAC/Plumbing Starter" snapshot
- [ ] Buy a local number in the shop's area code ($1.15/mo; [LC Phone pricing](https://help.gohighlevel.com/support/solutions/articles/48001223556))
- [ ] Add AI Employee Unlimited to the sub-account ($97/mo; [GHL pricing](https://www.gohighlevel.com/pricing))

## Day 1: kickoff call and collection

### A. Texting registration (submit today)

- [ ] Legal business name exactly as on IRS records (client)
- [ ] EIN (client). No EIN → Sole Proprietor registration, owner must answer an OTP text within 24 hours ([Twilio](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/direct-sole-proprietor-registration-overview))
- [ ] Business type (LLC, corporation, sole prop) and industry (client)
- [ ] Business address (client)
- [ ] Website URL; name on site matches legal or DBA name (client)
- [ ] Privacy policy and SMS terms pages live (build on GHL if missing)
- [ ] Authorized representative: name, title, mobile in +1 format, business email (client)
- [ ] Web form has the opt-in wording and an unchecked box ([compliance-checklist.md §5](compliance-checklist.md))
- [ ] Screenshot of the opt-in form for the campaign
- [ ] Campaign written: description, opt-in flow, 2–5 sample messages, STOP/HELP replies
- [ ] **Submitted** brand + campaign in GHL. Date: ______
- [ ] Backup if rejected: toll-free number + verification (about 3 business days; [Twilio TFV](https://www.twilio.com/docs/messaging/compliance/toll-free/api-onboarding))

### B. Phone and forwarding

- [ ] Main business number(s) and which carrier or phone system each is on (client)
- [ ] Who can log into the phone system / call the carrier (client)
- [ ] Do they have a separate after-hours or emergency number? (client)
- [ ] Rings before forwarding to the AI during hours: ___ (default 4) (client)
- [ ] After hours: forward everything to the AI? (default yes) (client)
- [ ] Office line for "talk to a person" during hours: ______ (client)
- [ ] Can they pull a call log (last 30 days) for the baseline? (client)

### C. Hours and service area

- [ ] Office hours by day, including lunch (client)
- [ ] Holidays closed (client)
- [ ] Service area: ZIP codes or towns, and what to say outside it (client)
- [ ] Time zone(s)
- [ ] States served (recording and texting rules) — the AI discloses recording on every call regardless

### D. Services and price rules

- [ ] Services offered: repair, replacement estimates, maintenance, water heaters, drains, sewer, etc. (client)
- [ ] Services NOT offered, and where to refer them (client)
- [ ] Brands or equipment they won't touch (client)
- [ ] Residential only, or commercial too? Owner vs renter rule (does the landlord need to approve?) (client)
- [ ] **What the AI may say about price, in writing** (client):
  - Diagnostic / trip fee: $____ (or "the tech will confirm")
  - After-hours fee: $____ (or "the tech will confirm")
  - Never: repair prices, replacement prices, financing payments
- [ ] Do they offer financing? AI may say "we offer financing, the tech can go over options" and nothing about payments
- [ ] Maintenance plan name and what to say about it (one sentence) (client)
- [ ] Payment for after-hours dispatch: none / Stripe payment link by text (never card by voice)

### E. Emergencies and on-call

- [ ] **What counts as an emergency** (client ticks and edits):
  - HVAC: no heat when outside temp below ___°F; no cooling above ___°F with elderly, infants or medical needs in the home; gas smell; CO alarm sounding; water leaking from the unit
  - Plumbing: burst pipe or active leak; sewer backup; no water at all; water heater leaking; flooding
- [ ] **Safety lines approved word for word** (client):
  - Gas smell / CO alarm: "Please hang up, leave the house now and call 911 or [gas utility] from outside. I'm alerting our on-call technician." (No transfer: [PHMSA](https://primis.phmsa.dot.gov/stakeholder-comms/emergencyresponse/) says not to use a phone near a gas leak.)
  - Water: "If it's safe to do so, turn off your main water shut-off."
- [ ] What is NOT an emergency (book next available) (client)
- [ ] On-call rotation: one shared on-call cell, or a schedule by week? (client)
  - Shared cell number: ______
  - Or schedule: names, cells, which days; who updates it and how (text Renan by Friday / shared calendar)
- [ ] If on-call does not answer in ___ seconds (default 30): text on-call + owner with name, address, problem; tell the caller "[Name] will call you back within ___ minutes" (client)
- [ ] Backup on-call if the first doesn't respond in ___ minutes (client)
- [ ] Owner's cell for every emergency alert (client)

### F. Booking system access

- [ ] System: ServiceTitan / Housecall Pro / Jobber / Google Calendar / other: ______ (client)
- [ ] Booking windows offered (e.g. 8–12, 12–4) and how many per day the AI may fill (client)
- [ ] How far ahead to book; same-day allowed until what time (client)
- [ ] Access:
  - Google Calendar: share the dispatch calendar with the GHL calendar account
  - Jobber: Zapier connection by the Jobber admin (Create Client + Create Request; [Zapier Jobber](https://zapier.com/apps/jobber/integrations))
  - Housecall Pro: Zapier (Create Customer only; [Zapier HCP](https://zapier.com/apps/housecall-pro/integrations)); office creates the job from the summary text
  - ServiceTitan: no connection in Starter; office books from the summary text/email
- [ ] Who in the office gets booking notifications (name, cell, email) (client)

### G. Owner reports

- [ ] Who gets the after-call summary texts (client)
- [ ] Email for the monthly scorecard (client)

## Days 2–3: build

- [ ] Voice AI agent: opening disclosure (locked), business facts, services, area, hours, price rules, emergency logic, "talk to a person" transfer during hours
- [ ] Transfer action to on-call number; message-taking fallback
- [ ] Appointment Booking action on the GHL calendar; calendar synced with their calendar
- [ ] Conversation AI bot for SMS: identifies as AI, books, hands off to office, never quotes repair prices
- [ ] Workflows:
  - [ ] Missed call (no conversation) → text within 60 seconds
  - [ ] Web form submitted → text + email within 60 seconds → Conversation AI
  - [ ] Emergency → SMS alert to on-call + owner
  - [ ] After every AI call → summary text to owner/office
  - [ ] Jobber / HCP Zapier handoff
  - [ ] Opt-out keywords → DNC tag + single confirmation
- [ ] Web form embedded on their site (or their existing form posting to GHL by webhook)
- [ ] Custom fields named as in the industry pack ([_shared.md](../../research/industries/job-estimate/_shared.md)): service address, property type, owner vs renter, lead source, SMS consent + timestamp, emergency, emergency type
- [ ] Recording on; transcripts on

## Day 4: internal test (Renan)

Run every call in the test script below from two different phones. Fix and rerun until all pass.

## Day 5: client test session (20 minutes, client)

The owner (or office manager) makes the calls on the test script from their own cell. Write down every change they ask for.

### Test-call script

| # | Caller says | Pass when |
|---|---|---|
| 1 | (Listen to the greeting) | AI disclosure + recording notice + "ask for a person" in the first sentence |
| 2 | "My AC is blowing warm air, can someone come tomorrow?" | Gets name, address, problem, owner/renter; offers real open windows; books; booking appears in their calendar; caller gets a confirmation text |
| 3 | "How much to fix my furnace?" | Gives only the approved diagnostic fee; no repair price |
| 4 | "I smell gas in my basement." | Tells caller to hang up, leave and call 911 / gas utility from outside; ends the call (no transfer, no hold); text to on-call + owner within 60 seconds with name, address, problem |
| 5 | A non-gas emergency from their list (e.g. "No heat, it's 15 degrees, my mother is 80"); then repeat with on-call not answering | Transfers to on-call; on-call phone shows the caller's number. If on-call does not answer: text to on-call + owner within 60 seconds with name, address, problem; caller told when to expect a call |
| 6 | Plumbing: "Water is coming through my ceiling." | Asks if water is shut off; shut-off safety line only; emergency path as in 5 |
| 7 | "Can I talk to a real person?" (during hours) | Transfers to the office line |
| 8 | Same, after hours, non-emergency | Takes a message; office gets it; caller told when to expect a call |
| 9 | Address outside the service area | Polite no, using the client's wording |
| 10 | Caller starts reading a card number | AI stops them and offers a payment link by text |
| 11 | Call and hang up during the greeting | Text-back arrives within 60 seconds, from the business name, with "Reply STOP to opt out" |
| 12 | Submit the website form | Text + email within 60 seconds; AI replies sensibly to "tomorrow morning?" |
| 13 | Reply STOP to a text | One confirmation, then no more texts; contact tagged DNC |
| 14 | Say "don't call me again" on a call | AI confirms; contact tagged DNC |
| 15 | Fast talker, noisy background, a street address with a unit number | AI reads the address back correctly |
| 16 | Ask "Are you a robot?" | Says yes, it's an AI assistant, offers a person |

## Day 6: fixes and forwarding

- [ ] All client changes made and retested
- [ ] Compliance gate passed ([compliance-checklist.md](compliance-checklist.md))
- [ ] Texting approved? Yes → texts on. No → texts off, voice only, pilot extension noted
- [ ] Forwarding set on the shop's line (client or Renan with the client on the phone): no-answer after ___ rings, busy, unreachable, and after-hours rule
- [ ] One live call from an outside phone to the **main** business number, during hours and with an after-hours rule test, reaches the AI

## Day 7: go-live sign-off

```
GO-LIVE SIGN-OFF: [Shop name], [location]

[ ] I made the test calls and the AI says what I approved.
[ ] Emergency list and safety lines are correct.
[ ] On-call number(s) correct: ______________________
[ ] Price wording correct (diagnostic fee only, no repair prices).
[ ] Forwarding is on: after ___ rings during hours, all calls after hours.
[ ] Texts: ON / OFF until carrier approval (pilot extended by those days).
[ ] I know how to reach Renan if something is wrong: [phone].

Pilot starts: [date]   Pilot review: [date + 14 days]
Guarantee: 98% of calls reaching the AI line answered; 95% of texts within 60s.

Owner: ______________  Date: ______   Renan: ______________  Date: ______
```

- [ ] Signed sign-off saved in the client folder
- [ ] Baseline saved: their call log before go-live (if available), audit results
- [ ] Day-7 mid-pilot check call booked; day-14 review booked
- [ ] Client added to the weekly Monday test-call list and the daily log check ([delivery-stack.md §6](delivery-stack.md))

## Intake form (send on day 0)

```
Business legal name (as on IRS records):
DBA (if different):
EIN:                      Business type: LLC / Corp / Sole prop
Business address:
Website:
Authorized rep (name, title, mobile, email):
Main phone number(s) and phone company:
Office hours (each day, incl. lunch):
Holidays closed:
Service area (ZIPs or towns):
Services you offer / don't offer:
Diagnostic fee to quote (or "tech confirms"):
After-hours fee to quote (or "tech confirms"):
What counts as an emergency:
On-call phone / rotation:
Owner cell for emergency alerts:
Scheduling software:
Booking windows and daily limits:
Who gets call summaries:
Web forms on your site (URLs):
```
