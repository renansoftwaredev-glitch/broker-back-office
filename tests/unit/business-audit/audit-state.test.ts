import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { AuditState } from "@/components/business-audit/audit-state";
import type { AuditListRow } from "@/lib/business-audit/load";

// Audit D review M-5: the audits list's Reviewed day is the account's day (72d31d58), as its Started column is. A review at 8 pm in Chicago
// is 01:00 UTC the next day; the UTC day (dayWords) read Oct 25.
const row: AuditListRow = {
  id: 9, company: "Lumen Aesthetics", domain: "lumen.example", status: "done", startedAt: "2026-10-22T15:00:00Z", reviewedAt: "2026-10-25T01:00:00Z",
  gaps: 6, automated: { done: 9, total: 9 },
} as AuditListRow;
const words = (audit: AuditListRow, zone: string) => renderToStaticMarkup(createElement(AuditState, { audit, zone })).replace(/<[^>]+>/g, "");

test("Reviewed reads the account's day, not the UTC day", () => {
  expect(words(row, "America/Chicago")).toBe("Reviewed Oct 24, 2026");
  expect(words(row, "UTC")).toBe("Reviewed Oct 25, 2026");
  expect(words({ ...row, status: "review", reviewedAt: null }, "America/Chicago")).toBe("Ready for review");
});
