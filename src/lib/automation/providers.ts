import "server-only";
import type { Providers } from "./run";

// The senders the engine uses in production. Each connector task adds its own here (Gmail: Task 21, Twilio: Task 27, ...); until then a
// message step fails with CONNECTION_MISSING.
export function liveProviders(): Providers {
  return {};
}
