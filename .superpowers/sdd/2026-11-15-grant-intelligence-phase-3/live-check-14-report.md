# LIVE CHECK 14 report: PASS (all six steps), 1 finding

## Program
TechCred, funder "State of Ohio", state OH, kind State program.
Official URL: https://development.ohio.gov/business/workforce-development/tech-cred/apply
Page text came from live-check-14-page.md (read by the controller). The site was not fetched again. The round closed 2026-10-30, so it was entered as Closed.

## Pasted sentences (exact)
- Program Overview, period (the status sentence): "The next application period will open at 9:00 a.m. on October 1, 2026, and close at 3:00 p.m. on October 30, 2026."
- Program Overview, what it pays for: "Ohio’s TechCred Program empowers employers to upskill their current and future workforce for today’s technology-driven economy by providing direct financial assistance for training."
- Employer Eligibility, who may apply, first clause only (27 words): "Ohio employers registered with the secretary of state and with a physical, non-residential business location in Ohio that employs Ohio resident W-2 employees are eligible to apply"
- Dates: opens 2026-10-01, closes 2026-10-30 (from the period sentence). Largest award 1000 and How it pays = reimbursement (Award Amounts section: "up to $1,000 per person, per credential; $30,000 per application"). Expense type ticked: Training. Not entered: the $30,000 per application cap and the training timeline, which the form has no field for.

## Steps (screens in .superpowers/sdd/2026-11-15-grant-intelligence-phase-3/screens/, files live-check-14-<step>.png and -phone.png)
1. Add lead: PASS. Status line "Added TechCred to Programs to verify..."; lead listed; DB status "new". Screen: 1-add-lead.
2. Official page: PASS. Verification screen opens for TechCred; "Official page (https)" holds the URL. Screen: 2-official-page.
3. Paste sentences: PASS. Closed ticked, period sentence and who-may-apply clause pasted; Save landed in the queue with "Saved the check of TechCred..."; DB: status_set closed, review pending. Screen: 3-paste-sentences.
4. Admin approves on Review: PASS. Item shows "Staff's check: Closed", the quoted period and who-may-apply words; "Approved TechCred". Screen: 4-review-approve.
5. Finder: PASS. The default Finder view already lists it (no filter or toggle used). Row: TechCred, State of Ohio, status "Closed", "Closes Oct 30, 2026 (date given by staff); time not stated", "Up to $1,000", "last verified Nov 23, 2026". Screen: 5-finder.
6. Coverage: PASS. Ohio table (agency coverage states set to OH for the run, reset after), State program row shows 1 closed, 0 open, 0 known, 0 leads, "Not covered. No official source is registered for this state and kind of program.", Level 0. Screen: 6-coverage.
No model call was made (the stand-in counted 0 requests).

## Run
Command: `$env:ANTHROPIC_MOCK_PORT="4792"; $env:OFFICIAL_DOCS_MOCK_PORT="4788"; $env:RESEND_MOCK_PORT="4796"; npx playwright test tests/e2e/live-check-14.spec.ts --workers=1 --reporter=line`
- Run 1: failed at step 3 Save (finding below).
- Run 2: steps 1 to 5 passed; step 6 failed on my wrong assertion ("1 known"; the row says "1 closed").
- Run 3: exit 0, 2 passed (3.4 min). Several launches stopped at the Next.js upgrade notice before any test and were rerun; those are not counted as runs.
The spec is deleted from tests/e2e; the copy is live-check-14.spec.ts.txt in the ledger folder. Nothing committed.

## Finding (real page text against the form)
The verification screen refuses a quote over 30 words: "A quote from a program's page can be at most 30 words. Paste only the sentence that says it." TechCred's real who-may-apply sentence is 58 words, so it cannot be pasted whole. Staff must paste a clause. This matches the form hint ("at most 30 words") and is by design (program-verify-form.tsx:146-147), but real eligibility sentences are often longer. Reviewers then see only the first clause, not the "provided that..." conditions. No other defect found.
