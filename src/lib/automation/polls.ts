// The engine's poll seam (engine Task 20): a connector that has to ask its provider for changes (a calendar's new bookings, new reviews)
// registers a PollSpec here; runEngine (run.ts) claims each connection whose poll is due with a 120 s lease (engine_claim_polls), runs the
// provider's spec for it, and saves the cursor it returns under that lease (engine_poll_done). Task 22 adds Google Calendar's, Task 27 Twilio's
// daily account check, Task 70 GoHighLevel's inbound texts, Task 31 the Business Profile's (inside Google's, below), Task 48 Calendly's daily webhook check, Task 92-4 Authorize.net's daily check (missed payments and the webhook), Task R6d-3c Resend's daily re-check of the reply subdomain (C254). Not "server-only": run.ts imports it, and the route and the integration tests import run.ts.
import { calendlyWebhookPoll } from "@/lib/connectors/calendly/client";
import { ghlSmsInboundPoll } from "@/lib/connectors/ghl-sms/inbound";
import { refreshBusy } from "@/lib/connectors/google/busy";
import { googleCalendarPoll } from "@/lib/connectors/google/calendar";
import { pollReviews } from "@/lib/connectors/google/gbp";
import { resendRepliesPoll } from "@/lib/connectors/resend/domains";
import { twilioAccountPoll } from "@/lib/connectors/twilio/account";
import { anetPoll } from "@/lib/payments/providers/authorizenet";
import type { Tables } from "@/lib/database.types";
import { DbError } from "./errors";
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
  // poll writes goes through `db` (the connection's client only). A failure throws, ideally a ProviderError with a code. `stop` (R6d-3c
  // fold EN487 F3): nothing is left to poll until the connection is set up again, so no next time is stored (next_poll_at null).
  run(ctx: PollContext): Promise<{ cursor: string | null; stop?: boolean }>;
};

// One poll per provider (pollSpec): the Google connection's runs its Calendar part (Task 22, the connection's cursor) and its Business
// Profile part (Task 31: each chosen location every 30 minutes, with a cursor of its own in review_locations). One part's failure does not
// stop the other. Calendar's failure is the poll's. A reviews failure in the database costs Calendar nothing (fix round 1, M4): it is logged
// by code and the next poll tries the due locations again; one that is the connection's (a token or permission Google stopped) is the
// poll's, so the connection is marked. Task R5b-1: then the busy times of the client's people (busy.ts), by the same rules as reviews: a
// database failure is logged by code, anything else is the poll's (a stopped token or the busy permission marks the connection).
export const googlePoll: PollSpec = {
  provider: "google",
  everyMs: googleCalendarPoll.everyMs,
  jitterMs: googleCalendarPoll.jitterMs,
  async run(ctx) {
    let failure: { error: unknown } | null = null;
    let cursor = ctx.connection.poll_cursor;
    try {
      cursor = (await googleCalendarPoll.run(ctx)).cursor;
    } catch (error) {
      failure = { error };
    }
    try {
      await pollReviews(ctx);
    } catch (error) {
      if (error instanceof DbError) {
        console.error("engine: the reviews part of a Google poll failed", { code: `DB_${error.code ?? "unknown"}`, connectionId: ctx.connection.id, clientId: ctx.connection.client_id });
      } else failure ??= { error };
    }
    try {
      await refreshBusy(ctx.db, ctx.connection, ctx.deadline);
    } catch (error) {
      if (error instanceof DbError) {
        console.error("engine: the busy times part of a Google poll failed", { code: `DB_${error.code ?? "unknown"}`, connectionId: ctx.connection.id, clientId: ctx.connection.client_id });
      } else failure ??= { error };
    }
    if (failure) throw failure.error;
    return { cursor };
  },
};

export const POLLS: PollSpec[] = [googlePoll, twilioAccountPoll, ghlSmsInboundPoll, calendlyWebhookPoll, anetPoll, resendRepliesPoll];

// The last one registered for the provider: a test registers its own in front of the real one.
export const pollSpec = (provider: string): PollSpec | undefined => POLLS.findLast((spec) => spec.provider === provider);

/** When a just-connected provider is first polled: now when it has a poll, else never (null), so the claim skips it. */
export const firstPollAt = (provider: string, now: number): string | null => (pollSpec(provider) ? new Date(now).toISOString() : null);

// Polls are not started in the last part of a tick (each runs to its end, outside the budget's own check), nor at all by the kick.
export const POLL_MIN_BUDGET_MS = 10_000;
export const POLL_BATCH = 10;
