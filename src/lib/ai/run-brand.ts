// AIO-1 fix round 2 (security L2, EN1012): AiRun's brand. TypeScript takes a value as an AiRun (step.ts) only when it holds this symbol, and
// only run.ts (aiRun, scriptRun) and step.ts (the type) load it, so no other file can write a run: not a class, a literal or a wrapper's.
// tests/unit/ai/funding-input.test.ts pins who loads it; tests/unit/ai/run-nominal.test.ts shows TypeScript refusing hand-made runs.
export const AI_RUN: unique symbol = Symbol("AiRun");
