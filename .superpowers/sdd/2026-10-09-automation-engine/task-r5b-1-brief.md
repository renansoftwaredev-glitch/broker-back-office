### Task R5b-1: Google busy times block booking slots (LANE 1; spec R5c "Google busy blocking", moved into R5b by EN368 amendment 1)

**Spec:** LEDGER\r5-calendars-spec.md: the R5c bullet "Google busy blocking (D20)" and Amendment 1 ("Google busy blocking moves into R5b, before the public page goes live. The freebusy scope and the reconnect come with it. Until a person's Google is connected, the page offers only their in-app availability, and Settings says so plainly."). GHL-PARITY §D row D20 on origin/docs/ghl-research for the Better test.

**Builds on:** R5a on feat 97ecfdfe (slot engine `calendar_slots`, `appointment_book`/move, Settings → Calendars, My availability) and the Google connector in `src/lib/connectors/google/` (today: the poll of the primary calendar, `calendar.events` scope). First map what exists and write it at the top of your report: is Google connected per client or per person; does an in-app booking already write an event to Google (the spec says "bookings already write to the primary calendar" — verify, do not assume); how tokens are stored and refreshed (vault); how the poll runs (cron).

**Build:**
1. **Scope:** add the narrowest scope that gives free/busy (`https://www.googleapis.com/auth/calendar.freebusy`, or `calendar.readonly` only if freebusy alone cannot work — say why). Check Google's current docs for the scope and the `freeBusy.query` request before writing; record the URL and date [R]. A connection without the new scope keeps working as today and shows "Reconnect Google to block busy times" with a Reconnect button.
2. **Busy blocks in the database:** the slot engine is SQL, so busy times live in a table (e.g. per person: starts_at, ends_at, fetched_at; no event titles, attendees or descriptions — busy ranges only). RLS: members read their client's; writes only by the service role. A refresh per connected person for the window the slot engine can show (max days ahead, capped at 62 days), run by the existing poll/cron path, plus a fresh fetch for that person and day inside the booking path before `appointment_book` commits — if Google cannot be reached at booking, book on the last known blocks and say nothing to the booker (log it for the team).
3. **Slot engine:** `calendar_slots` subtracts a person's busy blocks (with the calendar's buffers) exactly like appointments; `appointment_book` and move re-check them; a busy block gives the day-reason words ("Busy in Google Calendar" for staff; the public page never names it). Re-create every function from its NEWEST body, grants restated, no overloads, `search_path=''`, aal2 where members call. Keep the EXPLAIN bound (50k appointments + busy blocks) from R5a-1 and report the timing.
4. **Our own events:** events this app wrote to Google (if R5a writes them) must not block their own appointment twice; match by the stored external id.
5. **Broken connection:** a revoked or failing token raises a "Fix this" banner on Settings → Calendars and My availability, a Health problem (re-create `private.health_check` from its newest body), and one email to the client owner through the send gate (no repeat more than once a day [A]). Until fixed, slots use in-app availability only and Settings says so plainly.
6. **Settings words:** on each calendar's people step and on My availability, each person shows "Google busy times: on / not connected / needs reconnect".

**Rules:**
- Never read .env.local or .demo/login.md; never read client-audits/. No live Google calls in tests: extend the existing Google mock (behind its base-URL override).
- Tokens only through the existing vault pattern; never log tokens or event contents.
- No AI or tool names in client text (Google Calendar is the user's own product name and is allowed where it names their connection); no GHL wording.
- Migrations only via `npx supabase migration new <name> </dev/null`.
- The go-live doc lists the new scope and Renan's one reconnect step (a release step, not now). Do not touch Google Cloud settings or any account.
- Do not touch the audit tool's files (lane 2).

**Tests:** pgTAP (busy blocks subtract slots with buffers, across DST, a block covering a whole day gives its reason, own events not double-blocking, RLS, grants); int (refresh writes blocks from the mock; the booking-time fetch blocks a just-busied slot → SLOT_TAKEN-style refusal with next times; Google down at booking books on last blocks; revoked token → Health problem + one email); unit for parsing; e2e for the reconnect banner and the per-person status words; axe; 390.

**Gate:** the full gate under the lock C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock (wait if lane 2 holds it; never run a full suite without it): db reset, seed:packs, demo:seed; test:db; unit; int; typecheck; lint; build; gen:types; FULL e2e; npm audit --omit=dev (0); demo:reset. A failure is a finding: CPU sample, the file alone once, evidence.

**Report:** LEDGER\task-r5b-1-report.md. Commit on feat/automation-engine in lane 1 by path (never git add -A; never stage client-audits/, docs/design/slogan-options.png, docs/screenshots/, scripts/walkthrough/, .superpowers/). Do not push. Leave proposals unnumbered.
