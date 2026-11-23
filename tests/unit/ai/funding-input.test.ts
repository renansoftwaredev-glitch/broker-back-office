// Task F2-P (Ruling EN970): AI on a funding client of our own agency. Nothing sent to the model for a funding client holds an SSN, an ITIN, an
// EIN, a date of birth, a bank account or routing number, or a line of a bank statement: runAiStep, runAiStructured and streamReceptionist
// strip every input (fundingSafe) when the caller says the client is on funding, and every call in src says whether it is (a required flag,
// pinned below). The cap: null is no monthly cap (ai_step_facts for our own agency's clients); a missing cap is $0 (fail closed).
// Fix round 1 (task-f2-p-review.md I1, I2, I3, M1, M2, M3): folded text (spaced and non-ASCII dashes, fullwidth digits, hidden characters),
// statement transaction lines, more labels and date forms, the draft's instructions, the doors to the model.
// Fix round 2 (task-f2-p-rereview.md R1, R2, m1 to m8): a statement pasted into a collapsed thread line, numbers changed for nobody but
// funding (mask joins only SSN and EIN shapes), the wider fold, more birth and last-four forms, transaction words only with an amount, the
// receptionist's knowledge, JSON numbers, the doors' imports.
import type Anthropic from "@anthropic-ai/sdk";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { fundingSafe, fundingSafeJson } from "@/lib/ai/funding-input";
import { aiBlocked, type AiFacts, receptionistSystem, runAiStep, runAiStructured, streamReceptionist } from "@/lib/ai/step";
import { statementReaderBlocked } from "@/lib/ai/statement";
import { mask } from "@/lib/calls/transcript-text";
import { replyInput } from "@/lib/conversations/suggest";
import { fakeClaude } from "../receptionist/fixtures";
import { TEST_RUN } from "./run-fixture";

describe("fundingSafe", () => {
  it.each([
    ["an SSN", "My social is 123-45-6789, thanks", "My social is [removed], thanks"],
    ["an ITIN", "ITIN 912-70-1234 is mine", "ITIN [removed] is mine"],
    ["an EIN", "Our EIN is 12-3456789.", "Our EIN is [removed]."],
    ["a bare EIN after its label", "EIN: 123456789", "EIN: [removed]"],
    ["a long account number", "Send it to 000123456789 please", "Send it to [removed] please"],
    ["a short account number after its label", "account number 4421 is the business one", "account number [removed] is the business one"],
    ["a routing number", "Routing 021000021, checking", "Routing [removed], checking"],
    ["a labelled birth date", "DOB: 01/15/1980", "DOB: [removed]"],
    ["a labelled birth date with a short year", "date of birth 3/5/80 for the owner", "date of birth [removed] for the owner"],
    ["a written birth date", "I was born March 3, 1975 in Tampa", "I was born [removed] in Tampa"],
    ["any full date in a birth year", "Owner 2: 07/04/1969", "Owner 2: [removed]"],
    ["a card number", "Card 4111 1111 1111 1111 exp 12/27", "Card [removed] exp 12/27"],
    // fix round 1, review I1: folded first (spaced dashes, an en dash, fullwidth digits, hidden characters), and the social labels
    ["an SSN with spaced dashes", "My social security number is 123 - 45 - 6789", "My social security number is [removed]"],
    ["an SSN with en dashes", "my social is 123–45–6789", "my social is [removed]"],
    ["an SSN after its label, en dashes", "SSN 123–45–6789", "SSN [removed]"],
    ["an EIN with a spaced en dash", "ein 12 – 3456789", "ein [removed]"],
    ["an SSN in fullwidth digits", "My SSN is １２３４５６７８９", "My SSN is [removed]"],
    ["an SSN with hidden characters", "SSN 123​-45-⁠6789", "SSN [removed]"],
    ["an SSN with a minus sign", "ss# 123−45−6789", "ss# [removed]"],
    ["digits after the social label", "social 4421 0098", "social [removed]"],
    // review M1: a day-Mon-year birth date, a short date near a birth label, account numbers after "ending" or "is:"
    ["a day-month-year birth date", "dob 15-Mar-1980", "dob [removed]"],
    ["a short date soon after a birth label", "born in Tampa on 3/15/80", "born in Tampa on [removed]"],
    ["an account number after ending", "checking acct ending 1234567", "checking acct ending [removed]"],
    ["an account number after is:", "account is: 1234567", "account is: [removed]"],
    // fix round 2, m8: cases only the social and ss# labels catch (no SSN shape, under 8 digits)
    ["the last four after the social label", "last four of my social is 6789", "last four of my social is [removed]"],
    ["the last four after ss#", "ss# 6789", "ss# [removed]"],
    // m1: other hidden characters and dashes, other scripts' digits, several spaces or tabs, and slashes, underscores, commas or middle dots
    // between groups after a label
    ["an SSN with a soft hyphen and marks", "SSN 123\u00AD-45-\u200E6789", "SSN [removed]"],
    ["an SSN with isolates and a variation selector", "SSN 123\u2066-45\uFE0F-6789\u2069", "SSN [removed]"],
    ["an SSN with a hyphen bullet", "SSN 123\u204345\u20436789", "SSN [removed]"],
    ["an SSN with a two-em dash", "SSN 123\u2E3A45\u2E3A6789", "SSN [removed]"],
    ["an EIN in Arabic-Indic digits", "EIN \u0661\u0662-\u0663\u0664\u0665\u0666\u0667\u0668\u0669", "EIN [removed]"],
    ["an account number in Devanagari digits", "account \u0967\u0968\u0969\u096A\u096B\u096C\u096D\u096E", "account [removed]"],
    ["an SSN with double spaces", "SSN 123  45  6789", "SSN [removed]"],
    ["an SSN with tabs", "it is 123\t45\t6789", "it is [removed]"],
    ["an SSN with slashes after its label", "SSN 123/45/6789", "SSN [removed]"],
    ["an EIN with an underscore after its label", "EIN 12_3456789", "EIN [removed]"],
    ["an account number with commas after its label", "acct 1,234,567", "acct [removed]"],
    ["a routing number with middle dots after its label", "routing 021\u00B7000\u00B7021", "routing [removed]"],
    // m2: more birth labels and forms, and a label further before the date
    ["a DOB of six digits", "DOB 031580", "DOB [removed]"],
    ["a DOB of seven digits", "DOB 3151980", "DOB [removed]"],
    ["a DOB with spaces", "DOB 3 15 80", "DOB [removed]"],
    ["a bday", "bday 3/15/80", "bday [removed]"],
    ["a b-day", "my b-day is 3/15/80", "my b-day is [removed]"],
    ["a Birth: label", "Birth: 3/15/80", "Birth: [removed]"],
    ["a D/O/B label", "D/O/B 03/15/80", "D/O/B [removed]"],
    ["a month and year after born", "born March 1980", "born [removed]"],
    ["a label well before the date", "date of birth, as it reads on the license, is 3/15/80", "date of birth, as it reads on the license, is [removed]"],
    // m3: account and SSN last-four phrasings
    ["an account after checking", "my checking is 1234567", "my checking is [removed]"],
    ["an account after ending with", "acct ending with 4321", "acct ending with [removed]"],
    ["an SSN that ends in", "my ssn ends in 6789", "my ssn ends in [removed]"],
    ["an SSN after soc sec", "soc sec ending 6789", "soc sec ending [removed]"],
    ["the last 4 after social, are", "last 4 of my social are 6789", "last 4 of my social are [removed]"],
  ])("removes %s", (_what, text, safe) => {
    expect(fundingSafe(text)).toBe(safe);
  });

  it("removes each line of a bank statement", () => {
    expect(fundingSafe("Contact: here you go\nContact: Beginning balance $12,400.12 on 10/01\nContact: Deposits and other credits 18,220.00\nContact: thanks")).toBe(
      "Contact: here you go\n[removed]\n[removed]\nContact: thanks",
    );
    expect(fundingSafe("Statement period 10/01 to 10/31. Ending balance 4,210.55")).toBe("[removed]");
  });

  // fix round 1, review I2: transaction lines (a short date with a cents amount, or a transaction word)
  it.each([
    "10/02 POS PURCHASE WALMART #1234 -45.67 1,234.56",
    "10/03 ACH DEPOSIT STRIPE TRANSFER 2,500.00",
    "Total deposits $45,210.00, NSF fee 3x",
    "Contact: 10-04 MOBILE TRANSFER 300.00",
    "Overdraft fee 35.00",
    "Incoming wire from Lender LLC 25,000.00",
    "ACH credit $1,200",
    "NSF fee 35.00",
    "Deposit of $2,000 cleared today",
    "Withdrawal 1,200.00 on the 5th",
    "Total withdrawals 12,300.00",
    "Debit card purchase at Shell",
    "Check #1043 cleared",
  ])("removes the statement line %s", (line) => {
    expect(fundingSafe(line)).toBe("[removed]");
  });

  it("keeps plain file talk, this year's dates and times", () => {
    for (const plain of [
      "Can you send the June statement?",
      "Can you send the October statement?",
      "We got 3 of your 6 statements",
      "Call me at 3 PM on Nov 21, 2026",
      "Your appointment is 12/01/2026 at 10:30",
      "Thanks, Ana!",
      "The business opened in 2015",
      "We got your deposit slip",
      "Pages 3 - 4 are missing",
      // fix round 2, m4: transaction words with no amount are ordinary funding talk
      "We will wire the funds today",
      "Funds go out by ACH tomorrow",
      "Is that a pos or neg answer?",
      "Is there an overdraft fee?",
      // R2: a dot joins only with spaces on both sides
      "The total was 1,250. 30 people came",
    ]) {
      expect(fundingSafe(plain)).toBe(plain.replace("3 - 4", "3-4"));
    }
  });

  // fix round 2, R1: a pasted statement in one thread line (replyInput collapses each message to one line, as Suggest reply and Auto-pilot read it)
  const thread = (body: string) => replyInput({ messages: [{ direction: "in", body }], firstName: null, stage: null, business: "Our Funding", funding: true })["thread.messages"]!;
  it.each([
    "Here is my statement:\n10/02 WALMART SUPERCENTER 45.67\n10/03 STRIPE TRANSFER 2,500.00\n10/04 SHELL 38.12",
    "Oct 2 Grocery Outlet 45.67\nOct 3 Mobile Transfer 300.00",
    "copied from the bank: 10-05 Venmo 120.00 10-06 Payroll 2,310.44",
  ])("removes a pasted statement in a collapsed thread line: %s", (body) => {
    expect(fundingSafe(thread(body))).toBe("Contact: [removed]");
  });
  it.each(["Your appointment is 12/01/2026 at 10:30", "On 11/20 we sent $50,000.00", "Call me Nov 21 at 3"])("keeps the thread line %s", (body) => {
    expect(fundingSafe(thread(body))).toBe(`Contact: ${body}`);
  });
});

// fix round 1, review I1: the transcripts' own strip folds the same way (it is fundingSafe's first step and Suggest reply's for every client)
describe("mask", () => {
  it("folds before it strips", () => {
    expect(mask("Contact: it is 123 - 45 - 6789")).toBe("Contact: it is [removed]");
    expect(mask("Contact: ein 12 – 3456789")).toBe("Contact: ein [removed]");
    expect(mask("Contact: １２３４５６７８９")).toBe("Contact: [removed]");
    expect(mask("Team: We can come Thursday at 10:30.")).toBe("Team: We can come Thursday at 10:30.");
  });
  // fix round 2, R2: for every client mask joins only SSN and EIN shapes, so no other number changes
  it("changes no other client's numbers", () => {
    for (const line of ["The total was 1,250. 30 people came", "We were open 2019 - 2024", "Budget is 1500 - 2500 a month", "Call 212 - 555 - 0199"]) {
      expect(mask(`Contact: ${line}`)).toBe(`Contact: ${line}`);
    }
    for (const ssn of ["123 - 45 - 6789", "123 . 45 . 6789", "123  45  6789", "12 – 3456789", "12 . 3456789"]) {
      expect(mask(`Contact: it is ${ssn}`)).toBe("Contact: it is [removed]");
    }
  });
});

// The fake Anthropic client (as step.test.ts): only beta.messages.create, answering with the text given
function fake(text: string) {
  const create = vi.fn(async (params: { model: string }) => ({ model: params.model, stop_reason: "end_turn", content: [{ type: "text", text }], usage: { input_tokens: 10, output_tokens: 5 } }));
  return { client: { beta: { messages: { create } } } as unknown as Anthropic, create };
}
const sent = (create: ReturnType<typeof fake>["create"]) => create.mock.calls[0]![0] as unknown as { system: string; messages: { content: string }[] };
const sentData = (create: ReturnType<typeof fake>["create"]) => sent(create).messages[0]!.content;

describe("runAiStep for a funding client", () => {
  const thread = "Contact: my EIN is 12-3456789 and DOB 01/15/1980\nContact: Ending balance $4,210.55\nTeam: Got it";
  it("strips every input value before the call", async () => {
    const { client, create } = fake(JSON.stringify({ text: "Thanks, we have it." }));
    await runAiStep({ run: TEST_RUN, timeZone: "UTC", kind: "reply", channel: "sms", input: { "thread.messages": thread, "contact.first_name": "Ana" }, guardrails: [], funding: true, client });
    const data = sentData(create);
    expect(data).not.toMatch(/3456789|1980|4,210/);
    expect(data).toContain("my EIN is [removed] and DOB [removed]");
    expect(data).toContain("Ana");
  });
  it("leaves another client's input as it was", async () => {
    const { client, create } = fake(JSON.stringify({ text: "Thanks, we have it." }));
    await runAiStep({ run: TEST_RUN, timeZone: "UTC", kind: "reply", channel: "sms", input: { "thread.messages": "Contact: born 01/15/1980" }, guardrails: [], funding: false, client });
    expect(sentData(create)).toContain("01/15/1980");
  });
  it("strips a call transcript and a workflow step's values too", async () => {
    const call = fake(JSON.stringify({ wanted: "A loan.", agreed: "Nothing agreed.", next_step: "Send statements." }));
    await runAiStep({ run: TEST_RUN, timeZone: "UTC", kind: "call", input: { "call.transcript": "Contact: account number 4421 and routing 021000021" }, guardrails: [], funding: true, client: call.client });
    expect(sentData(call.create)).toContain("account number [removed] and routing [removed]");
    const step = fake(JSON.stringify({ label: "question" }));
    await runAiStep({ run: TEST_RUN, timeZone: "UTC", kind: "classify", input: { "message.last_inbound": "DOB March 3, 1975" }, labels: ["question", "other"], guardrails: [], funding: true, client: step.client });
    expect(sentData(step.create)).toContain("DOB [removed]");
  });
  // review M2: a draft step's instructions reach the system prompt stripped too
  it("strips a draft step's instructions before they enter the system prompt", async () => {
    const { client, create } = fake(JSON.stringify({ text: "Thanks for your file." }));
    await runAiStep({ run: TEST_RUN, timeZone: "UTC", kind: "draft", input: {}, guardrails: [], instructions: "Thank them; their EIN is 12-3456789", funding: true, client });
    expect(sent(create).system).toContain("their EIN is [removed]");
    const other = fake(JSON.stringify({ text: "Thanks for your file." }));
    await runAiStep({ run: TEST_RUN, timeZone: "UTC", kind: "draft", input: {}, guardrails: [], instructions: "Thank them; their EIN is 12-3456789", funding: false, client: other.client });
    expect(sent(other.create).system).toContain("12-3456789");
  });
});

// review I3: the other doors take the flag too
describe("runAiStructured and streamReceptionist for a funding client", () => {
  // fix round 2, m5: the receptionist's knowledge (gaps written from contacts' words among it) is stripped for a funding client
  it("receptionistSystem strips the knowledge for a funding client", () => {
    const knowledge = "Gap: my EIN is 12-3456789, can you help?";
    expect(receptionistSystem({ business: "Our Funding", never: [], script: "Greet.", knowledge, funding: true })).not.toContain("3456789");
    expect(receptionistSystem({ business: "Harbor Air", never: [], script: "Greet.", knowledge, funding: false })).toContain("12-3456789");
  });
  // m6: a JSON number is read as text too
  it("fundingSafeJson strips a number that reads as one, and keeps the rest", () => {
    expect(fundingSafeJson({ ssn: 123456789, pages: 3, ein: "12-3456789", list: [1980, 4421] })).toEqual({ ssn: "[removed]", pages: 3, ein: "[removed]", list: [1980, 4421] });
  });
  it("runAiStructured strips every string in its JSON input and keeps the JSON", async () => {
    const { client, create } = fake(JSON.stringify({ ok: true }));
    const input = JSON.stringify({ notes: ["EIN 12-3456789", "Ending balance 4,210.55"], owner: { dob: "DOB: 01/15/1980" }, pages: 3 });
    await runAiStructured({ run: TEST_RUN, kind: "fact_check", system: "S", input, schema: z.object({ ok: z.boolean() }), funding: true, client });
    const data = sentData(create);
    expect(data).not.toMatch(/3456789|1980|4,210/);
    expect(JSON.parse(data.replace(/^<input>\n|\n<\/input>$/g, "").replace(/\\u003c/g, "<"))).toEqual({ notes: ["EIN [removed]", "[removed]"], owner: { dob: "DOB: [removed]" }, pages: 3 });
    const other = fake(JSON.stringify({ ok: true }));
    await runAiStructured({ run: TEST_RUN, kind: "fact_check", system: "S", input, schema: z.object({ ok: z.boolean() }), funding: false, client: other.client });
    expect(sentData(other.create)).toContain("12-3456789");
  });
  it("streamReceptionist strips the caller's turns and the call's facts", async () => {
    const { client, create } = fakeClaude({ chunks: ["Thanks."] });
    const system = receptionistSystem({ business: "Our Funding", never: [], script: "Greet.", knowledge: "", funding: true });
    const turns = [{ who: "caller" as const, text: "My DOB is 01/15/1980 and my SSN is 123 - 45 - 6789" }];
    for await (const _ of streamReceptionist({ run: TEST_RUN, system, facts: { "call.note": "EIN 12-3456789" }, tools: [], turns, funding: true, client: client as unknown as Anthropic })) void _;
    const params = JSON.stringify(create.mock.calls[0]![0]);
    expect(params).not.toMatch(/1980|6789|3456789/);
    expect(params).toContain("My DOB is [removed] and my SSN is [removed]");
  });
});

// review I3: the only files that reach the model directly, and every call of the three doors names funding. A literal `false` is allowed only
// where the client can never be on funding, each with its reason.
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []));
const SRC = sources("src").map((file) => ({ file: file.replaceAll("\\", "/"), text: readFileSync(file, "utf8") }));

const MODEL_DOORS: Record<string, string> = {
  "src/lib/ai/step.ts": "runAiStep, runAiStructured and streamReceptionist: each takes the funding flag and strips a funding client's input",
  // the one deliberate exception to EN970's strip: the lender hub's bank-statement reader (Release 8) reads the whole statement by design
  "src/lib/ai/statement.ts": "readStatement, the bank-statement reader: the whole statement, by design (the exception)",
  "src/lib/business-audit/answers.ts": "the audit's assistant answers: the industry's questions and a city only, never a client's or a customer's data",
};
const FUNDING_FALSE: Record<string, string> = {
  "src/lib/outreach/replies/labels.ts": "prospecting replies: Trifecta's own ai-agency account only (OB001)",
  "src/lib/automation/outreach-draft.ts": "prospecting emails: Trifecta's own ai-agency account only (OB001)",
  "src/lib/outreach/fact-check.ts": "a prospecting email's Fact check: Trifecta's own ai-agency account only (OB001)",
  "src/lib/demo/prefill.ts": "a demo prospect's own website pages, before any client record exists",
  // fix round 2 (m5): receptionistSystem takes the flag too; a typed demo is never a funding client's (aiBlocked refuses status-only lines first)
  "src/lib/demo/context.ts": "a typed demo's system prompt: a demo prospect's line, never a funding client's",
};
// fix round 2 (m7): the files that may import step.ts's client factory (`anthropic`), and the one file that may name Anthropic's API host
const FACTORY_IMPORTERS = ["src/lib/ai/statement.ts"];
const API_HOST_NAMED = { "src/lib/connectors/test-override.ts": "the real origin an override is checked against, never fetched" };

// The argument text of each call of `name(` in `text` (not its definition, not a comment), by matching the parentheses
function callsOf(text: string, name: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(new RegExp(`\\b${name}\\(`, "g"))) {
    const line = text.slice(text.lastIndexOf("\n", m.index) + 1, m.index);
    if (/function\s*\*?\s*$/.test(line) || /^\s*(\/\/|\*)/.test(line)) continue;
    let depth = 0;
    let at = m.index + name.length;
    for (; at < text.length; at++) {
      if (text[at] === "(") depth++;
      else if (text[at] === ")" && --depth === 0) break;
    }
    out.push(text.slice(m.index + name.length + 1, at));
  }
  return out;
}

describe("the doors to the model", () => {
  it("only the listed files create a model client or call the Messages API (a destructured create, batches and count tokens too)", () => {
    const door = /new Anthropic\w*\b|\bmessages\s*\.\s*(?:create|stream|batches|countTokens)\b|\{[^}]*\b(?:create|stream)\b[^}]*\}\s*=\s*[\w.]*\bmessages\b/;
    const doors = SRC.filter((s) => door.test(s.text)).map((s) => s.file).sort();
    expect(doors).toEqual(Object.keys(MODEL_DOORS).sort());
  });
  // fix round 2 (m7)
  it("only the statement reader imports the client factory; nothing fetches Anthropic's API or uses a cloud client", () => {
    const factory = /import\s*\{[^}]*\banthropic\b[^}]*\}\s*from\s*["'](?:@\/lib\/ai\/step|\.\/step)["']/;
    expect(SRC.filter((s) => factory.test(s.text)).map((s) => s.file).sort()).toEqual(FACTORY_IMPORTERS);
    expect(SRC.filter((s) => /AnthropicBedrock|AnthropicVertex|@anthropic-ai\/(?:bedrock|vertex)-sdk/.test(s.text)).map((s) => s.file)).toEqual([]);
    expect(SRC.filter((s) => /api\.anthropic\.com/.test(s.text)).map((s) => s.file).sort()).toEqual(Object.keys(API_HOST_NAMED));
  });
  it("every call of runAiStep, runAiStructured, streamReceptionist and receptionistSystem names funding, and false only where funding cannot be", () => {
    const calls = SRC.flatMap((s) =>
      ["runAiStep", "runAiStructured", "streamReceptionist", "receptionistSystem"].flatMap((name) => callsOf(s.text, name).map((args) => ({ file: s.file, name, args }))),
    );
    expect(calls.length).toBeGreaterThanOrEqual(11); // runAiStep 6, runAiStructured 3, streamReceptionist 1, receptionistSystem 1
    expect(calls.filter((c) => !/\bfunding\s*[:,}]/.test(c.args)).map((c) => `${c.file} ${c.name}`)).toEqual([]);
    const literalFalse = [...new Set(calls.filter((c) => /\bfunding\s*:\s*false\b/.test(c.args)).map((c) => c.file))].sort();
    expect(literalFalse).toEqual(Object.keys(FUNDING_FALSE).sort());
  });
  // Task AIO-1 Part A (B3, B4, B12): every door takes a run (its ai_run_begin refuses while AI is off for the client, and writes the ledger row),
  // each door file asks a run for each call to the model, and every runAiStep names the client's time zone (today's date in its prompt)
  it("every call of a door names its run, and each door file asks a run for each call to the model", () => {
    const named = ["runAiStep", "runAiStructured", "streamReceptionist", "readStatement"];
    const calls = SRC.flatMap((s) => named.flatMap((name) => callsOf(s.text, name).map((args) => ({ file: s.file, name, args }))));
    expect(calls.filter((c) => !/\brun\s*[:,}]/.test(c.args)).map((c) => `${c.file} ${c.name}`)).toEqual([]);
    expect(calls.filter((c) => c.name === "runAiStep" && !/\btimeZone\s*[:,}]/.test(c.args)).map((c) => c.file)).toEqual([]);
    // the audit's answers take the run as their last argument
    const answers = SRC.flatMap((s) => callsOf(s.text, "runAnswerCheck").map((args) => ({ file: s.file, args })));
    expect(answers.length).toBeGreaterThanOrEqual(1);
    expect(answers.filter((c) => !/,\s*run\s*$/.test(c.args)).map((c) => c.file)).toEqual([]);
    for (const file of Object.keys(MODEL_DOORS)) {
      const text = SRC.find((s) => s.file === file)!.text;
      const modelCalls = (text.match(/\bmessages\s*\.\s*(?:create|stream)\s*\(/g) ?? []).length;
      const asked = (text.match(/\bmetered\s*\(|\brun\s*\.\s*begin\s*\(/g) ?? []).length - (text.match(/\bfunction\s+metered\s*\(/g) ?? []).length;
      expect(modelCalls, file).toBeGreaterThan(0);
      expect(asked, file).toBeGreaterThanOrEqual(modelCalls);
    }
  });
});

describe("the monthly cap", () => {
  const facts: AiFacts = { addon: true, tier: null, plan_counts: false, hipaa: false, never: [], jobs: [], used_microcents: 9_000_000_000, cap_cents: null };
  it("an AI step is not stopped by a cap that is not there (null, our own agency's)", () => {
    expect(aiBlocked(false, facts)).toBeNull();
    expect(aiBlocked(false, { ...facts, cap_cents: 2_000 })).toBe("AI_CAP_REACHED");
  });
  // review M3: a missing cap is $0, so the call does not go (fail closed)
  it("a missing cap is $0", () => {
    expect(aiBlocked(false, { ...facts, used_microcents: 0, cap_cents: undefined as unknown as number })).toBe("AI_CAP_REACHED");
  });
  it("nor is the statement reader stopped by a cap that is not there", () => {
    expect(statementReaderBlocked({ lenderHub: true, pages: 40, used_microcents: 9_000_000_000, cap_cents: null }, {} as Anthropic)).toBeNull();
    expect(statementReaderBlocked({ lenderHub: true, pages: 40, used_microcents: 9_000_000_000, cap_cents: 2_000 }, {} as Anthropic)).toBe("FN005");
  });
});
