import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

// Broker P0 final review, Important 6: the health check's problems had their only screen on Agency HQ, which the broker product removed.
// They show on Alerts now, for owners, each with what to do and, for the ones only a person closes, Mark done.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/actions/alerts", () => ({ markHealthProblemDone: vi.fn() }));
const { SystemHealth } = await import("@/components/system-health");

const PROBLEM = { id: 4, key: "payment_unrecorded", words: "A payment notification could not be recorded.", todo: "Check the payment in Stripe.", opened_at: "2026-12-01T10:00:00Z", seen_at: "2026-12-03T10:00:00Z" };

it("shows each problem with what to do, and Mark done for one a person closes", () => {
  const html = renderToStaticMarkup(createElement(SystemHealth, { problems: [PROBLEM], errors: [], notApp: 0 }));
  expect(html).toContain("A payment notification could not be recorded.");
  expect(html).toContain("Check the payment in Stripe.");
  expect(html).toContain("Mark done");
  expect(html).not.toMatch(/Agency HQ|Trifecta/);
});

it("the Alerts page shows it to owners only", () => {
  const page = readFileSync("src/app/(app)/alerts/page.tsx", "utf8");
  expect(page).toContain("<SystemHealth");
  expect(page).toMatch(/role === "owner"/);
  expect(page).toContain("loadHealth()");
});
