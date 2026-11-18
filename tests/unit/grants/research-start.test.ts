// Phase 3 Task 16 fix round 1 (review M4, M5): what Research this funder says it started, and the one primary action of the Funder research
// page (Record the rule and Approve are outline buttons beside it).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

vi.mock("@/lib/actions/grant-research", () => ({ startFunderResearch: vi.fn(), recordAiRule: vi.fn(), approveAiRule: vi.fn(), supersedeAiRule: vi.fn() }));

import { AiRuleForm, ApproveRule } from "@/components/grants/ai-rule-form";
import { startedWords } from "@/components/grants/research-start";

const base = { documents: true, listings: 1, awardsBlocked: false, incomplete: false };

test("the documents and the award records queued, each as far as it went", () => {
  expect(startedWords(base)).toBe(
    "Research started. The grant's documents are being fetched and the award records of 1 Assistance Listing are being read; this page shows them as they arrive.",
  );
  expect(startedWords({ ...base, listings: 0 })).toBe("Research started. The grant's documents are being fetched; this page shows them as they arrive.");
});

test("a source the platform owner has not approved is named, award records included", () => {
  expect(startedWords({ ...base, listings: 0, awardsBlocked: true })).toBe(
    "Research started. The grant's documents are being fetched; this page shows them as they arrive. The award records are not read: the platform owner has not approved that source yet.",
  );
  expect(startedWords({ ...base, documents: false })).toBe(
    "Research started. The award records of 1 Assistance Listing are being read; this page shows them as they arrive. The documents are not fetched: the platform owner has not approved that source yet.",
  );
});

test("a start cut short says what was queued and how to finish it", () => {
  expect(startedWords({ ...base, listings: 0, incomplete: true })).toBe(
    "Research started in part. The grant's documents are being fetched; this page shows them as they arrive. The rest could not be queued: choose Research this funder again in a minute.",
  );
});

test("Record the rule and Approve are outline buttons, so Research this funder stays the page's one primary action", () => {
  const form = renderToStaticMarkup(createElement(AiRuleForm, {
    clientId: 7, target: { opportunityId: 11 }, documents: [{ id: 5, title: "Notice", linkOnly: false }], name: "Record this funder's AI rule", savedWords: "Recorded.",
  }));
  const approve = renderToStaticMarkup(createElement(ApproveRule, { clientId: 7, ruleId: 3, label: "Allowed" }));
  const button = (html: string, name: string) => html.match(new RegExp(`<button[^>]*>${name}</button>`))?.[0] ?? "";
  for (const b of [button(form, "Record the rule"), button(approve, "Approve")]) {
    expect(b).not.toBe("");
    expect(b).not.toContain("bg-primary");
    expect(b).toContain("border-border bg-card"); // the outline variant
  }
});
