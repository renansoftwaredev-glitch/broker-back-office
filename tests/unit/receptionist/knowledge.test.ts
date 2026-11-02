import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { DbError } from "@/lib/automation/errors";
import type { PageResult, Reader } from "@/lib/business-audit/reader";
import { createReader } from "@/lib/business-audit/reader";
import { type BusinessFacts, entryProblem, type KnowledgeEntry, keptPage, knowledgeText, loadKnowledge, readPage } from "@/lib/receptionist/knowledge";
import {
  ANSWER_MAX,
  KNOWLEDGE_BUDGET,
  lengthWords,
  NOTE_MAX,
  PAGE_CHARS,
  PAGES_MAX,
  QUESTION_MAX,
  readFailureWords,
  TITLE_MAX,
  visitWords,
} from "@/lib/receptionist/knowledge-words";
import type { ScopedDb } from "@/lib/sync/scoped-db";

// Task RXc-1 (spec rx-receptionist-spec.md §8.2, §8.6; EN514 Q2): the knowledge base's checks, the page reader's keep, the text the brain
// reads and its loader.

const MIGRATION = readFileSync("supabase/migrations/20261102150845_receptionist_knowledge.sql", "utf8");

describe("the limits", () => {
  it("are the database's: the budget, a page, 20 pages, an answer, a note, a question, a title", () => {
    expect([KNOWLEDGE_BUDGET, PAGE_CHARS, PAGES_MAX, ANSWER_MAX, NOTE_MAX, QUESTION_MAX, TITLE_MAX]).toEqual([60_000, 3_000, 20, 600, 2_000, 300, 120]);
    expect(MIGRATION).toContain("coalesce(p_chars, 0) <= 60000");
    expect(MIGRATION).toContain("char_length(body) between 1 and 3000");
    expect(MIGRATION).toContain("k.kind = 'page') >= 20");
    expect(MIGRATION).toContain("char_length(body) <= 600");
    expect(MIGRATION).toContain("char_length(body) <= 2000");
    expect(MIGRATION).toContain("char_length(question) between 1 and 300");
    expect(MIGRATION).toContain("char_length(title) between 1 and 120");
  });
});

describe("entryProblem: the checks every stored fact passes (RC009)", () => {
  it("refuses a price or an amount, in digits or words", () => {
    for (const text of ["A tune-up is $89.", "It costs 89 dollars.", "About fifty bucks.", "Ninety-nine cents a mile."]) expect(entryProblem([text], ""), text).toBe("amount");
  });
  it("refuses a link, an email address or a phone number", () => {
    for (const text of ["See joesplumbing.com/prices.", "Go to https://joes.example now.", "Write to joe@joes.example.", "Call 813-555-0142."]) {
      expect(entryProblem([text], ""), text).toBe("link");
    }
  });
  it("refuses a promise, a tool or AI word, a vendor, a speech vendor, bot", () => {
    expect(entryProblem(["We guarantee same-day service."], "")).toBe("claims");
    expect(entryProblem(["Our AI books you."], "")).toBe("claims");
    expect(entryProblem(["We book through ServiceTitan."], "")).toBe("vendor");
    expect(entryProblem(["Calls run on Twilio."], "")).toBe("vendor");
    expect(entryProblem(["Our bot answers."], "")).toBe("bot");
  });
  it("checks every text given, and passes plain facts", () => {
    expect(entryProblem(["Do you serve Brandon?", "Yes, all of Hillsborough County."], "")).toBeNull();
    expect(entryProblem([null, "Fine.", undefined, "Pay $10 at the door."], "")).toBe("amount");
    expect(entryProblem(["A free estimate takes an hour.", "We open at 8:00 AM."], "")).toBeNull();
  });
  it("leaves the business's own name alone", () => {
    expect(entryProblem(["AI Plumbing has served Tampa since 1990."], "AI Plumbing")).toBeNull();
    expect(entryProblem(["AI Plumbing has served Tampa since 1990."], "")).toBe("claims");
  });
});

describe("keptPage: what is kept of a page", () => {
  const page = (body: string, head = "<title>Services | Joe's Plumbing</title>") => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;

  it("reads <main> when there is one: never the menus, header, footer, side panels, forms, scripts or hidden parts", () => {
    const html = page(`<header>Call now</header><nav><a href="/">Home</a> About</nav><div>Spring sale banner.</div><main><h1>Drain cleaning</h1><p>We clear drains the same day.</p>
      <aside>Coupons inside</aside><form><label>Name</label><button>Send</button></form><script>var x = 1;</script><div hidden>Secret</div>
      <p aria-hidden="true">Decor</p></main><footer>Copyright Joe</footer>`);
    expect(keptPage(html, "Joe's Plumbing")).toEqual({ title: "Services | Joe's Plumbing", body: "Drain cleaning\nWe clear drains the same day." });
  });
  it("reads the body without <main>, still without menus and footer", () => {
    expect(keptPage(page("<nav>Home</nav><div><p>Water heaters.</p><ul><li>Tank</li><li>Tankless</li></ul></div><footer>Bye</footer>"), "").body).toBe("Water heaters.\nTank\nTankless");
  });
  it("drops each sentence that fails a check and keeps the rest of its line", () => {
    const html = page("<main><p>We serve Tampa. A tune-up is $89. Call 813-555-0142 today. Visit joes.example. We guarantee it. We open at 8:00 AM.</p></main>");
    expect(keptPage(html, "").body).toBe("We serve Tampa. We open at 8:00 AM.");
  });
  it("keeps a line seen already once", () => {
    expect(keptPage(page("<main><p>Same line.</p><p>Same line.</p><p>Other line.</p></main>"), "").body).toBe("Same line.\nOther line.");
  });
  it("keeps at most 3,000 characters: a sentence that does not fit is skipped and a shorter one after it kept", () => {
    const long = `${"a".repeat(2_000)}.`;
    const html = page(`<main><p>${long}</p><p>${"b".repeat(1_500)}.</p><p>Short one.</p><p>${"c".repeat(990)}.</p></main>`);
    const { body } = keptPage(html, "");
    expect(body).toBe(`${long}\nShort one.`);
    expect(body.length).toBeLessThanOrEqual(PAGE_CHARS);
    const exact = keptPage(page(`<main><p>${"a".repeat(1_499)}.</p><p>${"b".repeat(1_498)}.</p></main>`), "").body;
    expect(exact.length).toBe(PAGE_CHARS); // 1,500 + the line break + 1,499
    expect(keptPage(page(`<main><p>${"a".repeat(1_499)}.</p><p>${"b".repeat(1_499)}.</p></main>`), "").body).toBe(`${"a".repeat(1_499)}.`); // one more: no
  });
  it("a title is cut at a word to 120 characters; a title that fails a check is none", () => {
    const words = Array.from({ length: 30 }, (_, i) => `word${i}`).join(" ");
    const title = keptPage(page("<main><p>Text.</p></main>", `<title>${words}</title>`), "").title!;
    expect(title.length).toBeLessThanOrEqual(TITLE_MAX);
    expect(words.startsWith(title) && words[title.length] === " ").toBe(true);
    expect(keptPage(page("<main><p>Text.</p></main>", "<title>Best prices from $49</title>"), "").title).toBeNull();
    expect(keptPage(page("<main><p>Text.</p></main>", ""), "").title).toBeNull();
  });
});

describe("readPage: one page through the audit's reader", () => {
  const result = (over: Partial<PageResult>): PageResult => ({
    url: "https://joes.example/a", final_url: "https://joes.example/a", status: 200, fetched_at: "2026-11-02T15:00:00.000Z", html: null, sha256: null, hsts: false, code: null, ...over,
  });
  const reader = (answer: PageResult) => ({ robots: vi.fn(), page: vi.fn(async () => answer) }) as unknown as Reader & { page: ReturnType<typeof vi.fn> };

  it("keeps the page read at the address it ended on, and hands the reader the deadline", async () => {
    const r = reader(result({ final_url: "https://www.joes.example/a/", html: "<main><p>We fix pipes.</p></main>" }));
    expect(await readPage(r, "https://joes.example/a", "Joe's", 123)).toEqual({ ok: true, url: "https://www.joes.example/a/", title: null, body: "We fix pipes." });
    expect(r.page).toHaveBeenCalledWith("https://joes.example/a", 123);
  });
  it("a refusal is the reader's code; an answer with no page is its HTTP status; nothing usable is KNOWLEDGE_EMPTY", async () => {
    expect(await readPage(reader(result({ code: "ROBOTS_DISALLOWED", status: 0 })), "u", "", 1)).toEqual({ ok: false, code: "ROBOTS_DISALLOWED" });
    expect(await readPage(reader(result({ status: 404 })), "u", "", 1)).toEqual({ ok: false, code: "READER_HTTP_404" });
    expect(await readPage(reader(result({ html: "<main><p>Only $99.</p></main>" })), "u", "", 1)).toEqual({ ok: false, code: "KNOWLEDGE_EMPTY" });
  });
  it("a page cut at 2 MB is read for what came", async () => {
    expect(await readPage(reader(result({ code: "READER_TOO_LARGE", html: "<main><p>Part.</p></main>" })), "u", "", 1)).toMatchObject({ ok: true, body: "Part." });
  });
  it("the outbound guards hold: a private address is refused before connecting, a platform before any request", async () => {
    // as reader.test.ts: the fake request asks the guard's lookup for the address it would connect to, and answers only if it is allowed
    const answered = vi.fn();
    const request = vi.fn((options: { hostname: string; lookup: (h: string, o: unknown, cb: (e: Error | null) => void) => void }) => {
      const req = Object.assign(new EventEmitter(), {
        destroy() {},
        end: () => process.nextTick(() => {
          req.emit("socket", new EventEmitter());
          options.lookup(options.hostname, { all: true }, (error) => (error ? req.emit("error", error) : answered()));
        }),
      });
      return req;
    });
    const lookup = vi.fn((_h: string, _o: unknown, cb: (e: null, a: { address: string; family: number }[]) => void) => void process.nextTick(() => cb(null, [{ address: "10.0.0.7", family: 4 }])));
    const guarded = createReader({ lookup: lookup as never, request: request as never, httpRequest: request as never, sleep: async () => {} });
    expect(await readPage(guarded, "https://joes.example/", "", Date.now() + 10_000)).toEqual({ ok: false, code: "READER_ADDRESS_REFUSED" });
    expect(answered).not.toHaveBeenCalled();
    request.mockClear();
    expect(await readPage(guarded, "https://www.facebook.com/joes", "", Date.now() + 10_000)).toEqual({ ok: false, code: "READER_PLATFORM_REFUSED" });
    expect(request).not.toHaveBeenCalled();
  });
});

describe("the words", () => {
  it("a length, a way to book, why a page could not be read", () => {
    expect([45, 60, 90, 120, 61].map(lengthWords)).toEqual(["45 minutes", "1 hour", "1 hour 30 minutes", "2 hours", "1 hour 1 minute"]);
    expect(["in_person", "phone", "video", "customer_address", "other"].map(visitWords)).toEqual(["in person", "by phone", "by video", "at the customer's address", "in person"]);
    expect(readFailureWords("READER_HTTP_404")).toBe("The page wasn't found.");
    expect(readFailureWords("READER_HTTP_503")).toBe("The site answered with an error (503).");
    expect(readFailureWords("ROBOTS_DISALLOWED")).toBe("The site's robots.txt file asks readers to stay off this page.");
    expect(readFailureWords("SOMETHING_NEW")).toBe("The page couldn't be read.");
  });
});

const FACTS: BusinessFacts = {
  business: "Joe's Plumbing",
  timeZone: "America/Chicago",
  hours: [{ weekday: 1, opens: "08:00:00", closes: "17:00:00" }],
  services: [{ name: "Drain cleaning", duration_min: 60 }, { name: "Water heater install", duration_min: 180 }],
  calendars: [{ name: "Service calls", location_kind: "customer_address" }],
};
const faq = (question: string, body: string): KnowledgeEntry => ({ kind: "faq", title: null, question, body });

describe("knowledgeText: what the brain reads", () => {
  it("the facts first (hours, services by name and length, ways to book), then questions and answers, notes and pages", () => {
    const text = knowledgeText(FACTS, [
      faq("Do you serve Brandon?", "Yes."),
      { kind: "note", title: "Parking", question: null, body: "Park behind the shop." },
      { kind: "note", title: null, question: null, body: "Bring the model number." },
      { kind: "page", title: "About us", question: null, body: "Family owned.\nSince 1990." },
      { kind: "page", title: null, question: null, body: "Drains." },
    ]);
    expect(text).toBe([
      "Business facts:",
      "- Hours (America/Chicago): Monday 8:00 AM to 5:00 PM; Tuesday closed; Wednesday closed; Thursday closed; Friday closed; Saturday closed; Sunday closed.",
      "- Services and how long each takes: Drain cleaning (1 hour); Water heater install (3 hours).",
      "- Ways to book: Service calls (at the customer's address).",
      "",
      "Questions and answers:",
      "Q: Do you serve Brandon?",
      "A: Yes.",
      "",
      "Notes:",
      "- Parking: Park behind the shop.",
      "- Bring the model number.",
      "",
      "From the business's website:",
      'Page "About us":',
      "Family owned.\nSince 1990.",
      "Page:",
      "Drains.",
    ].join("\n"));
  });
  it("no hours set says so; no services or calendars, no line", () => {
    expect(knowledgeText({ ...FACTS, hours: [], services: [], calendars: [] }, [])).toBe("Business facts:\n- Hours (America/Chicago): none are set.");
  });
  it("checks every entry again: one saved around the app with a price, link or promise never reaches the model, nor a service named so", () => {
    const text = knowledgeText({ ...FACTS, services: [{ name: "Tune-up $89", duration_min: 30 }, { name: "Repair", duration_min: 45 }] }, [
      faq("How much?", "It is $89."),
      faq("Website?", "Go to joes.example."),
      { kind: "note", title: "We guarantee it", question: null, body: "Fine text." },
      faq("Open Sunday?", "No."),
    ]);
    expect(text).not.toMatch(/\$|joes\.example|guarantee/);
    expect(text).toContain("Repair (45 minutes)");
    expect(text).toContain("Q: Open Sunday?\nA: No.");
  });
  it("keeps at most 60,000 characters of entries, in order, whatever was stored", () => {
    const note = (n: number): KnowledgeEntry => ({ kind: "note", title: null, question: null, body: `${String(n).padStart(2, "0")}${"x".repeat(1_998)}` });
    const text = knowledgeText(FACTS, Array.from({ length: 31 }, (_, i) => note(i)));
    expect(text).toContain(`- 29${"x".repeat(1_998)}`); // 30 notes of 2,000: 60,000
    expect(text).not.toContain(`- 30${"x".repeat(1_998)}`);
    const exact = knowledgeText(FACTS, [{ kind: "note", title: "T", question: null, body: "y".repeat(KNOWLEDGE_BUDGET - 1) }]);
    expect(exact).toContain("- T: y");
    expect(knowledgeText(FACTS, [{ kind: "note", title: "T", question: null, body: "y".repeat(KNOWLEDGE_BUDGET) }])).not.toContain("- T:");
  });
});

describe("loadKnowledge: the seam the brain reads, through the client's scopedDb", () => {
  type Query = { table: string; columns: string; filters: unknown[][] };
  const fakeDb = (data: Record<string, unknown[]>, error?: { table: string; code: string }) => {
    const queries: Query[] = [];
    const db = {
      select: (table: string, columns: string) => {
        const query: Query = { table, columns, filters: [] };
        queries.push(query);
        const chain: Record<string, unknown> = {
          then: (resolve: (r: unknown) => unknown) => resolve(error?.table === table ? { data: null, error: { code: error.code } } : { data: data[table] ?? [], error: null }),
        };
        for (const method of ["eq", "order"]) chain[method] = (...args: unknown[]) => (query.filters.push([method, ...args]), chain);
        return chain;
      },
    };
    return { db: db as unknown as ScopedDb, queries };
  };

  it("reads the hours, the active services and calendars, and the entries that are on, ordered questions, notes, pages", async () => {
    const { db, queries } = fakeDb({
      client_business_hours: FACTS.hours,
      services: FACTS.services,
      calendars: FACTS.calendars,
      receptionist_knowledge: [
        { id: 1, kind: "page", title: "About", question: null, body: "Family owned." },
        { id: 2, kind: "note", title: null, question: null, body: "Bring the model number." },
        { id: 3, kind: "faq", title: null, question: "Brandon?", body: "Yes." },
      ],
    });
    const text = await loadKnowledge(db, { business: "Joe's Plumbing", timeZone: "America/Chicago" });
    expect(text.indexOf("Q: Brandon?")).toBeLessThan(text.indexOf("- Bring the model number."));
    expect(text.indexOf("- Bring the model number.")).toBeLessThan(text.indexOf('Page "About":'));
    expect(text).toContain("Drain cleaning (1 hour)");
    expect(queries.find((q) => q.table === "receptionist_knowledge")!.filters).toContainEqual(["eq", "status", "active"]);
    expect(queries.find((q) => q.table === "services")!.filters).toContainEqual(["eq", "active", true]);
    expect(queries.find((q) => q.table === "calendars")!.filters).toContainEqual(["eq", "active", true]);
    expect(queries.find((q) => q.table === "services")!.columns).not.toMatch(/price|deposit/); // never a price (EN514 Q2)
  });
  it("past the budget, questions are kept first, then notes, then pages, whatever order they were saved in", async () => {
    const pages = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, kind: "page", title: null, question: null, body: `${String(i).padStart(2, "0")}${"p".repeat(2_998)}` }));
    const { db } = fakeDb({ receptionist_knowledge: [...pages, { id: 30, kind: "faq", title: null, question: "Brandon?", body: "Yes." }] });
    const text = await loadKnowledge(db, { business: "B", timeZone: "UTC" });
    expect(text).toContain("Q: Brandon?\nA: Yes."); // 60,000 of pages would leave no room if they came first
    expect(text).not.toContain(`19${"p".repeat(2_998)}`);
  });
  it("a failed read throws with its code", async () => {
    const { db } = fakeDb({}, { table: "receptionist_knowledge", code: "57014" });
    await expect(loadKnowledge(db, { business: "B", timeZone: "UTC" })).rejects.toThrow(new DbError("read the receptionist's knowledge", "57014"));
  });
});
