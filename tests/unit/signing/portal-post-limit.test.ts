import { expect, test } from "vitest";
import { POSTS_PER_MINUTE, portalPostTooMany } from "@/lib/signing/link";

const post = (ip: string) => new Request("http://test/d/x/code", { method: "POST", headers: { "x-forwarded-for": ip } });

// F1 (fix round 3 security check): the portal's post budget is per token, so the holder of an old, locked token cannot use up the applicant's
// fresh token of the same link (guesses are capped per link in the database); the per-address budget stays
test("a token's posts past its minute budget do not slow another token of the same link", () => {
  for (let n = 0; n < POSTS_PER_MINUTE; n += 1) expect(portalPostTooMany("old-token-f1", post(`203.0.113.${n}`))).toBe(false);
  expect(portalPostTooMany("old-token-f1", post("203.0.113.200"))).toBe(true);
  expect(portalPostTooMany("fresh-token-f1", post("198.51.100.7"))).toBe(false);
});
