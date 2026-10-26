// Task R6a-6: the words of the phone rules, the test-call script, the do-not-call file as an owner uploads it, and the two jobs it adds to
// the outreach worker's registry (callback, dnc).
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { testCallScript } from "@/lib/calls/words";
import { DNC_CHUNK, dncBadLineWords, dncChunks, dncShortWords, parseDncFile } from "@/lib/outreach/dnc";
import { JOBS } from "@/lib/outreach/jobs";

// EN374, EN405: plain words, no AI, tool or vendor name
test.each(["OB013", "OB016", "OB019", "OB021", "OB022", "OB023"])("%s has plain words", (code) => {
  expect(CODE_MESSAGES[code]).toMatch(/^[A-Z].+\.$/);
  expect(CODE_MESSAGES[code]).not.toMatch(/\b(AI|Claude|Anthropic|Twilio|Google|SAN)\b/);
});

test("the spec's words for blocked numbers, Texas and Florida", () => {
  expect(CODE_MESSAGES.OB013).toBe("This number asked not to be called.");
  expect(CODE_MESSAGES.OB016).toBe("Sales calls to Texas need registration first.");
  expect(CODE_MESSAGES.OB019).toBe("Sales calls into Florida wait for counsel's written answer.");
});

test("the test-call script is true for the trades: it never poses as a customer", () => {
  expect(testCallScript({ first: "Ana", company: "Trifecta", trade: "plumbing", city: "Tampa" })).toBe(
    "Hi, this is Ana from Trifecta. I'm checking how quickly local plumbing businesses answer. Do you take new customers in Tampa?",
  );
});

test("a do-not-call file: each line one US number of 10 digits, written any common way; each number once", () => {
  const parsed = parseDncFile(readFileSync("tests/fixtures/outreach/dnc-sample.txt", "utf8"));
  expect(parsed).toEqual({
    numbers: ["8135550101", "8135550102", "8135550103", "8135550104", "7275550105", "7275550106"],
    areaCodes: ["727", "813"],
    bad: [],
  });
  expect(parseDncFile("\r\n813,5550101\r\n\r\n").numbers).toEqual(["8135550101"]); // Windows line ends and blank lines
});

// EN443: a full list only. One line that is not a number refuses the whole file, which is then not sent; the words name the line.
test("a line that is not one number refuses the whole file, by its line number", () => {
  expect(parseDncFile(readFileSync("tests/fixtures/outreach/dnc-malformed.txt", "utf8")).bad).toEqual([3]);
  expect(parseDncFile("113,5550101\n813,1550101\n404,555014\n8135550101").bad).toEqual([1, 2, 3]); // a 0 or 1 to start an area code or exchange; 9 digits
  expect(parseDncFile("813,5550101\n\n813,5550102").bad).toEqual([]); // blank lines are no lines
  expect(dncBadLineWords([3])).toBe("Line 3 is not a phone number, so this file was not uploaded. Upload the full list file as it was downloaded.");
  expect(dncBadLineWords([1, 2, 3, 4])).toBe("Lines 1, 2, 3 and 1 more are not phone numbers, so this file was not uploaded. Upload the full list file as it was downloaded.");
});

// EN443: a new list under 90% [A] of the one before (a change file, a cut file) is refused whole; the old lists stay
test("the words for a list too short to replace the one before name each area code and both counts", () => {
  expect(dncShortWords([{ area_code: "813", numbers: 8, previous: 10 }, { area_code: "727", numbers: 5, previous: null }])).toBe(
    "This upload was not saved: area code 813 has 8 numbers, fewer than 90% of the 10 in its list now. Upload the full list for each area code, not a list of changes. The lists you have stay as they are.",
  );
});

test("the upload goes in chunks a server action takes (well under 1 MB each)", () => {
  const numbers = Array.from({ length: DNC_CHUNK * 2 + 1 }, (_, i) => String(2_125_550_000 + i));
  expect(dncChunks(numbers).map((c) => c.length)).toEqual([DNC_CHUNK, DNC_CHUNK, 1]);
  expect(JSON.stringify(dncChunks(numbers)[0]).length).toBeLessThan(900_000);
});

test("the callback job looks every 15 minutes; the dnc job once an hour", async () => {
  const at = (iso: string) => new Date(iso);
  expect(await JOBS.callback!.due(at("2026-10-26T10:15:00Z"), {} as never)).toBe(true);
  expect(await JOBS.callback!.due(at("2026-10-26T10:16:00Z"), {} as never)).toBe(false);
  expect(await JOBS.dnc!.due(at("2026-10-26T10:05:00Z"), {} as never)).toBe(true);
  expect(await JOBS.dnc!.due(at("2026-10-26T10:15:00Z"), {} as never)).toBe(false);
});
