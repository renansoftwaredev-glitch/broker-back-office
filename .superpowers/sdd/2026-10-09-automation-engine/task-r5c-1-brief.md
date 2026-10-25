### Task R5c-1: Round robin and groups (LANE 1; spec `r5-calendars-spec.md` R5c, GHL rows D2, D7; carry C193)

**Why.** GHL spreads a team's bookings with round robin and puts several calendars behind one link (groups). The `round_robin` type and `calendar_members (priority, daily_max)` exist since R5a, but booking a round-robin calendar is not built (R5a set the type "now, while round robin, class and service-menu booking ship in R5c").

**Builds on:**
- R5a-1..3: `calendars` (with `type` and `group_id`), `calendar_members`, availability schedules, rules and overrides, `calendar_slots`, `appointment_book` / `_move` / `_cancel`, the Calendar page and Book dialog, Settings → Calendars.
- R5b-1..4: the public page `/b/<client>/<calendar>`, one-time links, Google busy times per connection, write-back (R5b-4: `trb…` event ids, other people's bookings written transparent).
- Read `task-r5a-1-report.md` ("What exists"), `task-r5b-2-report.md` and `task-r5b-4-report.md`. Re-check every function's NEWEST body at dispatch (feat is 3e205a20 plus lane 2's R6a-1 once it lands).

**Do:**
1. **Round robin slots.** For a `round_robin` calendar, a slot is free when at least one member is free in it. That means: inside their availability, minus overrides, closed days, their own non-cancelled appointments on any calendar, their Google busy times and buffers, and under their `daily_max`. `calendar_slots` returns the union. A day with no slots still says why, in words.
2. **Who gets it.** The calendar has a mode:
   - **Availability (by priority):** among the members free at that start, pick the highest `priority`. A tie goes to the one with the fewest bookings on this calendar in the last 30 days, then the earliest added.
   - **Equal:** pick the member with the lowest count on this calendar. The count includes cancelled appointments only when they were cancelled by staff [A], so a no-show-prone booker cannot game it. A member who joins starts at the current lowest count (spec: "kept when a member joins").
   - The choice happens inside `appointment_book`, under the same advisory locks, so two bookers racing for one start never land on the same person, and never over a `daily_max`.
3. **Manual reassign.** Owners and admins can move a round-robin appointment to another member who is free then (the slot re-check runs for that member). It emits the engine's existing assigned or moved event, and write-back follows (R5b-4).
4. **Groups (D7).**
   - Add a `calendar_groups` table (client_id, name, slug unique per client, description, active, sort). Calendars join with `group_id`.
   - The public page `/b/<client>/g/<group>` lists the group's active public calendars (name, duration, price if any, the person's first name for a personal calendar). The visitor picks one, then the normal page runs.
   - It has the same headers, rate limit, honeypot and no-oracle answers as `/b/` (an unknown, inactive or empty group gets the same expired page).
   - Settings → Calendars gets a Groups tab: New group, add or remove calendars, Copy link, Copy embed.
5. **C193.** Unassigning staff from a client takes them off that client's calendars at once: their round-robin membership ends, and their personal calendar is set inactive. Future appointments keep their person and are flagged "Assigned to someone who left this account" on the Calendar, with Reassign. Never delete appointments.
6. **Settings → Calendars, round robin:** members with priority (High, Medium, Low) and daily max, the mode switch with one plain sentence on each mode, and a "Who gets the next booking" preview line.
7. **Booking page words:** a round-robin page never names who will take the booking before it is made. The confirmation says who.

**Data:** one migration (`npx supabase migration new round_robin_groups </dev/null`):
- `calendars.rr_mode` ('availability' | 'equal', default 'availability');
- `calendar_groups` with RLS (members read; owners and admins manage), indexed for its foreign keys;
- `calendar_members.joined_count_base int` (or the smallest equivalent) for equal mode;
- re-create `calendar_slots`, `appointment_book` and any other function you change from its NEWEST body, with grants restated and no overloads;
- the unassign path (C193) from its newest body.

**Rules:**
- Definers use `search_path=''`, membership then aal2; the public entry is service role only.
- Every message goes through the send gate. No AI or tool names in client-facing words.
- Every address goes through `appUrl`.
- WCAG 2.2 AA at 375 and 390 px, keyboard only, no sideways scroll.
- The admin-client guard pins any new service-role use.
- EN292: every full suite and every Playwright run takes `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`.
- Never `git add -A`. Never stage `.superpowers/`, `client-audits/` or `supabase/config.toml`. Never read `.env.local` or `.demo/login.md`.

**Tests:**
- pgTAP:
  - union slots across members, with one member busy in Google;
  - `daily_max`;
  - priority order and its tie-breaks;
  - equal counts, including a member who joins;
  - two bookers racing for one start get two different members, or one booking and "That time was just taken";
  - reassign re-checks the slot;
  - `calendar_groups` RLS;
  - C193 (membership ends, the personal calendar goes inactive, appointments kept and flagged);
  - the group page's no-oracle answers.
- Integration:
  - book a round-robin calendar through the public route: the right member is chosen, `appointment.booked` fires, and write-back targets the right person;
  - reassign moves the Google event.
- e2e:
  - Settings: create a round-robin calendar with three members and a group;
  - the group page: pick a calendar, then book, at 375 keyboard-only, with axe;
  - the Calendar: Reassign a flagged appointment.

**Gate, run each once:**
- db reset, then seed:packs, then demo:seed
- test:db
- unit
- int (verbose to a file)
- typecheck
- lint
- build
- gen:types
- the e2e specs for booking-page, booking-after, calendar-settings and calendar, plus a new round-robin spec
- demo:reset

**Report:** LEDGER\task-r5c-1-report.md, with the commits, the counts, the mode rules as built, and screenshots at 1440 and 390 in LEDGER\design\built\r5c-1\.
