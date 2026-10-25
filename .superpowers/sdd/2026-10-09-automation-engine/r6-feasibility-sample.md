# R6 lead engine: measured feasibility sample (2026-10-25)

Research only. No code changed, no lock taken, nothing committed. This answers critique item 5 (`r6-lead-engine-spec-critique.md`, "Run a feasibility sample by hand and put the measured table in the spec") for HVAC and plumbing in Tampa FL and Dallas TX.

Labels: **[M]** measured in this sample today; **[R]** read today on the official page (URL given); **[A]** assumption or estimate; **[S]** not read today. Business names, people's names, phones and email addresses are not stored here. Rows are identified by number and website domain only (one domain that contains a person's name is redacted).

## 1. Headline

| Measure (all 200 candidates) | Result [M] | 95% interval |
|---|---|---|
| Candidates checked | 200 (100 from licence files, 100 from Overture; Foursquare 0, not accessible) | — |
| Own live website found | 73 / 200 = **37%** (Overture 47%, licence files 26%) | 30–43% |
| Site verified by the record's licence number or phone on the site | 38 / 200 = 19% (licence files 16 / 100) | 14–25% |
| Own site readable by our reader | 63 / 200 | — |
| Published email address on the site | 41 / 63 readable own sites = **65%** (= 20% of all candidates) | 53–76% |
| Free-mail among sites with an email (gmail, yahoo, outlook, sbcglobal, verizon) | 9 / 41 = **22%** (8 free-mail only) | 12–37% |
| Notice that the site will not sell, share or transfer personal information | 10 / 63 = **16%**; 10 of the 28 privacy pages read = 36% | 9–27% |
| No online booking and no web form | 11 / 63 = **17%** | 10–29% |
| No online booking (spec strength 3 "No online booking") | 46 / 63 = 73% | 61–82% |
| Sendable at the default bar (own site, published email, no notice, no online booking) | 25 / 200 = **12.5%** of candidates; 25 / 63 = 40% of readable own sites | 9–18% |
| Machine time per site read | mean 3.3 s, max 29 s (114 sites in 55 s on 8 workers) | — |
| Person time per sendable lead (address confirmation and site triage) | about 2 minutes [A] | — |

Plainly: about one candidate in eight ends up with an address we may email at the default strength. The address rate is good once a real site is found (two in three). Finding the real site is the bottleneck, and it is much worse from licence files than from Overture.

## 2. Method

**Sample frame [M].** For each (source, area, trade), all eligible rows were pooled and 25 were drawn with a deterministic hash order (re-runnable).

| Source | Area filter | Trade filter | Pool | Drawn |
|---|---|---|---|---|
| FL DBPR construction file | business city = TAMPA, status current and active | HVAC: CAC, RA, CMC, RM. Plumbing: CFC, RF | HVAC 399, plumbing 237 | 25 + 25 |
| TX TDLR open data | business county = DALLAS (the file has no city) | license_type = "A/C Contractor" | 1,758 | 25 |
| TX TSBPE Responsible Master Plumber list | CITY = DALLAS, status Current | all RMP rows | 95 | 25 |
| Overture Places release 2026-10-21.0 | city bounding box and address locality = Tampa or Dallas, not closed | `taxonomy.primary` = `hvac_service` or `plumbing` | Tampa HVAC 289, plumbing 166; Dallas HVAC 233, plumbing 224 | 4 × 25 |
| Foursquare OS Places | — | — | not accessible without an account | 0 |

**Finding the site.**
- Overture rows: the source's website field.
- Licence rows: first an Overture match in the same area by normalised business name or by phone (free); otherwise the spec's own website finder, a web-search query "official website of {business}, {city}, {state}" (71 searches). Three DBPR rows whose business name is the word INDIVIDUAL were not searched (6% of DBPR rows), because searching would mean searching a person's name.
- A candidate site counts as **verified** when the record's licence number (licence rows) or the record's phone (TSBPE and Overture rows) appears on the pages read. This is the spec's keep rule (L130).

**Reading the site [M].** A small script read the home page plus up to five same-site pages whose link text or path looked like contact, about, booking or request, plus the first privacy-policy link.
- robots.txt was obeyed for every page.
- The reader used an honest user agent and did not retry with a browser identity when a site refused it.
- No logins, no forms filled, nothing sent, no SMTP probing.
- It recorded:
  - email addresses in `mailto:` links, Cloudflare-protected addresses and visible text (script and style text excluded);
  - booking-tool fingerprints: ServiceTitan or Schedule Engine, Housecall Pro, Jobber, Acuity, Calendly, Square, Sera, FieldPulse, LeadConnector booking and others;
  - web forms (an email, tel or message field, or a known form builder);
  - chat widgets and `sms:` links;
  - a notice in the style of 15 U.S.C. 7704(b)(1) (will not sell, share, rent or transfer email or personal information; the CCPA link "Do Not Sell My Personal Information" was excluded);
  - SMS-only consent notices;
  - the licence number and the phone.
- Email domains were then checked for MX records (DNS only).

**Labels set by hand [A].** Each site was labelled own, lead-gen or directory, national brand, or wrong or parked, from the name against the domain, the pages and licence numbers. The lead-gen label is a judgement. Those sites use keyword domains, generic or inconsistent brand names and broad city lists, and none of the 12 readable ones showed any licence number, against 32 of 63 own sites.

**Accuracy check [M].** Six sites were re-read by a second method (a text-only page reader): 25, 70, 84, 88, 127 and 8.
- Email: 6 of 6 agreed.
- Licence number: 5 of 5 agreed.
- No booking tool was missed. Our reader also found two widgets (Podium, ServiceTitan) that the text-only reading could not see.
- Widgets injected later by tag managers are still missed. So booking and chat rates are floors, and "no booking" is an upper bound.

## 3. Sources: access, fields, filters and terms

| Source | Access today, no account | Website / phone / email in the data | How to filter by trade and area | Terms read today |
|---|---|---|---|---|
| **Florida DBPR construction licensee file** | Yes. One CSV, 47 MB, last modified 2026-10-25; robots.txt allows it [M] | **No website, no phone, no email** [M]. Business name (DBA), business address, county code, licence number, status | Column 2 class code (CAC, RA, CMC, RM = HVAC; CFC, RF = plumbing); column 9 city; column 12 county code (39 = Hillsborough); columns 14–15 status C and A | Free download of public records under Florida's public-records law; data refreshed weekly; NULL & VOID, delinquent and involuntarily inactive records excluded; no use restriction stated [R] https://www2.myfloridalicense.com/construction-industry/public-records/ and https://www2.myfloridalicense.com/public-records-read-medisclaimer/ |
| **Texas TDLR, "TDLR - All Licenses" (data.texas.gov)** | Yes, by the Socrata API; robots.txt allows `/resource` with a 1 s crawl delay [M] | **For A/C Contractor rows: no phone, no address, no city** (0 of 20,462 statewide rows have any of them) [M]. Only business name, licence number, county, expiry, owner name. Electrical Contractor rows do carry the business phone (14,025 of 14,031) [M] | `$where=license_type='A/C Contractor' AND upper(business_county)='DALLAS'`; no city filter is possible | Licence field blank; attribution TDLR, rows updated 2026-10-19 [R] https://data.texas.gov/api/views/7358-krk7.json. The portal links only to its platform's terms page, which returned an empty page today [S] |
| **TDLR's own licence files** (`ltairref.csv` for A/C contractors) | **Not automatically.** tdlr.texas.gov robots.txt disallows `/*.csv` [M], so the engine may not fetch it; a person may download it | The published file format lists business phone and address fields [R] https://www.tdlr.texas.gov/dbproduction2/lrformat.txt | Same | Files updated daily; no terms or use restriction on the page [R] https://www.tdlr.texas.gov/LicenseSearch/licfile.asp |
| **Texas TSBPE Responsible Master Plumber list** | Yes. CSV, 2 MB, robots.txt allows it [M] | Company name, licence number, address, city, county, **phone** (103 of 105 Dallas rows), insurance expiry; no website, no email [M]. The address and phone belong to the licensed individual's record and may be personal [A] | `LIC_STATUS='Current'`, `CITY` or `COUNTY` | Tables updated daily, current as of the previous work day; the Board makes no guarantees; no use restriction stated [R] https://tsbpe.texas.gov/free-licensee-list/ (file https://tsbpe.texas.gov/download-csv/RMP/) |
| **Overture Maps Places** | Yes. Anonymous S3, `s3://overturemaps-us-west-2/release/2026-10-21.0/theme=places/type=place/*`, DuckDB 2.0 with httpfs on this PC; both metro boxes extracted in 8.5 s [M] | Trade rows in the two metro boxes (1,904): website 90%, phone 99%, email field 28%; sample rows with a website field 83 of 100 [M]. Do not use the email field directly: of 28 sample rows with it, only 7 showed an address on the business's own site [M] | `taxonomy.primary in ('hvac_service','plumbing')`, bbox, `addresses[1].locality` | Per-source licences: most sources CDLA Permissive 2.0; Foursquare-derived data Apache 2.0 with its NOTICE; AllThePlaces CC0 [R] https://docs.overturemaps.org/attribution/. CDLA Permissive 2.0 lets a recipient use, modify and share the data, requires the licence text when sharing the data, and puts no restriction on Results [R] https://cdla.dev/permissive-2-0/. Release 2026-10-21.0 [R] https://docs.overturemaps.org/release-calendar/. Each record's `sources.license` says the same (CDLA-Permissive-2.0, Apache-2.0, CC0-1.0) [M] |
| **Foursquare OS Places** | **No.** It needs a Places Portal account and access token (an Iceberg catalog replaces the legacy public bucket). The Hugging Face copy is gated: sign-in plus a form asking organisation, title, country and use, and the agreement lets the authors use your organisation's name and logo in their marketing. Anonymous file requests returned 401. The legacy S3 bucket now lists only LICENSE.txt and NOTICE.txt [M] | — | — | Apache 2.0 [R] https://docs.foursquare.com/data-products/docs/access-fsq-os-places and https://huggingface.co/datasets/foursquare/fsq-os-places. Part of this data already reaches us inside Overture (198 source entries in our trade rows) [M] |

**Which source covers which trade in which state [M]:**
- **Florida:** the DBPR construction file covers HVAC (CAC, RA, CMC, RM) and plumbing (CFC, RF), and also roofing and general contractors. It has **no electrical contractors** (no EC or ER class codes in the file); electrical sits with a separate board.
- **Texas HVAC:** TDLR. The open-data copy gives name, licence and county only.
- **Texas plumbing:** TSBPE only (TDLR has no plumbing types).
- **Overture:** both trades in both states.

## 4. Results per source, area and trade (25 candidates each) [M]

"Readable" means an own site our reader could read; the email, notice, booking, form and chat columns use it as their base.

| Source, area, trade | Website URL found | Own live site | Verified (licence or phone on site) | Readable own site | Email published | Free-mail (of emails) | No-share notice | Online booking | Web form | Chat or text | No booking and no form | No online booking | Sendable at strength 3 | Lead-gen or directory | National brand | Wrong or parked | Dead URL | Refused our reader (403) | robots disallow |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| FL DBPR, Tampa, HVAC | 11 | 9 | 6 | 7 | 5/7 | 2/5 | 0/7 | 1/7 | 5/7 | 1/7 | 1/7 | 6/7 | 4 | 0 | 0 | 1 | 1 | 2 | 0 |
| FL DBPR, Tampa, plumbing | 8 | 7 | 3 | 7 | 3/7 | 0/3 | 1/7 | 2/7 | 6/7 | 2/7 | 1/7 | 5/7 | 1 | 0 | 0 | 0 | 1 | 0 | 0 |
| TX TDLR, Dallas County, HVAC | 3 (+1 national brand) | 3 | 2 | 3 | 1/3 | 1/1 | 1/3 | 2/3 | 3/3 | 1/3 | 0/3 | 1/3 | 0 | 0 | 1 | 0 | 0 | 0 | 0 |
| TX TSBPE, Dallas, plumbing | 9 | 7 | 5 | 7 | 7/7 | 0/7 | 1/7 | 0/7 | 6/7 | 0/7 | 1/7 | 7/7 | 6 | 1 | 0 | 0 | 1 | 0 | 0 |
| Overture, Tampa, HVAC | 20 | 12 | 3 | 9 | 4/9 | 1/4 | 2/9 | 3/9 | 6/9 | 2/9 | 3/9 | 6/9 | 1 | 1 | 3 | 2 | 2 | 3 | 0 |
| Overture, Tampa, plumbing | 19 | 13 | 5 | 11 | 7/11 | 1/7 | 3/11 | 3/11 | 8/11 | 3/11 | 2/11 | 8/11 | 3 | 0 | 1 | 2 | 3 | 2 | 0 |
| Overture, Dallas, HVAC | 21 | 12 | 9 | 11 | 10/11 | 4/10 | 1/11 | 2/11 | 10/11 | 2/11 | 1/11 | 9/11 | 8 | 7 | 1 | 0 | 1 | 3 | 1 |
| Overture, Dallas, plumbing | 23 | 10 | 5 | 8 | 4/8 | 0/4 | 1/8 | 4/8 | 6/8 | 3/8 | 2/8 | 4/8 | 2 | 10 | 0 | 2 | 1 | 1 | 2 |
| **Licence files (100)** | 31 | 26 | 16 | 24 | 16/24 (67%) | 3/16 | 3/24 | 5/24 | 20/24 | 4/24 | 3/24 (12%) | 19/24 | 11 | 1 | 1 | 1 | 3 | 2 | 0 |
| **Overture (100)** | 83 | 47 | 22 | 39 | 25/39 (64%) | 6/25 | 7/39 | 12/39 | 30/39 | 10/39 | 8/39 (21%) | 27/39 | 14 | 18 | 5 | 6 | 7 | 9 | 3 |
| **All (200)** | 114 | 73 | 38 | 63 | 41/63 (65%) | 9/41 (22%) | 10/63 (16%) | 17/63 (27%) | 50/63 (79%) | 14/63 (22%) | 11/63 (17%) | 46/63 (73%) | 25 | 19 | 6 | 7 | 10 | 11 | 3 |

How the licence rows found their sites [M]:
- An Overture match gave a candidate for 26 of 100 rows; 13 were verified on the site.
- The web-search finder ran 71 times. It gave 5 candidates (7%), and 3 of them were verified (4%). It found none for TSBPE (0 of 16) and no verified site for TDLR (0 of 22).
- At the spec's search price ($10 per 1,000 [S]) that is about $0.24 in search fees per verified site, before tokens.

## 5. Coverage and overlap [M]

Exact normalised-name matching (plus phone for TSBPE) is a lower bound: spelling and DBA differences are missed.

| Licence pool | Rows | Also in Overture (same area) | Of those, with a website in Overture |
|---|---|---|---|
| FL DBPR Tampa HVAC | 399 | 104 (26%) | 96 |
| FL DBPR Tampa plumbing | 237 | 65 (27%) | 58 |
| TX TDLR Dallas County A/C | 1,758 | 370 (21%) | 335 |
| TX TSBPE Dallas RMP | 95 | 33 (35%; 27 by phone) | 30 |

| Overture in-city pool | Rows | Matches an active licence record | Distinct phones | Rows sharing a domain |
|---|---|---|---|---|
| Tampa HVAC | 292 | 126 (43%) | 276 | 261 rows with a domain, 226 distinct domains |
| Tampa plumbing | 170 | 89 (52%) | 157 | 153 / 131 |
| Dallas HVAC | 240 | 67 (28%, against Dallas County TDLR only) | 230 | 211 / 194 |
| Dallas plumbing | 229 | 49 (21%) | 215 | 217 / 189 |

- **Duplicates in Overture:** 4–8% of rows repeat a phone, and 8–15% share a domain with another row (chains, brand pages, lead-gen sites). Shops listed under both trades: 5 domains in Tampa, 3 in Dallas.
- **Inside the sample:**
  - Row 30 (DBPR) and row 112 (Overture) are the same business (same domain).
  - Rows 51 and 69 are two different Overture "businesses" on one lead-gen domain.
- **Dedupe rule that works:** website domain first, then the phone (last 10 digits). Free-mail domains must never be used as a dedupe or block key (22% of emailers use one).

**What each source is good for:**

| | FL HVAC | FL plumbing | TX HVAC | TX plumbing |
|---|---|---|---|---|
| Licence file gives a business we can reach by site | DBPR: 9 of 25 own sites, 6 verified | DBPR: 7 of 25, 3 verified | TDLR: 3 of 25, 2 verified | TSBPE: 7 of 25, 5 verified; best licence source (has the phone) |
| Overture gives an own site | 12 of 25 | 13 of 25 | 12 of 25, but 7 lead-gen | 10 of 25, but 10 lead-gen |
| Best combination | Overture rows matched to DBPR (licence active) | same | Overture, screened for lead-gen; TDLR for the licence check | TSBPE joined to Overture by phone |

## 6. Other findings the spec should absorb [M]

1. **Overture belongs in the spec, and its noise is measurable.** The spec ranks OpenStreetMap (not sampled here) and has no Overture source.
   - Overture gave own sites for 47% of rows, against 26% for licence files.
   - Of its 83 URLs, 18 were lead-gen or directory sites (10 of 25 in Dallas plumbing), 7 were dead (no DNS or 404), 6 were wrong or parked (one plumbing listing points to a payday-loan page; one points to a domain-sale page), and 5 were national-brand pages.
   - A cheap screen can drop the lead-gen sites before any audit: keyword domain, generic name, no licence number on the site, and no licence-file match. The screen catches all 12 readable lead-gen sites. It also flags many real Dallas sites, since only 13 of 29 own Dallas sites show a licence number.
2. **Licence files are verification, not discovery.** Corrections to the spec (L63, L125):
   - Florida's file has no phone.
   - TDLR's open data has no phone or address for A/C contractors.
   - TDLR's full-field CSV may not be fetched automatically (robots.txt).

   "Automatic weekly import of air conditioning contractor types" therefore gives names and licence numbers only. Use the licence files to confirm an active licence and to match a licence number on the site, and use Overture to discover.
3. **The no-share notice mostly lives in privacy policies.** All 10 notices found were on sites whose privacy page we read; we found one on 10 of the 28 privacy pages read (36%). A reader that skips the privacy page would miss most of them. The spec's refusal rule should name the privacy page as a page to read. Separately, 7 sites carry an SMS-consent notice (mobile numbers and opt-in data will not be shared), 4 of them with no other notice. That notice is about phone numbers, not email addresses, and should not trigger the refusal (a reading for counsel).
4. **Addresses are often not on the site's own domain.**
   - 9 of 41 sites publish a free-mail address.
   - 5 of 41 publish only an address on another domain (a sister brand or parent company).
   - "A company is found or created by the site's domain" (L144) must accept a second domain, and the domain block must skip free-mail.
5. **Many published addresses look personal.** On a second read of the 63 own sites, 36 of the 68 addresses found were not a role word (info, office, service and so on); most look like a first name, and a few are placeholders. 15 of 42 emailing sites publish only such addresses. These are personal data in the privacy sense; store them only on the lead and delete them with it.
6. **Undeliverable at the domain level.**
   - 2 of 42 email domains have no MX record. One site publishes only an address on a domain with no MX, and one publishes a malformed address next to a good one.
   - 10 of 114 candidate URLs were dead.
   - The data decays. A DNS MX check before "confirm" removes the domain-level bounces without SMTP probing.
7. **Our reader is refused often.** 11 of 114 sites returned 403 to an honest automated reader, and 3 disallow it by robots.txt. The light audit has the same blind spot; those leads need a person or must stay phone-only.

## 7. Minutes per lead

**Measured, machine [M]:**
- Site read: mean 3.3 s, max 29 s; 114 sites in 55 s with 8 parallel workers.
- Overture extraction: 8.5 s for both metro boxes.
- Licence files: seconds to filter.
- The whole sample (pull, match, 71 searches, 114 site reads, MX checks) took about 21 minutes of agent wall-clock for 200 candidates, about 6 s per candidate with parallel calls. This is not a stand-in for a person's time.
- Individual web-search latency was not timed.

**Person time, estimated [A]** (no person was timed; no call was placed):

| Task | Minutes | Basis |
|---|---|---|
| Confirm a published address (open the contact page, check the address and the privacy notice) | about 1 per emailable lead [A] | Spec L159 assumes 150 an hour (0.4 min); the notice check on the privacy page adds time |
| Screen a flagged site (lead-gen, wrong, national) | about 0.5 per flagged URL [A] | 31 of 114 URLs needed this |
| **Per sendable lead at strength 3** | **about 2** [A] | 1.6 confirmations (41 emailers for 25 sendable) and 1.2 screenings per sendable lead [M ratios] |
| Test call | 5 per test [A] | Audit spec §5.5 "about 5 minutes per test" [A there]; the R6 spec's 2 minutes (L157) contradicts it |
| Test calls per strength-4 lead (one in hours, one after hours; the callback is detected by the system) | about 10 per lead tested; about 20 per strength-4 lead at the spec's 50% miss rate [A] | Audit §5.5 and spec L157 |
| Reviews check (open the listing, sort by newest, count replies among the 10 newest) | 3–5 per lead [A] | Audit spec: each task form "3–5 minutes" [A there]; §5.6 method |

## 8. Recommended thresholds

### 8.1 `AUDIT_LIGHT_MONTHLY_CAP`: keep 1,000, with a free pre-screen that does not count as an audit

- **Measured ratio [M]:**
  - Without a screen, the engine audits every URL: 114 site reads for 25 sendable leads, **4.6 audits per sendable lead**.
  - With a free pre-screen first (DNS resolves, HTTP 200, robots allows, not a known lead-gen pattern, not a national-brand domain), only readable own sites are audited: 63 for 25, **2.5 per sendable lead**.
- **What 1,000 supports:**
  - With the pre-screen: about 400 sendable leads a month, about 1,100 sends at 2.8 sends per lead (critique's figure [A]), roughly 50 sends a working day. That covers the pilot and the "never mass" caps.
  - Without it: about 220 leads (about 30 sends a day).
- **Full ramp:** 750 leads a month (critique's model [A]) needs about 1,900 audits with the pre-screen, so raise the cap to 2,000 only then. Formula for the spec: cap ≈ 2.5 × planned new leads per month (screened), or 4.6 × (unscreened).
- **The real limit is supply, not the cap [A, from M rates]:**
  - Tampa city, both trades, deduplicated: about 900 candidates, about 110 sendable leads in total.
  - Dallas city plus Dallas County TDLR: about 1,900 candidates, about 90–270 sendable, because TDLR yields almost nothing (0 of 25 sendable; 95% interval 0–13%).
  - Two cities × two trades ≈ 200–380 sendable leads, **once**. At 2.8 sends per lead and 40 sends a day that is about three to five weeks of sending.
  - The forecast must plan new metros or trades every month. A metro (for example Hillsborough plus Pinellas plus Pasco) is several times a city.

### 8.2 Q3 "50% rule": change the denominator, and set the trigger at 40% plus a yield gate

- As written ("fewer than half of qualified leads end up with a confirmed address"), the rule measures the wrong thing:
  - Among qualified leads (readable own site at strength ≥ 3, that is no online booking), the share with a usable address (published, no notice) is 25 / 46 = **54%** (95% interval 40–68%) [M].
  - So 50% sits inside the noise. The rule would fire or not by chance, and when sites are found the address rate is fine.
  - The loss is earlier: only 37% of candidates have an own site at all (licence files 26%, TDLR 12%).
- **Recommended rule:**
  1. After the first **100 qualified leads**, add Apollo (Q3 B) or switch the run to Phone first if fewer than **40%** have a confirmed address. 40% is the lower edge of the measured interval, so falling below it means worse than this sample, not bad luck.
  2. Add a yield gate. If **sendable leads per 100 candidates fall below 8** (measured 12.5, interval 9–18), or the month's sendable leads fall below the plan, add a source, a metro or a trade before adding Apollo.
- Track both by source: TDLR alone will fail gate 2.

### 8.3 Expected bounce baseline and the self-pause thresholds

- **Baseline:**
  - Measured domain-level floor [M]: 1 of 41 emailing sites (2%, interval 0–13%) publishes only an address on a domain with no MX, and 2 of 42 email domains have no MX.
  - Mailbox-level bounces cannot be measured without sending or probing [S].
  - **Assume a 3% hard-bounce baseline [A]** for person-confirmed addresses on live own sites, after an MX check.
- **Make the MX check mandatory** before an address can be confirmed. It is DNS only, no SMTP probe, and removes the measured 2%.
- **Thresholds, written as counts** (Poisson odds at a 3% baseline, that is 1.5 expected bounces per 50 sends):

| Rule | Fires by chance at a 3% baseline | At 5% |
|---|---|---|
| Spec today: slow down "over 2% of last 50" = 2nd bounce | 44% of windows | 71% |
| Spec today: pause "over 5% of last 50" = 3rd bounce | 19% | 46% |
| **Recommended: slow down at 4 of the last 50 (8%)** | 7% | 24% |
| **Recommended: pause the mailbox at 6 of the last 50 (12%)** | 0.4% | 4% |

- **Recalibrate at the pilot gate:**
  - After the first 200 sends per domain, set the baseline to the observed rate.
  - If observed hard bounces exceed 10 of 200 (5%), the address source is the problem: stop that source and re-check its confirmations, rather than only slowing the mailbox.

### 8.4 Smaller rules the numbers support

- Website finder: run the free Overture match first, and spend web searches only on unmatched licence rows in strength-4 runs. The search hit rate is 4% verified per search [M].
- Strength 3 "No way in after hours" (no booking and no form, or no booking and no chat) covers 41 of 63 readable sites [M], so it barely narrows "No online booking" (46 of 63). Only 11 of 63 (17%) have neither booking nor form. That is the honest size of the "site offers only a phone" claim.
- Domain blocks: never on free-mail or ISP domains (22% of emailers [M]).

## 9. Limits

- 25 per cell gives wide intervals per cell (for example a cell rate of 40% has an interval of about 23–59%). Read the per-cell rows as direction, and the 200-row totals as the estimate.
- One city per state, two trades, one day. Tampa and Dallas city filters differ from the TDLR county filter.
- The static reader misses widgets injected late, so booking and chat are floors.
- The lead-gen, national and wrong labels are judgements [A].
- Name matching is exact after normalisation, so the overlaps are lower bounds.
- The web-search finder is the spec's own tool. A person with a general search engine may find more sites, at person cost.
- No mailbox-level bounce data. No calls and no reviews checks were timed.

## 10. Appendix: per-row results (sites only)

Found via: field = the source's website; overture-match = name or phone match to Overture; search = web-search finder.
Fetch: read, 403, robots, no DNS, 404, TLS.
Match: licence or phone of the record found on the site.
Email: own (site or sister domain), free, own+free, none.
Notice: yes, SMS only, or "-".
Secs: machine seconds for that site.

| Row | Source | Area | Trade | Found via | Domain | Fetch | Site | Match | Email | Notice | Booking | Form | Chat/text | Secs |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2 | FL DBPR | Tampa | hvac | search | maintenx.com | read | own | licence | own | - | none | yes | no | 1.9 |
| 3 | FL DBPR | Tampa | hvac | overture-match | hot2coldairconditioning.com | read | own | licence | own | - | servicetitan | no | yes | 3.8 |
| 8 | FL DBPR | Tampa | hvac | overture-match | myairnow.com | read | own | licence | none | - | none | yes | no | 9.3 |
| 9 | FL DBPR | Tampa | hvac | overture-match | electricpluscomfort.com | read | own | licence | own+free | - | none | yes | no | 6.0 |
| 11 | FL DBPR | Tampa | hvac | overture-match | kenbarrettair.com | no DNS | dead | n/a | n/a | n/a | n/a | n/a | n/a | 0.1 |
| 12 | FL DBPR | Tampa | hvac | overture-match | heatingrepairlouisvilleky.com | read | wrong/parked | none | n/a | n/a | n/a | n/a | n/a | 0.9 |
| 14 | FL DBPR | Tampa | hvac | overture-match | westcoastcoldair.com | read | own | none | none | - | none | yes | no | 2.2 |
| 16 | FL DBPR | Tampa | hvac | overture-match | cleanairprosfl.com | 403 | own | n/a | n/a | n/a | n/a | n/a | n/a | 0.3 |
| 21 | FL DBPR | Tampa | hvac | overture-match | aircontrolfl.com | read | own | licence | own | - | none | no | no | 2.4 |
| 23 | FL DBPR | Tampa | hvac | overture-match | deltamechanical.com | 403 | own | n/a | n/a | n/a | n/a | n/a | n/a | 0.3 |
| 25 | FL DBPR | Tampa | hvac | overture-match | hayesair.com | read | own | licence | free | - | none | yes | no | 5.8 |
| 26 | FL DBPR | Tampa | plumbing | search | pipespatrol.com | read | own | none | own | - | none | yes | no | 1.6 |
| 28 | FL DBPR | Tampa | plumbing | overture-match | pebblestonehmc.com | no DNS | dead | n/a | n/a | n/a | n/a | n/a | n/a | 0.1 |
| 30 | FL DBPR | Tampa | plumbing | overture-match | frameworksservices.com | read | own | none | none | - | none | no | no | 0.3 |
| 35 | FL DBPR | Tampa | plumbing | search | grableplumbing.com | read | own | licence | none | yes | none | yes | no | 6.0 |
| 39 | FL DBPR | Tampa | plumbing | search | genesisdiversified.com | read | own | licence | none | - | none | yes | no | 5.8 |
| 40 | FL DBPR | Tampa | plumbing | overture-match | redcapnow.com | read | own | licence | own | - | scheduleengine,servicetitan | yes | yes | 5.4 |
| 41 | FL DBPR | Tampa | plumbing | overture-match | bluechipmaintenance.com | read | own | none | none | SMS only | none | yes | no | 3.9 |
| 43 | FL DBPR | Tampa | plumbing | overture-match | everydayplumber.com | read | own | none | own | - | scheduleengine,servicetitan | yes | yes | 3.6 |
| 51 | Overture | Dallas | hvac | field | airconditioningrepairdallastx.com | read | lead-gen or directory | none | n/a | n/a | n/a | n/a | n/a | 3.9 |
| 52 | Overture | Dallas | hvac | field | bestzonedhvacsystem.com | 403 | lead-gen or directory | n/a | n/a | n/a | n/a | n/a | n/a | 0.3 |
| 53 | Overture | Dallas | hvac | field | roiacandheating.com | read | own | phone | free | - | none | yes | no | 2.4 |
| 54 | Overture | Dallas | hvac | field | ac.repair | 404 | lead-gen or directory | n/a | n/a | n/a | n/a | n/a | n/a | 0.4 |
| 55 | Overture | Dallas | hvac | field | advancedhomecomfort.com | 404 | dead | n/a | n/a | n/a | n/a | n/a | n/a | 0.3 |
| 56 | Overture | Dallas | hvac | field | abs-dfw.com | read | own | phone | free | - | none | yes | no | 4.2 |
| 57 | Overture | Dallas | hvac | field | hotandcoolhvac.squarespace.com | read | own | phone | free | - | acuity | yes | yes | 1.9 |
| 58 | Overture | Dallas | hvac | field | interiorcs.com | read | own | phone | own | - | none | yes | no | 4.8 |
| 60 | Overture | Dallas | hvac | field | 24hourhvacnearme.com | 403 | lead-gen or directory | n/a | n/a | n/a | n/a | n/a | n/a | 0.2 |
| 61 | Overture | Dallas | hvac | field | planohvaccontractor.com | 404 | lead-gen or directory | n/a | n/a | n/a | n/a | n/a | n/a | 0.2 |
| 63 | Overture | Dallas | hvac | field | astardfw.com | 403 | own | n/a | n/a | n/a | n/a | n/a | n/a | 1.2 |
| 64 | Overture | Dallas | hvac | field | lumarthvacengineering.com | read | own | phone | free | - | text only | yes | no | 5.0 |
| 65 | Overture | Dallas | hvac | field | catehvac.com | read | own | phone | none | - | none | no | no | 7.2 |
| 66 | Overture | Dallas | hvac | field | service.com | TLS | lead-gen or directory | n/a | n/a | n/a | n/a | n/a | n/a | 1.2 |
| 67 | Overture | Dallas | hvac | field | rightwayplumbing.com | read | own | none | own | - | none | yes | no | 11.9 |
| 69 | Overture | Dallas | hvac | field | airconditioningrepairdallastx.com | read | lead-gen or directory | phone | n/a | n/a | n/a | n/a | n/a | 3.9 |
| 70 | Overture | Dallas | hvac | field | billygo.com | read | own | phone | own | yes | sera | yes | no | 3.9 |
| 71 | Overture | Dallas | hvac | field | superiorcooling.co | read | own | phone | own | - | none | yes | no | 4.0 |
| 72 | Overture | Dallas | hvac | field | millerservicecompany.com | read | own | phone | own | - | none | yes | no | 1.3 |
| 73 | Overture | Dallas | hvac | field | airemasterac.com | read | own | none | own | - | none | yes | yes | 4.3 |
| 74 | Overture | Dallas | hvac | field | hvac.acerts.us | robots | national | n/a | n/a | n/a | n/a | n/a | n/a | 0.3 |
| 76 | Overture | Dallas | plumbing | field | plumber--service.com | TLS | lead-gen or directory | n/a | n/a | n/a | n/a | n/a | n/a | 0.9 |
| 77 | Overture | Dallas | plumbing | field | dallastheplumbers.com | read | lead-gen or directory | none | n/a | n/a | n/a | n/a | n/a | 1.2 |
| 78 | Overture | Dallas | plumbing | field | dallasplumbing.repair | read | lead-gen or directory | phone | n/a | n/a | n/a | n/a | n/a | 0.7 |
| 79 | Overture | Dallas | plumbing | field | plumbing--repair.com | read | lead-gen or directory | phone | n/a | n/a | n/a | n/a | n/a | 1.8 |
| 80 | Overture | Dallas | plumbing | field | dallaswaterheater.repair | read | lead-gen or directory | phone | n/a | n/a | n/a | n/a | n/a | 1.6 |
| 81 | Overture | Dallas | plumbing | field | plumbingindallas-tx.com | read | lead-gen or directory | phone | n/a | n/a | n/a | n/a | n/a | 1.5 |
| 82 | Overture | Dallas | plumbing | field | plumber-dallastx.com | read | lead-gen or directory | none | n/a | n/a | n/a | n/a | n/a | 0.4 |
| 83 | Overture | Dallas | plumbing | field | echolsnsons.com | no DNS | dead | n/a | n/a | n/a | n/a | n/a | n/a | 0.0 |
| 84 | Overture | Dallas | plumbing | field | onesourceplumbingtx.com | read | own | phone | none | - | housecallpro | yes | yes | 3.8 |
| 85 | Overture | Dallas | plumbing | field | unitedmechanical.com | robots | own | n/a | n/a | n/a | n/a | n/a | n/a | 0.7 |
| 86 | Overture | Dallas | plumbing | field | slateplumbing.com | read | own | phone | own | - | localsearch_book | yes | no | 1.2 |
| 87 | Overture | Dallas | plumbing | field | waterheatersdallasco.com | read | lead-gen or directory | phone | n/a | n/a | n/a | n/a | n/a | 1.2 |
| 88 | Overture | Dallas | plumbing | field | du-west.com | read | own | none | none | - | scheduleengine,servicetitan | yes | yes | 3.5 |
| 91 | Overture | Dallas | plumbing | field | satelitepaydayloans.com | robots | wrong/parked | n/a | n/a | n/a | n/a | n/a | n/a | 0.1 |
| 92 | Overture | Dallas | plumbing | field | nationplumbingservices.com | read | wrong/parked | none | n/a | n/a | n/a | n/a | n/a | 28.7 |
| 93 | Overture | Dallas | plumbing | field | dallaswaterheaterspro.com | read | lead-gen or directory | phone | n/a | n/a | n/a | n/a | n/a | 1.4 |
| 94 | Overture | Dallas | plumbing | field | rodgersplumbing.com | 403 | own | n/a | n/a | n/a | n/a | n/a | n/a | 0.1 |
| 95 | Overture | Dallas | plumbing | field | plumbingin-dallas.com | read | lead-gen or directory | phone | n/a | n/a | n/a | n/a | n/a | 0.2 |
| 96 | Overture | Dallas | plumbing | field | aeroflowplumbing.com | read | own | phone | none | - | none | no | no | 2.0 |
| 97 | Overture | Dallas | plumbing | field | jerrysplumbingheating.com | read | own | none | none | - | none | no | no | 0.4 |
| 98 | Overture | Dallas | plumbing | field | dallasplumbing.com | read | own | none | own | yes | servicetitan | yes | no | 6.9 |
| 99 | Overture | Dallas | plumbing | field | no-digtec.com | read | own | phone | own | - | none | yes | no | 1.7 |
| 100 | Overture | Dallas | plumbing | field | allmastersplumbing.com | read | own | phone | own | - | none | yes | yes | 2.8 |
| 101 | Overture | Tampa | hvac | field | (wixsite.com subdomain, redacted) | read | lead-gen or directory | phone | n/a | n/a | n/a | n/a | n/a | 1.1 |
| 102 | Overture | Tampa | hvac | field | searshomeservices.com | read | national | none | n/a | n/a | n/a | n/a | n/a | 4.4 |
| 104 | Overture | Tampa | hvac | field | flowcontroltechnology.com | read | own | none | none | - | none | no | no | 0.1 |
| 106 | Overture | Tampa | hvac | field | actionairconditioning.com | 403 | own | n/a | n/a | n/a | n/a | n/a | n/a | 0.4 |
| 107 | Overture | Tampa | hvac | field | polarbear-air.com | read | own | none | none | - | none | yes | yes | 4.6 |
| 109 | Overture | Tampa | hvac | field | planbairconditioning.com | read | own | phone | free | yes | scheduleengine,servicetitan | yes | no | 5.1 |
| 110 | Overture | Tampa | hvac | field | a-gant.com | read | own | phone | none | - | none | no | no | 20.7 |
| 111 | Overture | Tampa | hvac | field | veteranair.com | 403 | own | n/a | n/a | n/a | n/a | n/a | n/a | 0.5 |
| 112 | Overture | Tampa | hvac | field | frameworksservices.com | read | own | none | none | - | none | no | no | 0.3 |
| 114 | Overture | Tampa | hvac | field | hawkinsserviceco.com | read | own | none | own | yes | scheduleengine,servicetitan | yes | no | 4.6 |
| 115 | Overture | Tampa | hvac | field | oceanairconditioning.com | 403 | own | n/a | n/a | n/a | n/a | n/a | n/a | 0.2 |
| 116 | Overture | Tampa | hvac | field | air247.com | read | own | none | none | - | none | yes | no | 2.4 |
| 118 | Overture | Tampa | hvac | field | adiflorida.com | no DNS | dead | n/a | n/a | n/a | n/a | n/a | n/a | 0.0 |
| 119 | Overture | Tampa | hvac | field | alltemprefrigerationfl.com | read | own | none | own | SMS only | servicetitan | yes | no | 5.9 |
| 120 | Overture | Tampa | hvac | field | hugedomains.com | read | wrong/parked | none | n/a | n/a | n/a | n/a | n/a | 4.9 |
| 121 | Overture | Tampa | hvac | field | tampatrainingcenter.com | read | wrong/parked | phone | n/a | n/a | n/a | n/a | n/a | 7.0 |
| 122 | Overture | Tampa | hvac | field | trane.com | read | national | none | n/a | n/a | n/a | n/a | n/a | 2.0 |
| 123 | Overture | Tampa | hvac | field | carrierenterprise.com | read | national | none | n/a | n/a | n/a | n/a | n/a | 0.6 |
| 124 | Overture | Tampa | hvac | field | acfindustrialenergy.com | read | own | phone | own | - | none | yes | yes | 9.4 |
| 125 | Overture | Tampa | hvac | field | amaengineered.com | no DNS | dead | n/a | n/a | n/a | n/a | n/a | n/a | 0.1 |
| 126 | Overture | Tampa | plumbing | field | ironfirstpipelining.com | 403 | own | n/a | n/a | n/a | n/a | n/a | n/a | 0.8 |
| 127 | Overture | Tampa | plumbing | field | drainfloplumbing.com | read | own | phone | free | - | none | yes | no | 2.7 |
| 129 | Overture | Tampa | plumbing | field | candorplumbingco.com | read | wrong/parked | phone | n/a | n/a | n/a | n/a | n/a | 12.9 |
| 131 | Overture | Tampa | plumbing | field | mclainplumbingtampa.com | 404 | dead | n/a | n/a | n/a | n/a | n/a | n/a | 0.2 |
| 132 | Overture | Tampa | plumbing | field | mvpplumbingsolution.com | read | own | phone | own | - | none | yes | no | 4.2 |
| 133 | Overture | Tampa | plumbing | field | benfranklinflorida.com | read | own | none | none | - | none | yes | no | 1.6 |
| 134 | Overture | Tampa | plumbing | field | craftsmanpipelining.com | read | own | none | none | - | none | yes | yes | 8.1 |
| 135 | Overture | Tampa | plumbing | field | gasworksoftampa.com | read | own | phone | own | - | none | yes | no | 1.9 |
| 137 | Overture | Tampa | plumbing | field | thedrainteam.com | read | own | phone | none | - | none | yes | no | 1.7 |
| 140 | Overture | Tampa | plumbing | field | formulaplumbing.com | read | own | none | none | yes | servicetitan | yes | yes | 4.8 |
| 141 | Overture | Tampa | plumbing | field | worldionics.com | no DNS | dead | n/a | n/a | n/a | n/a | n/a | n/a | 0.0 |
| 142 | Overture | Tampa | plumbing | field | zplumberz.com | read | own | none | own | yes | none | no | no | 5.1 |
| 143 | Overture | Tampa | plumbing | field | kumaplumbingdrain.com | read | own | phone | own | - | housecallpro | no | no | 5.3 |
| 144 | Overture | Tampa | plumbing | field | rotorooter.com | read | national | none | n/a | n/a | n/a | n/a | n/a | 5.1 |
| 146 | Overture | Tampa | plumbing | field | 1tomplumber.com | read | own | none | own | yes | none | no | no | 3.4 |
| 147 | Overture | Tampa | plumbing | field | southtampapoolandspa.com | read | wrong/parked | none | n/a | n/a | n/a | n/a | n/a | 5.1 |
| 148 | Overture | Tampa | plumbing | field | unitedplumbingdrain.com | 403 | own | n/a | n/a | n/a | n/a | n/a | n/a | 1.0 |
| 149 | Overture | Tampa | plumbing | field | mypremiumplumbing.com | read | own | none | own | - | servicetitan | yes | yes | 3.9 |
| 150 | Overture | Tampa | plumbing | field | redirootertampa.com | no DNS | dead | n/a | n/a | n/a | n/a | n/a | n/a | 0.1 |
| 152 | TX TDLR | Dallas | hvac | overture-match | dvohvac.com | read | own | licence | none | yes | fieldpulse | yes | no | 3.8 |
| 161 | TX TDLR | Dallas | hvac | overture-match | acesacandheat.com | read | own | licence | free | - | localsearch_book | yes | yes | 2.2 |
| 162 | TX TDLR | Dallas | hvac | search | airtechdfw.com | read | own | none | none | - | none | yes | no | 5.6 |
| 176 | TX TSBPE | Dallas | plumbing | overture-match | miinclp.com | read | own | none | own | - | none | yes | no | 3.4 |
| 177 | TX TSBPE | Dallas | plumbing | overture-match | leelewis.com | read | own | phone | own | - | none | yes | no | 3.6 |
| 183 | TX TSBPE | Dallas | plumbing | overture-match | choosemaverick.com | read | own | phone | own | - | none | yes | no | 1.1 |
| 185 | TX TSBPE | Dallas | plumbing | overture-match | mbrgfr.com | read | own | phone | own | yes | none | yes | no | 8.1 |
| 186 | TX TSBPE | Dallas | plumbing | overture-match | real.inc | read | own | licence | own | SMS only | none | yes | no | 1.6 |
| 190 | TX TSBPE | Dallas | plumbing | overture-match | hvacrepairandinstalldallas.com | 404 | lead-gen or directory | n/a | n/a | n/a | n/a | n/a | n/a | 0.2 |
| 191 | TX TSBPE | Dallas | plumbing | overture-match | wayneblackplumbing.com | no DNS | dead | n/a | n/a | n/a | n/a | n/a | n/a | 0.0 |
| 196 | TX TSBPE | Dallas | plumbing | overture-match | skplumbinginc.com | read | own | none | own | SMS only | none | yes | no | 3.0 |
| 197 | TX TSBPE | Dallas | plumbing | overture-match | saffellplumbing.com | read | own | licence | own | - | none | no | no | 21.5 |

Rows with no website found (row numbers):

- FL DBPR, Tampa, hvac: 1, 4, 5, 6, 7, 10, 13, 15, 17, 18, 19, 20, 22, 24
- FL DBPR, Tampa, plumbing: 27, 29, 31, 32, 33, 34, 36, 37, 38, 42, 44, 45, 46, 47, 48, 49, 50
- Overture, Dallas, hvac: 59, 62, 68, 75
- Overture, Dallas, plumbing: 89, 90
- Overture, Tampa, hvac: 103, 105, 108, 113, 117
- Overture, Tampa, plumbing: 128, 130, 136, 138, 139, 145
- TX TDLR, Dallas, hvac: 151, 153, 154, 155, 156, 157, 158, 159, 160, 163, 164, 165, 166, 167, 168, 169, 170, 171, 172, 173, 174, 175
- TX TSBPE, Dallas, plumbing: 178, 179, 180, 181, 182, 184, 187, 188, 189, 192, 193, 194, 195, 198, 199, 200

Row 159 (TDLR) is a national manufacturer; its site is the brand site, so it is counted as "national brand" with no URL checked. Rows 13, 17 and 19 (DBPR) have no business name and were not searched.
