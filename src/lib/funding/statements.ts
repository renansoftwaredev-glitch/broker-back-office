// F1-3a stub (failing first): replaced by the reader's core.
import type { StatementAnswer } from "@/lib/ai/statement";
const todo = (): never => {
  throw new Error("not built");
};
export type PageScan = { page: number; text: boolean; nsf: boolean; lender: boolean; tiny: boolean; instructions: boolean };
export type Changed = "modified_later" | "saved_again" | "editing_tool";
export type FlagKind = string;
export type Flag = { kind: FlagKind; page: number | null; detail: string };
export type Position = { payee: string; cadence: "daily" | "weekly" | "other"; typical_cents: number; count: number; first_date: string; last_date: string; pages: number[] };
export type StatementPeriod = {
  account_last4: string | null; period_start: string; period_end: string;
  beginning_cents: number | null; beginning_page: number | null; ending_cents: number | null; ending_page: number | null;
  deposits_cents: number | null; deposits_page: number | null; withdrawals_cents: number | null; withdrawals_page: number | null;
  non_sales_cents: number; non_sales_pages: number[]; balance_sum_cents: number; balance_days: number; balance_pages: number[];
  lowest_balance_cents: number | null; nsf_dates: string[]; nsf_pages: number[]; negative_dates: string[]; negative_pages: number[];
  positions: Position[]; unread_pages: number[];
};
export type SavedPeriod = StatementPeriod & { read_id: number; file: string; file_sha256: string; page_count: number; pages_scanned: number[] };
type Figure = { value: number | null; sources: { read_id: number; file: string; month: string; pages: number[] }[]; periods?: number; days?: number };
type Proposal = {
  figures: Record<"avg_monthly_deposits" | "lowest_monthly_deposits" | "avg_daily_balance" | "nsfs_90d" | "negative_days_90d" | "positions", Figure>;
  open_positions: Omit<Position, "pages">[];
  stacking: { payee: string; first_date: string }[];
  stated: unknown;
  flags: Flag[];
  scanned: unknown[];
};
export const MAX_PAGES = 0;
export const READ_WORDS = { photo: "", locked: "", pages: "", unreadable: "" };
export const FLAG_WORDS: Record<string, string> = {};
export const FUNDER_NAMES: string[] = [];
export const checkPdf = async (_bytes: Uint8Array): Promise<{ ok: true; pageCount: number; sha256: string; changed: Changed[]; scan: PageScan[] } | { ok: false; refusal: string; words: string }> => todo();
export const lineMatches = (_line: string): { nsf: boolean; lender: boolean } => todo();
export const readFailureWords = (_error: unknown): string | null => todo();
export const maskPayee = (_name: string): string => todo();
export const summarizeRead = (_answer: StatementAnswer, _check: { pageCount: number; scan: PageScan[]; changed: Changed[] }): { periods: StatementPeriod[]; flags: Flag[]; pages_scanned: number[] } => todo();
export const proposeFigures = (_periods: SavedPeriod[], _opts?: { statedMonthlyCents?: number | null }): Proposal => todo();
export const pageRanges = (_pages: number[]): string => todo();
