import { describe, expect, test } from "vitest";
import {
  buildReadiness,
  NOT_KNOWN,
  type Outcome,
  partBuilt,
  type ReadinessPart,
  READINESS_WORDS,
  type RuleKey,
  RULE_FIXES,
  taskBuild,
  windowOf,
} from "@/lib/business-audit/readiness";
import {
  type InterviewAnswers,
  MESSAGE_CHANNELS,
  type MessageChannel,
  PARTS,
  type PartKey,
  readinessWordProblems,
  refLine,
  REFS,
  ROLES,
  TASKS,
  type TaskKey,
} from "@/lib/business-audit/readiness-registry";
import {
  READINESS_PLAN_CAP,
  READINESS_QUICK_WINS,
  READINESS_SETUP_CAP,
  READINESS_SHARE_HIGH,
  READINESS_SHARE_LOW,
  READINESS_WINDOW_WEEKS,
} from "@/lib/business-audit/thresholds";
import { outsideSourceNamesTool } from "@/lib/funding/claims";
import { TEXTING_WAIT } from "@/lib/proposals/texting";
import type { Labelled, SourceRef } from "@/lib/proposals/figures";
import { MODULES, type ModuleRegistry } from "@/lib/proposals/modules";

// Task AR-3b (ai-readiness-spec.md revision 2.1, §7, §8.2, §8.4, §9, §10.1, §19 "Unit (AR-3b)").

const LIVE: ModuleRegistry = { ...MODULES, ai_agents: { ...MODULES.ai_agents, status: "live" } };

type Over = Partial<Omit<Parameters<typeof buildReadiness>[0], "answers" | "cite">>;
function build(answers: InterviewAnswers, over: Over = {}): { part: ReadinessPart; sources: SourceRef[] } {
  const sources: SourceRef[] = [];
  const part = buildReadiness({ answers, business_type: "job_estimate", told_on: "Nov 5, 2026", shown: true, open_gaps: [], cite: (r) => sources.push(r), ...over });
  return { part, sources };
}
const outcome = (p: ReadinessPart, rule: RuleKey): Outcome => p.areas.flatMap((a) => a.rules).find((r) => r.rule === rule)!.outcome;
const level = (p: ReadinessPart, area: string) => p.areas.find((a) => a.key === area)!.level;
const lines = (p: ReadinessPart) => [...p.windows.flatMap((w) => w.lines), ...p.groundwork.lines];
const lineOf = (p: ReadinessPart, t: TaskKey) => lines(p).find((l) => l.task === t);
const placeOf = (p: ReadinessPart, t: TaskKey) => (p.groundwork.lines.some((l) => l.task === t) ? "groundwork" : p.windows.find((w) => w.lines.some((l) => l.task === t))?.key);
const order = (p: ReadinessPart, w: string) => p.windows.find((x) => x.key === w)!.lines.map((l) => l.task);
const starred = (p: ReadinessPart) => lines(p).filter((l) => l.start_here).map((l) => l.task);
// Every string the part holds, for the word checks.
const strings = (v: unknown): string[] =>
  typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v !== null && typeof v === "object" ? Object.values(v).flatMap(strings) : [];
// Every labelled number the part holds.
const labelled = (v: unknown): Labelled[] =>
  Array.isArray(v) ? v.flatMap(labelled)
  : v !== null && typeof v === "object" ? ("kind" in v && "value" in v ? [v as Labelled] : Object.values(v).flatMap(labelled))
  : [];
// A formula's own arithmetic ("(23 h × $22) a week × 52 ÷ 12 × 5%"), so a test can check it gives the figure it labels (N2).
const evaluate = (formula: string): number =>
  Function(`return ${formula.replace(/ a week| a year| hours| h\b|\$|,/g, "").replace(/×/g, "*").replace(/÷/g, "/").replace(/(\d+)%/g, "($1 / 100)")}`)() as number;
// A test that needs a part of another length or a built part sets it here and puts it back.
function withPart<T>(key: PartKey, part: (typeof PARTS)[PartKey], fn: () => T): T {
  const parts = PARTS as Record<PartKey, (typeof PARTS)[PartKey]>;
  const before = parts[key];
  parts[key] = part;
  try {
    return fn();
  } finally {
    parts[key] = before;
  }
}

// Every rule applies and passes: answering (R3, M1, C3), billing (K2), reviews (R4), repeat (R2), bookkeeping (K3, M2, M3).
const READY: InterviewAnswers = {
  office_hours_week: 40, wage: 22,
  tasks: ["answering", "billing", "reviews", "repeat", "bookkeeping"],
  hours_answering: 10, hours_billing: 4, hours_reviews: 1, hours_repeat: 2, hours_bookkeeping: 2,
  business_line: "business_number", customer_records: "software", card_payments: "stripe", accounting: "quickbooks_online", list_export: "yes",
  marketing_consent: "yes", price_list: "yes", review_link: "yes", handover_person: "yes", approver: "owner", accountant: "yes", kickoff: "yes",
  goal: "money",
};

// §8.2's fictional HVAC shop: 23 hours a week on five tasks, 30 in total, and bookkeeping behind K3.
const SHOP: InterviewAnswers = {
  office_hours_week: 30, wage: 22,
  tasks: ["answering", "scheduling", "quotes", "billing", "reviews", "bookkeeping"],
  hours_answering: 10, hours_scheduling: 5, hours_quotes: 3, hours_billing: 4, hours_reviews: 1, hours_bookkeeping: 2,
  business_line: "business_number", customer_records: "software", card_payments: "stripe", accounting: "nowhere_yet", list_export: "yes",
  price_list: "yes", review_link: "yes", handover_person: "yes", approver: "owner", accountant: "yes", kickoff: "yes", goal: "money",
};
const NO_WAGE_SHOP: InterviewAnswers = { ...SHOP, wage: undefined };

// AR-4b's full-caps fixture: every task ticked (property), every setup rule failing, all three blockers, the switch on, no wage.
const ALL_TASKS = Object.keys(TASKS) as TaskKey[];
const FULL: InterviewAnswers = {
  office_hours_week: 10,
  tasks: ALL_TASKS,
  ...Object.fromEntries(ALL_TASKS.map((t) => [`hours_${t}`, 2])),
  message_channels: ["email", "web_chat", "social"],
  business_line: "personal_cell", customer_records: "paper", card_payments: "square", accounting: "nowhere_yet", list_export: "no",
  marketing_consent: "no", price_list: "no", review_link: "no", handover_person: "no", approver: "nobody_yet", accountant: "no", kickoff: "no",
  goal: "time",
};
const FULL_OVER: Over = { business_type: "property", open_gaps: ["no_privacy_policy", "profile_not_found"] };

describe("the §7 rules: pass, fail, not known, not applicable", () => {
  test("every rule applies and passes on the ready business", () => {
    const { part } = build(READY);
    const rules = part.areas.flatMap((a) => a.rules);
    expect(rules.map((r) => r.rule)).toEqual(["W1", "C1", "C3", "K1", "K2", "K3", "R1", "R2", "R3", "R4", "M1", "M2", "M3", "M4"]);
    expect(rules.every((r) => r.outcome === "pass")).toBe(true);
  });

  // [rule, change to READY, open gaps, outcome]
  const cases: [RuleKey, InterviewAnswers, string[], Outcome][] = [
    ["W1", { office_hours_week: 19 }, [], "pass"], // 10 + 4 + 1 + 2 + 2 = 19: no more than the total
    ["W1", { office_hours_week: 18.5 }, [], "fail"],
    ["W1", { office_hours_week: undefined }, [], "not_known"],
    ["W1", { hours_billing: undefined }, [], "not_known"],
    ["C1", { business_line: "both" }, [], "pass"],
    ["C1", { business_line: "personal_cell" }, [], "fail"],
    ["C1", { business_line: undefined }, [], "not_known"],
    ["C3", {}, ["no_privacy_policy"], "fail"],
    ["C3", {}, ["profile_not_found"], "pass"],
    ["C3", { tasks: ["admin", "bookkeeping", "money_reports"], hours_admin: 1, hours_money_reports: 1 }, ["no_privacy_policy"], "not_applicable"],
    ["K1", { customer_records: "spreadsheet" }, [], "pass"],
    ["K1", { customer_records: "paper" }, [], "fail"],
    ["K1", { customer_records: "phone_contacts" }, [], "fail"],
    ["K1", { customer_records: "several_places" }, [], "fail"],
    ["K1", { customer_records: undefined }, [], "not_known"],
    ["K2", { card_payments: "authorize_net" }, [], "pass"],
    ["K2", { card_payments: "square" }, [], "fail"],
    ["K2", { card_payments: "paypal" }, [], "fail"],
    ["K2", { card_payments: "nmi" }, [], "fail"],
    ["K2", { card_payments: "another" }, [], "fail"],
    ["K2", { card_payments: "none" }, [], "fail"],
    ["K2", { card_payments: undefined }, [], "not_known"],
    ["K2", { tasks: ["answering"] }, [], "not_applicable"],
    ["K3", { accounting: "xero" }, [], "pass"],
    ["K3", { accounting: "other_software" }, [], "fail"],
    ["K3", { accounting: "bookkeeper_only" }, [], "fail"],
    ["K3", { accounting: "nowhere_yet" }, [], "fail"],
    ["K3", { accounting: undefined }, [], "not_known"],
    ["K3", { tasks: ["money_reports"], hours_money_reports: 1, accounting: "nowhere_yet" }, [], "fail"],
    ["K3", { tasks: ["answering"] }, [], "not_applicable"],
    ["R1", { list_export: "no" }, [], "fail"],
    ["R1", { list_export: "not_sure" }, [], "not_known"],
    ["R1", { list_export: undefined }, [], "not_known"],
    ["R2", { marketing_consent: "some" }, [], "fail"],
    ["R2", { marketing_consent: "no" }, [], "fail"],
    ["R2", { marketing_consent: "not_sure" }, [], "not_known"],
    ["R2", { tasks: ["answering"] }, [], "not_applicable"],
    ["R3", { price_list: "no" }, [], "fail"],
    ["R3", { price_list: undefined }, [], "not_known"],
    ["R3", { tasks: ["messages"], hours_messages: 1, price_list: "no" }, [], "fail"],
    ["R3", { tasks: ["billing"] }, [], "not_applicable"],
    ["R4", { review_link: "no" }, [], "fail"],
    ["R4", { review_link: "not_sure" }, [], "not_known"],
    ["R4", {}, ["profile_not_found"], "fail"],
    ["R4", { review_link: "not_sure" }, ["profile_not_found"], "fail"],
    ["R4", { tasks: ["answering"] }, ["profile_not_found"], "not_applicable"],
    ["M1", { handover_person: "no" }, [], "fail"],
    ["M1", { handover_person: undefined }, [], "not_known"],
    ["M1", { tasks: ["call_backs"], hours_call_backs: 1, handover_person: "no" }, [], "fail"],
    ["M1", { tasks: ["messages"], hours_messages: 1, handover_person: "no" }, [], "fail"],
    ["M1", { tasks: ["new_leads"], hours_new_leads: 1, handover_person: "no" }, [], "fail"],
    ["M1", { tasks: ["billing"] }, [], "not_applicable"],
    ["M2", { approver: "office_manager" }, [], "pass"],
    ["M2", { approver: "bookkeeper" }, [], "pass"],
    ["M2", { approver: "nobody_yet" }, [], "fail"],
    ["M2", { approver: undefined }, [], "not_known"],
    ["M2", { tasks: ["money_reports"], hours_money_reports: 1 }, [], "not_applicable"],
    ["M3", { accountant: "no" }, [], "fail"],
    ["M3", { accountant: undefined }, [], "not_known"],
    ["M3", { tasks: ["money_reports"], hours_money_reports: 1, accountant: "no" }, [], "fail"],
    ["M3", { tasks: ["answering"] }, [], "not_applicable"],
    ["M4", { kickoff: "no" }, [], "fail"],
    ["M4", { kickoff: undefined }, [], "not_known"],
  ];
  test.each(cases)("%s with %o and gaps %o: %s", (rule, change, gaps, want) => {
    expect(outcome(build({ ...READY, ...change }, { open_gaps: gaps }).part, rule)).toBe(want);
  });

  test("M2 applies to tenant requests too (property)", () => {
    const { part } = build({ ...READY, tasks: ["residents"], hours_residents: 3, approver: "nobody_yet" }, { business_type: "property" });
    expect(outcome(part, "M2")).toBe("fail");
    expect(placeOf(part, "residents")).toBe("groundwork");
  });
});

describe("each rule's fix sentence (§7, word for word)", () => {
  test("the sentences", () => {
    expect(RULE_FIXES).toEqual({
      W1: "Your task hours add up to more than your total office hours. We check them with you at kickoff; the plan uses your total.",
      C1: "Calls ring a personal phone. We forward them to, or move them onto, a business number first.",
      C3: "Texting registration needs a privacy policy on your site.",
      K1: "We bring your customer details into one place first.",
      K2: "Your card processor needs a connection we build for you.",
      K2_none: "Card payments need a processor we connect to.",
      K3: "Bookkeeping work needs your books in accounting software we connect to.",
      R1: "We check how to export your customer list first.",
      R2: "Win-back emails go only to customers who agreed to marketing. We sort that list first.",
      R3: "Your services and prices written down, so every answer comes from your own facts.",
      R4: "Review requests need your Google review link.",
      M1: "We set where handed-over calls and messages go: a call-back task and an alert for you.",
      M2: "A named person approves every payment and every entry in your books.",
      M3: "Your accountant or bookkeeper checks the setup before it runs.",
      M4: "Two hours with you to set up and test.",
    });
  });

  test("K2's sentence follows the processor", () => {
    for (const card of ["square", "paypal", "nmi"] as const) expect(build({ ...READY, card_payments: card }).part.before_we_start.fixes).toEqual([RULE_FIXES.K2]);
    for (const card of ["another", "none"] as const) expect(build({ ...READY, card_payments: card }).part.before_we_start.fixes).toEqual([RULE_FIXES.K2_none]);
  });

  test("a failed setup rule's fix prints in Before we start, a blocker's under the groundwork", () => {
    const { part } = build({ ...READY, business_line: "personal_cell", accounting: "nowhere_yet" });
    expect(part.before_we_start).toEqual({ fixes: [RULE_FIXES.C1], more: null });
    expect(part.groundwork.fixes).toEqual([RULE_FIXES.K3]);
  });

  test("M1: a rule not known prints Not known yet, in the rules' order: a setup rule in Before we start, a blocker over the groundwork", () => {
    const { part } = build({ ...READY, business_line: "personal_cell", list_export: "not_sure", kickoff: undefined, accounting: "nowhere_yet", accountant: undefined });
    expect(part.before_we_start.fixes).toEqual([
      RULE_FIXES.C1, "Not known yet: whether you can export your customer list.", "Not known yet: whether you or a manager can give us two hours to set up and test.",
    ]);
    expect(part.groundwork.fixes).toEqual([RULE_FIXES.K3, "Not known yet: whether an accountant or bookkeeper can check the setup."]);
  });

  test("what each Not known yet line names (our words: the spec gives none)", () => {
    expect(NOT_KNOWN).toEqual({
      W1: "your total office hours and the hours for each task",
      C1: "whether customers call a business number",
      C3: "whether your site has a privacy policy",
      K1: "where your customer details live",
      K2: "whether you have a card processor, and which one", // AR-4b, C370 (R1-N5): K2, M1, M2 and R2 no longer presume an answer
      K3: "where your books are kept",
      R1: "whether you can export your customer list",
      R2: "whether you know which customers agreed to marketing",
      R3: "whether your services and prices are written down",
      R4: "whether you have your Google review link",
      M1: "whether someone can take a call or message handed over during open hours",
      M2: "whether a named person approves payments and entries in your books",
      M3: "whether an accountant or bookkeeper can check the setup",
      M4: "whether you or a manager can give us two hours to set up and test",
    });
    // every setup rule that can be not known prints its line
    const blank: InterviewAnswers = { ...READY, hours_billing: undefined, business_line: undefined, customer_records: undefined, card_payments: undefined };
    expect(build(blank).part.before_we_start.fixes.slice(0, 4)).toEqual([
      `Not known yet: ${NOT_KNOWN.W1}.`, `Not known yet: ${NOT_KNOWN.C1}.`, `Not known yet: ${NOT_KNOWN.K1}.`, `Not known yet: ${NOT_KNOWN.K2}.`,
    ]);
    const unsure: InterviewAnswers = { ...READY, list_export: "not_sure", marketing_consent: "not_sure", price_list: undefined, review_link: "not_sure", handover_person: undefined };
    // AR-4b fix round 1 (I1): Before we start prints 4 (§10.1's cut order, step 2), so the fifth goes to the count
    expect(build(unsure).part.before_we_start).toEqual({
      fixes: [`Not known yet: ${NOT_KNOWN.R1}.`, `Not known yet: ${NOT_KNOWN.R2}.`, `Not known yet: ${NOT_KNOWN.R3}.`, `Not known yet: ${NOT_KNOWN.R4}.`],
      more: "and 1 more setup step we go through with you",
    });
    expect(build({ ...unsure, handover_person: "yes" }).part.before_we_start.more).toBeNull();
  });

  test("Before we start in the rules' order; the groundwork's fixes K3, M2, M3", () => {
    const { part } = build({ ...READY, kickoff: "no", business_line: "personal_cell", list_export: "no", accounting: "xero", approver: "nobody_yet", accountant: "no" });
    expect(part.before_we_start.fixes).toEqual([RULE_FIXES.C1, RULE_FIXES.R1, RULE_FIXES.M4]);
    expect(part.groundwork.fixes).toEqual([RULE_FIXES.M2, RULE_FIXES.M3]);
    expect(build(FULL, FULL_OVER).part.groundwork.fixes).toEqual([RULE_FIXES.K3, RULE_FIXES.M2, RULE_FIXES.M3]);
  });
});

describe("each area's level and the tile (§7, M10)", () => {
  test("every rule passes: ready", () => {
    const { part } = build(READY);
    expect(part.areas.map((a) => [a.key, a.name, a.level, a.word])).toEqual([
      ["work", "Your team's work", "ready", "Ready"],
      ["contact", "Customer contact", "ready", "Ready"],
      ["tools", "Your tools", "ready", "Ready"],
      ["records", "Your customer records", "ready", "Ready"],
      ["team", "Your team", "ready", "Ready"],
    ]);
    expect(part.tile).toEqual({ ready: 5, after_setup: 0, groundwork: 0, text: "5 ready · 0 after setup · 0 groundwork first" });
  });

  test("a failed setup rule: ready after setup", () => {
    const { part } = build({ ...READY, business_line: "personal_cell" });
    expect(level(part, "contact")).toBe("after_setup");
    expect(part.areas.find((a) => a.key === "contact")!.word).toBe("Ready after setup");
    expect(part.tile.text).toBe("4 ready · 1 after setup · 0 groundwork first");
  });

  test("an answer not known: ready after setup at best", () => {
    expect(level(build({ ...READY, list_export: "not_sure" }).part, "records")).toBe("after_setup");
    // a blocker not known holds its area too (only a failed one is groundwork first)
    expect(level(build({ ...READY, accounting: undefined }).part, "tools")).toBe("after_setup");
  });

  test("M5: a blocker not known guards its tasks as a failed one does, so their hours are not counted by day 90", () => {
    for (const blank of [{ accounting: undefined }, { approver: undefined }, { accountant: undefined }]) {
      const { part } = build({ ...READY, ...blank });
      expect(placeOf(part, "bookkeeping")).toBe("groundwork");
      expect(lineOf(part, "bookkeeping")!.hours).toBeNull();
      expect(part.dated.count).toBe(4);
      expect(part.hours!.low.formula).toBe("17 h a week × 52 ÷ 12 × 5%"); // 10 + 4 + 1 + 2, bookkeeping's 2 left out
    }
    const { part } = build({ ...READY, tasks: ["residents"], hours_residents: 3, approver: undefined }, { business_type: "property" });
    expect([placeOf(part, "residents"), part.groundwork.fixes]).toEqual(["groundwork", [`Not known yet: ${NOT_KNOWN.M2}.`]]);
    expect(placeOf(build(READY).part, "bookkeeping")).toBe("days_61_90"); // answered: counted
  });

  // AR-4b, C370 (R1-N4): only blockers not known leave the tile at "0 groundwork first", so their section is not called groundwork
  test("C370: the section of blockers not known reads Once we have these answers; with one failed, Once the groundwork is done", () => {
    const unknown = build({ ...READY, accountant: undefined }).part;
    expect([unknown.tile.groundwork, unknown.groundwork.heading]).toEqual([0, READINESS_WORDS.groundwork_not_known]);
    expect(READINESS_WORDS.groundwork_not_known).toBe("Once we have these answers");
    const failed = build({ ...READY, accountant: undefined, accounting: "nowhere_yet" }).part;
    expect([failed.tile.groundwork, failed.groundwork.heading]).toEqual([1, READINESS_WORDS.groundwork]);
  });

  test("a failed blocker: groundwork first, whatever else fails", () => {
    const { part } = build({ ...READY, accounting: "nowhere_yet", customer_records: "paper" });
    expect(level(part, "tools")).toBe("groundwork");
    expect(part.areas.find((a) => a.key === "tools")!.word).toBe("Groundwork first");
    expect(part.tile).toEqual({ ready: 4, after_setup: 0, groundwork: 1, text: "4 ready · 0 after setup · 1 groundwork first" });
  });

  test("a setup rule failing beside a blocker not known stays after setup", () => {
    expect(level(build({ ...READY, approver: undefined, kickoff: "no" }).part, "team")).toBe("after_setup");
  });

  test("the tile counts the areas' levels", () => {
    const { part } = build(FULL, FULL_OVER);
    expect(part.areas.map((a) => a.level)).toEqual(["after_setup", "after_setup", "groundwork", "after_setup", "groundwork"]);
    expect(part.tile).toEqual({ ready: 0, after_setup: 3, groundwork: 2, text: "0 ready · 3 after setup · 2 groundwork first" });
  });
});

describe("build weeks, after chains and the windows (§9.2)", () => {
  const time = (t: TaskKey, a: InterviewAnswers = {}, type: Parameters<typeof taskBuild>[2] = "job_estimate", modules = MODULES) => taskBuild(t, a, type, modules);

  test("§9.2's examples", () => {
    expect(time("answering")).toEqual({ weeks: [8, 10], outside_approval: false }); // (6–8) + 2
    expect(windowOf(10)).toBe("days_61_90");
    expect(time("answering", {}, "job_estimate", LIVE)).toEqual({ weeks: [4, 4], outside_approval: false }); // max(1 + 2, 4)
    expect(windowOf(4)).toBe("first_30");
    expect(time("messages", { message_channels: ["social"] })).toEqual({ weeks: [5, 7], outside_approval: true }); // (3–5) + 2
    expect(windowOf(7)).toBe("days_31_60");
    expect(time("bookkeeping")).toEqual({ weeks: [7, 9], outside_approval: true }); // (3–4) + (2–3) + 2
    expect(windowOf(9)).toBe("days_61_90");
  });

  test("templates only: 2 weeks; any custom build: 4", () => {
    for (const t of ["call_backs", "quotes", "reviews", "admin", "scheduling", "repeat"] as const) expect(time(t).weeks).toEqual([2, 2]);
    expect(time("billing", { card_payments: "stripe" }).weeks).toEqual([2, 2]);
    expect(time("billing", { card_payments: "another" }).weeks).toEqual([2, 2]);
    expect(time("messages").weeks).toEqual([4, 4]); // FD-1 is H, no channel part chosen
  });

  test("a part this business needs, at its weeks plus 2, never below 4", () => {
    expect(time("messages", { message_channels: ["email"] })).toEqual({ weeks: [4, 4], outside_approval: false }); // 2 + 2
    expect(time("messages", { message_channels: ["web_chat"] })).toEqual({ weeks: [4, 5], outside_approval: false });
    // the longest by its upper weeks: B4 (2–3) over B3 (2)
    expect(time("messages", { message_channels: ["email", "web_chat"] })).toEqual({ weeks: [4, 5], outside_approval: false });
    expect(time("messages", { message_channels: ["email", "web_chat", "social"] })).toEqual({ weeks: [5, 7], outside_approval: true });
    expect(time("new_leads").weeks).toEqual([5, 6]); // B6 (3–4)
    expect(time("scheduling", {}, "appointment").weeks).toEqual([4, 5]); // B7 (2–3)
    expect(time("scheduling", {}, "membership").weeks).toEqual([4, 5]);
    expect(time("billing", { card_payments: "square" }).weeks).toEqual([4, 4]); // B19 (2)
    expect(time("billing", { card_payments: "nmi" }).weeks).toEqual([4, 4]);
    expect(time("repeat", {}, "hospitality_retail")).toEqual({ weeks: [4, 6], outside_approval: true }); // B18 (2–4), H for hospitality
  });

  test("`after` chains: B14 and B15 after B11, B20 after B10", () => {
    expect(time("money_reports")).toEqual({ weeks: [7, 9], outside_approval: true }); // B15 + B11 + 2
    expect(time("residents", {}, "property")).toEqual({ weeks: [6, 6], outside_approval: false }); // B20 + B10 + 2
  });

  test("N1: an unbuilt predecessor joins the chain, with its outside approval, even when the task needs no other use of it", () => {
    withPart("B6", { ...PARTS.B6, after: "B11" }, () => {
      expect(time("new_leads")).toEqual({ weeks: [8, 10], outside_approval: true }); // B6 (3–4) + B11 (3–4) + 2
      withPart("B11", { ...PARTS.B11, evidence: "src/lib/example.ts" }, () => expect(time("new_leads")).toEqual({ weeks: [5, 6], outside_approval: false }));
    });
  });

  test("a built part leaves the chain and its outside approval", () => {
    withPart("B11", { ...PARTS.B11, evidence: "src/lib/example.ts" }, () => {
      expect(partBuilt("B11")).toBe(true);
      expect(time("bookkeeping")).toEqual({ weeks: [4, 5], outside_approval: false }); // B12 or B14 alone (2–3) + 2
    });
  });

  test("a workflow custom for this type (SA-5 for hospitality): 4 weeks once its parts are built, and never a quick win", () => {
    withPart("B18", { ...PARTS.B18, evidence: "src/lib/example.ts" }, () =>
      withPart("B9", { ...PARTS.B9, evidence: "src/lib/example.ts" }, () => {
        expect(time("repeat", {}, "hospitality_retail")).toEqual({ weeks: [4, 4], outside_approval: false });
        expect(time("repeat")).toEqual({ weeks: [2, 2], outside_approval: false });
        const { part } = build({ ...READY, tasks: ["repeat"] }, { business_type: "hospitality_retail" });
        expect([placeOf(part, "repeat"), starred(part)]).toEqual(["first_30", []]);
      }),
    );
  });

  test("B1 is built exactly when MODULES.ai_agents is live", () => {
    expect(MODULES.ai_agents.status).toBe("planned");
    expect(partBuilt("B1")).toBe(false);
    expect(partBuilt("B1", LIVE)).toBe(true);
    withPart("B1", { ...PARTS.B1, evidence: "src/lib/example.ts" }, () => expect(partBuilt("B1")).toBe(false));
    expect(partBuilt("B2", LIVE)).toBe(false);
    const today = build(SHOP).part;
    const live = build(SHOP, { modules: LIVE }).part;
    expect([placeOf(today, "answering"), lineOf(today, "answering")!.build]).toEqual(["days_61_90", "about 8–10 weeks"]);
    expect([placeOf(live, "answering"), lineOf(live, "answering")!.build]).toEqual(["first_30", "about 4 weeks"]);
  });

  test("the windows' boundaries: 4.3, 8.6 and 12.9 weeks", () => {
    expect(READINESS_WINDOW_WEEKS).toEqual([4.3, 8.6, 12.9]);
    expect([windowOf(2), windowOf(4.3), windowOf(4.31)]).toEqual(["first_30", "first_30", "days_31_60"]);
    expect([windowOf(8.6), windowOf(8.61)]).toEqual(["days_31_60", "days_61_90"]);
    expect([windowOf(12.9), windowOf(12.91), windowOf(20)]).toEqual(["days_61_90", "after_90", "after_90"]);
  });

  test("each line's build words, the outside approval and its window heading", () => {
    const { part } = build({ ...SHOP, tasks: ["messages", "quotes", "bookkeeping"], hours_messages: 2, message_channels: ["social"], accounting: "xero" });
    expect(lineOf(part, "quotes")).toMatchObject({ build: "about 2 weeks", weeks: [2, 2], outside_approval: false });
    expect(lineOf(part, "messages")).toMatchObject({ build: "about 5–7 weeks plus the outside approval", weeks: [5, 7], outside_approval: true });
    expect(lineOf(part, "bookkeeping")).toMatchObject({ build: "about 7–9 weeks plus the outside approval", outside_approval: true });
    expect(part.windows.map((w) => [w.key, w.heading])).toEqual([
      ["first_30", "First 30 days"], ["days_31_60", "Days 31–60"], ["days_61_90", "Days 61–90"], ["after_90", "After 90 days"],
    ]);
    expect(part.groundwork.heading).toBe("Once the groundwork is done");
  });

  test("I2: the part labels its own build weeks", () => {
    expect(build(SHOP).part.build_label).toBe("Build times are our estimates.");
    expect(build(SHOP, { shown: false }).part.build_label).toBe("Build times are our estimates.");
    expect(build({ ...SHOP, tasks: [] }).part.build_label).toBeNull(); // no line, no weeks
  });

  test("I3: a line names its task, role and workflows, each with its approved line", () => {
    expect(lineOf(build(SHOP).part, "scheduling")).toMatchObject({
      label: "Booking, confirming and rescheduling visits", role: "Front Desk",
      refs: [
        { name: "Online booking and reminders", line: REFS["FD-4"].line },
        { name: "Missed-visit rebook", line: "When a visit is missed, the customer gets a text an hour later, then an email and a rebook link, with call tasks for your team." },
      ],
    });
    expect(lineOf(build(SHOP).part, "bookkeeping")).toMatchObject({ role: "Accountant", hours: null, start_here: false });
    expect(lineOf(build(SHOP).part, "bookkeeping")!.refs.map((r) => r.name)).toEqual(["Card spend matched to receipts", "Supplier invoices read and coded", "Customer payments matched", "Supplier statements checked", "Weekly bank match"]);
  });

  test("I3: FD-1's line names the channels chosen, resolved when the part is built, for every channel set", () => {
    const sets = MESSAGE_CHANNELS.reduce<MessageChannel[][]>((all, c) => [...all, ...all.map((s) => [...s, c])], [[]]);
    expect(sets).toHaveLength(8);
    for (const set of sets) {
      const { part } = build({ ...SHOP, tasks: ["messages"], hours_messages: 2, message_channels: [...set].reverse() });
      const [ref] = lineOf(part, "messages")!.refs;
      expect([set, ref]).toEqual([set, { name: "Inbox with suggested replies", line: refLine("FD-1", set) }]);
      expect(readinessWordProblems(ref!.line)).toEqual([]);
    }
    const email = build({ ...SHOP, tasks: ["messages"], hours_messages: 2, message_channels: ["email"] }).part;
    expect(lineOf(email, "messages")!.refs[0]!.line).toBe(
      "Texts, calls and voicemails and emails in one thread per customer, with replies drafted for you to send; money questions and anyone who asks for a person go to your team.",
    );
    expect(lineOf(build({ ...SHOP, tasks: ["messages"], hours_messages: 2 }).part, "messages")!.refs[0]!.line).toBe(refLine("FD-1", []));
  });
});

describe("hours back (§8.2)", () => {
  test("the shares are 5% and 13% [A, EN564]", () => {
    expect([READINESS_SHARE_LOW, READINESS_SHARE_HIGH]).toEqual([0.05, 0.13]);
  });

  test("§8.2's worked example: 23 h a week × 52 ÷ 12 = 99.67 h a month; × 5% = 4.98, × 13% = 12.96; about 5 to 13", () => {
    const { part } = build(SHOP);
    expect(part.hours).toEqual({
      low: { value: 4.98, unit: "hours", kind: "assumption", formula: "23 h a week × 52 ÷ 12 × 5%" },
      high: { value: 12.96, unit: "hours", kind: "assumption", formula: "23 h a week × 52 ÷ 12 × 13%" },
      whole: [5, 13],
      tile: "By day 90: about 5–13 hours a month back (Assumption)",
      text: "By day 90, about 5 to 13 hours a month of this work could run without you (Assumption).",
    });
    expect(part.dated).toEqual({ count: 5, text: "5 tasks dated in your first 90 days" });
    expect(placeOf(part, "bookkeeping")).toBe("groundwork"); // behind K3, not counted
    expect(placeOf(part, "answering")).toBe("days_61_90"); // counted until RX ships B1
  });

  test("each task's own hours back, two decimals kept", () => {
    const { part } = build(SHOP);
    expect(lineOf(part, "answering")!.hours).toEqual({
      low: { value: 2.17, unit: "hours", kind: "assumption", formula: "10 h a week × 52 ÷ 12 × 5%" }, // 43.33 × 0.05 = 2.1667
      high: { value: 5.63, unit: "hours", kind: "assumption", formula: "10 h a week × 52 ÷ 12 × 13%" }, // 43.33 × 0.13 = 5.6333
      whole: [2, 6],
      text: "about 2–6 hours a month (Assumption)",
    });
    expect(lineOf(part, "quotes")!.hours).toMatchObject({ low: { value: 0.65 }, high: { value: 1.69 } }); // 13 × 0.05, 13 × 0.13
  });

  test("M4: each line's whole hours by largest remainder, so the dated lines add up to the tile", () => {
    // low 2.17 1.08 0.65 0.87 0.22: floors 2 1 0 0 0, two more to reach 5 go to billing (.87) and quotes (.65)
    // high 5.63 2.82 1.69 2.25 0.56: floors 5 2 1 2 0, three more to reach 13 go to scheduling (.82), quotes (.69) and answering (.63)
    const { part } = build(SHOP);
    expect(["answering", "scheduling", "quotes", "billing", "reviews"].map((t) => lineOf(part, t as TaskKey)!.hours!.whole)).toEqual([[2, 6], [1, 3], [1, 2], [1, 2], [0, 0]]);
    expect(["scheduling", "quotes", "reviews"].map((t) => lineOf(part, t as TaskKey)!.hours!.text)).toEqual([
      "about 1–3 hours a month (Assumption)", "about 1–2 hours a month (Assumption)", null, // no "0" figure on a line
    ]);
    for (const answers of [SHOP, NO_WAGE_SHOP, { ...SHOP, office_hours_week: 20 }, { ...FULL, office_hours_week: 26 }, { ...FULL, office_hours_week: 7 }]) {
      const p = build(answers, answers.tasks === FULL.tasks ? FULL_OVER : {}).part;
      const sums = [0, 1].map((i) => lines(p).reduce((s, l) => s + (l.hours?.whole[i] ?? 0), 0));
      if (p.more_tasks === null) expect(sums).toEqual(p.hours!.whole);
      for (const l of lines(p)) if (l.hours) expect(l.hours.whole[0]).toBeLessThanOrEqual(l.hours.whole[1]);
    }
    // a low of 0 with a high reads "at most about" (AR-4b, C370, R1-N3: "up to" reads as a typical result); one hour reads in the singular
    const two = build({ ...SHOP, tasks: ["quotes", "reviews"], hours_quotes: 8, hours_reviews: 3 }).part;
    expect(two.hours!.whole).toEqual([2, 6]); // 1.73 + 0.65 = 2.38 → 2; 4.51 + 1.69 = 6.2 → 6
    expect(lines(two).map((l) => [l.task, l.hours!.whole, l.hours!.text])).toEqual([
      ["quotes", [2, 4], "about 2–4 hours a month (Assumption)"], // 1.73 → 2; 4.51 → 4 (remainder .51 under reviews' .69)
      ["reviews", [0, 2], "at most about 2 hours a month (Assumption)"], // 0.65 → 0; 1.69 → 2
    ]);
    // a low end never above its high: lows 2.17 1.19 0.22 (4 in all) would give the one more to reviews (.22), whose high is 0
    // (highs 5.63 3.10 0.56: 9 in all, the one more to answering), so it goes to scheduling instead
    const capped = build({ ...SHOP, tasks: ["answering", "scheduling", "reviews"], hours_scheduling: 5.5, hours_reviews: 1 }).part;
    expect(capped.hours!.whole).toEqual([4, 9]);
    expect(["answering", "scheduling", "reviews"].map((t) => lineOf(capped, t as TaskKey)!.hours!.whole)).toEqual([[2, 6], [2, 3], [0, 0]]);
  });

  test("the scaled cap: task hours over the total are scaled to it before the share", () => {
    const { part } = build({ ...SHOP, office_hours_week: 20 }); // 25 h of tasks, 20 in total: × 20 ÷ 25
    expect(part.hours).toMatchObject({
      low: { value: 3.99, formula: "23 h a week × 20 ÷ 25 × 52 ÷ 12 × 5%" }, // 18.4 × 52 ÷ 12 = 79.73; × 0.05 = 3.987
      high: { value: 10.37, formula: "23 h a week × 20 ÷ 25 × 52 ÷ 12 × 13%" }, // × 0.13 = 10.365
      tile: "By day 90: about 4–10 hours a month back (Assumption)",
    });
    expect(lineOf(part, "answering")!.hours).toMatchObject({ low: { value: 1.73 }, high: { value: 4.51 } }); // 8 × 52 ÷ 12 = 34.67
    // M6: money from the scaled hours too: 18.4 × 52 ÷ 12 × $22 = $1,754.13; × 5% = $87.71, × 13% = $228.04
    expect(part.money).toMatchObject({
      low: { value: 8771, formula: "(23 h × $22) a week × 20 ÷ 25 × 52 ÷ 12 × 5%" },
      high: { value: 22804, formula: "(23 h × $22) a week × 20 ÷ 25 × 52 ÷ 12 × 13%" },
      text: "That time is worth about $90 to $230 a month at your $22 an hour (Assumption).",
    });
    expect(part.before_we_start.fixes).toEqual([RULE_FIXES.W1]);
    // at the total exactly, nothing is scaled
    expect(build({ ...SHOP, office_hours_week: 25 }).part.hours).toMatchObject({ low: { value: 4.98, formula: "23 h a week × 52 ÷ 12 × 5%" } });
  });

  test("the 90-day rule: a task after 90 days or behind a failed blocker shows its line with no hours", () => {
    withPart("B1", { weeks: [12, 14] }, () => {
      const { part } = build(SHOP);
      expect(placeOf(part, "answering")).toBe("after_90");
      expect(lineOf(part, "answering")!.hours).toBeNull();
      expect(part.dated.count).toBe(4);
      expect(part.hours).toMatchObject({ low: { value: 2.82 }, high: { value: 7.32 } }); // 13 × 52 ÷ 12 = 56.33
    });
    expect(lineOf(build(SHOP).part, "bookkeeping")!.hours).toBeNull();
  });

  test("nothing dated inside 90 days: no hours or money to show", () => {
    const { part, sources } = build({ ...NO_WAGE_SHOP, tasks: ["bookkeeping"] });
    expect(part.dated).toEqual({ count: 0, text: "0 tasks dated in your first 90 days" });
    expect([part.hours, part.money, part.formula]).toEqual([null, null, null]);
    expect(sources).toHaveLength(1);
  });

  test("M3: no 0 figure: the hours only when their low end rounds to at least 1 hour", () => {
    // quotes alone: 2 h a week × 52 ÷ 12 × 5% = 0.43 → 0, hidden; 2.5 h = 0.54 → 1, shown
    const hidden = build({ ...NO_WAGE_SHOP, tasks: ["quotes"], hours_quotes: 2 });
    expect([hidden.part.hours, hidden.part.money, hidden.part.formula, lineOf(hidden.part, "quotes")!.hours]).toEqual([null, null, null, null]);
    expect(hidden.sources).toHaveLength(1); // no BLS entry for money not shown
    expect(hidden.part.dated.count).toBe(1);
    const shown = build({ ...NO_WAGE_SHOP, tasks: ["quotes"], hours_quotes: 2.5 }).part;
    expect(shown.hours).toMatchObject({ whole: [1, 1], tile: "By day 90: about 1 hour a month back (Assumption)" }); // 0.54 → 1, 1.41 → 1
    expect(shown.hours!.text).toBe("By day 90, about 1 hour a month of this work could run without you (Assumption).");
    expect(shown.money!.text).toBe("That time is worth about $10 to $30 a month at the national median wage for each job (Assumption)."); // $11.66, $30.32
  });

  test("M3: the money only when its low end rounds to at least $10", () => {
    // quotes 3 h a week: 0.65 to 1.69 h a month; at $7.50 an hour $4.88 → $0, hidden; at $8, $5.20 → $10, shown
    const hidden = build({ ...SHOP, tasks: ["quotes"], wage: 7.5 }).part;
    expect([hidden.hours?.whole, hidden.money]).toEqual([[1, 2], null]);
    expect(build({ ...SHOP, tasks: ["quotes"], wage: 8 }).part.money!.text).toBe("That time is worth about $10 a month at your $8 an hour (Assumption)."); // $5.20, $13.52
  });

  test("one task reads in the singular", () => {
    expect(build({ ...SHOP, tasks: ["quotes"] }).part.dated.text).toBe("1 task dated in your first 90 days");
  });

  test("the owner's own figures, always, for the proposal's prefill", () => {
    const off = build(SHOP, { shown: false }).part;
    expect(off.staff_hours_month).toEqual({ value: 130, unit: "hours", kind: "business" }); // 30 × 52 ÷ 12
    expect(off.wage_cents).toEqual({ value: 2200, unit: "money", kind: "business" });
    expect(build({ ...SHOP, wage: 22.5, office_hours_week: 7 }).part).toMatchObject({ staff_hours_month: { value: 30.33 }, wage_cents: { value: 2250 } });
    expect(build(NO_WAGE_SHOP).part.wage_cents).toBeNull();
    expect(build({ ...SHOP, office_hours_week: undefined }).part.staff_hours_month).toBeNull();
  });
});

describe("money (§8.4)", () => {
  test("at the owner's wage: about $110 to $290 a month", () => {
    const { part, sources } = build(SHOP);
    // 99.67 h a month × $22 = $2,192.67; × 5% = $109.63, × 13% = $285.05 (the spec multiplies the rounded 4.98 and 12.96 h: $109.56 and
    // $285.12); to $10, both read $110 and $290
    expect(part.money).toEqual({
      low: { value: 10963, unit: "money", kind: "assumption", formula: "(23 h × $22) a week × 52 ÷ 12 × 5%" },
      high: { value: 28505, unit: "money", kind: "assumption", formula: "(23 h × $22) a week × 52 ÷ 12 × 13%" },
      rates: [{ job: null, rate: { value: 2200, unit: "money", kind: "business" } }],
      text: "That time is worth about $110 to $290 a month at your $22 an hour (Assumption).",
    });
    expect(sources).toEqual([{ name: "What you told us on our call", url: null, date: "Nov 5, 2026", kind: "what you told us" }]);
    expect(part.sources).toEqual([1]);
  });

  test("with no wage, at the national median for each task's job: about $100 to $260 a month", () => {
    const { part, sources } = build(NO_WAGE_SHOP);
    // 43.33 × $18.27 + 21.67 × $18.27 + 13.00 × $21.53 + 17.33 × $23.32 + 4.33 × $23.23 = $1,972.32; × 5% = $98.62, × 13% = $256.40
    expect(part.money).toMatchObject({ low: { value: 9862, kind: "assumption" }, high: { value: 25640, kind: "assumption" } });
    expect(part.money!.low.formula).toBe("(10 h × $18.27 + 5 h × $18.27 + 3 h × $21.53 + 4 h × $23.32 + 1 h × $23.23) a week × 52 ÷ 12 × 5%");
    expect(part.money!.text).toBe("That time is worth about $100 to $260 a month at the national median wage for each job (Assumption).");
    expect(sources).toEqual([
      { name: "What you told us on our call", url: null, date: "Nov 5, 2026", kind: "what you told us" },
      {
        name: "BLS Occupational Outlook Handbook, median pay, May 2025: Receptionists; Customer service representatives; Billing and posting clerks; Secretaries and administrative assistants",
        url: "https://www.bls.gov/ooh/", date: "May 2025", kind: "sourced",
      },
    ]);
    expect(part.sources).toEqual([1, 2]);
    expect(part.money!.rates).toEqual([
      { job: "Receptionists", rate: { value: 1827, unit: "money", kind: "sourced", source: 2 } },
      { job: "Customer service representatives", rate: { value: 2153, unit: "money", kind: "sourced", source: 2 } },
      { job: "Billing and posting clerks", rate: { value: 2332, unit: "money", kind: "computed", formula: "$48,500 a year ÷ 2,080 hours", source: 2 } },
      { job: "Secretaries and administrative assistants", rate: { value: 2323, unit: "money", kind: "sourced", source: 2 } },
    ]);
    expect(Math.round((48_500 * 100) / 2080)).toBe(ROLES.billing_clerk.bls.cents);
  });

  test("M6: to $10 by rounding, not up: at $21 an hour, $104.65 reads $100 and $272.09 reads $270", () => {
    // 99.67 h a month × $21 = $2,093; × 5% = $104.65, × 13% = $272.09
    expect(build({ ...SHOP, wage: 21 }).part.money).toMatchObject({
      low: { value: 10465 }, high: { value: 27209 }, text: "That time is worth about $100 to $270 a month at your $21 an hour (Assumption).",
    });
  });

  test("N2: every formula gives the figure it labels", () => {
    for (const [answers, over] of [[SHOP, {}], [NO_WAGE_SHOP, {}], [{ ...SHOP, office_hours_week: 20 }, {}], [{ ...NO_WAGE_SHOP, office_hours_week: 7 }, {}], [FULL, FULL_OVER]] as const) {
      const all = labelled(build(answers, over).part).filter((l) => l.formula);
      expect(all.length).toBeGreaterThan(4);
      for (const l of all) {
        const got = evaluate(l.formula!);
        expect([l.formula, l.unit === "money" ? Math.round(got * 100) : Math.round(got * 100) / 100]).toEqual([l.formula, l.value]);
      }
    }
  });

  test("the BLS fallback only when no wage is given, and its source passes the report's outside-source check", () => {
    expect(build(SHOP).sources).toHaveLength(1);
    const { sources } = build(NO_WAGE_SHOP);
    expect(sources.map((s) => outsideSourceNamesTool(s))).toEqual([false, false]);
  });

  test("the formula line, with the shares and no study", () => {
    expect(build(SHOP).part.formula).toBe(
      "Your hours a week × 52 ÷ 12 × our assumed share of 5% to 13%, × your wage (or the national median wage for the closest job, BLS, May 2025); by day 90, once texting is approved; our build estimates.",
    );
  });

  // AR-4a, R1-N1 (C364): at $1 an hour the money's low end is under $10, so no money line prints (M3) and the formula names no wage
  test("with the hours shown and no money line, the formula line drops the wage clause", () => {
    const { part } = build({ ...SHOP, wage: 1 });
    expect([part.hours === null, part.money]).toEqual([false, null]);
    expect(part.formula).toBe("Your hours a week × 52 ÷ 12 × our assumed share of 5% to 13%; by day 90, once texting is approved; our build estimates.");
  });
});

describe("shown: false leaves no hours or money (PG5b)", () => {
  test("no estimate anywhere, no BLS source; the owner's own figures stay", () => {
    const { part, sources } = build(NO_WAGE_SHOP, { shown: false });
    expect(part.shown).toBe(false);
    expect([part.hours, part.money, part.formula]).toEqual([null, null, null]);
    expect(lines(part).every((l) => l.hours === null)).toBe(true);
    expect(labelled(part).filter((l) => l.kind !== "business")).toEqual([]);
    expect(sources).toHaveLength(1);
    expect(part.dated.count).toBe(5);
  });
});

describe("every number labelled; an assumption keeps its formula and cites no source (PG5)", () => {
  test.each([["with a wage", SHOP], ["with no wage", NO_WAGE_SHOP], ["full caps", FULL]] as const)("%s", (_, answers) => {
    const { part } = build(answers, answers === FULL ? FULL_OVER : {});
    const all = labelled(part);
    expect(all.length).toBeGreaterThan(0);
    for (const l of all) {
      expect(["business", "sourced", "assumption", "computed"]).toContain(l.kind);
      if (l.kind === "assumption") expect([Boolean(l.formula), "source" in l]).toEqual([true, false]);
      if (l.kind === "computed") expect(l.formula).toBeTruthy();
      if (l.kind === "sourced") expect(part.sources).toContain(l.source);
    }
  });
});

describe("the plan's order (§9.3)", () => {
  const FIRST: InterviewAnswers = {
    ...READY, tasks: ["scheduling", "quotes", "billing", "reviews", "admin", "call_backs"],
    hours_scheduling: 5, hours_quotes: 3, hours_billing: 4, hours_reviews: 1, hours_admin: 2, hours_call_backs: 1,
  };

  test("customer-contact tasks first, then the owner's goal, then hours, in each window", () => {
    expect(order(build({ ...FIRST, goal: "money" }).part, "first_30")).toEqual(["quotes", "call_backs", "billing", "reviews", "scheduling", "admin"]);
    expect(order(build({ ...FIRST, goal: "time" }).part, "first_30")).toEqual(["quotes", "call_backs", "scheduling", "admin", "billing", "reviews"]);
    expect(order(build({ ...FIRST, goal: "save" }).part, "first_30")).toEqual(["quotes", "call_backs", "scheduling", "billing", "admin", "reviews"]);
  });

  test("equal on all of these: the table's order", () => {
    expect(order(build({ ...FIRST, hours_quotes: 1 }).part, "first_30").slice(0, 2)).toEqual(["call_backs", "quotes"]);
  });

  test("the windows in order, then the groundwork", () => {
    const { part } = build(FULL, FULL_OVER);
    expect(part.windows.map((w) => w.lines.map((l) => l.task))).toEqual([
      // contact, then goal "time", then table order (all 2 h); the cap of 6 (AR-4b fix round 1, I1) leaves repeat and messages to the count
      ["call_backs", "quotes", "scheduling", "admin", "billing", "reviews"],
      [],
      [],
      [],
    ]);
    expect(part.groundwork.lines).toEqual([]);
  });
});

describe("quick wins: Start here (§9.4)", () => {
  test("templates-only tasks in the first 30 days, up to 3: contact, then the goal, then hours", () => {
    const { part } = build(SHOP);
    expect(READINESS_QUICK_WINS).toBe(3);
    expect(starred(part)).toEqual(["quotes", "billing", "reviews"]);
    expect(part.no_quick_win).toBeNull();
  });

  test("the owner's first task comes first when it qualifies", () => {
    expect(starred(build({ ...SHOP, first_task: "scheduling" }).part)).toEqual(["quotes", "billing", "scheduling"]);
    expect(starred(build({ ...SHOP, first_task: "reviews", goal: "time" }).part)).toEqual(["quotes", "scheduling", "reviews"]);
    expect(starred(build({ ...SHOP, first_task: "answering" }).part)).toEqual(["quotes", "billing", "reviews"]); // a custom build: never
  });

  test("with no first task given, the ticked task with the most hours", () => {
    const a: InterviewAnswers = {
      ...READY, tasks: ["call_backs", "quotes", "billing", "reviews", "admin"], goal: "money",
      hours_call_backs: 1, hours_quotes: 1, hours_billing: 1, hours_reviews: 1, hours_admin: 9,
    };
    expect(starred(build(a).part)).toEqual(["call_backs", "quotes", "admin"]);
    expect(starred(build({ ...a, first_task: "billing" }).part)).toEqual(["call_backs", "quotes", "billing"]);
  });

  test("a custom build in the first 30 days is not a quick win", () => {
    const { part } = build({ ...SHOP, tasks: ["answering", "messages"], hours_messages: 2 }, { modules: LIVE });
    expect(order(part, "first_30")).toEqual(["answering", "messages"]);
    expect(starred(part)).toEqual([]);
    expect(part.no_quick_win).toBe("No quick win yet.");
  });

  test("templates only but after the first 30 days is not a quick win", () => {
    const { part } = build({ ...SHOP, tasks: ["scheduling"] }, { business_type: "appointment" }); // B7: about 4–5 weeks
    expect([placeOf(part, "scheduling"), starred(part), part.no_quick_win]).toEqual(["days_31_60", [], "No quick win yet."]);
  });

  test("M2: none qualifies: the plan's first line says so, pointing at the setup only when setup lines print", () => {
    const none: InterviewAnswers = { ...SHOP, tasks: ["answering", "bookkeeping"] };
    expect(build(none).part).toMatchObject({ before_we_start: { fixes: [] }, no_quick_win: "No quick win yet." });
    expect(build({ ...none, kickoff: "no" }).part.no_quick_win).toBe("No quick win yet: start with the setup above.");
    expect(build({ ...none, list_export: "not_sure" }).part.no_quick_win).toBe("No quick win yet: start with the setup above."); // a Not known yet line
  });
});

describe("the caps and overflow lines (§9.3, I8)", () => {
  // AR-4b fix round 1 (I1): the longest page 2 printed on two sheets at 6 fixes and 8 lines, so §10.1's cut order took step 2 (Before we
  // start caps at 4) and step 4 (plan lines cap at 6)
  test("Before we start: up to 4 fixes, then how many more", () => {
    expect(READINESS_SETUP_CAP).toBe(4);
    const { part } = build(FULL, FULL_OVER);
    // W1, C1, C3, K1, K2, R1, R2, R3, R4, M1, M4 fail
    expect(part.before_we_start).toEqual({
      fixes: [RULE_FIXES.W1, RULE_FIXES.C1, RULE_FIXES.C3, RULE_FIXES.K1],
      more: "and 7 more setup steps we go through with you",
    });
    const four: InterviewAnswers = { ...READY, business_line: "personal_cell", customer_records: "paper", list_export: "no", kickoff: "no" };
    expect(build(four).part.before_we_start.more).toBeNull();
    expect(build({ ...four, price_list: "no" }).part.before_we_start).toMatchObject({ more: "and 1 more setup step we go through with you" });
    expect(build({ ...four, price_list: "no" }).part.before_we_start.fixes).toHaveLength(4);
  });

  test("the plan: up to 6 task lines in all windows together, then how many more", () => {
    expect(READINESS_PLAN_CAP).toBe(6);
    const { part } = build(FULL, FULL_OVER);
    expect(lines(part)).toHaveLength(6);
    expect(part.more_tasks).toBe("and 7 more tasks we plan with you"); // 13 ticked
    const nine = ALL_TASKS.filter((t) => t !== "residents" && t !== "admin" && t !== "money_reports" && t !== "bookkeeping");
    expect(nine).toHaveLength(9);
    expect(build({ ...FULL, tasks: nine.slice(2) }, FULL_OVER).part.more_tasks).toBe("and 1 more task we plan with you");
    expect(build({ ...FULL, tasks: nine.slice(3) }, FULL_OVER).part.more_tasks).toBeNull();
    expect(lines(build({ ...FULL, tasks: nine.slice(3) }, FULL_OVER).part)).toHaveLength(6);
  });

  test("a cut line's hours still count by day 90", () => {
    const { part } = build({ ...FULL, office_hours_week: 26 }, FULL_OVER); // 13 × 2 h, no scaling
    expect(part.dated.count).toBe(10); // every task but the three behind blockers
    expect(part.hours!.low.formula).toBe("20 h a week × 52 ÷ 12 × 5%");
  });
});

describe("the texting mark and the notes (§9.2, §10.1)", () => {
  test("every line of a task that texts carries the mark", () => {
    const { part } = build({ ...FULL, office_hours_week: 26, approver: "owner", accountant: "yes", accounting: "xero" }, FULL_OVER);
    for (const l of lines(part)) expect(l.texts).toBe(TASKS[l.task].texts);
    expect(lines(part).filter((l) => !l.texts).map((l) => l.task)).toEqual(["admin"]);
    // N3: the proposal's own words (TEXTING_WAIT), so the two documents read alike
    expect(build(SHOP).part.texting_note).toBe("* Texting starts once the carriers approve your registration, which can take several weeks.");
    expect(build(SHOP).part.texting_note).toBe(`* ${TEXTING_WAIT}`);
  });

  test("no texting line, no note", () => {
    const { part } = build({ ...READY, tasks: ["admin", "bookkeeping"], hours_admin: 1 });
    expect(lines(part).map((l) => [l.task, l.texts])).toEqual([["admin", false], ["bookkeeping", false]]);
    expect(part.texting_note).toBeNull();
  });

  test("an Accountant or Finance Agent line brings README §4's line", () => {
    const books = "A person approves every payment and every entry in your books. We give no accounting or tax advice; your accountant checks the setup.";
    expect(build(SHOP).part.books_note).toBe(books); // bookkeeping, under the groundwork
    expect(build({ ...READY, tasks: ["money_reports"], hours_money_reports: 1 }).part.books_note).toBe(books);
    expect(build({ ...SHOP, tasks: ["quotes"] }).part.books_note).toBeNull();
  });
});

describe("words (§11, I1)", () => {
  const STUDY = /st\.?\s*louis|\bfed\b|reserve|qje|quarterly|journal|brynjolfsson|raymond|generative|survey|stud(y|ies)|paper|\bAI\b/i;

  test.each([["with a wage", SHOP, {}], ["with no wage", NO_WAGE_SHOP, {}], ["full caps", FULL, FULL_OVER], ["hours off", SHOP, { shown: false }]] as const)(
    "every sentence passes readinessWordProblems: %s",
    (_, answers, over) => {
      const { part, sources } = build(answers, over);
      for (const s of [...strings(part), ...sources.map((r) => r.name)]) expect([s, readinessWordProblems(s)]).toEqual([s, []]);
    },
  );

  test("I2, M7: the fixed sentences AR-4b prints, word for word (§7, §9.2, §10.1, §11)", () => {
    expect(READINESS_WORDS).toMatchObject({
      build_label: "Build times are our estimates.",
      sheets: "Some workflows are built for your business after you sign; your proposal states the build time for each.",
      we_build: "We build and run the work this plan names. This page is how we would start.",
      not_a_promise: "Not a promise.",
      closing: "Not a promise. Your own numbers, with our assumed share of what can run without you.",
      no_quick_win: "No quick win yet: start with the setup above.",
      no_quick_win_alone: "No quick win yet.",
    });
    expect(READINESS_WORDS.label("Nov 5, 2026")).toBe(
      "A Trifecta checklist of your answers and what we saw on Nov 5, 2026. It is not a score of your business and not a prediction of results.",
    );
  });

  // AR-4b (§10.1, §11, N1, I5): the rest of page 2's furniture, so every word the page prints is a word-checked constant here
  test("AR-4b: page 2's title, header, lead line, headings, marks and method, word for word", () => {
    expect(READINESS_WORDS).toMatchObject({
      title: "Your time-back plan",
      lead: "Make you more money: calls, leads and estimates that wait today get a reply from you, in your words.",
      plan: "Your 30/60/90-day plan",
      before_we_start: "Before we start",
      start_here: "Start here",
      method_heading: "How we worked it out",
      method: "We matched each task you named to one of our roles, checked your answers and what we saw against what each role needs to run, and dated each task by its build time.",
      sources: "Sources",
    });
    expect([READINESS_WORDS.from_call("Nov 5, 2026"), READINESS_WORDS.prepared_by("Trifecta")]).toEqual(["From our call on Nov 5, 2026", "Prepared by Trifecta"]);
  });

  test("the fixed sentences, every fix and every Not known yet line pass too", () => {
    const all = [...strings(READINESS_WORDS), READINESS_WORDS.label("Nov 5, 2026"), READINESS_WORDS.from_call("Nov 5, 2026"), READINESS_WORDS.prepared_by("Trifecta"),
      ...Object.values(RULE_FIXES), ...Object.values(NOT_KNOWN).map((w) => `Not known yet: ${w}.`)];
    expect(all.length).toBeGreaterThan(40);
    for (const s of all) expect([s, readinessWordProblems(s)]).toEqual([s, []]);
  });

  test("no formula line names a study", () => {
    for (const p of [build(SHOP).part, build(NO_WAGE_SHOP).part, build({ ...SHOP, office_hours_week: 20 }).part]) {
      for (const f of [p.formula!, ...labelled(p).flatMap((l) => (l.formula ? [l.formula] : []))]) expect([f, STUDY.test(f)]).toEqual([f, false]);
    }
    expect(STUDY.test("our assumed share (St. Louis Fed)")).toBe(true);
  });
});
