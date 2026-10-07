# Compliance checklist: before a Starter client goes live

Every box must be checked before the forwarding is switched on. This is a summary of the research notes ([compliance-and-hosting.md](../../research/cross-cutting/compliance-and-hosting.md)), not legal advice. **Have a lawyer review this list and the client agreement once, before the first client** [assumption: a one-time review is enough for the first wave].

HVAC and plumbing are not HIPAA businesses, so the healthcare rules in the notes do not apply here.

## 1. Business texting registration (A2P 10DLC)

US carriers filter and surcharge texts from unregistered business numbers ([Twilio A2P overview](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc)). Each client is registered as its own brand, using **the client's own legal details, not the agency's** ([Twilio ISV onboarding](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/onboarding-isv)).

- [ ] **Brand data collected, exactly as on the IRS records:** legal business name, business type, industry, EIN, a working website whose name matches, business address, and an authorized representative (name, title, mobile number in +1 format, business email) ([Twilio business info](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/collect-business-info)).
- [ ] **Website has** a privacy policy and SMS terms page, and the web form has the opt-in wording in §5. If the client has none, host them on a GHL page [assumption: acceptable to reviewers; verify on the first submission].
- [ ] **Campaign submitted** with: description (40–4,096 characters), opt-in flow description (40–2,049 characters), 2–5 sample messages, and the opt-in, STOP and HELP keywords and replies (same source). Use case for Starter: customer care / mixed (text-back, lead replies, booking confirmations). No marketing in this campaign.
- [ ] **Fees paid** (from the $497 setup):

  | Fee | Amount | Source |
  |---|---|---|
  | Through GHL: brand + first campaign | $22.50 (sole prop / low volume) or $64 (standard) | [GHL Scale Up](https://www.ghlscaleup.com/blog/a2p-10dlc-fees-explained) |
  | Through GHL: extra campaign | $15 | same |
  | Through GHL: monthly per campaign | $1.50 (low-volume mixed), $2 (sole prop), $10 (standard) | same |
  | Underlying TCR fees (for reference) | Brand $4.50 (raised from $4.00 on Aug 1, 2025); standard vetting $41.50; campaign vetting $15 | [usagepricing](https://www.usagepricing.com/blueprint/activity/twilio-2025-08-01-price-change) |

- [ ] **Timeline planned.** No primary source on approval times was found in the research. **Plan for 3–10 business days and submit on day 1 of onboarding** [assumption]. Rejections add time; the most common causes are a name that does not match the EIN and a website without SMS terms [assumption].
- [ ] **Throughput fits.** Low-volume standard brands get up to 2,000 messages a day to T-Mobile, which is far above a Starter client's need ([Twilio A2P overview](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc)).
- [ ] **No EIN?** Sole Proprietor registration: 1 campaign, 1 number, about 1,000 T-Mobile segments a day, and the owner must answer an OTP text within 24 hours ([Twilio Sole Prop](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/direct-sole-proprietor-registration-overview)). Enough for Starter.

## 2. Toll-free alternative (if 10DLC is slow or rejected)

- [ ] Toll-free number bought (GHL: $2.15/month; [LC Phone pricing](https://help.gohighlevel.com/support/solutions/articles/48001223556)).
- [ ] Toll-free verification submitted: business registration number (not needed for sole props), opt-in screenshots or URLs, privacy and terms URLs. Review takes about **3 business days** ([Twilio TFV](https://www.twilio.com/docs/messaging/compliance/toll-free/api-onboarding)).
- [ ] **Do not send a single text from an unverified toll-free number.** They cannot send SMS (same source).
- Tradeoff [assumption]: a toll-free number looks less local to homeowners, so switch back to a local 10DLC number once approved.

## 3. TCPA: inbound vs outbound

| Situation | Rule | What Starter does |
|---|---|---|
| **AI answers an inbound call** | The TCPA's robocall rules are about calls a business places. An AI answering a call the customer placed is not an outbound call [assumption; confirm with counsel]. Disclosure still applies (§4, §5) | Allowed |
| **Text-back to someone who just called, or reply to a web form** | Conversational / informational message to someone who contacted the business. CTIA treats conversational messages as implied consent; informational needs express consent ([CTIA Principles](https://api.ctia.org/wp-content/uploads/2023/05/230523-CTIA-Messaging-Principles-and-Best-Practices-FINAL.pdf)) | Allowed. Keep it about their request only: no coupons, no promotions. A coupon can turn a message into marketing (same source) |
| **AI voice calling a lead back** | AI voices are "artificial voice" under the TCPA since Feb 8, 2024, so AI calls need prior express consent, **written** for telemarketing ([WSGR](https://wsgr.com/en/insights/fcc-rules-ai-generated-voices-are-artificial-under-the-tcpa.html); [eCFR 64.1200](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-47?part=64&section=64.1200)) | **Not in Starter.** Humans make callbacks. Outbound AI calls only in Growth, only with written consent on file |
| **Marketing texts or calls** (tune-up promos, reactivation) | Prior express **written** consent; DNC scrub; quiet hours 8am–8pm local by default, 9am–8pm in Connecticut; max 3 marketing touches per 24h in FL, OK, MD, NJ ([notes §3](../../research/cross-cutting/compliance-and-hosting.md); [LeadGen Economy](https://www.leadgen-economy.com/blog/state-mini-tcpa-laws-ftsa-otsa/)) | **Not in Starter** |

- [ ] Text-back and web-lead templates contain no promotional content.
- [ ] Every first text identifies the business and says "Reply STOP to opt out" ([Twilio Messaging Policy](https://www.twilio.com/en-us/legal/messaging-policy)).
- [ ] Outbound AI calling is switched off in the sub-account.
- [ ] Night-time text-backs: a reply sent within a minute of a customer's own 11pm call is responsive, not a solicitation [assumption]. For clients in FL, OK, MD, NJ or TX, ask counsel whether to hold night text-backs to web forms until 8am.
- Litigation context: TCPA class actions rose 95.2% to 1,052 in the first half of 2025 ([TCPAWorld](https://tcpaworld.com/2025/07/25/midyear-litigation-report-tcpa-class-actions-up-staggering-95-2-from-2024-previously-the-highest-year-on-record/)).

## 4. Call recording disclosure

All-party consent states: **CA, CT, FL, HI (private places), IL, MD, MA, MT, NH, OR (in person), PA, WA.** California law follows Californians even when the call is from a one-party state ([call recording laws](https://en.wikipedia.org/wiki/Telephone_call_recording_laws), as cited in the notes).

- [ ] The AI's opening line announces recording on **every** call, in every state. One script nationwide is simpler and safer than state logic.
- [ ] The disclosure line is locked: the client cannot edit it out.
- [ ] Transfers to the on-call tech: if the transferred leg is recorded, the opening line already covered it [assumption; verify that GHL recording of the transfer leg is what you expect].
- [ ] **Renan's own missed-call audit calls are never recorded** (see [sales-kit.md](sales-kit.md)).

## 5. AI disclosure

- [ ] **Opening line (default from the notes, adapt the business name):**
  > "Thanks for calling [Business]. I'm [Business]'s automated AI assistant, and this call may be recorded and transcribed for quality and scheduling. You can ask for a person at any time."
- [ ] "Ask for a person" works: during business hours it transfers to the office line; after hours it takes a message and, for emergencies, transfers to on-call.
- [ ] Web chat or SMS bot identifies itself as an AI assistant in its first message. California makes it unlawful to use an undisclosed bot online to push a sale ([Cal. B&P §17941](https://codes.findlaw.com/ca/business-and-professions-code/bpc-sect-17941/)).
- Pending: the FCC proposed a start-of-call AI disclosure rule in August 2024; no final rule found ([Brownstein](https://www.bhfs.com/insight/fcc-proposes-new-ai-generated-robocall-rules/)). Our opening line already meets it.
- [ ] **Web-form opt-in wording** (unchecked box): "Yes, [Business] may text me about my service request at the number above. Msg & data rates may apply. Msg frequency varies. Reply STOP to opt out, HELP for help. Consent is not a condition of purchase. [Privacy] [SMS terms]" (built from the CTIA call-to-action rules in the notes).

## 6. Opt-out handling

- [ ] STOP, UNSUBSCRIBE, CANCEL, END, QUIT and plain-language opt-outs ("stop texting me") all suppress the number in GHL.
- [ ] One confirmation text only, sent within 5 minutes; then nothing ([eCFR 64.1200](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-47?part=64&section=64.1200), effective April 11, 2025).
- [ ] Legal maximum to honor: 10 business days. Our target: immediate (same source).
- [ ] Voice opt-out: "don't call me again" during an AI call tags the contact DNC and the AI confirms it.
- [ ] Virginia numbers: opt-out suppression kept for 10 years (from Jan 1, 2026; [notes §3](../../research/cross-cutting/compliance-and-hosting.md)).
- [ ] Opt-out records kept at least 5 years and never deleted when the client leaves (needed when moving to our platform: import opt-outs first; [GHL notes §5](../../research/cross-cutting/ghl-export-and-competitors.md)).
- Watch: the FCC "revoke-all" rule (an opt-out on one channel covers all) is delayed to January 31, 2027 ([Burr & Forman](https://www.burr.com/telephone-consumer-protection-act/the-fcc-delays-effective-date-of-tcpa-revoke-all-rule-until-january-31-2027)).

## 7. Review requests (only if switched on; they are part of Growth)

The FTC Consumer Reviews and Testimonials Rule is in force since October 21, 2024, with penalties up to about **$52,000 per violation** ([FTC](https://www.ftc.gov/news-events/news/press-releases/2024/08/federal-trade-commission-announces-final-rule-banning-fake-reviews-testimonials)).

- [ ] Ask **every** completed customer, not only happy ones. No "rate us 1–5 first, then only 5s go to Google" flow. (Whether the rule itself covers this "gating" was not confirmed in the research; do not do it either way.)
- [ ] No discount, gift or entry tied to leaving a positive review.
- [ ] No fake, AI-written or staff-written reviews posing as customers; no suppressing bad reviews.
- [ ] The AI receptionist never asks a caller for a review during a service call.

## 8. Payments and card data (PCI)

- [ ] **The AI never takes a card number by voice or text.** If a caller starts reading one, the AI stops them: "For your security I'll text you a secure payment link." Card numbers in a recording or transcript pull the whole phone stack into PCI scope ([notes §8](../../research/cross-cutting/compliance-and-hosting.md)).
- [ ] If the shop wants a dispatch deposit after hours, send a Stripe Payment Link or Checkout link by text. Stripe-hosted card fields qualify for the simplest PCI questionnaire, SAQ A ([Stripe PCI guide](https://stripe.com/guides/pci-compliance)).
- [ ] Spot-check transcripts weekly for 13–19 digit numbers; delete the recording if one slips through [assumption: GHL has no automatic card-number redaction; verify].

## 9. Trade-specific guardrails in the AI script

- [ ] No repair prices before a tech sees the job. The AI may state the diagnostic or trip fee only if the owner approves it in writing ([hvac.md §9](../../research/industries/job-estimate/hvac.md); [plumbing.md §9](../../research/industries/job-estimate/plumbing.md)).
- [ ] No financing payments ("as low as $X a month"). Stating a payment triggers Reg Z disclosure rules ([Wipfli](https://www.wipfli.com/insights/articles/fi-understand-triggering-terms-to-keep-your-advertising-in-compliance)).
- [ ] **Gas smell or CO alarm:** the AI tells the caller to leave the building and call 911 or the gas utility from outside, then alerts on-call. Not routine booking (hvac.md notes this as inference; the owner approves the exact words).
- [ ] **Water emergencies:** the AI may say "locate your main shut-off if it is safe to do so" and nothing more hands-on (plumbing.md, inference).
- [ ] California clients: contractor license number in the SMS signature (license display is required on all advertising in California; [CSLB](https://cslb.ca.gov/Resources/IndustryBulletins/2020/20-21_Advertising_on_Vehicles.pdf), stale: 2020) [assumption: SMS signature is a safe default].

## 10. The agency's own paperwork and claims

- [ ] Client signs the service agreement with a data processing addendum (the notes call for a DPA with every client, covering CCPA service-provider terms; [notes §7](../../research/cross-cutting/compliance-and-hosting.md)).
- [ ] Agreement states the guarantee exactly as in [README.md](README.md), and the refund is paid exactly as written.
- [ ] No revenue or job-count promise anywhere: proposal, emails, ads, website, DMs. Every revenue figure is labeled "estimate, from your numbers" (FTC Air AI case: [Aug 2025](https://www.ftc.gov/news-events/news/press-releases/2025/08/ftc-sues-stop-air-ai-using-deceptive-claims-about-business-growth-earnings-potential-refund), [Mar 2026](https://www.ftc.gov/news-events/news/press-releases/2026/03/air-ai-its-owners-will-be-banned-marketing-business-opportunities-settle-ftc-charges-company-misled)).
- [ ] Renan's own cold emails follow CAN-SPAM: real sender, honest subject, postal address, working opt-out honored within 10 business days; up to $53,088 per violating email; no B2B exception ([FTC CAN-SPAM](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business)).
- [ ] Renan does not cold-call prospects with an AI voice or cold-text them (§3).

## Go-live gate

All of §1 (or §2), §3–§6, §8–§10 checked → switch on forwarding. §7 only when review requests are on.
