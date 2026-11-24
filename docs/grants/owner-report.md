# Grant intelligence: status report for Renan

Date: 2026-11-15. Internal report. It covers the grant module of the CRM: Phases 1 and 2 (built, reviewed, fixed) and Phase 3 (designed, build starting).

## 1. Where things stand

Phases 1 and 2 are built, reviewed and fixed. Two independent reviews of the whole branch found 3 critical problems and 1 medium security problem, plus smaller ones; three fix rounds closed them, and a re-review confirmed all 70 items. A fresh check of the foundation and the re-review found 9 more items, and a last fix round closed them. Phase 3 is designed and planned (56 tasks), and its build is starting. Nothing is pushed, merged or deployed: everything is local, on branch `claude/grant-intelligence-8d6ac1`.

A fresh reviewer then approved that last fix round (no serious findings; three small ones fixed the same night).

**Phase 3 progress (updated 2026-11-19).** Milestones 3A and 3B are built.
- 3A (Tasks 1 to 18) closed on 2026-11-18.
- 3B (Tasks 19 to 27b, with extra fix tasks 23b, 26b, 28a, 28b and 28c) is built and reviewed. It closes once one clean full test run passes, which is running now.
- Each task was checked by a fresh reviewer and fixed until the reviewer approved it.
- A separate reviewer read each milestone as a whole. 3A's two real findings went into Task 18a; 3B's three went into Tasks 28a to 28c.

What 3B adds:
- **Funder research.** The system reads a grant's official documents section by section, quotes what the funder requires, checks each quote against the stored text, and keeps the funder's words apart from award patterns and from our analysis.
- **Staff review.** Staff review it, and an owner or admin approves it. Eligibility rules drafted from it wait as pending rules for a person to decide.
- **The research page.** It shows progress, what could not be read and why, the cost, and one next step.
- **Accuracy test sets.** Five sets, built from six real federal funding notices. A second, independent agent labelled a quarter of each set without seeing the answers. On values such as amounts, deadlines and weights, it agreed on 51 of 54 to 19 of 19 items. All labels are drafts until a grant professional reviews them.

There are 2 open items on the test runs.
- **Browser tests.** The 3B run passed 698 of 743. 3 tests failed because of the Next.js warning overlay (the security upgrade is your call). 2 failed on the HQ page because a scheduled job missed its runs while this machine's database was down. That second one exposed a small accessibility bug in HQ's shared table, which is outside the grant module.
- **Live AI check.** The model steps are tested on hand-written answers only. The first live check, L1, would read the six notices once with the real model: at most about $13.75, likely $3 to $5. It waits for your yes.

One process note. On 2026-11-17 this session stopped partway through the 3A test run and held the shared test lock for about 27 hours, which blocked other sessions' browser runs. It was released on 2026-11-18.

31 plan tasks remain (3C, 3D and 3E). 2 of them, Tasks 49 and 50, are held for you.

Final test run of the whole CRM, 2026-11-16 (every suite, not only the grant module):

| Suite | Result |
|---|---|
| Type check and lint | Clean |
| Unit tests | 11,327 tests. 4 real failures found and fixed (test-file shape and one missing line in the go-live checklist). 12 timed out under load and passed when run alone. 2 are a known old failure in the demo script tests. |
| Database tests | 14,032 tests in 261 files, all pass |
| Integration tests | 1,399 tests, all pass |
| Browser tests | 720 tests: 712 pass, 2 timed out under load and passed when run alone (with the 5 that had been skipped behind them) |
| Live Grants.gov check | 17 pass, 0 fail; 10 not run because the Simpler and SAM.gov keys are not set |

## 2. What the module does today

Everything sits under the Trifecta Funding client account. A grant customer is a company with its own grant workspace. Only staff use it; clients have no login.

1. **Add a grant customer.** An owner or admin picks or creates the company and assigns staff. Each assigned person gets a notice.
2. **Fill in the profile.** A five-step form: Organization; Financial and operational; Funding goals; Eligibility and capacity; Documents. Each answer is saved as a fact. A fact counts as confirmed only when someone ticks Confirmed and writes how they checked it.
3. **Add documents.** Upload a file, or reuse a vault document of the same company. The system reads facts from the file and shows each with its quote and page. Staff confirm, edit or reject each one. A fact that holds an ID number (SSN, EIN, card number and similar) is dropped, not stored. Until a malware scanner is connected, every file shows "Not scanned for malware" and a person must click "Read it anyway" before it is read.
4. **Find grants.** The Grant Finder searches Grants.gov, SAM.gov (once its key is set) and grants your staff entered by hand that an owner or admin approved. Each grant shows Open, Upcoming, Closed or Unverified. Test data is labelled as test data. "Find grants" on a customer checks up to 500 open and upcoming grants for that customer at once.
5. **Review the grant's requirements.** Before any grant can say Eligible, a person reads its official sources, turns every eligibility sentence into a rule or "no requirement", and adds rules found in the funding notice or attachments, each with its exact quote. An owner or admin approves the review. If the grant changes later, the review is voided and the grant goes back to the Review page.
6. **Check eligibility.** Each check gives Eligible, Ineligible or Needs verification, with a cited reason for every requirement. Preparation time (on track, tight, not enough time) shows beside it as a warning and never changes the decision. Needs verification creates a CRM task, "Get missing grant information", with the number of missing items and a link.
7. **Work the application.** Each check creates an application with a stage. It re-checks itself when a fact, a rule or the grant changes, and once a day. The page shows a "What changed" line. Staff can withdraw it.
8. **Keep or dispose of documents.** Owners and admins set retention rules. The longest rule wins and a legal hold stops disposal. A document is deleted only when it is due, by an owner or admin, with a note.
9. **Add a grant by hand.** Staff enter a state, local, corporate or foundation grant with its official https link and quoted rules. It stays Unverified until an owner or admin approves it.

Owners and admins also get a Review page (grants, rules, reviews and disposals waiting for them) and a Sources page (each source's state, last sync and errors).

## 3. What is not proven yet

Tests never call the real Grants.gov, SAM.gov or AI provider. They use recorded answers and stand-ins, so they prove our code and not the live services. Three live paths were unproven; the first is now checked, the other two wait for you:

1. **Live Grants.gov after the fixes: now checked.** The live smoke run on 2026-11-16, after every fix round, passed 17 checks with 0 failures (`docs/grants/smoke/2026-11-16.md`). It ran against the local database only; a deployed copy still needs its own run.
2. **The real request to the AI provider.** Document reading has only ever talked to a stand-in. One paid call proves the real request works, and it waits for your yes.
3. **The scheduled job chain.** On a real database, the scheduler calls the grant worker on a timer. That needs the worker address and secret set in that database's Vault (step 4 below). Nothing local can prove it.

Also not run: all 10 Simpler.Grants.gov and SAM.gov checks in the smoke report say "not run: key not set". One Simpler check needs a second keyed run on another day.

## 4. What you must set up

Full steps: `docs/grants/setup.md`. You type each key yourself, in Vercel or in a terminal. Never paste a key into chat, an email or a document. The Sources page shows only whether a key is set, never its value.

1. **Simpler.Grants.gov key (optional).** Without it, the keyless Grants.gov API is used. Name: `SIMPLER_GRANTS_API_KEY`. Note: setting it can void a requirement review once, where the two APIs word a field differently (Ruling T16-a).
2. **SAM.gov key.** Without it, SAM.gov shows Unavailable. Name: `SAM_API_KEY`. With no SAM.gov role the key allows 10 calls a day. That covers the daily refresh (about 3 calls) only if SAM.gov accepts 1,000 listings a page, which is not confirmed. If not, you need a SAM.gov role (1,000 calls a day), and the build team raises `SAM_MAX_PAGES`.
3. **A malware scanner (recommended).** Your choice: a self-hosted ClamAV service or a paid scanning service. Until one is connected, every file is "Not scanned for malware" and needs a person's click before it is read.
4. **The worker address and secret.** On the target database, set the Vault secret `grants_worker_url` to the deployed `/api/grants/worker` address (it must start with `https://`). The grant worker reuses the existing `WORKER_SECRET`; the database's Vault needs the matching `worker_secret`.
5. **The AI key.** Grants use the CRM's existing AI provider key. Check it is set in Vercel for the deployment that runs grants.
6. **Vercel function duration: 300 seconds.** The grant worker runs for up to 300 seconds, so the project's function duration limit must allow 300.
7. **The own-agency setting.** Set `private.platform_settings.own_agency_id` to Trifecta's real (non-demo) agency. The exact command is in `docs/go-live.md`; the lead engine needs the same setting. Until it is set, nobody sees the setup steps on the Sources page.

Phase 3 adds a few more later (spec §20): approve each new source's terms, record the NIH and NSF AI rules, tick the services you sell and the states to cover, and, only for page monitoring, a monitor name and contact page.

## 5. Decisions made for you while you were away

Each line: what was decided, then what it costs if it was wrong. You can overrule any of them.

1. **Phase 3 went ahead without waiting for your review (P3-0).** You said "whatever you come up with is fine". An independent reviewer read the spec and plan in your place. If wrong: anything you would have shaped differently is rework, on a branch nobody has merged.
2. **Every AI step uses the strongest model, claude-opus-5-5 (P3-2).** Cheaper models for extraction and checks are your call (question Q1). If wrong: roughly two to ten times the AI cost of those steps (an estimate, not measured). Switching is one line per step.
3. **No automatic raise of a client account's AI limit (P3-10).** Research that hits the limit pauses, says why in plain words, and offers an owner or admin a "raise limit" action. If wrong: research pauses at the $20 default until someone raises it.
4. **No AI drafting for any funder until a person records that funder's AI rule (P3-3, P3-9, Q18).** If wrong: more manual work per funder before drafting can start.
5. **An unknown deadline time stays unknown (T15-f).** Grants.gov states no default closing time we can cite. Its own note gives the system's window for accepting files, not each funder's deadline, and funders differ (one forecast said 6:00 pm Eastern; NIH uses 5:00 PM local). If wrong: on its close day a grant reads "closes today, time unknown" instead of Open until midnight. A cited default can be added later as data.
6. **The "Get missing grant information" CRM task carries no details (T20-b).** It shows the count and a link. The list stays inside the grant workspace, because CRM tasks are readable by anyone with access to the client. If wrong: staff click once more to see what is missing.
7. **Source setup steps and error details show only to the platform operator (T24-d).** Other agencies see each source's state and "set up by the platform team; contact support". If wrong: widening it is one condition.
8. **The grant desk sells as an add-on, like the lender hub (T21-f).** Open question for you: should both be sold only to funding clients? If wrong: a non-funding client could buy a module whose pages show "not found".
9. **Benchmark answers are labelled "draft, pending review by a grant professional" (P3-5).** Nobody on staff is a grant professional, so no report calls them human-reviewed. If wrong: nothing; it is the honest label until someone qualified reviews them (Q17).
10. **No AI reads state or local program pages (P3-9).** Staff paste the key sentences from the official page, and the guided mode shows where. This keeps those pages out of any AI call until the lawyer answers L12. If wrong: more typing for staff per program.
11. **Facts confirmed from a document still count for eligibility after the document is disposed of (P3-10 note).** The staff member's confirmation is the evidence. Phase 3 scores do not count such facts. If wrong: an eligibility result rests on a confirmation whose document is gone.
12. **Incident: a `.env.local` file was loaded.** During Task 20, one builder agent ran a command that loaded the worktree's `.env.local` (local database keys and locally generated secrets). Nothing was printed. The agent reported it itself, and the rule was restated to every later builder and reviewer. Cost: none recorded.

Decisions from the Phase 3 build so far (the full list, with reasons, is in the build ledger):

13. **A capped award list says so.** A grant program can have thousands of award records; we fetch the 500 most recent per Assistance Listing. Every sentence built from a capped set says "the 500 most recent award records retrieved", never "all awards". If wrong: nothing is hidden, but older awards are missing from the patterns.
14. **Masked recipients are not counted as repeat winners.** USAspending hides individual people as "Individual Recipient". Those rows are left out of the repeat-recipient count, so thousands of private people do not read as one frequent winner. If wrong: the repeat count is slightly low.
15. **A failing shared document fetch tells the platform agency only.** When a document that belongs to no single client fails to fetch, only Trifecta's owners and admins get the notice, never other agencies. If wrong: another agency misses a notice it could not act on anyway.
16. **An AI rule can be recorded from a link-only document only when it limits AI.** Some documents are linked but never stored (their licence does not allow it), so a quote from them cannot be checked against stored text. From such a document, staff may record "AI-written text not accepted" or "no substantial AI use", never "AI allowed". The refusal has its own message (code GR048). If wrong: an "AI allowed" rule from a link-only document needs the document stored first.
17. **NIH small-business codes corrected.** The plan named U41 and U42 among the codes to check for SBIR and STTR. A live check showed they are research center codes, so they are not in the list. The list is R41, R42, R43, R44, U43, U44, UT1, UT2 and SB1. If wrong: nothing; the live check is recorded.
18. **Shared work with Phases 4 and 5.** The Phase 4 (writer) and Phase 5 (agency operations) sessions each took their own migration dates and error codes so nothing overlaps: Phase 3 keeps 2026-11-15 and codes below GR100, Phase 4 has 2026-11-20 and GR100 to GR149, Phase 5 has 2026-11-25 and GR500 to GR599.
19. **Phase 4's drafting must not ship before Phase 3 Tasks 32 and 43a.** The milestone review found two gaps in the AI drafting gate. Neither matters until something drafts. First, a grant staff enter by hand has no funder, so the funder's own AI rule is skipped: an approved grant-level "AI allowed" rule alone would open drafting, even for an NIH grant. Second, an approved "allowed" rule keeps counting after its source document is withdrawn. Tasks 43a and 32 close them, and the rule is in the merge notes. If wrong: nothing ships, because nothing is merged without you.
20. **Test data never mixes with real grants.** Test award records link only to test grants, so a demo never shows test numbers on a real grant. If wrong: nothing for live use; test data exists only on local and demo databases.
21. **Quotes must match whole words and whole numbers.** All three quote checks now follow one rule, tested on 90 shared cases: the research check, the database check, and the older fact-reading check from Phase 1. A quote must start and end on a word boundary. A number never matches inside a bigger one, so none of these match:
    - "500" inside "1,500" or inside "1 500";
    - "five" inside "twenty-five";
    - "a hundred" against "five hundred".
    If wrong: a true quote is refused, never a false one kept, and staff can add the item by hand.
22. **Approval covers exactly what was approved.**
    - A drafted eligibility rule goes back to pending as soon as its source sentence leaves the approved research. So a dropped funder sentence can never keep a client ineligible.
    - Re-reading a document that only changed its footer keeps the approval.
    - A reworded but unchanged statement keeps its approved sentence.
    - Approval needs the licence box ticked, and the database refuses it otherwise (new code GR049).
    If wrong: more re-approvals than strictly needed.
23. **A replaced official guide is marked "Replaced by …"** and is no longer read once its newer version has been read. If wrong: old guidance stays visible, clearly marked as replaced.
24. **Each agency's own documents stay its own.** A document one agency adds is never read into research shared with other agencies. The page says so: "Your agency's own document. Shared research does not read it." If wrong: that agency adds its key sentences by hand.
25. **Test data never decides anything real.** Mocked research never drafts rules on a live grant, and test award records link only to test grants. If wrong: nothing for live use.

## 6. Questions only you can answer

Each question has a default the build uses until you answer. Numbers follow the Phase 3 spec, §22 (the spec has no Q12 or Q16).

| # | Question | Default until you answer |
|---|---|---|
| Q1 | Use cheaper models for extraction and support checks? | No. Costs roughly 2 to 10 times more for those steps (estimate). |
| Q2 | Raise the monthly AI limit of the client account that hosts grants? | No change ($20); $100 suggested. One limit covers all that account's AI, messaging included. Ten new grants a month is about $15 to $40 (estimate). A low limit stops research part-way through the month. |
| Q3 | Must a grant professional review every strategy brief before Proceed? | No. An owner or admin may waive it point by point, and the waiver shows everywhere. |
| Q4 | Which states and cities to cover first? | The states of current grant customers. None named yet, so coverage starts empty. |
| Q5 | Set up the SAM.gov key and a SAM.gov role? | Not set. No typical award size per program. |
| Q6 | Buy a licensed grant database (Candid from about $6,000)? | No. Foundation and corporate coverage depends on staff research. |
| Q7 | Add "fuzzy" search through another AI vendor (embeddings)? | No. Search needs the funder's own words; paraphrases are missed. |
| Q8 | Which expense types count as "services we sell", and the disclosure wording? | Empty list, so the "may cover our services" filter shows nothing. |
| Q9 | Who does the second review in a one-person agency? | That person, with a note. The conflict check is weaker. |
| Q10 | Store award descriptions and abstracts, and read clients' reviewer comments? | No to both until the lawyer answers L4, L6 and L7. Comparisons use titles and keywords only. |
| Q11 | Add batch pricing and prompt caching to cut AI cost? | No. Scheduled refreshes cost full price. |
| Q13 | Approve each paid live test run (L1 to L5)? | Not run. AI steps are tested on hand-written examples only. |
| Q14 | Import IRS 990-PF filings, the SBIR.gov bulk file and a corporate contest calendar? | Not built. Staff add those leads by hand. |
| Q15 | Let grants run under a client account that is not the funding pack (for reskinned copies in other niches)? | No change. A copy needs a funding-pack client account. |
| Q17 | Who reviews the benchmark answers as the grant professional? | Nobody yet. Every test result stays "draft, pending review". |
| Q18 | When nobody has recorded a funder's AI rule, may the writer draft sections? | No, for every funder. Strategy, outlines and review only. |

Three more, from the checks of the finished foundation:

- **I1. Staff can see vault document names of other companies in the same client account.** A staff member assigned to one company's workspace can read the vault rows of another company's grant files: file name, type, size, dates and uploader. The contents stay locked. Grant uploads get a generic name (`grant-evidence-<n>`), but a vault document reused as grant evidence keeps its real name. The cause is the vault's older client-wide rule, which the funding module shares, so changing it touches funding. Decide: tighten the shared vault rule, or accept it.
- **I2. Staff can see the client account's monthly AI cost.** The spec keeps costs for owners and admins. The shared AI usage rule lets any staff member with access to the client read it. Changing it touches the shared AI meter. Decide: tighten it, or accept it.
- **The 20-hour re-check gap (Ruling RR-1, item 3).** The daily re-check runs at 08:00 UTC (3 am Eastern in winter) and re-checks results older than 20 hours. A result saved between 12:00 and 20:00 UTC (7 am to 3 pm Eastern) can show "This result may be out of date" for up to 8 hours overnight. The line only adds caution and never changes a decision. A 12-hour threshold closes the gap. Decide: keep 20 hours, or move to 12.

## 7. One hard limit: NIH and AI-written applications

NIH does not accept applications substantially developed by AI (notice NOT-OD-25-132). NSF has its own AI rules. So "the system writes it for me" does not work for NIH grants, or for any funder whose AI rule nobody has recorded.

How Phase 3 handles it: each funder's AI rule is its own approved record, with a quote from the official source, and the platform owner records the NIH and NSF rules once. For NIH, and for every funder with no recorded rule, the database refuses AI drafting: the writer gives strategy, outlines, compliance checks and review only. In every case a person reviews the work, and the client signs and submits; we never submit or certify for a client.

## 8. Phase 3 on one page

Spec: `docs/superpowers/specs/2026-11-15-grant-intelligence-phase-3-design.md`. Plan: `docs/superpowers/plans/2026-11-15-grant-intelligence-phase-3.md` (56 tasks). Built so far, all in milestone 3A:

- Fact reading now understands money words ("$1.2 million") and year ranges.
- A register of data sources. The platform owner approves each source's terms before any job uses it.
- Funders, with their parent agencies (for example NIH under HHS).
- The knowledge base. Each official document is stored with its licence recorded. The 41 seeded items wait for the platform owner's licence review. Only `.gov`, `.mil` and `.fed.us` pages are fetched. Sample applications are never fetched or stored, only linked or excluded.
- Award records from USAspending (the record of what was awarded), with extra fields from NIH RePORTER and NSF. They link to our grants by opportunity number or Assistance Listing, and a daily schedule refreshes them for grants with an open application.
- Award patterns. Counts, shares and amounts are computed in the database and worded by fixed sentences, for example "In the 212 award records retrieved (Assistance Listing 47.084, fiscal years 2022 to 2026), 58 had a recipient recorded as a small business."
- Each funder's AI-use rule, recorded with a quote from its official document, and the gate that refuses AI drafting when the rule forbids it or nobody has recorded one.
- The Funder research page, first part: award records with their source and date, the documents read, and the AI rule panel.
- A live check of the three award sources (2026-11-17): USAspending, NIH and NSF all answered and passed, and Grants.gov passed again.
- Milestone 3B so far: the claim and quote checks, the reading instructions for the AI steps, the cost reserve that refuses a research batch whose worst case would pass the client's monthly AI limit, the research cache and the cost-by-workflow view (owners and admins only).

What it adds:

- **Funder research with citations.** The system reads the funder's official documents and lists what they require and how they score. Every item shows its quote, page, link and the date it was read. Guesses about what a funder prefers are shown apart from what it published. A person approves each profile.
- **Past award data.** Award records from USAspending, with extra fields from NIH RePORTER and NSF Award Search. An award record is never called a winning application. Every count, share and amount is computed by code from the stored rows, never written by the AI.
- **A knowledge base.** Official guidance, each item with its licence recorded, searchable by text and filters. It feeds the Phase 4 writer.
- **Strategy briefs.** Twelve sections per customer and grant: why the customer is eligible, how well the project fits, what is missing, the risks, and a recommendation to proceed, investigate or decline. Every claim traces to a confirmed fact, an official quote, an award record or labelled analysis. An owner or admin approves it.
- **Three scores, no win odds.** Grant Match (points out of the points that could be assessed, never a percent), Application Readiness ("14 of 22 in hand"), and Research Confidence (a level with reasons). An Ineligible customer shows no match at all.
- **Guided mode for a non-expert.** Eleven steps per application. Each says what to do next, why, and who acts: you, the client, a grant professional, or an owner or admin. The database refuses risky moves: promises or odds in any text, strategy work on an Ineligible customer, approving an out-of-date brief. There is no way to submit or certify for the client.
- **State and local discovery.** Research found one state, California, with an open machine-readable grants dataset (New York, Texas, Illinois and Pennsylvania have web pages only; other states were not checked). Everything else is found by people and passes a verification queue. A program shows Open only with dated official evidence. A coverage report shows, per state and type, what is covered and what is missing.
- **Grants that may pay for our services.** A filter for programs whose eligible expenses match what we sell. Before staff discuss one with a client, they record a written disclosure that we could earn money from it, and a second staff member reviews the match. Federal buying rules that could bar us as the vendor are flagged for a grant professional. No fee field takes a percentage of an award.

Milestone order, each ending with a fresh review and the full test run:

| Milestone | Tasks | What ships |
|---|---|---|
| 3A | 1 to 18 | A data-quality fix to fact reading first (money words like "$1.2 million", year ranges), then sources, funders, the knowledge base, award data and the AI-rule gate |
| 3B | 19 to 28 | Funder research and scoring-rule extraction, with person approval |
| 3C | 29 to 42 | Strategy briefs, the three scores and guided mode |
| 3D | 43a to 48 | Non-federal discovery, the California connector, the coverage report, "may cover our services" |
| 3D-2 | 49 and 50 | Page monitoring of official pages. **Held** until you say go or the lawyer answers L12. |
| 3E | 51 to 54 | Accuracy tests and the handoff to the Phase 4 writer |

Each paid live test run (L1 to L5) waits for your separate yes, with a cost estimate first.

## 9. For your lawyer (one packet, later)

From the Phase 3 spec, §23, shortened:

1. **L1.** Federal sites hold contractor-written and third-party text. Which checks are enough before we store full text as public domain?
2. **L2.** NIAID and NEH sample applications are copyrighted and posted for education. May a paid product link to them, store our own summary, or quote short passages?
3. **L3.** FOIA-released applications keep their author's copyright. Is any commercial use allowed without permission? We need a permission letter template.
4. **L4.** NIH and NSF abstracts and USAspending descriptions are often written by applicants. May we store and search their text, or only the basic record?
5. **L5.** Client documents: what licence the client must grant us (store, process with a named AI provider, build briefs); who owns briefs and drafts; what happens when a client leaves.
6. **L6.** Reviewer comments: may a client authorise us to use NIH summary statements and NSF reviews? May we learn from them across clients, de-identified?
7. **L7.** Do client consents need explicit wording for sending text to a third-party AI service, and which data-processing terms are required?
8. **L8.** Fees (see below).
9. **L9.** Marketing under the FTC Act and state law: what we may say about success, award amounts and matching, and what proof file we must keep.
10. **L10.** AI and certification: NIH NOT-OD-25-132 and the SF-424 certification under 18 U.S.C. 1001; which acknowledgements to require from clients; our liability when a client submits AI-assisted text.
11. **L11.** Retention and revocation: how fast we must delete when a client revokes consent, and how long we keep briefs, scores and sign-offs.
12. **L12.** Page monitoring: state computer-crime laws, terms-of-use claims and trespass, for occasional reads of public pages that obey robots.txt; storing short quotes from state and local pages.
13. **L13.** The conflict of interest when a grant pays for our own services: disclosure wording, the second review, vendor-quote and related-party rules, and 2 CFR 200.318(c)(1) and 200.319(b) when we help write the application and are then paid from the award.
14. **L14.** ProPublica data terms and any paid aggregator seat: what a person may carry from it into our records.
15. **L15.** The document retention defaults from Phases 1 and 2, still open.

Also for the packet:

- **Grant consulting contracts and fee structure.** Milestone fees; no guarantee of an award; no fee as a percentage of an award (the GPA code, to be read from the official text); whether any award-contingent bonus is allowed; post-award management (a retainer) paid from the award only where the funder allows it; 2 CFR 200.460 and state rules on contingency fees.
- **Errors-and-omissions insurance.**

## 10. For the business, still open

- **"Grants that may pay for our services" needs your states and cities (Q4) and the list of services you sell (Q8).** A first web scan on 2026-11-15 found city small-business grants that list software, CRM, website and marketing as eligible costs (Santa Monica, Salinas CA, Boynton Beach FL, Cambridge MA), and state training grants that pay back staff training (FL up to 75% of pre-approved costs, NJ UPSKILL up to 50% with NJ-located providers). These came from aggregator and city pages and are not yet checked on every official page. Some rounds are closed (Santa Monica awarded its round in October 2026; Cambridge's cycle is closed), and some pay back only after the client has paid (Boynton Beach).
- **Grants for Trifecta itself need:** your state and city, employee count, ownership details and years in business.

## 11. For whoever merges

Read `docs/grants/merge-notes.md` first: it lists the rules to keep and every shared file and database object the grant work changed.

Watch on deployment:

- Grant tables have never been pushed to staging or production. If a database ever holds requirement reviews saved before migrations `20261124100024` and `20261124100027`, re-save them; older reviews keep the old text check.
- The first live run must confirm that a search update after a full read writes no change row.
- Setting the Simpler key can void a review once, where the two APIs word a field differently.
- SAM.gov's 1,000-listings page size is unconfirmed. If it fails, a SAM.gov role and a higher `SAM_MAX_PAGES` are needed.
- Only the vault open checks a grant file's malware status. When a scanner is connected, add one shared check for every reader (merge-notes, L3).
- `playwright.config.ts` test budgets: lane 2 makes the same change.
- Before grants go live: `grants_worker_url` set with `https://`, Vercel function duration 300 seconds, `own_agency_id` set.

## 12. Backlog

- The customers list loads every fact (fine at today's size).
- The Finder's status filter reads every candidate record; move it into the database before a few thousand records.
- The picker for reusing vault documents reads every PDF and Word file.
- Text read from Word files can hold stray tabs, and a Word file written with an unusual internal prefix reads as "no text".
- The AI cost cap in document reading is not checked atomically: a crash right after a call can pay for it twice (bounded).
- The Retention page has no form for an application's own retention rule.
- The malware block outside the vault open (wait for a scanner).
- Archived workspaces still show the "may be out of date" line.
- The Retention page shows no scan labels beyond 500 documents.
- An in-kind contribution fact, so a cost-share rule met by in-kind support can be decided.
- An agency-wide notice is filed under one client, so another client's Review count does not show it.

From the Phase 3 build so far:

- Funder matching for award records uses exact agency names. NIH and NSF are checked. Before relying on award links for other funders, a live check of the top agency names is needed.
- The daily award refresh has no daily cap on calls. It runs only for grants with an open application, which keeps it small today.
- A pattern sentence over more than 100 rows of one kind has no test yet.
- Some award fields can be empty (title, for example), and the award screen must show that plainly.
- HQ's shared table (outside the grant module): with an extra health row, it scrolls at phone width but cannot be reached by keyboard (axe "scrollable-region-focusable"). For the HQ lane.
- Every worktree uses the same default test-service ports (4688, 4692), so two lanes' browser tests collide unless one moves its ports. The grant lane moves them when needed.
- **Your call, and now blocking a clean browser test run: the Next.js security upgrade.** `next dev` says this Next.js version is affected by a published security advisory, and it suggests running `next upgrade --agent=security`. That was not run, because it changes the framework for the whole CRM and every lane. Since 2026-11-17 the dev server's warning overlay also covers the sidebar, so 3 browser tests outside the grant module fail and 31 behind them do not run. Upgrading fixes both. A production build is not affected by the overlay.
