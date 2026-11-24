// Task F2-P (Ruling EN970): AI on a funding client of our own agency. Nothing sent to the model for a funding client holds an SSN, an ITIN, an
// EIN, a date of birth, a bank account or routing number, or a line of a bank statement: runAiStep, runAiStructured and streamReceptionist
// strip every input (fundingSafe) when the caller says the client is on funding, and every call in src says whether it is (a required flag,
// pinned below). The cap: null is no monthly cap (ai_step_facts for our own agency's clients); a missing cap is $0 (fail closed).
// Fix round 1 (task-f2-p-review.md I1, I2, I3, M1, M2, M3): folded text (spaced and non-ASCII dashes, fullwidth digits, hidden characters),
// statement transaction lines, more labels and date forms, the draft's instructions, the doors to the model.
// Fix round 2 (task-f2-p-rereview.md R1, R2, m1 to m8): a statement pasted into a collapsed thread line, numbers changed for nobody but
// funding (mask joins only SSN and EIN shapes), the wider fold, more birth and last-four forms, transaction words only with an amount, the
// receptionist's knowledge, JSON numbers, the doors' imports.
import Anthropic, { BaseAnthropic } from "@anthropic-ai/sdk";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AI_DOOR_JOBS, AI_DOORS, AI_JOBS } from "@/lib/ai/activity-words";
import { fundingSafe, fundingSafeJson, grantSafe } from "@/lib/ai/funding-input";
import { aiBlocked, type AiFacts, GRANT_STRIP_KINDS, receptionistSystem, runAiStep, runAiStructured, streamReceptionist } from "@/lib/ai/step";
import * as stepModule from "@/lib/ai/step";
import { statementReaderBlocked } from "@/lib/ai/statement";
import { mask } from "@/lib/calls/transcript-text";
import { replyInput } from "@/lib/conversations/suggest";
import { BUDGET_SYSTEM } from "@/lib/grants/writer/budget/prompt";
import { WRITE_SYSTEM } from "@/lib/grants/writer/draft/prompts/write";
import { PLAN_SYSTEM } from "@/lib/grants/writer/plan/prompt";
import { REVIEW_SYSTEM } from "@/lib/grants/writer/review/prompt";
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

// Ruling FR-aw (merge review I-1): grant documents and strategy briefs are business records whose dates decide eligibility (Phase 1 spec
// founded_on and min_years; Phase 3 spec §19, 3A), so their strip leaves dates, years, award numbers and amounts as written. People's numbers,
// labelled birth dates and statement lines are still removed. The shared case table is tests/fixtures/grants/strip-cases.json.
const STRIP = JSON.parse(readFileSync("tests/fixtures/grants/strip-cases.json", "utf8")) as { kept: string[]; removed: [string, string][] };
describe("grantSafe, the grant strip", () => {
  it.each(STRIP.kept)("leaves %s as written (fundingSafe does not)", (text) => {
    expect(grantSafe(text)).toBe(text);
    expect(fundingSafe(text)).not.toBe(text);
  });
  it.each(STRIP.removed)("still removes %s, as fundingSafe does", (text, safe) => {
    expect(grantSafe(text)).toBe(safe);
    expect(fundingSafe(text)).toBe(safe);
  });
  it("folds a range's dash as every strip does", () => {
    expect(grantSafe("FY 2026–2027")).toBe("FY 2026-2027");
    // FR-5 fix round 1 (fr5-review.md F-4): a range of two full dates is kept, joined by the fold
    expect(grantSafe("Project period 2024-01-01 - 2024-12-31")).toBe("Project period 2024-01-01-2024-12-31");
    expect(grantSafe("Fiscal year 07-01-2024 - 06-30-2025")).toBe("Fiscal year 07-01-2024-06-30-2025");
  });
  // FR-5 fix round 1 (F-3): an unlabelled date after a person's role goes, the business's own date on the same line stays
  it("removes the date after a person's role, and keeps a business event's", () => {
    expect(grantSafe("Owner: Jane Doe, 07/04/1969; incorporated 03/15/2004")).toBe("Owner: Jane Doe, [removed]; incorporated 03/15/2004");
  });
  // final merge fix round 1 (ruling M-e): in grant work NSF is the National Science Foundation, so only a bank's NSF fee makes a statement line;
  // POS, ACH, a wire, a deposit or a withdrawal beside an amount still does. Every other kind keeps main's rule byte for byte.
  it("only the grant strip reads NSF as a funder; fundingSafe's transaction-line rule is main's, byte for byte", () => {
    const src = readFileSync("src/lib/ai/funding-input.ts", "utf8").replace(/\r/g, "");
    const from = src.indexOf("const TRANSACTION_LINE = ");
    const rule = src.slice(from, src.indexOf(");", src.indexOf('"gim"', from)) + 3); // the constant, to its last line's end
    expect(createHash("sha256").update(rule).digest("hex")).toBe("967bd47e730de6f7864891e9030a37ae2aedf8b603eedc6a993520a51149b31f"); // origin/main 880d6335c's
    for (const line of ["The total request to NSF may not exceed $305,000.", "NSF 24-512 gives $275,000", "NSF fee $35.00", "nsf 35.00"]) expect(fundingSafe(line), line).toBe("[removed]");
    for (const line of ["We will buy a POS system for $3,200.", "ACH credit $1,200", "Deposit of $2,000 cleared today"]) expect(grantSafe(line), line).toBe("[removed]");
  });
  // final merge fix round 2 (R-I2): the mask joins an amount and the number after it into one run, so only a run that is one plain amount stays
  it("keeps a plain amount after $, and never a number after an amount", () => {
    const amounts = ["$500", "$500.00", "$1,250,000", "$ 305,000.00", "$27500000", "$2.5 million"];
    for (const amount of [...amounts, "$ 27500000", "$12500000.00", "US$27500000", "($27500000)"]) expect(grantSafe(amount)).toBe(amount);
    const numbers = [
      "123-45-6789", "123 45 6789", "123456789", "912-70-1234", "12-3456789", "12 3456789", "021000021", "0001234567", "1234 5678 90",
      "4111111111111111", "4111 1111 1111 1111", "4111-1111-1111-1111", "3782 822463 10005", "4111111111111112",
    ];
    const digits = (text: string) => text.replace(/\D/g, "");
    for (const amount of amounts)
      for (const gap of [" ", "  ", "-", " - ", ".", " . ", "\t", ", ", "; ", " / ", "\n"])
        for (const number of numbers) expect(digits(grantSafe(`Paid ${amount}${gap}${number}`)), `${amount}${gap}${number}`).not.toContain(digits(number));
  });
  it("a date whose first number went with an amount goes whole", () => {
    for (const date of ["07/04/1969", "7/4/69", "14 July 1969", "14-Jul-1969", "4th of July, 1969", "1021 07/04/1969"]) expect(grantSafe(`Owner Jane Doe $27500000 ${date}, Austin`), date).toBe("Owner Jane Doe $[removed], Austin");
    expect(grantSafe("Paid $50000 123/45/6789")).toBe("Paid $[removed]");
    expect(grantSafe("Award $27500000, 07/01/2024")).toBe("Award $27500000, 07/01/2024");
  });
  it("a bank line still goes whole when the mask took its amount with the number after it", () => {
    for (const line of ["Deposit $500 123456789 Acme", "02/14 ACME $500.00 123456789", "POS $35.00 4111 1111 1111 1111 SHELL", "Wire $500 123456789 to Acme"])
      expect(grantSafe(`Rent\n${line}\nWages`), line).toBe("Rent\n[removed]\nWages");
  });
  // final merge fix round 2: the grant strip's own rules touch no other kind: 5,000 generated texts (bank and funder words, amounts, numbers,
  // dates) read through fundingSafe as through main's. No year here becomes a birth year before 2041 (birthYear reads the clock).
  it("fundingSafe is main's on a generated corpus, byte for byte", () => {
    const parts = ["NSF", "nsf", "fee", "Returned item", "insufficient funds", "POS", "ACH credit", "wire", "overdraft", "deposit", "balance", "Check #1021", "debit card", "Ending balance",
      "The total request to", "awarded", "Award", "Grant No.", "Owner Jane Doe", "President", "SSN", "EIN:", "account", "routing", "DOB", "born", "card", "FY", "in", "for", ".", ":",
      "$35", "35.00", "$35.00", "$1,035.00", "1,204.11", "$305,000", "$ 305,000.00", "$27500000", "12500000.00", "$2.5 million", "02/14", "14 Feb", "Feb 14", "2026-02-14", "07/04/1969", "March 3, 1975",
      "2026", "2003-2003041", "24-512", "123-45-6789", "123 45 6789", "12-3456789", "021000021", "000123456789", "4111 1111 1111 1111", "445566", "—", "½"];
    const gaps = [" ", " ", " ", "  ", ", ", " - ", "-", "\t", "\n"];
    let seed = 970;
    const pick = (list: string[]) => list[(seed = (seed * 16807) % 2147483647) % list.length]!;
    const texts = Array.from({ length: 5000 }, () => Array.from({ length: 3 + (seed % 7) }, () => pick(parts) + pick(gaps)).join(""));
    expect(createHash("sha256").update(texts.map(fundingSafe).join("\n\n")).digest("hex")).toBe("458ce8e9057994cb6efd8eae2fe75af28ee3676408b12d570e7537aeca909f66"); // origin/main 880d6335c's
    expect(texts.filter((text) => grantSafe(text) !== fundingSafe(text)).length).toBeGreaterThan(500); // it reaches what the two strips read differently
  });
  it("fundingSafeJson takes it for a JSON input", () => {
    expect(fundingSafeJson({ founded: "Incorporated 2004-03-15", owner: ["SSN 123-45-6789"] }, grantSafe)).toEqual({ founded: "Incorporated 2004-03-15", owner: ["SSN [removed]"] });
  });
  it("runAiStructured uses it for grant_facts and grant_brief, and the full strip for every other kind", async () => {
    const input = "Incorporated 2004-03-15. Award NOAA-OAR-CPO-2012-2003041. SSN 123-45-6789";
    for (const kind of ["grant_facts", "grant_brief", "grant_outline", "grant_write", "grant_budget", "grant_review"] as const) { // Phase 4: the writer's kinds
      const { client, create } = fake(JSON.stringify({ ok: true }));
      await runAiStructured({ run: TEST_RUN, kind, system: "S", input, schema: z.object({ ok: z.boolean() }), funding: true, client });
      expect(sentData(create), kind).toContain("Incorporated 2004-03-15. Award NOAA-OAR-CPO-2012-2003041. SSN [removed]");
    }
    const other = fake(JSON.stringify({ ok: true }));
    await runAiStructured({ run: TEST_RUN, kind: "fact_check", system: "S", input, schema: z.object({ ok: z.boolean() }), funding: true, client: other.client });
    expect(sentData(other.create)).toContain("Incorporated [removed]. Award NOAA-OAR-CPO-[removed]. SSN [removed]");
  });
  // Phase 4 (final merge): the writer's inputs are JSON (its builders give no tags), so the strip reads each string alone: a statement line
  // takes its own source's text only. In the old one-line <packet> input the line rules took every source at once.
  it("runAiStructured strips a writer input string by string, its dates and award numbers kept", async () => {
    const sources = (second: string, third: string) => [
      { key: "fact:1", text: "Incorporated 2004-03-15. Award NOAA-OAR-CPO-2012-2003041." }, { key: "fact:2", text: second }, { key: "fact:3", text: third }];
    // a budget line's amount goes in as dollars after "$" (review/input.ts), which the strip keeps; as cents (25000000) it would go
    const input = JSON.stringify({ grant: { title: "Brownfields Cleanup Grants" }, sources: sources("Ending balance 4,210.55", "Owner SSN 123-45-6789"), budgetLines: [{ amount: "$250,000.00" }] });
    for (const kind of ["grant_outline", "grant_write", "grant_budget", "grant_review"] as const) {
      const { client, create } = fake(JSON.stringify({ ok: true }));
      await runAiStructured({ run: TEST_RUN, kind, system: "S", input, schema: z.object({ ok: z.boolean() }), funding: true, client });
      expect(JSON.parse(sentData(create).replace(/^<input>\n|\n<\/input>$/g, "").replace(/\\u003c/g, "<")), kind)
        .toEqual({ grant: { title: "Brownfields Cleanup Grants" }, sources: sources("[removed]", "Owner SSN [removed]"), budgetLines: [{ amount: "$250,000.00" }] });
    }
    // fix round 1 (security M5): each number the strip takes out of a source, in the same JSON input
    const numbers: [string, string][] = [
      ["EIN 12-3456789", "EIN [removed]"], ["Employer number 123456789", "Employer number [removed]"], ["Routing number 021000021", "Routing number [removed]"],
      ["Card 4111 1111 1111 1111", "Card [removed]"], ["Card 4111111111111111", "Card [removed]"], ["Checking account no. 445566", "Checking account no. [removed]"],
      ["Date of birth: 07/04/1969", "Date of birth: [removed]"], ["Owner: Jane Doe, 07/04/1969", "Owner: Jane Doe, [removed]"],
    ];
    const { client, create } = fake(JSON.stringify({ ok: true }));
    await runAiStructured({ run: TEST_RUN, kind: "grant_write", system: "S", input: JSON.stringify({ sources: numbers.map(([text]) => ({ text })) }), schema: z.object({ ok: z.boolean() }), funding: true, client });
    expect(JSON.parse(sentData(create).replace(/^<input>\n|\n<\/input>$/g, ""))).toEqual({ sources: numbers.map(([, text]) => ({ text })) });
    expect(grantSafe(`<packet>\n${input}\n</packet>`)).toBe("<packet>\n[removed]\n</packet>"); // why the tags went
    expect(fundingSafeJson({ amountCents: 25_000_000 }, grantSafe)).toEqual({ amountCents: "[removed]" }); // why the amounts are dollars
  });
  it("the writer's prompts say what the strip's [removed] is, as Phase 3's do", () => {
    for (const system of [PLAN_SYSTEM, WRITE_SYSTEM, BUDGET_SYSTEM, REVIEW_SYSTEM])
      expect(system).toContain("Text shown as [removed] was hidden on purpose: never write it, never quote around it and never guess what it hid.");
  });
});

// review I3: the other doors take the flag too
describe("runAiStructured and streamReceptionist for a funding client", () => {
  // fix round 2, m5: the receptionist's knowledge (gaps written from contacts' words among it) is stripped for a funding client
  it("receptionistSystem strips the knowledge for a funding client", () => {
    const knowledge = "Gap: my EIN is 12-3456789, can you help?";
    expect(receptionistSystem({ business: "Our Funding", never: [], rules: [], script: "Greet.", knowledge, funding: true })).not.toContain("3456789");
    expect(receptionistSystem({ business: "Harbor Air", never: [], rules: [], script: "Greet.", knowledge, funding: false })).toContain("12-3456789");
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
    const system = receptionistSystem({ business: "Our Funding", never: [], rules: [], script: "Greet.", knowledge: "", funding: true });
    const turns = [{ who: "caller" as const, text: "My DOB is 01/15/1980 and my SSN is 123 - 45 - 6789" }];
    for await (const _ of streamReceptionist({ run: TEST_RUN, system, facts: { "call.note": "EIN 12-3456789" }, tools: [], turns, funding: true, client: client as unknown as Anthropic })) void _;
    const params = JSON.stringify(create.mock.calls[0]![0]);
    expect(params).not.toMatch(/1980|6789|3456789/);
    expect(params).toContain("My DOB is [removed] and my SSN is [removed]");
  });
});

// review I3: the only files that reach the model directly, and every call of the three doors names funding. A literal `false` is allowed only
// where the client can never be on funding, or (the grant desk's funder research) where the input holds no client's or customer's data, each
// with its reason.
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
  // the merge with the grant desk (Phase 3): a funder's research is read word for word, so its quotes match the official page; a customer's
  // own documents and the strategy brief (its customer facts) pass funding: true, and get the grant strip, which keeps dates (GRANT_STRIP)
  // FR-5 (merge review M-3): any knowledge version whose license allows model reading, agency playbooks too, not only public documents
  "src/lib/grants/jobs/extract-section.ts": "the knowledge store's official, licensed or agency-written text, which never holds customer material (spec §4.8)",
  "src/lib/grants/jobs/infer-profile.ts": "a funder's profile from its research statements only (public official documents), never a client's or a customer's data",
};
// Ruling FR-aw (merge review I-1): the kinds whose funding strip is grantSafe, each with its reason; every other kind gets fundingSafe
const GRANT_STRIP: Record<string, string> = {
  grant_facts: "a customer's grant documents: business records whose dates decide eligibility (founded_on, min_years, fiscal years, expiry dates); people's numbers, labelled birth dates and statement lines are still removed",
  grant_brief: "the strategy brief: those customer facts beside public requirements and award records, whose dates and award numbers it cites as written; people's numbers, labelled birth dates and statement lines are still removed",
  // Phase 4 (final merge): the writer reads the frozen writer input, the same customer facts, brief claims and requirements, and its
  // sentences trace each date and award number to a source as written (draft/check.ts rule 3)
  grant_outline: "a section's plan: the writer input's customer facts, brief claims and requirements, whose dates decide what the section must show; people's numbers, labelled birth dates and statement lines are still removed",
  grant_write: "a section's text: every date, year and award number it writes must trace to a cited source as written; people's numbers, labelled birth dates and statement lines are still removed",
  grant_budget: "a budget's structure: the customer's facts and the funder's budget rules, whose dates and periods it reads; people's numbers, labelled birth dates and statement lines are still removed",
  grant_review: "an internal review: it checks every date and number of the text against its cited sources as written; people's numbers, labelled birth dates and statement lines are still removed",
};
// fix round 2 (m7): the one file that may name Anthropic's API host (who takes the client factory: CLIENTS, below)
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

// AIO-1 fix round 1 (security M1, M2, L4; correctness L6), read from the syntax tree (comments and strings never count): every call that
// reaches the model through the SDK (anything on .messages and .completions but a list's own methods: create, stream, parse, toolRunner,
// countTokens, batches; and the beta agent APIs) and the function each sits in.
// Fix round 2 (security L1, L2; EN1012): which files load the SDK's code, the client factory, the answer client and the key, each import
// resolved to its file; in the files that hold a live client, .messages and .completions only as a call's own callee (no aliasing); AiRun
// nominal (its brand, src/lib/ai/run-brand.ts, loaded by run.ts and step.ts only), so no file but run.ts makes a run; each call inside
// metered(<its own run>)'s callback or right after its own unconditional begin. Every check reads one source, so the plants below (the
// security re-review's probe and more, kept here as fixtures, never in src) go through the same code as src.
type Source = { file: string; text: string };
const LIST_METHODS = new Set(["at", "concat", "entries", "every", "filter", "find", "findIndex", "findLast", "findLastIndex", "flat", "flatMap", "forEach",
  "includes", "indexOf", "join", "keys", "lastIndexOf", "map", "pop", "push", "reduce", "reduceRight", "reverse", "shift", "slice", "some", "sort",
  "splice", "toReversed", "toSorted", "toSpliced", "unshift", "values", "with", "get", "set", "has", "delete", "clear", "add"]);
const AGENT_APIS = new Set(["sessions", "agents", "deployments", "deploymentRuns", "dreams", "environments"]);
const TREES = new WeakMap<Source, ts.SourceFile>();
const tree = (s: Source) => {
  let found = TREES.get(s);
  if (!found) TREES.set(s, (found = ts.createSourceFile(s.file, s.text, ts.ScriptTarget.Latest, true, s.file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)));
  return found;
};
const walk = (node: ts.Node, visit: (node: ts.Node) => void) => {
  visit(node);
  node.forEachChild((child) => walk(child, visit));
};
// the names of a property chain, left to right (client.beta.messages["create"] is client, beta, messages, create)
const chain = (node: ts.Expression): string[] => {
  if (ts.isPropertyAccessExpression(node)) return [...chain(node.expression), node.name.text];
  if (ts.isElementAccessExpression(node)) return [...chain(node.expression), ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : "[computed]"];
  if (ts.isNonNullExpression(node) || ts.isParenthesizedExpression(node)) return chain(node.expression);
  if (ts.isCallExpression(node)) return [...chain(node.expression), "()"];
  return [ts.isIdentifier(node) ? node.text : "?"];
};
const lineOf = (s: Source, node: ts.Node) => `${s.file}:${tree(s).getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
function sdkCalls(s: Source): ts.Node[] {
  const found: ts.Node[] = [];
  walk(tree(s), (node) => {
    if (ts.isCallExpression(node)) {
      const names = chain(node.expression);
      const at = names.findIndex((name, i) => (name === "messages" || name === "completions") && i < names.length - 1);
      if (at >= 0 && !LIST_METHODS.has(names[at + 1]!)) found.push(node);
    }
    if (ts.isPropertyAccessExpression(node) && AGENT_APIS.has(node.name.text) && chain(node.expression).at(-1) === "beta") found.push(node);
  });
  return found;
}

// Every module a file loads (import, export ... from, import x = require, import(), require(); createRequire and a specifier that is not
// a literal as "(computed)"), as its file when it is ours (the @/ alias and relative paths resolved) or as written, with the values it takes:
// "default", "*" (the whole module) or a named export; none for a type-only import
const SCRIPTS = sources("scripts").map((file) => file.replaceAll("\\", "/")).filter((file) => !file.startsWith("scripts/spikes/")).map((file) => ({ file, text: readFileSync(file, "utf8") }));
const FILES = new Set([...SRC, ...SCRIPTS].map((s) => s.file));
const resolve = (file: string, spec: string) => {
  const base = spec.startsWith("@/") ? `src/${spec.slice(2)}` : spec.startsWith(".") ? posix.join(posix.dirname(file), spec) : null;
  return base === null ? spec : ([base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((path) => FILES.has(path)) ?? base);
};
type Load = { from: string; names: string[]; node: ts.Node };
function loads(s: Source): Load[] {
  const out: Load[] = [];
  const add = (node: ts.Node, spec: ts.Expression | undefined, names: string[]) =>
    void out.push({ from: spec && ts.isStringLiteralLike(spec) ? resolve(s.file, spec.text) : "(computed)", names, node });
  walk(tree(s), (node) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const bound = clause?.namedBindings;
      add(node, node.moduleSpecifier, !clause ? ["(side effect)"] : clause.isTypeOnly ? [] : [
        ...(clause.name ? ["default"] : []),
        ...(bound && ts.isNamespaceImport(bound) ? ["*"] : []),
        ...(bound && ts.isNamedImports(bound) ? bound.elements.filter((e) => !e.isTypeOnly).map((e) => (e.propertyName ?? e.name).text) : []),
      ]);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      const clause = node.exportClause;
      add(node, node.moduleSpecifier, node.isTypeOnly ? [] : !clause || ts.isNamespaceExport(clause) ? ["*"] : clause.elements.filter((e) => !e.isTypeOnly).map((e) => (e.propertyName ?? e.name).text));
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      add(node, node.moduleReference.expression, node.isTypeOnly ? [] : ["*"]);
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === "require"))) {
      add(node, node.arguments[0], ["*"]);
    } else if (ts.isIdentifier(node) && node.text === "createRequire") {
      add(node, undefined, ["*"]);
    }
  });
  return out;
}

const STEP = "src/lib/ai/step.ts";
const RUN = "src/lib/ai/run.ts";
const BRAND = "src/lib/ai/run-brand.ts";
const ANSWERS = "src/lib/business-audit/answers.ts";
const SERVICES = "src/lib/business-audit/services.ts";
const sdk = (from: string) => from === "@anthropic-ai/sdk" || from.startsWith("@anthropic-ai/sdk/");
// L1: the only files that load the SDK's code (default, namespace, named, import(), require, export from), whichever path; every other file
// takes its types only (import type)
const SDK_LOADERS: Record<string, string> = {
  [STEP]: "the client factory (anthropic), the errors it maps and the structured-output helper (statement.ts takes that from here)",
  [ANSWERS]: "the audit's answer client (answerClient) and the errors it maps",
};
const SDK_ERROR_ONLY: Record<string, string> = { "src/lib/funding/statement-server.ts": "APIError only: a failed read's own error for its log line (callFailure)" };
const sdkLoaded = (s: Source) =>
  s.file in SDK_LOADERS
    ? []
    : loads(s)
        .filter((l) => (sdk(l.from) || l.from === "(computed)") && l.names.length > 0 && !(s.file in SDK_ERROR_ONLY && l.from === "@anthropic-ai/sdk" && l.names.every((n) => n === "APIError")))
        .map((l) => `${lineOf(s, l.node)} ${l.from} ${l.names.join(", ")}`);
// Grant writer Phase 4 final merge fix round 1 (security M2): what a file hands on from the SDK, by `export ... from` or by exporting a name it
// imports, so no file can take a client from one that loads it
const sdkHandedOn = (s: Source): string[] => {
  const imported = new Set<string>();
  const out: string[] = [];
  walk(tree(s), (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier) && sdk(node.moduleSpecifier.text)) {
      const bound = node.importClause?.namedBindings;
      for (const name of [node.importClause?.name, ...(!bound ? [] : ts.isNamespaceImport(bound) ? [bound.name] : bound.elements.map((e) => e.name))]) if (name) imported.add(name.text);
    } else if (ts.isExportDeclaration(node) && !node.isTypeOnly) {
      const names = !node.exportClause || ts.isNamespaceExport(node.exportClause) ? ["*"] : node.exportClause.elements.filter((e) => !e.isTypeOnly).map((e) => (e.propertyName ?? e.name).text);
      if (node.moduleSpecifier ? ts.isStringLiteralLike(node.moduleSpecifier) && sdk(node.moduleSpecifier.text) : true) out.push(...names.filter((n) => node.moduleSpecifier || imported.has(n)));
    } else if (ts.isExportAssignment(node) && ts.isIdentifier(node.expression) && imported.has(node.expression.text)) out.push(node.expression.text);
  });
  return out;
};
// L1: the live clients a file can take from us, by any import (named, renamed, the whole module), and the only files that take each
const CLIENTS = [
  { from: STEP, name: "anthropic", takers: ["src/lib/ai/statement.ts"] },
  { from: ANSWERS, name: "answerClient", takers: [SERVICES] },
];
const clientTaken = (s: Source) =>
  loads(s).flatMap((l) => CLIENTS.filter((c) => l.from === c.from && !c.takers.includes(s.file) && l.names.some((n) => n === c.name || n === "*")).map((c) => `${lineOf(s, l.node)} ${c.name}`));
// L1: the key, and the version header a hand-made request needs, named only where the two clients are made; process.env read whole or by a
// computed name only where listed, so a name built from parts cannot reach the key
const KEY_READERS = [STEP, ANSWERS];
const ENV_WHOLE: Record<string, string> = {
  "src/lib/connectors/test-override.ts": "testBase reads the override its caller names (ANTHROPIC_BASE_URL and the like), never a key",
  "src/lib/csp.ts": "cspFor's env, a parameter for its tests; named entries only",
  "src/lib/supabase/debug-queries.ts": "queryFetch's and slowMs's env, a parameter for their tests; named entries only",
};
function keyNamed(s: Source): string[] {
  const found: string[] = [];
  walk(tree(s), (node) => {
    const words = ts.isIdentifier(node) || ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) ? node.text : null;
    if (words !== null && !KEY_READERS.includes(s.file) && /ANTHROPIC_API_KEY|anthropic-version/i.test(words)) found.push(`${lineOf(s, node)} ${words.slice(0, 40)}`);
    if (ts.isPropertyAccessExpression(node) && chain(node).slice(-2).join(".") === "process.env" && !(s.file in ENV_WHOLE)) {
      const by = node.parent;
      const named = (ts.isPropertyAccessExpression(by) && by.expression === node) || (ts.isElementAccessExpression(by) && by.expression === node && ts.isStringLiteralLike(by.argumentExpression));
      if (!named) found.push(`${lineOf(s, node)} process.env whole or by a computed name`);
    }
  });
  return found;
}
// L1: in the files that hold a live client (the doors, and the audit's services, which hold answerClient's), .messages and .completions
// only as the callee chain of a call: never put in a variable, destructured, handed on or applied
const CLIENT_HOLDERS = [STEP, "src/lib/ai/statement.ts", ANSWERS, SERVICES];
function looseResources(s: Source): string[] {
  if (!CLIENT_HOLDERS.includes(s.file)) return [];
  const found: string[] = [];
  walk(tree(s), (node) => {
    const name = ts.isPropertyAccessExpression(node)
      ? node.name.text
      : ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)
        ? node.argumentExpression.text
        : ts.isBindingElement(node)
          ? (node.propertyName ?? node.name).getText()
          : null;
    if (name !== "messages" && name !== "completions") return;
    let at: ts.Node = node;
    while (ts.isNonNullExpression(at.parent) || ts.isParenthesizedExpression(at.parent) || ((ts.isPropertyAccessExpression(at.parent) || ts.isElementAccessExpression(at.parent)) && at.parent.expression === at)) at = at.parent;
    if (ts.isBindingElement(node) || !(ts.isCallExpression(at.parent) && at.parent.expression === at)) found.push(`${lineOf(s, node)} ${node.getText().slice(0, 60)}`);
  });
  return found;
}
// L2: each call inside the callback of metered(<the function's own run>, ...) (step.ts's metered, which begins first), or after
// `const <x> = await <the function's own run>.begin(...)`, a statement of the function's own body (never under an if, a choice or a try,
// never voided, always awaited); one call to a begin, and none in a loop
const nearestFunction = (node: ts.Node): ts.SignatureDeclaration | undefined => {
  for (let at = node.parent; at; at = at.parent) if (ts.isFunctionLike(at)) return at;
  return undefined;
};
// a function's own run: its parameter `run`, or `<a parameter>.run`
const ownRun = (fn: ts.SignatureDeclaration, expr: ts.Expression | undefined) => {
  const m = expr ? /^(?:(\w+)\.)?run$/.exec(expr.getText()) : null;
  return !!m && fn.parameters.some((p) => p.name.getText() === (m[1] ?? "run"));
};
const begins = (st: ts.Statement, fn: ts.SignatureDeclaration) => {
  if (!ts.isVariableStatement(st) || !(st.declarationList.flags & ts.NodeFlags.Const) || st.declarationList.declarations.length !== 1) return false;
  const init = st.declarationList.declarations[0]!.initializer;
  return !!init && ts.isAwaitExpression(init) && ts.isCallExpression(init.expression) && ts.isPropertyAccessExpression(init.expression.expression)
    && init.expression.expression.name.text === "begin" && ownRun(fn, init.expression.expression.expression);
};
function unbegun(s: Source): string[] {
  const all = sdkCalls(s);
  return all.filter((call) => {
    const fn = nearestFunction(call);
    if (!fn || all.filter((other) => nearestFunction(other) === fn).length > 1) return true;
    for (let at = call.parent; at !== fn; at = at.parent) if (ts.isIterationStatement(at, false)) return true;
    const by = fn.parent;
    if (ts.isCallExpression(by) && ts.isIdentifier(by.expression) && by.expression.text === "metered" && by.arguments[2] === fn) {
      const outer = nearestFunction(by);
      const stepMetered = s.file === STEP || loads(s).some((l) => l.from === STEP && l.names.includes("metered"));
      return !(outer && ownRun(outer, by.arguments[0]) && stepMetered);
    }
    const body = (fn as ts.FunctionLikeDeclaration).body;
    return !(body && ts.isBlock(body) && body.statements.some((st) => st.end <= call.getStart() && begins(st, fn)));
  }).map((call) => lineOf(s, call));
}
// L2: no run but run.ts's. The brand makes TypeScript refuse a class, a literal or a wrapper's hand-made run (run-nominal.test.ts); these
// hold what it cannot: no file but run.ts and step.ts loads the brand, scriptRun stays in scripts/, no cast reaches a run (to AiRun or a
// door's input, nor `run: x as never`), and no `begin` member outside run.ts (a real run spread or assigned over with its begin swapped)
const brandTaken = (s: Source) => ([RUN, STEP].includes(s.file) ? [] : loads(s).filter((l) => l.from === BRAND).map((l) => lineOf(s, l.node)));
function scriptRunInSrc(s: Source): string[] {
  if (!s.file.startsWith("src/") || s.file === RUN) return [];
  const found = loads(s).filter((l) => l.from === RUN && l.names.includes("*")).map((l) => `${lineOf(s, l.node)} run.ts whole`);
  walk(tree(s), (node) => void (ts.isIdentifier(node) && node.text === "scriptRun" && found.push(lineOf(s, node))));
  return found;
}
const DOOR_INPUT = /\b(?:AiRun|RunAiStepInput|ReadInput)\b|typeof (?:runAiStep|runAiStructured|streamReceptionist|readStatement|runAnswerCheck|factCheck)\b/;
function runCasts(s: Source): string[] {
  const found: string[] = [];
  const cast = (n: ts.Node | undefined): boolean => {
    while (n && ts.isParenthesizedExpression(n)) n = n.expression;
    return !!n && (ts.isAsExpression(n) || ts.isTypeAssertionExpression(n));
  };
  walk(tree(s), (node) => {
    if ((ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) && DOOR_INPUT.test(node.type.getText())) found.push(`${lineOf(s, node)} as ${node.type.getText()}`);
    if (ts.isPropertyAssignment(node) && node.name.getText() === "run" && cast(node.initializer)) found.push(`${lineOf(s, node)} run: a cast`);
    if (ts.isCallExpression(node) && ["runAnswerCheck", "answers"].includes(chain(node.expression).at(-1)!) && cast(node.arguments.at(-1))) found.push(`${lineOf(s, node)} a cast run`);
  });
  return found;
}
// a begin that needs two arguments or more can never be an AiRun's (begin(model)): the signing mail's claims (src/lib/signing/mail.ts)
const required = (fn: ts.SignatureDeclaration) => fn.parameters.filter((p) => !p.questionToken && !p.initializer && !p.dotDotDotToken).length;
function beginMembers(s: Source): string[] {
  if (s.file === RUN) return [];
  const found: string[] = [];
  walk(tree(s), (node) => {
    const members: readonly ts.Node[] = ts.isObjectLiteralExpression(node) ? node.properties : ts.isClassLike(node) ? node.members : [];
    for (const m of members) {
      const name = (m as { name?: ts.Node }).name;
      if (!name || !/^\[?["'`]?begin["'`]?\]?$/.test(name.getText())) continue;
      const fn = ts.isMethodDeclaration(m) ? m : (ts.isPropertyAssignment(m) || ts.isPropertyDeclaration(m)) && m.initializer && ts.isFunctionLike(m.initializer) ? m.initializer : null;
      if (!fn || required(fn) < 2) found.push(lineOf(s, name));
    }
  });
  return found;
}
const CHECKS = { sdkLoaded, clientTaken, keyNamed, looseResources, unbegun, brandTaken, scriptRunInSrc, runCasts, beginMembers };

const OUT = "src/lib/outreach/plant.ts"; // a file that is no door
const PLANTS: [string, string, string, keyof typeof CHECKS][] = [
  // the security re-review's probe (task-aio-1a-fix-1-security-review.md L1, L2; pin-probe.cjs): each scored zero on fix round 1's pin
  ["a renamed default import", OUT, `import Claude from "@anthropic-ai/sdk";\nexport async function judge() { const m = new Claude().messages; return m.create({ model: "x", max_tokens: 1, messages: [] }); }`, "sdkLoaded"],
  ["the factory by a relative path", OUT, `import { anthropic } from "../ai/step";\nexport async function judge() { const m = anthropic().beta.messages; return m.parse({} as never); }`, "clientTaken"],
  ["the factory through a namespace", OUT, `import * as step from "@/lib/ai/step";\nexport async function judge() { const m = step.anthropic().messages; return m.create({} as never); }`, "clientTaken"],
  ["the SDK through import()", OUT, `export async function judge() { const { default: A } = await import("@anthropic-ai/sdk"); const m = new A().messages; return m.create({} as never); }`, "sdkLoaded"],
  ["Reflect.apply on the factory's client", OUT, `import { anthropic } from "../ai/step";\nexport async function judge() { const c = anthropic(); return Reflect.apply(c.messages.create, c.messages, [{}]); }`, "clientTaken"],
  ["a fetch to a host built from parts", OUT, `export async function judge() { const h = ["api", "anthropic", "com"].join("."); return fetch("https://" + h + "/v1/" + "messages", { method: "POST", headers: { "x-api-key": process.env.ANTHROPIC_API_KEY! } }); }`, "keyNamed"],
  ["a class with begin()", OUT, `class R { async begin() { return async () => {}; } }\nexport const r = new R();`, "beginMembers"],
  ["a begin with an optional second parameter", OUT, `export const r = { begin: async (model: string, _x?: number) => async () => {} };`, "beginMembers"],
  ["the probe's control, a direct call", OUT, `import { anthropic } from "../ai/step";\nexport async function judge() { return anthropic().messages.create({} as never); }`, "clientTaken"],
  // L1: aliasing inside the files that hold a client
  ["a resource in a variable, in a door", STEP, `export async function judge(p: { run: AiRun }) { const finish = await p.run.begin("m"); const j = anthropic().messages; return j.create({} as never); }`, "looseResources"],
  ["Reflect.apply, in a door", "src/lib/ai/statement.ts", `export async function judge(run: AiRun) { const finish = await run.begin("m"); const c = anthropic(); return Reflect.apply(c.messages.create, c.messages, [{}]); }`, "looseResources"],
  ["a destructured resource, in a door", ANSWERS, `export async function judge(client: Anthropic) { const { messages } = client.beta; return messages.create({} as never); }`, "looseResources"],
  ["the answer client's resource handed on", SERVICES, `export const judge = () => run(answerClient()!.beta.messages);`, "looseResources"],
  // L1: more ways to the SDK and the key
  ["require()", OUT, `export const A = require("@anthropic-ai/sdk");`, "sdkLoaded"],
  ["a require made by createRequire", OUT, `import { createRequire } from "node:module";\nexport const A = createRequire(import.meta.url)("@anthropic-ai/sdk");`, "sdkLoaded"],
  ["import x = require()", OUT, `import A = require("@anthropic-ai/sdk");`, "sdkLoaded"],
  ["a re-export", OUT, `export { default } from "@anthropic-ai/sdk";`, "sdkLoaded"],
  ["a subpath's code", OUT, `import { BaseAnthropic } from "@anthropic-ai/sdk/client";`, "sdkLoaded"],
  ["more than APIError for the statement worker", "src/lib/funding/statement-server.ts", `import { APIError, AuthenticationError } from "@anthropic-ai/sdk";`, "sdkLoaded"],
  ["the answer client renamed", OUT, `import { answerClient as live } from "@/lib/business-audit/answers";`, "clientTaken"],
  ["the answer client's module through import()", OUT, `export const judge = async () => (await import("../business-audit/answers"))["answer" + "Client"]();`, "clientTaken"],
  ["the key by a built name", OUT, `export const key = () => process.env["ANTHROPIC_" + "API_KEY"];`, "keyNamed"],
  ["the whole environment", OUT, `export const all = () => Object.entries(process.env);`, "keyNamed"],
  ["the API's version header", OUT, `export const headers = { "anthropic-version": "2023-06-01" };`, "keyNamed"],
  // L2: the begin before each call
  ["void run.begin(m)", ANSWERS, `async function ask(client: Anthropic, run: AiRun) { void run.begin("m"); return client.beta.messages.create({} as never); }`, "unbegun"],
  ["a begin under an if", ANSWERS, `async function ask(client: Anthropic, run: AiRun, go: boolean) { if (go) { const finish = await run.begin("m"); } return client.beta.messages.create({} as never); }`, "unbegun"],
  ["a begin chosen by a condition", ANSWERS, `async function ask(client: Anthropic, run: AiRun, go: boolean) { const finish = go ? await run.begin("m") : null; return client.beta.messages.create({} as never); }`, "unbegun"],
  ["a begin not awaited", ANSWERS, `async function ask(client: Anthropic, run: AiRun) { const finish = run.begin("m"); return client.beta.messages.create({} as never); }`, "unbegun"],
  ["a begin after the call", ANSWERS, `async function ask(client: Anthropic, run: AiRun) { const m = await client.beta.messages.create({} as never); const finish = await run.begin("m"); return m; }`, "unbegun"],
  ["one begin for calls in a loop", ANSWERS, `async function ask(client: Anthropic, run: AiRun, qs: string[]) { const finish = await run.begin("m"); for (const q of qs) await client.beta.messages.create({} as never); }`, "unbegun"],
  ["one begin for two calls", ANSWERS, `async function ask(client: Anthropic, run: AiRun) { const finish = await run.begin("m"); return Promise.all([client.beta.messages.create({} as never), client.beta.messages.create({} as never)]); }`, "unbegun"],
  ["another run's begin", ANSWERS, `const other = aiRun(db, "suggest");\nasync function ask(client: Anthropic, run: AiRun) { const finish = await other.begin("m"); return client.beta.messages.create({} as never); }`, "unbegun"],
  ["metered with another run", STEP, `const other = aiRun(db, "suggest");\nasync function ask(p: { run: AiRun }) { return metered(other, "m", async () => anthropic().beta.messages.create({} as never), outUsage); }`, "unbegun"],
  ["a call beside metered, not in it", STEP, `async function ask(p: { run: AiRun }) { await metered(p.run, "m", async () => 1, () => none); return anthropic().beta.messages.create({} as never); }`, "unbegun"],
  ["a door's own metered", ANSWERS, `const metered = async (run: AiRun, m: string, call: () => Promise<unknown>) => call();\nasync function ask(client: Anthropic, run: AiRun) { return metered(run, "m", async () => client.beta.messages.create({} as never)); }`, "unbegun"],
  // L2: no run but run.ts's
  ["a real run with its begin swapped", OUT, `export const go = (run: AiRun) => runAiStep({ run: { ...run, begin: async () => async () => {} } } as never);`, "beginMembers"],
  ["Object.assign over a real run", OUT, `export const go = (run: AiRun) => Object.assign({}, run, { begin: async () => async () => {} });`, "beginMembers"],
  ["a cast to AiRun", OUT, `export const r = { go: 1 } as unknown as AiRun;`, "runCasts"],
  ["a run cast away", OUT, `export const go = () => runAiStep({ funding: false, timeZone: "UTC", run: {} as never } as never);`, "runCasts"],
  ["a last-argument run cast away", OUT, `export const go = () => runAnswerCheck(input, client, 0, {} as never);`, "runCasts"],
  ["a whole door input cast", OUT, `export const go = () => runAiStep({} as Parameters<typeof runAiStep>[0]);`, "runCasts"],
  ["the brand imported", OUT, `import { AI_RUN } from "@/lib/ai/run-brand";\nexport const r = { [AI_RUN]: true };`, "brandTaken"],
  ["the brand by a relative path", "src/lib/ai/plant.ts", `import type { AI_RUN } from "./run-brand";`, "brandTaken"],
  ["scriptRun in src", OUT, `import { scriptRun } from "@/lib/ai/run";\nexport const r = scriptRun();`, "scriptRunInSrc"],
  ["run.ts's whole module in src", OUT, `export const r = async () => (await import("@/lib/ai/run"))["script" + "Run"]();`, "scriptRunInSrc"],
];

describe("the doors to the model", { timeout: 30_000 }, () => {
  it("only the listed files create a model client or call the SDK's model APIs (messages.*, completions.*, the beta agent APIs, a destructured create)", () => {
    const made = /new Anthropic\w*\b|\{[^}]*\b(?:create|stream|parse|toolRunner)\b[^}]*\}\s*=\s*[\w.]*\b(?:messages|completions)\b/;
    const doors = SRC.filter((s) => made.test(s.text) || sdkCalls(s).length > 0).map((s) => s.file).sort();
    expect(doors).toEqual(Object.keys(MODEL_DOORS).sort());
  });
  // fix round 2 (m7); AIO-1 fix round 2 (security L1): every import resolved, so a relative, namespace or dynamic one counts
  it("only step.ts and answers.ts load the SDK's code; only the statement reader takes the factory, only the audit's services the answer client; the key and the API in one place each", () => {
    for (const check of [sdkLoaded, clientTaken, keyNamed, looseResources]) expect(SRC.flatMap(check), check.name).toEqual([]);
    expect(SRC.filter((s) => loads(s).some((l) => sdk(l.from) && l.names.length > 0)).map((s) => s.file).sort()).toEqual([...Object.keys(SDK_LOADERS), ...Object.keys(SDK_ERROR_ONLY)].sort());
    for (const file of KEY_READERS) expect(text(file), file).toMatch(/\bANTHROPIC_API_KEY\b/);
    // AIO-1 fix round 1 (security M1): answerClient hands out a live client
    expect(SRC.filter((s) => /\banswerClient\b/.test(s.text)).map((s) => s.file).sort()).toEqual([ANSWERS, SERVICES]);
    expect(SRC.filter((s) => /AnthropicBedrock|AnthropicVertex|@anthropic-ai\/(?:bedrock|vertex)-sdk/.test(s.text)).map((s) => s.file)).toEqual([]);
    expect(SRC.filter((s) => /api\.anthropic\.com|\bv1\/(?:messages|complete)\b/.test(s.text)).map((s) => s.file).sort()).toEqual(Object.keys(API_HOST_NAMED));
  });
  it("step.ts hands on from the SDK its structured-output helper and twelve error classes only; answers.ts nothing (final merge fix round 1, security M2)", () => {
    const errors = ["APIConnectionError", "APIConnectionTimeoutError", "APIError", "APIUserAbortError", "AuthenticationError", "BadRequestError", "ConflictError",
      "InternalServerError", "NotFoundError", "PermissionDeniedError", "RateLimitError", "UnprocessableEntityError"] as const;
    const handed = (file: string) => sdkHandedOn(SRC.find((s) => s.file === file)!);
    expect(handed(STEP).sort()).toEqual([...errors, "betaZodOutputFormat"]);
    expect(handed(ANSWERS)).toEqual([]);
    for (const name of errors) expect(stepModule[name].prototype, name).toBeInstanceOf(Error);
    // fix round 2 (R-M3): nor the client under a name of our own (a const, a class that extends it), which no export line shows
    const clients = (module: object) => Object.entries(module).filter(([, v]) => typeof v === "function" && (v === BaseAnthropic || v.prototype instanceof BaseAnthropic)).map(([name]) => name);
    expect(clients(stepModule)).toEqual([]);
    expect(clients({ Sdk: Anthropic, Own: class extends BaseAnthropic {}, APIError: stepModule.APIError })).toEqual(["Sdk", "Own"]);
    expect(sdkHandedOn({ file: STEP, text: `export { default as Sdk } from "@anthropic-ai/sdk";` })).toEqual(["default"]);
    expect(sdkHandedOn({ file: STEP, text: `import Claude from "@anthropic-ai/sdk";\nexport { Claude as Sdk };` })).toEqual(["Claude"]);
    expect(sdkHandedOn({ file: STEP, text: `export * from "@anthropic-ai/sdk/client";` })).toEqual(["*"]);
  });
  it.each(PLANTS)("the pin catches %s", (_what, file, text, check) => {
    expect(CHECKS[check]({ file, text })).not.toEqual([]);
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
  it("only the listed kinds get the grant strip, each with its reason", () => {
    expect([...GRANT_STRIP_KINDS].sort()).toEqual(Object.keys(GRANT_STRIP).sort());
  });
  // Task AIO-1 Part A (B3, B4, B12), fix round 1 (security M2) and fix round 2 (security L2): the function that holds each call to the model
  // begins that call's run itself, from its own required parameter, unconditionally, right before the call, so no helper reaches the model
  // without one
  it("each call to the model sits in metered(<its own run>)'s callback or right after its own unconditional begin", () => {
    expect(Object.keys(MODEL_DOORS).flatMap((file) => sdkCalls(src(file))).length).toBeGreaterThanOrEqual(4); // ask, streamReceptionist, readStatement, the audit's ask
    expect(Object.keys(MODEL_DOORS).flatMap((file) => unbegun(src(file)))).toEqual([]);
    // metered begins first, unconditionally, and only then calls
    expect(text(STEP)).toMatch(/export async function metered<T>\(run: AiRun, [\s\S]*?\): Promise<T> \{\r?\n {2}const finish = await run\.begin\(model\);\r?\n {2}let out: T;\r?\n {2}try \{\r?\n {4}out = await call\(\);/);
    // the run each such function begins is a required parameter, typed AiRun (TypeScript then holds every caller to give a real one)
    for (const [file, fn] of [[STEP, "ask"], [STEP, "streamReceptionist"], [ANSWERS, "ask"]] as const) {
      const declared = tree(src(file)).statements.find((st) => ts.isFunctionDeclaration(st) && st.name?.text === fn) as ts.FunctionDeclaration;
      expect(declared.parameters.map((p) => p.getText()).join(", "), `${file} ${fn}`).toMatch(/\brun: AiRun\b/);
    }
    expect(text("src/lib/ai/statement.ts")).toMatch(/type ReadInput = \{[^}]*\brun: AiRun;/);
  });
  // AIO-1 fix round 2 (security L2): the brand replaces fix round 1's walk of where each run came from
  it("AiRun is nominal: only run.ts and step.ts load its brand, no cast or begin member makes a run, and scriptRun is the eval scripts' only", () => {
    expect([...SRC, ...SCRIPTS].filter((s) => loads(s).some((l) => l.from === BRAND)).map((s) => s.file).sort()).toEqual([RUN, STEP]);
    expect(text(STEP)).toMatch(/export type AiRun = \{ readonly \[AI_RUN\]: true; readonly begin: \(model: string\) => /);
    for (const check of [brandTaken, scriptRunInSrc, runCasts, beginMembers]) expect([...SRC, ...SCRIPTS].flatMap(check), check.name).toEqual([]);
    expect(SCRIPTS.filter((s) => /\bscriptRun\(\)/.test(s.text)).map((s) => s.file).sort()).toEqual(["scripts/demo-receptionist-eval.ts", "scripts/eval-outreach-check.ts", "scripts/grants-eval-live.ts", "scripts/grants-writer-eval-live.ts", "scripts/statement-eval.ts"]);
  });
  it("every call of runAiStep names the client's time zone, and the audit's answers take the run last", () => {
    expect(SRC.flatMap((s) => callsOf(s.text, "runAiStep").filter((args) => !/\btimeZone\s*[:,}]/.test(args)).map(() => s.file))).toEqual([]);
    const answers = SRC.flatMap((s) => callsOf(s.text, "runAnswerCheck").map((args) => ({ file: s.file, args })));
    expect(answers.length).toBeGreaterThanOrEqual(1);
    expect(answers.filter((c) => !/,\s*run\s*$/.test(c.args)).map((c) => c.file)).toEqual([]);
  });
  // item 12: every door names exactly one job, aiRun hands it to ai_run_begin, and every early check (aiBlocked) names its caller's job
  it("every door passes its job: each door has one, aiRun sends it, each aiRun names a known door, each aiBlocked a known job", () => {
    expect(Object.keys(AI_DOOR_JOBS).sort()).toEqual(Object.keys(AI_DOORS).sort());
    for (const job of Object.values(AI_DOOR_JOBS)) expect(Object.keys(AI_JOBS)).toContain(job);
    expect(Object.keys(AI_JOBS).filter((job) => !Object.values(AI_DOOR_JOBS).includes(job as never))).toEqual([]); // no job without a door
    expect(text(RUN)).toMatch(/const job = AI_DOOR_JOBS\[door\];[\s\S]*rpc\("ai_run_begin", \{ p_door: door, p_job: job, p_model: model \}\)/);
    // a door named as a string, or either branch of a choice between two
    const literals = (node: ts.Expression): string[] =>
      ts.isStringLiteral(node) ? [node.text] : ts.isConditionalExpression(node) ? [...literals(node.whenTrue), ...literals(node.whenFalse)] : [];
    expect(calls("aiRun").length).toBeGreaterThanOrEqual(14);
    const doors = calls("aiRun").map(({ file, node }) => ({ file, names: literals(node.arguments[1]!) }));
    expect(doors.filter((d) => d.names.length === 0 || d.names.some((n) => !(n in AI_DOORS))).map((d) => d.file)).toEqual([]);
    const blocked = calls("aiBlocked").map(({ file, node }) => ({ file, job: node.arguments[2] }));
    expect(blocked.length).toBeGreaterThanOrEqual(10);
    expect(blocked.filter((b) => !b.job || !((ts.isStringLiteral(b.job) && b.job.text in AI_JOBS) || b.job.getText() === "job")).map((b) => b.file)).toEqual([]);
  });
});
// every call of `name(` in src (not its definition), with its file and node
function calls(name: string): { file: string; node: ts.CallExpression }[] {
  return SRC.flatMap((s) => {
    const out: { file: string; node: ts.CallExpression }[] = [];
    walk(tree(s), (node) => void (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name && out.push({ file: s.file, node })));
    return out;
  });
}
const src = (file: string) => SRC.find((s) => s.file === file)!;
const text = (file: string) => src(file).text;

describe("the monthly cap", () => {
  const facts: AiFacts = { addon: true, tier: null, plan_counts: false, hipaa: false, never: [], jobs: [], used_microcents: 9_000_000_000, cap_cents: null };
  it("an AI step is not stopped by a cap that is not there (null, our own agency's)", () => {
    expect(aiBlocked(false, facts, "workflow")).toBeNull();
    expect(aiBlocked(false, { ...facts, cap_cents: 2_000 }, "workflow")).toBe("AI_CAP_REACHED");
  });
  // review M3: a missing cap is $0, so the call does not go (fail closed)
  it("a missing cap is $0", () => {
    expect(aiBlocked(false, { ...facts, used_microcents: 0, cap_cents: undefined as unknown as number }, "workflow")).toBe("AI_CAP_REACHED");
  });
  it("nor is the statement reader stopped by a cap that is not there", () => {
    expect(statementReaderBlocked({ lenderHub: true, pages: 40, used_microcents: 9_000_000_000, cap_cents: null }, {} as Anthropic)).toBeNull();
    expect(statementReaderBlocked({ lenderHub: true, pages: 40, used_microcents: 9_000_000_000, cap_cents: 2_000 }, {} as Anthropic)).toBe("FN005");
  });
});
