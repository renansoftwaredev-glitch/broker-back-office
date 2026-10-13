// The engine's poll seam (engine Task 20): a connector that has to ask its provider for changes (a calendar's new bookings, new reviews)
// registers a PollSpec here; runEngine (run.ts) claims each connection whose poll is due with a 120 s lease (engine_claim_polls), runs the
// provider's spec for it, and saves the cursor it returns under that lease (engine_poll_done). Task 22 adds Google Calendar's, Task 27 Twilio's
// daily account check, Task 70 GoHighLevel's inbound texts, Task 31 the Business Profile's. Not "server-only": run.ts imports it, and the route and the integration tests import run.ts.
import { ghlSmsInboundPoll } from "@/lib/connectors/ghl-sms/inbound";
import { googleCalendarPoll } from "@/lib/connectors/google/calendar";
import { twilioAccountPoll } from "@/lib/connectors/twilio/account";
import type { Tables } from "@/lib/database.types";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import type { Providers } from "./run";

// `deadline`: the wall-clock time (epoch ms) the poll must stop asking by; it keeps the cursor it got to, and the next poll goes on from
// there (carry 3). `clientName`: the connection's client's name, read when first asked (once per tick).
export type PollContext = { db: ScopedDb; connection: Tables<"connections">; now: number; providers: Providers; deadline: number; clientName: () => Promise<string> };
export type PollSpec = {
  provider: string;
  everyMs: number;
  // up to this much more, at random, so that polls spread out instead of all coming due together (Task 22, carry 15)
  jitterMs?: number;
  // The provider is asked for what changed since `connection.poll_cursor`; the cursor to keep comes back (null: none). Whatever the
  // poll writes goes through `db` (the connection's client only). A failure throws, ideally a ProviderError with a code.
  run(ctx: PollContext): Promise<{ cursor: string | null }>;
};

export const POLLS: PollSpec[] = [googleCalendarPoll, twilioAccountPoll, ghlSmsInboundPoll];

// The last one registered for the provider: a test registers its own in front of the real one.
export const pollSpec = (provider: string): PollSpec | undefined => POLLS.findLast((spec) => spec.provider === provider);

/** When a just-connected provider is first polled: now when it has a poll, else never (null), so the claim skips it. */
export const firstPollAt = (provider: string, now: number): string | null => (pollSpec(provider) ? new Date(now).toISOString() : null);

// Polls are not started in the last part of a tick (each runs to its end, outside the budget's own check), nor at all by the kick.
export const POLL_MIN_BUDGET_MS = 10_000;
export const POLL_BATCH = 10;
