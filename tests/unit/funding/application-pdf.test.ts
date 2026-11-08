import { createHash } from "node:crypto";
import { decodePDFRawStream, PDFArray, PDFDocument, type PDFRawStream } from "@pdfme/pdf-lib";
import { expect, test } from "vitest";
import {
  APPLICATION_TITLE,
  applicationAnswers,
  applicationPdf,
  applicationState,
  applicationText,
  CERTIFICATION,
  NOT_AN_APPROVAL,
  type ApplicationAnswers,
} from "@/lib/funding/application-pdf";
import { claimProblems, vendorProblem } from "@/lib/funding/claims";

// Task F1-2d (funding spec §12, §20): the application the applicant signs, composed by the server from the deal's current answers.

const BUSINESS = "Trifecta Funding";
const ANSWERS: ApplicationAnswers = {
  business: { legalName: "Dee Bakery LLC", dba: "Dee's", entityType: "LLC", industry: "Bakery", state: "NY", startedOn: "2019-03-01", ein: "4321" },
  owners: [
    { name: "Dana Reyes", email: "dana@example.test", phone: "+12125550142", percent: 60, applicant: true, ssn: "1234", itin: null },
    { name: "Sam Reyes", email: "sam@example.test", phone: null, percent: 40, applicant: false, ssn: null, itin: null },
  ],
  need: { amountCents: 6_000_000, product: "Term loan", useOfFunds: "A second oven", neededBy: "2026-12-01" },
  stated: { monthlySalesCents: 4_200_000, existingAdvances: 1, creditRange: "650-699" },
};

// the text drawn on every page, as pdf-lib writes it (hex strings), decoded (as tests/unit/signing/document.test.ts reads it)
async function drawnText(bytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(bytes);
  return doc
    .getPages()
    .map((page) => {
      const contents = page.node.Contents();
      const streams = contents instanceof PDFArray ? Array.from({ length: contents.size() }, (_, i) => contents.lookup(i)) : [contents];
      const parts: string[] = [];
      for (const stream of streams) {
        const text = new TextDecoder("latin1").decode(decodePDFRawStream(stream as PDFRawStream).decode());
        for (const match of text.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) parts.push(Buffer.from(match[1]!, "hex").toString("latin1"));
      }
      return parts.join(" ");
    })
    .join("\n");
}
const GOLDEN_SHA256 = "db016045bb309daf6da3b4bb91927f5319fc6967c8769ac5c430b9b8dbd3557d";
const lines = (answers = ANSWERS) => applicationText(answers, BUSINESS).join("\n");

test("each part of §12, in order: the business, owners and shares, what you need, the stated figures, the certification, one box", () => {
  const text = lines();
  const order = ["The business", "Owners and shares", "What you need", "What you told us", "Certification", "Signature of Dana Reyes"].map((h) => text.indexOf(h));
  expect(order.every((at) => at >= 0)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  expect(text).toContain("Legal name: Dee Bakery LLC");
  expect(text).toContain("Doing business as: Dee's");
  expect(text).toContain("In business since: March 2019");
  expect(text).toContain("Dana Reyes (applicant): 60%");
  expect(text).toContain("Sam Reyes: 40%");
  expect(text).toContain("Amount: $60,000.00");
  expect(text).toContain("Needed by: December 1, 2026");
  expect(text).toContain("Monthly sales, as you told us: $42,000.00");
  expect(text).toContain("Credit score range, as you told us: 650-699");
  expect(text.match(/Signature of /g)).toHaveLength(1); // one box, for the applicant
});

test("identity numbers read on file, ending 1234, and never a full number", async () => {
  const text = lines();
  expect(text).toContain("SSN: on file, ending 1234");
  expect(text).toContain("EIN: on file, ending 4321");
  const pdf = await drawnText((await applicationPdf(ANSWERS, BUSINESS)).bytes);
  expect(pdf).toContain("ending 1234");
  expect(pdf).not.toMatch(/\d{5,}/); // no run of five digits or more anywhere on the pages
  // only a last 4 is ever taken in: anything else reads as not given
  const leaked = { ...ANSWERS, owners: [{ ...ANSWERS.owners[0]!, ssn: "123456789" }], business: { ...ANSWERS.business, ein: "12-3456789" } };
  expect(lines(leaked)).not.toMatch(/\d{5,}|3456789/);
  expect(lines(leaked)).toContain("SSN: not on file");
  const none = { ...ANSWERS, owners: [{ ...ANSWERS.owners[0]!, ssn: null, itin: "9876" }] };
  expect(lines(none)).toContain("ITIN: on file, ending 9876");
});

test("the certification is the spec's sentence and adds no duty (EN674 M5), with the words under the sign button", () => {
  expect(CERTIFICATION).toBe("The facts above are true and complete to the best of my knowledge.");
  expect(NOT_AN_APPROVAL).toBe("This is an application, not an approval. Each lender decides on its own and states its own terms.");
  expect(lines()).toContain(CERTIFICATION);
  expect(lines()).toContain(NOT_AN_APPROVAL);
});

test("it names the broker business only: no tool, vendor or AI, no promise, in the words or the file", async () => {
  expect(claimProblems(lines())).toEqual([]);
  expect(vendorProblem(lines())).toBe(false);
  const { bytes } = await applicationPdf(ANSWERS, BUSINESS);
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  expect([doc.getTitle(), doc.getProducer(), doc.getCreator()]).toEqual([APPLICATION_TITLE, BUSINESS, BUSINESS]);
  expect(Buffer.from(bytes).toString("latin1")).not.toMatch(/pdf-lib|pdfme|Claude|Anthropic/i);
});

test("the same answers make the same bytes; a changed answer makes other bytes", async () => {
  const a = await applicationPdf(ANSWERS, BUSINESS);
  await new Promise((resolve) => setTimeout(resolve, 1100)); // a clock in the file would differ a second later
  const b = await applicationPdf(structuredClone(ANSWERS), BUSINESS);
  const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  expect(sha(b.bytes)).toBe(sha(a.bytes));
  expect(a.pages).toBeGreaterThanOrEqual(1);
  const changed = await applicationPdf({ ...ANSWERS, need: { ...ANSWERS.need, amountCents: 6_000_100 } }, BUSINESS);
  expect(sha(changed.bytes)).not.toBe(sha(a.bytes));
});

// EN674 M4: "changed since signed" compares these bytes, so any change to them (the words, composePdf, formatMoney, formatPhone, a pdf-lib
// upgrade) flips every signed application's state; this pin makes such a change fail here first, so it is made on purpose
test("golden: these answers make exactly these bytes", async () => {
  const { bytes } = await applicationPdf(ANSWERS, BUSINESS);
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(GOLDEN_SHA256);
});

test("missing answers read Not given; nothing is invented", () => {
  const empty: ApplicationAnswers = {
    business: { legalName: null, dba: null, entityType: null, industry: null, state: null, startedOn: null, ein: null },
    owners: [{ name: "Dana Reyes", email: null, phone: null, percent: null, applicant: true, ssn: null, itin: null }],
    need: { amountCents: null, product: null, useOfFunds: null, neededBy: null },
    stated: { monthlySalesCents: null, existingAdvances: null, creditRange: null },
  };
  const text = lines(empty);
  expect(text).toContain("Legal name: Not given");
  expect(text).toContain("Amount: Not given");
  expect(text).toContain("Dana Reyes (applicant): share not given");
  expect(text).toContain("EIN: not on file");
  expect(text).not.toContain("Doing business as"); // an optional answer left out is not a line
});

test("the answers are read from the deal, the applicant, the company's other owners and the numbers on file", () => {
  const answers = applicationAnswers({
    deal: {
      custom: {
        entity_type: "LLC", industry: "Bakery", state: "NY", business_started_on: "2019-03-01", monthly_revenue_stated: 4_200_000, existing_advances: 1,
        credit_range_stated: "650-699", amount_requested: 6_000_000, use_of_funds: "A second oven", needed_by: "2026-12-01", product: "Term loan",
      },
    },
    applicant: { id: 11, first_name: "Dana", last_name: "Reyes", email: "dana@example.test", phone: "+12125550142", custom: { ownership_percent: 60 } },
    company: { name: "Dee Bakery LLC", custom: { dba: "Dee's" } },
    others: [
      { id: 12, first_name: "Sam", last_name: "Reyes", email: "sam@example.test", phone: null, custom: { ownership_percent: 40 } },
      { id: 13, first_name: "Pat", last_name: "Clerk", email: "pat@example.test", phone: null, custom: {} }, // not an owner: no share
    ],
    values: [
      { contact_id: 11, kind: "ssn", last4: "1234" },
      { contact_id: 11, kind: "ein", last4: "4321" },
      { contact_id: 11, kind: "dob", last4: "1990" }, // a date of birth is never printed
    ],
  });
  expect(answers).toEqual(ANSWERS);
});

test("the deal page's state: none, sent and unsigned, signed, changed since signed", () => {
  const signed = { id: 1, status: "signed", original_sha256: "\\xaa", signed_at: "2026-11-01T00:00:00Z", sent_by: null };
  const open = { id: 2, status: "sent", original_sha256: "\\xbb", signed_at: null, sent_by: "user-1" as string | null };
  expect(applicationState([], "aa")).toEqual({ state: "none", requestId: null });
  expect(applicationState([{ ...open, status: "voided" }], "aa")).toEqual({ state: "none", requestId: null });
  expect(applicationState([open], "bb")).toEqual({ state: "sent", requestId: 2 });
  expect(applicationState([{ ...open, status: "viewed" }], "bb")).toEqual({ state: "sent", requestId: 2 });
  expect(applicationState([signed], "aa")).toEqual({ state: "signed", requestId: 1 });
  expect(applicationState([signed], "cc")).toEqual({ state: "changed", requestId: 1 });
  // Sign again (the staff send once more): the newer request waits for its signature
  expect(applicationState([signed, open], "cc")).toEqual({ state: "sent", requestId: 2 });
  // an older open request does not hide a newer signature
  expect(applicationState([{ ...open, id: 0 }, signed], "aa")).toEqual({ state: "signed", requestId: 1 });
  // EN674 M3: a request the portal made and never signed (a failure; no email, a token nobody holds) is not "sent and unsigned"
  expect(applicationState([{ ...open, sent_by: null }], "bb")).toEqual({ state: "none", requestId: null });
  expect(applicationState([signed, { ...open, sent_by: null }], "aa")).toEqual({ state: "signed", requestId: 1 });
});
