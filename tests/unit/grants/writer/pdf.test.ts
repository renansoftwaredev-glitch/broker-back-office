// Grant writer Phase 4 Task 20 (spec §15.3, GR116): the PDF renderer, read back with the funding scan's pdfPageTexts (pdfjs in its own
// worker), and pdf-lib's own loader and stream decoder for the file's metadata and drawing operators.
import { createHash } from "node:crypto";
import { decodePDFRawStream, PDFDict, PDFDocument, PDFName, PDFRawStream, StandardFontEmbedder, StandardFonts } from "@pdfme/pdf-lib";
import { describe, expect, it } from "vitest";
import { pdfPageTexts } from "@/lib/funding/statement-scan";
import { type DocBlock, FORBIDDEN } from "@/lib/grants/writer/export/docx";
import { pdf, unprintable } from "@/lib/grants/writer/export/pdf";

const AT = new Date("2026-11-19T10:20:30Z");
const FORMAT = { fontSizePt: 12, marginPt: 72 };
const MARKS = ["Draft, not for submission", "TEST DATA. NOT FOR SUBMISSION."];
const TEXT_WIDTH = 612 - 2 * 72; // US Letter less two 1-inch margins

type Doc = Parameters<typeof pdf>[0];
const render = async (blocks: DocBlock[], over: Partial<Doc> = {}) => {
  const out = await pdf({ title: "Narrative", watermarks: [], blocks, format: FORMAT, ...over }, AT);
  if (!out.ok) throw new Error(`refused: ${out.characters.join(" ")}`);
  return out;
};
/** Each page's text as pdfjs reads it (a line break where a line ends). */
const pagesOf = async (bytes: Uint8Array) => {
  const read = await pdfPageTexts(bytes);
  if (read.status !== "read") throw new Error(`not read: ${read.status}`);
  return read.pages.map((page) => page.text);
};
const squash = (text: string) => text.replace(/\s+/g, " ").trim();
/** pdf-lib's embedder for a standard font (its parameter type is @pdf-lib/standard-fonts' FontNames, whose values StandardFonts holds). */
const embedder = (name: StandardFonts) => StandardFontEmbedder.for(name as unknown as Parameters<typeof StandardFontEmbedder.for>[0]);
/** The width Tj draws: each character's own width, no kerning (fix round 1, I1). */
const drawn = (name: StandardFonts, text: string, size: number) => [...text].reduce((sum, char) => sum + embedder(name).widthOfTextAtSize(char, size), 0);
const FONTS = [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.Helvetica, StandardFonts.HelveticaBold];
/** Every stream of the file, decoded (page content, object streams), as Latin-1 text. */
const streamsOf = async (bytes: Uint8Array) => {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  return doc.context
    .enumerateIndirectObjects()
    .flatMap(([, object]) => (object instanceof PDFRawStream ? [Buffer.from(decodePDFRawStream(object).decode()).toString("latin1")] : []));
};

// 3,000 words: 20 paragraphs of 150, a heading before every fifth
const WORDS = "the county clinic will train forty farm workers each season in safe pesticide handling and first aid".split(" ");
const FIXTURE: DocBlock[] = Array.from({ length: 20 }, (_, p): DocBlock[] => [
  ...(p % 5 === 0 ? [{ kind: "heading" as const, level: 1 as const, text: `Section ${p / 5 + 1}` }] : []),
  { kind: "paragraph", text: Array.from({ length: 150 }, (_, w) => WORDS[(p * 150 + w) % WORDS.length]).join(" ") },
]).flat();

describe("unprintable", () => {
  it("lists each character outside Windows-1252 once, in the order it first appears; layout characters and Windows-1252 print", () => {
    expect(unprintable("Café — “quoted” ‘single’ € ™ … ñ Ž œ  \t\n\r\v\f")).toEqual([]);
    // U+0007 and (ruling T20-d) U+0081 are dropped, as the DOCX drops them
    expect(unprintable("a → b 中 → 😀 \u0007 \u0081 中")).toEqual(["→", "中", "😀"]);
    expect(unprintable("")).toEqual([]);
  });

  it("agrees with what pdf-lib's standard fonts encode, for every code point of the Basic Multilingual Plane", () => {
    const fonts = FONTS.map((name) => embedder(name));
    const layout = new Set(["\t", "\n", "\v", "\f", "\r"]);
    for (let code = 0; code <= 0xffff; code += 1) {
      if (code >= 0xd800 && code <= 0xdfff) continue; // a surrogate is never a character alone
      const char = String.fromCodePoint(code);
      if (layout.has(char) || char.replace(FORBIDDEN, "") === "") {
        expect(unprintable(char), `U+${code.toString(16).padStart(4, "0")}`).toEqual([]); // layout, or dropped as the DOCX drops it
        continue;
      }
      const encodes = fonts.every((font) => {
        try {
          font.encodeText(char);
          return true;
        } catch {
          return false;
        }
      });
      expect(unprintable(char).length === 0, `U+${code.toString(16).padStart(4, "0")}`).toBe(encodes);
    }
  });
});

describe("pdf", () => {
  it("refuses with GR116 and no bytes when the title, a watermark, a heading, a paragraph or a table cell holds such a character", async () => {
    const refused = { ok: false, code: "GR116", characters: ["→"] };
    const doc = (over: Partial<Doc>): Doc => ({ title: "Narrative", watermarks: [], blocks: [{ kind: "paragraph", text: "Fine." }], format: FORMAT, ...over });
    expect(await pdf(doc({ title: "Plan → results" }), AT)).toEqual(refused);
    expect(await pdf(doc({ watermarks: ["Draft → not for submission"] }), AT)).toEqual(refused);
    expect(await pdf(doc({ blocks: [{ kind: "heading", level: 2, text: "Need → approach" }] }), AT)).toEqual(refused);
    expect(await pdf(doc({ blocks: [{ kind: "table", header: ["Line →"], rows: [] }] }), AT)).toEqual(refused);
    const many = await pdf(
      doc({ blocks: [{ kind: "paragraph", text: "We go → there." }, { kind: "table", header: ["Line"], rows: [["中文 →"]] }] }),
      AT,
    );
    expect(many).toEqual({ ok: false, code: "GR116", characters: ["→", "中", "文"] });
  });

  it("reads back every heading and paragraph in order with pdfPageTexts, special characters, tabs and line breaks included", async () => {
    const blocks: DocBlock[] = [
      { kind: "heading", level: 1, text: "Project narrative" },
      { kind: "paragraph", text: `Fish & chips <b>bold</b> "quoted" 'single' — mañana > 3, “curly” and €12,000.` },
      { kind: "heading", level: 2, text: "Need & approach" },
      { kind: "paragraph", text: "First line\nsecond line\r\nthird line\vfourth\tline" },
      { kind: "paragraph", text: Array.from({ length: 120 }, (_, i) => WORDS[i % WORDS.length]).join(" ") }, // wraps over several lines
      { kind: "paragraph", text: "Information needed: the number of families served.", highlight: true },
    ];
    const out = await render(blocks);
    const pages = await pagesOf(out.bytes);
    expect(pages.length).toBe(out.pages);
    expect(squash(pages.join(" "))).toBe(squash(blocks.map((item) => (item.kind === "table" ? "" : item.text)).join(" ")));
  });

  it("starts a new page at a form feed inside a paragraph", async () => {
    const out = await render([{ kind: "paragraph", text: "Page one.\fPage two." }]);
    expect(out.pages).toBe(2);
    expect((await pagesOf(out.bytes)).map(squash)).toEqual(["Page one.", "Page two."]);
  });

  it("puts each watermark on every page", async () => {
    const out = await render(FIXTURE, { watermarks: MARKS });
    const pages = await pagesOf(out.bytes);
    expect(pages.length).toBe(out.pages);
    expect(out.pages).toBeGreaterThan(3);
    for (const [i, text] of pages.entries()) for (const mark of MARKS) expect(text, `page ${i + 1}`).toContain(mark);
  });

  it("gives fewer pages for the 3,000-word fixture at 11 pt with 54 pt margins than at 12 pt with 72 pt", async () => {
    const small = await render(FIXTURE, { format: { fontSizePt: 11, marginPt: 54 } });
    const standard = await render(FIXTURE, { format: { fontSizePt: 12, marginPt: 72 } });
    expect(small.pages).toBeLessThan(standard.pages);
    expect(small.pages).toBeGreaterThan(1);
  });

  it("breaks a word wider than the line between characters, never past the margin", async () => {
    const word = "Supercalifragilistic".repeat(20);
    const out = await render([{ kind: "paragraph", text: word }]);
    const lines = (await pagesOf(out.bytes)).join("\n").split("\n").filter(Boolean);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join("")).toBe(word);
    for (const line of lines) expect(drawn(StandardFonts.TimesRoman, line, 12)).toBeLessThanOrEqual(TEXT_WIDTH);
  });

  it("measures a line as Tj draws it, without kerning, so kerning pairs never push text past the margin (fix round 1, I1)", async () => {
    const text = "AVAVAV Wy. Ty. To. ".repeat(40).trim();
    const lines = (await pagesOf((await render([{ kind: "paragraph", text }])).bytes)).join("\n").split("\n").filter(Boolean);
    expect(lines.length).toBeGreaterThan(1);
    expect(squash(lines.join(" "))).toBe(squash(text));
    for (const line of lines) expect(drawn(StandardFonts.TimesRoman, line, 12), line).toBeLessThanOrEqual(TEXT_WIDTH);
  });

  it("wraps each table cell within its column, a long word included, and keeps every cell's text", async () => {
    const long = `${WORDS.join(" ")} ${"Subcontractor".repeat(4)} ${WORDS.join(" ")}`;
    const out = await render([{ kind: "table", header: ["Line", "Justification"], rows: [["", long], ["Staff", "$12,000"]] }]);
    const text = (await pagesOf(out.bytes)).join("\n");
    const cellLines = text.split("\n").filter((line) => line && long.replace(/\s/g, "").includes(line.replace(/\s/g, "")));
    expect(cellLines.length).toBeGreaterThan(2);
    expect(cellLines.join("").replace(/\s/g, "")).toBe(long.replace(/\s/g, ""));
    for (const line of cellLines) expect(drawn(StandardFonts.Helvetica, line, 12)).toBeLessThanOrEqual(TEXT_WIDTH / 2);
    const flat = text.replace(/\s/g, "");
    for (const cell of ["Line", "Justification", "Staff", "$12,000"]) expect(flat).toContain(cell);
    expect(flat.indexOf("Justification")).toBeLessThan(flat.indexOf("Staff"));
  });

  it("repeats the header row on each page a table reaches, and cuts a row taller than a page into pieces", async () => {
    const rows = Array.from({ length: 80 }, (_, i) => [`Row ${i + 1}`, "$100"]);
    const long = await pagesOf((await render([{ kind: "table", header: ["Budget line", "Amount"], rows }])).bytes);
    expect(long.length).toBeGreaterThan(1);
    for (const [i, text] of long.entries()) expect(text, `page ${i + 1}`).toContain("Budget line");
    expect(squash(long.join(" ")).match(/Row \d+/g)).toEqual(rows.map(([line]) => line));

    const tall = FIXTURE.flatMap((item) => (item.kind === "paragraph" ? [item.text] : [])).join(" ").slice(0, 9_000);
    const out = await render([{ kind: "table", header: ["Notes"], rows: [[tall]] }]);
    expect(out.pages).toBeGreaterThan(1);
    const pages = await pagesOf(out.bytes);
    for (const text of pages) expect(text).toContain("Notes");
    expect(squash(pages.join(" ").replace(/Notes/g, ""))).toBe(squash(tall));
  });

  it("never leaves a heading, or the first of two headings in a row (fix round 1, M1), alone at the bottom of a page", async () => {
    for (const levels of [[1], [1, 2]] as const)
      for (let k = 24; k <= 34; k += 1) {
        const blocks: DocBlock[] = [
          ...Array.from({ length: k }, (_, i): DocBlock => ({ kind: "paragraph", text: `Body line ${i + 1}.` })),
          ...levels.map((level): DocBlock => ({ kind: "heading", level, text: `Heading level ${level}` })),
          { kind: "paragraph", text: "After the heading." },
        ];
        const pages = await pagesOf((await render(blocks)).bytes);
        const at = (needle: string) => pages.findIndex((page) => page.includes(needle));
        for (const level of levels) expect(at(`Heading level ${level}`), `${levels.join(" and ")}, ${k} lines before`).toBe(at("After the heading."));
      }
  });

  it("names the four fonts F1 to F4 on every page and no other, so no generated name enters the file (fix round 1, M2)", async () => {
    const out = await render([...FIXTURE, { kind: "table", header: ["Line"], rows: [["Staff"]] }], { watermarks: MARKS });
    const doc = await PDFDocument.load(out.bytes, { updateMetadata: false });
    expect(doc.getPageCount()).toBeGreaterThan(3);
    for (const page of doc.getPages()) {
      const fonts = page.node.Resources()!.lookup(PDFName.of("Font"), PDFDict);
      const base = (key: string) => String(fonts.lookup(PDFName.of(key), PDFDict).get(PDFName.of("BaseFont")));
      expect(fonts.keys().map(String)).toEqual(["/F1", "/F2", "/F3", "/F4"]);
      expect(["F1", "F2", "F3", "F4"].map(base)).toEqual(["/Times-Roman", "/Times-Bold", "/Helvetica", "/Helvetica-Bold"]);
    }
  });

  it("drops the characters the DOCX strips from every text, and lists none of them under GR116 (fix round 1, M3)", async () => {
    expect(unprintable("a\u0000b\u0007c\u001f￾￿\ud800d")).toEqual([]);
    const out = await render(
      [
        { kind: "heading", level: 1, text: "Ne\u0007ed" },
        { kind: "paragraph", text: "Bell\u0007 here￾ and\ud800 lone." },
        { kind: "table", header: ["Li\u0001ne"], rows: [["Sta\u001fff"]] },
      ],
      { title: "Narr\u0000ative", watermarks: ["Dr\u0008aft"] },
    );
    expect(squash((await pagesOf(out.bytes)).join(" "))).toBe("Draft Need Bell here and lone. Line Staff");
    expect((await PDFDocument.load(out.bytes, { updateMetadata: false })).getTitle()).toBe("Narrative");
  });

  it("fits both watermarks inside the top margin at the half-inch floor, clear of the text and the page edge; refuses a third (M4)", async () => {
    const margin = 36;
    const out = await render(FIXTURE, { watermarks: MARKS, format: { fontSizePt: 12, marginPt: margin } });
    const content = (await streamsOf(out.bytes)).filter((text) => /\sTj\s/.test(text));
    expect(content.length).toBe(out.pages);
    for (const text of content) {
      const marks = [...text.matchAll(/([\d.]+) Tf[^]*?1 0 0 1 ([\d.-]+) ([\d.-]+) Tm\s*<([0-9A-Fa-f]*)> Tj/g)]
        .map(([, size, x, y, hex]) => ({ size: Number(size), x: Number(x), y: Number(y), text: Buffer.from(hex!, "hex").toString("latin1") }))
        .filter((run) => MARKS.includes(run.text));
      expect(marks.map((run) => run.text)).toEqual(MARKS);
      for (const run of marks) {
        expect(run.x).toBeGreaterThanOrEqual(margin);
        expect(run.x + drawn(StandardFonts.HelveticaBold, run.text, run.size)).toBeLessThanOrEqual(612 - margin);
        expect(run.y - 0.207 * run.size, "descenders above the text").toBeGreaterThan(792 - margin); // Helvetica-Bold's descender, 207/1000
        expect(run.y + 0.718 * run.size, "ascenders a quarter inch from the edge").toBeLessThanOrEqual(792 - 18); // its ascender, 718/1000 [A]
      }
    }
    await expect(pdf({ title: "t", watermarks: [...MARKS, "Third"], blocks: [], format: FORMAT }, AT)).rejects.toThrow(RangeError);
  });

  it("refuses a table whose cells are narrower than the widest glyph of the table fonts, and keeps it inside its cell (M5)", async () => {
    // Helvetica's "@" is the widest, 1.015 em. Ten columns at 36 pt margins are 54 pt; less 2 × size/3 of padding, that leaves 32.53 pt at
    // 32.2 pt type (one em fits, "@" at 32.68 pt does not) and 32.67 pt at 32 pt type ("@" at 32.48 pt fits)
    const widest = Math.max(...FONTS.slice(2).flatMap((name) => embedder(name).encoding.supportedCodePoints.map((code) => drawn(name, String.fromCodePoint(code), 1))));
    expect(widest).toBeCloseTo(1.015, 6);
    const table = (fontSizePt: number): Doc => ({
      title: "t",
      watermarks: [],
      blocks: [{ kind: "table", header: Array.from({ length: 10 }, () => "W"), rows: [Array.from({ length: 10 }, () => "@@@")] }],
      format: { fontSizePt, marginPt: 36 },
    });
    await expect(pdf(table(32.2), AT)).rejects.toThrow(RangeError);
    const out = await pdf(table(32), AT);
    if (!out.ok) throw new Error("refused");
    const runs = [...(await streamsOf(out.bytes)).join("\n").matchAll(/1 0 0 1 ([\d.-]+) [\d.-]+ Tm\s*<([0-9A-Fa-f]*)> Tj/g)];
    expect(runs.length).toBe(10 + 30); // each header W, and each @ on a line of its own
    for (const [, x, hex] of runs) {
      const [left, text] = [Number(x), Buffer.from(hex!, "hex").toString("latin1")];
      const column = Math.floor((left - 36) / 54);
      expect(left + drawn(text === "W" ? StandardFonts.HelveticaBold : StandardFonts.Helvetica, text, 32), `${text} in column ${column}`).toBeLessThanOrEqual(36 + (column + 1) * 54 - 32 / 3);
    }
  });

  it("marks a highlighted paragraph's lines in yellow, and nothing in a document without one", async () => {
    const yellow = /(^|\s)1 1 0 rg(\s|$)/;
    const marked = await streamsOf((await render([{ kind: "paragraph", text: "Information needed: the award amount.", highlight: true }])).bytes);
    const plain = await streamsOf((await render([{ kind: "paragraph", text: "Information needed: the award amount." }])).bytes);
    // yellow, then a closed path filled (pdf-lib draws a rectangle as m, l, l, l, h), then the text
    expect(marked.some((text) => /(^|\s)1 1 0 rg\s[^]*?\sh\s+f\s[^]*?Tj/.test(text))).toBe(true);
    expect(plain.some((text) => yellow.test(text))).toBe(false);
  });

  it("gives identical bytes for the same input and date, and other bytes for another date", async () => {
    const doc: Doc = { title: "Narrative", watermarks: MARKS, blocks: FIXTURE, format: FORMAT };
    const [a, b] = [await pdf(doc, AT), await pdf(structuredClone(doc), new Date(AT))];
    const c = await pdf(doc, new Date("2026-11-19T10:20:32Z"));
    if (!a.ok || !b.ok || !c.ok) throw new Error("refused");
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
    expect(Buffer.from(a.bytes).equals(Buffer.from(c.bytes))).toBe(false);
  });

  it("sets the title, both dates to createdAt, producer and creator to Grant writer, and writes no /ID", async () => {
    const out = await render(FIXTURE, { title: "Fundación narrative", watermarks: MARKS });
    const doc = await PDFDocument.load(out.bytes, { updateMetadata: false });
    expect(doc.getTitle()).toBe("Fundación narrative");
    expect(doc.getProducer()).toBe("Grant writer");
    expect(doc.getCreator()).toBe("Grant writer");
    expect(doc.getCreationDate()?.toISOString()).toBe(AT.toISOString());
    expect(doc.getModificationDate()?.toISOString()).toBe(AT.toISOString());
    expect(doc.context.trailerInfo.ID).toBeUndefined();
  });

  it("names no vendor, AI tool or PDF library anywhere in the file", async () => {
    const out = await render(FIXTURE, { watermarks: MARKS });
    const vendor = /pdf-?lib|pdfme|hopding|claude|anthropic|openai|chatgpt|\bgpt|gemini|co-?pilot/i;
    const doc = await PDFDocument.load(out.bytes, { updateMetadata: false });
    const info = [doc.getTitle(), doc.getAuthor(), doc.getSubject(), doc.getKeywords(), doc.getProducer(), doc.getCreator()];
    for (const text of [Buffer.from(out.bytes).toString("latin1"), ...(await streamsOf(out.bytes)), ...info.map(String)]) expect(text).not.toMatch(vendor);
  });

  // Golden bytes. A download rebuilds an export's bytes and compares their sha-256 with the stored content_hash (spec §15.6), so a change
  // to this hash makes every older export fail with GR115 ("can no longer be rebuilt exactly"). Changing it needs a ruling first.
  it("gives the pinned bytes for one fixed document", async () => {
    const out = await render(
      [
        { kind: "heading", level: 1, text: "Need" },
        { kind: "paragraph", text: "We serve 120 families — in Niño County & nearby.", highlight: true },
        { kind: "heading", level: 2, text: "Budget" },
        { kind: "table", header: ["Line", "Amount"], rows: [["Staff", "$12,000"]] },
      ],
      { title: "Golden narrative", watermarks: MARKS },
    );
    expect(createHash("sha256").update(out.bytes).digest("hex")).toBe("111c74e4c500990f9eebfeb5b810df7e0f1b57cb9efa807fc69a54318dcd269e");
  });

  it("refuses a format outside its bounds, a table row whose cell count is not the header's, and an invalid date", async () => {
    const doc = (over: Partial<Doc>): Doc => ({ title: "t", watermarks: [], blocks: [], format: FORMAT, ...over });
    for (const format of [{ fontSizePt: Number.NaN, marginPt: 72 }, { fontSizePt: 5, marginPt: 72 }, { fontSizePt: 12, marginPt: 20 }, { fontSizePt: 12, marginPt: 200 }])
      await expect(pdf(doc({ format }), AT), JSON.stringify(format)).rejects.toThrow(RangeError);
    await expect(pdf(doc({ blocks: [{ kind: "table", header: [], rows: [] }] }), AT)).rejects.toThrow(RangeError);
    await expect(pdf(doc({ blocks: [{ kind: "table", header: ["A", "B"], rows: [["1"]] }] }), AT)).rejects.toThrow(RangeError);
    await expect(pdf(doc({}), new Date(Number.NaN))).rejects.toThrow(RangeError);
    const empty = await pdf(doc({}), AT);
    expect(empty.ok && empty.pages).toBe(1);
  });
});
