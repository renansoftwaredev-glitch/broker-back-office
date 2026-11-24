# Grant writer: screenshot list for Renan's look

Date: 2026-11-22. Draft. This lists the screens to capture for your look at the grant writer, the state each should show, where that state comes from, and what each screenshot should prove. No screenshot was taken for this list.

## The pages

Every page sits under one application. `[clientId]`, `[applicationId]` and `[sectionId]` are the record numbers.

| Page name on screen | Address |
|---|---|
| Writing | `/clients/[clientId]/grants/applications/[applicationId]/writing` |
| Application plan | `/clients/[clientId]/grants/applications/[applicationId]/writing/plan` |
| Section (titled with the section's name) | `/clients/[clientId]/grants/applications/[applicationId]/writing/sections/[sectionId]` |
| Budget | `/clients/[clientId]/grants/applications/[applicationId]/writing/budget` |
| Review | `/clients/[clientId]/grants/applications/[applicationId]/writing/review` |
| Release and files | `/clients/[clientId]/grants/applications/[applicationId]/writing/approve` |

Files download from `/api/grants/exports/[exportId]`. That address is a download, not a page.

## How the states are made

- **A browser test.** Most states come from one of the writer's browser tests in `tests/e2e/grants/`. Each test saves its screenshots to `.superpowers/sdd/2026-11-16-grant-writer-phase-4/screens/` as `<name>.png` at desktop width and `<name>-phone.png` at phone width. The Source column gives the test file and the screenshot name. A full browser run needs the shared test lock. That folder already holds captures from earlier runs. Take each one again on the final code before your look.
- **By hand on the demo.** `npm run demo:seed`, then `npm run seed:grant-writer`, writes the five test applications into the demo's funding client. They have no AI rule recorded, so every section is written by hand. Running `npm run seed:grant-writer` a second time gives each application new research, which makes the "research changed" state.
- **The five test applications** (hand-written test data, marked as such on every page): `nsf-rubric-full` (published scoring criteria, AI help allowed when the test records that rule), `nih-review-only` (AI-written text barred), `state-no-rubric` (no published criteria), `cost-share-indirect` (cost share and an indirect cost cap), `no-parts` (the funder names no part).
- **Date limit.** The `nih-review-only` test grant closes on 2027-01-05. Take the screenshots from `writer-approve.spec.ts` before then, or that test stops at step 16 with a "deadline passed" finding.

## The screenshots

Rows marked "Not done yet" cannot be captured until the live research link-up and the live journey test are built.

| # | Page | State to capture | Source | What it should prove |
|---|---|---|---|---|
| 1 | Writing | Before writing starts | `writer-approve.spec.ts`, `nih-review-only`; shot `writing-guide-start` | The guide shows one current step, "Step 12. Start writing", with who acts and why. The test-data note sits at the top, and step 19 already says test data cannot be released. |
| 2 | Writing | Plan confirmed | `writer-plan.spec.ts`, `nsf-rubric-full`; shot `writing-confirmed` | The plan reads "Confirmed on" with the date and who confirmed it, and the next step is "Write each section." |
| 3 | Writing | Step 14 for a funder that bars AI text | `writer-approve.spec.ts`, `nih-review-only`; shot `writing-guide-sections` | The guide says "This funder's rule does not allow AI-written text. Write each section yourself; the plan shows what to cover." |
| 4 | Writing | Blocked: a section with an open "Information needed" line | `writer-editor.spec.ts`, `nsf-rubric-full`; shot `writing-sections` | Project Description shows the Flagged chip, and the page names the way past: "Next step: Fill in the information needed in Project Description." |
| 5 | Writing | Over the limit | By hand on the demo: `nsf-rubric-full`, write more than 4,600 characters in Project Summary and save. No test captures this state. | Project Summary shows the red "Over limit" chip, and the next step reads "Shorten Project Summary to the funder's limit." Nothing can go to internal review. |
| 6 | Writing | Research changed | By hand on the demo: after Start writing, run `npm run seed:grant-writer` again | The page says "The research changed. Take the new research to go on.", and Take the new research is the way on. |
| 7 | Writing | At internal review | `writer-approve.spec.ts`, `nih-review-only`; shot `writing-guide-internal-review` | The stage reads Internal review. Step 17 names "An owner or admin, recording a grant professional's review or a waiver". Send back to drafting sits closed under the steps. |
| 8 | Writing | A critical finding stops step 16 | `writer-approve.spec.ts`, `nih-review-only` (the test closes the grant); shot `writing-guide-code-critical` | The step shows the finding ("The grant is closed ..."), its advice, and "Ask for a new review, or have an owner or admin reject the finding with a note.", with Open the review. |
| 9 | Writing | Step 19 on test data | `writer-approve.spec.ts`, `nih-review-only`; shot `writing-guide-release` | Step 19 shows "Test data cannot be released to the client or exported as a client package." with no button. The sign-offs read "Not reviewed by a grant professional: Olive Owner waived the review". |
| 10 | Application plan | Plan built from the funder's documents | `writer-plan.spec.ts`, `nsf-rubric-full`; shot `writing-plan` | Each section shows its sources and limit (2,500 words, 4,600 characters). A source opens with the funder's quote, page and retrieval date. Commercial Impact is answered across sections under "Not yet placed". Plan notes are in place. |
| 11 | Application plan | The funder names no part | `writer-plan.spec.ts`, `no-parts`; shot `writing-plan-empty` | The page shows "The funder's documents we read list no application questions or criteria. Add them on the Funder research page before planning." There is no Confirm plan and no Write plan notes. |
| 12 | Section | The ask before a paid step | `writer-editor.spec.ts`, `nsf-rubric-full` (dialog "Draft Project Description?"); no screenshot taken there | The dialog says "This will use part of this month's AI allowance. Continue?" before any model call. |
| 13 | Section | A model draft | `writer-editor.spec.ts`, `nsf-rubric-full`; shot `writing-section-draft` | The page says "2 sentences were removed because they could not be traced to a source." A source opens in place with the client's own words and the date they were confirmed. |
| 14 | Section | A flagged sentence | `writer-editor.spec.ts`, `nsf-rubric-full`; shot `writing-section-flagged` | A hand edit that adds "300 small farms" is saved and flagged "Number not in its sources" beside its sentence. |
| 15 | Section | History and compare | `writer-editor.spec.ts`, `nsf-rubric-full`; shot `writing-section-history` | Every version is kept. "Restored from version 1" shows, and the comparison marks the changed sentence. |
| 16 | Section | Research changed | `writer-editor.spec.ts`, `nsf-rubric-full` (the test seeds new research); no screenshot taken there | The page says "The research changed. Take the new research to go on." with the Take the new research button. |
| 17 | Section | A funder that bars AI text | `writer-editor.spec.ts`, `nih-review-only`; shot `writing-section-review-only` | There is no Draft this section, Improve clarity or other model button. The page says "Write this section by hand. This funder's rule does not allow AI-written text." The plan notes sit beside an empty editor. |
| 18 | Section | Over the limit | By hand on the demo, as in row 5 | The count reads against the limit, with "Over the funder's limit by N characters." in red. |
| 19 | Section | Another workspace's staff member | `writer-editor.spec.ts` (staff member S2, assigned to `nih-review-only` only, opens an `nsf-rubric-full` section); no screenshot taken there | The house "not found" page. One client's work does not open for staff of another workspace. |
| 20 | Budget | No lines yet | `writer-budget.spec.ts`, `cost-share-indirect`; shot `writing-budget-empty` | "No budget lines yet." with "Add a line, or ask for a proposed structure." |
| 21 | Budget | A proposed structure | `writer-budget.spec.ts`, `cost-share-indirect`; shot `writing-budget-proposed` | Lines read "For the client to provide". The matching funds arrive as $135,000.00 of cost share. One line reads "Not explained in the narrative". The next step names the lines that still need amounts. |
| 22 | Budget | Over the award range | `writer-budget.spec.ts`, `cost-share-indirect` (total $602,000.00); no screenshot taken there | Confirm budget is refused with "The budget total is outside the award range the funder states.", and Checks says the total is outside the award range. |
| 23 | Budget | Confirmed | `writer-budget.spec.ts`, `cost-share-indirect`; shot `writing-budget-confirmed` | The budget reads Confirmed, and the next step says the budget is confirmed. |
| 24 | Review | Not reviewed yet | `writer-review.spec.ts`, `nsf-rubric-full`; shot `writing-review-empty` | "Not reviewed yet." with "Next step: Ask for a review of the current text." |
| 25 | Review | A round with a critical finding | `writer-review.spec.ts`, `nsf-rubric-full`; shot `writing-review-round` | The practice score sentence word for word, in points and with no percent. Each criterion shows its result. A critical finding is open, and the next step reads "Resolve the critical findings". "Use this wording" shows on the major finding. |
| 26 | Review | Staff try to reject a critical finding | `writer-review.spec.ts`, `nsf-rubric-full`; no screenshot taken there | The refusal "Only an owner or admin can do this." under the finding. |
| 27 | Review | Findings resolved | `writer-review.spec.ts`, `nsf-rubric-full`; shot `writing-review-resolved` | The major finding reads Rejected with its note. The minor one reads Fixed after its sentence was changed. |
| 28 | Review | No published criteria | `writer-review.spec.ts`, `state-no-rubric`; shot `writing-review-no-rubric` | No score. The page says "This funder publishes no scoring criteria in the documents we read. The review checks each section against the funder's instructions, and gives no score." There is no "Use this wording". |
| 29 | Review | Rounds with no gain | `writer-review.spec.ts`, `state-no-rubric`; shot `writing-review-no-gain` | After three rounds the page says "Two review rounds brought no gain. A person should decide what to change next." The ask before another round says it too. |
| 30 | Review | A critical system finding at internal review | `writer-approve.spec.ts`, `nih-review-only`; shot `writing-review-code-critical` | "Next step: Ask for a new review, or have an owner or admin reject the finding with a note." There is no Send back to drafting for a finding no text change can fix. |
| 31 | Release and files | Grant professional review | `writer-approve.spec.ts`, `nih-review-only`; shot `writing-release-points` | Each point has a checkbox and Record the review is the main button, for an owner or admin. |
| 32 | Release and files | Blocked: research changed | `writer-approve.spec.ts`, `nih-review-only`; no screenshot taken there | A note says "The research changed. Take the new research to go on." with Send back to drafting as the way on. The record form is hidden, and the points read "Not covered yet". |
| 33 | Release and files | Test data at the release | `writer-approve.spec.ts`, `nih-review-only`; shot `writing-release-test-data` | "Test data cannot be released to the client or exported as a client package." sits where Release to the client would be, with no button. "What to check before you approve" lists what the application says the client will do, and Copy the list copies text that starts "TEST DATA. NOT FOR SUBMISSION." |
| 34 | Release and files | Characters the PDF cannot show | `writer-approve.spec.ts`, `nih-review-only`; shot `writing-release-characters` | "The PDF cannot show some characters in this text. Replace them, or export DOCX only." with "→ (U+2192)" listed. The text changed, so the points read "Not covered yet" again. |
| 35 | Release and files | Research that cannot be read | `writer-approve.spec.ts`, `nih-review-only`; no screenshot taken there | The note says "The research for this application is not ready for writing.", with the Strategy page one click away. |
| 36 | Release and files | No files yet | `writer-export.spec.ts`, `nsf-rubric-full`; shot `writing-files-empty` | "No files yet." and the test-data note. |
| 37 | Release and files | An internal draft made | `writer-export.spec.ts`, `nsf-rubric-full`; shot `writing-files-draft` | "The draft file is made." The list "To fix before the client package" names the empty Project Summary. The Draft, PDF row is marked Test data. |
| 38 | The downloaded draft PDF | Page 1, opened in a PDF reader | `writer-export.spec.ts` downloads `TEST-DATA-Advanced-Sensing-Small-Business-Research-Phase-I-draft.pdf` | Page 1 carries "Draft, not for submission" and "TEST DATA. NOT FOR SUBMISSION.". This is also the first time a person opens one of these files in a reader. |
| 39 | Release and files | Released to the client, with the client package under Files | Not done yet: it needs live research and the live journey test. Today the journey test writes this state straight into the database for test data only. | "Released to the client on" the date "by" the owner, and the next step: download the client package and share it with the client. The package row reads "Stored for the client", and the ZIP opens with no test mark. |
