// Task 92 (C81, Task 48 review M4): a delivery that fails the same way on every retry (SQLSTATE class 22 data or 23 constraint) answers 200,
// so the provider does not burn its retries and switch the webhook off, and still counts under "app" for the health check.
import { afterEach, expect, test, vi } from "vitest";

const outcomes = vi.hoisted(() => [] as [string, string, boolean][]);
vi.mock("next/server", () => ({ after: (write: () => unknown) => void write() }));
vi.mock("@/lib/monitoring/record", () => ({ recordWebhookOutcome: async (provider: string, account: string, refused: boolean) => void outcomes.push([provider, account, refused]) }));

import { failedInside, retryRepeats, watched } from "@/lib/monitoring/webhooks";

const reply = (status: number) => new Response(null, { status });
afterEach(() => void outcomes.splice(0));

test("only data and constraint failures repeat on a retry", () => {
  for (const code of ["DB_23514", "DB_23505", "DB_22001", "DB_22P02", "DB_23P01"]) expect(retryRepeats(code)).toBe(true);
  for (const code of ["DB_40001", "DB_40P01", "DB_57014", "DB_08006", "DB_P0001", "DB_CR020", "DB_unknown", "UNEXPECTED", "STRIPE_HTTP_500", "23514"]) expect(retryRepeats(code)).toBe(false);
});

test("a failure answers 500, or 200 when a retry repeats it; either counts under app, and a plain 200 clears it", async () => {
  expect(failedInside("DB_40001", reply).status).toBe(500);
  expect(failedInside("DB_23514", reply).status).toBe(200);

  const route = watched("stripe", async (code: string | null) => (code ? failedInside(code, reply) : reply(200)));
  expect((await route("DB_23514")).status).toBe(200);
  expect((await route("DB_40001")).status).toBe(500);
  expect((await route(null)).status).toBe(200);
  expect(outcomes).toEqual([
    ["stripe", "app", true],
    ["stripe", "app", true],
    ["stripe", "app", false],
  ]);

  // a route that clears the streak itself (clears: false) still counts the 200 that hides a failure
  const own = watched("authorize_net", async () => failedInside("DB_22001", reply), false);
  expect((await own()).status).toBe(200);
  expect(outcomes.at(-1)).toEqual(["authorize_net", "app", true]);
});
