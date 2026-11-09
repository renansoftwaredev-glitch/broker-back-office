// Fix round 1 (EN652, review m2) and fix round 2 (EN655, re-review R-m2): every file that gets hold of an email sender (names the
// EmailSender type, makes one with emailSenderFor, gmailSender or resendSender, asks businessEmail for the client's, builds a raw message
// with buildMime, or reads one from the engine's providers, a caller's deps or sendOneOff's senders), outside the sender files themselves,
// is listed here: how its email gets the funding footer (src/lib/funding/footer.ts), or why it needs none. The pin keys on where a sender
// is obtained, never on how its send is written, so a new file that gets a sender fails this test until someone decides its footer. Each
// footed path adds the footer in exactly one place, and no other file adds one, so no funding email gets two.
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []));
// comments name senders too (needs.ts, providers.ts): only code counts. A "//" inside a string ("https://") follows a ":" and is kept.
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const SRC = sources("src").map((file) => ({ file, text: readFileSync(file, "utf8"), code: code(readFileSync(file, "utf8")) }));

// the senders themselves: they are the email, not a path that sends one
const SENDERS = ["src/lib/connectors/email.ts", "src/lib/connectors/google/gmail.ts", "src/lib/connectors/resend/client.ts"];
const FOOTED: Record<string, string> = {
  "src/lib/automation/one-off.ts": "sendOneOff: every one-off email (members' messages and replies, Send later, invoices, booking emails, client messages)",
  "src/lib/automation/step.ts": "the engine's email step (and a text's email fallback)",
  "src/lib/signing/mail.ts": "the signing emails",
  "src/lib/partners/mail.ts": "the partner emails (review I2)",
};
const INTERNAL: Record<string, string> = {
  "src/lib/automation/executors.ts": "a workflow's notice to members of the client, never a customer",
  "src/lib/automation/run.ts": "the agency's own alert emails to its owners and admins",
  "src/lib/automation/staff-alerts.ts": "appointment alerts to a member's own address",
  "src/lib/results/email.ts": "the monthly results email to an owner's own address, from the agency's account",
};
const THROUGH: Record<string, string> = {
  "src/lib/connectors/client-messages.ts": "hands the engine's sender to sendOneOff, which adds the footer",
  "src/lib/conversations/drain.ts": "Send later: hands the engine's sender to sendOneOff",
  "src/lib/booking/pay.ts": "a booking's refund email: hands the engine's sender to sendOneOff",
  "src/lib/payments/send.ts": "an invoice: hands its sender to sendOneOff",
};
const CHECKS_ONLY: Record<string, string> = {
  "src/lib/actions/partners.ts": "asks whether a sender is connected; partners/mail.ts sends",
  "src/lib/actions/signing.ts": "asks whether a sender is connected; signing/mail.ts sends",
  "src/app/(app)/clients/[clientId]/funding/partners/(list)/page.tsx": "shows whether a sender is connected",
  "src/app/(public)/s/[token]/page.tsx": "reads the reply-to address for the page",
  "src/app/(public)/d/[token]/page.tsx": "reads the reply-to address for step 5's e-records disclosure (Task F1-4, EN708)",
  // Task F1-2d: signing's consent and sign steps moved here from the /s/ consent and sign routes
  "src/lib/signing/steps.ts": "consentStep reads the reply-to address; signing/mail.ts sends",
  "src/lib/actions/applications.ts": "asks whether a sender is connected; signing/mail.ts sends (Task F1-2d)",
};
const OUTREACH: Record<string, string> = {
  "src/lib/outreach/mailboxes.ts": "the account's outreach mailbox (buildMime): Trifecta's own prospecting, never a funding client (EN434)",
};
const OBTAINS = /\b(?:EmailSender|emailSenderFor|gmailSender|resendSender|businessEmail|buildMime)\b|\b(?:providers|deps|senders)\.email\b/;
const FOOTER_CALL = /\b(?:footedEmail|footedPlain)\(/;

test("every file that gets hold of an email sender is listed, with its footer or why it needs none", () => {
  const obtaining = SRC.filter((s) => !SENDERS.includes(s.file) && OBTAINS.test(s.code)).map((s) => s.file).sort();
  expect(obtaining).toEqual([...Object.keys(FOOTED), ...Object.keys(INTERNAL), ...Object.keys(THROUGH), ...Object.keys(CHECKS_ONLY), ...Object.keys(OUTREACH)].sort());
});

test("each footed path adds the footer in exactly one place, and no other file adds one", () => {
  for (const file of Object.keys(FOOTED)) expect(SRC.find((s) => s.file === file)!.code.match(new RegExp(FOOTER_CALL, "g")), file).toHaveLength(1);
  expect(SRC.filter((s) => FOOTER_CALL.test(s.code) && s.file !== "src/lib/funding/footer.ts").map((s) => s.file).sort()).toEqual(Object.keys(FOOTED).sort());
  // the paths through sendOneOff take its footer and add none of their own
  for (const file of Object.keys(THROUGH)) expect(SRC.find((s) => s.file === file)!.code, file).not.toMatch(/\b(?:footedEmail|footedPlain|loadFundingFooter|tellFooterMissing)\b/);
});

test("prospecting email goes from the account's outreach mailbox only (Trifecta's own, never a funding client), with its own footer", () => {
  expect(SRC.filter((s) => /\bsendFromMailbox\(/.test(s.code)).map((s) => s.file).sort()).toEqual([
    "src/lib/automation/step.ts",
    "src/lib/outreach/answers.ts",
    "src/lib/outreach/mailboxes.ts",
  ]);
});
