import { createHash } from "node:crypto";
import { decodePDFRawStream, PDFArray, PDFDocument, type PDFRawStream } from "@pdfme/pdf-lib";
import { expect, test } from "vitest";
import {
  answersJson,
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
const NO_HOME = { street: null, city: null, state: null, zip: null };
const ANSWERS: ApplicationAnswers = {
  business: {
    legalName: "Dee Bakery LLC", dba: "Dee's", entityType: "LLC", industry: "Bakery", state: "NY", startedOn: "2019-03-01", ein: "4321",
    address: { street: "40 Mott Street", city: "New York", state: "NY", zip: "10013" }, phone: "+12125550100", website: "deebakery.com", formedIn: "DE",
  },
  owners: [
    {
      contactId: 11, first: "Dana", name: "Dana Reyes", email: "dana@example.test", phone: "+12125550142", percent: 60, applicant: true, ssn: "1234", itin: null,
      home: { street: "8 Elm Place", city: "Brooklyn", state: "NY", zip: "11201" }, homePhone: "+17185550123",
    },
    { contactId: 12, first: "Sam", name: "Sam Reyes", email: "sam@example.test", phone: null, percent: 40, applicant: false, ssn: null, itin: null, home: NO_HOME, homePhone: null },
  ],
  need: { amountCents: 6_000_000, product: "Term loan", useOfFunds: "A second oven", neededBy: "2026-12-01" },
  stated: {
    monthlySalesCents: 4_200_000, existingAdvances: 1, creditRange: "650-699", annualSalesCents: 50_400_000, cardSalesCents: 1_500_000, seasonal: false,
    advances: [{ lender: "Summit Ridge Capital", balanceCents: 1_420_000, paymentCents: 38_900, every: "daily" }],
  },
  place: { type: "Rent", current: true, paymentCents: 450_000, landlord: "Mott Realty", landlordContact: "Ann Mott", landlordPhone: "+12125550199" },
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
// F2-C1 changed the words on purpose (the new questions, §6.2): every application signed before it reads "changed since signed". Its
// fix round 1 (EN897 M4) changed them again on purpose: the payment reads "a business day", and the state line goes when the address shows it
const GOLDEN_SHA256 = "4b930f1777927e4f61b70b72d7bfc044efe2f0d727c9603f1f68911802b01a65";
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

// Task F2-C1 (funding F-2 spec §6.2, §6.6): the new questions in the sections they belong to, in Trifecta's own words
test("F2-C1: the address, phones, website, state formed, sales, place of business, seasonal and the advances listed", () => {
  const text = lines();
  const within = (heading: string, next: string) => text.slice(text.indexOf(heading), text.indexOf(next));
  const business = within("The business", "Owners and shares");
  expect(business).toContain("Business address: 40 Mott Street, New York, NY 10013");
  expect(business).toContain("Business phone: (212) 555-0100");
  expect(business).toContain("Website: deebakery.com");
  expect(business).toContain("State where the business was formed: DE");
  // EN897 M4: the address shows the state, so no separate state line
  expect(business).not.toMatch(/^State: |State the business is in/m);
  const owners = within("Owners and shares", "What you need");
  expect(owners).toContain("Home address: 8 Elm Place, Brooklyn, NY 11201");
  expect(owners).toContain("Home phone: (718) 555-0123");
  expect(owners.match(/Home address/g)).toHaveLength(1); // another owner's only once given (F2-C2 asks them)
  const told = within("What you told us", "Place of business");
  expect(told).toContain("Sales in the last 12 months, as you told us: $504,000.00");
  expect(told).toContain("Card sales in a typical month, as you told us: $15,000.00");
  expect(told).toContain("Seasonal sales: No");
  expect(told).toContain("Loan or advance: Summit Ridge Capital, $14,200.00 still owed, $389.00 a business day"); // EN897 M4
  const place = within("Place of business", "Certification");
  expect(place).toContain("Place of business: Rented");
  expect(place).toContain("Payments up to date: Yes");
  expect(place).toContain("Monthly rent or mortgage payment: $4,500.00");
  expect(place).toContain("Landlord or mortgage company: Mott Realty (Ann Mott, (212) 555-0199)");
  expect(claimProblems(text)).toEqual([]);
});

test("F2-C1: Neither asks nothing more; a mortgage reads as one; a row with no payment says only what is owed", () => {
  const neither = lines({ ...ANSWERS, place: { type: "Neither", current: null, paymentCents: null, landlord: null, landlordContact: null, landlordPhone: null } });
  expect(neither).toContain("Place of business: Neither");
  expect(neither).not.toMatch(/Payments up to date|Monthly rent or mortgage payment|Landlord or mortgage company/);
  const mortgage = lines({ ...ANSWERS, place: { ...ANSWERS.place, type: "Mortgage", current: false, landlord: "Harbor Bank", landlordContact: null, landlordPhone: null } });
  expect(mortgage).toContain("Place of business: Has a mortgage");
  expect(mortgage).toContain("Payments up to date: No");
  expect(mortgage).toContain("Landlord or mortgage company: Harbor Bank\n");
  const owed = lines({ ...ANSWERS, stated: { ...ANSWERS.stated, advances: [{ lender: "Cedar Funding", balanceCents: 500_000, paymentCents: null, every: null }] } });
  expect(owed).toContain("Loan or advance: Cedar Funding, $5,000.00 still owed\n");
});

// EN918 (M6): with the client's rows listed, the count line counts them (the stated count says only "2 or more"); without any, the count
// as stated
test("F2-D: the advances count is the rows listed, when there are any", () => {
  const row = (lender: string) => ({ lender, balanceCents: 100_000, paymentCents: null, every: null });
  const three = lines({ ...ANSWERS, stated: { ...ANSWERS.stated, existingAdvances: 2, advances: [row("A"), row("B"), row("C")] } });
  expect(three).toContain("Advances you have now, as you told us: 3\n");
  const none = lines({ ...ANSWERS, stated: { ...ANSWERS.stated, existingAdvances: 2, advances: [] } });
  expect(none).toContain("Advances you have now, as you told us: 2 or more\n");
});

test("identity numbers read on file, ending 1234, and never a full number", async () => {
  const text = lines();
  expect(text).toContain("SSN: on file, ending 1234");
  expect(text).toContain("EIN: on file, ending 4321");
  const pdf = await drawnText((await applicationPdf(ANSWERS, BUSINESS)).bytes);
  expect(pdf).toContain("ending 1234");
  // no run of five digits or more anywhere on the pages, but a ZIP code after its state (F2-C1 prints the addresses)
  const noZip = (t: string) => t.replace(/\b[A-Z]{2}\s+\d{5}(-\d{4})?\b/g, "");
  expect(noZip(pdf)).not.toMatch(/\d{5,}/);
  // only a last 4 is ever taken in: anything else reads as not given
  const leaked = { ...ANSWERS, owners: [{ ...ANSWERS.owners[0]!, ssn: "123456789" }], business: { ...ANSWERS.business, ein: "12-3456789" } };
  expect(noZip(lines(leaked))).not.toMatch(/\d{5,}|3456789/);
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
    business: { legalName: null, dba: null, entityType: null, industry: null, state: null, startedOn: null, ein: null, address: NO_HOME, phone: null, website: null, formedIn: null },
    owners: [{ name: "Dana Reyes", email: null, phone: null, percent: null, applicant: true, ssn: null, itin: null, home: NO_HOME, homePhone: null }],
    need: { amountCents: null, product: null, useOfFunds: null, neededBy: null },
    stated: { monthlySalesCents: null, existingAdvances: null, creditRange: null, annualSalesCents: null, cardSalesCents: null, seasonal: null, advances: [] },
    place: { type: null, current: null, paymentCents: null, landlord: null, landlordContact: null, landlordPhone: null },
  };
  const text = lines(empty);
  expect(text).toContain("Legal name: Not given");
  expect(text).toContain("Amount: Not given");
  expect(text).toContain("Dana Reyes (applicant): share not given");
  expect(text).toContain("EIN: not on file");
  expect(text).not.toContain("Doing business as"); // an optional answer left out is not a line
  // F2-C1 (§6.6): a deal from before v19 prints the new questions as Not given
  for (const line of [
    "Business address: Not given", "Business phone: Not given", "Website: Not given", "State where the business was formed: Not given", "Home address: Not given",
    "Sales in the last 12 months, as you told us: Not given", "Card sales in a typical month, as you told us: Not given", "Seasonal sales: Not given",
    "Place of business: Not given",
  ]) {
    expect(text, line).toContain(line);
  }
  expect(text).not.toMatch(/Home phone|Loan or advance:|Payments up to date/);
});

test("the answers are read from the deal, the applicant, the company's other owners and the numbers on file", () => {
  const answers = applicationAnswers({
    deal: {
      custom: {
        entity_type: "LLC", industry: "Bakery", state: "NY", business_started_on: "2019-03-01", monthly_revenue_stated: 4_200_000, existing_advances: 1,
        credit_range_stated: "650-699", amount_requested: 6_000_000, use_of_funds: "A second oven", needed_by: "2026-12-01", product: "Term loan",
        annual_revenue_stated: 50_400_000, monthly_card_sales_stated: 1_500_000, seasonal_business: false, property_type: "Rent", property_current: true,
        property_payment: 450_000, landlord_name: "Mott Realty", landlord_contact: "Ann Mott", landlord_phone: "+12125550199",
        // F2-D: a key step 2 wrote before the advances had their table is never read
        advances_stated: [{ lender: "Old Lender", balance_cents: 1, as_of: "2026-11-01" }],
      },
    },
    // F2-D (§7.2): the advances are the deal's rows the client stated; a row from the statements, a lender or our funding is not an answer
    advances: [
      { lender_name: "Summit Ridge Capital", balance_cents: 1_420_000, payment_cents: 38_900, payment_every: "daily", source: "client" },
      { lender_name: "CEDAR FUNDING", balance_cents: null, payment_cents: 21_000, payment_every: "daily", source: "statements" },
      { lender_name: "Harbor Capital", balance_cents: 8_100_000, payment_cents: 60_000, payment_every: "daily", source: "funded_here" },
    ],
    applicant: {
      id: 11, first_name: "Dana", last_name: "Reyes", email: "dana@example.test", phone: "+12125550142",
      custom: { ownership_percent: 60, home_street: "8 Elm Place", home_city: "Brooklyn", home_state: "NY", home_zip: "11201", home_phone: "+17185550123" },
    },
    company: {
      name: "Dee Bakery LLC", domain: "deebakery.com",
      custom: { dba: "Dee's", business_street: "40 Mott Street", business_city: "New York", business_state: "NY", business_zip: "10013", location_phone: "+12125550100", incorporation_state: "DE" },
    },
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

// EN897 M4: how often an advance is paid, in the application's own words; the state line only where the address does not show it
test("EN897 M4: a payment reads a business day, a week, every 2 weeks, a month; the state stands alone only without an address", () => {
  const every = (e: string) =>
    lines({ ...ANSWERS, stated: { ...ANSWERS.stated, advances: [{ lender: "Cedar Funding", balanceCents: 500_000, paymentCents: 21_000, every: e }] } });
  expect(every("daily")).toContain("Loan or advance: Cedar Funding, $5,000.00 still owed, $210.00 a business day");
  expect(every("weekly")).toContain("$210.00 a week");
  expect(every("every_2_weeks")).toContain("$210.00 every 2 weeks");
  expect(every("monthly")).toContain("$210.00 a month");
  const noAddress = lines({ ...ANSWERS, business: { ...ANSWERS.business, address: { street: null, city: null, state: null, zip: null } } });
  expect(noAddress).toContain("State the business is in: NY");
  expect(noAddress).toContain("Business address: Not given");
});

// Task F2-C2 (funding F-2 spec §6.3, §15): each owner with 20% or more signs their own copy of the same application, "Signature of {name}",
// role Owner; each copy shows only its own signer's last 4, the other owners' numbers (and, on an owner's copy, the business's EIN) "on file"
const WITH_SAM = { ...ANSWERS, owners: [ANSWERS.owners[0]!, { ...ANSWERS.owners[1]!, ssn: "5678", home: { street: "2 Oak Lane", city: "Queens", state: "NY", zip: "11375" } }] };
test("F2-C2: the applicant's copy shows the applicant's last 4 only; another owner's number reads on file", () => {
  const text = applicationText(WITH_SAM, BUSINESS).join("\n");
  expect(text).toContain("SSN: on file, ending 1234");
  expect(text).toContain("EIN: on file, ending 4321");
  expect(text).not.toContain("5678");
  expect(text).toMatch(/Sam Reyes: 40%[\s\S]*SSN: on file\n/);
  expect(text).toContain("Signature of Dana Reyes");
});

test("F2-C2: an owner's copy is signed by that owner and shows only that owner's last 4", async () => {
  const text = applicationText(WITH_SAM, BUSINESS, 12).join("\n");
  expect(text).toContain("Signature of Sam Reyes");
  expect(text).not.toContain("Signature of Dana Reyes");
  expect(text).toContain("SSN: on file, ending 5678");
  expect(text).not.toContain("1234");
  expect(text).not.toContain("4321"); // the business's EIN is the applicant's to see
  expect(text).toContain("EIN: on file\n");
  expect(text).toContain("Home address: 2 Oak Lane, Queens, NY 11375");
  const pdf = await drawnText((await applicationPdf(WITH_SAM, BUSINESS, 12)).bytes);
  expect(pdf).toContain("Signature of Sam Reyes");
  expect(pdf).not.toContain("ending 1234");
  // an owner with no number on file signs a copy that says so; a contact who is not on the application signs nothing of their own
  expect(applicationText(ANSWERS, BUSINESS, 12).join("\n")).toContain("SSN: not on file");
  // EN908 (I1): a signer who is not an owner on the application has no copy: never the applicant's in its place
  expect(() => applicationText(ANSWERS, BUSINESS, 99)).toThrow(expect.objectContaining({ code: "NOT_FOUND" }));
  await expect(applicationPdf(ANSWERS, BUSINESS, 99)).rejects.toMatchObject({ code: "NOT_FOUND" });
});

// C575 (EN897's carry): "changed since signed" reads the answers, not the PDF's bytes: the digest is of the stable JSON of the answers, null
// and empty values dropped, so a wording change never flags it and a new field counts only once it holds a value
test("C575: the answers' stable JSON drops null and empty values and does not depend on key order", () => {
  const json = answersJson(ANSWERS);
  expect(json).not.toMatch(/null|""|\[\]|\{\}/);
  const reordered = { place: ANSWERS.place, stated: ANSWERS.stated, need: ANSWERS.need, owners: ANSWERS.owners, business: ANSWERS.business };
  expect(answersJson(reordered as ApplicationAnswers)).toBe(json);
  // a field added with no value is the same answers; once it holds one, it is not
  const added = { ...ANSWERS, business: { ...ANSWERS.business, fax: null, tags: [], extra: {} } } as unknown as ApplicationAnswers;
  expect(answersJson(added)).toBe(json);
  expect(answersJson({ ...ANSWERS, business: { ...ANSWERS.business, fax: "+12125550111" } } as unknown as ApplicationAnswers)).not.toBe(json);
  // false and 0 are answers
  expect(answersJson({ ...ANSWERS, stated: { ...ANSWERS.stated, seasonal: null } })).not.toBe(json);
  expect(answersJson({ ...ANSWERS, stated: { ...ANSWERS.stated, existingAdvances: 0 } })).not.toBe(json);
});

test("C575: a request with answers_sha256 compares the answers, one without it the PDF bytes", () => {
  const signed = { id: 1, status: "signed", original_sha256: "\\xaa", answers_sha256: "\\xdd", signed_at: "2026-11-01T00:00:00Z", sent_by: null };
  // the wording changed (other bytes), the answers did not: still signed
  expect(applicationState([signed], "cc", "dd")).toEqual({ state: "signed", requestId: 1 });
  expect(applicationState([signed], "aa", "ee")).toEqual({ state: "changed", requestId: 1 });
  // signed before C575: the bytes, as before
  expect(applicationState([{ ...signed, answers_sha256: null }], "aa", "ee")).toEqual({ state: "signed", requestId: 1 });
  expect(applicationState([{ ...signed, answers_sha256: null }], "cc", "dd")).toEqual({ state: "changed", requestId: 1 });
});

// EN908 (I3, the controller's ruling): an owner's copy never presents the applicant's personal answers as the owner's own, nor shows other
// people's private details. The business facts and the owners' names and shares stay.
const SAM_HOME = { street: "2 Oak Lane", city: "Queens", state: "NY", zip: "11375" };
const BOTH = { ...ANSWERS, owners: [ANSWERS.owners[0]!, { ...ANSWERS.owners[1]!, ssn: "5678", home: SAM_HOME, homePhone: "+17185550188" }] };
test("EN908 I3: an owner's copy says whose answers they are, leaves the applicant's credit range off, and reads others' homes on file", () => {
  const text = applicationText(BOTH, BUSINESS, 12).join("\n");
  expect(text).toContain(`${BUSINESS} prepared this application from Dana Reyes's answers.`);
  expect(text).not.toContain("your answers");
  expect(text).not.toContain("as you told us");
  expect(text).toContain("Sales in the last 12 months, as Dana told us: $504,000.00");
  expect(text).toContain("Monthly sales, as Dana told us: $42,000.00");
  expect(text).toContain("What Dana told us");
  expect(text).toContain("What the business needs");
  expect(text).not.toContain("Credit score range");
  expect(text).not.toContain("650-699");
  // the applicant's home address and phone are hers: "on file" on Sam's copy, as her last 4; his own read in full
  expect(text).toMatch(/Dana Reyes \(applicant\): 60%\n[^\n]*\nHome address: on file\nHome phone: on file\nSSN: on file\n/);
  expect(text).not.toContain("8 Elm Place");
  expect(text).not.toContain("(718) 555-0123");
  expect(text).toContain("Home address: 2 Oak Lane, Queens, NY 11375");
  expect(text).toContain("Home phone: (718) 555-0188");
  // the business facts and the owners' names and shares stay
  for (const line of ["Legal name: Dee Bakery LLC", "Business address: 40 Mott Street, New York, NY 10013", "Dana Reyes (applicant): 60%", "Sam Reyes: 40%", "Amount: $60,000.00"]) {
    expect(text).toContain(line);
  }
});

test("EN908 I3: the applicant's own copy reads another owner's home address and phone on file, as his last 4", () => {
  const text = applicationText(BOTH, BUSINESS).join("\n");
  expect(text).toContain(`${BUSINESS} prepared this application from your answers.`);
  expect(text).toContain("Credit score range, as you told us: 650-699");
  expect(text).toMatch(/Sam Reyes: 40%\nsam@example.test\nHome address: on file\nHome phone: on file\nSSN: on file\n/);
  expect(text).not.toContain("2 Oak Lane");
  expect(text).toContain("Home address: 8 Elm Place, Brooklyn, NY 11201");
});

// EN908 (Minor 1): each copy's digest covers what that copy reads: the applicant's leaves out the other owners' own fields (their home
// address, phone and last 4), so an owner's own step never flags the applicant's copy as changed; an owner's covers that owner's own
test("EN908 M1: an owner's own step changes the owner's digest only, never the applicant's", () => {
  const applicant = answersJson(ANSWERS);
  expect(answersJson(BOTH)).toBe(applicant);
  expect(answersJson(ANSWERS, 12)).not.toBe(answersJson(BOTH, 12));
  // the applicant's own change is everyone's change
  const moved = { ...BOTH, owners: [{ ...BOTH.owners[0]!, home: SAM_HOME }, BOTH.owners[1]!] };
  expect(answersJson(moved)).not.toBe(applicant);
  expect(answersJson(moved, 12)).toBe(answersJson(BOTH, 12)); // Sam's copy reads her home as on file either way
  expect(() => answersJson(ANSWERS, 99)).toThrow(expect.objectContaining({ code: "NOT_FOUND" }));
});
