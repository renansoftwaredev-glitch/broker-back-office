// The calendar seam (engine Task 22; spec 4.4). A calendar provider adds the events a workflow asks for and, through the poll, brings the
// client's bookings in as appointments. Google Calendar is the one built (connectors/google/calendar.ts); Microsoft (Task 53) and the
// booking tools later add theirs, which is why appointments.source already lists them.

/** One event of the client's calendar as an appointment change (engine_appointments_sync takes a list of them). An event this app made
 *  names its own appointment (`appointment_id`, of client `client_id`); any other names the contact who is its guest. A cancelled event
 *  carries its id only (Google keeps nothing else of it). */
export type AppointmentUpsert = {
  external_id: string;
  client_id?: number;
  appointment_id?: number;
  contact_id?: number;
  title?: string;
  starts_at?: string;
  ends_at?: string;
  cancelled: boolean;
};

export type CalendarProvider = {
  /** Adds the appointment's event to the client's calendar, at most once (its id is made from the ids alone, EN105); no invite email is
   *  sent (EN106). Throws ProviderError. */
  createEvent(input: { clientId: number; appointmentId: number; title: string; startsAt: string; endsAt: string; attendeeEmail: string | null }): Promise<{ providerId: string }>;
  /** Brings in what changed since `cursor`, page by page until `deadline` (epoch ms), and returns the cursor to keep (null: none). */
  poll(input: { clientId: number; cursor: string | null; deadline: number }): Promise<{ cursor: string | null }>;
};
