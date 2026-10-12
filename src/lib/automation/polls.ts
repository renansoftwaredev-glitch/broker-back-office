// The engine's poll seam (engine Task 20): a connector that has to ask its provider for changes (a calendar's new bookings, new reviews)
// registers a PollSpec here; runEngine (run.ts) claims each connection whose poll is due with a 120 s lease (engine_claim_polls), runs the
// provider's spec for it, and saves the cursor it returns under that lease (engine_poll_done). Tasks 22 and 31 add theirs; the list starts
// empty. Not "server-only": run.ts imports it, and the route and the integration tests import run.ts.
import type { Tables } from "@/lib/database.types";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import type { Providers } from "./run";

export type PollContext = { db: ScopedDb; connection: Tables<"connections">; now: number; providers: Providers };
export type PollSpec = {
  provider: string;
  everyMs: number;
  // The provider is asked for what changed since `connection.poll_cursor`; the cursor to keep comes back (null: none). Whatever the
  // poll writes goes through `db` (the connection's client only). A failure throws, ideally a ProviderError with a code.
  run(ctx: PollContext): Promise<{ cursor: string | null }>;
};

export const POLLS: PollSpec[] = [];

export const pollSpec = (provider: string): PollSpec | undefined => POLLS.find((spec) => spec.provider === provider);

/** When a just-connected provider is first polled: now when it has a poll, else never (null), so the claim skips it. */
export const firstPollAt = (provider: string, now: number): string | null => (pollSpec(provider) ? new Date(now).toISOString() : null);

// Polls are not started in the last part of a tick (each runs to its end, outside the budget's own check), nor at all by the kick.
export const POLL_MIN_BUDGET_MS = 10_000;
export const POLL_BATCH = 10;
