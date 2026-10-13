# Task 82 verification: can alerts to a client's own staff ride on its registered A2P campaign? (official pages only)

Checked on 2026-10-13. Sources: twilio.com/docs, Twilio Help Center article JSON (support.twilio.com), twilio.com/en-us/legal/messaging-policy, api.ctia.org (Messaging Principles and Best Practices, May 2023, read as text), help.gohighlevel.com. WebFetch was used for first passes; quotes marked "(curl)" were confirmed against the downloaded page text. The Twilio and GHL pages say nothing about internal or employee texts, so absence rows are NOT FOUND, not DIFFERS. Not repeated here: task-29-verify.md (campaign rejection codes, fees) and task-70-verify.md (GHL texting).

Short names: UC = `support.twilio.com/hc/en-us/articles/1260801844470` (use case list, updated 2025-04-24); API = `twilio.com/docs/messaging/api/usapptopersonusecase-resource`; REJ = `.../articles/15778026827291` (rejection codes, 2026-09-10); BEST = `.../articles/11847054539547` (onboarding guide, 2026-10-07); SPEC = `.../articles/4402972441243` (special use cases); POL = `twilio.com/en-us/legal/messaging-policy`; CTIA = `api.ctia.org/wp-content/uploads/2023/05/230523-CTIA-Messaging-Principles-and-Best-Practices-FINAL.pdf`; TFV = `twilio.com/docs/messaging/compliance/toll-free`; GUC = `help.gohighlevel.com/support/solutions/articles/155000000235-a2p-10dlc-campaign-use-cases`; GBP = `help.gohighlevel.com/support/solutions/articles/48001229784-a2p-10dlc-campaign-approval-best-practices`.

Counts: VERIFIED 20, DIFFERS 1, NOT FOUND 7 (28 rows).

## 1. Twilio campaign use cases

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 1 | The standard list has Account Notifications, Customer Care, Mixed, Fraud Alert, Security Alert, 2FA, Marketing and others | UC table 1 lists them; the API returns 20 codes (2FA, ACCOUNT_NOTIFICATION, AGENTS_FRANCHISES, CHARITY, PROXY, CUSTOMER_CARE, DELIVERY_NOTIFICATION, EMERGENCY, FRAUD_ALERT, HIGHER_EDUCATION, K12_EDUCATION, LOW_VOLUME, MARKETING, MIXED, POLITICAL, POLLING_VOTING, PUBLIC_SERVICE_ANNOUNCEMENT, SECURITY_ALERT, SOCIAL, SWEEPSTAKE). | UC; API | VERIFIED |
| 2 | Account Notifications is customer-account oriented | UC: "Notifications about the status of an account or related to being a part of an account". | UC | VERIFIED |
| 3 | Account Notifications is also broad | API: "All reminders, alerts, and notifications." (examples: flight delayed, hotel booked, appointment reminders). The only wording that could stretch to staff alerts; the two Twilio pages do not agree on its reach. | API | VERIFIED |
| 4 | Customer Care is customer-facing | UC: "Support, account management, and other avenues of customer interaction". API: "All customer care messaging, including account management and support". | UC; API | VERIFIED |
| 5 | Mixed covers any mix of use cases | UC: "A campaign that covers multiple use cases such as Customer Care and Delivery Notifications." The API says "Mixed messaging reserved for specific consumer service industry", a narrower reading. | UC; API | DIFFERS |
| 6 | Low Volume Mixed covers any mix, at low throughput | UC: "supports the same multiple use cases"; API: "any combination of use-cases. Examples include: test, demo accounts". Fixed at the lowest throughput tier. | UC; API | VERIFIED |
| 7 | A use case for employee, internal or staff notifications exists | None of the 20 codes, the UC table, or the Special list (Agents/franchise, Charity, K-12, Proxy, Emergency, Political, Social) covers employee or internal alerts. REJ mentions a "Testing" use case (30534: "Identify the internal testing audience") but Testing is not in the API list and is for test traffic. | UC; API; SPEC; REJ | NOT FOUND |
| 8 | Twilio says whether staff alerts may ride on a customer-facing campaign | The a2p-10dlc overview and direct-standard-onboarding pages are silent on internal or employee messages. They define a campaign as "a single messaging use case which describes the type of messages you send to recipients." | twilio.com/docs/messaging/compliance/a2p-10dlc; .../direct-standard-onboarding | NOT FOUND |
| 9 | The campaign description must name the recipients | REJ 30886: "clearly states the sender, the intended recipients, and the purpose of the messages." BEST: description answers who sends, "Who is receiving it?", why. Staff are a recipient group the registered description does not name. | REJ; BEST | VERIFIED |
| 10 | Samples must reflect real traffic and the use case | REJ 30893 (title "Inconsistency between Sample Message and Use-case"): samples must be "reflective of the actual messages to be sent under the campaign". BEST: description "needs to match the campaign type you selected and your sample messages". | REJ; BEST | VERIFIED |
| 11 | Use case, description, samples and message flow must agree | REJ 30900: "Make sure they match the selected us_app_to_person_usecase." REJ 30916: "Select the use case that best represents the actual traffic". | REJ | VERIFIED |
| 12 | Twilio or carriers audit live traffic against the registered samples after approval | No Twilio page read describes post-approval content audits for standard campaigns (SPEC describes post-approval only as an extra carrier review before approval of restricted use cases). The stated consequence comes from GHL (row 21), not Twilio. | REJ; SPEC | NOT FOUND |
| 13 | The registration's consent flow is customer-facing | REJ 30552: "An internal admin setting or a staff-selected CRM checkbox alone does not demonstrate the customer's consent." Staff alerts have no customer-facing opt-in to show. | REJ | VERIFIED |

## 1b. Consent when the recipient is your own staff

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 14 | A business texting people is Non-Consumer (A2P) traffic, staff included | CTIA 3.3: a sender that is "a business... or an agent, representative" acting for one is "Non-Consumer"; "Non-Consumers are expected to obtain a Consumer's consent". | CTIA | VERIFIED |
| 15 | CTIA expects consent to receive messages generally | CTIA 5.1: Non-Consumer senders "are expected to: Obtain a Consumer's consent to receive messages generally". Applies "Regardless of whether these rules apply". | CTIA | VERIFIED |
| 16 | CTIA exempts employees from consent | A text search of the May 2023 document finds no employee or internal exemption. | CTIA | NOT FOUND |
| 17 | Twilio requires consent and proof of it | POL: "You are required to retain proof of all consents obtained from recipients". | POL | VERIFIED |
| 18 | Consent is limited to what the person agreed to | POL: "strictly for the subject matter for which that recipient provided their consent." A member's own "Text me alerts" switch is consent to alerts; it is not the consent flow the campaign registered. | POL | VERIFIED |
| 19 | Twilio says employee consent can be skipped | No Twilio page read exempts employees from consent. The plan's own opt-in switch plus STOP is the right shape; do not rely on any exemption. | POL; BEST | NOT FOUND |

## 2. GHL location campaign

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 20 | GHL's use cases follow Twilio's list and are customer oriented | GUC: Account Notifications "Informational messages about changes to a customer's account status, settings, or activity"; Customer Care "Messages related to customer support interactions"; Mixed "Combines multiple standard messaging purposes within one messaging program". No internal, employee or staff use case. | GUC | VERIFIED |
| 21 | Off-use-case traffic is a violation | GUC (curl): "If your actual messaging does not match your declared use case, it constitutes a compliance violation". The same passage names reduced throughput, increased carrier filtering or suspension. | GUC | VERIFIED |
| 22 | Samples must match the chosen use case | GBP (curl): samples must "match the use case selected during registration". | GBP | VERIFIED |
| 23 | Do not pick Mixed to cover unknowns | GUC (curl): "Do not select Mixed simply because you are unsure which use case applies." | GUC | VERIFIED |
| 24 | Materially different purposes should be separate campaigns | GUC: registering separate campaigns is "a recommended best practice when you have materially different" purposes. | GUC | VERIFIED |
| 25 | GHL says whether internal or employee texts fit a campaign | GUC and GBP do not address internal or employee messaging. | GUC; GBP | NOT FOUND |
| 26 | The Q1 answer holds for a GHL location | Same finding: no staff use case, same sample-match rule. Moot in the plan: `STAFF_SMS_PROVIDER` already refuses alert texts when `sms_provider` is `ghl`. | GUC; GBP | VERIFIED |

## 3. Alternatives (notes only)

| # | Option | What the official page says | URL | Status |
|---|---|---|---|---|
| 27 | Toll-free | TFV: verification asks for use case categories, "Describe how a user opts-in", and a sample message; "The verified toll-free number can send Application to Person (A2P) SMS messages with minimal traffic filtering." A separate verification per number, so staff alerts could be declared there; no internal-alerts category is listed. Note: extra setup per client. | TFV | VERIFIED |
| 28 | Short code | The short code pages I tried (`/docs/messaging/guides/sms-short-codes`, Help Center 360038173654) returned 404 or no content, so cost, lead time and use-case scope are unconfirmed. Note: slow and costly, one program brief per code. | none | NOT FOUND |

## Finding

Staff alerts DO NOT FIT / NOT CONFIRMED — ship the text channel hidden.

Deciding page: Twilio's use case list (UC and API) plus REJ. There is no employee or internal use case; Account Notifications is defined around "a customer's account"; and REJ 30886, 30893 and 30900 require the description, recipients and samples to match actual traffic, so staff alerts on a customer campaign would be traffic the registration does not describe (GHL states the consequence: "compliance violation"). No official page says they are allowed, and none says they are refused. The step card says "Texts to the team are not available yet"; alerts in the app and to the assigned person ship either way. A client could declare staff alerts in its own campaign description and a sample (Account Notifications or Mixed), which means re-registering that client's campaign; it is not a platform default.
