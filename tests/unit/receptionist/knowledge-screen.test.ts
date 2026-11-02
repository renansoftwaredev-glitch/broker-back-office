// Task RXc-1 fix round 1 (EN537, review m3, m7): the Knowledge screen. A button's name holds its visible words (WCAG 2.5.3 Label in Name),
// and the business details the page shows are the ones the loader keeps.
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }), usePathname: () => "/", notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("@/lib/actions/receptionist-knowledge", () => ({
  addKnowledgePage: vi.fn(), readKnowledgePageAgain: vi.fn(), removeKnowledgeEntry: vi.fn(), saveKnowledgeEntry: vi.fn(), setKnowledgeEntry: vi.fn(),
}));
vi.mock("@/lib/data/load", async (actual) => ({
  ...(await actual<typeof import("@/lib/data/load")>()),
  getClient: async () => ({ id: 7, name: "Joe's Heating", timezone: "America/Chicago", pack_key: "hvac", pack_version: 1, agency_id: 1 }),
  getClientPowers: async () => ({ admin: true, money: false, vault: false }),
}));

import KnowledgePage from "@/app/(app)/clients/[clientId]/settings/receptionist-knowledge/page";
import { type KnowledgeRow, KnowledgeSettings } from "@/components/receptionist/knowledge";
import { fake } from "../actions/fake-supabase";

const PAGE: KnowledgeRow = {
  id: 3, kind: "page", title: "About us", question: null, body: "Family owned.", source_url: "https://joes.example/about", refresh: "weekly", status: "active",
  fetched_at: "2026-11-01T15:00:00Z", failure: null, chars: 21,
};
const FAQ: KnowledgeRow = { id: 4, kind: "faq", title: null, question: "Do you serve Brandon?", body: "Yes.", source_url: null, refresh: null, status: "active", fetched_at: null, failure: null, chars: 25 };

beforeEach(() => fake.reset());

test("Read now's accessible name starts with its visible words (2.5.3); Edit's too", () => {
  const html = renderToStaticMarkup(
    createElement(KnowledgeSettings, { clientId: 7, timeZone: "America/Chicago", unavailable: null, entries: [PAGE, FAQ], facts: { hours: [], services: [], calendars: [] } }),
  );
  expect(html).toContain('aria-label="Read now: About us"');
  expect(html).toContain('aria-label="Edit Do you serve Brandon?"');
  // every button named apart from its words holds them
  for (const [, label, words] of html.matchAll(/<button[^>]*aria-label="([^"]*)"[^>]*>([^<]*)<\/button>/g)) {
    if (words!.trim()) expect(label, words).toContain(words!.trim());
  }
});

test("the business details shown are the ones the loader keeps: a service or a calendar named with a price or bot is left out", async () => {
  fake.ok("receptionist_knowledge.select", [{ ...PAGE }]);
  fake.ok("client_business_hours.select", []);
  fake.ok("services.select", [{ name: "Tune-up $89", duration_min: 30 }, { name: "Repair", duration_min: 45 }]);
  fake.ok("calendars.select", [{ name: "Our bot line", location_kind: "phone" }, { name: "Visits", location_kind: "in_person" }]);
  fake.ok("packs.select", { definition: {} });
  const element = (await KnowledgePage({ params: Promise.resolve({ clientId: "7" }) } as never)) as ReactElement<{ facts: unknown; unavailable: unknown }>;
  expect(element.props.unavailable).toBeNull();
  expect(element.props.facts).toEqual({ hours: [], services: [{ name: "Repair", duration_min: 45 }], calendars: [{ name: "Visits", location_kind: "in_person" }] });
});
