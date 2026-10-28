// Task R6b-1 (EN428 C4, C5; fix round 1, EN444): the checks seam. runChecks validates, renders and runs the Rules check and leaves the Fact
// check pending (R6b-3 fills it here); saveCheck stores a revision through outreach_check_save, the service role's only writer.
import { expect, test, vi } from "vitest";
import { runChecks, saveCheck } from "@/lib/outreach/checks-pipeline";
import { contentSha256 } from "@/lib/outreach/structure";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { DANA, draftCtx, firstEmail, RENDER, sheetOf } from "./writing";

const sheet = sheetOf("harbor", "local");
const validInput = {
  structure: firstEmail({ text: "On the 7 pages we read on your site on Oct 25, there was no way to book online.", facts: ["finding:5001"] }),
  sheet,
  ctx: draftCtx(),
  render: RENDER,
};

test("a clean draft passes the Rules check; the Fact check is pending until R6b-3", async () => {
  const result = await runChecks(validInput);
  expect(result.fact).toBe("pending");
  expect(result.factReasons).toEqual([]);
  expect(result.rules).toEqual([]);
  expect(result.structure).toEqual(validInput.structure);
  expect(result.rendered?.subject).toBe("About the Harbor Air website");
});

test("a refused draft carries its problems", async () => {
  const result = await runChecks({ ...validInput, structure: firstEmail({ text: "We cut missed calls 40% last year.", facts: [] }) });
  expect(result.rules.map((p) => p.code)).toEqual(expect.arrayContaining(["UNBOUND", "COMPANY_CLAIM", "UNLISTED"]));
  expect(result.fact).toBe("pending");
});

// review M3: the writer's output is validated before anything renders it
test.each([{ subject: { text: "x", facts: [] } }, null, "a sentence", { subject: { text: "x", facts: [] }, sentences: "nope" }])(
  "malformed output %j is a STRUCTURE refusal, never an exception",
  async (structure) => {
    const result = await runChecks({ ...validInput, structure });
    expect(result.structure).toBeNull();
    expect(result.rendered).toBeNull();
    expect(result.rules.length).toBeGreaterThan(0);
    expect(new Set(result.rules.map((p) => p.code))).toEqual(new Set(["STRUCTURE"]));
    expect(result.fact).toBe("pending");
  },
);

// review M4: the stored structure is the one that was checked
test("saveCheck stores the checked structure with its hash, the company name, the sender and the earlier message, and both results", async () => {
  const rpc = vi.fn(async () => ({ data: 41, error: null }));
  const db = { rpc } as unknown as ScopedDb;
  const render = { ...RENDER, previous: { messageId: 4401, sentDay: "Monday, Oct 26", topic: "online booking and after-hours", senderPersonId: DANA, senderFirstName: "Dana" } };
  const result = await runChecks({ ...validInput, render });
  await expect(saveCheck(db, { leadId: 101, key: { kind: "draft", step: 1 }, result })).resolves.toBe(41);
  expect(rpc).toHaveBeenCalledWith("outreach_check_save", {
    p_lead_id: 101,
    p_kind: "draft",
    p_step: 1,
    p_enrollment_id: null,
    p_node_id: null,
    p_visit_no: null,
    p_reply_message_id: null,
    p_content_sha256: contentSha256(result.rendered!),
    p_structure: validInput.structure,
    p_company_name: "Trifecta",
    p_sender_id: DANA,
    p_previous_message_id: 4401,
    p_rules_result: "passed",
    p_rules_problems: [],
    p_fact_result: null,
    p_fact_reasons: [],
    // Task R6b-2: the text the hash is of
    p_subject: result.rendered!.subject,
    p_body: result.rendered!.body,
    // Task R6b-4 fix round 1 (EN467, B7, B9): no editor (the writer's), and no Fact check ran, so no input hash
    p_edited_by: null,
    p_fact_input_sha256: null,
  });
});

test("saveCheck throws the database's code, and stores nothing for output that failed the schema", async () => {
  const db = { rpc: async () => ({ data: null, error: { code: "42501" } }) } as unknown as ScopedDb;
  const result = await runChecks(validInput);
  await expect(saveCheck(db, { leadId: 101, key: { kind: "answer", replyMessageId: 7 }, result })).rejects.toThrow("42501");
  const rpc = vi.fn();
  const malformed = await runChecks({ ...validInput, structure: { subject: null } });
  await expect(saveCheck({ rpc } as unknown as ScopedDb, { leadId: 101, key: { kind: "draft", step: 1 }, result: malformed })).rejects.toThrow("schema");
  expect(rpc).not.toHaveBeenCalled();
});
