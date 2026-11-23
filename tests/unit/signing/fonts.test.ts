import { PDFDict, PDFDocument, PDFName } from "@pdfme/pdf-lib";
import { expect, test, vi } from "vitest";
import { dateSignedText, MIN_TEXT_BOX, minTextWidth } from "@/lib/signing/fields";
import { readCjkFont } from "@/lib/signing/cjk-font";
import { measureFaces, unprintable } from "@/lib/signing/fonts";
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
  const bytes = await stampSigned(await input(NAMES), readCjkFont);
  const text = await pageText(bytes);
  for (const name of NAMES) expect(text.split(name).length - 1, name).toBeGreaterThanOrEqual(2); // typed signature, name line, certificate
  expect(text).not.toContain("?");
  expect(text).not.toContain("�");
});

test("each font is embedded as a subset: a copy with CJK names stays small, and the typed signature is Great Vibes", async () => {
  const bytes = await stampSigned(await input(NAMES), readCjkFont);
  expect(bytes.length).toBeLessThan(400_000); // the CJK font alone is 14 MB, Noto Sans 430 KB
  const names = await fontNames(bytes);
  expect(names).toMatch(/NotoSans-Regular/);
  expect(names).toMatch(/NotoSansCJK/);
  expect(names).toMatch(/GreatVibes/);
});

test("a copy of Latin names only never embeds the CJK font", async () => {
  const bytes = await stampSigned(await input(["Ann Lee"]), readCjkFont);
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


// ES-2a fix round 1, items 6, 10 and 11
test("item 10: a typed signature the script font cannot print whole prints wholly in Noto Sans, measured the same way", async () => {
  for (const value of ["Αλέξανδρος", "Ann 李", "Zoë Ψ"]) {
    const faces = await measureFaces(value);
    expect(faces.script.widthOfTextAtSize(value, 10), value).toBe(faces.regular.widthOfTextAtSize(value, 10));
  }
  const latin = await measureFaces("Ann Lee");
  expect(latin.script.widthOfTextAtSize("Ann Lee", 10)).not.toBe(latin.regular.widthOfTextAtSize("Ann Lee", 10)); // Great Vibes has it all
});

test("item 11: the characters no embedded font prints (Hebrew, Arabic, emoji) are named; Latin, Greek, Cyrillic and CJK are not", async () => {
  expect(await unprintable("Łukasz Αλέξανδρος Дмитрий 山田 太郎 김민준 ｱ")).toEqual([]);
  expect(await unprintable("Dana כהן 😀 محمد 😀")).toEqual(["כ", "ה", "ן", "😀", "م", "ح", "د"]);
});

test("item 11: a copy with Hebrew or an emoji never embeds the CJK font, and prints each such character as its code, never U+FFFD", async () => {
  const bytes = await stampSigned(await input(["Dana כהן 😀"]), readCjkFont);
  expect(await fontNames(bytes)).not.toMatch(/NotoSansCJK/);
  const text = await pageText(bytes);
  expect(text).not.toContain("�");
  expect(text).toContain("Dana [U+05DB][U+05D4][U+05DF] [U+1F600]");
});

test("item 6: a box made before boxes had to be 8 points tall still prints one line, at 0.75 x its height", async () => {
  const pen = facePen((await measureFaces("Al")).regular);
  expect(fitValue(pen, "name", "Al", 60, 7)).toEqual({ size: 5.25, lines: ["Al"] });
  expect(fitValue(pen, "text", "Al", 60, 4)).toEqual({ size: 3, lines: ["Al"] });
  expect(fitValue(pen, "text", "Al", 60, 8)!.size).toBe(MIN_FIT_SIZE);
  expect(fitValue(pen, "name", "Wolfeschlegelsteinhausenbergerdorff", 60, 7)).toBeNull(); // still too wide
});

test("fix round 2 (I2): the longest date fits a date box at its floor at 6 pt; a name too long for its box prints smaller (down to 4 pt), then cut", async () => {
  const dates = Array.from({ length: 366 }, (_, day) => dateSignedText(new Date(Date.UTC(2026, 0, 1 + day, 12)), "UTC"));
  const faces = await measureFaces(dates.join("") + "Robin Race");
  const page = { across: 612, down: 792 };
  for (const value of dates) expect(fits(faces, page, { kind: "date_signed", w: minTextWidth("date_signed") / page.across, h: MIN_TEXT_BOX / page.down, value }), value).toBe(true);
  const pen = facePen(faces.regular);
  expect(fitValue(pen, "name", "Robin Race", 20, 20)).toBeNull(); // not at 6 pt
  const smaller = fitValue(pen, "name", "Robin Race", 30, 20, 4)!; // but at 4 pt or more, which a name box prints at
  expect([smaller.size >= 4 && smaller.size < MIN_FIT_SIZE, smaller.lines]).toEqual([true, ["Robin Race"]]);
});

test("fix 1b: one character prints at 6 pt in a box at the width floor (8 points; 12 in the script face); a box made narrower never refuses", async () => {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789@%&—ÆŒ中";
  const faces = await measureFaces(chars);
  const page = { across: 612, down: 792 };
  for (const kind of ["text", "number", "name", "date_signed", "signature", "initials"] as const) {
    const box = { kind, w: (minTextWidth(kind) + 0.01) / page.across, h: MIN_TEXT_BOX / page.down };
    for (const value of chars) expect(fits(faces, page, { ...box, value }), `${kind} ${value}`).toBe(true);
  }
  // a box sent before the floor (3 points wide; initials 9): no value refuses, and it prints cut, as a prefill does
  expect(fits(faces, page, { kind: "name", w: 3 / page.across, h: 20 / page.down, value: "H" })).toBe(true);
  expect(fits(faces, page, { kind: "initials", w: 9 / page.across, h: 20 / page.down, value: "HH" })).toBe(true);
  expect(fitValue(facePen(faces.regular), "name", "H", 3, 20)).toBeNull();
});

// C606: the fit check and the print check run on every send path (the workflow step, a bulk send, a booking page's workflow), so they read
// the CJK font's widths and characters from a small table; only the signed copy itself reads the 14 MB font, so the build puts it only
// into the routes that stamp a copy. A fresh module (vi.resetModules), so no font loaded by the tests above is reused.
test("C606: the fit check and the print check never read the 14 MB CJK font, and measure CJK as it prints", async () => {
  vi.resetModules();
  const fs = (await import("node:fs/promises")).default;
  const read = vi.spyOn(fs, "readFile");
  try {
    const fresh = await import("@/lib/signing/fonts");
    expect(await fresh.unprintable("山田 太郎 김민준 ｱ ﾞ")).toEqual([]);
    expect(await fresh.unprintable("山田 😀 כ")).toEqual(["😀", "כ"]);
    const faces = await fresh.measureFaces("中文 かな 한글 ｱ");
    // as Noto Sans CJK draws them: ideographs and kana one em wide, Hangul 0.92 em, half-width katakana half an em
    expect(faces.regular.widthOfTextAtSize("中文かな", 10)).toBeCloseTo(40, 5);
    expect(faces.regular.widthOfTextAtSize("한글", 10)).toBeCloseTo(18.4, 5);
    expect(faces.regular.widthOfTextAtSize("ｱ", 10)).toBeCloseTo(5, 5);
    expect(read.mock.calls.map(([file]) => String(file)).filter((file) => file.includes("NotoSansCJK") && file.endsWith(".ttf"))).toEqual([]);
  } finally {
    read.mockRestore();
  }
});
