# Task 90 review: state deadlines and installable app (EN178, R2)

Diff ed342ea..3dd141d (263efe7, 2c3096a, ba4b71e, 45e09c6, 3dd141d). Reviewer read the diff once and checked these outside it: the research file, the registrations table and policies (20261010010329, 20261010013856), the newest notification_add (20261013094433), accessible_client_ids, canManageBilling and requireClientAdmin, the invoice token hashing (src/lib/proposals/token.ts), and the three icon PNGs. No tests were run.

1. **Spec Compliance:** ✅

   ⚠️ Not verified by the reviewer:
   - The test counts in the report (pgTAP 4910/99, unit 4791/195, int 500/51, e2e 29, axe) were not re-run.
   - No real phone install was tried. Installability rests on Chromium CDP only, and iOS was not tried.
   - That `private.agency_ids_with_role` checks aal2. This was not re-read. It comes from earlier reviewed tasks, and the pgTAP "without MFA, no lines" case covers the read path.
   - Colour contrast of the new region was judged only through the report's axe claim.

2. **Strengths.**
   - **Every date and source checks out** against docs/research/funding/compliance-and-data.md:
     - TX 2026-12-31, OCCC page: research line 73 [V], line 99.
     - CA March 15, CCFPL annual-report page: line 86 [V], 10 CCR 1062.
     - VA Sept 15, law.lis.virginia.gov ch. 22.1: lines 67 and 97 [V].
     - CT Sept 15, the portal.ct.gov registration page: line 70 [V].
     - MO Jan 31, revisor.mo.gov 427.300: line 72 [V].
     - Nothing is invented. Leaving out the NMLS Nov 1–Dec 31 window, the UT provider-only Dec 31 date and the undated TX annual fee is correct under "never invent dates". The unit test pins each date to the research's own words and each URL to the research text.
   - **The done logic is right.** A record counts when it is not lapsed. A yearly duty also needs `renews_on` later than this due date. A renewal shows only while the client is registered. "Mark as done" writes `renews_on` as the due date plus one year, so the line comes back on the next cycle. pgTAP covers the rollover, the lapse and the 2028 cycle.
   - **"Mark as done" is guarded three times:**
     - The UI shows it only for owners and admins (Agency HQ uses `canManageBilling(roles, r.agency_id)`, Funding HQ uses `powers.admin`).
     - The server action calls `requireClientAdmin`.
     - RLS (`admin_client_ids` plus the funding/credit-repair pack check) does the same.
     - Who and when come from the session: the `updated_by` trigger reads `auth.uid()`, and `updated_at` already has its own trigger. They are never taken from the request. The upsert merges only status and renews_on, so the number, bond and vault link are kept.
   - **The alerts work as asked:**
     - A run alerts only the latest mark reached, so a missed run never sends three alerts at once.
     - Keys are per state, kind, due date, mark and user, and are checked against `notifications` (13 months), not the 7-day step keys.
     - The task is made once, for the first owner, at 17:00 local time on the due date.
     - The job is hourly and its work is small (funding clients × 5 rows, and only within the 60-day window).
     - notification_add's own link guard (`/clients/<id>/`) is respected.
   - **The DB rules hold:**
     - The reference table is private, with no API grant.
     - `public.state_deadlines_due` is a security definer, `search_path=''`, filtered by `private.accessible_client_ids()` (aal2), and its grants are restated.
     - Neither function has an overload.
     - The re-created `state_deadline_alerts` and `state_deadlines_open` bodies differ from their newest bodies only in the FROM line (checked with diff).
     - The 3dd141d fix is a new migration, not an edit to a committed one.
   - **The manifest is right:**
     - Name and short name are "Trifecta". It is standalone from "/", and its colours match the tokens.
     - It has 192, 512 and maskable 512 icons. The maskable mark sits inside the 80% safe circle.
     - All three PNGs show the mark only, with no words. The apple icon has filled corners.
     - The proxy adds only an exact `/manifest.webmanifest$`. PNGs were already ungated, and the near-miss paths are pinned in proxy-matcher.test.ts.
   - **The flake fix is right.** The pay token is checked by SHA-256 of the string, so changing the last character always gives a different token.
   - **The HQ region meets WCAG basics:**
     - The source link says "(opens in a new tab)", with `rel="noopener noreferrer"`.
     - The button's visible label starts its accessible name (2.5.3).
     - The status line is always mounted.
     - The form uses `method="post"`, and FormError is tied to the button with aria-describedby.

3. **Issues.**

   **Critical:** none.

   **Important:** none.

   **Minor:**
   - **M1 — src/lib/funding/state-rules.json:166–173 (TX deadline); seed row in 20261014112206_state_deadlines.sql. The Texas line has no `applies_to`.**
     - What: it tells every funding client, without qualification, "Texas: register your business with the state". Its alerts and task go to every funding client's owners.
     - Why: the research says the duty covers sales-based (MCA-style) financing only (lines 37, 73). A broker with no Texas sales-based deals can clear the line only with "Mark as done", and that records a false active TX registration in its register. This goes against "facts only".
     - Fix (cheap, now): add `"applies_to": "Only for businesses that broker sales-based financing, such as merchant cash advances."`. Use words taken from research line 73, and update the seed row in a new migration. The broader fix, a "Does not apply" choice that records no registration, is carried (see Concerns 1 and 5).
   - **M2 — src/app/(app)/hq/page.tsx:47. Agency HQ drops the region when the last line is marked done.**
     - What: the region renders only when `deadlines.length > 0`. When the last line is marked done, `router.refresh()` unmounts it.
     - Why: the "Marked done" status and the focus are lost (WCAG 4.1.3, 2.4.3). This is rare today, because the CA line stays.
     - Fix: keep the region mounted while it has a status to say, or render it whenever the agency has a funding client. Focus can also move to the region's heading after a mark.
   - **M3 — supabase/migrations/20261014113056_state_deadlines_private.sql:33, 49. Agency HQ's call computes the open lines for every funding client on the platform, then filters them.**
     - What: the definer is not inlined, so the `accessible_client_ids` filter runs only after the full cross join.
     - Why: each Agency HQ load grows with the platform's funding clients, not with the caller's.
     - Fix (carry): pass the accessible ids into `state_deadlines_open`, or filter `c.id` inside it. Mark it with `ponytail:` until then.
   - **M4 — src/lib/funding/deadlines.ts:15 and the table check in 20261014112206. `every_year` accepts dates that do not exist.**
     - What: it accepts "02-30" and "02-31", and `make_date` would then raise. Such a row would break Funding HQ, Agency HQ and the hourly job for everyone.
     - Fix: add a refine that the MM-DD exists, in a non-leap year (`02-29` refused).
   - **M5 — tests/unit/design/manifest.test.ts:9. The `\s` escapes are lost.**
     - What: `\s` inside the template literal becomes a plain `s`, so the regex is `--primarys*:s*(...)`. It works only because `.trim()` strips the space.
     - Fix: use `String.raw` or `\\s`.
   - **M6 — src/lib/funding/deadlines.ts:2–4. The header comment is out of date.**
     - What: it says "public.state_deadlines" and "the daily job". The table is now `private.state_deadlines`, and the job runs hourly.
   - **M7 — `updated_by` is "who last wrote the row", not "who marked it done".**
     - What: a later edit on the registrations page overwrites it. This is acceptable under the brief ("through the existing registrations table"), and registrations have no audit_log trigger.
     - Carry: show `updated_by` on the registrations page (the report's own untested item). If a lasting record is wanted, add an audit row.

   **The implementer's concerns, judged:**
   1. **CA report applicability:** carry it to the lawyer packet (question 5, research line 490), per lawyer-later. The line stays, with its `applies_to`. Carry a "Does not apply" choice with M1.
   2. **MO in force:** this is right as built. The line shows only for a recorded MO registration. Carry the in-force check to the research or lawyer packet.
   3. **A missed yearly date rolls to next year:** carry. Once a VA or CT fee date passes unmarked, the line silently shows next year's date, while the law may already treat the registration as lapsed. The 60/30/7 alerts did fire first. A later task could keep the passed date as "Past due." until the record is marked done or set to lapsed.
   4. **Health check flags the new job:** accept. It lasts less than one hourly cycle after deploy. Add a line to the deploy checklist.
   5. **The CA line is permanent on Agency HQ:** carry together with 1 and M1 ("Does not apply").
   6. **A migration was moved after commit:** no issue. It is a new migration, not an edit. Squashing at re-stamp is optional.

   **Also carry: alert volume.** Each funding client sends 3 TX and 3 CA alerts to every owner, plus 2 tasks. That is fine for today's agencies. An agency with many funding clients may want one digest per deadline.

4. **Assessment**

**Task quality:** Approved

**Reasoning:** Every date and source matches its cited research. The done logic, owner/admin and aal2 guards, alert dedupe, private table plus filtered definer, manifest and proxy change are correct and tested. The Minors (chiefly the Texas line's missing `applies_to`, M1) are cheap copy or robustness fixes and carries, not trust problems.
