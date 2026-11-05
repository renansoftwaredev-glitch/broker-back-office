// Task RXc-1 fix round 1 (EN537, review m3, m7): the Knowledge screen. A button's name holds its visible words (WCAG 2.5.3 Label in Name),
// and the business details the page shows are the ones the loader keeps.
import { readFileSync } from "node:fs";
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
  answerKnowledgeGap: vi.fn(), dismissKnowledgeGap: vi.fn(),
}));
vi.mock("@/lib/data/load", async (actual) => ({
  ...(await actual<typeof import("@/lib/data/load")>()),
  getClient: async () => ({ id: 7, name: "Joe's Heating", timezone: "America/Chicago", pack_key: "hvac", pack_version: 1, agency_id: 1 }),
  getClientPowers: async () => ({ admin: true, money: false, vault: false }),
}));

import KnowledgePage from "@/app/(app)/clients/[clientId]/settings/receptionist-knowledge/page";
import { type GapRow, type KnowledgeRow, KnowledgeSettings } from "@/components/receptionist/knowledge";
import { dismissWords, GAP_TASK_KEY, gapTaskLink } from "@/lib/receptionist/knowledge-words";
import { fake } from "../actions/fake-supabase";

const PAGE: KnowledgeRow = {
  id: 3, kind: "page", title: "About us", question: null, body: "Family owned.", source_url: "https://joes.example/about", refresh: "weekly", status: "active",
  fetched_at: "2026-11-01T15:00:00Z", failure: null, chars: 21,
};
const FAQ: KnowledgeRow = { id: 4, kind: "faq", title: null, question: "Do you serve Brandon?", body: "Yes.", source_url: null, refresh: null, status: "active", fetched_at: null, failure: null, chars: 25 };

const GAPS: GapRow[] = [
  { id: 1, question: "Do you clean gutters?", source: "voice", times_asked: 3, last_at: "2026-11-02T15:00:00Z" },
  { id: 2, question: "Do you do roofs?", source: "autopilot", times_asked: 1, last_at: "2026-11-01T15:00:00Z" },
  { id: 3, question: "Do you serve zip [number]?", source: "chat", times_asked: 2, last_at: "2026-10-30T15:00:00Z" },
];

beforeEach(() => fake.reset());

test("Read now's accessible name starts with its visible words (2.5.3); Edit's too", () => {
  const html = renderToStaticMarkup(
    createElement(KnowledgeSettings, { clientId: 7, timeZone: "America/Chicago", unavailable: null, entries: [PAGE, FAQ], gaps: GAPS, moreGaps: false, facts: { hours: [], services: [], calendars: [] } }),
  );
  expect(html).toContain('aria-label="Read now: About us"');
  expect(html).toContain('aria-label="Edit Do you serve Brandon?"');
  expect(html).toContain('aria-label="Add this answer: Do you clean gutters?"');
  expect(html).toContain('aria-label="Dismiss: Do you clean gutters?"');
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

// Task RXc-2 (spec §8.6, §17): the gaps on the Knowledge screen, most asked first, each with how often and where it was last asked (words and
// a shape), Add this answer and Dismiss; none: an empty state. The page reads the open ones, at most 50, and says when there are more.
const render = (gaps: GapRow[], moreGaps = false) =>
  renderToStaticMarkup(
    createElement(KnowledgeSettings, { clientId: 7, timeZone: "America/Chicago", unavailable: null, entries: [], gaps, moreGaps, facts: { hours: [], services: [], calendars: [] } }),
  );

test("the gaps list: the question, how often and where it was last asked, Add this answer and Dismiss", () => {
  const html = render(GAPS);
  expect(html).toContain("Questions it couldn&#x27;t answer");
  for (const words of ["Asked 3 times", "Asked once", "Asked 2 times", "Last on a call, Nov 2", "Last by text, Nov 1", "Last in chat, Oct 30", "Do you serve zip [number]?"])
    expect(html, words).toContain(words);
  expect(html.indexOf("Do you clean gutters?")).toBeLessThan(html.indexOf("Do you do roofs?")); // the page's order is kept
  expect(html).not.toContain("The 50 asked most");
  expect(render(GAPS, true)).toContain("The 50 asked most are shown.");
});

// Fix round 1 (EN542 m6): what Dismiss says is true: a dismissed question's row goes when the call or text it was last asked in is deleted
// (an erase, a purge, the contact deleted), and the next ask opens it again
test("Dismiss says when a dismissed question can come back, in plain words", () => {
  expect(dismissWords("Do you do roofs?")).toBe('"Do you do roofs?" leaves this list until it is asked again after the call or text it was last asked in is deleted.');
  expect(dismissWords("Q?")).not.toMatch(/for good|\bAI\b|bot|Claude|Twilio/i);
});

// Fix round 1 (EN542 decision 1, spec §8.6, §15.1): a new gap makes the client's one open task, words-free, which opens the gaps on the
// Knowledge page from My tasks (its engine key, as receptionist_gap_add writes it)
test("the gaps' task opens the questions it couldn't answer on the Knowledge page", () => {
  expect(gapTaskLink(GAP_TASK_KEY, 7)).toBe("/clients/7/settings/receptionist-knowledge#knowledge-gaps");
  for (const key of [null, "receptionist_gaps:4", "outreach_wait:3", "Receptionist_gaps"]) expect(gapTaskLink(key, 7), String(key)).toBeNull();
  expect(readFileSync("supabase/migrations/20261103010415_receptionist_gaps.sql", "utf8")).toContain(`'${GAP_TASK_KEY}'`);
  expect(render(GAPS)).toContain('id="knowledge-gaps"');
});

// Ruling EN584 (RXc-4 review M2): the screen says the knowledge answers texts as well as calls, in plain words
test("the Knowledge screen says it is used on calls and in automatic texts, and never for a price or an offer", () => {
  const html = render(GAPS);
  // fix round 2 (Ruling EN588 R4): the conversation itself too
  expect(html).toContain("The receptionist (on calls) and Auto-pilot (in texts) answer only from what is here, your business details and the conversation itself.");
  expect(html).toContain("They never say a price, a discount or an offer.");
  expect(html).toContain("Add an answer and it is used from the next call or text.");
  expect(html).not.toMatch(/\bAI\b|Claude|Twilio|callers only/);
});

test("no open gaps: an empty state", () => {
  const html = render([]);
  expect(html).toContain("No questions waiting");
  expect(html).toContain("When the receptionist or Auto-pilot can&#x27;t answer a question, it shows here."); // fix round 2 (EN588 R4)
  expect(html).not.toContain("Add this answer");
});

test("the page reads the open gaps, most asked first, then the newest, at most 50, and says when there are more", async () => {
  fake.ok("receptionist_knowledge.select", []);
  fake.ok("client_business_hours.select", []);
  fake.ok("services.select", []);
  fake.ok("calendars.select", []);
  fake.ok("packs.select", { definition: {} });
  const many = Array.from({ length: 51 }, (_, i) => ({ ...GAPS[0]!, id: i + 1 }));
  fake.ok("receptionist_gaps.select", many);
  const element = (await KnowledgePage({ params: Promise.resolve({ clientId: "7" }) } as never)) as ReactElement<{ gaps: GapRow[]; moreGaps: boolean }>;
  expect(element.props.gaps).toHaveLength(50);
  expect(element.props.moreGaps).toBe(true);
  expect(fake.one("receptionist_gaps.select").filters).toEqual([
    ["eq", "client_id", 7], ["eq", "status", "open"], ["order", "times_asked", { ascending: false }], ["order", "last_at", { ascending: false }], ["order", "id"], ["limit", 51],
  ]);
  fake.ok("receptionist_gaps.select", GAPS);
  const fewer = (await KnowledgePage({ params: Promise.resolve({ clientId: "7" }) } as never)) as ReactElement<{ gaps: GapRow[]; moreGaps: boolean }>;
  expect([fewer.props.gaps.length, fewer.props.moreGaps]).toEqual([3, false]);
});
