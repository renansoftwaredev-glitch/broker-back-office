import { expect, test } from "vitest";
import { PLACEHOLDERS } from "@/lib/automation/placeholders";
import {
  dateSignedText, FIELD_KINDS, fieldName, fieldSchema, fieldsForSigner, fieldsSchema, initialsOf, isNumberValue, MAX_FIELDS, missingPrefill, missingRequired,
  MIN_TEXT_BOX, minTextWidth, PREFILL_KEYS, prefillValues, signersWithoutSignature, tooNarrowToPrint, tooNarrowWords, tooSmallToPrint, tooSmallWords,
} from "@/lib/signing/fields";

const box = { page: 1, x: 0.1, y: 0.2, w: 0.3, h: 0.05 };
const field = (over: Record<string, unknown> = {}) => ({ signer_position: 1, kind: "signature", ...box, required: true, ...over });
const words = (value: unknown) => {
  const parsed = fieldSchema.safeParse(value);
  return parsed.success ? null : parsed.error.issues.map((i) => i.message);
};

test("limits: 100 fields, 10 signers, boxes inside the page", () => {
  expect(MAX_FIELDS).toBe(100);
  expect(FIELD_KINDS).toEqual(["signature", "initials", "name", "date_signed", "text", "checkbox", "number", "dropdown", "radio"]);
  expect(words(field())).toBeNull();
  expect(fieldsSchema.safeParse(Array.from({ length: 100 }, () => field())).success).toBe(true);
  expect(fieldsSchema.safeParse(Array.from({ length: 101 }, () => field())).success).toBe(false);
  expect(words(field({ signer_position: 11 }))).not.toBeNull();
  expect(words(field({ signer_position: 0 }))).not.toBeNull();
  expect(words(field({ page: 0 }))).not.toBeNull();
  expect(words(field({ x: 0.8, w: 0.3 }))).toEqual(["Keep the field inside the page"]);
  expect(words(field({ y: 0.99, h: 0.05 }))).toEqual(["Keep the field inside the page"]);
  expect(words(field({ x: -0.01 }))).not.toBeNull();
  expect(words(field({ kind: "stamp" }))).not.toBeNull();
  // a field is stored to 5 decimal places and never spills over the edge by rounding
  const parsed = fieldSchema.parse(field({ x: 0.333333333, w: 0.666666667 }));
  expect(parsed.x).toBe(0.33333);
  expect(parsed.x + parsed.w).toBeLessThanOrEqual(1);
  // a prefilled value is for a text field only, and only from the list
  expect(words(field({ kind: "text", prefill: "contact.first_name" }))).toBeNull();
  expect(words(field({ kind: "signature", prefill: "contact.first_name" }))).toEqual(["Only a text field can be filled in from the record"]);
  expect(words(field({ kind: "text", prefill: "contact.ssn" }))).not.toBeNull();
  expect(words(field({ kind: "text", label: "x".repeat(81) }))).toEqual(["Use 80 characters or fewer"]);
});

// Task ES-2a (item 10)
test("a dropdown and a radio group carry 1 to 20 options, each 1 to 80 characters, no two the same; other kinds keep none", () => {
  expect(fieldSchema.parse(field({ kind: "dropdown", options: [" Small ", "Large"] })).options).toEqual(["Small", "Large"]);
  expect(fieldSchema.parse(field({ kind: "radio", options: ["Card"] })).options).toEqual(["Card"]);
  expect(words(field({ kind: "dropdown" }))).toEqual(["Give the list at least one option"]);
  expect(words(field({ kind: "radio", options: [] }))).toEqual(["Give the list at least one option"]);
  expect(words(field({ kind: "dropdown", options: Array.from({ length: 21 }, (_, i) => `Option ${i}`) }))).toEqual(["Use at most 20 options"]);
  expect(words(field({ kind: "dropdown", options: ["x".repeat(81)] }))).toEqual(["Use 80 characters or fewer for each option"]);
  expect(words(field({ kind: "dropdown", options: ["Yes", "yes"] }))).toEqual(["Use each option once"]);
  expect(words(field({ kind: "dropdown", options: ["  "] }))).toEqual(["Leave no option empty"]);
  expect(words(field({ kind: "dropdown", options: ["Tab\there"] }))).toEqual(["Leave out line breaks and special characters"]);
  expect(fieldSchema.parse(field({ kind: "text", options: ["ignored"] })).options).toBeNull();
  expect(fieldSchema.parse(field({ kind: "number" })).options).toBeNull();
});

test("a number is an optional minus, digits and an optional decimal part, at most 15 digits, with no separators", () => {
  for (const ok of ["0", "1250", "-12.5", "0.75", "123456789012345", "-1234567890.12345"]) expect(isNumberValue(ok), ok).toBe(true);
  for (const bad of ["", "1,250", "1 250", "+5", "1e5", ".5", "5.", "--1", "1.2.3", "1234567890123456", "12a", "١٢"]) expect(isNumberValue(bad), bad).toBe(false);
});

test("ES-2a fix round 1 (item 13): a number the database's masking would change (a card's: Amex, Diners, Luhn-valid) is no number", () => {
  for (const card of ["378282246310005", "-371449635398431", "30569309025904", "30569309025904.5"]) expect(isNumberValue(card), card).toBe(false);
  // the same lengths and prefixes failing Luhn, and a 15-digit number of no network, stay numbers
  for (const ok of ["378282246310006", "30569309025905", "123456789012345", "999999999999999"]) expect(isNumberValue(ok), ok).toBe(true);
});

test("ES-2a fix round 1 (item 6): a box that prints text must hold one line at 6 pt (8 points tall); a checkbox may be smaller", () => {
  expect(MIN_TEXT_BOX).toBe(8);
  for (const kind of ["signature", "initials", "name", "date_signed", "text", "number", "dropdown", "radio"] as const) {
    expect(tooSmallToPrint(kind, 7.9), kind).toBe(true);
    expect(tooSmallToPrint(kind, 8), kind).toBe(false);
  }
  expect(tooSmallToPrint("checkbox", 4)).toBe(false);
  expect(tooSmallWords({ kind: "text", page: 2, label: "Company" })).toBe(
    '"Company, page 2" is too small to print a line of text. Make it at least 8 points tall (about 3 mm).',
  );
});

// ES-2a fix round 1b, raised in fix round 2 (I2): one character at 6 pt (8 points; a typed signature 12, the script face), a name 72 points,
// initials 30, a date-signed box the longest date ("September 30, 2026", 56.4 points at 6 pt) and its padding: 61
test("fix round 2: the send floors: one character (8, a signature 12), a name 72, initials 30, the longest date 61", () => {
  for (const [kind, floor] of [["text", 8], ["number", 8], ["dropdown", 8], ["radio", 8], ["signature", 12], ["name", 72], ["initials", 30], ["date_signed", 61]] as const) {
    expect(minTextWidth(kind), kind).toBe(floor);
    expect(tooNarrowToPrint(kind, floor - 0.1), kind).toBe(true);
    expect(tooNarrowToPrint(kind, floor), kind).toBe(false);
  }
  expect(tooNarrowToPrint("checkbox", 2)).toBe(false);
  expect(tooNarrowWords({ kind: "text", page: 2, label: "Company" })).toBe(
    '"Company, page 2" is too narrow to print one character. Make it at least 8 points wide (about 3 mm).',
  );
  expect(tooNarrowWords({ kind: "name", page: 1 })).toBe('"Name, page 1" is too narrow to print a name. Make it at least 72 points wide (about 25 mm).');
  expect(tooNarrowWords({ kind: "initials", page: 1 })).toBe('"Initials, page 1" is too narrow to print initials. Make it at least 30 points wide (about 11 mm).');
  expect(tooNarrowWords({ kind: "date_signed", page: 3 })).toBe('"Date signed, page 3" is too narrow to print the date. Make it at least 61 points wide (about 22 mm).');
});

test("missingRequired lists empty required text and checkbox fields only", () => {
  const fields = [
    { id: 1, kind: "signature", required: true },
    { id: 2, kind: "text", required: true },
    { id: 3, kind: "text", required: false },
    { id: 4, kind: "checkbox", required: true },
    { id: 5, kind: "date_signed", required: true },
    { id: 6, kind: "text", required: true, prefill: "contact.email" }, // filled from the record at send, never by the signer
    { id: 7, kind: "checkbox", required: true },
  ] as const;
  expect(missingRequired(fields, {})).toEqual([2, 4, 7]);
  expect(missingRequired(fields, { 2: "Acme", 4: "yes", 7: "" })).toEqual([7]);
  expect(missingRequired(fields, { 2: "   ", 4: "yes", 7: "yes" })).toEqual([2]);
  expect(missingRequired(fields, { 2: "Acme", 4: "yes", 7: "yes" })).toEqual([]);
  // Task ES-2a (item 10): a required number, dropdown or radio group too
  const more = [{ id: 8, kind: "number", required: true }, { id: 9, kind: "dropdown", required: true }, { id: 10, kind: "radio", required: false }] as const;
  expect(missingRequired(more, {})).toEqual([8, 9]);
  expect(missingRequired(more, { 8: "3", 9: "Small" })).toEqual([]);
});

test("every prefill key has a placeholder resolver", () => {
  expect(PREFILL_KEYS).toEqual(["contact.first_name", "contact.last_name", "contact.email", "opportunity.name", "opportunity.value", "business.name", "business.address", "business.phone"]);
  for (const key of PREFILL_KEYS) expect(Object.hasOwn(PLACEHOLDERS, key), key).toBe(true);
  const ctx = {
    client: { name: "Bright Plumbing", timezone: "America/Chicago", booking_url: null, review_url: null },
    location: { phone: "+15125550100", address: "1 Main St" },
    contact: { first_name: "Ann", last_name: "Lee", email: "ann@example.com" },
    opportunity: { name: "Annual plan", value_cents: 466000 },
    appointment: null, invoice: null, owner: null, drafts: {}, event: {}, vars: {},
  };
  const fields = PREFILL_KEYS.map((prefill) => ({ kind: "text" as const, prefill, required: true }));
  expect(prefillValues(fields, ctx)).toEqual({
    "contact.first_name": "Ann", "contact.last_name": "Lee", "contact.email": "ann@example.com", "opportunity.name": "Annual plan",
    "opportunity.value": "$4,660.00", "business.name": "Bright Plumbing", "business.address": "1 Main St", "business.phone": "+15125550100",
  });
  // no deal: its values are missing, and a required field without its value is named
  const none = prefillValues(fields, { ...ctx, opportunity: null });
  expect(none["opportunity.name"]).toBeUndefined();
  expect(missingPrefill(fields, none)).toEqual(["opportunity.name", "opportunity.value"]);
  expect(missingPrefill([{ prefill: "opportunity.name", required: false }], none)).toEqual([]);
});

test("each signer sees their own fields in page order, named in words", () => {
  const fields = [
    { id: 1, signer_position: 2, kind: "signature", page: 1, x: 0.1, y: 0.1, label: null },
    { id: 2, signer_position: 1, kind: "initials", page: 2, x: 0.5, y: 0.1, label: null },
    { id: 3, signer_position: 1, kind: "text", page: 1, x: 0.5, y: 0.6, label: "Company name" },
    { id: 4, signer_position: 1, kind: "signature", page: 1, x: 0.1, y: 0.6, label: null },
  ];
  expect(fieldsForSigner(fields, 1).map((f) => f.id)).toEqual([4, 3, 2]);
  expect(fieldsForSigner(fields, 1).map(fieldName)).toEqual(["Signature, page 1", "Company name, page 1", "Initials, page 2"]);
  expect(signersWithoutSignature(fields, 2)).toEqual([]);
  expect(signersWithoutSignature(fields.filter((f) => f.id !== 1), 2)).toEqual([2]);
  expect(signersWithoutSignature([], 2)).toEqual([]); // no fields at all: the signature page, as before
});

test("initials and the date signed are made from the signing itself", () => {
  expect(initialsOf(" ann  marie lee ")).toBe("AML");
  expect(initialsOf("Émile Zola")).toBe("ÉZ");
  expect(initialsOf("a b c d e f g")).toBe("ABCDE");
  // EN155 N2: an astral fifth initial is kept whole, never cut to a lone surrogate the database refuses
  expect(initialsOf("a b c d 😀x f")).toBe("ABCD😀");
  expect(initialsOf("𝐀nn 𝐁ell")).toBe("𝐀𝐁");
  expect(dateSignedText(new Date("2026-10-14T03:00:00Z"), "America/Chicago")).toBe("October 13, 2026");
});

// ES-2b fix round 1 (security M2): another signer's page shows a value from the record, and the entries of signers who signed; never the
// entries of a group mate who has not signed yet (signing_field_fill writes them before the signing, so they can still change or fail)
test("another signer's page shows values from the record and signed signers' entries only", async () => {
  const { shownToOthers } = await import("@/lib/signing/fields");
  const signed = new Set([1]);
  expect(shownToOthers({ value: "Lee Co", prefill: null, signer_position: 1 }, 2, signed)).toBe(true); // signer 1 signed
  expect(shownToOthers({ value: "Bo Co", prefill: null, signer_position: 3 }, 2, signed)).toBe(false); // a mate still signing
  expect(shownToOthers({ value: "ann@example.com", prefill: "contact.email", signer_position: 3 }, 2, signed)).toBe(true); // from the record
  expect(shownToOthers({ value: "mine", prefill: null, signer_position: 2 }, 2, new Set([2]))).toBe(false); // the signer's own: in the form
  expect(shownToOthers({ value: null, prefill: null, signer_position: 1 }, 2, signed)).toBe(false);
});
