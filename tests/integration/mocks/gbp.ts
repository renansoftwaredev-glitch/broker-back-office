// A stand-in for Google Business Profile (engine Task 31), on the Google mock's own server (mocks/google.ts): the app reads GOOGLE_BASE_URL
// at call time and puts Google's own paths after it, so one server answers the sign-in page, the token endpoint and these. Paths,
// parameters and bodies are Google's, as task-31-verify.md quotes them (developers.google.com/my-business, read 2026-10-13):
//   GET  /v1/accounts                                       Account Management accounts.list (pageSize up to 20)
//   GET  /v1/accounts/{a}/locations?readMask=…              Business Information locations.list (readMask required: 400 without it)
//   GET  /v4/accounts/{a}/locations/{l}/reviews             reviews.list: newest updateTime first (orderBy must be "updateTime desc" here),
//                                                           pageSize up to 50, nextPageToken, averageRating and totalReviewCount
//   GET  /v4/accounts/{a}/locations/{l}/reviews/{id}        reviews.get (404 for a review that is not there)
//   PUT  /v4/accounts/{a}/locations/{l}/reviews/{id}/reply  updateReply: creates or replaces the one reply, answers the ReviewReply
// An access token the token endpoint never gave is 401. `quota: "zero"` answers every call as Google does before approval (429
// RESOURCE_EXHAUSTED with quota_limit_value "0"); `failNext` answers the next calls with a given status and Google's error body. Port 0 (integration): GOOGLE_BASE_URL
// set until closed; e2e passes GOOGLE_MOCK_PORT, which the app was started with.
import type { IncomingMessage, ServerResponse } from "node:http";
import { type GoogleMock, startGoogleMock } from "./google";

export type GbpReview = {
  name: string;
  reviewId: string;
  reviewer: { displayName?: string; isAnonymous: boolean };
  starRating: "STAR_RATING_UNSPECIFIED" | "ONE" | "TWO" | "THREE" | "FOUR" | "FIVE";
  comment?: string;
  createTime: string;
  updateTime: string;
  reviewReply?: { comment: string; updateTime: string; reviewReplyState: "PENDING" | "REJECTED" | "APPROVED" };
};

export type GbpMock = GoogleMock & {
  /** The Google account's Business Profile accounts and each one's locations (Business Information's `locations/{id}` names). */
  accounts: { name: string; locations: { name: string; title: string; verified?: boolean }[] }[];
  /** Each location's reviews as Google holds them now, by `accounts/{a}/locations/{l}`. */
  reviews: Map<string, GbpReview[]>;
  /** Every reviews.list request: the location and its query, in order. */
  lists: { location: string; query: Record<string, string> }[];
  /** Every reply PUT: the review and its body, accepted or not. */
  replies: { review: string; body: unknown }[];
  /** Every reviews.get, by review name. */
  gets: string[];
  /** "zero": the project has no quota yet (before Google's approval). */
  quota: "approved" | "zero";
  /** The next Business Profile answers, instead of the real ones (status and Google's error body), in order. */
  failNext: { status: number; body: unknown }[];
  /** The next reply is stored, then the connection drops before Google answers (a lost outcome). */
  loseNextReply: boolean;
  /** The next reply's connection drops before Google stores anything. */
  dropNextReply: boolean;
  /** reviews.get answers 500 once this many gets were made (Infinity: never). */
  failGetsAfter: number;
  /** A review someone writes (or edits) on Google, `id` its review id; returns its Google name. */
  put(location: string, id: string, review: { name?: string; anonymous?: boolean; stars?: GbpReview["starRating"]; comment?: string; at?: number }): string;
};

/** Google's error body for a status (google.rpc.Status, with ErrorInfo when a reason is given, and its metadata). */
export const googleError = (code: number, status: string, reason?: string, metadata?: Record<string, string>) => ({
  error: {
    code,
    status,
    message: "Error from the mock",
    details: reason ? [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason, domain: "googleapis.com", ...(metadata && { metadata }) }] : [],
  },
});
/** Google's answer for a project whose quota is 0 queries a minute (before approval): RATE_LIMIT_EXCEEDED with quota_limit_value "0". */
export const zeroQuota = () => googleError(429, "RESOURCE_EXHAUSTED", "RATE_LIMIT_EXCEEDED", { quota_limit_value: "0", quota_metric: "mybusiness.googleapis.com/default_requests" });

const STARS = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 } as const;

export async function startGbpMock(options: { port?: number; clientId: string; clientSecret: string }): Promise<GbpMock> {
  const holder: { mock?: GbpMock } = {};

  const route = async (request: IncomingMessage, response: ServerResponse, path: string): Promise<boolean> => {
    if (!/^\/v(1|4)\/accounts/.test(path)) return false;
    const mock = holder.mock!;
    const answer = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json; charset=UTF-8" });
      response.end(JSON.stringify(body));
      return true;
    };
    const token = /^Bearer (\S+)$/.exec(request.headers.authorization ?? "")?.[1] ?? "";
    if (!mock.accessTokens.includes(token)) return answer(401, googleError(401, "UNAUTHENTICATED"));
    if (mock.quota === "zero") return answer(429, zeroQuota());
    const query = Object.fromEntries(new URL(request.url ?? "/", "http://mock.invalid").searchParams);

    let match: RegExpExecArray | null;
    if (request.method === "PUT" && (match = /^\/v4\/(accounts\/\d+\/locations\/\d+)\/reviews\/([^/]+)\/reply$/.exec(path))) {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "null") as { comment?: unknown } | null;
      const name = `${match[1]}/reviews/${match[2]}`;
      mock.replies.push({ review: name, body });
      if (mock.dropNextReply) {
        mock.dropNextReply = false;
        request.socket.destroy();
        return true;
      }
      const fail = mock.failNext.shift();
      if (fail) return answer(fail.status, fail.body);
      const review = mock.reviews.get(match[1]!)?.find((r) => r.name === name);
      if (!review) return answer(404, googleError(404, "NOT_FOUND"));
      if (typeof body?.comment !== "string" || Buffer.byteLength(body.comment) > 4096) return answer(400, googleError(400, "INVALID_ARGUMENT"));
      review.reviewReply = { comment: body.comment, updateTime: new Date().toISOString(), reviewReplyState: "PENDING" };
      if (mock.loseNextReply) {
        mock.loseNextReply = false;
        request.socket.destroy();
        return true;
      }
      return answer(200, review.reviewReply);
    }
    if (request.method !== "GET") return answer(404, googleError(404, "NOT_FOUND"));
    const fail = mock.failNext.shift();
    if (fail) return answer(fail.status, fail.body);

    if (path === "/v1/accounts") return answer(200, { accounts: mock.accounts.map((a) => ({ name: a.name, accountName: "Owner", type: "PERSONAL" })) });
    if ((match = /^\/v1\/(accounts\/\d+)\/locations$/.exec(path))) {
      if (!query.readMask) return answer(400, googleError(400, "INVALID_ARGUMENT"));
      const account = mock.accounts.find((a) => a.name === match![1]);
      return answer(200, {
        locations: (account?.locations ?? []).map((l) => ({
          name: l.name,
          title: l.title,
          storefrontAddress: { addressLines: ["1 Main St"], locality: "Springfield" },
          metadata: { hasVoiceOfMerchant: l.verified !== false, newReviewUri: `https://search.google.com/local/writereview?placeid=${l.name.slice(10)}` },
        })),
      });
    }
    if ((match = /^\/v4\/(accounts\/\d+\/locations\/\d+)\/reviews$/.exec(path))) {
      mock.lists.push({ location: match[1]!, query });
      if (query.orderBy !== "updateTime desc") return answer(400, googleError(400, "INVALID_ARGUMENT"));
      const size = Math.min(Number(query.pageSize ?? 50) || 50, 50);
      const all = [...(mock.reviews.get(match[1]!) ?? [])].sort((a, b) => Date.parse(b.updateTime) - Date.parse(a.updateTime));
      const from = Number(query.pageToken ?? 0);
      const page = all.slice(from, from + size);
      const rated = all.filter((r) => r.starRating in STARS);
      return answer(200, {
        ...(page.length && { reviews: page }),
        ...(rated.length && { averageRating: rated.reduce((sum, r) => sum + STARS[r.starRating as keyof typeof STARS], 0) / rated.length }),
        totalReviewCount: all.length,
        ...(from + size < all.length && { nextPageToken: String(from + size) }),
      });
    }
    if ((match = /^\/v4\/(accounts\/\d+\/locations\/\d+)\/reviews\/([^/]+)$/.exec(path))) {
      const name = `${match[1]}/reviews/${match[2]}`;
      mock.gets.push(name);
      if (mock.gets.length > mock.failGetsAfter) return answer(500, googleError(500, "INTERNAL"));
      const review = mock.reviews.get(match[1]!)?.find((r) => r.name === name);
      return review ? answer(200, review) : answer(404, googleError(404, "NOT_FOUND"));
    }
    return answer(404, googleError(404, "NOT_FOUND"));
  };

  const google = await startGoogleMock({ ...options, route });
  const mock: GbpMock = Object.assign(google, {
    accounts: [] as GbpMock["accounts"],
    reviews: new Map<string, GbpReview[]>(),
    lists: [] as GbpMock["lists"],
    replies: [] as GbpMock["replies"],
    gets: [] as string[],
    quota: "approved" as const,
    failNext: [] as GbpMock["failNext"],
    loseNextReply: false,
    dropNextReply: false,
    failGetsAfter: Number.POSITIVE_INFINITY,
    put(location: string, id: string, review: { name?: string; anonymous?: boolean; stars?: GbpReview["starRating"]; comment?: string; at?: number }) {
      const name = `${location}/reviews/${id}`;
      const list = mock.reviews.get(location) ?? [];
      const old = list.find((r) => r.name === name);
      const at = new Date(review.at ?? Date.now()).toISOString();
      const next: GbpReview = {
        name,
        reviewId: id,
        reviewer: review.anonymous ? { isAnonymous: true } : { displayName: review.name ?? "A Customer", isAnonymous: false },
        starRating: review.stars ?? "FIVE",
        ...(review.comment !== undefined && { comment: review.comment }),
        createTime: old?.createTime ?? at,
        updateTime: at,
        ...(old?.reviewReply && { reviewReply: old.reviewReply }),
      };
      mock.reviews.set(location, [...list.filter((r) => r.name !== name), next]);
      return name;
    },
  });
  holder.mock = mock;
  return mock;
}
