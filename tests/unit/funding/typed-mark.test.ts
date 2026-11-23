// Ruling EN968 (F2-N fix round 2, re-review M5): the typed mark makes a text a person's own on funding (the gate lets it go to anyone who
// agreed to texts, past the offer check). Only the composer's and the contact page's Send (actions/messages.ts) and Send later's drain
// (conversations/drain.ts) set it, and one-off.ts only copies it into p_send for a text, so an invoice, a payment request, a booking, a
// client message, Auto-pilot or the receptionist never becomes a person's own text without review. message_begin refuses it otherwise.
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []));
const SRC = sources("src").map((file) => ({ file, text: readFileSync(file, "utf8") }));
// a OneOff's mark: `typed: true`, `typed: !x` or `typed: x,` in an object (a parameter or field typed as a string or number is not one)
const MARK = /\btyped\s*:\s*(?:true\b|!|(?!string\b|number\b|boolean\b)[\w.]+\s*[,}])/;

test("of the one-off senders, only messages.ts and drain.ts set the typed mark", () => {
  const senders = SRC.filter((s) => s.file !== "src/lib/automation/one-off.ts" && /\b(sendOneOff|oneOffAction|oneOffProblem)\(/.test(s.text));
  expect(senders.length).toBeGreaterThan(5); // the composer, Send later, payments, bookings, client messages, Auto-pilot, the receptionist
  expect(senders.filter((s) => MARK.test(s.text)).map((s) => s.file).sort()).toEqual(["src/lib/actions/messages.ts", "src/lib/conversations/drain.ts"]);
});

test("one-off.ts declares the mark and copies it into p_send for a text only", () => {
  const oneOff = SRC.find((s) => s.file === "src/lib/automation/one-off.ts")!.text;
  expect(oneOff.match(/\btyped\??\s*:|\bmessage\.typed\b/g)).toHaveLength(3); // the field, `message.typed` and the key it sends
  expect(oneOff).toContain('...(message.typed && channel === "sms" && { typed: true }),');
});

test("no other file names the mark", () => {
  // Ruling EN970 (F2-P): the two senders set it on every text, a suggestion the person sends too (`typed: true`)
  const named = SRC.filter((s) => /\bmessage\.typed\b|\btyped: true\b/.test(s.text)).map((s) => s.file).sort();
  expect(named).toEqual(["src/lib/actions/messages.ts", "src/lib/automation/one-off.ts", "src/lib/conversations/drain.ts"]);
});
