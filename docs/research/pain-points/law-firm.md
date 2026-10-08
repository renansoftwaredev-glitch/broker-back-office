# Law firms (PI, family, estate, immigration, criminal): pain → solution → proof

Research date: 2026-10-07. Part of [README.md](README.md). Base research: [../industries/high-ticket-consult/law-firm.md](../industries/high-ticket-consult/law-firm.md).

## How this was researched, and the limits

- Owner voice comes from surveys in which lawyers rate their own problems: a 2024 survey of Colorado solo lawyers (independent), Thomson Reuters' small-firm survey, AffiniPay's and Smokeball's 2025 reports (vendors). Firm behavior comes from mystery shops (Clio, Hennessey). Client complaints come from bar data (Oregon State Bar).
- **r/LawFirm and r/Lawyertalk could not be read**: Reddit blocks our fetch tool, and Brave rate-limited us before the law searches ran. So there are **no first-person lawyer quotes from forums** in this file; the quotes are from survey reports. This is the biggest evidence gap in the law pack.
- Labels as in [hvac.md](hvac.md#how-this-was-researched-and-the-limits). Quotes are 15 words or fewer.

## 1. Owner-voice evidence

| # | Source | Type | Pains raised | Quote or numbers | Link |
|---|---|---|---|---|---|
| W1 | 2024 State of the Solo Survey, Law Week Colorado with business counselor Gene Commander; **146 solo lawyers** | Verified (independent trade-press survey) | Biggest challenges: **too much time on admin 59.86%**, acquiring new business 35.92%, rising costs 32.39%, **getting paid 28.87%**, technology 23.24%, support staff 19.01%. About 60% employ no staff | "Spending too much time on administrative tasks" (59.86%) | [Law Week Colorado](https://www.lawweekcolorado.com/article/2024-state-of-the-solo-survey-findings/) |
| W2 | Thomson Reuters, State of US Small Law Firms (firms of 10 or fewer lawyers), Nov 2022 | Vendor-biased (TR sells legal software); stale (2022) | Admin time #1, acquiring new clients #2, cost control #3; **54%** call getting paid a significant or moderate challenge (64% in 2020); lawyers spend 56% of time practicing law | 54% "rated getting paid by clients as a significant or moderate challenge" | [Legal Technology](https://legaltechnology.com/small-us-law-firms-still-rate-time-spent-on-admin-as-number-one-challenge/) |
| W3 | AffiniPay (LawPay, MyCase) 2025 Legal Industry Report, **2,800+** legal professionals, mostly solo and small firms | Vendor-biased | Collections | "68% of firms report fee collection to be a significant or moderate challenge" | [LawNext](https://www.lawnext.com/2025/03/affinipays-2025-legal-industry-report-portrays-a-profession-at-a-technological-crossroads.html) |
| W4 | Smokeball 2025 State of Law, **310** US legal professionals | Vendor-biased | Marketing; slow invoicing; referrals | 21% struggle with digital marketing, 20% do none; one-third delay invoices over incomplete timesheets; 85% grow mainly by referral | [LawNext](https://www.lawnext.com/2025/03/ai-adoption-nearly-doubles-among-small-law-firms-according-to-smokeballs-2025-state-of-law-report.html) |
| W5 | Oregon State Bar 2025 disciplinary report, reported by Jefferson Public Radio, Aug 26, 2026 | Secondary (news report of bar data) | Existing-client communication (complaint and discipline risk) | "a perceived lack of communication was the most common concern raised" | [JPR](https://www.ijpr.org/law-and-justice/2026-08-26/oregon-state-bar-suspends-medford-attorney) |
| W6 | Clio 2024 Legal Trends Report mystery shop of **500 firms** | Vendor-biased (Clio sells practice software); text checked | Intake: **40%** answered the phone (56% in 2019), **33%** answered email, **48%** unreachable by phone; 18% of email replies gave next steps and cost; prospects who reached a person by phone were 3x+ more likely to recommend | "Only 40% of firms answered the phone calls" | [2Civility](https://www.2civility.org/2024-clio-legal-trends-report-fixing-the-first-impression-problem-for-law-firms/) |
| W7 | Hennessey Digital 2025 lead-form study, **1,333** US firms, Q1 2025 | Vendor-biased (marketing agency); checked | Web-form response: median **13 minutes**; **25%** reply within 5 minutes; **26%** never reply within 7 days | "26% of law firms don't respond to online leads" | [Hennessey](https://www.hennessey.com/2025-lead-form-response-time-study/) |
| W8 | Clio 2024 Legal Trends for Solo and Small Firms (survey of 1,446 plus Clio data) | Vendor-biased | Payment plans | Nearly 40% of solo firms offer no payment plans; firms using them saw collections rise 71% | [Canadian Lawyer](https://canadianlawyermag.com/resources/practice-management/solos-and-smalls-excel-in-finding-new-business-but-lag-in-turning-it-into-billables-clio-report/386381) |

Supporting facts:

- Clio 2024 also estimates **81%** of legal secretaries' and administrative assistants' tasks could be automated (vendor estimate; [VKTR](https://www.vktr.com/the-wire/ai-powered-legal-practices-surge-clios-latest-legal-trends-report-reveals-major-shift/)).
- Prospects and chatbots: 51% of prospective clients say a chatbot can be a helpful starting point; 3 in 5 would use one only if they can switch to a human; 7% of firms have one (Clio 2024, W6 link).
- Search ads for attorneys cost **$111.05** per lead on average, **$159.17** for personal injury (LocaliQ, 256 campaigns, Apr 2022–Mar 2023; agency data, stale; [LocaliQ](https://localiq.com/blog/legal-search-advertising-benchmarks/)). A newer 2025 figure of $131.63 appears only in a search summary and was not checked.
- Firms: 463,000+, 40% solo, 75% with six or fewer lawyers (ABA 2025 Profile, via the base pack).

## 2. How often each pain appears

| Pain | Count | Sources | Cost to the owner |
|---|---|---|---|
| Winning new clients: calls, forms and emails nobody answers fast | 5 (3 self-reported + 2 measured) | W1, W2, W4; W6, W7 | **Missed calls $2,310–$10,770 a month** (60 calls [assumption] × 30–60% unanswered (Clio 2024) × 57% contact another firm (Clio 2019, stale) × 30% qualify × 25–35% retain [assumptions] × $3,000–$5,000 fee [assumption]); **slow forms and chat $1,500–$5,000 a month** (0.5–1 extra client [assumption] × same fee). Replace the fee with the firm's own average before showing a prospect |
| Getting paid | 4 | W1, W2, W3, W4 (+ W8 data) | Not modeled. 28.87% (W1, independent) to 68% (W3, vendor) call it a challenge |
| Too much time on admin | 3 | W1, W2, W4 | **Intake hours 20–40 a month, $500–$1,200** [assumption]. 59.86% of Colorado solos name admin their top challenge (W1) |
| Rising costs | 2 | W1, W2 | Not modeled (outside a CRM) |
| Existing clients who feel ignored | 1 | W5 | Not modeled; it is the top concern clients raise with the Oregon bar |
| No support staff | 1 | W1 | ~60% of Colorado solos have no staff (W1) |

## 3. Ranked pains

1. **Winning new clients: inquiries that go unanswered** (5; $2,310–$10,770 a month for calls plus $1,500–$5,000 for forms and chat, fee assumed). The best-documented intake failure of any industry in our research.
2. **Getting paid** (4). Partly solved by #9; one-off invoice reminders and trust-account handling are gap G3.
3. **Too much time on admin** (3; 20–40 intake hours a month [assumption]).
4. **Rising costs** (2). Outside a CRM.
5. **Existing clients who feel ignored** (1, but it drives bar complaints).

## 4. Solution design per pain

Status key: **Now** = core CRM (#1) with the law pack (**Intake** pipeline: New Inquiry → Contact Attempted → Contacted → Intake Screening → Conflict Check Pending → Conflict Cleared → Consultation Scheduled → Consultation Held → Fee Agreement / Engagement Letter Sent → Retained (Signed); fields for practice area, case type, incident date, statute-of-limitations date, jurisdiction, court date, conflict status, adverse parties, fee type, retainer amount, disclaimer acknowledged; segments **Prospective clients**, **Past clients, review not requested**; compliance flags for no legal advice, prospective-client disclaimer, confidential intake, conflict check before consult, no cold outbound AI voice, ABA Rule 7.3, ABA Formal Opinion 512). **#n** = roadmap sub-project.

### P1. Inquiries that go unanswered

| Item | Design |
|---|---|
| What the owner sees | Every new inquiry on the **Intake** pipeline with practice area, incident date, adverse party and "minutes to first reply." A morning summary of overnight inquiries and booked consults. |
| What the AI does | Opens every call and chat with: AI assistant, not a lawyer, no attorney-client relationship yet. Runs practice-area intake (collects, never advises, never judges the case). Collects adverse-party names for the conflict check. Captures incident or court dates and flags statute-of-limitations risk to a person. Books the consult and explains the firm's fee structure and next steps from approved copy (only 18% of firms do that by email, W6). Escalates an arrest in progress or a safety threat to a human at once. |
| What gets automated | Instant reply to web forms and chats; card created at **New Inquiry**; moves to **Conflict Check Pending**; consult booking blocked until **Conflict Cleared**; reminders before the consult; a referral-out message for cases the firm doesn't take. **No cold outbound AI calls** (Rule 7.3 + TCPA). |
| Module / status | Pipeline, fields and flags **Now**. AI voice and chat → **#3**. Forms → **#7**. Consult booking → **#8**. The conflict-check gate as an automation rule → **#4**. Clio matter hand-off → **#10** (Clio has an open API with webhooks). Deliverable now (voice) through the **Starter kit** pattern. |
| Proof metric | Inquiries answered after hours · median minutes to first reply (benchmark: Hennessey's 13-minute median) · % of forms answered within 5 minutes (benchmark 25%) · consults booked from inquiries outside office hours. |
| Pitch | "Every new-client call and web form gets a real answer in minutes, day or night, and a consult on your calendar." |

### P2. Getting paid

| Item | Design |
|---|---|
| What the owner sees | Consult fees paid at booking; flat-fee packages and payment plans with their status; overdue invoices with the next reminder date. |
| What the AI does | Sends the payment link with the engagement letter; answers "can I pay in installments?" from the firm's approved policy. Never discusses fees beyond approved copy. |
| What gets automated | Stripe payment links for consult fees and flat fees; installment schedules; reminders for overdue balances. |
| Module / status | Consult fees, flat fees, payment plans → **#9**. **Open: trust-account (IOLTA) handling with Stripe is not verified; earned vs unearned funds need counsel review and probably a LawPay or Clio Payments connection (#10).** Reminders for one-off invoices are not clearly in #9's scope (gap G3). |
| Proof metric | Consult fees collected at booking · payment plans started · days from invoice to payment. |
| Pitch | "Clients pay the consult fee when they book, and overdue bills get a polite reminder without you writing it." |

### P3. Too much time on admin

| Item | Design |
|---|---|
| What the owner sees | The "time given back" tile: intake summaries written, reminders sent, documents chased, with assumed minutes per action shown. |
| What the AI does | Writes the intake summary into the matter; drafts document-request messages; summarizes calls. A lawyer reviews AI output (ABA Formal Opinion 512). |
| What gets automated | Document chase sequences; consult reminders; post-matter review and referral asks to everyone (**Past clients, review not requested** segment is **Now**). |
| Module / status | **#4** workflows, **#3** AI steps, **#5** reviews, **#10** Clio sync, **#6** the tile. |
| Proof metric | Hours given back (counts × minutes [assumption, shown]). |
| Pitch | "Intake notes, reminders and document chasing happen without you, and you see the hours saved each month." |

### P4. Existing clients who feel ignored

| Item | Design |
|---|---|
| What the owner sees | Each open matter's last client update date; a list of clients not updated in 30 days. |
| What the AI does | When a client calls or texts "any update?", logs it, tells them when the lawyer will respond, and routes a summary. **Never gives case advice or predictions.** |
| What gets automated | A short status message at matter milestones the firm chooses (pulled from Clio stages). |
| Module / status | **#4** + **#10** (Clio). |
| Proof metric | Client update messages sent · client messages answered within one business day · open matters with no update in 30 days. |
| Pitch | "Clients hear from you before they have to chase you." |

## 5. The two-minute demo moment

1. **0:00–0:40.** The lawyer calls the test line as a prospect: "I was rear-ended today and the other driver's insurance already called me." He hears the disclaimer (AI assistant, not a lawyer, no attorney-client relationship yet), questions about the date, injuries and treatment, and the other driver's name, then a consult offer.
2. **0:40–1:00.** He asks: "Do I have a case? Should I talk to their insurer?" He hears: "I can't give legal advice. An attorney will go over that at your consult," and the booking continues.
3. **1:00–1:40.** Screen share: the card on **Intake** at **Conflict Check Pending**, with the adverse party, incident date and statute-of-limitations date filled in. "The consult can't be confirmed until someone clears the conflict."
4. **1:40–2:00.** "Your monthly report shows minutes to first reply. The industry median for web forms is 13 minutes, and 26% of firms never reply (Hennessey). This one replied in under a minute."

Honest note: voice and chat need #3 (or the Starter-kit stack); the conflict gate as an enforced rule needs #4. The intake script needs review by the firm and, ideally, its bar ethics counsel.

## 6. Objections lawyers raise, with honest answers

| Objection | Honest answer |
|---|---|
| "Prospects want a lawyer, not a bot." | "Agreed for the advice. Clio found 3 in 5 prospects would use a chatbot only if they can reach a human, and this one hands off. The alternative today is often voicemail: only 40% of firms answered in Clio's test." |
| "Ethics: confidentiality, legal advice, advertising rules." | "It never advises, opens with a not-a-client disclaimer, keeps intake fields restricted and never trains on them. ABA Formal Opinion 512 says you supervise AI output, so you approve the script. Check your state's rules; Florida's chatbot opinion (24-1) was not reviewed by us." |
| "Most of my clients come from referrals." | "Referred clients still call and email; they get the same fast answer. And past clients get a review and referral ask." |
| "Will it work with Clio / MyCase / Filevine?" | "Clio: yes, it has an open API with webhooks. MyCase opens its API only on its top plan; Filevine limits it. Until then we export intake by CSV." |
| "I get too many junk calls already." | "It screens by practice area and jurisdiction and refers out the rest, so you see only matters you take." |
| "Can it call back leads who didn't book?" | "Only people who asked to be contacted. No cold calls or AI solicitation: Rule 7.3 and the TCPA." |
| "Guarantee me signed cases?" | "No. I guarantee response time and calls answered. Signed cases depend on you." (FTC Air AI case.) |
| "What does one case need to be worth?" | "Use your own average fee. If your average retained matter is $3,000, one extra signed client a month pays for the Growth tier twice." [computed: $3,000 ÷ $1,497] |

## 7. What this pack does not fix

- Trust-account-safe collections (needs counsel; gap G3).
- Rising costs.
- **Evidence gap:** no first-person lawyer forum quotes. Re-run r/LawFirm and r/Lawyertalk searches when Brave allows, or interview 10 firm owners.

## Sources

All links are inline above. Rules: [ABA Rule 7.3](https://www.americanbar.org/groups/professional_responsibility/publications/model_rules_of_professional_conduct/rule_7_3_solicitation_of_clients/); [ABA Formal Opinion 512 summary](https://www.floridabar.org/the-florida-bar-news/aba-issues-first-ethics-guidance-on-a-lawyers-use-of-ai-tools/); [Clio API](https://docs.developers.clio.com/clio-manage/api-reference/).
