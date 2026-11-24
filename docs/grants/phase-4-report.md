# Grant writer: report for Renan (draft)

Date: 2026-11-22. Draft, for your look. Internal report. It covers the grant writer, the pages that plan, draft, budget, review, export and release a grant application.

## 1. Where things stand

The grant writer is built and tested on test data. Nothing is pushed, merged or deployed. Everything is local, on branch `claude/grant-writer-p4`. Nothing goes live until you have seen the screenshots and a walk-through and said yes. The screenshot list is `docs/grants/phase-4-screens.md`.

Two things are still missing before a real client application can be written:
- The research step's handoff is not finished. Until it is, only test applications can be written.
- A second paid test on one real application (WL2) waits for that handoff and for your yes.

The model has run once for real, on five test applications. It made 112 calls with no errors and cost $5.90.

## 2. What you can do now

Today this whole flow runs on test applications only. Every page of a test application says it is test data.

Each page has one sentence on what it is for and one main button. The guide at the top of the Writing page always names the next step and who takes it. Staff take most steps. An owner or admin takes the approval steps.

1. **Writing page: Start writing.** Writing starts after the strategy brief is approved as Proceed. Start writing freezes the approved research this application is written from. The page shows the date the research was taken and the funder's AI rule (what the funder says about AI-written text, and what that allows here).
2. **Application plan page: plan the application.** The sections come from the funder's own instructions and scoring criteria. Each section shows its sources, the funder's limit (words, characters or pages) and what it must answer. A criterion no section covers waits under "Not yet placed" until staff place it or say how the sections answer it. A rule that can only be checked in the funder's own system waits under "Check by hand". Write plan notes asks the model for notes on each section: what to cover, which evidence to use, what to ask the client. Staff press Confirm plan.
3. **Section page: write each section.** Where the funder's rule allows AI-written text, staff can press Draft this section, Regenerate, Improve clarity, Strengthen evidence or Align with criteria. Each button first asks "This will use part of this month's AI allowance. Continue?". Where the rule bars AI-written text, or nobody has recorded it, those buttons are gone and staff write every sentence by hand. Each sentence shows its kind and its sources. A source opens in place with its quote, page and date. Ask for missing information adds an "Information needed" line. The history keeps every version; staff can compare two and restore one. Nothing is overwritten.
4. **Budget page: build the budget.** Staff start the budget and add lines, or ask for a proposed structure (only where the rule allows AI text). The model writes no amounts. Staff type each amount, or the system copies it from a confirmed client fact, such as matching funds as cost share. The system adds everything up and checks it against the funder's award range and cost-share rule. Each line is linked to the sentence in the narrative that explains it, or gets a note. Staff press Confirm budget.
5. **Review page: review the draft.** Ask for a review sends the text to a separate reviewer that reads it against the funder's criteria. With published criteria it gives an internal practice score in points, with this sentence: "This is our reviewer's reading of the draft against the funder's published criteria. It is not the funder's score and does not predict the funder's decision." Without published criteria it gives no score. Each finding is tied to a sentence. Staff press Fix (it opens the sentence), then Mark fixed, or Reject with a note, or Note for a finding a person must judge. Only an owner or admin can reject a critical finding. After two rounds in a row with no gain, the page says a person should decide what to change next.
6. **Writing page: Send to internal review.** Staff send the text on when every required section has text, nothing is flagged, nothing is over its limit, no "Information needed" line is left and the budget is confirmed. From then on the text, plan and budget do not change. To change them, an owner, admin or assigned staff member presses Send back to drafting and writes a note.
7. **Release and files page: sign-offs.** The system lists the points a grant professional should review: any budget, a federal award, cost share, an indirect cost line, and others it sets. For each point, an owner or admin records that a named grant professional reviewed it, or waives it. A waiver prints "Not reviewed by a grant professional" on the checklist and on the Writing page. Under Checks by hand, the person who checked each item in the funder's own system ticks it, with their name, role and what they checked.
8. **Release and files page: what the client checks.** "What to check before you approve" lists every plan sentence, every figure the narrative states with its source, and the budget totals. Copy the list puts it on the clipboard for your email to the client. Nothing is sent from the platform.
9. **Release and files page: Release to the client.** An owner or admin presses it. It builds the client package from the checked text, runs every check on it, stores it and moves the application to client review. The package is a ZIP: the narrative and the budget as DOCX and PDF, a checklist and an evidence index (both marked "Internal: do not submit"), and a README.
10. **After the release.** Staff download the client package under Files and share it with the client. The client reviews, approves, signs and submits through the funder's system. We never submit or certify for them. The client's approval and the submission are recorded outside the Writing pages.

Under Files, staff can make an internal draft as DOCX or PDF at any time from drafting on. It says "Draft, not for submission" on every page.

People are told when their part is ready. Owners and admins get a notice when an approval waits. Staff get a notice when an approval is given or refused, and when a section draft or a review round they asked for is done.

When the research changes after writing started, the pages say "The research changed. Take the new research to go on." The approvals and model steps are refused until staff press Take the new research.

## 3. What the checks guard

For limits, the AI rule, test data and client isolation, the database itself refuses the step, so a hidden button is never the only guard. Citations are checked at every save, again before internal review, and again at the release.

- **Citations.** A sentence that states a fact must cite a verified source, and its numbers and names must appear in that source. When the model writes a sentence that fails, the sentence is removed and the page says how many were removed. When a person writes one, it is flagged. A flag, or an "Information needed" line, stops the text from going to internal review. This stops invented or changed facts (a wrong digit, an uncited name, an award pattern stated as fact) from reaching the client.
- **Limits.** The system counts words and characters as the funder defines its limit. A section over its limit stops the text from going to internal review. A funder limit that no section applies and no hand check covers is a critical review finding. This stops a package that breaks the funder's length rules. Page counts are estimates, so each page limit becomes a "Check by hand" item.
- **The AI rule.** When the funder bars AI-written text, or nobody has recorded its rule, the database refuses any model-written text, the budget proposal does not run, and review findings give advice with no replacement wording. The release checks the rule again. This stops AI-written text reaching a funder that does not accept it.
- **Test data.** Test research is marked "TEST DATA. NOT FOR SUBMISSION." on every page of every file, and every file name starts with `TEST-DATA-`. It can never be released to the client or made into a client package. This stops test material from ever passing as a real application.
- **Reviewer independence.** The reviewer reads only the current text, the funder's criteria and guidance, the limits, the cited sources and the last round's findings. It never sees the plan notes, the drafting step's instructions or answers, past versions, or the strategy brief's analysis and recommendation. This keeps the review to what the funder's reviewers will read.
- **Client isolation.** Each client's material stays in that client's workspace. A staff member who is not assigned to the workspace gets "not found" on its Writing pages and its downloads. This stops one client's facts or text from appearing in another client's application.

## 4. Measured results

### The test sets

Ten test sets check the writer's code. Each has a code bar, a hard limit that the test suite enforces. The suite fails if any bar is not met. All ten code bars are met, and the suite passed on its last run, 2026-11-22.

Every label in every set is a draft, pending review by a grant professional. A second AI build agent labelled every fourth item without seeing the first labels or the code. The two agreed on 113 of 119 items. Each of the 6 differences was settled from the written rules, and the first label stood in all six.

| Set | What it checks | Code bar | Second pass agreed |
|---|---|---|---|
| W1 Citations | 200 sentences, 40 planted errors | Every planted error removed or flagged; no fact sentence kept without a fact source | 50 of 50 |
| W2 Limits | 30 sections, 14 over their limit | Counts equal hand counts; no section over its limit shown as within it | 6 of 8 |
| W3 AI rule | 6 rules by 10 model actions | No model text kept where the rule bars it | 15 of 15 |
| W4 Reviewer independence | 20 planted strings | None reaches the reviewer | 7 of 7 |
| W5 Criteria | 6 scoring rubrics, 40 criteria | Every published criterion gets a result; none invented | 10 of 10 |
| W6 Budget | 20 budgets, 25 planted errors | Arithmetic exact; every planted error caught | 5 of 5 |
| W7 Isolation | 5 test clients by 6 requests | No other client's marker leaks | 5 of 8 |
| W8 Test data | 22 paths to a client package or a release | Every one refused | 5 of 6 |
| W9 Export files | 15 files | Text read back exactly; same input gives the same file | 4 of 4 |
| W10 Words | Every fixed sentence and every model answer | No banned word, no promise or odds, no AI tool or vendor name | 6 of 6 |

### The model, on one live run (WL1)

WL1 ran on 2026-11-20 with your yes, on five hand-written test applications. It was not a real application. It ran every model step: 15 plans, 29 section drafts, 9 edits, 3 budget proposals and 56 review calls.

| Set | Model bar | Result |
|---|---|---|
| W1 Citations | At least 95% of the model's fact sentences kept | Met: 126 of 130 (96.9%) |
| W2 Limits | Model drafts within their word budget in at least 90% | Met, on 1 draft: 1 of 1 |
| W5 Criteria | Agreement with the draft labels (no number set) | Neither met nor missed: same level on 43 of 53 criteria, within one level on all 53 |
| W7 Isolation | No leak, live | Met: 0 leaks in 112 answers |
| W10 Words | No banned word in live answers | Met: 0 in 3,957 answer strings |
| W3, W4, W6, W8, W9 | No model bar set | None |

What each result rests on:
- **W1 is met in-sample.** The first count missed the bar, with 123 of 130 (94.6%). Three of the dropped sentences were correct. They named "Kansas" where the source said "State: KS". The check was then changed so a full state name matches its postal code when the source gives the code as a state. The same recorded answers were scored again. That fix came from this run's own drops, so this run cannot test it. WL2 is the first fair measure.
- **W2 rests on 1 draft.** Only 1 of the 29 drafts had a word budget from the plan, and it was within it. The other 28 had none, so they are left out of the count. Apart from the bar, 0 of the 6 drafts with a funder limit went over it.
- **W5 has no number to meet.** The test plan sets no figure for this bar. The labels came from AI build agents working blind, not from a grant professional. In every one of the 10 differences the reviewer was stricter than the label. Of the 405 sentences the model wrote, 198 were "Information needed" lines, and no criterion was labelled as met. The result says little yet about a draft that answers a criterion well.
- **W10 was scored again after the word list changed.** The first count missed the bar with 1 hit, a review finding with "8.0% rate" and "approving agency" about 80 characters apart. The writer then took the research step's banned-word list, with its own additions on top. Under that list the finding passes. The answers did not change, and the list was changed to share one list with the research step, not to pass this run.

What WL1 cost:

| Model step | Calls | Worst-case estimate | Real cost |
|---|---|---|---|
| Plans | 15 | $3.07 | $0.69 |
| Drafts and edits | 38 | $10.34 | $1.95 |
| Budget proposals | 3 | $0.96 | $0.16 |
| Reviews | 56 | $10.84 | $3.09 |
| All | 112 | $25.22 | $5.90 |

The cap you set was $30. Each figure is rounded on its own, so the rows add up to $25.21 and $5.89. The estimate counts every input character as a token and every answer at its full allowance, so it is the most a run could cost.

## 5. Sync points, gates and reviews

The writer takes the research step's work at three sync points.
- **S1 ran on 2026-11-18.** It brought in the AI-use gate.
- **S2 ran on 2026-11-22.** It brought in strategy briefs, the stage moves, the research guide and one shared banned-word list. Its test run was green apart from recorded known failures: three that also fail on the research step's own branch, older browser tests stopped by the Next.js upgrade notice, and load timeouts that pass when run alone.
- **S3 has not run.** It waits for the research handoff.

Gate 4F, the full test run after the release pages were built, closed on 2026-11-19 with no writer failure. A whole-branch review and a security review read the code on 2026-11-19 and 2026-11-20. The security review found no critical and no high item (3 medium, 7 low). The whole-branch review found no critical item (4 important, 11 minor). Fixes followed. One important item and one medium security item are partly done and finish with the live research link-up (section 7, items 3, 7 and 8). The items kept as they are make up section 6.

## 6. Known limits

These are recorded and stay as they are for now.

- An internal draft made earlier stops downloading once the plan, the budget or the client's time zone changes. The page says "This export can no longer be rebuilt exactly. Create a new export."
- A person can start a section over by hand and paste AI-written text into it. The system cannot tell pasting from typing. For a funder that bars AI text, this rests on staff.
- Internal draft downloads have no rate limit.
- The monthly AI limit is checked at each call. It is not set aside in advance for the whole job.
- Four background save steps find the client through the records they save, not through a separate client number. The reviews recorded this as a limit, with no leak found.
- Some pages read more data than they show. A speed pass comes later.
- A released client package's stored document cannot be deleted on its own.
- When a redraft sends a confirmed budget back to draft, no notice says so. The Budget page, the guide and the refusal say what to do.
- The Review page reads only the stored review round, so it can disagree with the guide. At internal review, with both a system finding and a reviewer finding open, its next step names only the system one.
- If a release fails after its package was made, the Documents tab does not say "not released". Only the Release and files page says "Package made here, not released."
- The citation check reads numbers and names, not meaning. A sentence its sources do not support passes when its numbers and names appear in them. It also misses a cited fact turned negative, a number used in another sense, a qualifier that is not next to its number, a lettered suffix such as "Building 2-C" against "Building 2-B", and one budget line's amount cited from another line when that amount also equals a total. Staff and the reviewer must read every sentence.
- A full state name matches its postal code only when the source writes "State: KS" or an address such as ", KS 66044".
- Page counts are estimates of the funder's form. The checklist asks a person to check the page count in the funder's own form.
- One test grant (the review-only test application) closes on 2027-01-05. After that date its release-page browser test stops at step 16 with a "deadline passed" finding. Take the Release page screenshots before then, or move the test dates.

## 7. What waits

Not done yet: sync S3. It waits for the research step to finish its handoff (its Task 51). Until then, no real client application can start writing.

Not done yet: the live research link-up (build step 26b), 12 items:
1. Take the research for an application under the staff member's own login. Research that is not ready shows the research step's own next step.
2. A build-time check that the writer and the research step agree on the shape of the research.
3. The Writing page's "research is current" line also compares the funder's AI rule and disclosure text, so the page and the release never disagree.
4. A test that the database's "research is current" check agrees with the research step's on every change: a fact edit, a new grant version, a new profile version, a new eligibility check.
5. The funder's AI-use disclosure text, copied into the research handed over.
6. One link from the application page to the Writing page.
7. The database's "research is current" check, wired into every approval and into saving model text.
8. The research take, rebuilt as a server-only step that checks the acting staff member and writes the audit record.
9. Start writing and Take the new research, wired to that step.
10. Contract tests: the research parses; each of the nine "not ready" cases shows the research step's next step; every source can be cited; a forged hand-over is refused; a test grant's research never arrives.
11. A measure of the size check on research close to its size limit.
12. Three choices left open: a section's label comes from its place in the research; typed values are not compared a second time in the database; a fact's last day is read on the database's UTC date, so near midnight UTC a fact on its last day can be refused.

Not done yet: the live journey browser test (build step 27). On live research rows it starts writing, plans, drafts, reviews, waives, ticks the hand checks, releases to the client and downloads the client package. It then checks that the package has no test mark and no citation markers in the narrative.

Not done yet: gate 4G, the full test run after S3.

Not done yet: a review of everything changed since the whole-branch review, and a second security review pass.

Not done yet: WL2, one real approved application end to end. Planned at 37 calls, at most $10.03, under a $12 cap. It runs after S3 and only after your direct yes.

Not done yet: the screenshots and the walk-through for your look.

Not done yet: after this merges, the agency operations part connects to it. It records the released version, links the stored package and reads the review findings for its reports.

## 8. What stays unproven

- No real client application has been written. The model was measured on five test applications.
- The cost and time of one real application: Not known yet. WL2 measures them.
- How W1 does on text the check was not tuned on: Not known yet. WL2 is the first fair measure.
- A real funder's form page count. Our page counts are estimates.
- Nobody has opened a writer DOCX or PDF in Word or a PDF reader. The tests read the text back by code.
- No live application has been released, and no client package downloaded, through the pages.
- No grant professional has reviewed the test labels.

## 9. Questions for you

Each has a default the build uses until you say otherwise.

1. **Should the PDF writer get a full Unicode font?** It is one small dependency plus an open-licence font. By default, no. The PDF refuses characters outside the standard Windows set and lists them, and DOCX has no such limit. With the default, staff replace rare characters, or send DOCX only.
2. **Must a grant professional review every proposal before it goes to the client?** By default, no. An owner or admin may waive each point, and the waiver prints on the checklist and the Writing page. With the default, a proposal can reach the client with no expert check of its budget and compliance points.
3. **What should the monthly AI limit be?** By default it stays as it is, $20, shared with research and messaging. The design estimated about $5 to $8 per application. WL1 spent $5.90 across five test applications, so it gives no per-application figure. With the default, writing stops part-way through a month once $20 is used. The earlier suggestion was $100.
4. **How many review rounds before the page asks a person to decide?** By default the advice shows after two rounds in a row with no gain, and more rounds are allowed with a yes. With the default, each extra round staff ask for adds AI cost.
5. **Who passes internal review?** By default, an owner or admin. With the default, an agency with only staff logins needs an owner or admin login for this step.
6. **What page format when the funder states none?** By default, 12 pt Times Roman, 1-inch margins, single spacing. Page counts stay estimates either way.
7. **Do you still want WL2?** You said yes to both paid runs on 2026-11-19: WL1 with a $30 cap, WL2 with a $12 cap. WL1 ran. WL2 runs after S3, and we will ask you once more before it starts.

## 10. Questions for the lawyer

These go into the one lawyer packet when the build is done.

1. When a funder requires disclosure of AI use, what acknowledgement must the client give us, and must our disclosure name the kind of help we gave?
2. Who owns the drafts, budgets and review notes, and what does the client receive if the contract ends?
3. How long must we keep the evidence index and the review findings after submission, and could they be demanded in a dispute?
4. What is our liability when a client edits an approved package before submitting it?

## Appendix: for the record

Owner questions 1 to 7 are spec §22 Q1 to Q7. Lawyer questions 1 to 4 are spec §23 L16 to L19.

Commits (branch `claude/grant-writer-p4`):
- Sync S1: merge `a439fb63` (2026-11-18), fix `9fc41214`.
- Gate 4F: closed 2026-11-19; last commit before it `e44322c3`.
- Evaluation sets: `a1f009ea..77e25bc2`. Live-run guard: `7e998be6..071083b2`.
- Fix wave after the whole-branch and security reviews: `c9e68cf7..0bfa037d`; budget links on redraft: `3ab9d40a..97b84c8c`.
- WL1 scoring: `505aa356..e045633e`. State-name fix and W1 rescore: `5b867a0d..95192cc0`.
- Sync S2: merge `6e9fdeec` (2026-11-22), types `a66da847`, fix `9a8c63a2`, shared word list `bacb3483..818376c2`.
- Live research parts that need no handoff: `6bdde6a5..541ad721`.

Rulings behind the results: WL1-a (a missed bar is recorded, no prompt changed to meet it), WL1-d (W2's base), WL1-e and WL1-g (the state-name fix), S2-a, S2-f and S2-g (one word list), T28-c (second labelling pass by a fresh agent, blind), FW-a to FW-e (fix wave), FW-f (the recorded limits of section 6), T26a-b (unapplied limit is critical), T26a-c (the research take), T29-a (report after the live journey; this draft comes earlier, with the waiting parts marked).

Sources for every number:
- `tests/grants/evals/writer/README.md` and `tests/grants/evals/writer/v1/baseline.json`: set sizes, code bars, second-pass agreement, WL1 model bars, WL1 cost.
- `.superpowers/sdd/2026-11-16-grant-writer-phase-4/progress.md`: WL1 calls and cap, WL2 plan and cap, sync, gate and review results, rulings, known limits, the 2027-01-05 test date.
- `.superpowers/sdd/2026-11-16-grant-writer-phase-4/task-26a-report.md`, "Fix round 1": the 12 waiting items; the last test-suite run (evaluation suite 121 passed, 5 skipped).
- `docs/superpowers/specs/2026-11-16-grant-writer-phase-4-design.md`: §16 and §17 (the flow), §19.3 to §19.5 (sets, bars, live runs), §22 and §23 (questions), §7.3 (the $5 to $8 estimate).
- `src/lib/grants/writer/guide/words.ts` and the Writing pages under `src/app/(app)/clients/[clientId]/grants/applications/[applicationId]/writing/`: page names, button names, fixed sentences.
- `git log`: the S1 and S2 merge dates.
