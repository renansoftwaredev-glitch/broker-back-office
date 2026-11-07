// F1-3a stub (failing first): replaced by the accuracy check.
import type Anthropic from "@anthropic-ai/sdk";
import type { AiUsage } from "@/lib/ai/step";
import type { StatementModel } from "@/lib/ai/statement";
import type { Truth } from "./statement-fixtures";
const todo = (): never => {
  throw new Error("not built");
};
export type Fixture = { name: string; truth: Truth; bytes: Uint8Array };
export type FixtureResult = { name: string; expect: string; outcome: string; wrongValues: string[]; wrongPages: string[]; flags: string[]; missingFlags: string[]; usage: AiUsage | null };
export const PROMPT_TOKENS = 0;
export const loadFixtures = (_dir?: string): Fixture[] => todo();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const standIn = (_fixtures: Fixture[], _edit?: (name: string, answer: any) => unknown): Anthropic => todo();
export const runEval = async (_fixtures: Fixture[], _opts: { model: StatementModel; client?: Anthropic }): Promise<FixtureResult[]> => todo();
export const barProblems = (_results: FixtureResult[]): string[] => todo();
export const costEstimate = (_fixtures: Fixture[]): { rows: { name: string; pages: number; input: number; output: number }[]; models: { model: StatementModel; expected: number; atMost: number }[] } => todo();
export const cliOptions = (_argv: string[]): { mode: "DRY" | "LIVE"; models: StatementModel[] } | { usage: string } => todo();
