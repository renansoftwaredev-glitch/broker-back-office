import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

// Task QF-4 (QA-2 P2): a row's link prefetches on hover only. Every <Link> prefetches its page when it scrolls into view, and a list's rows
// made about 30 server renders and 130 database requests per contacts view (against 14 for the page). RowLink starts with prefetch off and
// turns Next's own prefetch on at the first hover, as the docs' "Hover-triggered prefetch". The sidebar keeps its prefetch (plain Link).
// The hover itself is checked in a production build (tests/e2e/prefetch.spec.ts): `next dev` never prefetches.
const seen = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock("next/link", () => ({
  default: (props: Record<string, unknown>) => {
    seen.props.push(props);
    return null;
  },
}));

import { RowLink } from "@/components/row-link";

test("a row link starts with prefetch off and has a hover handler that turns it on", () => {
  renderToStaticMarkup(createElement(RowLink, { href: "/clients/1/contacts/2", className: "row-link" }, "Ann"));
  expect(seen.props).toHaveLength(1);
  expect(seen.props[0]).toMatchObject({ href: "/clients/1/contacts/2", className: "row-link", prefetch: false, onMouseEnter: expect.any(Function) });
  // fix round 1 (Minor 10): a keyboard user's focus turns it on as a hover does
  expect(seen.props[0]).toMatchObject({ onFocus: expect.any(Function) });
});

test("the row links of the contacts table, the deal board's cards, the deals list, the conversation list, tasks and lenders use it", () => {
  for (const [file, rows] of [
    ["src/components/contact-table.tsx", 1],
    ["src/components/board-card.tsx", 1],
    ["src/app/(app)/clients/[clientId]/pipelines/page.tsx", 2], // the deal and its contact
    ["src/components/conversations/inbox-list.tsx", 1],
    ["src/app/(app)/tasks/page.tsx", 5], // the client, the contact, the deal, Replies and Knowledge of each task
    ["src/components/funding/lender-form.tsx", 1],
  ] as const) {
    expect(readFileSync(file, "utf8").match(/<RowLink\b/g)?.length ?? 0, file).toBe(rows);
  }
  expect(readFileSync("src/components/app-sidebar.tsx", "utf8")).not.toMatch(/RowLink|prefetch=\{false\}/); // the menu keeps its prefetch
});
