import { describe, expect, test } from "vitest";
import { addDays } from "@/lib/time";
import { isPlainText, normalizeVaultValue, sniffType, UPLOAD_TYPES, VALUE_KINDS, VAULT_CLASSES, vaultFileName } from "@/lib/vault/files";

// One byte per character (latin1), so "\xFF" is the byte 0xFF, not UTF-8.
const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const PNG_MAGIC = "\x89PNG\r\n\x1a\n\0\0\0\rIHDR";
const HEIC_HEAD = "\0\0\0\x18ftypheic\0\0\0\0mif1heic";

test("the lists are the brief's, verbatim", () => {
  expect(VAULT_CLASSES).toEqual([
    "identity", "bank_statement", "tax_return", "credit_report", "business_document", "funding_confirmation", "lender_disclosure",
    "broker_file", "croa_document", "dispute_letter", "consent_record", "lender_agreement", "broker_kit",
  ]);
  expect(VALUE_KINDS).toEqual(["ssn", "itin", "ein", "dob", "account_number"]);
  expect(UPLOAD_TYPES).toEqual({ "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/heic": "heic" });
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
  ])("refuses %s", (_, data) => {
    expect(isPlainText(data)).toBe(false);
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
