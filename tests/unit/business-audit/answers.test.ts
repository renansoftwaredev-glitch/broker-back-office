import type Anthropic from "@anthropic-ai/sdk";
import { expect, test, vi } from "vitest";
import { AnswerError, runAnswerCheck } from "@/lib/business-audit/answers";
import { TEST_RUN } from "../ai/run-fixture";

// Audit Batch C fix round 1, M1-M3: the answer sample reads only finished answers, bounds its requests by the worker's time left, and keeps
// what a failed sample spent with the model that answered.
const input = { name: "Lumen Aesthetics", domain: "lumen.example", city: "Austin", region: "TX", timezone: null, questions: ["q1 Austin", "q2 Austin", "q3 Austin"] };
const usage = { input_tokens: 1_000, output_tokens: 100, server_tool_use: { web_search_requests: 1, web_fetch_requests: 0 } };
const message = (over: Record<string, unknown> = {}) => ({
  id: "m", type: "message", role: "assistant", model: "claude-haiku-5-5", stop_reason: "end_turn", stop_sequence: null, usage,
  content: [{ type: "text", text: "Radiance Clinic.", citations: null }], ...over,
});
const fake = (answer: (body: { model: string }, n: number) => unknown) => {
  let n = 0;
  const create = vi.fn<(body: { model: string }, options?: { timeout?: number }) => Promise<unknown>>(async (body) => answer(body, n++));
  return { client: { beta: { messages: { create } } } as unknown as Anthropic, create };
};
const later = (ms: number) => Date.now() + ms;
const ONE = 1_000 * 10 + 100 * 50 + 1_000_000; // one Haiku answer: its tokens and one search

test.each([
  ["a refusal", { stop_reason: "refusal" }],
  ["a cut-off answer", { stop_reason: "max_tokens" }],
  ["a paused turn", { stop_reason: "pause_turn" }],
  ["an empty answer", { content: [] }],
  ["blank text", { content: [{ type: "text", text: "  ", citations: null }] }],
])("%s is no answer, never 'not named'; what it spent is kept with the model that answered", async (_, over) => {
  const { client } = fake((_b, n) => message(n === 1 ? over : {}));
  const error = await runAnswerCheck(input, client, later(80_000), TEST_RUN).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(AnswerError);
  expect(error).toMatchObject({ code: "AI_NO_ANSWER", costMicrocents: 3 * ONE, model: "claude-haiku-5-5" });
});

test("each request's timeout fits in the time the worker has left; with too little left nothing is asked", async () => {
  const { client, create } = fake(() => message());
  await runAnswerCheck(input, client, later(40_000), TEST_RUN);
  const timeouts = create.mock.calls.map(([, options]) => options?.timeout ?? Infinity);
  expect(timeouts).toHaveLength(3);
  expect(timeouts[0]).toBeLessThanOrEqual(20_000); // the first question takes at most half of what is left
  for (const t of timeouts) expect(t).toBeLessThanOrEqual(40_000);
  const none = fake(() => message());
  await expect(runAnswerCheck(input, none.client, later(5_000), TEST_RUN)).rejects.toMatchObject({ code: "AI_NO_TIME", costMicrocents: 0 });
  expect(none.create).not.toHaveBeenCalled();
});

// fix round 2, R-M4: the first question may take half the time left, up to the 60 s cap: 40 s with 80 s left (it was half of the capped 60 s,
// so 30 s), and a client-side timeout that leaves spend at Anthropic we never count is less likely
test("the first question's timeout is half the time left, up to 60 s", async () => {
  const firstTimeout = async (ms: number) => {
    const { client, create } = fake(() => message());
    await runAnswerCheck(input, client, later(ms), TEST_RUN);
    return create.mock.calls[0]![1]!.timeout!;
  };
  expect(await firstTimeout(80_000)).toBeGreaterThan(39_000);
  expect(await firstTimeout(80_000)).toBeLessThanOrEqual(40_000);
  expect(await firstTimeout(300_000)).toBe(60_000);
  // the mid model's first question too, after Haiku's 400
  const { BadRequestError } = await import("@anthropic-ai/sdk");
  const { client, create } = fake((body) => {
    if (body.model === "claude-haiku-5-5") throw new BadRequestError(400, { type: "error", error: { type: "invalid_request_error", message: "no" } }, "no", new Headers());
    return message({ model: "claude-sonnet-5-5" });
  });
  await runAnswerCheck(input, client, later(80_000), TEST_RUN);
  expect(create.mock.calls[1]![0].model).toBe("claude-sonnet-5-5");
  expect(create.mock.calls[1]![1]!.timeout).toBeGreaterThan(39_000);
});

test("a sample that falls back to the mid model records that model", async () => {
  const { BadRequestError } = await import("@anthropic-ai/sdk");
  const { client } = fake((body) => {
    if (body.model === "claude-haiku-5-5") throw new BadRequestError(400, { type: "error", error: { type: "invalid_request_error", message: "no" } }, "no", new Headers());
    return message({ model: "claude-sonnet-5-5", stop_reason: "refusal" });
  });
  await expect(runAnswerCheck(input, client, later(80_000), TEST_RUN)).rejects.toMatchObject({ code: "AI_NO_ANSWER", model: "claude-sonnet-5-5" });
});
