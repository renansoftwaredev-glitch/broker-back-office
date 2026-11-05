// Task RXc-1 (spec rx-receptionist-spec.md §8.6, §15.2 to §15.4): the knowledge base's actions. The member's own session, zod first, the
// word checks field by field before the database (RC009), a page read only after the role check and the site checks, database codes in words.
import { beforeEach, expect, test, vi } from "vitest";
import type { PageResult } from "@/lib/business-audit/reader";

const site = vi.hoisted(() => ({ page: vi.fn(), options: [] as unknown[] }));
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));
vi.mock("@/lib/business-audit/services", () => ({ siteReader: (options: unknown) => (site.options.push(options), { robots: vi.fn(), page: site.page }) }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import {
  addKnowledgePage,
  answerKnowledgeGap,
  dismissKnowledgeGap,
  readKnowledgePageAgain,
  removeKnowledgeEntry,
  saveKnowledgeEntry,
  setKnowledgeEntry,
} from "@/lib/actions/receptionist-knowledge";
import { failure, fake } from "./fake-supabase";

const answer = (over: Partial<PageResult>): PageResult => ({
  url: "", final_url: "https://joes.example/services", status: 200, fetched_at: "", html: null, sha256: null, hsts: false, code: null, ...over,
});
const SERVICES = "<title>Services</title><main><p>Drains cleared the same day. Only $99. Call 813-555-0142.</p></main>";

beforeEach(() => {
  fake.reset();
  fake.user = { id: "11111111-1111-1111-1111-111111111111" };
  fake.ok("clients.select", { name: "Joe's Plumbing", agency_id: 1 });
  fake.ok("agency_members.select", { role: "owner" });
  fake.ok("receptionist_knowledge.select", []);
  site.page.mockReset().mockResolvedValue(answer({ html: SERVICES }));
  site.options.length = 0;
  fake.ok("business_audit_optouts.select", []);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const entry = { clientId: 7, kind: "faq" as const, question: "Do you serve Brandon?", body: "Yes, all of Hillsborough County.", on: true };

test("saves a question and answer: trimmed, on or off as chosen, no page parts; a new one has no id", async () => {
  fake.ok("rpc.receptionist_knowledge_save", 31);
  expect(await saveKnowledgeEntry({ ...entry, question: "  Do you serve Brandon? ", body: " Yes,\r\nall of it. ", on: false })).toEqual({ ok: true, data: { id: 31 } });
  expect(fake.one("rpc.receptionist_knowledge_save").payload).toEqual({
    p_client_id: 7, p_id: null, p_kind: "faq", p_title: null, p_question: "Do you serve Brandon?", p_body: "Yes,\nall of it.", p_source_url: null, p_refresh: null, p_on: false,
  });
});

test("saves a note with its title, or none; changes one by its id", async () => {
  fake.ok("rpc.receptionist_knowledge_save", 32);
  await saveKnowledgeEntry({ clientId: 7, id: 32, kind: "note", title: " Parking ", body: "Park behind the shop.", on: true });
  await saveKnowledgeEntry({ clientId: 7, kind: "note", title: "  ", body: "Bring the model number.", on: true });
  expect(fake.all("rpc.receptionist_knowledge_save").map((c) => (c.payload as { p_id: number | null; p_title: string | null; p_question: string | null })))
    .toEqual([expect.objectContaining({ p_id: 32, p_title: "Parking", p_question: null }), expect.objectContaining({ p_id: null, p_title: null, p_question: null })]);
});

test("refuses, field by field and before the database, a price, a link, a promise, a tool or AI word, a vendor, bot (RC009)", async () => {
  const refused = async (over: object) => (await saveKnowledgeEntry({ ...entry, ...over } as never)) as { ok: boolean; fieldErrors?: Record<string, string> };
  expect((await refused({ body: "A visit is $89." })).fieldErrors).toEqual({ body: "Answers can't hold prices or amounts of money." });
  expect((await refused({ body: "About fifty dollars." })).fieldErrors).toEqual({ body: "Answers can't hold prices or amounts of money." });
  expect((await refused({ question: "Is joes.example yours?" })).fieldErrors).toEqual({ question: "Answers can't hold links, email addresses or phone numbers." });
  expect((await refused({ body: "Call 813-555-0142." })).fieldErrors).toEqual({ body: "Answers can't hold links, email addresses or phone numbers." });
  expect((await refused({ body: "We guarantee it." })).fieldErrors).toEqual({ body: '"guarantee" promises a result. Remove it.' });
  expect((await refused({ body: "Our AI answers." })).fieldErrors).toEqual({ body: '"AI" names a tool. Client copy names only the business.' });
  expect((await refused({ body: "We use Jobber." })).fieldErrors).toEqual({ body: "Answers can't name other companies' software." });
  expect((await refused({ body: "A bot replies." })).fieldErrors).toEqual({ body: 'Answers can\'t say "bot" or "robot".' });
  expect((await refused({ kind: "note", question: undefined, title: "Our $5 deal", body: "Fine." })).fieldErrors).toEqual({ title: "Answers can't hold prices or amounts of money." });
  // Ruling EN584 (RXc-4 review C1): a discount, a special, an offer, a percentage or financing, on a question and on a note
  const money = "Answers can't hold discounts, specials, offers, percentages or financing.";
  expect((await refused({ body: "Seniors get 10% off every visit." })).fieldErrors).toEqual({ body: money });
  expect((await refused({ question: "Do you have any specials?" })).fieldErrors).toEqual({ question: money });
  expect((await refused({ kind: "note", question: undefined, title: "Financing", body: "Ask about our payment plans." })).fieldErrors).toEqual({ title: money, body: money });
  // Fix round 2 (Ruling EN588 B1)
  expect((await refused({ body: "We take deposits on large installs." })).fieldErrors).toEqual({ body: money });
  expect(fake.calls.map((c) => c.key)).not.toContain("rpc.receptionist_knowledge_save");
});

// Fix round 2 (Ruling EN588 B2): an everyday offer of service, plain "special" and Bucks County save
test("saves an answer that offers a service, says special plainly or names Bucks County", async () => {
  fake.ok("rpc.receptionist_knowledge_save", 33);
  for (const body of ["Our team offers same-day service.", "Nothing special is needed before a visit.", "Yes, we serve all of Bucks County.",
    "We're a company that offers same-day service."]) // fix round 3 (EN589 K3)
    expect([body, await saveKnowledgeEntry({ ...entry, body })]).toEqual([body, { ok: true, data: { id: 33 } }]);
});

test("the business's own name is not checked", async () => {
  fake.ok("clients.select", { name: "AI Plumbing", agency_id: 1 });
  fake.ok("rpc.receptionist_knowledge_save", 5);
  expect(await saveKnowledgeEntry({ ...entry, body: "AI Plumbing serves Brandon." })).toEqual({ ok: true, data: { id: 5 } });
});

test("refuses an empty or long question or answer, a second line in a question and control characters", async () => {
  const errors = async (over: object) => ((await saveKnowledgeEntry({ ...entry, ...over } as never)) as { fieldErrors?: Record<string, string> }).fieldErrors;
  expect(await errors({ question: " " })).toEqual({ question: "Write the question" });
  expect(await errors({ body: "" })).toEqual({ body: "Write the answer" });
  expect(await errors({ body: "a".repeat(601) })).toEqual({ body: "Use 600 characters or fewer" });
  expect(await errors({ question: "q".repeat(301) })).toEqual({ question: "Use 300 characters or fewer" });
  expect(await errors({ question: "Two\nlines?" })).toEqual({ question: "Use one line of text" });
  expect(await errors({ body: "Bell\u0007" })).toEqual({ body: "Use plain text" });
  expect(await errors({ kind: "note", question: undefined, body: "n".repeat(2_001) })).toEqual({ body: "Use 2000 characters or fewer" });
  expect(await saveKnowledgeEntry({ ...entry, kind: "note", question: undefined, body: "n".repeat(2_000) })).toMatchObject({ ok: true });
});

test("the database's refusals come back in words", async () => {
  for (const code of ["RC001", "RC010", "RC014", "42501"]) {
    fake.fail("rpc.receptionist_knowledge_save", failure(code));
    const result = await saveKnowledgeEntry(entry);
    expect(result).toEqual({ ok: false, error: code === "42501" ? "You do not have access to this client. Sign in again with MFA and retry." : CODE_MESSAGES[code] });
  }
  fake.fail("rpc.receptionist_knowledge_save", failure("P0002"));
  expect(await saveKnowledgeEntry(entry)).toEqual({ ok: false, error: "That entry is no longer there. Reload the page." });
});

// ---------------------------------------------------------------- pages

test("adds a page: read after the role and site checks, its kept sentences saved at the address it was read", async () => {
  fake.ok("rpc.receptionist_knowledge_save", 40);
  fake.ok("receptionist_knowledge.select", [{ source_url: "https://www.joes.example/about" }]);
  expect(await addKnowledgePage({ clientId: 7, url: " joes.example/services?utm=x#top ", refresh: "monthly" })).toEqual({ ok: true, data: { id: 40, title: "Services", kept: 28 } });
  expect(site.page).toHaveBeenCalledWith("https://joes.example/services", expect.any(Number));
  expect(fake.one("rpc.receptionist_knowledge_save").payload).toEqual({
    p_client_id: 7, p_id: null, p_kind: "page", p_title: "Services", p_question: null, p_body: "Drains cleared the same day.", p_source_url: "https://joes.example/services",
    p_refresh: "monthly", p_on: true,
  });
});

test("the read has the page's own time: at most 45 s from now [A]", async () => {
  fake.ok("rpc.receptionist_knowledge_save", 40);
  const before = Date.now();
  await addKnowledgePage({ clientId: 7, url: "joes.example", refresh: "weekly" });
  const notAfter = site.page.mock.calls[0]![1] as number;
  expect(notAfter - before).toBeGreaterThanOrEqual(45_000);
  expect(notAfter - Date.now()).toBeLessThanOrEqual(45_000);
});

test("staff never make the app read a site", async () => {
  fake.ok("agency_members.select", { role: "staff" });
  expect(await addKnowledgePage({ clientId: 7, url: "joes.example", refresh: "weekly" })).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(await readKnowledgePageAgain({ clientId: 7, id: 3 })).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(site.page).not.toHaveBeenCalled();
});

test("refuses before any read: not a web address, a platform, another site than the pages added, a 21st page (RC011, RC010)", async () => {
  const errors = async (url: string) => (await addKnowledgePage({ clientId: 7, url, refresh: "weekly" })) as { ok: boolean; error?: string; fieldErrors?: Record<string, string> };
  expect((await errors("ftp://joes.example/")).fieldErrors).toEqual({ url: "Enter the page's web address, like yourbusiness.com/services" });
  expect((await errors(" ")).fieldErrors).toEqual({ url: "Enter the page's web address, like yourbusiness.com/services" });
  expect((await errors("https://www.facebook.com/joes")).fieldErrors).toEqual({ url: CODE_MESSAGES.RC011 });
  expect((await errors("https://joes.wixsite.com/home")).ok).toBe(true); // a business's own site on a builder's subdomain
  fake.ok("receptionist_knowledge.select", [{ source_url: "https://joes.example/a" }]);
  expect((await errors("https://other.example/")).fieldErrors).toEqual({ url: CODE_MESSAGES.RC011 });
  expect((await errors("https://www.joes.example/b")).ok).toBe(true); // www. or not, one site
  fake.ok("receptionist_knowledge.select", Array.from({ length: 20 }, (_, i) => ({ source_url: `https://joes.example/${i}` })));
  expect(await errors("https://joes.example/new")).toEqual({ ok: false, error: CODE_MESSAGES.RC010 });
  expect(site.page.mock.calls.map((c) => c[0])).toEqual(["https://joes.wixsite.com/home", "https://www.joes.example/b"]);
});

test("a page that cannot be read, or gives nothing usable, is not added: the words say why", async () => {
  const words = async (result: PageResult) => {
    site.page.mockResolvedValueOnce(result);
    return ((await addKnowledgePage({ clientId: 7, url: "joes.example/x", refresh: "weekly" })) as { fieldErrors?: Record<string, string> }).fieldErrors?.url;
  };
  expect(await words(answer({ status: 0, code: "ROBOTS_DISALLOWED" }))).toBe("The site's robots.txt file asks readers to stay off this page.");
  expect(await words(answer({ status: 404 }))).toBe("The page wasn't found.");
  expect(await words(answer({ status: 0, code: "READER_ADDRESS_REFUSED" }))).toBe("That address points to a private network, so it isn't read.");
  expect(await words(answer({ status: 0, code: "READER_REDIRECT_REFUSED" }))).toBe("That page sends visitors to another site, so it isn't read.");
  expect(await words(answer({ html: "<main><p>All for $99.</p></main>" }))).toBe("Nothing on the page could be used: it has no text, or every line holds a price, link or promise.");
  expect(fake.calls.map((c) => c.key)).not.toContain("rpc.receptionist_knowledge_save");
});

test("a page already there, or the database's codes, in words", async () => {
  fake.fail("rpc.receptionist_knowledge_save", failure("23505"));
  expect(await addKnowledgePage({ clientId: 7, url: "joes.example/services", refresh: "weekly" })).toEqual({ ok: false, error: "That page is already in the knowledge base." });
  fake.fail("rpc.receptionist_knowledge_save", failure("RC011"));
  expect(await addKnowledgePage({ clientId: 7, url: "joes.example/services", refresh: "weekly" })).toEqual({ ok: false, error: CODE_MESSAGES.RC011 });
});

test("reads a page again: its own address, schedule and on or off kept; a failed read changes nothing", async () => {
  fake.ok("receptionist_knowledge.select", { source_url: "https://joes.example/services", refresh: "monthly", status: "off" });
  fake.ok("rpc.receptionist_knowledge_save", 3);
  expect(await readKnowledgePageAgain({ clientId: 7, id: 3 })).toEqual({ ok: true, data: { title: "Services", kept: 28 } });
  expect(fake.one("rpc.receptionist_knowledge_save").payload).toEqual({
    p_client_id: 7, p_id: 3, p_kind: "page", p_title: "Services", p_question: null, p_body: "Drains cleared the same day.", p_source_url: "https://joes.example/services",
    p_refresh: "monthly", p_on: false,
  });
  site.page.mockResolvedValueOnce(answer({ status: 0, code: "READER_TIMEOUT" }));
  expect(await readKnowledgePageAgain({ clientId: 7, id: 3 })).toEqual({ ok: false, error: "The site took too long to answer." });
  expect(fake.all("rpc.receptionist_knowledge_save")).toHaveLength(1);
  fake.ok("receptionist_knowledge.select", null);
  expect(await readKnowledgePageAgain({ clientId: 7, id: 4 })).toEqual({ ok: false, error: "That entry is no longer there. Reload the page." });
});

test("turns an entry on or off, sets a page's schedule, removes one", async () => {
  fake.ok("rpc.receptionist_knowledge_set", null);
  fake.ok("rpc.receptionist_knowledge_remove", null);
  expect(await setKnowledgeEntry({ clientId: 7, id: 3, on: false })).toEqual({ ok: true, data: true });
  expect(await setKnowledgeEntry({ clientId: 7, id: 3, refresh: "never" })).toEqual({ ok: true, data: true });
  expect(fake.all("rpc.receptionist_knowledge_set").map((c) => c.payload)).toEqual([
    { p_client_id: 7, p_id: 3, p_on: false, p_refresh: null },
    { p_client_id: 7, p_id: 3, p_on: null, p_refresh: "never" },
  ]);
  expect(await setKnowledgeEntry({ clientId: 7, id: 3, refresh: "daily" as never })).toMatchObject({ ok: false, fieldErrors: { refresh: "Choose how often it is read again" } });
  expect(await removeKnowledgeEntry({ clientId: 7, id: 3 })).toEqual({ ok: true, data: true });
  expect(fake.one("rpc.receptionist_knowledge_remove").payload).toEqual({ p_client_id: 7, p_id: 3 });
  fake.fail("rpc.receptionist_knowledge_remove", failure("RC014"));
  expect(await removeKnowledgeEntry({ clientId: 7, id: 3 })).toEqual({ ok: false, error: CODE_MESSAGES.RC014 });
});

// Fix round 1 (EN537, review m2): a site on the agency's opt-out list (the audit's, the same bot) is never read, on add or on Read now; the
// database refuses its save too (BA002).
test("a site that asked not to be read is refused before any read: the site or a host under it, on add and on Read now", async () => {
  fake.ok("business_audit_optouts.select", [{ domain: "joes.example" }]);
  fake.ok("rpc.receptionist_knowledge_save", 40);
  const url = async (address: string) => ((await addKnowledgePage({ clientId: 7, url: address, refresh: "weekly" })) as { ok: boolean; fieldErrors?: Record<string, string> });
  expect((await url("www.joes.example/services")).fieldErrors).toEqual({ url: CODE_MESSAGES.BA002 });
  expect((await url("https://shop.joes.example/")).fieldErrors).toEqual({ url: CODE_MESSAGES.BA002 });
  expect((await url("https://notjoes.example/")).ok).toBe(true);
  expect(fake.all("business_audit_optouts.select")[0]!.filters).toContainEqual(["eq", "agency_id", 1]);
  fake.ok("receptionist_knowledge.select", { source_url: "https://joes.example/services", refresh: "weekly", status: "active" });
  expect(await readKnowledgePageAgain({ clientId: 7, id: 3 })).toEqual({ ok: false, error: CODE_MESSAGES.BA002 });
  expect(site.page.mock.calls.map((c) => c[0])).toEqual(["https://notjoes.example/"]);
  fake.fail("rpc.receptionist_knowledge_save", failure("BA002"));
  fake.ok("business_audit_optouts.select", []);
  fake.ok("receptionist_knowledge.select", []);
  expect(await addKnowledgePage({ clientId: 7, url: "joes.example/a", refresh: "weekly" })).toEqual({ ok: false, error: CODE_MESSAGES.BA002 });
});

// Fix round 1 (EN537, review I2): the knowledge reader waits at most 30 s [A] for a site's Crawl-delay, so a slow site is read, not deferred forever.
test("the reader the actions make waits at most 30 s for a site's Crawl-delay", async () => {
  fake.ok("rpc.receptionist_knowledge_save", 40);
  fake.ok("receptionist_knowledge.select", { source_url: "https://joes.example/services", refresh: "weekly", status: "active" });
  await readKnowledgePageAgain({ clientId: 7, id: 3 });
  fake.ok("receptionist_knowledge.select", []);
  await addKnowledgePage({ clientId: 7, url: "joes.example/a", refresh: "weekly" });
  expect(site.options).toEqual([{ maxCrawlDelayMs: 30_000 }, { maxCrawlDelayMs: 30_000 }]);
});
// Task RXc-2 (spec §8.6): "Add this answer" saves through the knowledge save's checks (the same words, field by field, before the database;
// the definer saves through receptionist_knowledge_save and marks the gap answered), and Dismiss; a gap already closed says so.
const gapAnswer = { clientId: 7, gapId: 12, question: "Do you clean gutters?", body: "Yes, every spring and fall." };

test("Add this answer: the question as the owner words it and the answer, trimmed, for that gap", async () => {
  fake.ok("rpc.receptionist_gap_answer", 40);
  expect(await answerKnowledgeGap({ ...gapAnswer, question: "  Do you clean gutters? ", body: " Yes,\r\nevery spring and fall. " })).toEqual({ ok: true, data: { id: 40 } });
  expect(fake.one("rpc.receptionist_gap_answer").payload).toEqual({ p_client_id: 7, p_id: 12, p_question: "Do you clean gutters?", p_answer: "Yes,\nevery spring and fall." });
  expect(fake.calls.map((c) => c.key)).not.toContain("rpc.receptionist_knowledge_save"); // the definer saves it, in one transaction
});

test("Add this answer passes the knowledge checks, field by field, before the database (RC009); a hidden number is no problem", async () => {
  const refused = async (over: object) => (await answerKnowledgeGap({ ...gapAnswer, ...over })) as { ok: boolean; fieldErrors?: Record<string, string> };
  expect((await refused({ body: "About $150." })).fieldErrors).toEqual({ body: "Answers can't hold prices or amounts of money." });
  expect((await refused({ question: "Is joes.example yours?" })).fieldErrors).toEqual({ question: "Answers can't hold links, email addresses or phone numbers." });
  expect((await refused({ body: "We guarantee it." })).fieldErrors).toEqual({ body: '"guarantee" promises a result. Remove it.' });
  expect((await refused({ body: "A bot replies." })).fieldErrors).toEqual({ body: 'Answers can\'t say "bot" or "robot".' });
  expect((await refused({ question: " ", body: "" })).fieldErrors).toEqual({ question: "Write the question", body: "Write the answer" });
  expect((await refused({ body: "a".repeat(601) })).fieldErrors).toEqual({ body: "Use 600 characters or fewer" });
  expect((await refused({ question: "Two\nlines?" })).fieldErrors).toEqual({ question: "Use one line of text" });
  expect(fake.calls.map((c) => c.key)).not.toContain("rpc.receptionist_gap_answer");
  fake.ok("rpc.receptionist_gap_answer", 41);
  expect(await answerKnowledgeGap({ ...gapAnswer, question: "Do you serve zip [number]?" })).toMatchObject({ ok: true });
});

test("Add this answer and Dismiss: a gap already closed, and the database's codes, in words", async () => {
  fake.fail("rpc.receptionist_gap_answer", failure("P0002"));
  expect(await answerKnowledgeGap(gapAnswer)).toEqual({ ok: false, error: "That question was already answered or dismissed. Reload the page." });
  for (const code of ["RC001", "RC010", "RC014"]) {
    fake.fail("rpc.receptionist_gap_answer", failure(code));
    expect(await answerKnowledgeGap(gapAnswer)).toEqual({ ok: false, error: CODE_MESSAGES[code] });
  }
  fake.ok("rpc.receptionist_gap_dismiss", null);
  expect(await dismissKnowledgeGap({ clientId: 7, id: 12 })).toEqual({ ok: true, data: true });
  expect(fake.one("rpc.receptionist_gap_dismiss").payload).toEqual({ p_client_id: 7, p_id: 12 });
  fake.fail("rpc.receptionist_gap_dismiss", failure("RC014"));
  expect(await dismissKnowledgeGap({ clientId: 7, id: 12 })).toEqual({ ok: false, error: CODE_MESSAGES.RC014 });
  fake.fail("rpc.receptionist_gap_dismiss", failure("P0002"));
  expect(await dismissKnowledgeGap({ clientId: 7, id: 12 })).toEqual({ ok: false, error: "That question was already answered or dismissed. Reload the page." });
});
