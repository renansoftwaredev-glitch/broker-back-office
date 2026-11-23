// AIO-1 fix round 2 (security L2, EN1012): AiRun is nominal. Every line under a @ts-expect-error below is a hand-made run TypeScript must
// refuse (a class, literals, the review's pass-through wrapper, a swapped begin, a brand of its own); `npm run typecheck` fails the day one
// compiles, as the directive is then unused. The plants sit in a function nobody calls. What the type cannot see (a real run spread with its
// begin swapped, a cast) the door pin catches (funding-input.test.ts, "AiRun is nominal").
import { describe, expect, it } from "vitest";
import { aiRun, scriptRun } from "@/lib/ai/run";
import { AI_RUN } from "@/lib/ai/run-brand";
import { type AiRun, runAiStep } from "@/lib/ai/step";
import type { ScopedDb } from "@/lib/sync/scoped-db";

const accept = (run: AiRun) => run;

export function plants(real: AiRun) {
  class FakeRun {
    async begin() {
      return async () => {};
    }
  }
  // @ts-expect-error a class with begin(), the review's FakeRun
  accept(new FakeRun());
  // @ts-expect-error a literal with a do-nothing begin
  accept({ begin: async () => async () => {} });
  // @ts-expect-error a literal whose begin takes an optional second parameter
  accept({ begin: async (model: string, x?: number) => async () => void [model, x] });
  // @ts-expect-error a symbol of its own is not the brand
  accept({ [Symbol("AiRun")]: true, begin: async () => async () => {} });
  // the review's pass-through wrapper compiles, but only a real run can be handed to it
  const go = (run: AiRun) => runAiStep({ run, kind: "summarize", input: {}, guardrails: [], funding: false, timeZone: "UTC" });
  // @ts-expect-error the wrapper given a hand-made run
  void go(new FakeRun());
  // @ts-expect-error a real run's begin cannot be swapped
  real.begin = async () => async () => {};
  return go(real);
}

describe("AiRun", () => {
  it("is made only by aiRun and scriptRun, each with the brand", async () => {
    const run = aiRun({ rpc: async () => ({ data: 1, error: null }) } as unknown as ScopedDb, "suggest");
    expect(run[AI_RUN]).toBe(true);
    expect(scriptRun()[AI_RUN]).toBe(true);
    // scriptRun records nothing and asks no switch: its finish takes the result and drops it
    const finish = await scriptRun().begin("claude-haiku-5-5");
    await expect(finish({ status: "ok", model: "claude-haiku-5-5", tokens: { input: 1, output: 1 }, costMicrocents: 1, code: null })).resolves.toBeUndefined();
  });
});
