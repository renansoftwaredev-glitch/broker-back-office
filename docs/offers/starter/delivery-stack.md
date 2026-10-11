# Delivery stack: how to deliver Starter now

## 0. Delivery options (updated 2026-10-10, approved with [pricing.md](../pricing.md))

**Trifecta has no GoHighLevel (GHL) agency account.** An earlier version of this file assumed one (a shared agency plan, the AI Employee and phone usage on Trifecta's bill). Every client is delivered one of three ways ([pricing.md §6](../pricing.md)):

| Option | Client pays Trifecta | Client also pays | Use when |
|---|---|---|---|
| **A. Trifecta CRM** | Starter $497/mo + setup (AI Plus included; AI Pro $47 more) | its own Twilio (about $31/mo for a 5-truck shop) and its own card processor | the modules the client needs are live in our app; today only the CRM is, so A waits module by module |
| **B. The client's own GHL account** (we build and maintain inside it) | a one-time build ($997–$5,997 by scope; $1,497 at Starter level) + an optional care plan ($297 or $697/mo) | GHL directly: its plan ($97/mo Starter holds one business), AI Employee ($50 or $97), phone and email usage | **today's way to deliver this offer**; the client already runs on GHL, wants to own the platform, or needs a feature we have not shipped |
| **C. Services only** | each service on its own, for example the receptionist at $297/mo + $997 setup | its own tools | the client will not leave its system of record, or needs one fix |

**Recommendation for Starter today: option B,** with GoHighLevel Voice AI + Conversation AI on the client's own AI Employee Unlimited plan ($97 a month, paid by the client to GHL). Keep Retell AI as the fallback voice engine if GHL Voice AI fails the test-call checklist. Do not use Vapi for Starter. Under B, Trifecta's cost is people time only: builds run at a 50% margin and care plans at 54–55% ([pricing.md §6](../pricing.md)).

What the client pays GHL for a typical 5-truck shop under option B: about **$232 a month** ($97 plan + $97 AI Employee + about $38 of phone, text, A2P and Zapier usage) [computed from §5, with the client's own $97 plan in place of the agency-plan share], plus our care plan if it takes one.

Every number is labeled: a link = sourced, **[assumption]** = chosen input, **[computed]** = arithmetic. Prices checked by WebFetch on October 7, 2026 unless noted.

## 1. What the stack has to do

| Job | Needed for |
|---|---|
| Answer inbound calls with an AI voice, 24/7 | Receptionist |
| Transfer a live call to the on-call tech's cell | Emergencies |
| Book a time window into a calendar the shop already uses | Booking |
| Send an SMS within 60 seconds of a missed call or a web-form submit | Text-back, web leads |
| Hold an SMS conversation with AI until booked | Web leads |
| Registered business texting (A2P 10DLC or verified toll-free) | All texts |
| Logs of every call and text with timestamps | Owner reports, the guarantee, ROI proof |
| Reusable across clients | Margin |

## 2. The three options compared

| | **GHL Voice AI + Conversation AI** | **Retell AI** (voice) + GHL (texts, CRM) | **Vapi** (voice) + GHL (texts, CRM) |
|---|---|---|---|
| AI voice cost per minute | **$0 extra on AI Employee Unlimited** ($97/mo per sub-account, "Unlimited Voice AI (inbound, outbound, and widget)", fair use) ([HighLevel AI pricing](https://help.gohighlevel.com/support/solutions/articles/155000006652), Sept 28, 2026). Pay-per-use without the plan: engine $0.045 + TTS $0.015–$0.170 + LLM tokens (same source) | $0.055 infra + $0.045 LLM (GPT-4.1) + $0.015 TTS + $0.015 Twilio = **$0.13/min** ([Retell pricing](https://www.retellai.com/pricing)). LLM ranges $0.0016 (GPT-5 nano) to $0.16 | $0.05 hosting + $0.0095–$0.0099 STT + $0.0077–$0.0452 LLM + $0.0146–$0.0238 TTS + $0–$0.014 telephony. Vapi's own estimate: **$82–$129 per 1,000 min** ([Vapi pricing](https://vapi.ai/pricing)) |
| Phone line cost | Local number $1.15/mo; inbound $0.01165/min (includes forwarding leg); outbound $0.0166/min; recording $0.0025/min ([LC Phone pricing](https://help.gohighlevel.com/support/solutions/articles/48001223556), Sept 29, 2026). "Phone System charges still apply to all phone calls regardless of plan" ([HighLevel AI pricing](https://help.gohighlevel.com/support/solutions/articles/155000006652)) | Number $2/mo; Twilio included in the $0.13 above ([Retell pricing](https://www.retellai.com/pricing)) | Vapi numbers free on the telephony line; Twilio $0.014/min; Telnyx $0.0055/min ([Vapi pricing](https://vapi.ai/pricing)) |
| Fixed fees | AI Employee $97/sub-account (or $50 with 100 voice minutes) ([GHL pricing](https://www.gohighlevel.com/pricing)) + the client's own GHL plan ($97 Starter), all paid by the client | None; 20 concurrent calls free, then $8/concurrency/mo ([Retell pricing](https://www.retellai.com/pricing)) | Core $29/mo (10 concurrent calls, 5 numbers); Pro $999/mo minimum ([Vapi pricing](https://vapi.ai/pricing)) |
| Setup effort per client | **Lowest.** Agent, SMS, workflows, calendar and A2P registration live in one sub-account. Voice AI agents, Conversation AI, workflows and calendars all copy over in a snapshot ([Snapshots overview](https://help.gohighlevel.com/support/solutions/articles/48000982511-snapshots-overview)), so the second client is mostly fill-in [assumption: 4–6 hours per client after the first] | Medium. Build the agent in Retell, connect it to GHL with Retell's native GHL integration ([Retell integrations](https://www.retellai.com/integrations)), and still run texts in GHL. Two systems to maintain | Highest. API-first; you configure tools, destinations and webhooks yourself ([Vapi transfer docs](https://docs.vapi.ai/call-forwarding)). Fits a developer, not a one-person sales-led agency |
| Call transfer | Yes: "transfer calls to human agents based on specific conditions you define" ([GHL Voice AI overview](https://help.gohighlevel.com/support/solutions/articles/155000003911), Sept 17, 2026). Warm transfer and transfer to an outside cell number **not confirmed: test it** | **Best documented.** Cold, warm, and "agentic warm" transfer; private whisper message to the tech; dynamic numbers ([Retell transfer docs](https://docs.retellai.com/build/single-multi-prompt/transfer-call)) | Blind (default) and several warm modes; phone numbers or SIP ([Vapi transfer docs](https://docs.vapi.ai/call-forwarding)) |
| Booking: Google Calendar | GHL calendars, with the "Appointment Booking" action in the call ([GHL Voice AI overview](https://help.gohighlevel.com/support/solutions/articles/155000003911)). Two-way Google Calendar sync is a GHL calendar feature **[assumption: verify in the account]** | Cal.com and Calendly native; Google through those ([Retell integrations](https://www.retellai.com/integrations)) | Native Google Calendar tool: check availability, create event ([Vapi Google Calendar](https://docs.vapi.ai/tools/google-calendar)) |
| Booking: Jobber | Through Zapier: Create Client, Create Request, Create Job ([Zapier Jobber](https://zapier.com/apps/jobber/integrations)) | Same, through Zapier or Make | Same, through Zapier or Make |
| Booking: Housecall Pro | Zapier offers only "Create Customer" as an action ([Zapier HCP](https://zapier.com/apps/housecall-pro/integrations)). Full API is on the MAX plan ([Supergood](https://supergood.ai/api-report-card/housecall-pro)). So: book the window in GHL, create the customer in HCP, office creates the job | Same | Same |
| Booking: ServiceTitan | No direct path. Production API is a paid add-on with revocable credentials ([Supergood](https://supergood.ai/api-report-card/servicetitan)). So: AI takes the request, office books it in ServiceTitan | Retell lists ServiceTitan "through automation platform" ([Retell integrations](https://www.retellai.com/integrations)), still needs ServiceTitan API access | Same as GHL |
| Reliability | No SLA found for standard plans. Third-party reports of minor outages every 2–4 weeks, 15 min–4 h ([GHL notes](../../research/cross-cutting/ghl-export-and-competitors.md) §7, unverified) | Not researched | 99% uptime SLA on Pro, 99.9% on Premier ([Vapi pricing](https://vapi.ai/pricing)) |
| Texts and CRM in the same place | Yes | No (GHL for texts) | No (GHL for texts) |

## 3. Why GHL wins for Starter now

1. **Same cost at typical volume, flat at peak.** At 800 AI minutes a month, GHL and Retell cost within $2 of each other. In a heat wave at 1,600 minutes, GHL rises about $11 and Retell about $104 [computed in §5].
2. **One system.** Voice, text-back, web-form reply, calendar, contacts, A2P registration and logs are in one account, the client's own.
3. **Built by hand, from a written recipe.** Snapshots need an agency account, which Trifecta does not have, so each client's agent, Conversation AI bot, workflows and calendar are built inside its account from our written recipe; builds take about 25% more hours than in our own app ([pricing.md §6](../pricing.md)).
4. **Lowest skill needed.** No code. Renan's time goes to selling.

**When to switch a client to Retell:** if GHL Voice AI fails any of these in testing: the live transfer to the on-call cell, the caller ID shown to the tech, response delay that makes callers talk over the AI [assumption: more than about 1.5 seconds], or reading back addresses correctly. Retell connects to the same GHL sub-account, so only the voice part changes.

**Fair-use risk:** "Unlimited usage is subject to HighLevel's Terms of Service, including excessive-use restrictions," with no stated minute threshold ([HighLevel AI pricing](https://help.gohighlevel.com/support/solutions/articles/155000006652)). If HighLevel throttles a client, the fallback is the $50 Growth plan plus pay-per-use, or Retell.

## 4. How a call flows

1. **Default (fast, reversible):** the shop keeps its number. Its phone carrier or VoIP system forwards calls to the client's GHL number **when nobody answers after about 4 rings, when busy, and all calls after hours** [assumption: ring count agreed with the owner]. Forwarding codes differ by carrier; VoIP systems set this in the admin portal.
2. The GHL Voice AI answers with the disclosure line ([compliance-checklist.md](compliance-checklist.md)), qualifies, and either books a window, transfers an emergency to the on-call cell, or takes a message.
3. After the call: a GHL workflow texts the owner a summary, tags the contact, and (for Jobber/HCP) sends the booking through Zapier.
4. **Missed-call text-back:** a workflow sends a text within 60 seconds when a call to the GHL number ends without a conversation (the caller hung up during the greeting, or the line failed).
5. **Web forms:** the site form posts into GHL (GHL form embed, or a webhook from the existing form) → text and email within 60 seconds → Conversation AI keeps the thread going.

**The gap in the default setup:** a caller who hangs up while the shop's own phones are still ringing never reaches GHL, so no text-back. The fix, when the owner agrees, is to publish the GHL number as the main number on the website, Google Business Profile and ads, and let GHL ring the shop first. That also gives a true answer rate for every call. Whether GHL can ring the team first and then hand to Voice AI is **not confirmed: test it** before offering it. Treat this as a month-2 step, since changing the listed number has local-search side effects [assumption].

## 5. Cost of goods per client per month

**Read this first (2026-10-10):** this section was written for a Trifecta GHL agency account, which does not exist. Under option B the client pays every GHL line below itself, with its own $97 plan in place of the "Agency plan share" line (about $232 a month for this shop [computed]); Trifecta pays none of it, and its own cost is people time ([pricing.md §6](../pricing.md)). The "margin at $497" lines below no longer apply; they are kept for the volume and per-minute comparisons.

**Typical shop (5-truck HVAC), all assumptions:**

| Assumption | Value | Label |
|---|---|---|
| Inbound calls a month | 500 | [assumption]; the HVAC pack uses 400 for one contractor and the report uses 600 for a $2M firm |
| Share of calls that reach the AI (missed by staff + after hours) | 40% → 200 calls | [assumption], between CallRail's 14% missed and Invoca's 48% not reaching a person |
| Average AI call length | 4 min → 800 AI minutes | [assumption]; the report's staff-hours example uses 4 minutes |
| Emergency transfers | 20 a month × 3 min = 60 outbound min | [assumption] |
| Text segments (in + out) | 800 | [assumption]: text-backs, web-lead threads, booking confirmations, owner summaries |
| Clients sharing Renan's GHL agency plan | 10 on the $297 Unlimited plan | [assumption]; per-client share method from [The Stack Insiders](https://www.thestackinsiders.com/blog/gohighlevel-pricing-reddit) (Reddit-derived) |

**GHL (recommended):**

| Line | Math | $/month | Label |
|---|---|---|---|
| AI Employee Unlimited | flat | 97.00 | [GHL pricing](https://www.gohighlevel.com/pricing) |
| Agency plan share | $297 ÷ 10 | 29.70 | [GHL pricing](https://www.gohighlevel.com/pricing); [assumption] 10 clients |
| Local number | | 1.15 | [LC Phone pricing](https://help.gohighlevel.com/support/solutions/articles/48001223556) |
| Inbound minutes | 800 × $0.01165 | 9.32 | same |
| Call recording | 800 × $0.0025 | 2.00 | same |
| Transfer legs | 60 × $0.0166 | 1.00 | same |
| SMS | 800 × $0.00747 | 5.98 | same |
| Carrier SMS fees | 800 × ~$0.0045 | 3.60 | rates $0.0025–$0.0070 per message from the same page; average [assumption] |
| A2P campaign monthly fee | Standard | 10.00 | GHL pass-through ([GHL Scale Up](https://www.ghlscaleup.com/blog/a2p-10dlc-fees-explained)); Low-Volume Mixed is $1.50 |
| Zapier share (FSM handoff) | | 5.00 | [assumption] |
| **Total COGS** | | **164.75** | [computed] |
| **Gross margin at $497** | (497 − 164.75) ÷ 497 | **66.9%** | [computed] |
| With 1 hour of Renan's support at $50/h | | **56.8%** | [assumption] hour and rate |

**Sensitivity [computed]:**

| Case | COGS | Margin at $497 |
|---|---|---|
| 5 clients share the agency plan ($59.40 each) | $194.44 | 60.9% |
| 10 clients (base) | $164.75 | 66.9% |
| 25 clients ($11.88 each) | $146.92 | 70.4% |
| Peak month: 1,600 AI minutes, GHL | $176.06 | 64.6% |
| Peak month: 1,600 AI minutes, Retell | $267.33 | 46.2% |
| GHL AI Employee $50 plan instead (100 min included, then about $0.07/min: engine $0.045 + TTS $0.015 + LLM [assumption: ~$0.01/min]) | about $99 for AI vs $97 | same; Unlimited is safer at peak |

**Alternatives at the same 800 minutes [computed]:**

| Stack | COGS | Margin at $497 |
|---|---|---|
| Retell ($104 voice + $2 number + $0.90 transfers) + GHL texts, CRM and Conversation AI pay-per-use (~$0.005 per reply, [NetPartners](https://netpartners.marketing/gohighlevel-voice-ai-conversation-ai-pricing-2026/), affiliate) | $163.33 | 67.1% |
| Vapi ($66–$103 voice + $29 Core) + same GHL texts and CRM | $151–$189 | 62–70% |

One-time costs per client, paid from the $497 setup: A2P brand + first campaign $22.50 (sole prop / low-volume standard) or $64 (high-volume standard) through GHL ([GHL Scale Up](https://www.ghlscaleup.com/blog/a2p-10dlc-fees-explained), secondary); build time [assumption: 4–6 hours after the first client].

## 6. Reliability plan (whatever the stack)

- Staff phones ring first; the AI is overflow and after-hours. If GHL goes down during business hours, the shop is no worse off than today.
- Weekly scripted test call to every client line (Monday morning) and one after-hours test call [assumption: cadence].
- Daily check of the call log for calls with no AI answer and texts with send time over 60 seconds. These are the guarantee metrics.
- Check concurrent-call limits before peak season. Retell: 20 free; Vapi Core: 10 ([Retell](https://www.retellai.com/pricing); [Vapi](https://vapi.ai/pricing)). The GHL limit was not found; **ask GHL support**.
- Keep the Retell fallback agent built for the snapshot's script, so a switch takes hours, not days.

## 7. Verify in the client's GHL account before its build

- [ ] Which GHL plan the client is on. Starter ($97) holds 3 accounts, enough for one business ([GHL pricing](https://www.gohighlevel.com/pricing)); the client pays it directly.
- [ ] AI Employee Unlimited can be bought per sub-account and covers Voice AI minutes as the help article says.
- [ ] Voice AI can transfer to an outside cell number and shows the caller's number to the tech.
- [ ] Two-way Google Calendar sync on a GHL calendar.
- [ ] A missed-call workflow trigger fires within 60 seconds.
- [ ] Whether GHL can ring the shop's phones first and then hand to Voice AI.
- [ ] Concurrent Voice AI call limit per sub-account.
- [ ] Toll-free verification is available in LC Phone (for the fast-texting fallback).

## Sources

- HighLevel AI pricing (help article, Sept 28, 2026): https://help.gohighlevel.com/support/solutions/articles/155000006652
- LC Phone pricing (help article, Sept 29, 2026): https://help.gohighlevel.com/support/solutions/articles/48001223556
- HighLevel Voice AI overview (Sept 17, 2026): https://help.gohighlevel.com/support/solutions/articles/155000003911
- GoHighLevel pricing: https://www.gohighlevel.com/pricing
- GHL snapshots: https://help.gohighlevel.com/support/solutions/articles/48000982511-snapshots-overview
- Retell pricing: https://www.retellai.com/pricing
- Retell transfer call: https://docs.retellai.com/build/single-multi-prompt/transfer-call
- Retell integrations: https://www.retellai.com/integrations
- Vapi pricing: https://vapi.ai/pricing
- Vapi call forwarding: https://docs.vapi.ai/call-forwarding
- Vapi Google Calendar: https://docs.vapi.ai/tools/google-calendar
- Zapier Jobber: https://zapier.com/apps/jobber/integrations
- Zapier Housecall Pro: https://zapier.com/apps/housecall-pro/integrations
- A2P fees via GHL: https://www.ghlscaleup.com/blog/a2p-10dlc-fees-explained
- NetPartners GHL AI pricing (affiliate): https://netpartners.marketing/gohighlevel-voice-ai-conversation-ai-pricing-2026/
- The Stack Insiders (Reddit-derived): https://www.thestackinsiders.com/blog/gohighlevel-pricing-reddit
- Supergood API report cards: https://supergood.ai/api-report-card/servicetitan, https://supergood.ai/api-report-card/housecall-pro
