// Task R6b-1 (EN428 C4, C5): the checks seam. runChecks runs the Rules check and leaves the Fact check pending (R6b-3 fills it here);
// saveCheck stores a revision through outreach_check_save, the service role's only writer.
import { expect, test, vi } from "vitest";
import { runChecks, saveCheck } from "@/lib/outreach/checks-pipeline";
import { contentSha256 } from "@/lib/outreach/structure";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { draftCtx, firstEmail, RENDER, sheetOf } from "./writing";

const sheet = sheetOf("harbor", "local");
const validInput = {
  structure: firstEmail({ text: "We did not find a way to book online on the 7 pages we read on Oct 25.", facts: ["finding:5001"] }),
  sheet,
  ctx: draftCtx(),
  render: RENDER,
};

test("a clean draft passes the Rules check; the Fact check is pending until R6b-3", async () => {
  const result = await runChecks(validInput);
  expect(result.fact).toBe("pending");
  expect(result.factReasons).toEqual([]);
  expect(result.rules).toEqual([]);
  expect(result.rendered.subject).toBe("A question for Harbor Air");
});

test("a refused draft carries its problems", async () => {
  const result = await runChecks({ ...validInput, structure: firstEmail({ text: "We cut missed calls 40% last year.", facts: [] }) });
  expect(result.rules.map((p) => p.code)).toEqual(expect.arrayContaining(["UNBOUND", "COMPANY_CLAIM", "UNLISTED"]));
  expect(result.fact).toBe("pending");
});

test("saveCheck stores the check through outreach_check_save, with the hash, the company name used and both results", async () => {
  const rpc = vi.fn(async () => ({ data: 41, error: null }));
  const db = { rpc } as unknown as ScopedDb;
  const result = await runChecks(validInput);
  await expect(saveCheck(db, { leadId: 101, key: { kind: "draft", step: 1 }, structure: validInput.structure, sheet, result })).resolves.toBe(41);
  expect(rpc).toHaveBeenCalledWith("outreach_check_save", {
    p_lead_id: 101,
    p_kind: "draft",
    p_step: 1,
    p_enrollment_id: null,
    p_node_id: null,
    p_visit_no: null,
    p_reply_message_id: null,
    p_content_sha256: contentSha256(result.rendered),
    p_structure: validInput.structure,
    p_company_name: "Trifecta",
    p_rules_result: "passed",
    p_rules_problems: [],
    p_fact_result: null,
    p_fact_reasons: [],
  });
});

test("saveCheck throws the database's code", async () => {
  const db = { rpc: async () => ({ data: null, error: { code: "42501" } }) } as unknown as ScopedDb;
  const result = await runChecks(validInput);
  await expect(saveCheck(db, { leadId: 101, key: { kind: "answer", replyMessageId: 7 }, structure: validInput.structure, sheet, result })).rejects.toThrow("42501");
});
