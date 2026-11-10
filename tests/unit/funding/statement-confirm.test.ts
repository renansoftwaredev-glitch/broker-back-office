// Task F1-2h, C471 (funding spec §16.4, m6): statement_figures keeps the proposal each confirmation was made against, so the proposal
// confirmStatementFigure hands the definer must be the server's own, worked out from the deal's saved periods, and null when the statements
// propose no number: never a value the browser sends.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
const proposal = vi.hoisted(() => ({ nsfs: null as number | null }));
vi.mock("@/lib/funding/statements", async (original) => ({
  ...(await original<typeof import("@/lib/funding/statements")>()),
  proposeFigures: () => ({ figures: { nsfs_90d: { key: "nsfs_90d", value: proposal.nsfs, sources: [] } } }),
}));

import { confirmStatementFigure } from "@/lib/actions/statements";
import { fake } from "../actions/fake-supabase";

beforeEach(() => {
  fake.reset();
  fake.ok("statement_reads.select", []);
  fake.ok("rpc.statement_figure_confirm", null);
});
const SEEN = "2026-11-10T06:00:00.000Z";

test("C471: the definer gets the server's proposal (2) and whether the value corrects it, whatever the browser adds", async () => {
  proposal.nsfs = 2;
  const tampered = { proposed: 9, corrected: false } as object;
  expect(await confirmStatementFigure({ opportunity_id: 13, key: "nsfs_90d", value: 4, note: "Two more on page 3", seen_at: SEEN, ...tampered })).toEqual({ ok: true, data: { confirmed: true } });
  expect(fake.one("rpc.statement_figure_confirm").payload).toEqual({
    p_opportunity_id: 13, p_key: "nsfs_90d", p_value: 4, p_proposed: 2, p_corrected: true, p_note: "Two more on page 3", p_seen_at: SEEN,
  });
});

test("C471: when the statements propose no number, the proposal kept is null and a typed value is a correction", async () => {
  proposal.nsfs = null;
  expect(await confirmStatementFigure({ opportunity_id: 13, key: "nsfs_90d", value: 1, note: "", seen_at: SEEN })).toEqual({ ok: true, data: { confirmed: true } });
  expect(fake.one("rpc.statement_figure_confirm").payload).toMatchObject({ p_proposed: null, p_corrected: true });
});
