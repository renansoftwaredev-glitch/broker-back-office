import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { INDUSTRY_AUDITS } from "@/lib/business-audit/industries";
import {
  ANSWER_KEYS,
  answersFinishSchema,
  answersReadSchema,
  answersSaveSchema,
  answersShape,
  BUSINESS_TYPE_ARCHETYPES,
  BUSINESS_TYPES,
  CHOICE_NAMES,
  CHOICES,
  MESSAGE_CHANNELS,
  PACK_BUSINESS_TYPES,
  PARTS,
  type PartKey,
  QUESTIONS,
  readinessWordProblems,
  refLine,
  REFS,
  type RefKey,
  ROLES,
  TASK_KEYS,
  TASKS,
} from "@/lib/business-audit/readiness-registry";
import { claimProblems, vendorProblem } from "@/lib/funding/claims";
import { loadAllPacks } from "@/lib/packs/load";
import { packSchema } from "@/lib/packs/schema";

// Task AR-3a (ai-readiness-spec.md revision 2.1, §6.2, §8.1, §8.3, §11, §14.1, §19, §24 item 2).

const KEY = /^[a-z_]{1,40}$/;
const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown) => schema.safeParse(value).success;
const t40 = (c: string) => c.repeat(40);

describe("the answers' shape (§14.1, the same rule as AR-1's definer)", () => {
  test("numbers 0 to 500 in steps of 0.5, tokens and arrays of at most 14 tokens pass", () => {
    expect(ok(answersShape, { a: 0, b: 0.5, c: 500, d: "not_sure", e: Array(14).fill("x"), f: [] })).toBe(true);
  });
  test.each([
    ["500.5", 500.5], ["0.25", 0.25], ["-1", -1], ["a 9-digit number", 123456789], ["a 16-digit number", 4111111111111111],
    ["an uppercase token", "Not_sure"], ["a long token", "a".repeat(41)], ["a token with a space", "not sure"], ["an empty token", ""],
    ["a digit in a token", "b2"], ["a 15-item array", Array(15).fill("x")], ["an array holding a number", ["x", 1]],
    ["a nested object", { a: 1 }], ["true", true], ["null", null],
    // a hair off a half: zod's multipleOf tolerance passed these, the SQL's value * 2 = trunc(value * 2) refuses them (review M1)
    ["22.500000000000004", 22.500000000000004], ["100.00000000000001", 100.00000000000001], ["1e-16", 1e-16],
  ])("refuses %s", (_, value) => {
    expect(ok(answersShape, { some_key: value })).toBe(false);
  });
  test("refuses a key that is not lowercase letters and underscores, or longer than 40", () => {
    for (const key of ["Hours", "hours-1", "hours1", "a".repeat(41), ""]) expect(ok(answersShape, { [key]: 1 }), key).toBe(false);
    expect(ok(answersShape, { [t40("a")]: 1 })).toBe(true);
  });
  test("at most 60 keys", () => {
    const letter = (i: number) => String.fromCharCode(97 + i);
    const keys = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${letter(i % 26)}${letter(Math.floor(i / 26))}`, 1]));
    expect(ok(answersShape, keys(60))).toBe(true);
    expect(ok(answersShape, keys(61))).toBe(false);
  });
  test("at most 4,000 bytes as the database writes the object (jsonb text: a space after each comma and colon)", () => {
    // six keys of 40 letters, each with 14 tokens of 40 letters: 6 × 662 = 3,972 bytes; a seventh short entry adds key + token + 8
    const big = (token: string) => ({
      ...Object.fromEntries(["a", "b", "c", "d", "e", "f"].map((c) => [t40(c), Array(14).fill(t40("x"))])),
      [t40("g").slice(0, 10)]: token,
    });
    expect(ok(answersShape, big("y".repeat(10)))).toBe(true); // 4,000
    expect(ok(answersShape, big("y".repeat(11)))).toBe(false); // 4,001
  });
  test("every key and token the interview schema accepts passes the shape, so a valid form always saves", () => {
    const keys = Object.keys(answersReadSchema.out.shape);
    expect(Object.keys(answersSaveSchema.out.shape)).toEqual(keys);
    expect(keys.length).toBeLessThanOrEqual(60);
    for (const key of keys) expect(key).toMatch(KEY);
    // how and business_type are AR-1's own columns with their own checks (b2b_coaching has a digit), never keys of answers
    const { how, business_type, ...stored } = CHOICES;
    void how; void business_type;
    for (const token of [...TASK_KEYS, ...Object.values(stored).flatMap((c) => Object.keys(c))]) expect(token).toMatch(KEY);
    expect(TASK_KEYS.length).toBeLessThanOrEqual(14);
  });
});

// A finished interview that passes, to break one answer at a time.
const done = {
  office_hours_week: 30, wage: 22.5, tasks: ["answering", "billing", "messages"], hours_answering: 10, hours_billing: 4, hours_messages: 2.5,
  first_task: "billing", message_channels: ["email", "social"], business_line: "both", customer_records: "software", card_payments: "square",
  list_export: "not_sure", price_list: "yes", handover_person: "no", kickoff: "yes", goal: "money",
};

describe("the interview's answers (§6.2)", () => {
  test("the allowed answer keys, the list the save will refuse others by (C359)", () => {
    expect(ANSWER_KEYS).toEqual(["office_hours_week", "wage", "tasks", ...TASK_KEYS.map((t) => `hours_${t}`), "first_task", "message_channels",
      "business_line", "customer_records", "card_payments", "accounting", "list_export", "marketing_consent", "price_list", "review_link",
      "handover_person", "approver", "accountant", "kickoff", "goal"]);
  });
  test("a full set of answers passes unchanged, saved or read", () => {
    expect(answersSaveSchema.parse(done)).toEqual(done);
    expect(answersReadSchema.parse(done)).toEqual(done);
  });
  test("saving refuses an unknown key (§19, C359)", () => {
    expect(ok(answersSaveSchema, { ...done, owner_name: "smith" })).toBe(false);
    expect(ok(answersSaveSchema, { ...done, hours_typing: 3 })).toBe(false);
    expect(ok(answersFinishSchema("job_estimate"), { ...done, owner_name: "smith" })).toBe(false);
  });
  test("reading a stored row drops an unknown key of the right form, so nothing spelled in it reaches a page", () => {
    expect(answersReadSchema.parse({ ...done, owner_name: "smith", hours_typing: 3 })).toEqual(done);
  });
  test("a draft may leave anything out", () => {
    expect(answersSaveSchema.parse({})).toEqual({});
    expect(answersReadSchema.parse({})).toEqual({});
  });
  test.each([
    ["office_hours_week", 0.5, false], ["office_hours_week", 1, true], ["office_hours_week", 400, true], ["office_hours_week", 400.5, false],
    ["wage", 0.5, false], ["wage", 1, true], ["wage", 22.5, true], ["wage", 22.25, false], ["wage", 500, true], ["wage", 500.5, false],
    ["hours_answering", 0, false], ["hours_answering", 0.5, true], ["hours_answering", 80, true], ["hours_answering", 80.5, false],
    ["hours_residents", 0.25, false], ["wage", -1, false], ["wage", "22", false],
    ["wage", 22.500000000000004, false], ["office_hours_week", 100.00000000000001, false],
  ])("%s = %s passes: %s", (key, value, passes) => {
    expect(ok(answersSaveSchema, { [key]: value })).toBe(passes);
    expect(ok(answersReadSchema, { [key]: value })).toBe(passes);
  });
  test("choices are the registry's tokens only, and a list holds no repeat", () => {
    expect(ok(answersSaveSchema, { tasks: ["answering", "typing"] })).toBe(false);
    expect(ok(answersSaveSchema, { tasks: ["answering", "answering"] })).toBe(false);
    expect(ok(answersSaveSchema, { tasks: [...TASK_KEYS] })).toBe(true);
    expect(ok(answersSaveSchema, { message_channels: ["email", "email"] })).toBe(false);
    expect(ok(answersSaveSchema, { message_channels: ["texts"] })).toBe(false);
    expect(ok(answersSaveSchema, { business_line: "landline" })).toBe(false);
    expect(ok(answersSaveSchema, { card_payments: "Stripe" })).toBe(false);
    expect(ok(answersSaveSchema, { first_task: "typing" })).toBe(false);
  });
});

describe("finishing an interview (§6.2's required answers)", () => {
  const issues = (answers: object, type: Parameters<typeof answersFinishSchema>[0] = "job_estimate") => {
    const r = answersFinishSchema(type).safeParse(answers);
    return r.success ? [] : r.error.issues.map((i) => i.path.join("."));
  };
  test("a full set finishes", () => {
    expect(issues(done)).toEqual([]);
    expect(issues({ office_hours_week: 5, tasks: ["admin"], hours_admin: 0.5, goal: "time" }, null)).toEqual([]);
  });
  test("the total hours, at least one task, the hours of every ticked task and the goal are required", () => {
    const { office_hours_week, goal, hours_billing, ...rest } = done;
    void office_hours_week; void goal; void hours_billing;
    expect(issues(rest).sort()).toEqual(["goal", "hours_billing", "office_hours_week"]);
    const { tasks, first_task, ...noTasks } = done;
    void tasks; void first_task;
    expect(issues({ ...noTasks, tasks: [] })).toEqual(["tasks"]);
    expect(issues(noTasks)).toEqual(["tasks"]);
  });
  test("the task handed off first is one of the ticked tasks", () => {
    expect(issues({ ...done, first_task: "quotes" })).toEqual(["first_task"]);
  });
  test("tenant requests are only for property management", () => {
    const residents = { ...done, tasks: ["residents"], hours_residents: 6, first_task: "residents" };
    expect(issues(residents, "job_estimate")).toEqual(["tasks"]);
    expect(issues(residents, null)).toEqual(["tasks"]);
    expect(issues(residents, "property")).toEqual([]);
  });
  test("a bound still holds when finishing", () => {
    expect(issues({ ...done, wage: 500.5 })).toEqual(["wage"]);
  });
});

describe("the task registry (§8.1)", () => {
  test("the 13 tasks in the spec's order, each mapped to one role", () => {
    expect(TASK_KEYS).toEqual(["answering", "call_backs", "messages", "new_leads", "scheduling", "quotes", "billing", "reviews", "repeat", "admin",
      "bookkeeping", "money_reports", "residents"]);
    for (const key of TASK_KEYS) expect(new Set(TASKS[key].refs.map((r) => REFS[r].role)).size, key).toBe(1);
  });
  test("the REFs, the texts mark and the property-only task", () => {
    expect(Object.fromEntries(TASK_KEYS.map((k) => [k, TASKS[k].refs.join(" ")]))).toEqual({
      answering: "FD-6", call_backs: "FD-2", messages: "FD-1", new_leads: "FD-3", scheduling: "FD-4 FD-5", quotes: "SA-2",
      billing: "BC-1 BC-2 BC-3 BC-5", reviews: "OM-4 OM-5", repeat: "SA-5", admin: "OM-1", bookkeeping: "AC-1 AC-2 AC-3 AC-4 AC-5",
      money_reports: "FA-1 FA-2 FA-3", residents: "PM-1 PM-2",
    });
    expect(TASK_KEYS.filter((k) => !TASKS[k].texts)).toEqual(["admin", "bookkeeping", "money_reports"]);
    expect(TASK_KEYS.filter((k) => TASKS[k].only)).toEqual(["residents"]);
    expect(TASKS.residents.only).toBe("property");
  });
  test("the owner-facing labels and goal tags, as §8.1 gives them (the spec's residents note is its `only`)", () => {
    expect(Object.fromEntries(TASK_KEYS.map((k) => [k, `${TASKS[k].label} | ${TASKS[k].goals.join(" ")}`]))).toEqual({
      answering: "Answering calls and taking messages | time money",
      call_backs: "Calling back missed calls | money",
      messages: "Replying to customer messages | time",
      new_leads: "Getting back to new leads and web requests | money",
      scheduling: "Booking, confirming and rescheduling visits | time save",
      quotes: "Following up on quotes and estimates | money",
      billing: "Sending invoices and chasing payments | money save",
      reviews: "Asking for reviews and replying to them | money",
      repeat: "Bringing back past customers | money",
      admin: "Task lists and the daily summary | time",
      bookkeeping: "Bookkeeping: receipts, supplier bills, matching payments | save",
      money_reports: "Cash, budget and monthly numbers | save",
      residents: "Tenant requests and maintenance jobs | time",
    });
  });
  test("the 25 workflows the tasks use, and no other", () => {
    expect(Object.keys(REFS).sort()).toEqual([...new Set(TASK_KEYS.flatMap((k) => TASKS[k].refs))].sort());
    expect(Object.keys(REFS)).toHaveLength(25);
  });
  test("the conditional parts: FD-1 by channel, FD-4 for appointment and membership, SA-5 for hospitality, BC-1 by card processor", () => {
    expect(REFS["FD-1"].parts).toEqual([{ part: "B3", channel: "email" }, { part: "B4", channel: "web_chat" }, { part: "B5", channel: "social" }]);
    expect(REFS["FD-4"].parts).toEqual([{ part: "B7", types: ["appointment", "membership"] }]);
    expect(REFS["SA-5"].parts).toEqual([{ part: "B18", types: ["hospitality_retail"] }, { part: "B9", types: ["hospitality_retail"] }]);
    expect(REFS["SA-5"].h_for).toEqual(["hospitality_retail"]);
    expect(REFS["BC-1"].parts).toEqual([{ part: "B19", cards: ["square", "paypal", "nmi"] }]);
  });
  test("an audit industry sets the business type; every audit industry but med-spa (BA009) has one", () => {
    expect(Object.keys(PACK_BUSINESS_TYPES).sort()).toEqual(Object.keys(INDUSTRY_AUDITS).filter((k) => k !== "med-spa").sort());
  });
  test("every business type maps to an existing pack archetype (EN570), and each industry's pack has its type's archetype", () => {
    expect(BUSINESS_TYPE_ARCHETYPES).toEqual({
      job_estimate: "job-estimate", appointment: "appointment", membership: "membership", consult: "consult", hospitality_retail: "visit",
      b2b_coaching: "b2b", property: "b2b",
    });
    expect(Object.keys(BUSINESS_TYPE_ARCHETYPES)).toEqual([...BUSINESS_TYPES]);
    const archetypes: readonly string[] = packSchema.shape.archetype.options;
    for (const [type, archetype] of Object.entries(BUSINESS_TYPE_ARCHETYPES)) expect(archetypes, type).toContain(archetype);
    const packs = new Map(loadAllPacks().map((p) => [p.key, p.archetype]));
    for (const archetype of archetypes) expect(packs.get(archetype), archetype).toBe(archetype); // each archetype is a base pack
    for (const [pack, type] of Object.entries(PACK_BUSINESS_TYPES)) expect(packs.get(pack), pack).toBe(BUSINESS_TYPE_ARCHETYPES[type]);
  });
});

describe("the question registry (§6.2)", () => {
  test("the questions in order, each with the condition it is asked on", () => {
    expect(QUESTIONS.map((q) => `${q.key}: ${q.if_tasks?.join(" ") ?? (q.if_no_industry ? "no industry" : "always")}`)).toEqual([
      "how: always", "business_type: no industry", "office_hours_week: always", "wage: always", "tasks: always", "hours: always",
      "first_task: always", "message_channels: messages", "business_line: always", "customer_records: always", "card_payments: billing",
      "accounting: bookkeeping money_reports", "list_export: always", "marketing_consent: repeat", "price_list: answering messages",
      "review_link: reviews", "handover_person: answering call_backs messages new_leads", "approver: bookkeeping residents",
      "accountant: bookkeeping money_reports", "kickoff: always", "goal: always",
    ]);
  });
  test("every stored answer is asked by a question, and every question but the two columns stores one", () => {
    const stored = QUESTIONS.flatMap((q) => (q.key === "hours" ? TASK_KEYS.map((t) => `hours_${t}`) : [q.key])).filter((k) => k !== "how" && k !== "business_type");
    expect(stored).toEqual([...ANSWER_KEYS]);
  });
  test("the required flags are the finish check's, plus AR-1's two columns", () => {
    const missing = (answers: object) => {
      const r = answersFinishSchema(null).safeParse(answers);
      return r.success ? [] : r.error.issues.map((i) => String(i.path[0]).replace(/^hours_.*/, "hours"));
    };
    const finish = new Set([...missing({}), ...missing({ tasks: ["admin"] })]);
    expect(QUESTIONS.filter((q) => q.required).map((q) => q.key).sort()).toEqual([...finish, "how", "business_type"].sort());
  });
});

// README §2.2-2.3, §5 and §6 (docs/offers/ai-staff/README.md), parsed by fixed rules.
const readme = readFileSync("docs/offers/ai-staff/README.md", "utf8");
const section = (from: string, to: string) => readme.slice(readme.indexOf(from), readme.indexOf(to));
const rows = (text: string) => text.split("\n").filter((l) => l.startsWith("|") && !l.startsWith("|---")).map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));
const pick = (cell: string, letter: "P" | "B") => [...cell.matchAll(new RegExp(`\\b${letter}\\d+\\b`, "g"))].map((m) => m[0]).sort();

type ReadmeRef = { role: string; tier: string; blocks: string[]; parts: string[] };
function readmeRefs(): Map<string, ReadmeRef> {
  const refs = new Map<string, ReadmeRef>();
  // §2.2: groups of REF | role's workflow | Tier | Blocks; §2.3: REF | workflow | Blocks, every one H ("all H, all built to order")
  for (const [text, width] of [[section("### 2.2", "### 2.3"), 4], [section("### 2.3", "### 2.4"), 3]] as const) {
    let header: string[] = [];
    for (const cells of rows(text)) {
      if (cells[0] === "REF") { header = cells; continue; }
      for (let i = 0; i < cells.length; i += width) {
        if (!/^[A-Z]{2}-\d$/.test(cells[i]!)) continue;
        const blocks = cells[i + width - 1]!;
        refs.set(cells[i]!, { role: header[i + 1]!, tier: width === 4 ? cells[i + 2]! : "H", blocks: pick(blocks, "P"), parts: pick(blocks, "B") });
      }
    }
  }
  return refs;
}

// §8.3's rules for README §5's weeks: the first number or range (a–b, or a-b with a hyphen), "under 1" as 1, anything after it ignored.
function weeks(cell: string): [number, number] {
  if (cell.startsWith("under 1")) return [1, 1];
  const m = /^(\d+)(?:[–-](\d+))?/.exec(cell);
  if (!m) throw new Error(`No weeks in "${cell}"`);
  return [Number(m[1]), Number(m[2] ?? m[1])];
}
function readmeParts(): Map<string, { weeks: [number, number]; outside: boolean }> {
  const parts = new Map<string, { weeks: [number, number]; outside: boolean }>();
  for (const cells of rows(section("## 5. Built to order", "## 6."))) {
    const key = /^(B\d+) /.exec(cells[0]!)?.[1];
    // waits on someone else's review: an app review (Meta, the accounting vendors) or a partner's gate (not B18's "$197 gated" price)
    if (key) parts.set(key, { weeks: weeks(cells[3]!), outside: /app review|partner-gated/i.test(cells.join(" ")) });
  }
  return parts;
}

describe("parity with README §2.2-2.3, §5 and §6 (§8.3)", () => {
  test("the week rules", () => {
    expect(weeks("6–8")).toEqual([6, 8]);
    expect(weeks("3-4")).toEqual([3, 4]);
    expect(weeks("under 1")).toEqual([1, 1]);
    expect(weeks("3–5 (Meta review [A])")).toEqual([3, 5]);
    expect(weeks("3–4 each")).toEqual([3, 4]);
    expect(weeks("2–4 each (partner-gated longer)")).toEqual([2, 4]);
    expect(weeks("2 each")).toEqual([2, 2]);
    expect(weeks("3")).toEqual([3, 3]);
  });
  test("every REF is in the README with the same role, tier, building blocks and parts (SA-5: P12, P13, P15, P17)", () => {
    const readmeByRef = readmeRefs();
    expect(readmeByRef.get("SA-5")?.blocks).toEqual(["P12", "P13", "P15", "P17"]);
    for (const [ref, r] of Object.entries(REFS)) {
      const row = readmeByRef.get(ref);
      expect(row, ref).toBeDefined();
      expect({ role: ROLES[r.role].name, tier: r.tier, blocks: [...r.blocks].sort(), parts: r.parts.map((p) => p.part).sort() }, ref).toEqual(row);
    }
  });
  test("SA-5 is a custom build for hospitality, as the README's name says", () => {
    expect(rows(section("### 2.2", "### 2.3")).flat().find((c) => c.startsWith("Win-back"))).toMatch(/hospitality[^)]*, H\)/);
  });
  test("every part's weeks and outside approval match README §5 (B5, B11 and B18 wait on someone else)", () => {
    const readmeByPart = readmeParts();
    for (const [key, part] of Object.entries(PARTS)) {
      expect(readmeByPart.get(key), key).toEqual({ weeks: [...part.weeks], outside: part.outside_approval === true });
    }
    expect(Object.keys(PARTS).filter((k) => PARTS[k as PartKey].outside_approval)).toEqual(["B5", "B11", "B18"]);
  });
  test("the order of parts: B14 and B15 after B11, B20 after B10", () => {
    expect(Object.entries(PARTS).filter(([, p]) => p.after).map(([k, p]) => `${k}<${p.after}`)).toEqual(["B14<B11", "B15<B11", "B20<B10"]);
  });
  test("the registry holds the parts its workflows use, and no part is built yet (B1 is built only by MODULES.ai_agents)", () => {
    const used = new Set(Object.values(REFS).flatMap((r) => r.parts.map((p) => p.part)));
    expect(Object.keys(PARTS).sort()).toEqual([...used].sort());
    for (const [key, part] of Object.entries(PARTS)) expect("evidence" in part, key).toBe(false);
  });
  test("each role's closest BLS job and median wage match README §6", () => {
    const table = rows(section("**Against a part-time hire**", "**Against our own add-ons**")).slice(1);
    const readmeBls = Object.fromEntries(table.map((c) => [c[0], { job: /\[([^\]]+)\]/.exec(c[1]!)?.[1], cents: Math.round(Number(/\$(\d+\.\d\d)\/h/.exec(c[2]!)?.[1]) * 100) }]));
    expect(Object.fromEntries(Object.values(ROLES).map((r) => [r.name, r.bls]))).toEqual(readmeBls);
  });
});

// Every owner-facing sentence AR-3a holds: the 25 names and lines (FD-1 for each set of channels), the task labels, the role names and the
// BLS jobs the sources name.
const channelSets = [[], ["email"], ["web_chat"], ["social"], ["email", "web_chat"], ["email", "social"], ["web_chat", "social"], [...MESSAGE_CHANNELS]] as const;
const sentences = [
  ...Object.keys(REFS).flatMap((ref) => [REFS[ref as RefKey].name, ...channelSets.map((c) => refLine(ref as RefKey, c))]),
  ...TASK_KEYS.map((k) => TASKS[k].label),
  ...Object.values(ROLES).flatMap((r) => [r.name, r.bls.job]),
];
const STEMS = /(?<![\p{L}\p{N}])(?:fund|loan|lend|credit)/iu;

describe("the words (§11)", () => {
  test.each(sentences)("passes every word check: %s", (text) => {
    expect(claimProblems(text)).toEqual([]);
    expect(vendorProblem(text)).toBe(false);
    expect(text).not.toMatch(STEMS);
    expect(text).not.toMatch(/(?<![\p{L}\p{N}])A\.?I(?![\p{L}])/u);
    for (const name of CHOICE_NAMES) expect(text.toLowerCase()).not.toContain(name.toLowerCase());
    expect(text).not.toMatch(/[{}]/);
    expect(readinessWordProblems(text)).toEqual([]);
  });
  test("the product names among the interview's choices are the seven card processors and accounting software", () => {
    expect([...CHOICE_NAMES]).toEqual(["Stripe", "Authorize.net", "Square", "PayPal", "NMI", "QuickBooks Online", "Xero"]);
    const labels = [...Object.values(CHOICES.card_payments), ...Object.values(CHOICES.accounting)];
    for (const name of CHOICE_NAMES) expect(labels).toContain(name);
  });
  test.each([
    ["AI replies to every text"], ["A.I. answers"], ["Our CRM"], ["We guarantee more jobs"], ["Synced to HubSpot"], ["Booked through Jobber"],
    ["Get funding today"], ["A small business loan"], ["Lenders call you"], ["Your credit score"], ["Paid by Stripe"], ["Your authorize.net account"],
    ["Your QuickBooks Online books"], ["Square payments"], ["Your NMI gateway"], ["XERO books"], ["Funds in your account"],
  ])("refuses %s", (text) => {
    expect(readinessWordProblems(text).length).toBeGreaterThan(0);
  });
  test.each([["Review requests need your Google review link."], ["A refund goes out the same day."], ["Your calendar"], ["Said and paid"], ["You authorize net payments only."]])(
    "passes %s (Google is a source the audit names, Decision 3)",
    (text) => {
      expect(readinessWordProblems(text)).toEqual([]);
    },
  );
});

describe("FD-1's line names the channels the owner chose (§24 item 2)", () => {
  const tail = " in one thread per customer, with replies drafted for you to send; money questions and anyone who asks for a person go to your team.";
  test.each([
    // the chosen parts join as a list: ", " between them, " and " before the last (review I1); the approved words do not change
    [[], "Texts, calls and voicemails"],
    [["email"], "Texts, calls and voicemails and emails"],
    [["web_chat"], "Texts, calls and voicemails and website chats"],
    [["social"], "Texts, calls and voicemails and social media messages"],
    [["web_chat", "email"], "Texts, calls and voicemails, emails and website chats"],
    [["social", "email"], "Texts, calls and voicemails, emails and social media messages"],
    [["web_chat", "social"], "Texts, calls and voicemails, website chats and social media messages"],
    [["web_chat", "email", "social"], "Texts, calls and voicemails, emails, website chats and social media messages"],
  ] as const)("%j", (channels, head) => {
    expect(refLine("FD-1", channels)).toBe(head + tail);
  });
  test("no other line has a channel part, and its own line is the same whatever the channels", () => {
    for (const ref of Object.keys(REFS).filter((r) => r !== "FD-1")) {
      expect(REFS[ref as RefKey].line, ref).not.toMatch(/[{}]/);
      expect(refLine(ref as RefKey, [...MESSAGE_CHANNELS])).toBe(REFS[ref as RefKey].line);
    }
  });
});
