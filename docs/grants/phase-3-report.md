# Grant Phase 3 report for Renan

Date: 2026-11-23. Branch `claude/grant-intelligence-8d6ac1`. Nothing is pushed or merged.

Sources are named in brackets. "Ledger" means `.superpowers/sdd/2026-11-15-grant-intelligence-phase-3/progress.md`. "Spec" means `docs/superpowers/specs/2026-11-15-grant-intelligence-phase-3-design.md`. "README" means `tests/grants/evals/README.md`.

## 1. What Phase 3 built

Phase 3 adds research to the grant module. The system reads a grant's official documents section by section. It keeps only quotes it can find in the stored text. It shows the funder's words apart from award patterns and from our own analysis. It adds past award records, a strategy brief for each grant, three assessments (Grant Match, Application Readiness, Research Confidence), a guided mode for a person with no grant expertise, a check that a state or local program is real before it enters the Finder, and watched official pages. It also adds a packet that Phase 4 (the writer) reads. Staff review the research, and an owner or admin approves it. Every number below comes from tests on test data, not from a paid run. [Spec §1, §10 to §13, §18; Ledger]

### The last review round

A fresh reviewer read the whole branch, and a security reviewer checked it separately. They found 4 important problems, 5 minor ones and 5 low security items. All are fixed, in two fix tasks, each reviewed again until nothing was open. [Ledger, FR-a to FR-z]

- **Paid work is kept.** A re-check or a lost approval in the middle of building a brief used to throw the brief away after the paid calls. Now the brief is saved and marked out of date, with the reason in words. While a re-check is running, "Build the brief" answers "Being recalculated. Try again in a minute." (GR058).
- **Who is told.** When you run the desk alone, the out-of-date notice now reaches you. Approving or sending back a brief tells the people involved what happened and what comes next. A failed research job names the grant and links to its Research page.
- **True guide words.** The guide says "Not ready for writing" when writing is blocked, and it offers Withdraw after a Decline.
- **An AI-use rule change** marks a brief out of date only when it changes the rule that applies to that application.
- **Polite fetching.** Every worker shares one gap per site. Scheduled document reads check robots.txt on every redirect, and they never wait past their time. A program marked "manual only" also blocks its home page's site.
- **Privacy.** A note shared across the agency is refused if it names a customer (GR059). The copy a brief build keeps of its inputs is out of members' reach and is removed when the build ends.
- **Screens.** A review of every new screen at desktop and phone size found 8 important problems and 35 small ones. Examples: two different deadlines for one grant, two missing-item counts that disagreed, "Needs verification" with nothing named, award records labelled "Verified fact", and the active tab hidden on a phone. All are fixed, or kept with a reason in the ledger. The screenshots were taken again after the fixes. [Ledger, FR-aa to FR-ag]

### The final test runs

On the final code (commit `39e0fafc`), from a clean database and the three seed sets:

- Typecheck and lint are clean.
- Unit tests: 12,795 of 12,797 pass. The 2 that fail are the demo-safety tests (ruling P5-b), which fail on every branch with this stack.
- Database tests: 314 files, 15,923 tests, all pass. Integration tests: 146 files, 1,550 tests, all pass. Grant evals: 92 pass, 5 skipped.
- Full browser run: 754 passed, 3 failed, 1 skipped, 31 did not run, in 2.1 hours. The 3 failures are the Next.js overlay tests named in section 7, and the 31 that did not run sit behind them. No grant test failed. [Ledger, Gate 3D]
- The screen fixes came after that run and changed no database code. Their own runs:
  - unit tests: only the 2 demo-safety tests fail;
  - integration tests: 229 of 229;
  - typecheck and lint: clean;
  - every grant browser test, with the design and navigation tests: all pass except the 2 overlay tests and the tests behind them.
  [Ledger, FR-3]

## 2. The eval sets

An eval set is a list of labelled examples. We run our code against them and count the misses. Each set has two bars. The code bar checks our own code and runs now. The model bar checks the AI model's own answers and has not run. Every set below is "draft, pending review by a grant professional". Build agents wrote every label, and no grant professional has read them. [README, "The labels are drafts"]

| Set | What it checks | Code-bar result (passes) | Review status |
|---|---|---|---|
| E1 Citations | A claim and the quote cited for it | 45 kept and all 45 found in the text; 16 of 16 changed digits dropped; 2 withheld; 0 outcome mismatches | draft, pending review by a grant professional |
| E2 Award matching | Which awards link to a grant, and computed patterns | 150 pairs: 0 level mismatches, 0 wrongly shown as exact; 15 of 15 patterns equal the hand count; 3 of 3 planted patterns refused | draft, pending review by a grant professional |
| E3 Requirements | One requirement of a funding notice | 71 value comparisons, 0 wrong; 0 clean values lost; 45 of 45 planted errors caught; 0 outcome mismatches | draft, pending review by a grant professional |
| E4 Rubric | One scoring criterion | 46 of 46 stated weights exact; 13 of 13 planted wrong weights caught; 0 outcome mismatches | draft, pending review by a grant professional |
| E5 Freshness | Which version of a rule is in force on a date | 25 of 25 statuses and 25 of 25 check-again flags match gold | draft, pending review by a grant professional |
| E6 Unsupported claims | One sentence of a brief | 30 of 30 planted claims dropped; 0 outcome mismatches over 150 sentences | draft, pending review by a grant professional |
| E7 Isolation | One customer's data never reaches another's prompt | 25 requests, 100 brief inputs, 0 leaks; 14 public-step inputs and 14 cache outputs, 0 canaries | draft, pending review by a grant professional |
| E9 Missing evidence | A requirement against a customer's packet | 160 pairs; 32 kept claims all answer a gold gap; 10 of 10 planted bad claims dropped | draft, pending review by a grant professional |
| E10 Fact and inference | One statement of a profile | 0 of 95 rows break the label checks; 22 of 22 planted breaks dropped; 78 of 78 clean statements kept | draft, pending review by a grant professional |

E8 (scoring brief quality with people) is not built in v1. It waits until a grant professional exists to score it. [README, results table; `tests/grants/evals/v1/baseline.json`]

Two points on how far these results reach:
- The recorded answers are hand-written. The planted errors are kinds the checks catch. A green bar therefore does not show that the checks catch every wrong value. [README, E3 and E4]
- The E6 model bar rests on 22 sentences that have no number. 17 of them carry one agent's strict "unsupported" reading, and 12 of those have no second label. A grant professional should look at them. [Ledger, Gate 3C owner-report item]

## 3. Model bars and the paid runs

Every model bar is **not measured**: E1 to E7, E9 and E10. **Model steps were tested on hand-written fixtures only.** [`baseline.json`, `"modelBar": "not measured"`; README]

A live run sends real requests to the AI model and costs money. Each run needs its own yes from you, asked with its worst-case figure. None has your yes in the ledger, so all five are **pending owner approval**. Together the worst cases come to $72.70. [Ledger, "Paid runs"]

| Run | Worst-case cost | What it would prove |
|---|---|---|
| L1 | $30.25 | The first live recording of the extract, support, infer and brief steps on the gold sets. It fills in the model bars, closes unproven path 2 (the real request shape) and settles LIVE CHECK 15. After it, the report line "hand-written fixtures only" changes to "live <date>". |
| L2 | $9.32 | What a cheaper model or lower effort loses on E3, E4 and E10. It informs owner question Q1. |
| L3 | $3.01 | How accurate the support check is against the labels. |
| L4 | $2.28 | The largest real funding notice, end to end: the cut-off, the windows, the real cost, and whether the per-job time limits hold. |
| L5 | $27.84 | Adversarial prompts against the real model. This is the live half of E7. |

[Ledger lines on the Task 52 `--plan` figures and "Paid runs"; spec §17.5]

Notes:
- Only L1 has a runner script. L2 to L5 get theirs when you approve the run. [Ledger, T52-a]
- The budget guard refuses a run unless `GRANT_EVAL_LIVE` is `1` and a `--budget` covers the worst case. It fails closed on any bad number. [README; Ledger, Task 52 fix round 1]
- Ledger line 668 holds an earlier L1 estimate of about $13.75 (likely $3 to $5). The `--plan` figure of $30.25 is the one to read, because it counts every call at its worst case. [Ledger, Gate 3B]

## 4. The 18 LIVE CHECKs

A LIVE CHECK is one fact confirmed on an official page or one real response, with its time recorded. "Settled" means the fact is recorded. "Open" means it is not.

| # | What | State | Date | What was seen |
|---|---|---|---|---|
| 1 | USAspending: filters, award numbers, de-obligations, masking, business categories | Settled | 2026-11-16 | Search, 50 details across 5 agencies. A usable award number came back on 46 of 50. Awards to individuals are masked. A de-obligation nets an award to 0. The value list of business categories is recorded. |
| 2 | NIH RePORTER: SBIR and STTR activity codes, history | Settled | 2026-11-16 | One search per activity code, all answered 200. U41 and U42 are research-centre sub-projects, so spec §5.2 was wrong on them. |
| 3 | NSF: rate limit, terms, history start | Settled | 2026-11-16 | The API page states no rate limit and no terms. Awards go back to 1960. An unknown parameter returns 200 with a notice, not an error. |
| 4 | SBIR.gov API status | Settled | 2026-11-17 | The API root answered 200. No endpoint under it was tried. Not built either way. |
| 5 | Federal Audit Clearinghouse key | Settled | 2026-11-17 | It needs a free Data.gov key and a valid email. The terms page was not read. |
| 6 | California portal paging and value lists | Settled | 2026-11-22 | 2,035 records, paging works, all 36 fields of spec §5.6 present. Status is active, closed or forecasted. |
| 7 | Whether the "Uniform Grants Regulation" is final | Settled | 2026-11-16 | Still only a proposed rule (2026-05-29). 2 CFR 200 section numbers are unchanged. |
| 8 | NSF PAPPG supplements and the proposed GFA | Settled | 2026-11-16 | NSF 24-1 is the current guide. Supplements 1 and 2 exist. The GFA is a draft. Re-read on 2026-11-19: no newer guide. |
| 9 | FY27 NIH SBIR and STTR parent notices | Settled | 2026-11-16 | PA-27-100 and PA-27-102 reissue PA-24-245 to PA-24-248. Their scored criteria are read. |
| 10 | SBA policy directive after P.L. 119-83 | Settled | 2026-11-16 | The law extends SBIR and STTR to 2031-09-30. No newer directive is listed. |
| 11 | EDA, USDA RD and NIFA criteria | Open | 2026-11-16 | The EDA and USDA RD pages returned 403 and were not read. A notice and the eCFR text were read instead. |
| 12 | The grant professionals' code of ethics text | Open | 2026-11-16 | The page returned 403. No seed item depends on it. |
| 13 | The SF-424 certification wording | Open | 2026-11-16 | The sample form is a fill-in PDF whose text could not be extracted. The SF-424 item stays "reported". |
| 14 | Non-federal programs named in research | Settled | 2026-11-23 | TechCred (State of Ohio) went through every step in a signed-in browser, using the real sentences on its official page: lead, official page, pasted sentences, admin approval, the Finder (shown as Closed, since its round ended 2026-10-30) and the coverage report. The form takes quotes of up to 30 words, so the long who-may-apply sentence went in as its first clause. |
| 15 | Token count of the largest section, and real cost per section | Pending with L1 | none | It cannot be measured without a paid call. |
| 16 | 2 CFR 200.318(c)(1) and 200.319(b), official text | Settled | 2026-11-22 | Read through the official eCFR API. The conflict-of-interest and contractor-drafting rules read as the §12.6 wording assumes. |
| 17 | NIH RePORTER field that searches by project number | Settled | 2026-11-16 | `criteria.project_nums` finds a project by its bare core number. |
| 18 | eCFR API and govinfo as official sources | Settled | 2026-11-16 | The eCFR renderer and the govinfo bulk data answer. The eCFR docs page redirects to a bot check, which we did not bypass. |

[Ledger, "LIVE CHECK" lines for each item; spec §5.9]

LIVE CHECK 14 ran at the screenshot stage (ruling G3D-c), with a screenshot of each step at desktop and phone size. The check used a script that drives the same screens a person uses (ruling FR-z). [Ledger, G3D-c, FR-z, LIVE CHECK 14]

LIVE CHECK 15 is part of L1. It stays pending until L1 runs. [Task 54 brief, Step 4]

## 5. The three live paths still unproven

1. **Live Grants.gov after the fix waves.** A smoke rerun is planned. [Spec §17.6]
2. **The real model request shape.** One paid call proves it. That is L1, and it needs your yes. [Spec §17.6]
3. **The cron-to-worker chain.** On a real database the scheduler calls the grant worker. That needs the Vault secrets `grants_worker_url` and `worker_secret`. Nothing local can prove it. [Spec §17.6]

## 6. Your setup steps (spec §20), in the order to do them

You type every key yourself. Never paste a key into chat or a file. The Sources page shows only whether a key is present.

1. **Approve each source's terms.** On the Sources page, open each new source's terms page, then choose "Terms allow this use". Only the platform owner sees this button.
2. **Pick the services we sell and the states to cover.** On the Sources page, tick the expense types the agency sells and the states you want covered. "May cover our services" and the coverage targets stay empty until you do.
3. **Record the NIH and NSF AI rules.** You do this once, as platform owner. On the Sources page, open each funder's reviewed notice, paste the sentence that states the rule, choose the rule and approve it. Until a funder's rule is recorded, the writer gives strategy, outlines and review only for that funder's grants. That covers NIH and NSF grants today.
4. **Set the monitor identity (only for watched pages).** Set `GRANT_MONITOR_AGENT_NAME` (the agency's name plus "GrantMonitor", for example) and `GRANT_MONITOR_CONTACT_URL` (a public page on the agency's own site that says what the monitor is and how to reach you). Until both are set, pages are checked by hand.
5. **SAM.gov key (optional).** Add `SAM_API_KEY`. With no SAM.gov role it allows ten calls a day.
6. **Simpler.Grants.gov key (optional).**
7. **Federal Audit Clearinghouse key (not used yet).** The connector is not built.
8. **A licensed grant database (optional, costs money).** Nothing is bought without your yes (Q6).
9. **For a reskinned copy:** set that database's platform operator (`platform_owner_set`), its worker URL secret, the monitor identity and the services list.

The Phase 1 and 2 steps in `docs/grants/setup.md` and `docs/grants/owner-report.md` still apply. They include the worker address and secret, the AI key, the 300-second function duration and the own-agency setting. [Spec §20]

## 7. Open questions and the lawyer packet

### Owner questions (spec §22)

Each has a default the build uses until you answer. The default is what happens now.

| # | Decision | Default now |
|---|---|---|
| Q1 | Use cheaper models for extraction and support checks | No. Every step uses the strongest model. Changing it later is one line per step, after L2. |
| Q2 | The monthly AI limit of the client account that hosts grants | No automatic change. The account keeps its current limit ($20 by default). $100 is the suggestion. |
| Q3 | Must a grant professional review every brief before Proceed | No. An owner or admin may waive it, point by point. |
| Q4 | Which states and cities to cover first | The states of current grant customers' confirmed `state` facts. None named yet. |
| Q5 | Set up the SAM.gov key and a SAM.gov role | Not set. |
| Q6 | Buy a licensed grant database | No. |
| Q7 | Add embeddings search through another vendor | No. |
| Q8 | Which expense types count as "services we sell", and the disclosure wording | Empty list. |
| Q9 | Second-person review when only one person works in the agency | Self-review with a note. |
| Q10 | Store award descriptions and abstracts, and read clients' reviewer comments | No to both, until the lawyer answers L4, L6 and L7. |
| Q11 | Add batch pricing and prompt caching | No. |
| Q13 | Approve each paid live eval (L1 to L5) | Not run. |
| Q14 | Import IRS 990-PF filings, the SBIR.gov bulk file, a corporate contest calendar | Not built. |
| Q15 | Let grants run under a client account that is not the funding pack | No change. |
| Q17 | Who reviews the benchmark labels as the grant professional | Nobody yet. Every eval result stays "draft, pending review". |
| Q18 | When nobody has recorded a funder's AI rule, may the writer draft sections | No, for every funder. Strategy, outlines and review only. |

The spec has no Q12 or Q16 row. [Spec §22]

### Lawyer packet (spec §23)

One packet, sent when the build is done.

- L1: which checks are enough before stored full text of federal pages counts as public domain.
- L2: NIAID and NEH sample applications are copyrighted. May we link to them, store a summary, or quote short passages?
- L3: FOIA-released applications keep the author's copyright. Is any commercial use allowed without permission?
- L4: may we store and search NIH and NSF abstracts and USAspending descriptions, or only metadata?
- L5: client documents. The licence the client grants, who owns briefs and drafts, and what happens on termination.
- L6: reviewer comments. May an applicant authorise our use of NIH summary statements and NSF reviews? May we learn across clients without identifying them?
- L7: does consent need explicit wording to cover sending text to a third-party AI service?
- L8: fees. Milestone fees, no guarantee, no percentage of an award, award-contingent bonuses, 2 CFR 200.460, state contingency-fee rules, E&O insurance.
- L9: marketing under the FTC Act and state law.
- L10: AI and certification. NIH NOT-OD-25-132 and the SF-424 certification under 18 U.S.C. 1001.
- L11: retention and revocation when a client withdraws consent.
- L12: page monitoring. State computer-crime laws, terms-of-use claims and trespass for low-frequency reads of public pages.
- L13: the conflict of interest when a grant pays for our own services (2 CFR 200.318(c)(1) and 200.319(b)).
- L14: ProPublica data terms and any aggregator seat.
- L15: the retention defaults, still open.

### Items for you from the ledger

- **Next.js security upgrade.** The browser runs show 3 failures caused by the Next.js warning overlay. Some browser tests stop behind them and do not run. The fix is the Next.js security upgrade, and it is your decision. [Ledger, G3A-h; Gate 3B lines]
- **Funding test `funding_f1_hq` #47.** It failed once, at 04:55Z on 2026-11-23, and passed in every other full run (ruling T51-a). It is a date-boundary test in the funding module. It reads "on A's calendar" and depends on the time of day. It touches no grant table. It goes to the funding lane. [Ledger, T51-a]
- **HQ table accessibility bug.** The HQ page's shared table has a latent accessibility bug (`hq:402`), found in Gate 3B. It is outside the grant module and is not fixed on this branch. It is in the merge notes for the HQ lane. [Ledger, G3B-c]
- **E6 label base.** See section 2. A grant professional should read the 17 strict "unsupported" labels. [Ledger, Gate 3C]
- **California rows with an http link.** The portal column takes https only. 3 of 100 rows on the recorded page were skipped, and 2 of them were active. [Ledger, T45-c]
- **Instruction names (T51-c).** The Phase 4 packet shows the instruction name as null until extraction stores it. Phase 4 keeps its fallback. [Ledger, T51-c]
- **Playbook editor and a Revoke button.** Both are backlog items. [Ledger, T8-b]
- **"Licence" or "license".** The screens use the British spelling "licence", as the spec and the database do. Say if you want "license" on screen. [Ledger, FR-aa]

## 8. Held, deferred, not built

**Held: nothing.** Ruling 3D-2 built Tasks 49 and 50 (watched pages and the watch job). It rests on your words of 2026-11-20 as the parent session relayed them: "approve tasks 49 and 50". No paid run was part of that yes. [Ledger, 3D-2, Gate 3D steps]

**Deferred:**
- **Funder-level profiles (ruling P3-12, Phase 1-2 ledger line 601).** A grant's profile carries the funder's mission and priorities as the funding notice or the funder's own page states them. A separate profile for each funder is deferred to a later phase.
- **Instruction names in the packet (T51-c).** See section 7.
- **Minor findings parked for the final review.** Deleting a `grant_settings` or `grant_program_details` row stales nothing. `page_status_words` is not cleared on approval. `grant_watched_page_set` leaves `next_check_at` alone when the interval changes. Calling `getSection` from plain JavaScript without `applicationId` fails with a database error, and it still fails closed. [Ledger, Minor (deferred) lines]

**Not built (spec §24):**
- Writing, outlines, budgets, review and export (Phase 4). Submissions, outcomes, lessons and client login (Phase 5).
- Any model call that decides eligibility. Any change to the eligibility engine.
- Embeddings and vector search. Storing customer document text.
- Batch processing and prompt caching.
- Reading reviewer comments into structured points. Any model call over a state or local program page.
- Storing award descriptions and abstracts. Scoring brief quality with people (E8).
- The SBIR.gov APIs and bulk file, the Federal Audit Clearinghouse connector, IRS 990-PF and ProPublica imports, licensed aggregator connectors, and a corporate contest calendar.
- Scraping aggregators, a headless browser, OCR.
- De-identified learning across customers. Admin-tunable match weights. The SBA size-standards import.
- Sending anything to a client automatically. State-rule features.
- Pushing, merging, deploying, staging or production.

## 9. Known limits that are still true

- **The labels are drafts.** No grant professional has reviewed any eval label. No screen or message may call them reviewed. [README]
- **Model steps were tested on hand-written fixtures only.** The recorded answers are hand-written, so the model bars read "not measured". [README]
- **A green bar is narrow.**
  - E1 to E4 and E6: the planted errors are kinds the checks catch. A green bar does not say the checks catch every wrong value.
  - E3: 6 correct values are cleared by the checks ("$5 million", "$4 million", "$140 million", "one page" twice, "five pages").
  - E6: the checks keep 20 of the 22 unsupported sentences that carry no number. Catching those is the model bar's job.
  - E2: the SQL is not run by the eval, and the links are `linkLevel`'s. pgTAP tests the SQL.
  - E5: it shows the version table and freshness windows are right. It does not show the app never displays an outdated rule as current. The app does not pick a version by date.
  - E7: it checks prompt builders on fixture rows, not database isolation. Shared research is guarded by customer name only. A customer's figures typed without its name are not refused.
  - E7: it does not show what the model does with an adversarial input. That is L5.
- **E3 and E4 recordings.** The DOE notice was typed as DOCX by hand, because the grants.gov server sends it as a generic binary type. The app's own fetcher would not read it. [README]
- **E5 gaps.** Three points could not be settled and are left out of gold: early adoption of the 2024 cost revision between 2024-06-21 and 2024-09-30, when NIH's five review criteria took effect, and what NSF 24-1 says on topics the supplements changed. [README]
- **Browser test coverage.** Three tests fail on the Next.js overlay, and 31 do not run behind them (the Gate 3D run: 754 passed, 3 failed, 1 skipped, 31 did not run, with no grant test failing). [Ledger, G3A-h, Gate 3D]
- **A brief can miss a change made in the last second before it is saved.** Changes made earlier in the build are caught. [Ledger, FR-e]
- **"Try again in a minute" can mean longer.** That happens when the re-check is waiting to retry after a failure. [Ledger, FR-g]
- **Shared test ports.** The default mock ports (4688, 4692, 4696) are shared by every worktree, so parallel lanes collide. Demo specs need `npm run demo:seed` after any `db reset`. [Ledger, Gate 3C]
- **A temporary copy of a rule.** `findingCauses` keeps a copy of an eligibility-engine rule. A sweep test fails if the two ever disagree. When a later phase changes the engine, export the rules and delete the copy. [Ledger, G3C-f]
- **Awards.** Award data cannot tell us why an award was made. USAspending shows only recipients and amounts. Award descriptions and abstracts are not stored. [Spec §9.4, §24]
- **Retrievable text.** Pages that return 403 to our reader (LIVE CHECKs 11 to 13) stay "reported", not verified. [Ledger]
