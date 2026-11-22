// Task F2-P (Ruling EN970): AI on a funding client of our own agency. Nothing sent to the model for a funding client holds an SSN, an ITIN, an
// EIN, a date of birth, a bank account or routing number, or a line of a bank statement: runAiStep strips every input value (fundingSafe)
// when the caller says the client is on funding, and every runAiStep call in src says whether it is. The cap: null is no monthly cap
// (ai_step_facts for our own agency's clients), for the AI steps and for the statement reader.
import type Anthropic from "@anthropic-ai/sdk";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { fundingSafe } from "@/lib/ai/funding-input";
import { aiBlocked, type AiFacts, runAiStep } from "@/lib/ai/step";
import { statementReaderBlocked } from "@/lib/ai/statement";

describe("fundingSafe", () => {
  it.each([
    ["an SSN", "My social is 123-45-6789, thanks", "My social is [removed], thanks"],
    ["an ITIN", "ITIN 912-70-1234 is mine", "ITIN [removed] is mine"],
    ["an EIN", "Our EIN is 12-3456789.", "Our EIN is [removed]."],
    ["a bare EIN after its label", "EIN: 123456789", "EIN: [removed]"],
    ["a long account number", "Wire to 000123456789 please", "Wire to [removed] please"],
    ["a short account number after its label", "account number 4421 is the business one", "account number [removed] is the business one"],
    ["a routing number", "Routing 021000021, checking", "Routing [removed], checking"],
    ["a labelled birth date", "DOB: 01/15/1980", "DOB: [removed]"],
    ["a labelled birth date with a short year", "date of birth 3/5/80 for the owner", "date of birth [removed] for the owner"],
    ["a written birth date", "I was born March 3, 1975 in Tampa", "I was born [removed] in Tampa"],
    ["any full date in a birth year", "Owner 2: 07/04/1969", "Owner 2: [removed]"],
    ["a card number", "Card 4111 1111 1111 1111 exp 12/27", "Card [removed] exp 12/27"],
  ])("removes %s", (_what, text, safe) => {
    expect(fundingSafe(text)).toBe(safe);
  });

  it("removes each line of a bank statement", () => {
    expect(fundingSafe("Contact: here you go\nContact: Beginning balance $12,400.12 on 10/01\nContact: Deposits and other credits 18,220.00\nContact: thanks")).toBe(
      "Contact: here you go\n[removed]\n[removed]\nContact: thanks",
    );
    expect(fundingSafe("Statement period 10/01 to 10/31. Ending balance 4,210.55")).toBe("[removed]");
  });

  it("keeps plain file talk, this year's dates and times", () => {
    for (const plain of [
      "Can you send the June statement?",
      "We got 3 of your 6 statements",
      "Call me at 3 PM on Nov 21, 2026",
      "Your appointment is 12/01/2026 at 10:30",
      "Thanks, Ana!",
      "The business opened in 2015",
    ]) {
      expect(fundingSafe(plain)).toBe(plain);
    }
  });
});

// The fake Anthropic client (as step.test.ts): only beta.messages.create, answering with the text given
function fake(text: string) {
  const create = vi.fn(async (params: { model: string }) => ({ model: params.model, stop_reason: "end_turn", content: [{ type: "text", text }], usage: { input_tokens: 10, output_tokens: 5 } }));
  return { client: { beta: { messages: { create } } } as unknown as Anthropic, create };
}
const sentData = (create: ReturnType<typeof fake>["create"]) => (create.mock.calls[0]![0] as unknown as { messages: { content: string }[] }).messages[0]!.content;

describe("runAiStep for a funding client", () => {
  const thread = "Contact: my EIN is 12-3456789 and DOB 01/15/1980\nContact: Ending balance $4,210.55\nTeam: Got it";
  it("strips every input value before the call", async () => {
    const { client, create } = fake(JSON.stringify({ text: "Thanks, we have it." }));
    await runAiStep({ kind: "reply", channel: "sms", input: { "thread.messages": thread, "contact.first_name": "Ana" }, guardrails: [], funding: true, client });
    const data = sentData(create);
    expect(data).not.toMatch(/3456789|1980|4,210/);
    expect(data).toContain("my EIN is [removed] and DOB [removed]");
    expect(data).toContain("Ana");
  });
  it("leaves another client's input as it was", async () => {
    const { client, create } = fake(JSON.stringify({ text: "Thanks, we have it." }));
    await runAiStep({ kind: "reply", channel: "sms", input: { "thread.messages": "Contact: born 01/15/1980" }, guardrails: [], client });
    expect(sentData(create)).toContain("01/15/1980");
  });
  it("strips a call transcript and a workflow step's values too", async () => {
    const call = fake(JSON.stringify({ wanted: "A loan.", agreed: "Nothing agreed.", next_step: "Send statements." }));
    await runAiStep({ kind: "call", input: { "call.transcript": "Contact: account number 4421 and routing 021000021" }, guardrails: [], funding: true, client: call.client });
    expect(sentData(call.create)).toContain("account number [removed] and routing [removed]");
    const step = fake(JSON.stringify({ label: "question" }));
    await runAiStep({ kind: "classify", input: { "message.last_inbound": "DOB March 3, 1975" }, labels: ["question", "other"], guardrails: [], funding: true, client: step.client });
    expect(sentData(step.create)).toContain("DOB [removed]");
  });
});

// Every runAiStep call in src says whether the client is on funding (the strip is opt-in at the one door the AI steps share)
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []));

it("every runAiStep call in src names funding", () => {
  const calls = sources("src").flatMap((file) => {
    const text = readFileSync(file, "utf8");
    return [...text.matchAll(/\brunAiStep\(\{/g)].map((m) => ({ file, call: text.slice(m.index, text.indexOf("})", m.index)) }));
  });
  expect(calls.length).toBeGreaterThanOrEqual(6); // the AI step, Auto-pilot (two), Suggest reply, the call summary, reply labels
  expect(calls.filter((c) => !/\bfunding\b/.test(c.call)).map((c) => c.file)).toEqual([]);
});

describe("no monthly cap (null)", () => {
  const facts: AiFacts = { addon: true, tier: null, plan_counts: false, hipaa: false, never: [], jobs: [], used_microcents: 9_000_000_000, cap_cents: null };
  it("an AI step is not stopped by a cap that is not there", () => {
    expect(aiBlocked(false, facts)).toBeNull();
    expect(aiBlocked(false, { ...facts, cap_cents: 2_000 })).toBe("AI_CAP_REACHED");
  });
  it("nor is the statement reader", () => {
    expect(statementReaderBlocked({ lenderHub: true, pages: 40, used_microcents: 9_000_000_000, cap_cents: null }, {} as Anthropic)).toBeNull();
    expect(statementReaderBlocked({ lenderHub: true, pages: 40, used_microcents: 9_000_000_000, cap_cents: 2_000 }, {} as Anthropic)).toBe("FN005");
  });
});
