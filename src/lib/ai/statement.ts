// F1-3a stub (failing first): replaced by the reader's call.
import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import type { AiUsage } from "./step";
const todo = (): never => {
  throw new Error("not built");
};
export type StatementModel = "claude-sonnet-5-5" | "claude-haiku-5-5";
export type ReadPeriod = {
  account_last4: string | null;
  period_start: string;
  period_end: string;
  beginning: { cents: number; page: number } | null;
  ending: { cents: number; page: number } | null;
  deposits: { cents: number; page: number } | null;
  withdrawals: { cents: number; page: number } | null;
  daily_balances: { date: string; cents: number; page: number }[];
  non_sales: { date: string; cents: number; reason: "own_account_transfer" | "loan_or_advance" | "refund_or_reversal" | "other"; page: number }[];
  nsf: { date: string; cents: number; page: number }[];
  lender_payments: { date: string; cents: number; payee: string; page: number }[];
};
export type StatementAnswer = { is_bank_statement: boolean; unreadable_pages: number[]; periods: ReadPeriod[] };
export const STATEMENT_MODEL: StatementModel = "claude-sonnet-5-5";
export const STATEMENT_MAX_TOKENS = 0;
export const STATEMENT_TIMEOUT_MS = 0;
export const PAGE_TOKENS_MAX = 0;
export const STATEMENT_SYSTEM = "";
export const statementReaderBlocked = (_facts: { lenderHub: boolean; used_microcents: number; cap_cents: number }, _client?: Anthropic): string | null => todo();
export const parseAmount = (_text: string): number | null => todo();
export const checkAnswer = (_raw: unknown, _pages: number): StatementAnswer | null => todo();
export const timeoutUsage = (_pages: number, _model?: StatementModel): AiUsage => todo();
export const readStatement = async (_p: { pdf: Uint8Array; pageCount: number; client?: Anthropic; model?: StatementModel }): Promise<{ answer: StatementAnswer; usage: AiUsage }> => todo();
