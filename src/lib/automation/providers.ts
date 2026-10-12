import "server-only";
import type { Providers } from "./run";

// The senders the engine uses in production. Email needs none here: a step sends through the sender its client's sending settings name
// (src/lib/connectors/email.ts emailSenderFor: Gmail, Task 21), with the run's own scoped database. Texting adds its sender here
// (Twilio: Task 27); until then a text step fails with CONNECTION_MISSING. Tests hand in fakes instead.
export function liveProviders(): Providers {
  return {};
}
