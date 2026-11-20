# Grant Phase 5: walk-through for your review

Phase 5 is the part of the grant platform where the team runs each application from first check to final report. It adds the steps inside an application page, a board of all applications, a Deadlines list, a personal to-do page and an analytics page.

The pictures are in the `screens/` folder next to this file. Each screen has a laptop picture and a phone picture (the same name ending in `-phone`). The full test run on 2026-11-20 took all but two of them. All data in them is test data on a local copy, and test records carry the orange "Test data: not a real funding opportunity" tag. Real applications do not carry that tag.

## 1. The application page

Pictures: `ops-journey-checklist.png` and `ops-journey-closed-out.png`.

Both show the same test grant for the same test client. The first is taken while the application is being written (stage "Drafting"). The second is taken after the funder awarded it and the team closed it out. The page reads top to bottom in the order the work happens. The three boxes at the top (grant status, eligibility decision, preparation time) and the Findings list near the bottom come from Phases 1 and 2. Phase 5 did not change them.

**What happens next.** One line tells the operator the next step and links to where it is done. In the drafting picture it says "Upload the final file". In the closed picture it says "Nothing is left to do: the award is closed out."

**Team and dates.** It shows the lead (the staff member who owns the application) and the funder's deadline. When the team plans the dates, the platform sets four dates before the deadline: Client documents due (14 days before), Internal review done (7), Client approval received (4) and Submit by (2). Each date is also a task in the CRM task list, assigned to a person. When the funder gives a date but no time, each planned date is due at 9:00 AM Eastern. "Add a date by hand" covers anything else.

**Documents checklist.** It lists what the funder asks the client for. Each item is either still asked for, attached or waived, and the counter shows how many required items are ready ("0 of 2" here). To ask the client for items, the platform makes a link the client uses to send them. The link is shown only once, so the operator copies it right then.

**Versions and client approval.** The final application file is registered here and becomes Version 1. The page shows its fingerprint, a code that proves which exact file was approved. Someone in the agency approves the file first. Then the client's approval is recorded with who approved, when and how (a signed form, an email saved as a PDF or an e-signature). A new file becomes a new version and needs its own approvals.

**Submission.** The client submits in the funder's portal; staff never press Submit for them. The operator records who submitted, when, through which portal and the confirmation number. The page then says On time or Late. When the funder gives no time, the deadline counts as 11:59:59 PM Eastern on that day. Recording the submission closes the planned dates that were still open, and each one says "Closed when the application was submitted".

**Funder updates.** It holds what the funder says after the submission. In the closed picture the funder asked for the latest bank statement, and the follow-up date became a new "Funder follow-up" date in Team and dates.

**Outcome and closeout.** It holds the funder's decision. In the picture that is $150,000 awarded, with the award number and the notice file. Below it are the reports the funder requires after an award (here a final financial report due Feb 17, 2027) and the closeout date. How long this application's documents are kept is counted from these dates.

**History.** Every stage change, with who made it and when.

## 2. Applications board

Picture: `ops-board.png` (phone: `ops-board-phone.png`).

Every grant application is a card in a column for its stage: Finding and checking, Strategy, Writing, Client review, Ready to submit, Submitted and Decided. A card shows the client, the grant, the funder's deadline, the lead, the next planned date and how many required documents are ready. You can filter by lead and by deadline. Withdrawn applications stay hidden unless you tick "Show withdrawn". On a laptop the columns scroll sideways, and the picture shows the first four of seven. The phone picture stacks all seven.

## 3. Deadlines

Picture: `ops-deadlines.png` (phone: `ops-deadlines-phone.png`).

This is the second tab on the board. It lists every funder deadline and planned date in the next 60 days, grouped by week from Monday to Sunday. Each row says what is due, the date and time, who it is assigned to and which application it belongs to. The picture shows five dates over three weeks for one test grant.

## 4. My grant work

Picture: `ops-my-work.png` (phone: `ops-my-work-phone.png`).

Each staff member sees their own work here. "My milestone tasks" lists their planned dates, overdue ones first, each with a Mark done button. "Applications I lead" lists the applications they own; reminders for those come to them. A third list, "Approvals waiting on me", shows final files waiting for their approval inside the agency. It appears only when something is waiting, so it is not in the picture.

## 5. Grant analytics

Pictures: `ops-analytics.png` (phone: `ops-analytics-phone.png`) and `analytics-live.png`.

Only owners and admins see this page. It has five boxes:

- **Staff workload:** for each lead, open applications, open tasks, overdue tasks and funder deadlines in the next 14 days.
- **Throughput:** how many applications entered each stage per month, and the days between stages.
- **Deadline compliance:** submissions on time or late, and planned dates done on time, done late, still open or closed without being ticked.
- **Submitted funding:** dollars asked for, by month and by funder.
- **Actual awards:** how many were awarded, declined or withdrawn, and the total awarded.

Every number is a count or sum of what the team recorded. Nothing is estimated or predicted. Test-data applications are never counted, which is why `ops-analytics.png` shows zeros. `analytics-live.png` is the same page filled with sample records from a check during the stage 1 fixes: 3 submissions, $250,000 asked for, 2 on time and 1 late, and 1 award of $50,000. One label changed after that picture: "Deadline time unknown" is now "No deadline date".

## How the pictures were taken

The test tool captures each page whole, in a window 1280 by 720 (phone: 390 wide). That changes three things you see:

- On the long application pages the sidebar is drawn at the bottom of the picture instead of at the top.
- On the board, My grant work and analytics pictures the sidebar menu stops after "Applications". In the app the menu scrolls, and "My grant work", "Grant analytics", "Review", "Sources" and "Retention" are below it. `analytics-live.png` was taken in a taller window and shows the full Grants menu.
- On the phone pictures the dark "Find grants" button stays fixed at the bottom of the screen. The capture paints it over a card in the middle of the page.

`closed-half.png` is an old test capture from 2026-11-18, before the stage 2 fixes. Ignore it. It still says "Deadline not known, so neither on time nor late", which stage 2 replaced with On time or Late.

## Not in this pack yet

Five links to Phases 3 and 4 wait until those phases merge. They fill the checklist from funder research, show Phase 5's next step in Phase 3's guide, count the checklist in readiness, register Phase 4's exported files as versions and add strategy and writing times to analytics. After they are built and tested, the pictures and this walk-through will be redone.

## One wording item outside Phase 5

The preparation time box says "this application usually needs 21" with no unit after the number. That text comes from a Phase 1 and 2 component (`src/components/grants/three-results.tsx:71`), which Phase 5 did not change, so it is logged for that phase rather than fixed here.

## What we need from you

1. Look at the pictures and say yes, or say what to change.
2. Check the defaults you can see in these screens. Each one can be changed:
   - Staff never submit for the client.
   - The planned dates are 14, 7, 4 and 2 days before the deadline.
   - Clients get no automatic reminder emails.
   - Only owners and admins see analytics.
   - A deadline with no time ends at 11:59:59 PM Eastern.

   The full list, with the reason for each, is in `stage-2-decisions.md`.
3. Phase 5 goes live only after your yes, the five links above and a final full test run. Pushing and merging stay with you.
