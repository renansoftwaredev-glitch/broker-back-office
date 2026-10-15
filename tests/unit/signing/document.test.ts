import { decodePDFRawStream, PDFArray, PDFDocument, type PDFRawStream, StandardFonts } from "@pdfme/pdf-lib";
import { expect, test } from "vitest";
import { fieldsSchema } from "@/lib/signing/fields";
import { type Run, unprintable, writtenSchema } from "@/lib/signing/document";
import { checkPdf, composePdf } from "@/lib/signing/pdf";

// Task 88: a document written in the app is structured blocks (never HTML), rendered to a Letter PDF on the server, with its signing
// boxes and value chips as the template's fields.

const PNG_1x1 = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"));
const p = (...runs: Run[]) => ({ type: "paragraph" as const, lines: [runs] });
const sign = (signer: number, kind: "signature" | "initials" | "date_signed" | "text" = "signature", label: string | null = null) => ({ type: "field" as const, kind, signer, label, required: true });
const opts = { title: "Service agreement", business: "Bright Plumbing", roles: ["Client", "Owner"] };

// the text drawn on every page, as pdf-lib writes it (hex strings), decoded
async function drawnText(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((page) => {
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? Array.from({ length: contents.size() }, (_, i) => contents.lookup(i)) : [contents];
    const parts: string[] = [];
    for (const stream of streams) {
      const text = new TextDecoder("latin1").decode(decodePDFRawStream(stream as PDFRawStream).decode());
      for (const match of text.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) parts.push(Buffer.from(match[1]!, "hex").toString("latin1"));
    }
    return parts.join(" ");
  });
}

const doc = (blocks: unknown[]) => writtenSchema.parse({ blocks });

test("the schema keeps only known blocks, marks and record values; never HTML, a vault value or an unknown key", () => {
  expect(writtenSchema.safeParse({ blocks: [p({ text: "Hi " }, { merge: "contact.first_name" }, { text: "you", bold: true, italic: true })] }).success).toBe(true);
  for (const bad of [
    { blocks: [] },
    { blocks: [{ type: "html", html: "<script>alert(1)</script>" }] },
    { blocks: [{ type: "paragraph", lines: [[{ text: "x", html: "<b>x</b>" }]] }] },
    { blocks: [p({ merge: "contact.ssn" } as never)] },
    { blocks: [p({ merge: "vault.ein" } as never)] },
    { blocks: [p({ merge: "contact.date_of_birth" } as never)] },
    { blocks: [p({ text: "bell\u0007" })] },
    { blocks: [sign(11)] },
    { blocks: [sign(1, "checkbox" as never)] },
    { blocks: [p({ text: "x" })], logo: "x" },
  ]) {
    expect(writtenSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  }
});

test("limits [A]: 50,000 characters of text, 100 boxes and values, 500 blocks", () => {
  expect(writtenSchema.safeParse({ blocks: [p({ text: "a".repeat(5000) })] }).success).toBe(true);
  expect(writtenSchema.safeParse({ blocks: Array.from({ length: 11 }, () => p({ text: "a".repeat(5000) })) }).error?.issues[0]?.message).toBe("Keep the document to 50,000 characters or fewer");
  expect(writtenSchema.safeParse({ blocks: Array.from({ length: 101 }, () => sign(1)) }).error?.issues[0]?.message).toBe("Use at most 100 signing boxes and values");
  expect(writtenSchema.safeParse({ blocks: Array.from({ length: 501 }, () => ({ type: "page_break" })) }).success).toBe(false);
});

test("a written document renders to a Letter PDF that passes the upload check, with its words and no tool name", async () => {
  const { bytes, pages } = await composePdf(
    doc([
      { type: "heading", lines: [[{ text: "Service agreement" }]] },
      { type: "subheading", lines: [[{ text: "What we do" }]] },
      { type: "bullets", lines: [[{ text: "Two tune-ups" }], [{ text: "Priority", bold: true }, { text: " booking" }]] },
      { type: "numbers", lines: [[{ text: "First" }], [{ text: "Second", italic: true }]] },
      p({ text: "Signed below." }),
      sign(1),
    ]),
    opts,
  );
  expect(await checkPdf(bytes)).toEqual({ pages: 1 });
  expect(pages).toBe(1);
  const loaded = await PDFDocument.load(bytes, { updateMetadata: false });
  expect(loaded.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
  expect(loaded.getProducer()).toBe("Bright Plumbing");
  expect(loaded.getTitle()).toBe("Service agreement");
  const [text] = await drawnText(bytes);
  for (const word of ["Service agreement", "What we do", "Two", "tune-ups", "Priority", "booking", "1.", "2.", "Second", "Signature: Client"]) expect(text, word).toContain(word);
  expect(new TextDecoder("latin1").decode(bytes)).not.toMatch(/pdf-lib|pdfme/i);
});

test("each signing box becomes a field for its signer, in its place; each value chip a field filled from the record", async () => {
  const { fields } = await composePdf(
    doc([
      p({ text: "Between us and " }, { merge: "contact.first_name" }, { text: " " }, { merge: "contact.last_name" }, { text: "." }),
      sign(1, "signature", "Your signature"),
      sign(1, "date_signed"),
      sign(2, "initials"),
      { type: "field", kind: "text", signer: 2, label: "Job title", required: false },
    ]),
    opts,
  );
  expect(fields.map((f) => [f.signer_position, f.kind, f.prefill, f.label, f.required, f.page])).toEqual([
    [1, "text", "contact.first_name", "Contact first name", true, 1],
    [1, "text", "contact.last_name", "Contact last name", true, 1],
    [1, "signature", null, "Your signature", true, 1],
    [1, "date_signed", null, null, true, 1],
    [2, "initials", null, null, true, 1],
    [2, "text", null, "Job title", false, 1],
  ]);
  // every field is a valid field (inside the page), the chips on one line, the boxes going down the page in order
  expect(fieldsSchema.safeParse(fields).success).toBe(true);
  const [first, last, signature, date, initials, title] = fields;
  expect(first!.y).toBe(last!.y);
  expect(last!.x).toBeGreaterThan(first!.x + first!.w);
  expect(signature!.y).toBeGreaterThan(first!.y);
  expect(date!.y).toBeGreaterThan(signature!.y);
  expect(initials!.y).toBeGreaterThan(date!.y);
  expect(title!.y).toBeGreaterThan(initials!.y);
  expect(signature!.w * 612).toBeCloseTo(216, 0);
});

test("a page break starts a new page; a box that would not fit moves to the next page whole; text wraps inside the margins", async () => {
  const long = "word ".repeat(400);
  const three = { type: "paragraph", lines: [[{ text: long }], [{ text: long }], [{ text: long }]] }; // about 66 lines: two pages
  const { bytes, fields, pages } = await composePdf(doc([three, { type: "page_break" }, p({ text: "Page two" }), sign(1)]), opts);
  expect(pages).toBe(3);
  expect(fields[0]!.page).toBe(3);
  const filled = await composePdf(doc([...Array.from({ length: 40 }, () => p({ text: "line" })), sign(1)]), opts);
  const box = filled.fields[0]!;
  expect(box.y + box.h).toBeLessThanOrEqual((792 - 72) / 792 + 1e-9); // never in the bottom margin
  const text = (await drawnText(bytes)).join(" ");
  expect(text).toContain("Page two");
  // a word longer than the line is cut, never drawn past the margin
  const cut = await composePdf(doc([p({ text: "x".repeat(400) })]), opts);
  expect((await drawnText(cut.bytes))[0]!.split(" ").length).toBeGreaterThan(1);
});

test("over 100 pages is refused (SG007); characters outside the standard fonts print as ?", async () => {
  await expect(composePdf(doc(Array.from({ length: 101 }, () => ({ type: "page_break" }))), opts)).rejects.toThrow("SG007");
  const { bytes } = await composePdf(doc([p({ text: "Café 東京" })]), opts);
  expect((await drawnText(bytes))[0]).toContain("Café ??");
});

test("the logo is drawn at the top of page 1 and pushes the text down", async () => {
  const plain = await composePdf(doc([sign(1)]), opts);
  const logo = await composePdf(doc([sign(1)]), { ...opts, logo: PNG_1x1 });
  expect(logo.fields[0]!.y).toBeGreaterThan(plain.fields[0]!.y);
  expect((await PDFDocument.load(logo.bytes)).getPage(0).node.Resources()?.toString()).toContain("XObject");
});

// fix round 1
test("Minor 1: the characters that would print as ? are named, each once; accented Latin letters and curly quotes print", () => {
  expect(unprintable("Café “ñ” ü — €5 • ok? Łódź ő 東京 ✓ Łódź")).toEqual(["Ł", "ź", "ő", "東", "京", "✓"]);
  expect(unprintable("Plain words, café.")).toEqual([]);
});

test("Minor 2: a long clause in one run is kept; the line and run limits say what to do in plain words", () => {
  expect(writtenSchema.safeParse({ blocks: [p({ text: "a".repeat(20_000) })] }).success).toBe(true);
  expect(writtenSchema.safeParse({ blocks: [{ type: "paragraph", lines: Array.from({ length: 1001 }, () => []) }] }).error?.issues[0]?.message).toBe(
    "Use 1,000 lines or fewer in one paragraph or list",
  );
  expect(writtenSchema.safeParse({ blocks: [{ type: "paragraph", lines: [Array.from({ length: 501 }, () => ({ text: "a" }))] }] }).error?.issues[0]?.message).toBe(
    "Use fewer changes of style and fewer values on one line (500 at most)",
  );
});

test("Minor 8: only a logo that cannot be read is blamed on the logo", async () => {
  const broken = Uint8Array.from([...PNG_1x1.subarray(0, 33), 0, 0, 0, 0]); // the PNG's header, then nothing readable
  await expect(composePdf(doc([sign(1)]), { ...opts, logo: broken })).rejects.toThrow("LOGO");
  await expect(composePdf(doc(Array.from({ length: 101 }, () => ({ type: "page_break" }))), { ...opts, logo: PNG_1x1 })).rejects.toThrow("SG007");
});

test("Minor 9: two spaces before a value take the width of two, so the value's box starts where the drawn text ends", async () => {
  const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
  const { fields } = await composePdf(doc([p({ text: "Name:  " }, { merge: "contact.first_name" })]), opts);
  expect(fields[0]!.x * 612).toBeCloseTo(72 + font.widthOfTextAtSize("Name:", 11) + 2 * font.widthOfTextAtSize(" ", 11), 3);
});
