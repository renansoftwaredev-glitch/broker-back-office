import { expect, test } from "vitest";
import { clientCopyProblem } from "@/lib/automation/content";
import { STARTER_KINDS, starterDocument, STARTER_TEXT } from "@/lib/partners/documents";
import { fieldsSchema, signersWithoutSignature } from "@/lib/signing/fields";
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
    });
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
