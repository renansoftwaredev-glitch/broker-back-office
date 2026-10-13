import "server-only";
import type { Providers } from "./run";

// The senders the engine uses in production. Email needs none here: a step sends through the sender its client's sending settings name
// (src/lib/connectors/email.ts emailSenderFor: Gmail, Task 21; the client's own Resend account, Task 58), with the run's own scoped database; nor does the calendar: "Create a
// calendar event" and the poll use the client's Google Calendar (connectors/google/calendar.ts, Task 22); nor do texts: a text step sends
// through the sender its client's sending settings name (src/lib/connectors/sms.ts smsSenderFor: the client's own Twilio, Task 27). Tests
// hand in fakes instead.
export function liveProviders(): Providers {
  return {};
}
