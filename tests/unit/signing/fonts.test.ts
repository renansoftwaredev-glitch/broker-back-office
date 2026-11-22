import { PDFDict, PDFDocument, PDFName } from "@pdfme/pdf-lib";
import { expect, test } from "vitest";
import { measureFaces } from "@/lib/signing/fonts";
import { certificateLines, facePen, fitValue, fits, MIN_FIT_SIZE, type StampInput, stampSigned, textToPdf } from "@/lib/signing/pdf";

// Task ES-2a (items 3, 4 and 7): the signed copy prints every name and value as typed, in fonts cut to what it draws; a value wraps and
// shrinks to fit its box down to 6 pt; the certificate carries the audit fingerprint and how to check the record.

const NAMES = ["Łukasz Żółć", "Nguyễn Thị Hương", "Αλέξανδρος Παπαδόπουλος", "Дмитрий Шостакович", "王小明", "山田 太郎", "김민준"];

async function input(names: string[], over: Partial<StampInput> = {}): Promise<StampInput> {
  return {
    original: await textToPdf("Agreement", "Terms of the agreement.", "Acme"),
    title: "Agreement",
    business: "Acme",
    timeZone: "America/New_York",
    originalSha256: "a".repeat(64),
    requestRef: "42",
    signers: names.map((name, i) => ({
      position: i + 1,
      role: `Signer ${i + 1}`,
      name,
      email: `s${i}@example.com`,
      method: "typed" as const,
      signedAt: new Date("2026-11-22T10:00:00Z"),
      opened: "opened" as const,
      consent: { version: 1, sha256: "b".repeat(64) },
      events: [{ kind: "signed", at: "2026-11-22T10:00:00Z", ip: "203.0.113.9", userAgent: "Test" }],
    })),
    ...over,
  };
}

// Every font the file embeds, by its BaseFont name (read through the object streams).
async function fontNames(bytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(bytes);
  return doc.context
    .enumerateIndirectObjects()
    .flatMap(([, object]) => (object instanceof PDFDict && object.get(PDFName.of("BaseFont")) ? [String(object.get(PDFName.of("BaseFont")))] : []))
    .join(" ");
}

async function pageText(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: bytes.slice(), disableFontFace: true, useSystemFonts: false }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i += 1) pages.push((await (await doc.getPage(i)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join("|"));
  return pages.join("\n");
}

test("Polish, Vietnamese, Greek, Cyrillic, Chinese, Japanese and Korean names print as typed, on the signature page and the certificate", async () => {
  const bytes = await stampSigned(await input(NAMES));
  const text = await pageText(bytes);
  for (const name of NAMES) expect(text.split(name).length - 1, name).toBeGreaterThanOrEqual(2); // typed signature, name line, certificate
  expect(text).not.toContain("?");
  expect(text).not.toContain("�");
});

test("each font is embedded as a subset: a copy with CJK names stays small, and the typed signature is Great Vibes", async () => {
  const bytes = await stampSigned(await input(NAMES));
  expect(bytes.length).toBeLessThan(400_000); // the CJK font alone is 14 MB, Noto Sans 430 KB
  const names = await fontNames(bytes);
  expect(names).toMatch(/NotoSans-Regular/);
  expect(names).toMatch(/NotoSansCJK/);
  expect(names).toMatch(/GreatVibes/);
});

test("a copy of Latin names only never embeds the CJK font", async () => {
  const bytes = await stampSigned(await input(["Ann Lee"]));
  expect(await fontNames(bytes)).not.toMatch(/NotoSansCJK/);
});

test("a long value wraps and shrinks until it fits; below 6 pt it does not fit", async () => {
  const faces = await measureFaces("Acme");
  const pen = facePen(faces.regular);
  const long = "Acme Holdings International Limited Liability Company of Springfield";
  const fitted = fitValue(pen, "text", long, 120, 40)!;
  expect(fitted.lines.length).toBeGreaterThan(1);
  expect(fitted.size).toBeGreaterThanOrEqual(MIN_FIT_SIZE);
  expect(fitted.lines.join(" ")).toBe(long);
  expect(fitValue(pen, "name", long, 60, 20)).toBeNull(); // one line only, too long at 6 pt
  const page = { across: 612, down: 792 };
  expect(fits(faces, page, { kind: "text", w: 0.3, h: 0.03, value: "Short" })).toBe(true);
  expect(fits(faces, page, { kind: "text", w: 0.05, h: 0.01, value: "x".repeat(500) })).toBe(false);
  expect(fits(faces, page, { kind: "signature", w: 0.1, h: 0.02, value: "Bartholomew Montgomery-Fitzgerald Wolfeschlegelsteinhausen" })).toBe(false);
});

test("the certificate prints the audit trail's fingerprint and how to check the record on the Verify page", async () => {
  const lines = certificateLines({ ...(await input(["Ann Lee"], { audit: { sha256: "c".repeat(64), events: 7 }, verifyUrl: "https://app.example/verify" })), pages: 1 });
  expect(lines).toContain(`Audit trail fingerprint: ${"c".repeat(64)}`);
  expect(lines.join("\n")).toContain("chained over the 7 events recorded for this request before the last signature");
  expect(lines).toContain("How to check this record");
  expect(lines.join("\n")).toContain("open https://app.example/verify and drop the file on the page");
});

