import { expect, test } from "vitest";
import { loadAllPacks } from "@/lib/packs/load";
import prices from "@/lib/proposals/software-prices.json";
import { draftSchema, parseFigure, prefillDraft, type DraftTool, type MissedCallTest, type ProposalDraft, type RoiPack } from "@/lib/proposals/draft";
import { TEXT_BACK } from "@/lib/proposals/modules";

const pack = (key: string): RoiPack => ({ key, name: key === "hvac" ? "HVAC" : key, version: 1, roi: loadAllPacks().find((p) => p.key === key)!.roi! });
const empty = () => prefillDraft({ business: "", person: "", custom: {} }, []);
const parse = (over: Partial<ProposalDraft>) => draftSchema.safeParse({ ...empty(), ...over });
const messages = (over: Partial<ProposalDraft>) => { const r = parse(over); return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`); };
const tool = (over: Partial<DraftTool> = {}): DraftTool => ({ catalog_id: null, name: "Jobber", plan: "Grow", quantity: 1, monthly: null, modules: ["crm"], ...over });

test("parseFigure: counts, shares as percents, money as cents, blank keeps the benchmark", () => {
  expect(parseFigure("count", "500")).toEqual({ ok: true, value: 500 });
  expect(parseFigure("share", "14")).toEqual({ ok: true, value: 0.14 });
  expect(parseFigure("money", "349.99")).toEqual({ ok: true, value: 34_999 });
  expect(parseFigure("hours", " ")).toEqual({ ok: true, value: null });
  expect(parseFigure("share", "120")).toEqual({ ok: false, error: "Use a percent from 0 to 100" });
  expect(parseFigure("money", "3.999")).toEqual({ ok: false, error: "Enter an amount like 350 or 349.99" });
  expect(parseFigure("count", "-3")).toEqual({ ok: false, error: "Enter a number, 0 or more" });
});
test("parseFigure: edges", () => {
  expect(parseFigure("share", "0")).toEqual({ ok: true, value: 0 });
  expect(parseFigure("share", "100")).toEqual({ ok: true, value: 1 });
  expect(parseFigure("share", "33.3")).toEqual({ ok: true, value: 0.333 }); // read from the digits, no floating-point drift
  expect(parseFigure("share", "100.1")).toEqual({ ok: false, error: "Use a percent from 0 to 100" });
  expect(parseFigure("share", "-1")).toEqual({ ok: false, error: "Use a percent from 0 to 100" });
  expect(parseFigure("hours", "7.5")).toEqual({ ok: true, value: 7.5 });
  expect(parseFigure("count", "0")).toEqual({ ok: true, value: 0 });
  for (const bad of ["abc", "1e3", "1,00", "1,0000", "1.2.3", "5.", ".5", "Infinity", "$5", "9".repeat(400)]) {
    expect(parseFigure("count", bad), bad).toEqual({ ok: false, error: "Enter a number, 0 or more" });
    expect(parseFigure("share", bad), bad).toEqual({ ok: false, error: "Use a percent from 0 to 100" });
  }
  expect(parseFigure("money", "0")).toEqual({ ok: true, value: 0 });
  expect(parseFigure("money", "-5")).toEqual({ ok: false, error: "Enter an amount like 350 or 349.99" });
});
test("parseFigure: a $ before money, a % after a share and well-formed thousands commas", () => {
  expect(parseFigure("money", " $1,349.99 ")).toEqual({ ok: true, value: 134_999 });
  expect(parseFigure("money", "$ 350")).toEqual({ ok: true, value: 35_000 });
  expect(parseFigure("count", "1,000")).toEqual({ ok: true, value: 1000 });
  expect(parseFigure("hours", "12,345.5")).toEqual({ ok: true, value: 12_345.5 });
  expect(parseFigure("share", "14%")).toEqual({ ok: true, value: 0.14 });
  expect(parseFigure("share", " 33.3 % ")).toEqual({ ok: true, value: 0.333 });
  expect(parseFigure("share", "100%")).toEqual({ ok: true, value: 1 });
  expect(parseFigure("share", "120%")).toEqual({ ok: false, error: "Use a percent from 0 to 100" });
  expect(parseFigure("share", "14%%")).toEqual({ ok: false, error: "Use a percent from 0 to 100" });
  expect(parseFigure("count", "14%")).toEqual({ ok: false, error: "Enter a number, 0 or more" });
  for (const bad of ["1,00", "1,0000", "1.2.3", "$", "$$5", "1 000", "$-5"]) expect(parseFigure("money", bad), bad).toEqual({ ok: false, error: "Enter an amount like 350 or 349.99" });
});

test("prefillDraft takes the deal's company, contact, industry, locations and its two figures, each as the prospect's own", () => {
  const draft = prefillDraft({ business: "Hartley HVAC", person: "Pat Hartley", custom: { industry: "HVAC", locations: 2, monthly_inbound_calls: 500, average_job_value: 35_000 } }, [pack("hvac")]);
  expect(draft).toMatchObject({ prepared_for: { business: "Hartley HVAC", person: "Pat Hartley" }, pack_key: "hvac", locations: 2,
    figures: { inbound_calls_per_month: { value: "500", basis: "business" }, value_of_a_recovered_job: { value: "350.00", basis: "business" } },
    option_a: "growth", include_options: true, show_wage: false, tools: [], show_estimates: {}, note: "", staff_hours: "", gross_margin: "",
    missed_call_test: { date: "", placed: "", answered: "", recording_url: "" } });
  expect(prefillDraft({ business: "", person: "", custom: { industry: "Other", locations: 0 } }, [pack("hvac")])).toMatchObject({ pack_key: null, locations: 1, figures: {} });
  expect(draftSchema.safeParse(draft).success).toBe(true);
});
test("prefillDraft keeps a free price of 0 and skips values it cannot trust", () => {
  const p = (custom: Record<string, unknown>) => prefillDraft({ business: "B", person: "P", custom: { industry: "HVAC", ...custom } }, [pack("hvac")]);
  expect(p({ monthly_inbound_calls: 0, average_job_value: 0 }).figures).toEqual({ inbound_calls_per_month: { value: "0", basis: "business" }, value_of_a_recovered_job: { value: "0.00", basis: "business" } });
  expect(p({ monthly_inbound_calls: "500", average_job_value: "350" }).figures).toEqual({}); // text is not a number
  expect(p({ monthly_inbound_calls: -1, average_job_value: -100 }).figures).toEqual({});
  expect(p({ monthly_inbound_calls: 12.5, average_job_value: 35_000.5 }).figures).toEqual({}); // counts and cents are whole
  expect(p({ monthly_inbound_calls: Number.NaN, average_job_value: Number.MAX_SAFE_INTEGER + 2 }).figures).toEqual({});
  expect(p({ monthly_inbound_calls: null, average_job_value: undefined }).figures).toEqual({});
  expect(p({ locations: 100 }).locations).toBe(100);
  expect(p({ locations: 101 }).locations).toBe(1);
  expect(p({ locations: 1.5 }).locations).toBe(1);
  expect(p({ locations: "3" }).locations).toBe(1);
  expect(p({ industry: ["HVAC"] }).pack_key).toBeNull();
  expect(prefillDraft({ business: "x".repeat(300), person: "y".repeat(300), custom: {} }, []).prepared_for).toEqual({ business: "x".repeat(200), person: "y".repeat(200) });
});
test("a prefilled draft never writes back to the deal", () => {
  const custom = { industry: "HVAC", monthly_inbound_calls: 500 };
  const before = JSON.stringify(custom);
  prefillDraft({ business: "B", person: "P", custom }, [pack("hvac")]);
  expect(JSON.stringify(custom)).toBe(before);
});

test("draftSchema limits: 1–100 locations, a 600-character note, 30 tools", () => {
  expect(parse({}).success).toBe(true);
  expect(draftSchema.safeParse({ ...empty(), extra: 1 }).success).toBe(false); // strict
  expect(parse({ locations: 1 }).success).toBe(true);
  expect(parse({ locations: 100 }).success).toBe(true);
  for (const locations of [0, 101, 1.5, -1]) expect(parse({ locations }).success, String(locations)).toBe(false);
  expect(parse({ note: "x".repeat(600) }).success).toBe(true);
  expect(messages({ note: "x".repeat(601) })).toEqual(["note: Use 600 characters or fewer"]);
  expect(parse({ tools: Array.from({ length: 30 }, () => tool()) }).success).toBe(true);
  expect(parse({ tools: Array.from({ length: 31 }, () => tool()) }).success).toBe(false);
  expect(parse({ prepared_for: { person: "x".repeat(200), business: "y".repeat(200) } }).success).toBe(true);
  expect(parse({ prepared_for: { person: "x".repeat(201), business: "" } }).success).toBe(false);
  expect(parse({ staff_hours: "x".repeat(21) }).success).toBe(false);
  expect(parse({ gross_margin: "x".repeat(21) }).success).toBe(false);
  expect(parse({ option_a: "starter" as "growth" }).success).toBe(false);
  expect(parse({ show_wage: "yes" as unknown as boolean }).success).toBe(false);
});
test("draftSchema tools: quantity 1–500, names up to 120, at most 3 modules, a price as text or null", () => {
  for (const quantity of [1, 500]) expect(parse({ tools: [tool({ quantity })] }).success, String(quantity)).toBe(true);
  for (const quantity of [0, 501, 1.5]) expect(parse({ tools: [tool({ quantity })] }).success, String(quantity)).toBe(false);
  expect(parse({ tools: [tool({ name: "x".repeat(120), plan: "y".repeat(120), monthly: "z".repeat(20), catalog_id: "jobber-grow" })] }).success).toBe(true);
  expect(parse({ tools: [tool({ name: "x".repeat(121) })] }).success).toBe(false);
  expect(parse({ tools: [tool({ plan: "y".repeat(121) })] }).success).toBe(false);
  expect(parse({ tools: [tool({ monthly: "z".repeat(21) })] }).success).toBe(false);
  expect(parse({ tools: [tool({ monthly: "" })] }).success).toBe(false);
  expect(parse({ tools: [tool({ monthly: "  " })] }).success).toBe(false);
  expect(parse({ tools: [tool({ monthly: "25.50" })] }).success).toBe(true);
  expect(parse({ tools: [tool({ modules: ["crm", "inbox", "ai_agents"] })] }).success).toBe(true);
  expect(parse({ tools: [tool({ modules: ["crm", "inbox", "ai_agents", "campaigns"] })] }).success).toBe(false);
  expect(parse({ tools: [tool({ modules: ["nope" as "crm"] })] }).success).toBe(false);
  expect(parse({ tools: [{ ...tool(), extra: 1 } as DraftTool] }).success).toBe(false);
});

test("a tool the person typed in needs a name; a catalog tool takes its name from the catalog", () => {
  expect(messages({ tools: [tool({ name: "" })] })).toEqual(["tools.0.name: Name this tool"]);
  expect(messages({ tools: [tool(), tool({ name: "   " })] })).toEqual(["tools.1.name: Name this tool"]);
  expect(parse({ tools: [tool({ catalog_id: "jobber-grow", name: "", plan: "" })] }).success).toBe(true);
});
test("a draft built like the plan's fixtures parses: catalog tools with blank name and plan", () => {
  const draft = { ...empty(), pack_key: "hvac", tools: [tool({ catalog_id: "jobber-grow", name: "", plan: "", quantity: 3 }), tool({ catalog_id: "housecall-pro-essentials", name: "", plan: "", monthly: "79.00", modules: ["crm", "inbox"] })] };
  expect(draftSchema.safeParse(draft).success).toBe(true);
});
test("PG8: a figure is the prospect's own, stored with its basis; up to 40, 20 characters each", () => {
  const own = (value: string) => ({ value, basis: "business" as const });
  expect(parse({ figures: { inbound_calls_per_month: own("500"), cost_per_hour: own("35.50") } }).success).toBe(true);
  expect(parse({ figures: { a: own("x".repeat(20)) } }).success).toBe(true);
  expect(parse({ figures: { a: own("x".repeat(21)) } }).success).toBe(false);
  const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`input_${i}`, own("1")]));
  expect(parse({ figures: many(40) }).success).toBe(true);
  expect(parse({ figures: many(41) }).success).toBe(false);
  expect(parse({ figures: { a: { value: "5", basis: "assumption" } } as unknown as ProposalDraft["figures"] }).success).toBe(false); // only the prospect's own figure is stored
  expect(parse({ figures: { a: { value: "5" } } as unknown as ProposalDraft["figures"] }).success).toBe(false);
  expect(parse({ figures: { a: "5" } as unknown as ProposalDraft["figures"] }).success).toBe(false);
  expect(parse({ figures: { "Bad Key": own("5") } }).success).toBe(false);
});
test("PG5b: a per-estimate switch shows an assumption-based estimate; nothing is shown by default", () => {
  expect(empty().show_estimates).toEqual({});
  expect(parse({ show_estimates: { missed_call_revenue: true, no_show_savings: false } }).success).toBe(true);
  expect(parse({ show_estimates: { a: "yes" } as unknown as ProposalDraft["show_estimates"] }).success).toBe(false);
  expect(parse({ show_estimates: Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`e_${i}`, true])) }).success).toBe(false);
});

// Task 93 (EN179): missed-call text-back is available, so a proposal may name it (TEXT_BACK_CLEARED)
test("text-back is accepted in the note, the names and the tools", () => {
  expect(messages({ note: "We text back every caller." })).toEqual([]);
  expect(messages({ prepared_for: { person: "Pat", business: "Text-back Co" } })).toEqual([]);
  expect(messages({ tools: [tool({ name: "Text‑back app" }), tool({ plan: "text back" })] })).toEqual([]);
});
test("no tool in the price catalog is refused by the text-back rule", () => {
  const rows = prices as { id: string; tool: string; plan: string }[];
  expect(rows.filter((r) => TEXT_BACK.test(r.tool) || TEXT_BACK.test(r.plan)).map((r) => r.id)).toEqual([]);
});

test("the missed-call test is all three or none, answered at most placed, with an optional https recording", () => {
  const base = prefillDraft({ business: "", person: "", custom: {} }, []);
  const t = (over: Partial<MissedCallTest>) => draftSchema.safeParse({ ...base, missed_call_test: { ...base.missed_call_test, ...over } });
  expect(t({}).success).toBe(true);
  expect(t({ date: "2026-10-07", placed: "10", answered: "4" }).success).toBe(true);
  expect(t({ date: "2026-10-07", placed: "10", answered: "4", recording_url: "https://example.com/rec.mp3" }).success).toBe(true);
  for (const [over, message] of [
    [{ date: "2026-10-07" }, "Fill in the date, calls placed and calls answered, or clear all three."],
    [{ date: "2026-10-07", placed: "10", answered: "11" }, "Answered calls cannot be more than calls placed"],
    [{ date: "2026-10-07", placed: "0", answered: "0" }, "Use a whole number from 1 to 1000"],
    [{ date: "2026-10-07", placed: "10", answered: "4", recording_url: "http://example.com/rec.mp3" }, "Use a link that starts with https://"],
  ] as const) { const r = t(over); expect(!r.success && r.error.issues.map((i) => i.message), JSON.stringify(over)).toContain(message); }
});
test("the missed-call test: each blank one errors, a day must exist, 1000 calls is the top, a recording needs the results", () => {
  const base = empty();
  const at = (over: Partial<MissedCallTest>) => { const r = draftSchema.safeParse({ ...base, missed_call_test: { ...base.missed_call_test, ...over } }); return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`); };
  const fill = "Fill in the date, calls placed and calls answered, or clear all three.";
  expect(at({ placed: "10" })).toEqual([`missed_call_test.date: ${fill}`, `missed_call_test.answered: ${fill}`]);
  expect(at({ date: "2026-10-07", answered: "0" })).toEqual([`missed_call_test.placed: ${fill}`]);
  expect(at({ date: "2026-02-30", placed: "10", answered: "4" })).toEqual(["missed_call_test.date: Use a day like 2026-10-07"]);
  expect(at({ date: "07/10/2026", placed: "10", answered: "4" })).toEqual(["missed_call_test.date: Use a day like 2026-10-07"]);
  expect(at({ date: "2026-10-07", placed: "1000", answered: "1000" })).toEqual([]);
  expect(at({ date: "2026-10-07", placed: "1001", answered: "1" })).toEqual(["missed_call_test.placed: Use a whole number from 1 to 1000"]);
  expect(at({ date: "2026-10-07", placed: "10.5", answered: "4" })).toEqual(["missed_call_test.placed: Use a whole number from 1 to 1000"]);
  expect(at({ date: "2026-10-07", placed: "10", answered: "0" })).toEqual([]);
  expect(at({ date: "2026-10-07", placed: "10", answered: "-1" })).toEqual(["missed_call_test.answered: Use a whole number from 0 to 1000"]);
  expect(at({ date: "2026-10-07", placed: "10", answered: "11" })).toEqual(["missed_call_test.answered: Answered calls cannot be more than calls placed"]);
  expect(at({ recording_url: "https://example.com/rec.mp3" })).toEqual(["missed_call_test.recording_url: Add the date, calls placed and calls answered, or clear this link."]);
  expect(at({ date: "2026-10-07", placed: "10", answered: "4", recording_url: `https://example.com/${"a".repeat(500)}` })).toEqual(["missed_call_test.recording_url: Use 500 characters or fewer"]);
});

// Audit Task 14 (spec §10.1): the reviewed audit a draft uses and its gap numbers, at most 6. A stored draft from before has no such key.
test("a stored draft without the audit key still parses; one with it takes a positive audit id and at most 6 gap numbers", () => {
  const before = empty();
  expect("audit" in before).toBe(false); // prefill uses no audit
  expect(draftSchema.safeParse(before).success).toBe(true);
  expect(parse({ audit: null }).success).toBe(true);
  expect(parse({ audit: { id: 9, found: [1, 2, 3, 4, 5, 6] } }).success).toBe(true);
  expect(parse({ audit: { id: 9, found: [1, 2, 3, 4, 5, 6, 7] } }).success).toBe(false);
  for (const bad of [{ id: 0, found: [] }, { id: 9, found: [0] }, { id: 9, found: [1.5] }, { id: 9 }, { id: 9, found: [], extra: true }]) {
    expect(draftSchema.safeParse({ ...before, audit: bad }).success, JSON.stringify(bad)).toBe(false);
  }
});
