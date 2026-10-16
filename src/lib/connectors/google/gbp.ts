// The client's Google Business Profile reviews (engine Task 31), as Google documents them (task-31-verify.md; developers.google.com/
// my-business, read 2026-10-13): the v4 reviews list, get and updateReply (rows 9-22), Account Management's accounts and Business
// Information's locations for the location choice (rows 26-29), and the error shapes before approval (rows 39-43, EN173).
//  * Each chosen location is polled every 30 minutes (inside the Google connection's own 5-minute poll, polls.ts): page 1 of
//    `reviews.list?orderBy=updateTime desc&pageSize=50` and on until a review at or before the location's cursor (Google's updateTime of
//    the newest review seen); once a day the whole list again (up to FULL_PAGES), since pages after the first may miss a review (row 13).
//    reviews_record stores them (fetched_at, EN172) and starts "Review received" for a review written after the cursor; the first read
//    starts nothing. Google's own averageRating and totalReviewCount are kept per location (EN172: no average of our own).
//  * 429 RESOURCE_EXHAUSTED with a quota limit of 0, and 403 with ErrorInfo SERVICE_DISABLED, are Google not having approved the app's
//    access yet: the location's note is GBP_WAITING_APPROVAL ("Waiting for Google's API approval"), not an error, and nothing is retried
//    before the next poll. Any other 429 is a rate limit; any other 403 a real problem (GBP_FORBIDDEN), in words.
//  * A reply is a PUT that creates or replaces the one reply (row 21). The review is read first: a reply already on Google (written there
//    since the last poll) is never replaced. An answer that is lost is settled by reading the review again, and sent again only when the
//    reply is not there; still unknown after that, it is GBP_REPLY_UNKNOWN and never sent again.
// No reviewer name, comment or token goes into an error or a log; stored text loses sensitive numbers (stripSensitive).
import "server-only";
import { DbError, ProviderError } from "@/lib/automation/errors";
import type { PollContext } from "@/lib/automation/polls";
import { providerFetch } from "@/lib/connectors/http";
import { stripSensitive } from "@/lib/funding/sensitive";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { googleAccessToken, googleUrl } from "./oauth";
import { GOOGLE_SCOPES, LOCATION_NOTES } from "./spec";

const REVIEWS = "https://mybusiness.googleapis.com";
const ACCOUNTS = "https://mybusinessaccountmanagement.googleapis.com";
const INFO = "https://mybusinessbusinessinformation.googleapis.com";
const PAGE_SIZE = 50; // Google's maximum for reviews.list (row 11)
const PAGES = 4; // a 30-minute poll reads at most 200 reviews
const FULL_PAGES = 10; // ponytail: the daily re-read stops at 500 reviews; page on with a stored page token if a location has more
const LOCATIONS_PER_POLL = 10;
export const REVIEW_POLL_MS = 30 * 60_000; // [A] Decision 9
const FULL_READ_MS = 24 * 3_600_000;
const MAX_ACCOUNT_PAGES = 5; // 20 accounts a page (row 26)
const MAX_LOCATION_PAGES = 3; // 100 locations a page (row 27)
const MAX_LOCATIONS = 200;
const FORMAT = { "X-GOOG-API-FORMAT-VERSION": "2" }; // Google's detailed error bodies (row 42)

const LOCATION = /^accounts\/[0-9]{1,30}\/locations\/[0-9]{1,30}$/;
const REVIEW = /^accounts\/[0-9]{1,30}\/locations\/[0-9]{1,30}\/reviews\/[A-Za-z0-9_.~-]+$/;
export const isReviewRef = (ref: string) => ref.length <= 600 && REVIEW.test(ref);
export const isLocationRef = (ref: string) => LOCATION.test(ref);

// ---------------------------------------------------------------- errors

type ErrorBody = { error?: { status?: unknown; details?: { reason?: unknown; metadata?: { quota_limit_value?: unknown } }[] } };
/**
 * Google's error answer as our code: waiting for Google's approval, a refusal for this location, or none (the status code). A 429 is
 * "waiting" only when Google's ErrorInfo says the quota limit is 0 (fix round 1, M3); any other 429 is a rate limit (GBP_HTTP_429), which a
 * step retries on the ladder and a poll tries again at its next time.
 */
export function gbpError(status: number, body: unknown): string | null {
  const error = typeof body === "object" && body !== null ? (body as ErrorBody).error : undefined;
  const details = Array.isArray(error?.details) ? error.details : [];
  const reasons = details.map((detail) => detail?.reason);
  if (status === 429 && error?.status === "RESOURCE_EXHAUSTED" && details.some((detail) => detail?.metadata?.quota_limit_value === "0")) return "GBP_WAITING_APPROVAL";
  if (status === 403 && reasons.includes("SERVICE_DISABLED")) return "GBP_WAITING_APPROVAL";
  if (status === 403) return "GBP_FORBIDDEN";
  if (status === 404) return "GBP_NOT_FOUND";
  return null;
}

// Task 92 C02 (T31b M3): a database error with no code is DB_UNKNOWN, which passes the code check, never "Google did not answer"
const codeOf = (error: unknown) => (error instanceof ProviderError ? error.code : error instanceof DbError ? `DB_${error.code ?? "UNKNOWN"}` : "UNEXPECTED");

// The client's Google connection with the Business Profile permission, and an access token for it (both wait for the owner: 401).
async function accessToken(db: ScopedDb): Promise<string> {
  const { data, error } = await db.select("connections", "status, scopes").eq("provider", "google").maybeSingle();
  if (error) throw new DbError("read the Google connection", error.code);
  const connection = data as { status: string; scopes: string[] | null } | null;
  if (connection?.status !== "connected") throw new ProviderError("GOOGLE_NOT_CONNECTED", 401, false, null);
  if (!connection.scopes?.includes(GOOGLE_SCOPES.gbp)) throw new ProviderError("GBP_SCOPE_MISSING", 401, false, null);
  return googleAccessToken(db);
}

async function getJson(db: ScopedDb, origin: string, path: string, deadline?: number): Promise<Record<string, unknown>> {
  const headers = { authorization: `Bearer ${await accessToken(db)}`, accept: "application/json", ...FORMAT };
  const response = await providerFetch("gbp", googleUrl(origin, path), { method: "GET", headers }, { mapError: gbpError, deadline });
  const body = (await response.json().catch(() => null)) as unknown;
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new ProviderError("GBP_ANSWER_INVALID", null, true, null);
  return body as Record<string, unknown>;
}
const str = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined);

// ---------------------------------------------------------------- the location choice

export type GbpLocation = { ref: string; title: string; address: string | null; verified: boolean; newReviewUri: string | null };

/** The Business Profile locations the connected Google account manages, with the v4 name the reviews need (row 28), at most 200. */
export async function listGbpLocations(db: ScopedDb): Promise<GbpLocation[]> {
  const accounts: string[] = [];
  let token: string | undefined;
  for (let page = 0; page < MAX_ACCOUNT_PAGES; page++) {
    const query = new URLSearchParams({ pageSize: "20", ...(token && { pageToken: token }) });
    const answer = await getJson(db, ACCOUNTS, `/v1/accounts?${query}`);
    for (const account of Array.isArray(answer.accounts) ? answer.accounts : []) {
      const name = str((account as Record<string, unknown>)?.name);
      if (name && /^accounts\/[0-9]{1,30}$/.test(name)) accounts.push(name);
    }
    token = str(answer.nextPageToken);
    if (!token) break;
  }
  const found: GbpLocation[] = [];
  for (const account of accounts) {
    token = undefined;
    for (let page = 0; page < MAX_LOCATION_PAGES && found.length < MAX_LOCATIONS; page++) {
      const query = new URLSearchParams({ readMask: "name,title,storefrontAddress,metadata", pageSize: "100", ...(token && { pageToken: token }) });
      const answer = await getJson(db, INFO, `/v1/${account}/locations?${query}`);
      for (const item of Array.isArray(answer.locations) ? answer.locations : []) {
        const location = (item ?? {}) as { name?: unknown; title?: unknown; storefrontAddress?: { addressLines?: unknown; locality?: unknown }; metadata?: { hasVoiceOfMerchant?: unknown; newReviewUri?: unknown } };
        const name = str(location.name);
        const ref = name ? `${account}/${name}` : "";
        if (!isLocationRef(ref) || found.some((l) => l.ref === ref)) continue;
        const lines = Array.isArray(location.storefrontAddress?.addressLines) ? location.storefrontAddress.addressLines.filter((l): l is string => typeof l === "string") : [];
        const address = [...lines, str(location.storefrontAddress?.locality)].filter(Boolean).join(", ").slice(0, 200) || null;
        const uri = str(location.metadata?.newReviewUri);
        found.push({
          ref,
          title: (str(location.title) ?? "Business Profile").replace(/\p{Cc}/gu, " ").trim().slice(0, 200) || "Business Profile",
          address,
          verified: location.metadata?.hasVoiceOfMerchant !== false,
          newReviewUri: uri && /^https:\/\//.test(uri) && uri.length <= 2048 ? uri : null,
        });
      }
      token = str(answer.nextPageToken);
      if (!token) break;
    }
  }
  return found;
}

// ---------------------------------------------------------------- reviews in

const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
const STATES = new Set(["PENDING", "REJECTED", "APPROVED"]);
export type ReplyState = "PENDING" | "REJECTED" | "APPROVED";
const replyState = (value: unknown): ReplyState | null => (typeof value === "string" && STATES.has(value) ? (value as ReplyState) : null);
const time = (value: unknown): string | null => {
  const ms = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};
const UTF8 = new TextEncoder();
/** The text cut to `bytes` UTF-8 bytes, whole code points only. */
const fitBytes = (text: string, bytes: number) => {
  let out = "";
  for (const char of text) {
    if (UTF8.encode(out + char).length > bytes) break;
    out += char;
  }
  return out;
};
const clean = (text: string) => stripSensitive(text).text;

export type ReviewRow = {
  ref: string;
  rating: number | null;
  reviewer_name: string | null;
  anonymous: boolean;
  comment: string | null;
  reviewed_at: string | null;
  updated_at: string | null;
  reply_text: string | null;
  replied_at: string | null;
  reply_state: ReplyState | null;
};

/** One of Google's reviews of the location as a row, or null when it is not one (no name of that location). */
export function mapReview(raw: unknown, locationRef: string): ReviewRow | null {
  if (typeof raw !== "object" || raw === null) return null;
  const review = raw as { name?: unknown; starRating?: unknown; reviewer?: { displayName?: unknown; isAnonymous?: unknown }; comment?: unknown; createTime?: unknown; updateTime?: unknown; reviewReply?: { comment?: unknown; updateTime?: unknown; reviewReplyState?: unknown } };
  const ref = str(review.name);
  if (!ref || !isReviewRef(ref) || !ref.startsWith(`${locationRef}/reviews/`)) return null;
  const anonymous = review.reviewer?.isAnonymous === true;
  const name = anonymous ? undefined : str(review.reviewer?.displayName);
  const reply = str(review.reviewReply?.comment);
  const replyText = reply ? fitBytes(clean(reply), 4096).trim() || null : null;
  return {
    ref,
    rating: typeof review.starRating === "string" ? (STARS[review.starRating] ?? null) : null,
    reviewer_name: name ? clean(name).replace(/\p{Cc}/gu, " ").trim().slice(0, 200) || null : null,
    anonymous,
    comment: str(review.comment) ? clean(review.comment as string).slice(0, 10_000) : null,
    reviewed_at: time(review.createTime),
    updated_at: time(review.updateTime),
    reply_text: replyText,
    replied_at: replyText ? time(review.reviewReply?.updateTime) : null,
    reply_state: replyText ? replyState(review.reviewReply?.reviewReplyState) : null,
  };
}

type Location = { id: number; location_ref: string; poll_cursor: string | null; full_read_at: string | null };

/** One location's poll: what changed since its cursor (or the whole list once a day), stored, then the location's snapshot and next time. */
export async function pollLocation(db: ScopedDb, location: Location, now: number, deadline: number): Promise<void> {
  const cursor = location.poll_cursor ? Date.parse(location.poll_cursor) : Number.NaN;
  const hasCursor = Number.isFinite(cursor);
  const full = !location.full_read_at || Date.parse(location.full_read_at) < now - FULL_READ_MS;
  let newest = hasCursor ? cursor : Number.NEGATIVE_INFINITY;
  let passed = !hasCursor; // reached a review at or before the cursor (or the end): the cursor may move on
  let ended = false; // reached the end of Google's list: a full re-read is done
  let snapshot: { average_rating: number | null; total_reviews: number | null } | null = null;
  let token: string | undefined;
  for (let page = 0; page < (full ? FULL_PAGES : PAGES) && Date.now() < deadline; page++) {
    const query = new URLSearchParams({ pageSize: String(PAGE_SIZE), orderBy: "updateTime desc", ...(token && { pageToken: token }) });
    const answer = await getJson(db, REVIEWS, `/v4/${location.location_ref}/reviews?${query}`, deadline);
    if (page === 0) {
      const average = typeof answer.averageRating === "number" && answer.averageRating >= 0 && answer.averageRating <= 5 ? answer.averageRating : null;
      const total = typeof answer.totalReviewCount === "number" && Number.isSafeInteger(answer.totalReviewCount) && answer.totalReviewCount >= 0 ? answer.totalReviewCount : null;
      snapshot = { average_rating: average, total_reviews: total ?? (Array.isArray(answer.reviews) ? null : 0) };
    }
    const rows = (Array.isArray(answer.reviews) ? answer.reviews : []).map((raw) => mapReview(raw, location.location_ref)).filter((row): row is ReviewRow => row !== null);
    if (rows.length > 0) {
      const { error } = await db.rpc("reviews_record", { p_location_ref: location.location_ref, p_reviews: rows, p_after: (hasCursor ? location.poll_cursor : null) as string });
      if (error) throw new DbError("record the reviews", error.code);
    }
    for (const row of rows) {
      const at = row.updated_at ? Date.parse(row.updated_at) : Number.NaN;
      if (at > newest) newest = at;
      if (hasCursor && at <= cursor) passed = true;
    }
    token = str(answer.nextPageToken);
    if (!token) passed = ended = true;
    if (!token || (passed && !full)) break;
  }
  if (snapshot === null) return; // out of time before the first page: still due, the next poll reads it
  const { error } = await db
    .update("review_locations", {
      // the newest review seen; a first read that found none starts from now, so the first review after it is new
      ...(passed && { poll_cursor: new Date(Number.isFinite(newest) ? newest : now).toISOString() }),
      // fix round 1 (M6): only a full read that reached the end counts; one cut short by its page limit or the deadline is done again
      ...(full && ended && { full_read_at: new Date(now).toISOString() }),
      ...snapshot,
      polled_at: new Date(now).toISOString(),
      note_code: null,
      next_poll_at: new Date(now + REVIEW_POLL_MS).toISOString(),
    })
    .eq("id", location.id);
  if (error) throw new DbError("save the location's check", error.code);
}

// A failure that is the connection's, not the location's: the token (revoked, not connected, blocked) or the permission (Google refused the
// access token, or the connection lacks it). The connection's poll marks it (run.ts); every other failure is the location's note, a
// database one too (DB_<code>, Task 31b), so one location's failure never keeps the others from being checked.
const CONNECTION_CODES = /^GOOGLE_|^GBP_SCOPE_MISSING$|^GBP_HTTP_401$/;

/** The due locations of a connection with the Business Profile permission, each on its own; see the header. */
export async function pollReviews({ db, connection, now, deadline }: PollContext): Promise<void> {
  if (!connection.scopes?.includes(GOOGLE_SCOPES.gbp)) return;
  const { data, error } = await db
    .select("review_locations", "id, location_ref, poll_cursor, full_read_at")
    .lte("next_poll_at", new Date(now).toISOString())
    .order("next_poll_at")
    .limit(LOCATIONS_PER_POLL);
  if (error) throw new DbError("read the locations", error.code);
  for (const location of (data ?? []) as Location[]) {
    if (Date.now() >= deadline) break; // the next poll goes on
    try {
      await pollLocation(db, location, now, deadline);
    } catch (failure) {
      const code = codeOf(failure);
      if (CONNECTION_CODES.test(code)) throw failure;
      const noted = /^[A-Z0-9_]{1,64}$/.test(code) ? code : "UNEXPECTED";
      if (!Object.hasOwn(LOCATION_NOTES, noted)) console.error("gbp: a location's check failed", { code: noted, clientId: connection.client_id, locationId: location.id });
      const { error: saveError } = await db.update("review_locations", { note_code: noted, next_poll_at: new Date(now + REVIEW_POLL_MS).toISOString() }).eq("id", location.id);
      if (saveError) throw new DbError("save the location's note", saveError.code);
    }
  }
}

// ---------------------------------------------------------------- a reply

/** Why a reply cannot go, in words, or null: 1 to 4,096 UTF-8 bytes after trimming (row 20, EN173). */
export function replyProblem(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return "Write the reply first.";
  if (UTF8.encode(trimmed).length > 4096) return "Google takes replies up to 4,096 bytes (about 4,000 letters; accents and emoji count as more). Shorten the reply.";
  return null;
}

// An answer that may have gone through but never came back (a timeout, a broken connection, a 5xx)
const lost = (error: unknown) => error instanceof ProviderError && error.reached && (error.status === null || error.status >= 500);

// What a reply call ended with: posted, with Google's moderation state when it says one; or not posted, because the review already had a
// reply on Google (its row, as mapReview reads it, to store).
export type ReplyOutcome = { posted: true; state: ReplyState | null } | { posted: false; existing: ReviewRow };

/**
 * Posts `text` as the reply to the review (PUT .../reply), after reading the review once: a reply already on Google is never replaced (fix
 * round 1, M5); it comes back to be stored. A failure of that first read sent nothing (not reached). A lost PUT answer is settled by reading
 * the review: there with these words, it is done; not there, it is sent once more (a PUT replaces the one reply, so it never makes two);
 * another reply there, or no answer to the read, is GBP_REPLY_UNKNOWN.
 */
export async function postReply(db: ScopedDb, reviewRef: string, text: string): Promise<ReplyOutcome> {
  if (!isReviewRef(reviewRef)) throw new ProviderError("GBP_NOT_FOUND", 404, false, null);
  let current: Record<string, unknown>;
  try {
    current = await getJson(db, REVIEWS, `/v4/${reviewRef}`);
  } catch (failure) {
    if (failure instanceof ProviderError) throw new ProviderError(failure.code, failure.status, false, failure.retryAfterMs);
    throw failure;
  }
  const existing = mapReview(current, reviewRef.slice(0, reviewRef.indexOf("/reviews/")));
  if (existing?.reply_text) return { posted: false, existing };
  const headers = { authorization: `Bearer ${await accessToken(db)}`, accept: "application/json", "content-type": "application/json", ...FORMAT };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await providerFetch("gbp", googleUrl(REVIEWS, `/v4/${reviewRef}/reply`), { method: "PUT", headers, body: JSON.stringify({ comment: text }) }, { mapError: gbpError });
      const body = (await response.json().catch(() => null)) as { reviewReplyState?: unknown } | null;
      return { posted: true, state: replyState(body?.reviewReplyState) };
    } catch (failure) {
      if (!lost(failure)) throw failure;
      let review: Record<string, unknown>;
      try {
        review = await getJson(db, REVIEWS, `/v4/${reviewRef}`);
      } catch {
        throw new ProviderError("GBP_REPLY_UNKNOWN", null, true, null);
      }
      const reply = review.reviewReply as { comment?: unknown; reviewReplyState?: unknown } | undefined;
      if (typeof reply?.comment === "string" && reply.comment.trim() === text.trim()) return { posted: true, state: replyState(reply.reviewReplyState) };
      // another reply appeared meanwhile: it is not replaced, and whether ours went is not known
      if (typeof reply?.comment === "string") throw new ProviderError("GBP_REPLY_UNKNOWN", null, true, null);
    }
  }
  throw new ProviderError("GBP_REPLY_UNKNOWN", null, true, null);
}

/** Stores a reply that was already on Google (postReply's `existing`): its words, when, and Google's state. Not audited: nobody here wrote it. */
export async function keepGoogleReply(db: ScopedDb, reviewId: number, existing: ReviewRow): Promise<void> {
  const { error } = await db.update("reviews", { reply_text: existing.reply_text, replied_at: existing.replied_at, reply_state: existing.reply_state }).eq("id", reviewId);
  if (error) throw new DbError("keep the reply from Google", error.code);
}
