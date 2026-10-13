# Task 29 verification: A2P 10DLC steps by API or Console, statuses, fees, rejection codes (checked against Twilio's own pages)

Checked on 2026-10-12. Sources: twilio.com/docs, the Trust Hub docs, Twilio Help Center articles (support.twilio.com / help.twilio.com, read through the Help Center's article JSON), and twilio.com/docs/api/errors/<n> (read through each page's `.md` view). Nothing from the Campaign Registry or CTIA was needed because Twilio's pages carry the rules. No Twilio API call was made. VERIFIED = a page says it; DIFFERS = a page says something different; NOT FOUND = no official page I read says it. Quotes are copied from the pages (each under 15 words).

Short names (docs pages are under `https://www.twilio.com/docs/`; Help Center under `https://help.twilio.com/articles/`):
- DSO = `messaging/compliance/a2p-10dlc/direct-standard-onboarding`; ISVAPI = `.../onboarding-isv-api`; ISVSP = `.../onboarding-isv-api-sole-prop-new`; DSP = `.../direct-sole-proprietor-registration-overview`; OV = `messaging/compliance/a2p-10dlc`; ISVOV = `.../onboarding-isv`; CBI = `.../collect-business-info`
- TSB = `.../troubleshooting-a2p-brands/troubleshooting-and-rectifying-a2p-standardlvs-brands`; TSC = `.../troubleshooting-and-rectifying-a2p-campaigns-1`; TSS = `.../troubleshooting-sole-proprietor-brand-registration-failures`; TSP = `.../troubleshooting-a2p-phone-number-registration-issues`; ES = `.../event-streams-setup`
- BR = `messaging/api/brand-registration-resource`; U2P = `messaging/api/usapptoperson-resource`; TH = `trust-hub/trusthub-rest-api`; THCP = `trust-hub/trusthub-rest-api/console-create-a-primary-customer-profile`; THB = `trust-hub/registrations/a2p-10dlc-brand`; THPRI = `trust-hub/profiles/primary-compliance-profiles`
- Help Center: PRICE = `1260803965530` (Pricing and Fees for A2P 10DLC Service, updated 2026-09-26); VET = `4403988619163` (secondary vetting, updated 2026-09-30); CMP = `4407882914971` (comparison, 2025-09-12, stale); UC = `1260801844470` (use case list); REJ = `15778026827291` (why a campaign was rejected, updated 2026-09-10); BEST = `11847054539547` (campaign onboarding guide)
- ERR(n) = `api/errors/n`

Counts: see the end of the file.

## A. Which steps can be done by API with only the client's own Account SID and Auth Token

| # | Fact as the brief states it | What the official page says | URL | Status |
|---|---|---|---|---|
| 1 | The client's primary customer profile (Trust Hub) can be created through the API | TH: "These can only be created within the Twilio Console." THCP: "only at the master account level". The API creates secondary and Starter profiles only. | TH; THCP | DIFFERS |
| 2 | The direct guide creates the primary profile in the Console | DSO: begin "under the Create Customer Profile tab" of the Console Onboarding page. Approval "may take 72 hours or more"; you may continue to the brand meanwhile. | DSO | VERIFIED |
| 3 | The sole-proprietor path starts with a profile made in the Console | DSP: "Create a Twilio Starter Profile" in the Console (Messaging, Regulatory Compliance, Onboarding). TH: the Starter profile by API is "Used only for A2P 10DLC ISV customers". | DSP; TH | VERIFIED |
| 4 | The Trust Hub pieces exist as API resources (CustomerProfiles, EndUsers, SupportingDocuments, entity assignments, evaluations, submit) | ISVAPI steps 1.1 to 1.11 and 2.1 to 2.6 use all of them, for a secondary profile and an A2P TrustProduct. Submit = set status `pending-review`. Policy SIDs differ per profile type, and TH says "Policies can and do change" (do not hardcode). | ISVAPI; TH | VERIFIED |
| 5 | The ISV path (secondary profile assigned to the ISV's own primary) works when the client's account is separately owned | ISVAPI: "use the Twilio Account SID and Auth Token for the Account your customer will use". Step 1.9 assigns the secondary profile to the ISV's primary (an approved "ISV Reseller or Partner" profile in Trifecta's own account). ISVOV describes only subaccount or single-account layouts. No page says it works across two separately owned accounts. | ISVAPI; ISVOV | NOT FOUND |
| 6 | The brand registration can be created through the API by the client with its own credentials | OV table, Direct Brand row: register "Using the Twilio Console"; for "How do I register my customers? (ISV)" it says N/A. OV: "you can also use Twilio's APIs" only for an ISV. BR: the page "supplements the independent software vendor (ISV) API onboarding guides". DSO and DSP both say Console. | OV; BR; DSO; DSP | DIFFERS |
| 7 | The campaign (and the link of its Messaging Service) can be created through the API | U2P: the resource is "intended only for use by Independent Software Vendors (ISVs)"; "Not an ISV?" points to the Console guides. The link is not a separate call: `POST /v1/Services/{MG}/Compliance/Usa2p` creates the campaign on that service. In the Console you pick the service inside the campaign form. | U2P; DSP; DSO | DIFFERS |
| 8 | Creating the service itself and adding numbers to it are API calls | ISVAPI step 4 and 6 and DSO ("REST API") both allow it; already verified in task-27-verify.md rows 22 to 32. | ISVAPI; DSO | VERIFIED |
| 9 | Brand status can be read by API | BR: `GET https://messaging.twilio.com/v1/a2p/BrandRegistrations/{Sid}`: "You can use this request to check the status". `GET .../BrandRegistrations` lists the account's brands. Auth is the owning account's SID and token. | BR | VERIFIED |
| 10 | Campaign status can be read by API | U2P: `GET /v1/Services/{MG}/Compliance/Usa2p/{Sid}`: "You can use this request to check the campaign_status". The `Sid` is always the fixed constant `QE2c6890da8086d771620e9b13fadeba0b`. A list call per service also exists. | U2P; TSC | VERIFIED |
| 11 | The read works for a brand or campaign that the client created in the Console | TSC says the Console shows campaigns "whether they were originally submitted via Console or via API", the other way round only. No page states that the API returns Console-made records. | TSC | NOT FOUND |
| 12 | Rate limit for the registration calls | ISVAPI: "rate limit all API requests for Brand and Campaign registration to one request per second". The OTP re-send endpoint: 10 requests per second per account (ISVSP). | ISVAPI; ISVSP | VERIFIED |
| 13 | (extra) Status can also be pushed instead of polled | ES lists brand (registered, failure, verified, unverified, vetted-verified, secondary-vetting-failure), campaign (submitted, failure, approved) and number events as Event Streams. A daily poll is still enough. | ES | VERIFIED |
| 14 | (extra) A failed brand can be resubmitted through the API | TSB: resubmission "using either the Twilio Console or the Twilio Trust Hub API" (`POST BrandRegistrations/{Sid}` with only the SID; the fix is made upstream in the profile or bundle). | TSB | VERIFIED |

## B. Resources, required fields, statuses, the sole-proprietor brand, number order, Low Volume Standard vs Standard

| # | Fact as the brief states it | What the official page says | URL | Status |
|---|---|---|---|---|
| 15 | Brand status values are IN_REVIEW, APPROVED, FAILED, SUSPENDED | BR enum: PENDING, APPROVED, FAILED, IN_REVIEW, DELETION_PENDING, DELETION_FAILED, SUSPENDED. ISVSP also mentions an EXPIRED outcome in prose (OTP not done within 30 days) that is not in the enum. | BR; ISVSP | DIFFERS |
| 16 | IN_REVIEW means a manual review of 7 business days or more | DSO: "Manual reviews take seven business days or more." Otherwise a brand is decided "within a few minutes". | DSO; DSP | VERIFIED |
| 17 | The campaign has an approved status | U2P: PENDING, IN_PROGRESS, FAILED, VERIFIED; TSC adds SUSPENDED. The success value is `VERIFIED`, not APPROVED. | U2P; TSC | DIFFERS |
| 18 | A rejection carries machine-readable reasons | TSC: a FAILED campaign has `errors[]` with `error_code`, `fields` (for example MESSAGE_FLOW, USE_CASE_DESCRIPTION, SAMPLE_MESSAGE_1), `url`, `description`. Brand: `failure_reason` and `brand_feedback` are "DEPRECATED"; use `errors[]` (TSB, BR). | TSC; TSB; BR | VERIFIED |
| 19 | Brand fields for Standard and Low Volume Standard | CBI: business_name, business_type, business_industry, business_registration_identifier and number, website_url, social_media_profile_urls (optional), business_identity (`direct_customer`), business_regions_of_operation, representative first and last name, business_title, job_position, phone_number, email, address (street, city, region, postal_code, iso_country), company_type, stock fields if public, brand_contact_email (a person who can complete a 2FA email), skip_automatic_sec_vet. | CBI; DSO | VERIFIED |
| 20 | The form needs nothing else for a brand | DSO: "Starting October 17, 2024" a public for-profit brand needs a brand contact email for 2FA verification. Also each EIN may register up to five Standard or Low Volume Standard brands (OV). | DSO; OV | DIFFERS |
| 21 | Campaign fields: description 40 to 4,096, opt-in flow 40 to 2,049, 2 to 5 samples | U2P: description 40 to 4096; `messageFlow` "40 character minimum. 2048 character maximum"; samples min two, max five, each 20 to 1024 characters; opt-in, opt-out, help messages 20 to 320; keywords alphanumeric, 255 maximum. CBI says "2049" for the opt-in flow. The two Twilio pages disagree; 2,048 is the safe limit. | U2P; CBI | DIFFERS |
| 22 | The campaign needs only the brief's fields | U2P also requires `hasEmbeddedLinks` and `hasEmbeddedPhone`. ISVAPI 5.3: "omitting them will result in campaign rejection" for the Privacy Policy and Terms and Conditions URLs (`PrivacyPolicyUrl`, `TermsAndConditionsUrl`). Opt-out and help fields are optional when Twilio's default or Advanced Opt-Out is used. | U2P; ISVAPI | DIFFERS |
| 23 | EIN shape `^\d{2}-?\d{7}$` | CBI: for an EIN "must be in EIN format. E.g., 00-0000000". THPRI: "Include any dashes in the registration number." Send it with the dash (normalise before sending). | CBI; THPRI | DIFFERS |
| 24 | A DUNS number is refused (carriers take the EIN) | CBI: "Do not use a DUNS number." for a US entity; use `EIN`. | CBI | VERIFIED |
| 25 | An EIN issued in the last 15 days is a warning | CBI: new EINs "can take 30-90 days to propagate"; if the brand failed on a tax ID mismatch, "wait a few weeks before resubmitting". No page says 15 days (15 appears only in the 10 to 15 day campaign review). | CBI; DSO | DIFFERS |
| 26 | A business with an EIN cannot pick the sole-proprietor path | DSP: "If you DO have such a number, you are not eligible for a Sole Proprietor Brand". ISVSP: a US LLC "is therefore ineligible" even if it is a one-person LLC. Wrong choice gets rejected (30915) and costs fees. | DSP; ISVSP; ERR(30915) | VERIFIED |
| 27 | Sole-proprietor OTP: a one-time code to a mobile number | DSP: Twilio sends the OTP "to this mobile number from which you must respond". The reply is YES; it must come within 24 hours or the code can be re-sent. ISVSP gives the text ("replying YES") and the sender number +1 915 278 2000. | DSP; ISVSP | VERIFIED |
| 28 | The OTP number is limited | DSP and CBI: a US or Canadian mobile; "You can't acquire this mobile number from a CPaaS provider such as Twilio"; usable "no more than three times" across all sole-proprietor brands at TCR (any vendor). Email: at most ten brands; address: at most ten brands. | DSP; CBI | VERIFIED |
| 29 | The OTP must be finished within a time limit | ISVSP: valid 24 hours per code; re-send by `.../BrandRegistrations/{Sid}/SmsOtp`; TCR "may enforce a 30-day limit", then the brand is EXPIRED and must be deleted and redone. Brand deletion for sole proprietors is Console only (TSS). | ISVSP; TSS | VERIFIED |
| 30 | A sole-proprietor brand that is APPROVED counts as approved | ISVSP: approved brand still has `identity_status` UNVERIFIED until the OTP reply; "wait until the Sole Proprietor Brand is approved and verified". BR `identityStatus`: SELF_DECLARED, UNVERIFIED, VERIFIED, VETTED_VERIFIED. The poll must require VERIFIED for this brand type. | ISVSP; BR | DIFFERS |
| 31 | Sole-proprietor limits: one campaign, one number, about 3,000 segments a day | THB: one campaign; "1,000 SMS segments and MMS per day to T-Mobile (approximately 3,000 ... across US carriers)". DSP: one 10DLC number per campaign; with several numbers on the service "a random 10DLC number will be chosen". Throughput 1 message per second (CMP). | THB; DSP; CMP | VERIFIED |
| 32 | Low Volume Standard vs Standard | THB and OV: LVS up to five campaigns, "Up to 2,000 SMS segments and MMS per day to T-Mobile (approximately 6,000...)"; Standard from 2,000 up to unlimited by Trust Score. VET: LVS = a Standard brand that skipped secondary vetting; throughput 4 per second per major carrier vs up to 225 for Standard (CMP). BR: `brandType` has only STANDARD and SOLE_PROPRIETOR, so LVS is `STANDARD` plus `SkipAutomaticSecVet=true`. LVS campaigns use the Low Volume Mixed use case. | THB; OV; VET; BR; CMP | VERIFIED |
| 33 | Campaigns per brand | DSO and OV: "up to five Campaigns", more with a valid business reason. UC: 100 for nonprofit and government brands, 200 for private and public profit brands. ERR(30930): "Brand campaign limit of 100 reached". Twilio's pages disagree; do not hard-code a limit. | DSO; OV; UC; ERR(30930) | DIFFERS |
| 34 | Whether a number must be on the Messaging Service before the campaign is submitted | DSO: "Add all of the Phone Numbers that you plan on using" before submitting, and the service "must have at least one Twilio Phone Number". ISVAPI step 6 and DSP step 4 add the number after the campaign exists. U2P has no number field. Safest order: service with at least one 10DLC number, then the campaign. One campaign per service, and deleting the service deletes the campaign. | DSO; ISVAPI; DSP; U2P; ISVSP | DIFFERS |
| 35 | The campaign can be created before the brand is approved | ISVAPI: "Do not complete this section until the BrandRegistration's status is APPROVED." | ISVAPI | VERIFIED |
| 36 | The brand does not wait for the profile's approval | DSO: while the profile is pending, "you can continue to the next step". ISVAPI: submit, then go on; "does not need to have an approved status". | DSO; ISVAPI | VERIFIED |
| 37 | Timeline: brand minutes to 7 or more business days; campaign 10 to 15 days | DSO: campaign reviews "currently taking 10-15 days"; the next section of the same page says two to three weeks. Sole-proprietor campaigns are quickest (TSC); standard "up to several weeks". Profile approval 72 hours or more. | DSO; TSC | VERIFIED |
| 38 | Creating a new Messaging Service for the registration is fine | ISVAPI step 4: "create a new Messaging Service for A2P 10DLC rather than reuse an existing one"; DSO and DSP allow choosing an existing one. A service holds one campaign at a time. | ISVAPI; DSO; DSP | VERIFIED |
| 39 | After approval, a number must still be registered by carriers | TSP: after the campaign passes, "individual phone numbers ... must then be approved by the respective US carriers". Per-number statuses (UNREGISTERED, PENDING_REGISTRATION, REGISTERED, PENDING_DEREGISTRATION, FAILURE) come from a Console CSV report; Event Streams has number events. No API call that lists them was found. | TSP; ES | NOT FOUND |
| 40 | (extra) A suspended brand or campaign | TSB/TSC: suspended campaigns cannot be deleted or edited; monthly fees continue; a suspended campaign is auto-deleted after 30 days; suspended brand deletion can be asked after 60 days; error 21731 on brand update, 30033 on send, 21729 on delete. | TSB; TSC | VERIFIED |

## C. Fees (read 2026-10-12; the Help Center article was last updated 2026-09-26)

| # | Fact as the brief states it | What the official page says | URL | Status |
|---|---|---|---|---|
| 41 | The fees come from Twilio's A2P 10DLC pricing page | twilio.com/en-us/sms/pricing/us carries no registration figures; it says "subject to registration onboarding fees" and links out. The figures are in the Help Center article PRICE and the Trust Hub brand page THB. | twilio.com/en-us/sms/pricing/us; PRICE; THB | DIFFERS |
| 42 | One-time brand fee, sole proprietor | PRICE: "$4.50 one-time registration fee (no Secondary Vetting". (CMP still says $4; it predates the 2025-08-01 increase.) | PRICE; THB | VERIFIED |
| 43 | One-time brand fee, Low Volume Standard | PRICE: "Low Volume Standard Brand registration fee: $4.50 one-time". | PRICE | VERIFIED |
| 44 | One-time brand fee, Standard, with secondary vetting | PRICE: "$46 one-time registration fee (includes Secondary Vetting". VET: vetting "costs $41.50, bringing the total ... to $46". THB: $4.50 plus $41.50. (CMP says $44; stale.) | PRICE; VET; THB | VERIFIED |
| 45 | Campaign vetting fee | PRICE: "$15 vetting fee". TSC: charged "once per Campaign, at its first vetting decision". DSP: "charged a campaign verification fee at the time of external vetting". | PRICE; TSC; DSP | VERIFIED |
| 46 | Monthly campaign fee per brand and use case | PRICE: Sole proprietor $2; Standard use cases $10; Low-volume mixed $1.50; Charity or 501(c)(3) $3; Emergency services $5. "billed at time of approval, then ... each month" until the campaign is deleted. | PRICE | VERIFIED |
| 47 | A rejected brand registration still costs the one-time fee | PRICE: the brand fee "is charged at the time of creation with TCR and your Brand may still be in an unverified state". BR and ISVAPI: creating the brand "incurs fees on your Twilio Account". | PRICE; BR; ISVAPI | VERIFIED |
| 48 | A rejected campaign still costs | The $15 vetting fee is charged at the first vetting decision (row 45), so a rejected campaign pays it; the monthly fee is billed at approval (row 46). A suspended campaign still owes the monthly fee (TSC). | PRICE; TSC | VERIFIED |
| 49 | A brand resubmission costs nothing | TSB: "up to three times for free"; a fourth update returns 400 with error 21724; Twilio says future updates "may incur a fee". An appeal-based manual re-vetting costs $10 on TSB and $11 on PRICE/THB (PRICE wins; it is newer). No page gives the cost of redoing a sole-proprietor brand (delete in Console, create again). | TSB; PRICE; THB | DIFFERS |
| 50 | A campaign resubmission costs nothing | TSC: "Resubmit, don't delete and recreate"; editing keeps one vetting fee, delete and recreate "Twilio charges a new vetting fee". Console edit is on by default; API edit is Private Beta and must be enabled by Support. | TSC; REJ | DIFFERS |
| 51 | (extra) Other brand fees | PRICE/THB: Authentication Plus $12.50 per retry (public for-profit brands only); political vetting $66 to $96 a year. Not needed for our brand types. | PRICE; THB | VERIFIED |

## D. Error codes: 30886 to 30893, 30895, 30907 to 30925, 30932, 30942 to 30964, 30971, 30972

All 54 codes in the research list have a page on twilio.com/docs/api/errors. Resubmittable = Twilio's page or REJ says the same campaign can be corrected and sent again. Meaning and fix are in my words; the "fields" column is what the build should reopen (Twilio's `errors[].fields` values are not on these pages, so these are my mapping).

| Code | Meaning | What to fix | Resubmittable | Fields to reopen | Status |
|---|---|---|---|---|---|
| 30886 | Campaign description unclear | Say who sends, who receives, why; match use case and samples; name the real business | Yes | description | VERIFIED |
| 30887 | Opt-out not shown clearly | Describe how to stop in the opt-in flow; if self-managed, give opt-out keywords and a reply naming the brand | Yes | opt-in flow, opt-out words and reply | VERIFIED |
| 30888 | Age gate missing or weak | Add a real age check (full date of birth or a verifier) and describe it | Yes | opt-in flow | VERIFIED |
| 30889 | Says phone numbers are in messages, samples show none | Put a representative phone number in the samples, or untick the phone-number box | Yes | samples, phone-number box | VERIFIED |
| 30890 | Help reply too thin | Help reply must name the brand and give a phone or email | Yes | help reply | VERIFIED |
| 30891 | Website cannot be verified | Working public site; for a pre-launch site give a public screenshot of the opt-in; give the direct opt-in link | Yes | website, opt-in flow | VERIFIED |
| 30892 | Shortened link or unsecured link in a sample | Use the brand's own short domain or the full address, always https | Yes | samples | VERIFIED |
| 30893 | Samples do not match the use case | Real, specific samples; brackets for variable parts; business name and opt-out text in them | Yes | samples | VERIFIED |
| 30895 | Direct lending not declared | Say "Direct Lending" in the description and tick the lending box if the business lends | Yes | description, lending box | VERIFIED |
| 30907 | Website does not match brand, purpose or samples | Live site for the same business named in the brand; make site, description, flow and samples agree | Yes | website, description, opt-in flow, samples | VERIFIED |
| 30908 | Privacy policy missing or not compliant | Public policy linked in the flow; must say mobile data is not shared for marketing; one policy only | Yes | privacy policy link, opt-in flow | VERIFIED |
| 30909 | Opt-in flow incomplete or unverifiable | Describe every opt-in path start to finish with site, privacy and terms links; add public screenshots if behind a login | Yes | opt-in flow | VERIFIED |
| 30910 | Not in English | Write every field in English; add a translation of other-language pages | Yes | all text fields | VERIFIED |
| 30911 | Same text reused across fields | Write description, opt-in flow and samples separately, each for its own purpose | Yes | description, opt-in flow, samples | VERIFIED |
| 30912 | Looks personal, not application-to-person | Describe the business and the system that sends the messages | Yes | description, opt-in flow, samples | VERIFIED |
| 30913 | Marketing and informational consent combined | Separate, unchecked marketing consent; written consent for marketing | Yes | opt-in flow | VERIFIED |
| 30914 | Sole-proprietor campaign title differs from the registered name | Use the registered name (fix the brand first if the name changed) | Yes (brand fix may need the campaign deleted first, new $15) | description, brand name | VERIFIED |
| 30915 | Registered as sole proprietor but it is a legal entity | Register as Standard or Low Volume Standard with the EIN; a true sole proprietor resubmits with own name | No as is: new brand of the right type | brand type, brand | VERIFIED |
| 30916 | Lead generation vs lead nurture mismatch | Pick the use case that matches the traffic; align description and samples | Yes | use case, description, samples | VERIFIED |
| 30917 | An opt-in method not fully described | Full journey for each method: where, what wording, what action | Yes | opt-in flow | VERIFIED |
| 30918 | Business name differs from the legal name | Use the exact name from the CP 575 or 147C; add the DBA to the brand | Yes (brand fix may need the campaign deleted first, new $15) | brand name, samples | VERIFIED |
| 30919 | Website lacks business or messaging detail | Show business name, contact, what it sells, what messages, how people opt in | Yes | website, opt-in flow | VERIFIED |
| 30920 | Website is only a form | Submit the main business site, not a lead form | Yes | website | VERIFIED |
| 30921 | Website needs a login | Public address or hosted screenshots or a video of the flow | Yes | website, opt-in flow | VERIFIED |
| 30922 | Website could not be verified | Live, public site matching brand name and flow; link the direct opt-in page | Yes | website, opt-in flow | VERIFIED |
| 30923 | Consent required to use the service | Messaging consent must be optional, unchecked, separate from terms | Yes | opt-in flow | VERIFIED |
| 30924 | Consent wording missing or weak | Show message type, frequency, "Message and data rates may apply", opt-out; give a screenshot or address | Yes | opt-in flow | VERIFIED |
| 30925 | Consent box pre-ticked | Separate unchecked box, apart from accepting the terms | Yes | opt-in flow | VERIFIED |
| 30932 | Privacy policy allows sharing mobile data, or lacks the non-sharing statement | State mobile data and consent are not shared or sold; remove sharing language; link it | Yes (the page lists no "resubmit" step; REJ says correct and use the available resubmission) | privacy policy link, opt-in flow | VERIFIED |
| 30942 | Loan marketing content | Not allowed; servicing existing borrowers may fit another use case | No | none | VERIFIED |
| 30943 | Third-party debt collection | Not allowed; first-party creditor messages may fit another use case | No | none | VERIFIED |
| 30944 | Gambling or betting | Not allowed, licensed or not | No | none | VERIFIED |
| 30945 | Sweepstakes or contests | Not allowed | No | none | VERIFIED |
| 30946 | Stock alerts | Not allowed | No | none | VERIFIED |
| 30947 | Cryptocurrency | Not allowed | No | none | VERIFIED |
| 30948 | High-risk investment (forex, binary options) | Not allowed | No | none | VERIFIED |
| 30949 | Debt reduction or consolidation | Not allowed; creditors talking to own customers may fit another use case | No | none | VERIFIED |
| 30950 | Credit repair | Not allowed | No | none | VERIFIED |
| 30951 | Third-party lead generation or MLM | Not allowed; consent cannot pass between companies | No | none | VERIFIED |
| 30952 | Use case not federally compliant | Not allowed; ask counsel if it can be restructured | No | none | VERIFIED |
| 30953 | Sex or adult content | Not allowed (CTIA SHAFT) | No | none | VERIFIED |
| 30954 | Hate speech or violence | Not allowed (SHAFT) | No | none | VERIFIED |
| 30955 | Alcohol promotion | Not allowed as submitted; legitimate alcohol brands need 21+ age gate on a new registration | No | none | VERIFIED |
| 30956 | Alcohol without age verification | Build a 21+ age gate first, then register a new campaign | No | none | VERIFIED |
| 30957 | Firearms or explosives | Not allowed (SHAFT) | No | none | VERIFIED |
| 30958 | Tobacco or vape | Not allowed (SHAFT) | No | none | VERIFIED |
| 30959 | Fraudulent or misleading content | Permanent; keep business details accurate | No | none | VERIFIED |
| 30960 | Looks like phishing | Permanent; may lead to account action | No | none | VERIFIED |
| 30961 | Poor domain reputation | Clean the domain first; register anew with a clean domain | No | none | VERIFIED |
| 30962 | Deceptive marketing | Not allowed; claims must be true | No | none | VERIFIED |
| 30963 | Public URL shortener in the campaign | Use full or own-branded addresses | Yes (eligible from 2026-09-15) | samples, description | VERIFIED |
| 30964 | http:// link in the campaign | Use working https addresses everywhere | Yes (eligible from 2026-09-15) | samples, description, opt-in flow | VERIFIED |
| 30971 | Business contact email cannot be verified | Prefer an address on the business's own domain; a free-mail address may pass if it is published on the official site or profile | Yes | contact email | VERIFIED |
| 30972 | Contact is not a verified representative | Use an officer or employee, email on the business domain; add a letter of authority if a third party files | Yes | contact name and email | VERIFIED |

Other 30xxx pages that exist but are outside the list (the build should still handle them as unknown-code links or add them): 30880 unknown error, 30881 invalid brand support email, 30882 terms URL missing, 30883 content violation (not resubmittable), 30884 spam or phishing (not resubmittable), 30885 high risk (not resubmittable), 30894 invalid brand information, 30896 opt-in error, 30897 disallowed content, 30898 excessive EIN, 30899 to 30906 carrier or process rejections, 30926 to 30931 (shared campaign, opt-in evidence for another company, influencer, emergency alerts, 100-campaign limit, consent must be declinable), 30933 privacy URL required, 30934 terms URL required, 30936 help keyword reply, 30937 number limit, 30940 cannabis or CBD, 30941 prescription or controlled substance (not resubmittable). 30938, 30939 and 30965 to 30970 have no page. Brand-side codes seen on TSB: 21724 (more than three brand updates), 21731 (suspended brand), 21736 to 21741 (brand contact email 2FA failures).

## Counts

Facts (sections A to C, rows 1 to 51): VERIFIED 32, DIFFERS 16, NOT FOUND 3.
Error codes (section D, 54 codes): VERIFIED 54 (page exists), NOT FOUND 0.
Total: VERIFIED 86, DIFFERS 16, NOT FOUND 3.

## A2P_STEP_MODES (own separately owned, upgraded account; Account SID + Auth Token only)

| Step | Mode | Why |
|---|---|---|
| `profile` | Console only | TH: primary profile "can only be created within the Twilio Console"; the ISV route to a secondary profile has no page for a separately owned account (row 5). Sole proprietor: Starter profile in the Console (DSP). |
| `brand` | Console only | OV, DSO, DSP name the Console for direct customers; the BrandRegistrations API is documented for ISVs (row 6). |
| `service_link` | Console only | No separate call; it happens inside the campaign (Console form picks the service, or `POST .../Compliance/Usa2p` documented for ISVs). |
| `campaign` | Console only | U2P: "intended only for use by Independent Software Vendors (ISVs)". |
| status read (brand) | API | `GET /v1/a2p/BrandRegistrations/{Sid}` and the list call. |
| status read (campaign) | API | `GET /v1/Services/{MG}/Compliance/Usa2p/{QE...}`. Works on API-made records; for Console-made ones no page confirms it (row 11). |

So `mode` is `guided` for every client, and the "API" run path has nothing to call. No Twilio page says the brand or campaign API refuses a direct customer's token; trying it is an unverified experiment, not a documented path (see "differently").

## A2P_FEES (read 2026-10-12 from PRICE, updated 2026-09-26, and THB)

| Brand type | Brand fee (one time) | Campaign vetting (one time, per campaign) | `oneTimeCents` (brand + vetting) | `monthlyCents` |
|---|---|---|---|---|
| `sole_proprietor` | $4.50 (no secondary vetting) | $15.00 | 1950 | 200 ($2, Sole Proprietor use case) |
| `low_volume_standard` | $4.50 (no secondary vetting) | $15.00 | 1950 | 150 ($1.50, Low Volume Mixed; $10 for a standard use case) |
| `standard` | $46.00 ($4.50 + $41.50 secondary vetting) | $15.00 | 6100 | 1000 ($10, standard use cases; special use cases $3 to $5) |

`checkedOn: "2026-10-12"`. Charged by Twilio to the client's account, passed through at cost. Brand fee at creation even if the brand then fails; vetting fee at the first campaign vetting decision, so a rejected campaign still costs it; monthly fee starts at approval. Free: up to three brand resubmissions and any number of campaign edit-and-resubmit rounds (not delete and recreate). Not free: brand appeal $11; recreating a campaign $15.

## What the build must do differently

1. `A2P_STEP_MODES` is Console only for `profile`, `brand`, `service_link` and `campaign`. The first run is always guided; `mode = 'api'` has no verified path. Do not build the Trust Hub or BrandRegistrations/Usa2p POST calls for the client's own account. Keep only the status reads (API). If Renan wants to test the ISV-documented calls with a client's token later, ship it behind a flag with a fallback to guided, never as the default.
2. The poll cannot assume the API sees a Console-made brand or campaign (row 11). On an empty or 404 read, list brands (`GET .../BrandRegistrations`) and then campaigns per service; if still nothing, show "enter the status from your Console" with the "I did this" SID check.
3. Status names: brand `PENDING, APPROVED, FAILED, IN_REVIEW, DELETION_PENDING, DELETION_FAILED, SUSPENDED`; campaign `PENDING, IN_PROGRESS, VERIFIED, FAILED, SUSPENDED` (`VERIFIED` is approved). A sole-proprietor brand counts as approved only when `identityStatus = VERIFIED` (OTP answered).
4. `a2pFormSchema`: add the Privacy Policy URL, Terms and Conditions URL, `hasEmbeddedLinks`, `hasEmbeddedPhone` and, for a public for-profit company, a brand contact email; set the opt-in flow limit to 2,048 (pages disagree); keep EIN with its dash; do not hard-code five campaigns per brand or five brands per EIN.
5. `reviewA2p`: drop the 15-day EIN warning for "30 to 90 days to show up in tax databases; wait a few weeks after a brand failed on the tax ID"; a free-mail contact email is a warning, not a failure, for 30971 (it passes if the address is published on the official site); http links map to 30964 and 30892, shortened links to 30963 and 30892, and 30891 is only "website cannot be verified"; HELP wording is not part of 30924 (help reply is 30890); "lead generation" is refused only when third-party (30951), not first-party.
6. `A2P_FEES`: use the table above, including `checkedOn`. The fee tick text must say the brand fee, the $15 vetting fee and the monthly fee; "a rejected registration still costs" is true for the brand fee and the vetting fee, not for the monthly fee.
7. `A2P_CODES`: fill from section D. `resubmittable: false` for 30942 to 30962 (plus 30883 to 30885, 30941, 30940); 30915 needs a new brand type, not an edit; 30914 and 30918 need a brand fix, which may force deleting the campaign and paying a new $15. "Fix and resubmit" edits the existing campaign (no second vetting fee); the API edit is Private Beta, so the Console is the only dependable edit path. Show a fee note before any "delete and recreate".
8. Order for a Standard or Low Volume Standard campaign: profile, brand approved, a service holding at least one 10DLC number, then the campaign. Sole proprietor: exactly one 10DLC number on the service; the OTP mobile must be a real US or Canadian mobile (not a Twilio number), used at most three times ever; tell the owner the code expires in 24 hours and the whole verification in 30 days.
9. Show the post-approval step honestly: Twilio still registers each number with carriers afterwards (days); no API call to list per-number status was found, so "Add to texting" can only be driven by service membership (task 27), not carrier status.
