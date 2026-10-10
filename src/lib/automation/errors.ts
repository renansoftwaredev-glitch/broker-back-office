// Provider failures and what the engine does about each (spec 4.5). A ProviderError carries a code and four facts, never a URL, header or
// body (a provider's reply can hold a phone number or a token). Pure: no imports besides a type.
import type { Delivery } from "./registry";

export class ProviderError extends Error {
  constructor(
    readonly code: string,
    readonly status: number | null, // the HTTP status, null when no response came back
    readonly reached: boolean, // false only when nothing was sent: a retry cannot double a send
    readonly retryAfterMs: number | null,
  ) {
    super(code);
    this.name = "ProviderError";
  }
}

// A database call that failed: what was being done and the code (a SQLSTATE, or PostgREST's own), never the database's message, which
// can quote a row.
export class DbError extends Error {
  constructor(
    what: string,
    readonly code: string | undefined,
  ) {
    super(`Could not ${what} (database error ${code ?? "unknown"})`);
    this.name = "DbError";
  }
}

export type FailureClass = "permanent" | "auth" | "rate_limit" | "transient" | "unknown";

// Codes that never succeed on a retry, whatever the status. Tasks add theirs.
export const PERMANENT_CODES = new Set(["TWILIO_21610"]);

// [A] spec 4.5 and 5. Full jitter below each rung; the whole ladder stays inside RETRY_TOTAL_MS.
export const RETRY_LADDER_MS = [60_000, 300_000, 1_800_000, 7_200_000, 28_800_000, 86_400_000];
export const RETRY_TOTAL_MS = 72 * 3_600_000;
export const AUTH_WAIT_MS = 72 * 3_600_000;
export const GATE_ERROR_HOLD_MS = 15 * 60_000;

// An outcome we cannot tell (a 5xx, a timeout, a thrown error) is `unknown` for a send (at_most_once): sending again could double it.
// Every other delivery is safe to repeat, so it is `transient`.
export function classify(error: unknown, delivery: Delivery): FailureClass {
  const unclear = delivery === "at_most_once" ? "unknown" : "transient";
  if (!(error instanceof ProviderError)) return unclear;
  if (error.status === 401 || error.status === 403) return "auth";
  if (error.status === 429) return "rate_limit";
  if (error.status === 408 || error.status === 425) return "transient"; // EN40: the server did not process the request, so repeating is safe even for a send
  if (PERMANENT_CODES.has(error.code) || (error.status !== null && error.status >= 400 && error.status < 500)) return "permanent";
  if (!error.reached) return "transient";
  return unclear;
}

// How long to wait before attempt number `attempt` (0 is the first retry), or null for no more tries: past the last rung, or when the try
// would land more than 72 h after the first failure. Times are epoch milliseconds.
export function retryDelayMs(attempt: number, firstFailedAt: number | null, now: number, random: () => number = Math.random): number | null {
  const rung = RETRY_LADDER_MS[attempt]; // undefined for 6 and up, below 0 and for a fraction or NaN
  if (rung === undefined) return null;
  const delay = Math.max(1_000, Math.floor(random() * rung));
  return now + delay - (firstFailedAt ?? now) > RETRY_TOTAL_MS ? null : delay;
}
