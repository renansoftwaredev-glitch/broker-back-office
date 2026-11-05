import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => {}, refresh: () => {} }), usePathname: () => "/clients/1/business-audits/9" }));
vi.mock("@/lib/actions/business-audits", () => ({ freezeAuditReport: vi.fn() }));
const { FreezeForm } = await import("@/components/business-audit/freeze-form");

// Task AR-4b (ai-readiness-spec.md revision 2.1, §5 item 4, §16; PG5b): the freeze form's switch "Show hours and money back (Assumption)",
// shown only when the audit has a finished owner interview, off unless the reviewer turned it on (the address's ?hours=1).
const SWITCH = "Show hours and money back (Assumption)";
const form = (over: { readiness?: boolean; hours?: boolean } = {}) =>
  renderToStaticMarkup(createElement(FreezeForm, { clientId: 1, auditId: 9, gains: [], show: [], evidencePage: false, blocked: false, readiness: true, hours: false, ...over }));
const box = (html: string) => /<input[^>]*aria-describedby="freeze-hours-hint"[^>]*>/.exec(html)?.[0] ?? "";

test("with a finished interview the switch is there, off by default", () => {
  const html = form();
  expect(html).toContain(SWITCH);
  expect(box(html)).toMatch(/type="checkbox"/);
  expect(box(html)).not.toMatch(/checked/);
  expect(html).toContain("Off, page 2 shows no hours and no money.");
});

test("on only when the reviewer turned it on", () => {
  expect(box(form({ hours: true }))).toMatch(/checked=""/);
});

test("with no finished interview there is no page 2, so no switch", () => {
  const html = form({ readiness: false, hours: true });
  expect(html).not.toContain(SWITCH);
  expect(box(html)).toBe("");
});

// fix round 1 (M2): with a finished interview the evidence page prints after page 2, so its box no longer says "on a second page"
test("the evidence page's box holds with or without page 2", () => {
  for (const readiness of [true, false]) {
    const html = form({ readiness });
    expect(html).toContain("Include the evidence page (the gaps past the first 6, on a page of its own after the report)");
    expect(html).not.toContain("second page");
  }
});
