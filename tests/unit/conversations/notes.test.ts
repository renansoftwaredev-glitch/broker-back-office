import { expect, test } from "vitest";
import { claimProblems } from "@/lib/funding/claims";
import { EXPORT_WORDS, exportProblem, exportRows, EXPORT_CAP, type ExportEntry } from "@/lib/conversations/export";
import { mentionAt, mentionsIn, NOTE_WORDS, noteLocked } from "@/lib/conversations/notes";
import { searchTerms, snippetParts } from "@/lib/conversations/search";
import { csvText } from "@/lib/payments/invoice-list";

// Task R4a-3: the mention parser, the "@" picker's trigger, the search snippet's highlighter and the export's rows (with the CSV escaping).

const team = [
  { userId: "u-jo", email: "jo@example.com" },
  { userId: "u-jo-au", email: "jo@example.com.au" },
  { userId: "u-sam", email: "Sam.Lee+ops@example.com" },
];

test("a mention is @ and a team member's email; each person once, in the team's order", () => {
  expect(mentionsIn("Call back @jo@example.com and @sam.lee+ops@example.com, then @jo@example.com again", team)).toEqual(["u-jo", "u-sam"]);
  expect(mentionsIn("@JO@EXAMPLE.COM can you?", team)).toEqual(["u-jo"]); // any case
  expect(mentionsIn("Ask @jo@example.com.", team)).toEqual(["u-jo"]); // a full stop ends the sentence, not the address
  expect(mentionsIn("Ask @jo@example.com.au today", team)).toEqual(["u-jo-au"]); // a longer address is not the shorter one
  expect(mentionsIn("(@jo@example.com)", team)).toEqual(["u-jo"]);
});

test("an address without @ in front, or glued to a word, is no mention", () => {
  expect(mentionsIn("Email jo@example.com about it", team)).toEqual([]);
  expect(mentionsIn("x@jo@example.com", team)).toEqual([]);
  expect(mentionsIn("@jo@example.community", team)).toEqual([]);
  expect(mentionsIn("@someone@else.com", team)).toEqual([]); // not on the team
  expect(mentionsIn("", team)).toEqual([]);
});

test("the @ picker opens at an @ that starts a word, and follows what is typed after it", () => {
  expect(mentionAt("Hi @", 4)).toEqual({ start: 3, query: "" });
  expect(mentionAt("Hi @sa", 6)).toEqual({ start: 3, query: "sa" });
  expect(mentionAt("@jo@ex", 6)).toEqual({ start: 0, query: "jo@ex" });
  expect(mentionAt("me@example", 10)).toBeNull(); // inside an address
  expect(mentionAt("Hi @sam done", 12)).toBeNull(); // a space closed it
  expect(mentionAt("Hi @sam done", 7)).toEqual({ start: 3, query: "sam" }); // the caret decides
});

test("a note can change for 15 minutes", () => {
  const now = new Date("2026-10-17T15:00:00Z");
  expect(noteLocked({ created_at: "2026-10-17T14:45:01Z", deleted_at: null }, now)).toBe(false);
  expect(noteLocked({ created_at: "2026-10-17T14:44:59Z", deleted_at: null }, now)).toBe(true);
  expect(noteLocked({ created_at: "2026-10-17T14:59:00Z", deleted_at: "2026-10-17T14:59:30Z" }, now)).toBe(true);
});

test("the notes' words pass the claims check", () => {
  for (const words of Object.values(NOTE_WORDS)) expect(claimProblems(words), words).toEqual([]);
});

// ---- the search snippet

const marked = (parts: { text: string; mark: boolean }[]) => parts.map((p) => (p.mark ? `[${p.text}]` : p.text)).join("");

test("the search's words as the database reads them: quoted phrases, -words out, the last word a prefix", () => {
  expect(searchTerms("furnace noise")).toEqual({ words: ["furnace"], prefix: "noise" });
  expect(searchTerms("Furn")).toEqual({ words: [], prefix: "furn" });
  expect(searchTerms("furnace -noise")).toEqual({ words: ["furnace"], prefix: null });
  expect(searchTerms('"making a noise"')).toEqual({ words: ["making", "a", "noise"], prefix: null });
  expect(searchTerms("furnace or boiler")).toEqual({ words: ["furnace"], prefix: "boiler" });
  expect(searchTerms("fu")).toEqual({ words: ["fu"], prefix: null }); // under 3 characters: no prefix (as conversation_list)
  expect(searchTerms("x")).toEqual({ words: [], prefix: null }); // under 2: names only
});

test("a snippet marks each matching word, in any case, the last one as a prefix", () => {
  expect(marked(snippetParts("My Furnace is making a noise", "furnace nois"))).toBe("My [Furnace] is making a [noise]");
  expect(marked(snippetParts("Furnished flat, furnace fine", "furn"))).toBe("[Furnished] flat, [furnace] fine");
  expect(marked(snippetParts("The furnace makes a noise", "furnace -noise"))).toBe("The [furnace] makes a noise");
});

test("a long text is cut around the first match, with … where it was cut, on one line", () => {
  const text = `${"Lorem ipsum dolor sit amet. ".repeat(6)}The boiler\nleaks again. ${"More words follow here. ".repeat(6)}`;
  const parts = snippetParts(text, "boiler", 80);
  const shown = marked(parts);
  expect(shown.startsWith("…")).toBe(true);
  expect(shown.endsWith("…")).toBe(true);
  expect(shown).toContain("The [boiler] leaks again.");
  expect(shown.length).toBeLessThanOrEqual(80 + 4); // the two marks' brackets and the two …
  expect(shown).not.toContain("\n");
});

test("no match shows the text's start unmarked; markup stays words", () => {
  expect(marked(snippetParts("<b>Hello</b> there", "Ann"))).toBe("<b>Hello</b> there");
  expect(marked(snippetParts("<img src=x onerror=alert(1)> furnace", "furnace"))).toBe("<img src=x onerror=alert(1)> [furnace]");
});

// ---- the export

const at = "2026-10-17T19:05:09Z"; // 2:05 PM in Chicago
const base = { timeZone: "America/Chicago", business: "Northside Heating", contact: { name: "Ann Ames", phone: "+13125550111", email: "ann@example.com" } };
const entries: ExportEntry[] = [
  { kind: "message", at, channel: "sms", direction: "in", status: "received", error_code: null, subject: null, body: "=HYPERLINK(\"http://x\")", sentBy: null, clientNumber: "+13125550100" },
  { kind: "message", at, channel: "sms", direction: "out", status: "delivered", error_code: null, subject: null, body: "On our way", sentBy: "jo@example.com", clientNumber: "+13125550100" },
  { kind: "message", at, channel: "email", direction: "out", status: "failed", error_code: "SEND_FAILED", subject: "+1 offer", body: "Hi, Ann", sentBy: null, clientNumber: null },
  { kind: "call", at, direction: "in", answered: false, duration_seconds: null, voicemail_seconds: null, voicemail: false },
  { kind: "note", at, author: "jo@example.com", body: "-5 left; @sam@example.com", deleted: false, edited: true },
  { kind: "note", at, author: "jo@example.com", body: "", deleted: true, edited: false },
];

test("the export's columns, in the client's zone, who sent each, notes marked", () => {
  const rows = exportRows(entries, base);
  expect(rows[0]).toEqual(["Date and time (Chicago time)", "Direction", "Channel", "From", "To", "Status", "Subject", "Text", "Who sent it"]);
  expect(rows[1]).toEqual(["2026-10-17 14:05", "Incoming", "Text", "(312) 555-0111", "(312) 555-0100", "Received", "", '=HYPERLINK("http://x")', "Ann Ames"]);
  expect(rows[2]).toEqual(["2026-10-17 14:05", "Outgoing", "Text", "(312) 555-0100", "(312) 555-0111", "Delivered", "", "On our way", "jo@example.com"]);
  expect(rows[3]?.slice(1, 9)).toEqual(["Outgoing", "Email", "Northside Heating", "ann@example.com", expect.stringMatching(/^Failed: /), "+1 offer", "Hi, Ann", "Automated"]);
  expect(rows[4]?.slice(1, 9)).toEqual(["Incoming", "Call", "(312) 555-0111", "Northside Heating", "Not answered", "", "Missed call", "Ann Ames"]);
  expect(rows[5]?.slice(1, 9)).toEqual(["Internal note", "Note", "jo@example.com", "", "Internal note, edited", "", "-5 left; @sam@example.com", "jo@example.com"]);
  expect(rows[6]?.slice(1, 9)).toEqual(["Internal note", "Note", "jo@example.com", "", "Internal note", "", "Note deleted", "jo@example.com"]);
  expect(rows).toHaveLength(7);
});

test("the CSV never starts a cell with a formula: = + - @ tab and CR get a leading '", () => {
  const csv = csvText(exportRows(entries, base));
  expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
  expect(csv).toContain("'+1 offer");
  expect(csv).toContain("'-5 left; @sam@example.com");
  expect(csvText([["@SUM(A1)", "\tx", "\rx", "a=b"]])).toBe(`'@SUM(A1),'\tx,"'\rx",a=b\r\n`);
});

test("an export at the cap says so on its last line", () => {
  expect(EXPORT_CAP).toBe(10_000);
  const rows = exportRows(entries.slice(0, 1), { ...base, capped: true });
  expect(rows.at(-1)).toEqual(["This export stopped at the newest 10,000 entries. Older ones are not in it."]);
  expect(claimProblems(rows.at(-1)![0]!)).toEqual([]);
});

// fix round 1, M-4: a refused export is said in the inbox, never shown as a page of its own
test("a refused export is said in plain words", () => {
  expect(exportProblem(404, "text/plain; charset=utf-8", "Not found.")).toBe(EXPORT_WORDS.notFound);
  expect(exportProblem(403, "text/plain; charset=utf-8", "Not allowed.")).toBe(EXPORT_WORDS.notAllowed);
  expect(exportProblem(500, "text/plain; charset=utf-8", "Could not export the conversation. Please try again.")).toBe("Could not export the conversation. Please try again.");
  expect(exportProblem(500, "text/html", "<html>…</html>")).toBe(EXPORT_WORDS.failed); // never a page's markup
  expect(exportProblem(500, "text/plain", "x".repeat(400))).toBe(EXPORT_WORDS.failed); // nor a long text
  expect(exportProblem(200, "text/html; charset=utf-8", "<html>sign in</html>")).toBe(EXPORT_WORDS.signIn); // the session ended: the sign-in page came back
  for (const words of Object.values(EXPORT_WORDS)) expect(claimProblems(words), words).toEqual([]);
});
