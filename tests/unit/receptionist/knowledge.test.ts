import { EventEmitter } from "node:events";
import { globSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { DbError } from "@/lib/automation/errors";
import type { PageResult, Reader } from "@/lib/business-audit/reader";
import { createReader } from "@/lib/business-audit/reader";
import { type BusinessFacts, entryProblem, type KnowledgeEntry, keptFacts, keptPage, knowledgeText, loadKnowledge, readPage } from "@/lib/receptionist/knowledge";
import {
  ANSWER_MAX,
  KNOWLEDGE_BUDGET,
  lengthWords,
  NOTE_MAX,
  PAGE_CHARS,
  PAGES_MAX,
  QUESTION_MAX,
  readFailureWords,
  REMOVE_WORDS,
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
  // Ruling EN584 (RXc-4 review C1): the shared money and offer terms never enter the knowledge (an amount is still "amount", checked first)
  it("refuses a discount, a special, an offer, a deal, a percentage, APR, complimentary or financing", () => {
    for (const text of ["Seniors get 10% off every visit.", "0% APR for 18 months.", "We offer senior and military discounts.", "Spring special on duct cleaning.",
      "Ask about this month's offers.", "Great deals all spring.", "Your first inspection is complimentary.", "Financing available through our lending partners.", "Ask about payment plans."])
      expect(entryProblem([text], ""), text).toBe("money");
    expect(entryProblem(["Our $5 deal"], "")).toBe("amount");
    expect(entryProblem(["We offer boiler repair.", "We deal with every brand."], "")).toBeNull();
    expect(entryProblem(["Discount Plumbing has served Tampa since 1990."], "Discount Plumbing")).toBeNull(); // the business's own name, as every check
  });
  // Fix round 2 (Ruling EN588): B1's credit, funding and offer wording never enters the knowledge; B2's everyday sentences do; an amount in
  // words ("ninety bucks", "50 cents") is still refused as an amount
  it("refuses interest, installments, zero down, tax credits, funds, deposits, BOGO, savings, a sale, waive, bonus, gift cards, cashback; keeps everyday offer and special", () => {
    for (const text of ["No interest if paid in full within 12 months.", "Monthly installments are available.", "Zero down on new systems.", "New heat pumps qualify for federal tax credits.",
      "Funds are available for new systems.", "We take deposits on large installs.", "BOGO tune-ups this spring.", "Join our club for big savings.", "Our spring sale is on.",
      "We'll waive the service call.", "Get a bonus filter with every tune-up.", "Get a gift card with every install.", "Ask about cashback on installs.", "Get a great deal with every tune-up."])
      expect(entryProblem([text], ""), text).toBe("money");
    for (const text of ["Our company offers 24/7 emergency service.", "Our team offers same-day service.", "Nothing special is needed before a visit.", "We serve all of Bucks County.",
      "Flushing removes mineral deposits.", "Thanks for your interest!"])
      expect([text, entryProblem([text], "")]).toEqual([text, null]);
    expect(entryProblem(["Knows Heating offers boiler repair and AC tune-ups across Tampa."], "Knows Heating")).toBeNull();
    for (const text of ["It's about ninety bucks.", "It's 50 cents a mile."]) expect(entryProblem([text], ""), text).toBe("amount");
  });
  // Fix round 3 (Ruling EN589): K1 a payment without "$" and the repayment period; K2 a short business name hides no word; K3 "a company that
  // offers"; C372 lease and approval wording
  it("refuses a monthly payment, the repayment period, rent to own and get approved; a short name hides nothing; keeps a company that offers", () => {
    for (const text of ["As low as 99 a month.", "Just 39/mo on new systems.", "Terms up to 120 months.", "Take up to 5 years to repay.", "Little down, low monthly.",
      "Lease to own a new system.", "Easy monthly terms.", "Get approved in minutes."])
      expect(entryProblem([text], ""), text).toBe("money");
    // pre-approved is a claim before it is a money term (claimProblems comes first): refused either way
    for (const text of ["You're pre-approved.", "Ask about pre-approval."]) expect(entryProblem([text], ""), text).toBe("claims");
    expect(entryProblem(["Yes, we offer financing."], "Fin")).toBe("money");
    for (const text of ["We're a family-owned company that offers heating, cooling and plumbing.", "We're a company that offers same-day service.", "We service 2 units a month.",
      "Filters every 3 months.", "We're an approved installer."])
      expect([text, entryProblem([text], "")]).toEqual([text, null]);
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
  // Ruling EN584 (RXc-4 review C1): a page's offers, percentages, APR, discounts and financing are dropped, sentence by sentence
  it("drops each sentence with a money or offer term and keeps the rest", () => {
    const html = page(`<main><h1>Specials</h1><p>Spring special: 15% off duct cleaning through the end of May. Seniors and veterans get 10% off every visit.</p>
      <p>Financing available: 0% APR for 18 months on new systems through our lending partners.</p>
      <p>Your first inspection is complimentary. We offer senior and military discounts. We offer boiler repair.</p><p>We service gas and oil boilers.</p></main>`);
    expect(keptPage(html, "").body).toBe("We offer boiler repair.\nWe service gas and oil boilers.");
  });
  // Fix round 2 (EN588 B2): a services page keeps its everyday offer and special sentences; B1's credit and offer lines are dropped
  it("keeps the business's offers of service and plain special, drops credit, funding and offer lines", () => {
    const html = page(`<main><p>Knows Heating offers boiler repair and AC tune-ups across Tampa. Our company offers 24/7 emergency service.</p>
      <p>No special tools are needed before a visit. We serve all of Bucks County.</p>
      <p>No interest if paid in full within 12 months. Zero down on new systems. Get a gift card with every install.</p></main>`);
    expect(keptPage(html, "Knows Heating").body).toBe(
      "Knows Heating offers boiler repair and AC tune-ups across Tampa. Our company offers 24/7 emergency service.\nNo special tools are needed before a visit. We serve all of Bucks County.");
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

// Fix round 1 (EN537, review I1): the loader checks a page's text as one text, so keptPage checks each sentence against what it keeps so far:
// a match across two sentences (a phone-like run of digits, a number then a money word) never takes a kept page out of the prompt.
describe("keptPage's text passes the loader's check as one text (fix round 1, I1)", () => {
  const html = (body: string, title = "") => `<html><head><title>${title}</title></head><body><main>${body}</main></body></html>`;
  it("the review's three cases: a year after a year, a ZIP code then a year on the next line, a number then a money word", () => {
    const cases: [string, string][] = [
      ["<p>Serving Tampa since 1998. 2024 was our best year yet.</p>", "Serving Tampa since 1998."],
      ["<p>Our office is in Tampa, FL 33602</p><p>2020 winner of Best Plumber in the county.</p>", "Our office is in Tampa, FL 33602"],
      // C600 fix round 2 (EN1002): the shared amount shapes need the figure and the money word together, so "5. Dollars" across two sentences
      // is no amount and both are kept (the check on the whole still passes, below)
      ["<p>We began with 5. Dollars were short then, and we grew.</p>", "We began with 5. Dollars were short then, and we grew."],
    ];
    for (const [body, kept] of cases) {
      const page = keptPage(html(body), "Joe's");
      expect(page.body, body).toBe(kept);
      expect(entryProblem([page.title, null, page.body], "Joe's"), body).toBeNull();
    }
  });
  it("whatever the page, what is kept passes the loader's check whole (600 pages made from awkward pieces)", () => {
    let seed = 20261102;
    const random = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31);
    const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
    const pieces = ["Serving Tampa since 1998.", "2024 was our best year.", "Call us.", "813 555.", "0142 is our line.", "We began with 5.", "Dollars were short.",
      "Bucks County too.", "Open 8 to 5.", "Unit 12.", "345 6789 more.", "Suite 400.", "Est. 1990.", "Cents matter.", "Fifty.", "Grand opening soon.",
      "We guarantee nothing.", "Visit www.", "joes.", "Our team is friendly.", "Tampa, FL 33602", "2020 winner.", "A.", "I.", "Ask about AI.", "Five dollars.",
      "Two.", "Hundred.", "Dollars.", "1.", "2.", "3.", "4.", "5.", "6.", "7."];
    for (let n = 0; n < 600; n++) {
      const paragraphs = Array.from({ length: 1 + Math.floor(random() * 8) }, () =>
        `<p>${Array.from({ length: 1 + Math.floor(random() * 4) }, () => pick(pieces)).join(" ")}</p>`);
      const page = keptPage(html(paragraphs.join(""), pick(["Home", "2024 | Joe's", "Prices $5", ""])), "Joe's");
      expect(entryProblem([page.title, null, page.body], "Joe's"), paragraphs.join("")).toBeNull();
      expect(page.body.length).toBeLessThanOrEqual(PAGE_CHARS);
    }
  });
});

// Fix round 1 (EN537, review I2): a control character on a page never reaches the database's checks (the refresh would fail on every try).
describe("keptPage strips control characters (fix round 1, I2)", () => {
  it("from the title and the text: C0 and C1 controls and DEL become spaces", () => {
    const page = keptPage("<html><head><title>Ser&#1;vices&#127;</title></head><body><main><p>We fix&#8;pipes.</p><p>Fast\u0085service\u009F.</p></main></body></html>", ""); // C1 as raw characters: a reference to 0x80-0x9F reads as Windows-1252
    const control = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;
    expect(page).toEqual({ title: "Ser vices", body: "We fix pipes.\nFast service ." });
    expect(control.test(page.title!) || control.test(page.body)).toBe(false);
  });
});

// Fix round 1 (EN537, review m5): the loader is the only way to the model, so only it, the Knowledge page and the actions read the table.
// Task DS-4: the demo line's Save reads the id of its own "Service area" note, to save it again in place (no text reaches anyone from it).
describe("the table's readers (fix round 1, m5)", () => {
  it("only knowledge.ts, the Knowledge page, the knowledge actions and the demo line's Save name receptionist_knowledge in src", () => {
    const readers = globSync("src/**/*.{ts,tsx}")
      .map((f) => f.replaceAll("\\", "/"))
      .filter((f) => f !== "src/lib/database.types.ts" && /["'`]receptionist_knowledge["'`]/.test(readFileSync(f, "utf8")))
      .sort();
    expect(readers).toEqual([
      "src/app/(app)/clients/[clientId]/settings/receptionist-knowledge/page.tsx",
      "src/lib/actions/demo-prospects.ts",
      "src/lib/actions/receptionist-knowledge.ts",
      "src/lib/receptionist/knowledge.ts",
    ]);
  });
});

// Fix round 1 (EN537, review m7): the business details the screen shows are the ones the loader keeps.
describe("keptFacts (fix round 1, m7)", () => {
  it("drops a service or a calendar whose name the loader would drop, keeps the rest as they are", () => {
    const facts: BusinessFacts = {
      business: "Joe's", timeZone: "UTC", hours: [],
      services: [{ name: "Tune-up $89", duration_min: 30 }, { name: "Repair", duration_min: 45 }],
      calendars: [{ name: "Our bot line", location_kind: "phone" }, { name: "Visits", location_kind: "in_person" }],
    };
    expect(keptFacts(facts)).toEqual({ ...facts, services: [{ name: "Repair", duration_min: 45 }], calendars: [{ name: "Visits", location_kind: "in_person" }] });
    // Ruling EN584 (C1): a name with a money or offer term too
    const offers: BusinessFacts = { ...facts, services: [{ name: "Complimentary consult", duration_min: 30 }, { name: "Repair", duration_min: 45 }], calendars: [{ name: "Spring specials", location_kind: "phone" }] };
    expect(keptFacts(offers)).toEqual({ ...offers, services: [{ name: "Repair", duration_min: 45 }], calendars: [] });
  });
  it("the remove dialog says when it stops being used", () => {
    expect(REMOVE_WORDS).toBe("The receptionist stops using it from its next call; a call already going on keeps it until it ends. This can't be undone.");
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
    // Ruling EN584 (C1): offers and financing saved around the app never reach the model either
    const offers = knowledgeText(FACTS, [faq("Any deals?", "Seniors get 10% off."), { kind: "note", title: null, question: null, body: "Ask about our payment plans." },
      { kind: "page", title: "Specials", question: null, body: "0% APR for 18 months." }, faq("Open Sunday?", "No.")]);
    expect(offers).not.toMatch(/deals|10%|payment plans|APR/);
    expect(offers).toContain("Q: Open Sunday?\nA: No.");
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
