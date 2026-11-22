// The client's Twilio account (engine Task 27): its status and type (task-27-verify.md rows 15-21), read at Connect, at Check again and
// once a day by the poll seam. The daily poll also re-reads texts still at "sent" a day after they went (EN115: a status callback can be
// lost, and Twilio retries one only on a connection failure, row 57).
import "server-only";
import type { PollSpec } from "@/lib/automation/polls";
import { DbError, ProviderError } from "@/lib/automation/errors";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { pollA2p, pollSharedA2p } from "./a2p";
import { asHold, type TwilioAuth, twilioCall, twilioCredentials } from "./client";
import { inboundUrl } from "./inbound";
import { readNumber } from "./numbers";
import { voiceStepUrl } from "./voice";
import { applyTwilioStatus } from "./sms";

export type TwilioAccount = { status: string; type: string };

/** The account these two values open. Throws ProviderError: a 401 is a SID and token Twilio did not accept. */
export async function readAccount(auth: TwilioAuth): Promise<TwilioAccount> {
  const answer = await twilioCall<{ status?: unknown; type?: unknown }>(auth, "api", `/2010-04-01/Accounts/${auth.accountSid}.json`);
  return { status: String(answer.status ?? ""), type: String(answer.type ?? "") };
}

/** A Full account that is active; otherwise the hold code (EN111: suspended, closed, or anything not active is one "not active"). */
export const accountProblem = (account: TwilioAccount): string | null => (account.status === "active" ? null : "TWILIO_ACCOUNT_INACTIVE");

// [A] how stale a "sent" text is before the poll asks Twilio for it, how far back it looks, and how many it reads per poll
const STUCK_AFTER_MS = 24 * 3_600_000;
const STUCK_UNTIL_MS = 72 * 3_600_000;
const STUCK_BATCH = 50;

/** Texts of this client at "sent" for a day or more (up to 3 days), asked of Twilio one by one until the deadline. */
async function recheckStuck(db: ScopedDb, auth: TwilioAuth, now: number, deadline: number): Promise<void> {
  const { data, error } = await db
    .select("messages", "id, status, contact_id, provider_id")
    .eq("provider", "twilio")
    .eq("status", "sent")
    .lt("sent_at", new Date(now - STUCK_AFTER_MS).toISOString())
    .gt("sent_at", new Date(now - STUCK_UNTIL_MS).toISOString())
    .order("id")
    .limit(STUCK_BATCH);
  if (error) throw new ProviderError(`DB_${error.code ?? "unknown"}`.slice(0, 64), null, false, null);
  for (const message of (data ?? []) as { id: number; status: string; contact_id: number | null; provider_id: string | null }[]) {
    if (Date.now() >= deadline - 1_000) break; // the next day's poll goes on
    if (!message.provider_id || !/^(SM|MM)[0-9a-f]{32}$/.test(message.provider_id)) continue;
    // one text at a time (review M2): a text Twilio does not know in this account (404: sent under an account connected before) or that
    // cannot be read is skipped and logged, so it never blocks the others; only "the account is not active" stops the check
    try {
      const answer = await twilioCall<{ status?: unknown; error_code?: unknown; to?: unknown }>(auth, "api", `/2010-04-01/Accounts/${auth.accountSid}/Messages/${message.provider_id}.json`, { deadline });
      const code = typeof answer.error_code === "number" || typeof answer.error_code === "string" ? String(answer.error_code) : null;
      await applyTwilioStatus(db, message, String(answer.status ?? ""), code, typeof answer.to === "string" ? answer.to : null);
    } catch (error) {
      const held = asHold(error);
      if (held instanceof ProviderError && held.code === "TWILIO_ACCOUNT_INACTIVE") throw held;
      if (!(error instanceof ProviderError && error.status === 404)) {
        console.error("twilio: a text's status was not read", {
          code: error instanceof ProviderError ? error.code : error instanceof DbError ? `DB_${error.code ?? "unknown"}` : "UNEXPECTED",
          messageId: message.id,
        });
      }
    }
  }
}

// F2-O fix round 1 (review m7e): each number moved here from a shared service and still the client's points its texts here (GoHighLevel
// may point it back when its own phone settings are saved); the reading is marked (twilio_number_move_checked) and private.health_check
// names a number found pointed elsewhere on Health, until a later reading finds it here or it is moved back. One read per number; a number
// gone from the account, or a read that fails, is skipped (logged by code).
async function checkMoved(db: ScopedDb, auth: TwilioAuth, deadline: number): Promise<void> {
  const [moves, recorded] = await Promise.all([db.rpc("twilio_number_moves_of", {}), db.select("phone_numbers", "provider_ref, voice_on").eq("provider", "twilio")]);
  if (moves.error || recorded.error) throw new ProviderError(`DB_${(moves.error ?? recorded.error)!.code ?? "unknown"}`.slice(0, 64), null, false, null);
  const mine = new Map(((recorded.data ?? []) as { provider_ref: string; voice_on: boolean }[]).map((n) => [n.provider_ref, n.voice_on]));
  let inbound: string;
  try {
    inbound = inboundUrl();
  } catch {
    return; // no app address to compare with
  }
  for (const move of (Array.isArray(moves.data) ? moves.data : []) as { provider_ref: string }[]) {
    if (!mine.has(move.provider_ref) || Date.now() >= deadline - 1_000) continue;
    try {
      const n = await readNumber(auth, move.provider_ref);
      // fix round 2 (re-review N6): its calls too, as the move's own read-back, while it takes calls here (Calls off puts the other app's
      // call setup back on purpose)
      const texts = n.sms_url === inbound && !n.sms_application_sid;
      const calls = !mine.get(move.provider_ref) || (n.voice_url === voiceStepUrl("in") && !n.voice_application_sid);
      const checked = await db.rpc("twilio_number_move_checked", { p_provider_ref: move.provider_ref, p_here: texts && calls });
      if (checked.error) throw new DbError("mark the moved number", checked.error.code);
    } catch (error) {
      const held = asHold(error);
      if (held instanceof ProviderError && held.code === "TWILIO_ACCOUNT_INACTIVE") throw held;
      if (!(error instanceof ProviderError && error.status === 404)) {
        console.error("twilio: a moved number was not checked", { code: error instanceof ProviderError ? error.code : error instanceof DbError ? `DB_${error.code ?? "unknown"}` : "UNEXPECTED" });
      }
    }
  }
}

// The daily check (everyMs 24 h): an account Twilio stopped marks the connection invalid with TWILIO_ACCOUNT_INACTIVE (auth, so run.ts
// marks it and the card says what to fix). Then the A2P registration's status is read (Task 29: one poll per provider, so the A2P read
// rides on this one). Polls skip Deleted clients and demo agencies, and engine_claim_polls claims connected rows only,
// so this poll never restores a connection: only "Check again" (checkTwilio) or a new Connect does (review M8; Task 29 must not count on it).
export const twilioAccountPoll: PollSpec = {
  provider: "twilio",
  everyMs: 24 * 3_600_000,
  jitterMs: 3_600_000,
  async run({ db, now, deadline }) {
    const { auth, serviceSid, shared } = await twilioCredentials(db);
    const account = await readAccount(auth).catch((error: unknown) => {
      throw asHold(error);
    });
    const problem = accountProblem(account);
    if (problem) throw new ProviderError(problem, 401, false, null);
    await recheckStuck(db, auth, now, deadline);
    // F2-O (EN964): a shared registered service's status is its campaign's; the client's own registration steps are for its own service
    if (shared && serviceSid) await pollSharedA2p(db, auth, serviceSid, deadline);
    else await pollA2p(db, auth, serviceSid, deadline);
    await checkMoved(db, auth, deadline);
    return { cursor: null };
  },
};
