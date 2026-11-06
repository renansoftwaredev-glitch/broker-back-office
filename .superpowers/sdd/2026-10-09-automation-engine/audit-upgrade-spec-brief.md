# Spec brief: the audit upgrade, reading sites properly and the walk-through screens (EN618, EN619, EN620)

**Renan, 2026-11-06:** "the audit page needs to look alooooot beter" and "the way the audit works needs to be upgrded to make sure its
getting the right data and looking through the websites properply". In brainstorming he chose (progress.md, the entries before EN618 and
EN618-EN620):
- **Site reading:** "Smarter reading only" (no paid rendering service).
- **Uses:** all three, sales-call screen share, the report sent to the prospect, the team working the checks.
- **Headline:** "Checks passed + areas", meaning a plain count ("15 of 23 checks passed") and 5 area tiles.
- **Look:** C, "the walk-through" (`design/mock-audit-c.html`): the audit follows one customer's path in five stops (they search, read
  reviews, open the site, call or text, try to book), each with a small drawing of what the customer meets and what we found.
- **Tile rule:** Strong = no gaps, Needs work = 1 gap, Has gaps = 2 or more. Checks still to confirm are not gaps.

He approved Part 1 (accuracy) and Part 2 (screens) as written in progress.md.

**Output:** `LEDGER\audit-upgrade-spec.md` (LEDGER = this folder), revision 1, written like `ai-readiness-spec.md`:
- numbered sections and sources;
- every number labelled sourced, [A] or [computed];
- a task split with sizes and lanes;
- "Decided here", "Decided by Renan" and "Questions for Renan".

Spec only: no code, no migrations, no lock needed.

**Read first:**
- `audit-accuracy-research.md` (all of it). It has the 23-site baseline (9 false gaps, 2 unclear, 6 false passes), the patterns P1-P8,
  what stays invisible, and the speed-test quota (unverified).
- EN619 (fingerprint sources) in progress.md.
- `docs/superpowers/specs/2026-10-10-audit-tool-design.md` (all of it; §3 rules bind, §7 Google data never stored, §8 the report) and the
  merged code it became: `src/lib/business-audit/`, `src/lib/actions/business-audits.ts`, `src/components/business-audit/`, the pages
  under `src/app/(app)/clients/[clientId]/business-audits/` and `src/app/(print)/...`, `src/app/api/audit-worker/route.ts`, and the
  `business_audit_*` migrations. Read `server.ts:155` (`detect(site.pages, [])`).
- `ai-readiness-spec.md` §10, §16. Report page 2 (readiness) stays as it is.
- The chosen mockup `design/mock-audit-c.html` with its PNGs; `mock-audit-a.html` and `-b.html` for reference only; `design/direction.md`.
- Carries C388, C389 and C390 in progress.md.
- Memories that bind (`C:\Users\Renan\.claude\projects\C--Users-Renan-Desktop-AI-CRM-Platform\memory\`): deliver-what-we-promise.md,
  three-goals.md, ux-priority.md, vision-most-powerful.md.

**Decide in the spec (each with the reason):**
1. **Reading rules.** Turn P1-P8 into rules: what `parsePage` keeps and what is new.
   - New: fields outside a form, the iframe src path, the text of inline scripts and JSON blocks (unescaped), GHL and Squarespace
     markers.
   - New fingerprints, with EN619 sources.
   - The six false passes are fixed too: a contact form needs a field for email or phone plus a name or message field, so a newsletter
     or search box does not count. Rule on offer words in hidden text; a collapsed section a visitor can open is still shown.
   - Keep §3 rules 1, 4 and 8.
2. **The site builder.** Signatures (research §1). Where it is stored (internal only), and how it changes a lack into "couldn't confirm"
   for the things that builder hides.
3. **The speed test.**
   - Wire its request list into the detections (fix `server.ts:155`).
   - Keep request paths where a fingerprint needs a path (white-label GHL `/widget/...`).
   - Run it also on the contact and booking pages: the check order, time per check (45 s), cost and quota. Our use is about 3 runs per
     audit at the 200-audit cap.
   - A host seen only in requests reads "couldn't confirm" (EN619).
4. **Three states per check: Found, Gap, Couldn't confirm.**
   - The data shape: how a pass is stored with its evidence (today only lacks and tools are stored), and the new state.
   - A couldn't-confirm creates a 1-minute person check ("Open the contact page. Is there a form? Yes / No") whose answer becomes the
     finding, with the person as evidence.
   - Whether the report can be frozen with some still open, and what it then says. A couldn't-confirm is never a gap on the report.
   - The `auditFactsCheck` changes.
5. **The check list and the five stops.**
   - Map every check and finding key to one area and one stop, in this order: Found online (they search), Reviews (they read reviews),
     Site health (they open the site), Easy to reach (they call or text), Easy to book (they try to book).
   - The headline count: "N of M checks passed", where M counts only checks with an answer, plus "k still to check".
   - The tile rule as Renan chose it.
   - Which checks exist per industry pack; "Other" gets the generic checks.
6. **The drawings.**
   - Built in code from stored data only. §7: Google Places values are never stored, so a frozen report or drawing cannot show a live
     rating or review count; use person-check values or leave it out, and say which per stop.
   - Generic drawings with the pack's words, not one set per industry, unless you show why.
7. **Screens.**
   - The work view: a top band with the site picture (the stored speed-test screenshot) and the headline, a to-do strip, the five stops,
     proof and dismiss in place, and a Dismissed section.
   - "Show to prospect": a route or mode, full screen without the app's menu; what it hides.
   - The list rows: picture, status, checks-passed bar, gaps, next step. The costs panel made quieter.
   - The report cover on Letter, then page 2 as now.
   - Money at stake comes only from the pack's ROI with `computeEstimate`, never added together. The mockup's figures are placeholders.
   - WCAG 2.2 AA, 390 px, print.
   - Fix C389 (the double render) if the review flow is rebuilt.
8. **The accuracy check.**
   - Real sites' HTML must not be committed. Committed unit fixtures are synthetic, one per pattern and per false pass.
   - A local script reads the research folder when it is there (outside any repo) and prints the false gaps and false passes. It is
     not part of the gate.
   - The target is 0 false gaps on the 23 sites.
9. **Staging steps for Renan.** Vault `audit_worker_url` (Release 7c step 9.1) and the Google key, listed in "For Renan" in plain words.

**Also include:**
- Data: tables, columns, RLS, definers, codes, at the level of the earlier specs; one migration per task where needed.
- Security: the reader's SSRF guard and robots rules unchanged; inline script text is read as text, never run.
- Tests.
- Costs per audit.
- A task split (S/M/L, lane 1 or 2, needs, re-review yes/no) for both lanes. Lane 1 takes accuracy, lane 2 the screens. Say what the
  screens need from the data task and how lane 2 can start: a fixed data shape first, or after the data task merges.
- "What this spec could not settle".

Keep it the simplest thing that is credible: reuse the audit's flow, findings, person checks and report.

**Words:**
- Prospect-facing text: no AI, tool or vendor names; numbers are facts or labelled; no promised results; no legal conclusions; fixed
  sentences (rule 8).
- Plain short words everywhere.
- The client-facing names of the five stops and three states, flagged for Renan if you change the mockup's.

**Rules:**
- Never read .env.local, .demo/login.md or client-audits/.
- Never commit or push.
- Send no messages to other sessions.
- Write only the spec file. If the subagent guard refuses the write, put the full spec in the hand-back.
- Read the relevant Next.js guide in node_modules/next/dist/docs/ before you specify Next.js routes (AGENTS.md).
