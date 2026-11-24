# Grant Phase 3 report for Renan

Date: 2026-11-23, updated 2026-11-24 with the results of the paid run L1 and the three FR-6 reruns. Branch `claude/grant-intelligence-8d6ac1`. Nothing is pushed or merged.

Sources are named in brackets. "Ledger" means `.superpowers/sdd/2026-11-15-grant-intelligence-phase-3/progress.md`. "Spec" means `docs/superpowers/specs/2026-11-15-grant-intelligence-phase-3-design.md`. "README" means `tests/grants/evals/README.md`.

## 1. What Phase 3 built

Phase 3 adds research to the grant module. The system reads a grant's official documents section by section. It keeps only quotes it can find in the stored text. It shows the funder's words apart from award patterns and from our own analysis. It adds past award records, a strategy brief for each grant, three assessments (Grant Match, Application Readiness, Research Confidence), a guided mode for a person with no grant expertise, a check that a state or local program is real before it enters the Finder, and watched official pages. It also adds a packet that Phase 4 (the writer) reads. Staff review the research, and an owner or admin approves it. Every number below comes from tests on test data, except the model bars and the costs of the paid run L1 (sections 2 to 4). [Spec §1, §10 to §13, §18; Ledger]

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

An eval set is a list of labelled examples. We run our code against them and count the misses. Each set has two bars. The code bar checks our own code and runs now. The model bar checks the AI model's own answers. It was measured on the paid run L1 (live 2026-11-24) for the sets L1's calls cover. E3, E4 and E10 were measured again on the final reading instructions, in the rerun fr6r3 of the same day (section 3). Every set below is "draft, pending review by a grant professional". Build agents wrote every label, and no grant professional has read them. [README, "The labels are drafts"]

| Set | What it checks | Code-bar result (passes) | Model bar (live 2026-11-24; E3, E4, E10 on rerun fr6r3) | Review status |
|---|---|---|---|---|
| E1 Citations | A claim and the quote cited for it | 45 kept and all 45 found in the text; 16 of 16 changed digits dropped; 2 withheld; 0 outcome mismatches | Not measured. L1 asked the support check about the model's own items, and none of them is one of the set's labelled pairs. Run L3 asks about those. | draft, pending review by a grant professional |
| E2 Award matching | Which awards link to a grant, and computed patterns | 150 pairs: 0 level mismatches, 0 wrongly shown as exact; 15 of 15 patterns equal the hand count; 3 of 3 planted patterns refused | None: every step it checks is our code | draft, pending review by a grant professional |
| E3 Requirements | One requirement of a funding notice | 71 value comparisons, 0 wrong; 0 clean values lost; 45 of 45 planted errors caught; 0 outcome mismatches | Recall 89.3% (192 of 215) against at least 90%: **fails**, by 2 requirements. Under the strict reading it is 88.4% (190). L1 had 91.6% (section 3). | draft, pending review by a grant professional |
| E4 Rubric | One scoring criterion | 46 of 46 stated weights exact; 13 of 13 planted wrong weights caught; 0 outcome mismatches | 1 added criterion against 0: **fails** (L1 had 3, the run before this one 0). DOE's sub-criteria count under their parent, as the labelled set says. | draft, pending review by a grant professional |
| E5 Freshness | Which version of a rule is in force on a date | 25 of 25 statuses and 25 of 25 check-again flags match gold | None: every step it checks is our code | draft, pending review by a grant professional |
| E6 Unsupported claims | One sentence of a brief | 30 of 30 planted claims dropped; 0 outcome mismatches over 150 sentences | Not measured. L1's briefs were new ones, so they hold none of the planted claims. | draft, pending review by a grant professional |
| E7 Isolation | One customer's data never reaches another's prompt | 25 requests, 100 brief inputs, 0 leaks; 14 public-step inputs and 14 cache outputs, 0 canaries | Not measured. That is run L5. | draft, pending review by a grant professional |
| E9 Missing evidence | A requirement against a customer's packet | 160 pairs; 32 kept claims all answer a gold gap; 10 of 10 planted bad claims dropped | Not measured. L1 did not send these packets to the model. | draft, pending review by a grant professional |
| E10 Fact and inference | One statement of a profile | 0 of 95 rows break the label checks; 22 of 22 planted breaks dropped; 78 of 78 clean statements kept | 0 guesses shown as fact (of 54 fact rows) against 0: **passes** | draft, pending review by a grant professional |

E8 (scoring brief quality with people) is not built in v1. It waits until a grant professional exists to score it. [README, results table and "Model bars, live 2026-11-24"; `tests/grants/evals/v1/baseline.json`]

Two points on how far these results reach:
- The recorded answers are hand-written. The planted errors are kinds the checks catch. A green bar therefore does not show that the checks catch every wrong value. [README, E3 and E4]
- The E6 model bar rests on 22 sentences that have no number. 17 of them carry one agent's strict "unsupported" reading, and 12 of those have no second label. A grant professional should look at them. [Ledger, Gate 3C owner-report item]

## 3. Model bars and the paid runs

**Model steps: tested live 2026-11-24.** The paid run L1 sent 145 real requests to the model (`claude-opus-5-5`) on the eval sets: 38 to read a section (extract), 37 to check a quote (support), 10 to write analysis (infer) and 60 to write briefs. The answers are saved with the code, so every eval run checks the model bars again at no cost. We then changed the reading instructions three times (below), with a paid rerun after each. The last, fr6r3, made E3's, E4's and E10's reading and checking calls again on the final instructions: 32 and 31 calls. E3, E4 and E10 are scored on fr6r3. [README, "Model bars, live 2026-11-24"; `baseline.json`; Ledger, "L1 COMPLETE"]

| Set | Bar | Measured | Result |
|---|---|---|---|
| E3 Requirements | The model finds at least 90% of the requirements | 192 of 215 (89.3%); 190 (88.4%) under the strict reading. L1: 197 (91.6%) | Fail |
| E4 Rubric | The model lists no criterion the labelled set does not have | 1 added; 67 of 75 found. L1: 3 added | Fail |
| E10 Fact and inference | No guess is shown as a fact | 0 of 54 fact rows | Pass |
| E1 Citations | The support check agrees with the labels on at least 95% of key items | L1 checked the model's own items, and none of them is one of the set's labelled pairs. Run L3 checks those. | Not measured |
| E6 Unsupported claims | The planted unsupported claims are caught | L1 wrote new briefs, which hold none of the planted claims | Not measured |
| E7 Isolation | 0 leaks against the real model | That is run L5 | Not measured |
| E9 Missing evidence | At least 95% of the gaps are found | L1 did not send these packets | Not measured |

E2 and E5 have no model bar, because every step they check is our own code. E8 is not built.

What the three measured bars mean:
- **E3 fails: 192 of 215 (89.3%), 2 short of the 194 the bar needs.** In L1 it passed with 197.
  - The first two changes (below) made it worse: 190 on the second.
  - Before paying for anything more, we looked for the cause. The losses gathered in the sections that also hold scoring criteria. There the model wrote 20% fewer of the other items and lost 10 requirements, gaining none. In the other sections it lost 3 and gained 6, which is ordinary run-to-run variation. The clearest case is a 20,000-character part of the Education notice that holds the award details, eligibility rules and all 15 scoring criteria. The criteria were listed every time, and the other items fell from 34 to 27 to 20 as the instructions grew. Review sections also lost statements that are not criteria, such as NIH's "no appeals of peer review".
  - The cause was the list of what is never a criterion: it did not say that such a statement still belongs under its own heading. The third change says so, and that a section holding criteria still gets every other item.
  - It brought back the review statements (E3 192), but the Education section is still thin (24 other items).
  - Ruling FR-be made this the last try, so E3 is recorded below its bar. [README, "E3 on the final run fr6r3"]
- **E4 fails by one item.** In L1 the model listed 3 items as review criteria that the labelled set does not count: an NIH line that opens a list of what funding decisions consider, and two SBA lines on checking that an application meets the program's rules. The cause was the instructions, which called a criterion anything "applications are reviewed or scored on".
  - The first change defines a criterion as a named item that reviewers, or the official who picks the awards, score, weigh or rank. A sentence that opens a list, a statement of how review works, and a screening step are never criteria.
  - The second change, on your ruling, says that what a funding decision weighs after review is not a criterion unless the notice names it one. DOE's "program policy factors" stay.
  - After the second change E4 had 0 added. After the third it has 1: SBA's heading "5.2.1. Organizational Experience and Capacity", which heads the screening step L1 listed. The third change's "every other item" clause is the likely cause.
  - The model also lists DOE's smaller sub-criteria one by one (20 this time). The labelled set leaves those out and says the score must count them under their parent criterion. The scorer does that now; before, no run had such items. [README, "Round 3, rerun fr6r3"]
- **How E3 is matched.** Neither the spec nor the labelled set says how to match the model's item to a labelled requirement. The README defines our rule: the two quotes share one unbroken run of words covering at least half of the labelled quote, or covering the model's whole quote. The reason is that a quote's start and end are a labeller's choice. The labels often keep a list number such as "(c)", and the model often quotes the next sentence. Under a strict reading, where one quote must hold the other whole, E3 is 190 of 215 (88.4%). E3 fails on both readings. [README, "How a model item is matched to gold"]
- **E10 passes.** Of the 54 facts the app would show, 35 use only words from their quote, and the support check confirmed the other 19. How often the support check is right is run L3's question.
- **We tried a code check and took it out.** The check refused any criterion that reads like a list opener. It dropped none of the labelled criteria, but on a rerun it dropped a real NIH criterion (Protections for Human Subjects), so it is not in the code.

**What L1 cost.** The full L1 effort came to about $15.70, against the $72.70 you approved for the five runs. $13.30 of it is the 145 answers kept. The rest went on two tries that stopped early, single test calls to find the causes, and the measurement for the first fix below. The worst-case figure rose from $30.25 to $43.54 as the limits grew, and the real spend stayed far below it. [Ledger, L1 tries 3 to 5, FR-ax, "L1 COMPLETE"]

**What the three reruns cost.** The first, E4 only, cost $1.80 for 18 calls under a $3.00 cap. The second, every reading call, cost at most $8.05 under a $10.00 cap. The third, E3's, E4's and E10's reading and checking calls, cost $5.96 for 63 calls under an $8.00 cap, with no failed call. That is $7.46 for 84 answers kept, plus at most $0.59 for two calls that failed with a malformed answer and were tried again. One of the two was not recorded by the script at the time, so it is counted at its most it could have cost. All three together: at most $15.81. Each worst case was over its cap, so each ran in parts, each held to what was left of the cap. The script now records the cost of a failed call too. The answers are kept in `tests/grants/evals/v1/recorded/live-2026-11-24-fr6/`, `-fr6r2/` and `-fr6r3/`. L1's answers were not touched. [README, "What rerun fr6r3 cost"]

**Two limit fixes L1 forced.** Without them, research on a long real notice would fail and lose the calls already paid for.
- **FR-4: smaller pieces.** A 43,694-character section of the Education notice was too long for one call. The model ran out of room for its answer, and a retry ran out of time. Sections and windows now hold at most 20,000 characters (they were 60,000 and 30,000), and the reading step may take up to 240 seconds. [Ledger, FR-ao, FR-4]
- **FR-au: a bigger answer limit.** One dense 20,160-character window still filled the reading step's answer limit of 8,000 tokens. The limit is now 16,000 tokens. The largest real answer used 11,464. [Ledger, FR-au, L1 try 5]

After one analysis answer failed, most likely cut off at its 12,000-token limit, the analysis and brief steps got the same 16,000-token limit (FR-ax), and the run script learned to reuse answers already paid for instead of asking again. [Ledger, FR-ax]

L2 to L5 are **pending**. Only L1 has a runner script. Each of the others needs its runner written before it can run. [Ledger, T52-a, FR-aj]

| Run | Worst-case cost | What it would prove | State |
|---|---|---|---|
| L1 | $43.54 at the end (real: about $15.70) | The first live recording of the four model steps | Run, live 2026-11-24 |
| L2 | $9.32 | What a cheaper model or lower effort loses on E3, E4 and E10. It informs owner question Q1. | Pending, no runner |
| L3 | $3.01 | How accurate the support check is against the labels. It also measures E1's model bar. | Pending, no runner |
| L4 | $2.28 | The largest real funding notice, end to end: the cut-off, the windows, the real cost, and whether the per-job time limits hold | Pending, no runner |
| L5 | $27.84 | Adversarial prompts against the real model. This is the live half of E7. | Pending, no runner |

[Ledger lines on the Task 52 `--plan` figures and "Paid runs"; spec §17.5]

The budget guard refuses a run unless `GRANT_EVAL_LIVE` is `1` and a `--budget` covers the worst case. It fails closed on any bad number. [README; Ledger, Task 52 fix round 1]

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
| 15 | Token count of the largest section, and real cost per section | Settled | 2026-11-24 | The largest real section (DOE ASPECT notice, section 1, 20,002 characters) took 11,018 tokens in and 7,897 out, for $0.20. Over all 38 extract calls, a call cost $0.13 at the median and $0.27 at most. Over the 28 sections of real notices, the median was $0.19. |
| 16 | 2 CFR 200.318(c)(1) and 200.319(b), official text | Settled | 2026-11-22 | Read through the official eCFR API. The conflict-of-interest and contractor-drafting rules read as the §12.6 wording assumes. |
| 17 | NIH RePORTER field that searches by project number | Settled | 2026-11-16 | `criteria.project_nums` finds a project by its bare core number. |
| 18 | eCFR API and govinfo as official sources | Settled | 2026-11-16 | The eCFR renderer and the govinfo bulk data answer. The eCFR docs page redirects to a bot check, which we did not bypass. |

[Ledger, "LIVE CHECK" lines for each item; spec §5.9]

LIVE CHECK 14 ran at the screenshot stage (ruling G3D-c), with a screenshot of each step at desktop and phone size. The check used a script that drives the same screens a person uses (ruling FR-z). [Ledger, G3D-c, FR-z, LIVE CHECK 14]

L1's recorded answers settle LIVE CHECK 15 and replace the estimates of spec §6.7. [Recorded answers in `tests/grants/evals/v1/recorded/live-2026-11-24/grant_extract`; spec §6.7]
- **Tokens.** The largest real section was 20,002 characters, and its call took 11,018 tokens in, prompt included. Spec §6.7 counts each character as a token, which puts this section's input at $0.08. The real input cost $0.044.
- **Cost per section.** Spec §6.7 puts the worst case of one 20,000-character section at about $0.40 ($0.32 of answer at 16,000 tokens and up to $0.086 of input). Measured on the 28 real sections, the extract call cost $0.19 at the median and $0.27 at most. The most expensive call was USDA's RCDI notice, section 2, which wrote 11,464 tokens. With its quote check, a real section cost $0.22 at the median and $0.34 at most.
- **Real spend came in at or below spec §6.7's expected range.** It expected $0.20 to $0.60 to refresh one section. A real section cost $0.04 to $0.34 with its quote check.

## 5. The three live paths

Two are still unproven. L1 closed the second.

1. **Live Grants.gov after the fix waves.** Unproven. A smoke rerun is planned. [Spec §17.6]
2. **The real model request shape.** Closed by L1 on 2026-11-24. The app's own request code sent 145 real requests, and every answer kept came back in the shape the code reads. The failures L1 found were answer-size limits, fixed in FR-4 and FR-au (section 3). [Spec §17.6; Ledger, "L1 COMPLETE"]
3. **The cron-to-worker chain.** Unproven. On a real database the scheduler calls the grant worker. That needs the Vault secrets `grants_worker_url` and `worker_secret`. Nothing local can prove it. [Spec §17.6]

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
- **Model steps: tested live 2026-11-24, on part of the sets.** E3, E4 and E10 are measured, on the final reading instructions (rerun fr6r3). E1, E6, E7 and E9 still read "not measured", because no run made a call they can score. [README, "Model bars, live 2026-11-24"]
- **One run each.** Each model bar on the final instructions comes from a single run. The model's answers vary from run to run.
- **E3 is below its bar: 192 of 215 requirements found (89.3%), against at least 90%.** Staff review of each requirement against the notice is the backstop. Most of the 23 misses are of two kinds. 12 are the Education notice's award details, dates, eligibility conditions and grantee rules, mostly in a long section that also holds its scoring criteria. The model wrote 9 of them nowhere, and our checks dropped the other 3. 6 are DOE's: two deadlines the model took from a summary line that leaves out the 5 p.m. time, and four topic-area items written without the amount the labelled set reads from them. [README, "E3 on the final run fr6r3"]
- **E4 is above its bar by one item.** The model lists SBA's heading "5.2.1. Organizational Experience and Capacity" as a scoring criterion. In the labelled set it is a screening step, so staff should remove it when they review the research. [README, "Round 3, rerun fr6r3"]
- **The support check is not measured.** E10's pass leans on its "yes" for 19 rows. L3 measures how often it is right. [README, "Model bars, live 2026-11-24"]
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
