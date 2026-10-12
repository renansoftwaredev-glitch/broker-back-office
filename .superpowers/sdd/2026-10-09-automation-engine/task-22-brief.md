### Task 22: Appointments and Google Calendar

**Renan first:** nothing new (the Task 20 app; `calendar.events` scope).

**Verify first:** https://developers.google.com/workspace/calendar/api/guides/sync: `syncToken` incremental sync, `410 Gone` means a full resync; https://developers.google.com/workspace/calendar/api/v3/reference/events/insert: `extendedProperties.private`; https://developers.google.com/workspace/calendar/api/guides/quota: 600 requests per minute per user.

**Used by:** triggers "Appointment booked", "changed", "no-show", "completed"; action "Create a calendar event"; record-offset waits (a moved appointment moves its reminders); the reminders and no-show template (Task 23).

**Files:**
- Create: `supabase/migrations/<stamp>_appointments.sql`, `supabase/tests/appointments.test.sql`, `src/lib/connectors/calendar.ts`, `src/lib/connectors/google/calendar.ts`, `src/lib/actions/appointments.ts`, `src/components/contact-appointments.tsx`, `tests/unit/connectors/google-calendar.test.ts`, `tests/integration/connectors-calendar.test.ts`
- Modify: `src/lib/automation/{catalog,executors,providers,polls,conditions,step}.ts` (`step.ts`: the `record` wait reads `appointment.starts_at` from now on, EF18), contact and deal pages, `supabase/tests/{rls,schema,access}.test.sql`, `tests/integration/engine-branches.test.ts`, `tests/e2e/workflows.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Produces (SQL): `public.appointments` (client conventions; members select, insert, update, delete like tasks): `contact_id` (FK cascade), `opportunity_id` (FK set null), `title text not null`, `starts_at timestamptz not null`, `ends_at timestamptz not null check (ends_at > starts_at)`, `status text not null default 'booked' check (status in ('booked','confirmed','cancelled','no_show','completed'))`, `source text not null default 'manual' check (source in ('manual','google','microsoft','calendly','calcom','jobber','housecallpro','servicetitan'))`, `external_id text`, `unique (client_id, source, external_id)`. Triggers emit `appointment.booked` (insert), `appointment.changed` (update of `starts_at`), `appointment.no_show`, `appointment.completed`, `appointment.cancelled` (status changes), subject `appointment`. `GOAL_EVENTS` adds `appointment.confirmed`, `appointment.cancelled`. Engine wait `record` with `appointment.starts_at` is recomputed when a `changed` event resumes the run (Task 9 re-enters the wait as a new visit). `CONDITION_FIELDS` (Task 73) gains `appointment.status` (choice of the five statuses), `appointment.starts_at` (date) and `appointment.title` (text); `loadFacts` reads the run's subject appointment, or for another subject the contact's next `booked` or `confirmed` appointment [A].
- Produces (TS): `type CalendarProvider = { createEvent(input: { clientId: number; appointmentId: number; title: string; startsAt: string; endsAt: string; attendeeEmail: string | null }): Promise<{ providerId: string }>; poll(...): Promise<...> }`; `mapCalendarEvent(event: unknown, contactsByEmail: Map<string, number>): AppointmentUpsert | null` (imports an event only when it was made by Trifecta (`extendedProperties.private.trifecta`) or has an attendee who is a contact of the client; a `cancelled` event cancels; personal events are never read into the CRM); `googleCalendar(db): CalendarProvider`; poll every 5 minutes [A] (CN §8) with the sync token in `connections.poll_cursor`.
- Action `calendar.create_event` "Create a calendar event" (needs `calendar_provider`, at most once).
- Actions (`"use server"`): `createAppointment`, `markAppointment(input: { id: number; status: "confirmed" | "no_show" | "completed" | "cancelled" })` (members).
- Contact page "Appointments": upcoming and past appointments with "Mark no-show" and "Mark completed" buttons. Deal page "Appointments": the same list filtered to that deal's `opportunity_id`, so two jobs for one customer stay apart (GHL row B21).
- **Usability acceptance:** staff mark a no-show in one click from the contact page, and the timeline shows it at once.

- [ ] **Step 1: Write the failing tests.** pgTAP: RLS for owner, staff and outsider; each status change emits its event once; `ends_at > starts_at`. Unit: `mapCalendarEvent` skips a personal event, links an attendee contact, cancels a cancelled event, keeps the external id. Integration (mock Calendar): `a moved appointment moves its reminders` (a run waiting for `starts_at − 24 h`; the poll sees the new start; `next_run_at` = new start − 24 h), `a 410 resets to a full sync`, `create event makes one event and is unknown on a lost outcome`. Integration (Task 73's fields): `a branch on "appointment status is confirmed" takes the confirmed path`. E2E: `staff mark a no-show from the contact page`, `a deal page lists only that deal's appointments` (one contact, two deals, one appointment each).
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces, with the `rls`/`schema`/`access` guards for `appointments` (default full grants and verbs, so only the fixture rows).
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(calendar): appointments with status events, Google Calendar events and incremental sync"`.

---

