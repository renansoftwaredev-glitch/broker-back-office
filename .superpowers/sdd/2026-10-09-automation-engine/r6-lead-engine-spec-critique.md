# R6 lead engine spec, revision 2: independent critique (2026-10-25)

Reviewer: an independent agent, read-only. Read: `r6-lead-engine-spec.md` (all 575 lines), `r5-calendars-spec.md`, `docs/research/agency-ops/outbound-trygtm-product.md`, `docs/product/ROADMAP.md` row 2e, and `docs/superpowers/specs/2026-10-10-audit-tool-design.md` (§1–5.7 and §7–17). I opened 19 official pages today and spot-checked 12 code claims. "Spec L123" means line 123 of the spec.

## Verdict

**Overall: 6.5 / 10.** The spec rates itself 8.

The architecture is at the level of an 8. It has the safety-ranked source seam, structured writing with a code check and a second model, one gate with a database hash rule, caps under a lock, a self-pause table, and phases that work before any account exists. Five problems that the spec itself carries keep it at 6.5:
1. The Google sender-guidelines row is marked [R], but it leaves out the two sentences on that page that speak most directly against cold email. It also cuts "to engaged users" out of a quote.
2. The recommended first month (Q2 B, "by hand") sends cold email from the person's own mailbox, which is the main domain. The spec's own never-do list forbids that, and in that mode the hash guarantee, the caps and the stop rules do not hold.
3. Strength 3 is meant to need no person, but the finding contract returns only findings from **reviewed** audits (`status = 'done'`). A light audit with no person never reaches it.
4. The light-audit cap and the sending caps disagree about volume, and there is no funnel forecast. The spec cannot say how many booked calls to expect.
5. The fallback, "Phone first", turns cold calling into the main channel, yet the do-not-call reading is one [S] row and the data has no phone block.

| # | Dimension | Score |
|---|---|---|
| 1 | Legal and terms safety | 6 |
| 2 | Deliverability realism | 7 |
| 3 | Writing pipeline: correctness and safety | 7 |
| 4 | Buildability | 6 |
| 5 | Product value for the owner | 5 |
| 6 | Honesty | 7 |
| 7 | Completeness | 7 |

## Quotes checked against the official pages today

| Spec row | Page read today | Result |
|---|---|---|
| Maps Platform Terms §3.2.3 (a)(i)–(iii), (b), (c), (d)(iii) (L58) | cloud.google.com/maps-platform/terms (last modified Aug 26, 2026) | **Exact.** The page also has (c)(vii), "use Google Maps Content to improve machine learning and artificial intelligence models", and (e) No Use With Non-Google Maps. Neither is cited, and the design breaks neither. |
| Places policies (L60) | developers.google.com/…/places/web-service/policies | **Exact:** "store place ID values indefinitely", the Google logo when there is no map, and "You must always credit the author". |
| Review object (L61) | …/reference/rest/v1/places | **Exact.** The object has no owner-reply field, and "A maximum of 5 reviews can be returned". |
| Workspace AUP (L74) | workspace.google.com/terms/use_policy | **Exact.** |
| Gmail Program Policies (L75) | support.google.com/mail/answer/16734397 | **Exact.** |
| Workspace sending limits (L76) | knowledge.workspace.google.com/…/gmail-sending-limits… | **Correct.** Not in the spec: trial accounts are capped at 500 a day, and a domain gets its full limits only after it has paid $100 in total, which can take "up to 75 days". This matters only if Renan creates a new tenant (item 3 below). |
| Google sender guidelines (L85) | support.google.com/a/answer/81126 | **Selective.** Every quote is accurate, but the page also says "Don't send messages to people who didn't sign up to get messages from you." and "Don't purchase email addresses from other companies." Neither appears in the spec. The quote "Start with a low sending volume … and slowly increase" leaves out "**to engaged users**". |
| Sender FAQ: 5,000 a day, primary domain, permanent (L85) | support.google.com/a/answer/14229414 | **Correct.** The FAQ also says "avoid sending unwanted or unsolicited email", which the spec does not cite. |
| Microsoft AUP (L77) | microsoft.com/…/docid12 | **Exact** ("Last updated: February 2011"). |
| Resend AUP (L79) | resend.com/legal/acceptable-use | **Exact.** |
| FTC CAN-SPAM guide (L83) | ftc.gov/…/can-spam-act-compliance-guide-business | **Exact:** $53,088, "no exception for business-to-business email", 10 business days, 30 days. The page also settles the spec's [S] on mail boxes: a USPS P.O. box or "a private mailbox you've registered with a commercial mail receiving agency" is a valid postal address (Renan-first item 5). |
| 15 U.S.C. 7704(b)(1) (L84) | law.cornell.edu/uscode/text/15/7704 | **Exact.** |
| Florida DBPR (L62) | construction public-records page and the ReadMe/Disclaimer | **Correct.** Weekly refresh and Chapter 119 are on the disclaimer page, and the construction file has no email field. The page does not show whether electrical contractors (a separate board) are in that file. |
| Texas TDLR (L63) | data.texas.gov/api/views/7358-krk7.json | **Correct.** The columns match, `license` is null, and the rows were updated 2026-10-19. |
| CSLB (L64) | cslb.ca.gov/onlineservices/dataportal/ListByClassification | **Correct:** "Email addresses are not provided" (B&P Code §27), at most 10 classifications, Excel, free. The "Conditions of Use" link the spec leaves [S] goes to ca.gov/use, which says content "is considered in the public domain … may be distributed or copied as permitted by law". That can now be marked [R]. |
| Apollo terms (L67) | apollo.io/terms | **Exact** (Last Updated August 10, 2026). Not in the spec: §3(d)(iv) bars use that violates CAN-SPAM or the TCPA, and §3(g)(ii) bars "any API with LinkedIn automations". |
| Overpass (L66) | dev.overpass-api.de/…/commons.html | **Correct, but incomplete.** The same page says that for app backends "only running your own instance sustainably serves your mission". R6 is an app backend, so the public instance is the wrong default even at 200 requests a day. |
| Internal app exemption (L90) | support.google.com/cloud/answer/13464323 | **Correct.** Note: "only users in the Workspace or Cloud Identity organization will be able to use your app". The outreach mailboxes must therefore sit in the same tenant as the app (item 3). |
| TCPA (L92, [S]) | 47 CFR 64.1200 (LII); Fla. Stat. 501.059 | **Missing reading** (dimension 1). |

**Code claims** (worktree HEAD d3e0ca93; commits a628175d and f4b61a30 exist). All of these match the spec:
- the finding keys and severities in `checks.ts`;
- `AI_MODELS` (classify `claude-haiku-5-5`, draft `claude-sonnet-5-5`) and `DRAFT_MAX` 1,600;
- `TOOL_WORDS` at `claims.ts:9`;
- the `send_gate` signature and its newest body `20261017212339`;
- `email_suppressions` source `'bounce'` only;
- `connections` unique on `(client_id, provider)`;
- the `List-Unsubscribe` pair at `step.ts:1284`;
- the ai-agency stages;
- `booking_once_make` (in `20261025001057`, unpushed);
- `import_contacts`.

The contract `20261024225552` filters on `a.status = 'done'`, which is what leads to blocker 3.

## 1. Legal and terms safety: 6

What is good:
- Places is cut back to match-and-display, quoted correctly.
- The licence records leave out owner phones and mailing addresses.
- OSM is used only inside Trifecta's account, with attribution.
- No guessed addresses.
- The harvesting-notice refusal.
- Stops honoured before the next tick, and unsubscribe links that never expire.
- The lawyer packet does not block the build (EN238).

Problems:
1. **The Google sender guidelines are read selectively** (L85, L96, L228). The page the spec marks [R] says "Don't send messages to people who didn't sign up to get messages from you" and "Don't purchase email addresses from other companies". The first describes the whole prospecting design. The second describes Q3 B (Apollo). The FAQ adds "avoid sending unwanted or unsolicited email". The spec's risk statement and Q2 and Q3 must be rewritten with these sentences in them.
2. **The caps reduce how much damage a block does; they do not make the sending compliant.** The AUP bars "unsolicited mass email, promotions, advertisements, or other solicitations". "Unsolicited" can govern every item, so one-to-one cold solicitations can be in scope at any volume. The self-review admits this (L539). The main text (L96, L228–231, and "at most 1.5% of Workspace's limit") still presents the caps as the answer. Say plainly that the caps limit exposure and do not decide compliance.
3. **The by-hand mode contradicts the never-do list** (L234 "send from Trifecta's main domain", against L105, L218 and L486 "by hand from the person's own mailbox"). Until item 1 exists, the person's own mailbox is on the main domain. Q2 recommends this mode for the first month. That puts Trifecta's main domain, its main Workspace tenant and its client mail at risk.
4. **The tenant's blast radius is not discussed.** The outreach domains are planned as secondary domains of Trifecta's main Workspace (L486). A Google AUP action is taken against the customer account, so a suspension could take down Trifecta's main mail too. The Internal-app exemption requires the mailboxes to be in the same organization ([R], above). The spec has to weigh "same tenant plus one Internal app" against "a separate outreach tenant with its own Internal app" and record the decision.
5. **Phone and do-not-call are thin, although "Phone first" is the named fallback** (L92, L239, L519):
   - 47 CFR 64.1200(c)(2) protects residential subscribers on the national registry, and (e) applies (c) and (d) to wireless numbers.
   - (d) requires an internal do-not-call list for telemarketing calls to residential subscribers.
   - Small trades often use one cell as both business and personal line, so whether a published "business phone" counts as residential is a live question.
   - Florida 501.059(4) covers "residential, mobile, or telephonic paging device" numbers on the state list. Its "telephonic sales call" is limited to "consumer goods or services", which probably leaves Trifecta's offer out, but that is a reading for counsel.
   - Texas Bus. & Com. Code chapters 302 (telephone-solicitation registration) and 304 (the Texas no-call list) are not mentioned. I did not read them today, so this is [S].
   - The data model has no `phone` block kind (L453), so "don't call me again" cannot be recorded or enforced.
6. **Facts a person records from the Google listing are used at outreach scale** (the "Reviews seen" tier, L158). The audit spec sent this to counsel (Appendix A item 2). R6 turns it into a throughput tier of 25 checks an hour and quotes the result in sales email, but its lawyer packet (L513) covers only matching and live display. The Google Maps Additional Terms §2 (read today) bar users from "copy the content" and "mass download or create bulk feeds of the content". This belongs in the packet with a default.
7. **Test calls that become sales hooks.** A call that is presented as a genuine customer question, made from Trifecta's caller ID and later quoted in a sales email ("Our call … rang out"), raises a deception question (FTC Act §5). The audit spec's script assumed a med-spa consult question. A trade owner gets a "genuine question" from an agency that does not need HVAC work. Packet item 7 should name this explicitly, with a default script that is true for the trades.
8. Smaller readings to fix:
   - Apollo §3(d)(iv) and §3(g)(ii).
   - The Overpass guidance for app backends.
   - The CSLB conditions of use can now be marked [R] (ca.gov/use).
   - data.texas.gov's portal-level terms are not read.
   - Per-trade coverage is not stated. From general knowledge, not read today [S]: Texas plumbers are licensed by TSBPE, not TDLR, and Texas does not license roofers, so Texas covers HVAC and electricians only.
   - The CCPA question in packet item 9 should state whether the thresholds apply to Trifecta at all.

## 2. Deliverability realism: 7

What is good:
- SPF, DKIM 2048 and DMARC with alignment.
- RFC 8058 with a test that DKIM covers the headers.
- Plain text, no tracking, no link in step 1, and an unsubscribe host aligned with the sending domain.
- No fake warm-up networks.
- A dated ramp, seed tests, self-pause on bounces, stops, complaints and Google warnings.
- Caps under an advisory lock.
- The honest admission that Postmaster data may be missing at this volume.

Problems:
1. **Missing seed providers.** The seed panel (L280) has no Microsoft 365 business tenant and no GoDaddy (secureserver) mailbox. Many small trades use those, and Outlook.com consumer filtering is not M365's filtering. Seeds are an alarm, not a placement rate. Say so.
2. **The thresholds trigger on very few events and are not framed as counts** (L293–294). "Over 2% of the last 50" slows the mailbox on the 2nd bounce. "Over 5%" pauses it on the 3rd. Addresses published on small-trade sites are often stale, and no bounce baseline has been measured, so the system may sit in "Slowed" most of the time. State each threshold as "n of N" with its reason. Set the bounce thresholds from the feasibility sample (item 5 below). Also note that third-party address verification was ruled out by an argument that does not hold up (dimension 6).
3. **The caps do not add up.** At full ramp, 4 mailboxes × 30 = 120, but the account cap is 100. Two mailboxes × 30 = 60, but the domain cap is 50. Say which cap binds. In practice the mailbox cap of 30 is never reached.
4. **The warm-up depends on people sending 5–10 real emails a day** from new lookalike domains for 14 days (L270). Name who sends them and to whom. Without that, the ramp starts cold.
5. **Main-domain exposure** in by-hand mode (dimension 1, problem 3).
6. **Paused mailboxes.** When a lead's mailbox is paused or broken, its follow-ups "come from the same person" (L317) and nothing says what happens to them: hold, reassign, or end.

## 3. Writing pipeline: 7

The design is good:
- the fact sheet with ids;
- a code-owned phrase library;
- a tool-call schema;
- a renderer that owns the footer;
- a pure-TS refusal;
- a second model that never sees the writer's prompt or the site text;
- the person last;
- a database rule that ties the send to the hash of the checked body;
- adversarial fixtures named by layer, with mutation tests.

Problems:
1. **Editing breaks the structure.** The code check needs every sentence to carry a phrase id or fact ids (L191). A person's edit in the approval textarea (DRAFT_MAX 1,600) has neither. "An edit goes back through steps 5 and 6" (L197) cannot work unless the editor is sentence-by-sentence and keeps the bindings, or a re-binding pass runs, which brings a model back in. This is the main open design point, and it changes the To review screen.
2. **The hash is not defined** (L198, L229, L314). The footer carries a per-message unsubscribe token. If the hash covers the footer, the same-day duplicate rule can never fire. If it does not, the rule must say which part is hashed. Define the hashed text exactly.
3. **The subject and the whole email are not given to the model check** (L196). Each sentence can be supported on its own while the subject, or two sentences together, imply something false: "No online booking." followed by "Most homeowners book at night." Add a whole-email pass and include the subject.
4. **There is no phrase that says what Trifecta offers** (L185). The writer will try to fit the offer into fact sentences, which the code check refuses. Expect a high refusal rate, or flat emails that do not book calls. Add a small, counsel-reviewed set of offer phrases with no numbers and no promises.
5. **The eval set is too small for its pass marks** (L201–205). About 20 model-layer cases at "100% caught" still allow a true miss rate of roughly 14% (95% upper bound). Require at least 30 variants per class and report the bound.
6. **Specific facts need tighter wording:**
   - `no_callback` is "no call from that number to ours in 48 hours". A business that calls back from an owner's cell looks like no callback, so the sentence must say exactly that.
   - The capitalised-name check needs an allowlist: the business's own name, city, sender and company.
   - `claimProblems` was written for funding. Say which of its rules apply to outreach.
7. **In assisted mode, "Copy" and "Open in my email" end the guarantee.** The text can be changed in the mail client after the check, and the one-click headers are missing, which breaks safety rule 4. Either "Mark sent" checks the pasted sent text against the hash, or assisted mode sends through the app from an outreach mailbox.

## 4. Buildability: 6

What is good:
- phases that each ship on their own;
- tables, functions, error codes, jobs and indexes;
- RLS and grant tests;
- accurate reuse (every code claim I checked holds);
- a test plan per layer;
- a demo.

Problems:
1. **Light audits do not reach the finding contract.** `business_audit_findings_for_company` reads only audits with `status = 'done'`, which a person's review sets (audit spec §3 rule 1, §4.5). A light audit "with no person tasks" (L138) therefore gives the tiers nothing. The spec has to choose:
   - a light mode that is "done" without a review, with its findings marked automatic and the contract versioned (v2); or
   - lead facts written straight from the check results, without the contract.
   Either choice changes an audit rule, which needs a ruling.
2. **"Full mode on Shortlist" (L410) contradicts the no-person default.** A full audit creates five or six dated person tasks (audit §4.3) and counts against the 200-a-month cap. Say when a full audit runs. Recommendation: only on a positive reply, or by a person's choice.
3. **Two engine changes are missing as tasks:**
   - the email step must send through the lead's mailbox, not the client's single Google connection;
   - `ai_draft` needs an "outreach mode" with a schema.
   Both touch shared engine code.
4. **Lanes and order.** These depend on each other across the two lanes:
   - R6a-3's test-call flag edits `call_start`, which belongs to lane 1, but R6a is assigned to lane 2.
   - R6b's "Mark sent" writes a `messages` row, but purpose `outreach` arrives only in R6c.
   - R6c's database rule needs R6b's `outreach_checks`.
   - The OAuth paths conflict: L244 says the existing flow for send plus the Internal app for read; L487 says the Internal app for both.

   Add a dependency graph, a size for each task (S, M or L), and one owner per shared function (`send_gate`, `message_begin`, `messages`, `call_start`).
5. **Light audits leave rows behind.** "A company is found or created by the site's domain" (L144) for every candidate, but only leads are deleted at 90 days (L171). Companies and `business_audits` rows for candidates never contacted would stay. Store light results on the lead, or delete them with it.

## 5. Product value for the owner: 5

What is good:
- the metric is booked calls, not sends;
- the finding carries through to the proposal;
- win-back for clients;
- costs are labelled;
- results are cut by source and tier, so the weak parts show.

Problems:
1. **There is no funnel forecast.** My own rough model, every number [A]:
   - At full ramp: 100 sends a day ÷ about 2.8 sends per lead in a 3-step sequence ≈ 35 new leads a day ≈ 750 a month.
   - Suppose about 30% of candidates with a website end up with a confirmed address at strength 3 or more. Then 750 leads a month need about 2,500 light audits, against `AUDIT_LIGHT_MONTHLY_CAP = 1000` (L139). The cap alone holds supply to about 300 leads a month, or about 40 sends a day.
   - At 1–2% positive replies and half of those booking, that is about 1.5–3 booked calls a month under the cap, or 4–8 at the full 100 a day.

   The spec should state its own version of this and compare it with what Renan needs.
2. **The default hook is the weakest evidence.** Strength 3 means "no online booking" (L159–160). Many trades book by phone on purpose, and the audit spec says "Phone-only booking is a fact, not always a flaw" (§5.4). Nothing tests whether this hook gets replies better than the strength-4 hooks.
3. **The reply flow has a gap.** Step 1 asks "Would it help if I sent you what we found?" Nothing says what is sent after "yes" (a full audit? the PDF?), who makes it, or how fast.
4. **The first booked call is far off.** With Q2 B, automatic sending starts in month 2 at the earliest and reaches the full cap around week 7 after the domains exist. Phone first starts at once but has no legal reading behind it yet.
5. **There are no pilot gates.** No rule says "after N sends, continue if X; otherwise switch to strength 4 or Phone first".
6. **Person time is not budgeted.** At full volume: about 100 reviews a day at about 30 s, address confirmations, test calls (2 min in the spec but 5 min in audit §5.5), and replies. Give a daily total.

## 6. Honesty: 7

What is good:
- [R], [S] and [A] are used consistently;
- the self-review names real weaknesses;
- the Places and provider findings are stated against the design's own interest ("No provider read today allows cold email outright").

Problems:
1. The Google sender-guidelines omissions and the cut quote (dimension 1). A row marked [R] has to carry the page's adverse sentences.
2. "At most 1.5% of Workspace's limit" is a fact, but it is presented as though it bears on the AUP, and it does not.
3. **The case against address checks overreaches** (L260). The aggravation in 7704(b)(1) is about addresses taken from sites that refuse transfer, or generated by permutation. Checking an address the business published is neither. Ruling out SMTP probing is a reasonable choice, but give the real reason: probing from the sending mailbox hurts its reputation. Then decide on a third-party verifier separately.
4. **Two numbers in the spec contradict each other:**
   - test calls: "about 2 minutes" (L157) against the audit spec's 5 minutes [A];
   - the mailbox and domain caps against the account cap.
5. The self-score of 8 does not account for blockers 2–4 above.

## 7. Completeness: 7

Present:
- screens and their phases;
- run states;
- failure modes in the self-pause table and Health;
- what each account turns on;
- the Renan-first list ordered by lead time;
- R6e measurement;
- the lawyer packet;
- the data and testing plan.

Missing:
- mocks of the screens (the R5 practice is mocks first, and item 3.1 above changes To review);
- a monthly cost table with totals;
- the funnel forecast and pilot gates;
- phone do-not-call;
- the tenant decision;
- an exclusion of free-mail domains from domain blocks: L326 says "Do not contact this business blocks the whole domain", and for a published `joesplumbing@gmail.com` that blocks gmail.com for every lead;
- what happens to follow-ups when a mailbox is paused;
- the person-time budget;
- the national DNC registry access (SAN) on the Renan-first list, if Phone first scrubs numbers.

## Changes needed to reach 9 (none needs code)

1. **Correct the sender-guidelines row and its consequences.**
   - Quote "Don't send messages to people who didn't sign up to get messages from you", "Don't purchase email addresses from other companies", the full "to engaged users" sentence, and the FAQ's "avoid sending unwanted or unsolicited email".
   - Rewrite "What these change" #2, the "Never mass" preamble, Q2 and Q3 B (Apollo) so they say the caps limit damage and do not establish compliance.
   - Add Apollo §3(d)(iv) and §3(g)(ii).
2. **Remove main-domain sending.**
   - By-hand prospecting sends only from an outreach mailbox. If none exists, prospecting email is off and Phone first applies.
   - Assisted sends count against the caps when "Copy" is pressed and include the footer.
   - "Mark sent" compares the pasted sent text with the checked hash, or assisted mode sends through the app.
   - Say plainly that a person cannot attach the one-click headers by hand, and that stop replies in a mailbox the system cannot read depend on that person.
3. **Decide the Workspace tenancy (ADR-style).**
   - Compare secondary domains in the main tenant with a separate outreach tenant: how far a suspension reaches, the Internal-app exemption (same organization only, [R]), cost, and a new tenant's trial and $100-paid limits [R].
   - Record the choice and add it to the Renan-first list.
4. **Write the phone rules for Phone first.**
   - Read and cite 47 CFR 64.1200(c)(2), (d) and (e); Fla. Stat. 501.059(1)(b), (1)(c), (1)(j), (4) and (5); Texas Bus. & Com. Code ch. 302 and 304.
   - Add a `phone` block kind and a "Do not call" outcome.
   - Decide whether phone-only call tasks scrub against the national registry (SAN on the Renan-first list).
   - Put each open reading in the lawyer packet with a default.
5. **Run a feasibility sample by hand and put the measured table in the spec.**
   - Take 50 random licence records per (state, trade): FL HVAC, plumbing, roofing and electrical; TX HVAC and electrical.
   - For each, record:
     - a findable official website;
     - a published email on the site;
     - a free-mail address;
     - a no-transfer notice;
     - no booking and no form;
     - the minutes it took.
   - Time 10 test calls and 10 reviews checks.
   - State which licence file covers which trade in each state.
   - Replace the throughput [A]s with these numbers, and set `AUDIT_LIGHT_MONTHLY_CAP`, the Q3 50% rule and the bounce baseline from them.
6. **Add a funnel forecast and pilot gates.**
   - Sends a day by ramp week, new leads a day, light audits needed against the cap, replies, positive replies, booked calls a month and cost per booked call, at low, base and high [A] values.
   - Show the time to the first booked call under Q2 A, B and C.
   - Write the gates: after the first 200 automatic sends per domain, continue only if hard bounces ≤ n, there are 0 spam complaints and positive replies ≥ x. Otherwise switch to strength-4-only, then to Phone first, with a decision date.
   - Add the daily person-time budget at full volume.
7. **Settle the light-audit path to the tiers.**
   - Choose between a light mode that is "done" without review (contract v2, findings marked automatic) and lead facts written straight from check results. Get a ruling, because it changes audit rule 1.
   - Say when a full audit runs, replacing "full mode on Shortlist".
   - Store light results on the lead, or delete their company and audit rows with it.
8. **Close the writing pipeline.**
   - Specify the structured editor: each sentence edited in place with its bindings kept, plus "add a fact" (source `person`).
   - Define the exact text that is hashed and how the duplicate rule uses it.
   - Run the subject and the whole rendered email through the model check.
   - Add counsel-reviewed offer phrases.
   - Fix the wording of the `no_callback` sentence.
   - Define the capitalised-name allowlist.
   - Size the eval at ≥ 30 variants per model-layer class and report the 95% bound.
   - List which `claimProblems` rules apply to outreach.
9. **Fix the contradictions:**
   - test call 2 min against 5 min;
   - mailbox and domain caps against the account cap;
   - the OAuth path (pick the Internal app for both scopes);
   - the public Overpass for an app backend (switch the default to a periodic regional extract);
   - CSLB conditions to [R];
   - the postal address to [R] (P.O. box or a registered CMRA box is valid).
10. **Fill the gaps in the blocks.**
    - Domain blocks never apply to free-mail or ISP domains; give a named list.
    - "Do not contact this business" blocks the address, the business's own domain and its phone.
    - Say what a paused or broken mailbox does to its leads' follow-ups.
11. **Extend the lawyer packet**, with defaults:
    - listing facts recorded by a person at outreach scale (Google Maps Additional Terms §2);
    - test calls quoted in sales email (FTC Act §5) and a test script that is true for the trades;
    - Apollo against Google's "don't purchase addresses";
    - the tenant-suspension risk;
    - whether the CCPA thresholds apply to Trifecta at all.
12. **Deliverability details.**
    - Add an M365 business tenant and a GoDaddy mailbox to the seed panel, and say seeds are an alarm.
    - Write each threshold as "n of N" with its reason.
    - Name the people and the recipients for the 14-day warm-up.
    - Decide on a third-party address verifier with the real reason.
13. **Add a cost table**: domains, Workspace seats at today's list price [R], seed accounts, the writer's tokens per draft, the checker, the website finder, Places per match and Apollo. Give monthly totals at ramp and at full volume.
14. **Draw low-fi mocks at 1440 and 390** of New run, Run: Leads with the lead drawer, To review with the structured editor, Settings → Sending and Today's sends, before the plan is written.
15. **Add a dependency graph across the lanes**: an S, M or L size per task, one owner per shared function, and the engine changes (per-mailbox email step, outreach mode for `ai_draft`) as named tasks.

## Extra changes for 10

1. Written answers, not open questions, on the three items that decide the design: counsel on packet 4 and 5 (Workspace and Gmail policy, cold B2B email) and 7 (test calls and phone). Optionally, Google Workspace support's written position on low-volume one-to-one outreach.
2. Measured results from a small real pilot: at least 150 sends from one warmed outreach mailbox. Report reply, positive, bounce and stop rates, the seed results and the Postmaster data if it appears. Then recalibrate the [A] thresholds, the ramp and the forecast with them.
3. A run of the second-check eval against the live model, with results in the ledger, before R6b's plan is approved.
4. Mocks reviewed by Renan, with his changes folded in.
5. A win-back consent measurement on one or two real client accounts: the share of past customers who can be emailed against those who become a call list. That shows whether win-back is worth building first; it needs no outreach domains and carries much less risk.
6. One reading of the terms of every lead source and portal, so that no [S] remains in the Lead data and Sending tables.
