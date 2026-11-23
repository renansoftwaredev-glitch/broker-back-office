// Task AIO-1 Part A: a run ledger for door tests (no database). `off` is the client's AI switched off: begin refuses as ai_run_begin does.
import { vi } from "vitest";
import { AI_RUN } from "@/lib/ai/run-brand";
import { AiError, type AiRun, type AiRunEnd } from "@/lib/ai/step";

export function testRun(opts: { off?: boolean } = {}) {
  const begun: string[] = [];
  const ends: AiRunEnd[] = [];
  const run: AiRun = {
    [AI_RUN]: true, // AIO-1 fix round 2: AiRun is nominal; tests take its brand (the pin keeps it out of src)
    begin: vi.fn(async (model: string) => {
      if (opts.off) throw new AiError("AI_OFF");
      begun.push(model);
      return async (end: AiRunEnd) => void ends.push(end);
    }),
  };
  return { run, begun, ends };
}

/** A ledger that records nothing, for tests about something else. */
export const TEST_RUN: AiRun = { [AI_RUN]: true, begin: async () => async () => {} };
