import { expect, test } from "vitest";
import { clientCopyProblem } from "@/lib/automation/content";
import { canSendAgain, neededTemplate, openOnOtherTemplate, STARTER_KINDS, starterDocument, STARTER_TEXT } from "@/lib/partners/documents";
import { starterWords } from "@/components/funding/partner-forms";
import { fieldsSchema, signersWithoutSignature } from "@/lib/signing/fields";
import { readCjkFont } from "@/lib/signing/cjk-font";
import { checkPdf, stampSigned } from "@/lib/signing/pdf";

// The starter partner agreement and W-9 (Task 94c; spec §10): placeholders, marked for a lawyer's review, that the e-sign can send as
// templates. The taxpayer ID is never a field on them: it goes into the vault through the partner portal.

for (const kind of STARTER_KINDS) {
  test(`the starter ${kind} is a PDF the e-sign accepts, with valid fields on its last page`, async () => {
    const doc = await starterDocument(kind, "Trifecta Funding");
    const checked = await checkPdf(doc.bytes);
    expect(checked).not.toHaveProperty("error");
    const pages = (checked as { pages: number }).pages;
    expect(fieldsSchema.safeParse(doc.fields).success).toBe(true);
    expect(signersWithoutSignature(doc.fields, 1)).toEqual([]);
    expect(doc.fields.every((f) => f.page === pages && f.signer_position === 1)).toBe(true);
    // a signed copy can be made from it, every field filled (as the send action's dry run)
    await stampSigned({
      original: doc.bytes,
      title: doc.title,
      business: "Trifecta Funding",
      timeZone: "America/New_York",
      originalSha256: "0".repeat(64),
      requestRef: "1",
      signers: [{ position: 1, role: "Partner", name: "Dana Whitfield", email: "dana@example.com", method: "typed", signedAt: new Date(), opened: "shown", consent: { version: 1, sha256: "0".repeat(64) }, events: [] }],
      fields: doc.fields.map((f) => ({ ...f, signerPosition: 1, value: f.kind === "checkbox" ? "yes" : "Sample", filledAt: new Date() })),
    }, readCjkFont);
  });

  test(`the starter ${kind} is marked as a template for a lawyer's review and asks for no taxpayer ID`, async () => {
    const doc = await starterDocument(kind, "Trifecta Funding");
    expect(STARTER_TEXT[kind]("Trifecta Funding")).toMatch(/^TEMPLATE - have your lawyer review this before you use it\./);
    for (const f of doc.fields) expect(f.label ?? "").not.toMatch(/ssn|social security|taxpayer|tin\b|ein\b|identification number/i);
    expect(clientCopyProblem(doc.title)).toBeNull();
    expect(clientCopyProblem(doc.name)).toBeNull();
  });
}

test("the W-9 says where the taxpayer ID went instead of asking for it", () => {
  const text = STARTER_TEXT.w9("Trifecta Funding");
  expect(text).toMatch(/not printed on this form/);
  expect(text).toMatch(/stored encrypted/);
  expect(text).not.toMatch(/[0-9]{3}-?[0-9]{2}-?[0-9]{4}/);
});

test("the agreement makes no promise about funding and never lets a partner text an owner", () => {
  const text = STARTER_TEXT.agreement("Trifecta Funding");
  expect(text).toMatch(/never text/i);
  expect(text).not.toMatch(/guarantee/i);
  expect(text).toMatch(/Trifecta Funding/);
});

test("the agreement for a partner who earns no commission has no pay clause (EN212)", async () => {
  const text = STARTER_TEXT.unpaid_agreement("Trifecta Funding");
  expect(text).toMatch(/does not pay you for referrals/);
  expect(text).not.toMatch(/commission|W-9|taxpayer/i);
  expect((await starterDocument("unpaid_agreement", "Trifecta Funding")).name).toBe("Partner agreement, no commission (starter)");
});

// Task 94c fix round 2 (re-review R1, R2): the template a document goes from, and when staff may send one again.
const program = { agreement_template_id: 11, w9_template_id: 12, unpaid_agreement_template_id: 13 };

test("the template is the one the database picks: the W-9, else the agreement with or without commission (R1)", () => {
  expect(neededTemplate("w9", true, program)).toBe(12);
  expect(neededTemplate("agreement", true, program)).toBe(11);
  expect(neededTemplate("agreement", false, program)).toBe(13);
  expect(neededTemplate("agreement", false, { ...program, unpaid_agreement_template_id: null })).toBeNull();
  expect(neededTemplate("agreement", true, null)).toBeNull();
});

test("staff may send again when nothing was sent, it closed, it went to another person, or a signed one is the wrong version (R2)", () => {
  const sent = (status: string, template_id = 11, email = "dana@example.com") => ({ status, template_id, signerEmail: email });
  expect(canSendAgain(null, 11, "dana@example.com")).toBe(true);
  for (const closed of ["declined", "voided", "expired", "paper_requested"]) expect(canSendAgain(sent(closed), 11, "dana@example.com")).toBe(true);
  // waiting for the same person: Send again lives on the request
  expect(canSendAgain(sent("sent"), 11, "dana@example.com")).toBe(false);
  expect(canSendAgain(sent("viewed"), 11, "Dana@Example.com".toLowerCase())).toBe(false);
  // signed by the same person, on the template now needed: done
  expect(canSendAgain(sent("signed"), 11, "dana@example.com")).toBe(false);
  // (a) the person changed (Dana -> Sam): signed or still open, Sam gets his own
  expect(canSendAgain(sent("signed"), 11, "sam@example.com")).toBe(true);
  expect(canSendAgain(sent("sent"), 11, "sam@example.com")).toBe(true);
  // (b) signed the agreement without pay, now earns commission: the agreement with commission
  expect(canSendAgain(sent("signed", 13), 11, "dana@example.com")).toBe(true);
  // an open one on the old template waits: void it first (the database refuses a second open one to the same person)
  expect(canSendAgain(sent("sent", 13), 11, "dana@example.com")).toBe(false);
});

// Task 92-7
test("an open request waits when its contact's email is the sign-in email now, as the database decides (C50)", () => {
  // staff fixed the sign-in email to dana@new and the contact's email too: the same contact, its open request blocks (PD004)
  const open = { status: "sent", template_id: 11, signerEmail: "dana@old.example", contactEmail: "dana@new.example" };
  expect(canSendAgain(open, 11, "dana@new.example")).toBe(false);
  // only the sign-in email changed: another contact gets the new one, and the old one is voided
  expect(canSendAgain({ ...open, contactEmail: "dana@old.example" }, 11, "dana@new.example")).toBe(true);
});

test("an open request on another template than the one now needed says how to go on (C51)", () => {
  const open = { status: "sent", template_id: 13, signerEmail: "dana@example.com" };
  expect(openOnOtherTemplate(open, 11, "dana@example.com")).toBe(true);
  expect(openOnOtherTemplate({ ...open, template_id: 11 }, 11, "dana@example.com")).toBe(false);
  expect(openOnOtherTemplate({ ...open, status: "signed" }, 11, "dana@example.com")).toBe(false);
  expect(openOnOtherTemplate(open, null, "dana@example.com")).toBe(false);
  expect(openOnOtherTemplate(null, 11, "dana@example.com")).toBe(false);
});

test("the starter documents' message says what happened (92-6 carry)", () => {
  expect(starterWords(3)).toBe("The starter agreements and W-9 were added as templates and chosen. Have your lawyer review them before you send them.");
  expect(starterWords(1)).toBe("1 starter template was added and chosen. Have your lawyer review it before you send it.");
  expect(starterWords(0)).toBe("Nothing was added: the partner documents already have a template each.");
});

// Task 92-7 fix round 1
test("the void hint shows only when Send is not offered (m2)", () => {
  // Dana's open agreement on the old template; Sam now signs in: Send voids hers itself, so no hint
  const open = { status: "sent", template_id: 13, signerEmail: "dana@example.com", contactEmail: "dana@example.com" };
  expect(openOnOtherTemplate(open, 11, "sam@example.com")).toBe(false);
  expect(openOnOtherTemplate(open, 11, "dana@example.com")).toBe(true);
});

test("a signed W-9 with no taxpayer ID the payout gate counts can go again (m4)", () => {
  const signed = { status: "signed", template_id: 12, signerEmail: "dana@example.com" };
  expect(canSendAgain(signed, 12, "dana@example.com")).toBe(false);
  expect(canSendAgain(signed, 12, "dana@example.com", true)).toBe(true);
  // an open one still waits: the partner gives the number while it is open
  expect(canSendAgain({ ...signed, status: "sent" }, 12, "dana@example.com", true)).toBe(false);
});
