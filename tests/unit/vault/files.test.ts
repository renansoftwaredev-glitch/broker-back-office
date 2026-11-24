import { describe, expect, test } from "vitest";
import { addDays } from "@/lib/time";
import { findSensitive } from "@/lib/funding/sensitive";
import { generateDataKey, seal, unseal } from "@/lib/vault/crypto";
import {
  CLASS_LABELS, declaredType, documentContext, GRANT_UPLOAD_TYPES, isPlainText, normalizeVaultValue, OFFERED_CLASSES, openedType, sniffType, UPLOAD_TYPES, VALUE_KINDS,
  valueContext, VAULT_CLASSES, vaultFileName,
} from "@/lib/vault/files";

// One byte per character (latin1), so "\xFF" is the byte 0xFF, not UTF-8.
const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const PNG_MAGIC = "\x89PNG\r\n\x1a\n\0\0\0\rIHDR";
const HEIC_HEAD = "\0\0\0\x18ftypheic\0\0\0\0mif1heic";

test("the lists are the brief's, verbatim", () => {
  expect(VAULT_CLASSES).toEqual([
    "identity", "bank_statement", "tax_return", "credit_report", "business_document", "funding_confirmation", "lender_disclosure",
    "broker_file", "croa_document", "dispute_letter", "consent_record", "lender_agreement", "broker_kit", "contract", "grant_evidence",
  ]);
  expect(VALUE_KINDS).toEqual(["ssn", "itin", "ein", "dob", "account_number"]);
  expect(UPLOAD_TYPES).toEqual({ "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/heic": "heic" });
});

// grants Task 2 (spec §4.3): grant uploads and DOCX. Task 11 (T11-b): a DOCX is a grant upload's only, as vault_document_begin (no DOCX) and
// grant_document_begin (a PDF or a DOCX) take them, so the general vault, the client links and the grant upload each say what they take
test("knows the grant evidence class and DOCX, which only a grant upload takes", () => {
  expect(VAULT_CLASSES).toContain("grant_evidence");
  expect(CLASS_LABELS.grant_evidence).toBe("Grant evidence");
  expect(GRANT_UPLOAD_TYPES).toEqual({ "application/pdf": "pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx" });
  expect(Object.keys(UPLOAD_TYPES)).not.toContain("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  expect(vaultFileName("grant_evidence", 3, "docx")).toBe("grant-evidence-3.docx");
});

// Task 11 fix round 1: Windows without Office sends a DOCX with no type. Its name then declares it, so the zip header counts as a DOCX; the
// extraction's [Content_Types] check stays the real gate. The name never stands in for any other type.
test("declaredType: the browser's type, or DOCX for a .docx file sent with none", () => {
  const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  expect(declaredType({ type: DOCX, name: "plan.docx" })).toBe(DOCX);
  expect(declaredType({ type: "", name: "Business Plan.DOCX" })).toBe(DOCX);
  expect(declaredType({ type: "", name: "plan.pdf" })).toBe("");
  expect(declaredType({ type: "", name: "plan.docx.exe" })).toBe("");
  expect(declaredType({ type: "application/zip", name: "plan.docx" })).toBe("application/zip");
  expect(sniffType(bytes("PK\x03\x04\x14\x00\x06\x00"), declaredType({ type: "", name: "plan.docx" }))).toBe(DOCX);
  expect(sniffType(bytes("PK\x03\x04\x14\x00\x06\x00"), declaredType({ type: "", name: "plan.zip" }))).toBeNull();
});

test("the general vault upload and the lender checklist offer every class but grant evidence", () => {
  expect(OFFERED_CLASSES).not.toContain("grant_evidence");
  expect(OFFERED_CLASSES).toEqual(VAULT_CLASSES.filter((c) => c !== "grant_evidence"));
});

describe("sniffType reads the bytes", () => {
  test.each([
    ["%PDF-1.7", "application/pdf"],
    ["\xFF\xD8\xFF\xE0", "image/jpeg"],
    [PNG_MAGIC, "image/png"],
    [HEIC_HEAD, "image/heic"],
    ["GIF89a", null],
    ["<html>", null],
  ])("sniffType %#", (head, type) => {
    expect(sniffType(bytes(head))).toBe(type);
  });

  test.each(["heix", "hevc", "hevx", "mif1", "msf1"])("HEIC brand %s", (brand) => {
    expect(sniffType(bytes(`\0\0\0\x18ftyp${brand}\0\0\0\0`))).toBe("image/heic");
  });

  test.each([
    ["empty", ""],
    ["too short for the PDF magic", "%PDF"],
    ["too short for the PNG magic", "\x89PNG\r\n\x1a"],
    ["PDF magic not at the start", " %PDF-1.7"],
    ["ftyp with an AVIF brand", "\0\0\0\x18ftypavif\0\0\0\0"],
    ["ftyp with an MP4 brand", "\0\0\0\x18ftypisom\0\0\0\0"],
    ["ftyp not at byte 4", "\0\0\0ftypheic\0\0\0\0"],
    ["ftyp cut before the brand", "\0\0\0\x18ftyphe"],
    ["a script", "#!/bin/sh\n"],
    ["a Windows program", "MZ\x90\0"],
    ["a zip", "PK\x03\x04"],
  ])("refuses %s", (_, head) => {
    expect(sniffType(bytes(head))).toBeNull();
  });

  // a DOCX is a zip: its header counts only when the upload says it is a DOCX, so a zip never passes as any other type
  const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  test("a zip header is a DOCX only when the declared type is DOCX", () => {
    expect(sniffType(bytes("PK\x03\x04\x14\x00\x06\x00"), DOCX)).toBe(DOCX);
    expect(sniffType(bytes("PK\x03\x04\x14\x00\x06\x00"))).toBeNull();
    expect(sniffType(bytes("PK\x03\x04\x14\x00\x06\x00"), "application/pdf")).toBeNull();
    expect(sniffType(bytes("PK\x05\x06"), DOCX)).toBeNull(); // an empty zip's end record, not a file entry
    expect(sniffType(bytes("PK\x03"), DOCX)).toBeNull();
    expect(sniffType(bytes("%PDF-1.7"), DOCX)).toBe("application/pdf"); // the bytes still decide every other type
  });

  test("a spoofed extension changes nothing: a page named statement.pdf is refused, a PNG named scan.pdf is a PNG", () => {
    // sniffType takes only the first bytes; the name and the browser's MIME guess never reach it.
    expect(sniffType(new TextEncoder().encode("<!doctype html><script>alert(1)</script>"))).toBeNull();
    expect(sniffType(bytes(PNG_MAGIC))).toBe("image/png");
    expect(sniffType(bytes(PNG_MAGIC))).not.toBe("application/pdf");
  });
});

describe("isPlainText", () => {
  const utf8 = (s: string) => new TextEncoder().encode(s);

  test.each([
    ["a letter with tabs and Windows line ends", utf8("Equifax\r\nP.O. Box 740256\r\n\tAtlanta, GA 30374\n")],
    ["accents, symbols and emoji", utf8("José Muñoz, café, € 100 — “quoted” ✓ 😀")],
    ["a UTF-8 byte order mark", utf8("﻿Dear Experian,")],
    ["empty", new Uint8Array(0)],
    ["a zero-width joiner in an emoji", utf8("family 👨\u200d👩\u200d👧")],
    ["a zero-width non-joiner", utf8("می\u200cخواهم")],
  ])("accepts %s", (_, data) => {
    expect(isPlainText(data)).toBe(true);
  });

  test.each([
    ["a NUL", utf8("Dear\0Experian")],
    ["an escape sequence", utf8("\x1b[31mred")],
    ["a form feed", utf8("page\fbreak")],
    ["a vertical tab", utf8("a\vb")],
    ["DEL", utf8("a\x7fb")],
    ["a C1 control (NEL)", utf8("a\u0085b")],
    ["invalid UTF-8", Uint8Array.of(0x44, 0xff, 0xfe, 0x45)],
    ["an overlong encoding", Uint8Array.of(0xc0, 0xaf)],
    ["an encoded surrogate", Uint8Array.of(0xed, 0xa0, 0x80)],
    ["a cut-off character", utf8("café").subarray(0, 4)],
    ["a PDF", bytes("%PDF-1.7\n%\xE2\xE3\xCF\xD3\n")],
    ["a PNG", bytes(PNG_MAGIC)],
    ["a left-to-right embedding (U+202A)", utf8("a\u202ab")],
    ["a right-to-left embedding (U+202B)", utf8("a\u202bb")],
    ["a pop directional formatting (U+202C)", utf8("a\u202cb")],
    ["a left-to-right override (U+202D)", utf8("a\u202db")],
    ["a right-to-left override (U+202E)", utf8("Balance: \u202e00.001$")],
    ["a left-to-right isolate (U+2066)", utf8("a\u2066b")],
    ["a right-to-left isolate (U+2067)", utf8("a\u2067b")],
    ["a first-strong isolate (U+2068)", utf8("a\u2068b")],
    ["a pop directional isolate (U+2069)", utf8("a\u2069b")],
  ])("refuses %s", (_, data) => {
    expect(isPlainText(data)).toBe(false);
  });
});

// Task SEC-1: a file opened from the vault is checked again after unsealing, so a stored file whose bytes are not the type its row names
// is never handed to the user under that name; the download is named by what the bytes are.
describe("openedType", () => {
  test.each([
    ["%PDF-1.7\n", "application/pdf", "pdf"],
    ["\xFF\xD8\xFF\xE0", "image/jpeg", "jpg"],
    [PNG_MAGIC, "image/png", "png"],
    [HEIC_HEAD, "image/heic", "heic"],
    ["Dear bureau,\nPlease correct my file.\n", "text/plain", "txt"],
    ["PK\x03\x04\x14\x00\x06\x00", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"], // a grant DOCX
  ])("%# the bytes are the row's type", (head, mime, ext) => {
    expect(openedType(bytes(head), mime)).toBe(ext);
  });
  test.each([
    [PNG_MAGIC, "application/pdf"], // a PNG stored as a PDF
    ["%PDF-1.7\n", "text/plain"],
    ["<html><script>alert(1)</script>", "application/pdf"], // a page made to look like a PDF
    ["<html><script>alert(1)</script>", "image/png"],
    ["\x00\x01\x02", "text/plain"],
    ["%PDF-1.7\n", "application/zip"], // a type the vault never takes
    ["PK\x03\x04\x14\x00\x06\x00", "application/pdf"], // a zip stored as a PDF: only a DOCX row takes a zip
  ])("%# a mismatch is refused", (head, mime) => {
    expect(openedType(bytes(head), mime)).toBeNull();
  });
});

describe("vaultFileName", () => {
  test("file names are the class and a number", () => expect(vaultFileName("bank_statement", 2, "pdf")).toBe("bank-statement-2.pdf"));

  test("every class and every allowed extension makes a plain name", () => {
    expect(vaultFileName("funding_confirmation", 1, "jpg")).toBe("funding-confirmation-1.jpg");
    expect(vaultFileName("dispute_letter", 3, "txt")).toBe("dispute-letter-3.txt");
    for (const cls of VAULT_CLASSES) {
      for (const ext of ["pdf", "jpg", "png", "heic", "txt"]) {
        expect(vaultFileName(cls, 12, ext)).toMatch(/^[a-z]+(-[a-z]+)*-12\.(pdf|jpg|png|heic|txt)$/);
      }
    }
  });

  test.each([
    "../../etc/passwd",
    "exe",
    "html",
    "svg",
    "js",
    "hta",
    "bat",
    "scr",
    ".pdf",
    "..pdf",
    "PDF",
    "jpeg",
    "pdf ",
    "pdf\\..\\x",
    "p\0d\nf\x7f",
    "‮gpj.exe",
    "⁦p⁩d‏f؜",
    "ｐｄｆ",
    "x".repeat(300),
    "",
  ])("an extension not on the allow-list is refused: %j", (ext) => {
    expect(() => vaultFileName("bank_statement", 2, ext)).toThrow(RangeError);
  });

  test.each([
    ["a class not on the list", "../../secrets", 1, "pdf"],
    ["number 0", "bank_statement", 0, "pdf"],
    ["a negative number", "bank_statement", -1, "pdf"],
    ["a fraction", "bank_statement", 1.5, "pdf"],
    ["NaN", "bank_statement", Number.NaN, "pdf"],
    ["an unsafe integer", "bank_statement", 2 ** 60, "pdf"],
  ])("refuses %s", (_, cls, n, ext) => {
    expect(() => vaultFileName(cls as never, n, ext)).toThrow(RangeError);
  });
});

describe("normalizeVaultValue", () => {
  test("vault values normalise and keep only the last four for display", () => {
    expect(normalizeVaultValue("ssn", "123-45-6789")).toEqual({ value: "123456789", last4: "6789" });
    expect(normalizeVaultValue("ssn", "12-345")).toBeNull();
    expect(normalizeVaultValue("dob", "2999-01-01")).toBeNull();
  });

  test.each([
    ["ssn", "123 45 6789", "123456789", "6789"],
    ["ssn", " 123456789 ", "123456789", "6789"],
    ["itin", "912-70-1234", "912701234", "1234"],
    ["itin", "950-50-0000", "950500000", "0000"],
    ["itin", "999-65-1234", "999651234", "1234"],
    ["itin", "900-88-1234", "900881234", "1234"],
    ["itin", "912-90-1234", "912901234", "1234"],
    ["itin", "912-92-1234", "912921234", "1234"],
    ["itin", "912-94-1234", "912941234", "1234"],
    ["itin", "912-99-1234", "912991234", "1234"],
    ["ein", "12-3456789", "123456789", "6789"],
    ["account_number", "12345678", "12345678", "5678"],
    ["account_number", "0012 3456-7890", "001234567890", "7890"],
    ["account_number", "12345678901234567", "12345678901234567", "4567"],
    // Under 8 digits the last four would show half or all of the number, so no digit is shown.
    ["account_number", "1234", "1234", ""],
    ["account_number", "1234567", "1234567", ""],
  ] as const)("%s %j is accepted", (kind, raw, value, last4) => {
    expect(normalizeVaultValue(kind, raw)).toEqual({ value, last4 });
  });

  test.each([
    ["ssn", "12345678"],
    ["ssn", "1234567890"],
    ["ssn", "123-45-678x"],
    ["ssn", "１２３４５６７８９"], // full-width digits
    ["ssn", "123.45.6789"],
    ["ssn", ""],
    // Task 92 C44: numbers SSA never issues
    ["ssn", "000-12-3456"],
    ["ssn", "666-12-3456"],
    ["ssn", "900-12-3456"],
    ["ssn", "999-12-3456"],
    ["ssn", "123-00-4567"],
    ["ssn", "123-45-0000"],
    ["itin", "91270123"],
    ["itin", "123-45-6789"], // not 9xx
    ["itin", "812-70-1234"],
    ["itin", "912-00-1234"],
    ["itin", "912-49-1234"],
    ["itin", "912-66-1234"],
    ["itin", "912-69-1234"],
    ["itin", "912-89-1234"],
    ["itin", "912-93-1234"],
    ["ein", "12-34567"],
    ["account_number", "123"],
    ["account_number", "123456789012345678"],
    ["account_number", "1234-ABCD"],
    ["dob", "1990-02-30"],
    ["dob", "1990-2-3"],
    ["dob", "02/03/1990"],
    ["dob", "1990-02-03T00:00:00Z"],
    ["dob", ""],
  ] as const)("%s %j is refused", (kind, raw) => {
    expect(normalizeVaultValue(kind, raw)).toBeNull();
  });

  test("a date of birth must be a real day before today; last4 is the year", () => {
    const today = new Date().toISOString().slice(0, 10);
    expect(normalizeVaultValue("dob", "1990-02-28")).toEqual({ value: "1990-02-28", last4: "1990" });
    expect(normalizeVaultValue("dob", " 2000-02-29 ")).toEqual({ value: "2000-02-29", last4: "2000" });
    expect(normalizeVaultValue("dob", "1900-02-29")).toBeNull(); // 1900 was not a leap year
    expect(normalizeVaultValue("dob", addDays(today, -1))).toEqual({ value: addDays(today, -1), last4: addDays(today, -1).slice(0, 4) });
    expect(normalizeVaultValue("dob", today)).toBeNull();
    expect(normalizeVaultValue("dob", addDays(today, 1))).toBeNull();
    expect(normalizeVaultValue("dob", "2999-01-01")).toBeNull();
  });

  test("a date of birth before 1900 is refused", () => {
    expect(normalizeVaultValue("dob", "1900-01-01")).toEqual({ value: "1900-01-01", last4: "1900" });
    expect(normalizeVaultValue("dob", "1899-12-31")).toBeNull();
    expect(normalizeVaultValue("dob", "0001-01-01")).toBeNull();
  });

  test("a kind not on the list is refused", () => {
    expect(normalizeVaultValue("card" as never, "4111111111111111")).toBeNull();
    expect(normalizeVaultValue("constructor" as never, "123456789")).toBeNull();
  });
});

test("the vault and the sensitive-number guard share one ITIN rule (FR9): every group of area 912 agrees", () => {
  for (let group = 0; group < 100; group++) {
    const n = `912${String(group).padStart(2, "0")}3456`;
    expect(normalizeVaultValue("itin", n) !== null, n).toBe(findSensitive(`${n.slice(0, 3)}-${n.slice(3, 5)}-${n.slice(5)}`) === "ssn");
  }
});

describe("seal contexts (ruling FR19)", () => {
  const plain = new TextEncoder().encode("statement");
  const text = (context: Uint8Array) => new TextDecoder().decode(context);

  test("a document's context is its id and class; a value's is its client, contact and kind", () => {
    expect(text(documentContext(12, "bank_statement"))).toBe("document:12:bank_statement");
    expect(text(valueContext(3, 45, "ssn"))).toBe("value:3:45:ssn");
    expect(text(valueContext(3, null, "ein"))).toBe("value:3::ein");
  });

  test.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 60])("an id that is not a whole number >= 1 is refused: %d", (bad) => {
    expect(() => documentContext(bad, "bank_statement")).toThrow(RangeError);
    expect(() => valueContext(bad, 45, "ssn")).toThrow(RangeError);
    expect(() => valueContext(3, bad, "ssn")).toThrow(RangeError);
  });

  test("a document sealed for one row does not open under another row's context, nor with none", async () => {
    const key = generateDataKey();
    const sealed = await seal(key, plain, documentContext(12, "bank_statement"));
    expect(await unseal(key, sealed, documentContext(12, "bank_statement"))).toEqual(plain);
    for (const other of [documentContext(13, "bank_statement"), documentContext(12, "tax_return"), new Uint8Array(0)]) {
      await expect(unseal(key, sealed, other)).rejects.toThrow("cannot decrypt");
    }
  });

  test("a value sealed for one row does not open under another row's context", async () => {
    const key = generateDataKey();
    const sealed = await seal(key, plain, valueContext(3, 45, "ssn"));
    expect(await unseal(key, sealed, valueContext(3, 45, "ssn"))).toEqual(plain);
    for (const other of [valueContext(3, 46, "ssn"), valueContext(4, 45, "ssn"), valueContext(3, null, "ssn"), valueContext(3, 45, "itin")]) {
      await expect(unseal(key, sealed, other)).rejects.toThrow("cannot decrypt");
    }
  });

  test("an empty context binds nothing: sealed without one, it opens only without one", async () => {
    const key = generateDataKey();
    const sealed = await seal(key, plain);
    expect(await unseal(key, sealed, new Uint8Array(0))).toEqual(plain);
    await expect(unseal(key, sealed, documentContext(12, "bank_statement"))).rejects.toThrow("cannot decrypt");
  });
});
