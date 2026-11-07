// Fix round 1 (EN652, review m2): every file that sends email through a client's own sender (an email sender's send with a subject; an
// SMS sender takes none) is listed here, with how its email gets the funding footer (src/lib/funding/footer.ts) or why it needs none. A new
// sending file fails this test until someone decides its footer. Each footed path adds the footer in exactly one place, and no other file
// adds one, so no funding email gets two: the paths that go through sendOneOff (a member's message or reply, Send later, invoices, booking
// emails, client messages) take its footer and add none of their own.
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []));
// src/lib/connectors holds the senders themselves (Gmail, Resend), and client-messages.ts, which sends through sendOneOff
const SRC = sources("src").filter((f) => !f.startsWith("src/lib/connectors/")).map((file) => ({ file, text: readFileSync(file, "utf8") }));

const FOOTED: Record<string, string> = {
  "src/lib/automation/one-off.ts": "sendOneOff: every one-off email (members' messages and replies, Send later, invoices, booking emails, client messages)",
  "src/lib/automation/step.ts": "the engine's email step (and a text's email fallback)",
  "src/lib/signing/mail.ts": "the signing emails",
  "src/lib/partners/mail.ts": "the partner emails (review I2)",
};
const INTERNAL: Record<string, string> = {
  "src/lib/automation/executors.ts": "a workflow's notice to the team, never a customer",
  "src/lib/automation/run.ts": "the agency's own alert emails to its owners and admins",
  "src/lib/automation/staff-alerts.ts": "appointment alerts to the team's own addresses",
  "src/lib/results/email.ts": "the agency's monthly results email to its client's owner, from the agency's own account",
};
const SENDS = /\.send\(\s*\{[^}]*\bsubject\b/;
const FOOTER_CALL = /\b(?:footedEmail|footedPlain)\(/;

test("every file that sends email through a client's sender is listed, with its footer or why it needs none", () => {
  expect(SRC.filter((s) => SENDS.test(s.text)).map((s) => s.file).sort()).toEqual([...Object.keys(FOOTED), ...Object.keys(INTERNAL)].sort());
});

test("each footed path adds the footer in exactly one place, and no other file adds one", () => {
  for (const file of Object.keys(FOOTED)) expect(SRC.find((s) => s.file === file)!.text.match(new RegExp(FOOTER_CALL, "g")), file).toHaveLength(1);
  expect(SRC.filter((s) => FOOTER_CALL.test(s.text) && s.file !== "src/lib/funding/footer.ts").map((s) => s.file).sort()).toEqual(Object.keys(FOOTED).sort());
  // client messages send through sendOneOff and take its footer
  expect(readFileSync("src/lib/connectors/client-messages.ts", "utf8")).not.toMatch(/\b(?:footedEmail|footedPlain|loadFundingFooter|tellFooterMissing)\b/);
});

test("prospecting email goes from the account's outreach mailbox only (Trifecta's own, never a funding client), with its own footer", () => {
  expect(SRC.filter((s) => /\bsendFromMailbox\(/.test(s.text)).map((s) => s.file).sort()).toEqual([
    "src/lib/automation/step.ts",
    "src/lib/outreach/answers.ts",
    "src/lib/outreach/mailboxes.ts",
  ]);
});
