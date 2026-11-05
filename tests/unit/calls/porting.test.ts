import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { cancelLocked, PORT_STEP_KEYS, PORT_STEPS, PORT_WORDS, type PortStep } from "@/lib/calls/porting";
import { claimProblems, vendorProblem } from "@/lib/funding/claims";
import { RECEPTIONIST_VENDORS } from "@/lib/receptionist/checks";

// Task RXd-4 (spec rx-receptionist-spec.md §2 row F2, §16.1): the porting checklist's steps, their order, their words and the database's
// copy of the keys. number_porting.test.sql holds the database's rules (the cancel lock, the masking, who marks).

test("ten steps in order: forwarding first, so calls work today; test calls, then the cancel step, last", () => {
  expect(PORT_STEP_KEYS).toEqual(["forwarding", "carrier", "bill_details", "bill", "pin", "authorization", "filed", "port_date", "test_calls", "cancel"]);
  expect(new Set(PORT_STEP_KEYS).size).toBe(PORT_STEPS.length);
});

test("the cancel step is locked until test calls pass, whatever else is done", () => {
  const all = new Set<PortStep>(PORT_STEP_KEYS);
  expect(cancelLocked(new Set())).toBe(true);
  expect(cancelLocked(new Set(PORT_STEP_KEYS.filter((k) => k !== "test_calls")))).toBe(true);
  expect(cancelLocked(new Set<PortStep>(["test_calls"]))).toBe(false);
  expect(cancelLocked(all)).toBe(false);
  expect(PORT_WORDS.locked).toMatch(/^Locked until test calls pass\. .*lose the number/);
});

const ALL_WORDS = [...PORT_STEPS.flatMap((s) => [s.title, s.detail]), ...Object.values(PORT_WORDS)];
// carriers and phone providers by brand (none may appear in our words), beside the vendor lists the app already keeps
const BRANDS = /\b(?:at&t|verizon|t-mobile|tmobile|sprint|comcast|xfinity|spectrum|charter|cox|centurylink|lumen|frontier|vonage|ooma|ringcentral|google voice|twilio|gohighlevel|highlevel|telnyx|bandwidth\.com|cricket|metro ?pcs|us cellular)\b/i;

test("plain words: no claims, no vendor, carrier or provider names, and no promised dates", () => {
  for (const words of ALL_WORDS) {
    expect(claimProblems(words), words).toEqual([]);
    expect(vendorProblem(words), words).toBe(false);
    expect(RECEPTIONIST_VENDORS.some((v) => words.toLowerCase().includes(v.toLowerCase())), words).toBe(false);
    expect(words, words).not.toMatch(BRANDS);
    expect(words, words).not.toMatch(/\bwithin\b|\bguarantee|\bby (?:mon|tues|wednes|thurs|fri|satur|sun)day\b/i);
  }
  // the steps hold no number at all, so no step names a time a port takes
  for (const s of PORT_STEPS) expect(`${s.title} ${s.detail}`, s.key).not.toMatch(/\d/);
  const date = PORT_STEPS.find((s) => s.key === "port_date")!.detail;
  expect(date).toMatch(/usually take days to weeks, and the carrier sets the date/);
});

test("the screen says where a PIN, a tax ID, a card or bank number goes, and that nothing is uploaded", () => {
  expect(PORT_WORDS.never).toMatch(/Never write a PIN, a tax ID, or a card or bank number here/);
  expect(PORT_WORDS.never).toMatch(/only to the person filing the port, in the carrier's own form/);
  expect(PORT_STEPS.find((s) => s.key === "pin")!.detail).toMatch(/Never write it here\.$/);
  expect(PORT_WORDS.uploads).toMatch(/Nothing is uploaded here\./);
  expect(PORT_WORDS.noteHint).toMatch(/run of 4 or more digits is removed, so write dates like Nov 20 and times like 10 am\.$/);
});

test("the refusals have words", () => {
  expect(CODE_MESSAGES.PN002).toBe("Bringing a number isn't available for this kind of business.");
  expect(CODE_MESSAGES.PN003).toMatch(/^Mark that test calls pass first/);
  expect(CODE_MESSAGES.PN004).toMatch(/^Mark .*not done first/);
  for (const code of ["PN002", "PN003", "PN004"]) expect(claimProblems(CODE_MESSAGES[code]!), code).toEqual([]);
});

test("the database keeps the same steps: the table's check and the start's list", () => {
  const file = readdirSync("supabase/migrations").filter((f) => f.endsWith("_number_porting.sql"));
  expect(file).toHaveLength(1);
  const sql = readFileSync(`supabase/migrations/${file[0]}`, "utf8");
  const lists = [...sql.matchAll(/-- the steps\n.*?\(([^()]*)\)/g)].map((m) => [...m[1]!.matchAll(/'([a-z_]+)'/g)].map((k) => k[1]));
  expect(lists).toHaveLength(2);
  for (const list of lists) expect(list).toEqual(PORT_STEP_KEYS);
});
