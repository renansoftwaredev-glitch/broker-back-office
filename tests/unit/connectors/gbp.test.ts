import { describe, expect, test } from "vitest";
import { classify, ProviderError } from "@/lib/automation/errors";
import { gbpError, mapReview, pollReviews, replyProblem } from "@/lib/connectors/google/gbp";
import { GOOGLE_SCOPES, locationNote, ratingWords } from "@/lib/connectors/google/spec";

// Google Business Profile reviews (engine Task 31): Google's review as a row (task-31-verify.md rows 15-18), its error shapes before
// approval (rows 39-41, EN173) and the reply's length in bytes (row 20).
const LOCATION = "accounts/1/locations/2";
const review = (extra: Record<string, unknown> = {}) => ({
  name: `${LOCATION}/reviews/AbC_1-x`,
  reviewId: "AbC_1-x",
  reviewer: { displayName: "Ana Lopez", isAnonymous: false },
  starRating: "FOUR",
  comment: "Great job",
  createTime: "2026-10-01T10:00:00Z",
  updateTime: "2026-10-02T10:00:00.500Z",
  ...extra,
});

describe("mapReview", () => {
  test("Google's review as a row: the stars as 1 to 5, the times as instants", () => {
    expect(mapReview(review(), LOCATION)).toEqual({
      ref: `${LOCATION}/reviews/AbC_1-x`,
      rating: 4,
      reviewer_name: "Ana Lopez",
      anonymous: false,
      comment: "Great job",
      reviewed_at: "2026-10-01T10:00:00.000Z",
      updated_at: "2026-10-02T10:00:00.500Z",
      reply_text: null,
      replied_at: null,
      reply_state: null,
    });
  });

  test.each([
    ["ONE", 1],
    ["FIVE", 5],
    ["STAR_RATING_UNSPECIFIED", null],
    [5, null],
  ])("starRating %s is %s", (stars, rating) => expect(mapReview(review({ starRating: stars }), LOCATION)?.rating).toBe(rating));

  test("an anonymous reviewer keeps no name, whatever displayName says", () => {
    expect(mapReview(review({ reviewer: { displayName: "A Google user", isAnonymous: true } }), LOCATION)).toMatchObject({ reviewer_name: null, anonymous: true });
  });

  test("the reply with its moderation state; an unknown state is none", () => {
    expect(mapReview(review({ reviewReply: { comment: "Thanks!", updateTime: "2026-10-03T00:00:00Z", reviewReplyState: "REJECTED" } }), LOCATION)).toMatchObject({
      reply_text: "Thanks!",
      replied_at: "2026-10-03T00:00:00.000Z",
      reply_state: "REJECTED",
    });
    expect(mapReview(review({ reviewReply: { comment: "Thanks!", reviewReplyState: "LATER" } }), LOCATION)?.reply_state).toBeNull();
  });

  test("a card number in the words is not kept", () => {
    expect(mapReview(review({ comment: "I paid with 4111 1111 1111 1111" }), LOCATION)?.comment).not.toContain("4111");
  });

  test("a review of another location, or a name that is not Google's, is not one", () => {
    expect(mapReview(review({ name: "accounts/1/locations/3/reviews/x" }), LOCATION)).toBeNull();
    expect(mapReview(review({ name: `${LOCATION}/reviews/a b` }), LOCATION)).toBeNull();
    expect(mapReview(null, LOCATION)).toBeNull();
  });
});

describe("gbpError (EN173)", () => {
  const body = (status: string, reason?: string, metadata?: Record<string, string>) => ({ error: { code: 0, status, message: "x", details: reason ? [{ reason, metadata }] : [] } });
  test("zero quota (429 RESOURCE_EXHAUSTED, quota_limit_value \"0\") and an API not enabled yet (403 SERVICE_DISABLED) are waiting for Google's approval", () => {
    expect(gbpError(429, body("RESOURCE_EXHAUSTED", "RATE_LIMIT_EXCEEDED", { quota_limit_value: "0" }))).toBe("GBP_WAITING_APPROVAL");
    expect(gbpError(403, body("PERMISSION_DENIED", "SERVICE_DISABLED"))).toBe("GBP_WAITING_APPROVAL");
  });
  test("fix round 1 (M3): any other 429 is a rate limit (its status code), which a step retries on the ladder", () => {
    expect(gbpError(429, body("RESOURCE_EXHAUSTED", "RATE_LIMIT_EXCEEDED", { quota_limit_value: "300" }))).toBeNull();
    expect(gbpError(429, body("RESOURCE_EXHAUSTED", "RATE_LIMIT_EXCEEDED"))).toBeNull();
    expect(gbpError(429, body("RESOURCE_EXHAUSTED"))).toBeNull();
    expect(classify(new ProviderError("GBP_HTTP_429", 429, true, null), "at_most_once")).toBe("rate_limit");
    expect(classify(new ProviderError("GBP_WAITING_APPROVAL", 429, true, null), "at_most_once")).toBe("permanent");
  });
  test("any other 403 is a real refusal; a 404 is gone; anything else keeps its status", () => {
    expect(gbpError(403, body("PERMISSION_DENIED"))).toBe("GBP_FORBIDDEN");
    expect(gbpError(403, "Forbidden")).toBe("GBP_FORBIDDEN");
    expect(gbpError(404, body("NOT_FOUND"))).toBe("GBP_NOT_FOUND");
    expect(gbpError(429, null)).toBeNull();
    expect(gbpError(500, body("INTERNAL"))).toBeNull();
  });
});

describe("replyProblem (row 20: 4,096 bytes)", () => {
  test("empty after trimming is refused", () => expect(replyProblem("   ")).toBe("Write the reply first."));
  test("4,096 bytes pass, one more does not; accents count as two", () => {
    expect(replyProblem("a".repeat(4096))).toBeNull();
    expect(replyProblem("é".repeat(2048))).toBeNull();
    expect(replyProblem("é".repeat(2049))).toMatch(/4,096 bytes/);
  });
});

test("the words a member reads", () => {
  expect(ratingWords(5)).toBe("5 of 5");
  expect(ratingWords(null)).toBe("No rating");
  expect(locationNote("GBP_WAITING_APPROVAL")).toBe("Waiting for Google's API approval");
  expect(locationNote("GBP_HTTP_500")).toBe("Google did not answer the last check. It tries again within 30 minutes.");
  expect(locationNote("DB_P0001")).toBe("The last check's reviews could not be saved. It tries again within 30 minutes."); // Task 31b
  expect(locationNote(null)).toBeNull();
});

// Task 92 C02 (T31b review M3): a database error with no code is the location's note DB_UNKNOWN, never "Google did not answer"
// (UNEXPECTED), so locationNote words it as the database's
test("a database error with no code is noted DB_UNKNOWN", async () => {
  const saved: Record<string, unknown>[] = [];
  const chain = (result: unknown) => {
    const builder: Record<string, unknown> = {};
    for (const method of ["eq", "lte", "order", "limit", "maybeSingle"]) builder[method] = () => builder;
    builder.then = (resolve: (value: unknown) => unknown) => resolve(result);
    return builder;
  };
  const db = {
    select: (table: string) =>
      chain(table === "review_locations" ? { data: [{ id: 5, location_ref: `${LOCATION}`, poll_cursor: null, full_read_at: null }], error: null } : { data: null, error: {} }),
    update: (_table: string, row: Record<string, unknown>) => {
      saved.push(row);
      return chain({ error: null });
    },
  };
  const connection = { id: 1, client_id: 7, scopes: [GOOGLE_SCOPES.gbp] };
  await pollReviews({ db, connection, now: Date.now(), deadline: Date.now() + 10_000 } as unknown as Parameters<typeof pollReviews>[0]);
  expect(saved).toEqual([expect.objectContaining({ note_code: "DB_UNKNOWN" })]);
});
