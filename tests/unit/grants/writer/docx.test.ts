// Grant writer Phase 4 Task 19 (spec §15.2; rulings T19-a, T19-c, T19-d): the ZIP and DOCX writers, read back with yauzl and the existing
// extract/docx-text.ts.
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import sax from "sax";
import { describe, expect, it } from "vitest";
import yauzl, { type Entry } from "yauzl";
import { docxText } from "@/lib/grants/extract/docx-text";
import { type DocBlock, docx } from "@/lib/grants/writer/export/docx";
import { zip } from "@/lib/grants/writer/export/zip";

const AT = new Date("2026-11-19T10:20:30Z");
// the six parts of spec §15.2 and word/settings.xml (ruling T19-d)
const PARTS = ["[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml", "word/settings.xml", "word/_rels/document.xml.rels", "docProps/core.xml"];

type Read = { entry: Entry; data: Buffer };
/** Every entry with its bytes, in the order of the central directory. */
const unzip = (bytes: Uint8Array) =>
  new Promise<Read[]>((resolve, reject) => {
    yauzl.fromBuffer(Buffer.from(bytes), { lazyEntries: true, validateEntrySizes: true, strictFileNames: true }, (error, file) => {
      if (error || !file) return reject(error);
      const read: Read[] = [];
      file.on("entry", (entry: Entry) =>
        file.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) return reject(streamError);
          const chunks: Buffer[] = [];
          stream.on("data", (chunk: Buffer) => chunks.push(chunk));
          stream.on("error", reject);
          stream.on("end", () => {
            read.push({ entry, data: Buffer.concat(chunks) });
            file.readEntry();
          });
        }),
      );
      file.once("end", () => resolve(read));
      file.once("error", reject);
      file.readEntry();
    });
  });

const partsOf = async (bytes: Uint8Array) => new Map((await unzip(bytes)).map(({ entry, data }) => [entry.fileName, data.toString("utf8")]));
const textOf = async (bytes: Uint8Array) => {
  const read = await docxText(bytes);
  if (read.status !== "read") throw new Error(`not read: ${read.status}`);
  return read.pages.map((page) => page.text).join("");
};
/** sax strict: throws on any XML that is not well-formed. */
const wellFormed = (xml: string) => sax.parser(true).write(xml).close();

const TRICKY = `Fish & chips <b>bold</b> "quoted" 'single' — mañana > 3`;
const BLOCKS: DocBlock[] = [
  { kind: "heading", level: 1, text: "Project narrative" },
  { kind: "paragraph", text: TRICKY },
  { kind: "paragraph", text: "  lead and trail  " },
  { kind: "heading", level: 2, text: "Need & approach" },
  { kind: "paragraph", text: "Information needed: the number of families served.", highlight: true },
  { kind: "table", header: ["Line", "Amount"], rows: [["Staff — coordinator", "$12,000"], ["Niño <program> & \"supplies\"", "$1,500"]] },
  { kind: "paragraph", text: "" },
];
/** What docx-text gives back: each paragraph's text and a line break (a table gives one paragraph per cell, row by row). */
const expected = (blocks: DocBlock[]) =>
  blocks
    .flatMap((block) => (block.kind === "table" ? [...block.header, ...block.rows.flat()] : [block.text]))
    .map((text) => `${text}\n`)
    .join("");
const HEADER_REL = /Id="(rId\d+)" Type="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\/header" Target="header1\.xml"/;

describe("zip", () => {
  it("opens with yauzl: each entry stored as it is (ruling T19-a), its data, CRC, sizes and time what was written", async () => {
    const entries = [
      { name: "a.txt", data: new TextEncoder().encode("hello ".repeat(500)) },
      { name: "folder/b.bin", data: Uint8Array.from({ length: 300 }, (_, i) => (i * 37) % 256) },
      { name: "empty.txt", data: new Uint8Array() },
    ];
    const read = await unzip(zip(entries, AT));
    expect(read.map(({ entry }) => entry.fileName)).toEqual(entries.map((entry) => entry.name));
    read.forEach(({ entry, data }, i) => {
      expect(data.equals(entries[i]!.data), entry.fileName).toBe(true);
      expect(entry.crc32, entry.fileName).toBe(crc32(entries[i]!.data));
      expect([entry.compressionMethod, entry.versionNeededToExtract], entry.fileName).toEqual([0, 10]);
      expect([entry.compressedSize, entry.uncompressedSize], entry.fileName).toEqual([entries[i]!.data.length, entries[i]!.data.length]);
      expect(entry.getLastModDate({ timezone: "UTC" }).toISOString()).toBe("2026-11-19T10:20:30.000Z");
    });
  });

  it("writes the standard CRC-32 check value for the bytes of 123456789", async () => {
    const [read] = await unzip(zip([{ name: "check.txt", data: new TextEncoder().encode("123456789") }], AT));
    expect(read!.entry.crc32).toBe(0xcbf43926);
  });

  it("gives identical bytes for the same entries and time, and different bytes for another time", () => {
    const entries = [{ name: "a.txt", data: new TextEncoder().encode("same") }];
    expect(Buffer.from(zip(entries, AT)).equals(Buffer.from(zip(entries, new Date(AT))))).toBe(true);
    expect(Buffer.from(zip(entries, AT)).equals(Buffer.from(zip(entries, new Date("2026-11-20T10:20:30Z"))))).toBe(false);
  });

  it("refuses a name that is not printable ASCII, unsafe as a path, or given twice, and a time a zip cannot hold", () => {
    const data = new Uint8Array([1]);
    for (const name of ["mañana.txt", "naïve.docx", "a\u0000b", "tab\there", "", "/abs.txt", "..\\up.txt", "a/../b.txt", "back\\slash"])
      expect(() => zip([{ name, data }], AT), JSON.stringify(name)).toThrow(RangeError);
    expect(() => zip([{ name: "a.txt", data }, { name: "a.txt", data }], AT)).toThrow(RangeError);
    expect(() => zip([{ name: "a.txt", data }], new Date("1979-12-31T23:59:59Z"))).toThrow(RangeError);
    expect(() => zip([{ name: "a.txt", data }], new Date("not a date"))).toThrow(RangeError);
  });
});

describe("docx", () => {
  it("holds exactly the six parts of spec §15.2 and word/settings.xml when there are no watermarks, and no header", async () => {
    const parts = await partsOf(docx({ title: "Narrative", watermarks: [], blocks: BLOCKS }, AT));
    expect([...parts.keys()]).toEqual(PARTS);
    for (const [name, xml] of parts) expect(() => wellFormed(xml), name).not.toThrow();
    expect(parts.get("[Content_Types].xml")).not.toContain("header");
    expect(parts.get("word/_rels/document.xml.rels")).not.toContain("header");
    expect(parts.get("word/document.xml")).not.toContain("headerReference");
  });

  it("sets Word's compatibility mode to 15 in word/settings.xml, with its content type and relationship (ruling T19-d)", async () => {
    const parts = await partsOf(docx({ title: "Narrative", watermarks: [], blocks: BLOCKS }, AT));
    expect(parts.get("word/settings.xml")).toContain(
      `<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat>`,
    );
    expect(parts.get("[Content_Types].xml")).toContain(
      `<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>`,
    );
    expect(parts.get("word/_rels/document.xml.rels")).toMatch(/Type="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\/settings" Target="settings\.xml"/);
  });

  it("puts each watermark in its own paragraph of a page header part that the section references, escaped (ruling T19-c)", async () => {
    const marks = ["Draft, not for submission", "TEST DATA. NOT FOR SUBMISSION. <&>"];
    const parts = await partsOf(docx({ title: "Narrative", watermarks: marks, blocks: BLOCKS }, AT));
    expect([...parts.keys()]).toEqual([...PARTS, "word/header1.xml"]);
    for (const [name, xml] of parts) expect(() => wellFormed(xml), name).not.toThrow();
    const header = parts.get("word/header1.xml")!;
    expect(header.match(/<w:p>/g)).toHaveLength(2);
    expect(header).toMatch(/<w:p>.*Draft, not for submission<\/w:t><\/w:r><\/w:p><w:p>.*TEST DATA\. NOT FOR SUBMISSION\. &lt;&amp;&gt;<\/w:t><\/w:r><\/w:p><\/w:hdr>$/);
    expect(parts.get("[Content_Types].xml")).toContain(
      `<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>`,
    );
    const id = HEADER_REL.exec(parts.get("word/_rels/document.xml.rels")!)?.[1];
    expect(id).toBeDefined();
    expect(parts.get("word/document.xml")).toContain(`<w:headerReference w:type="default" r:id="${id}"/>`);
    // the body's text is the blocks' only: the watermarks are not body text
    expect(await textOf(docx({ title: "Narrative", watermarks: marks, blocks: BLOCKS }, AT))).toBe(expected(BLOCKS));
  });

  it("reads back every block's text exactly with extract/docx-text.ts, &, <, quotes, an em dash, ñ and edge spaces included", async () => {
    expect(await textOf(docx({ title: "Narrative", watermarks: [], blocks: BLOCKS }, AT))).toBe(expected(BLOCKS));
  });

  it("keeps a text holding </w:t><w:t> or other markup as one literal text, never as markup", async () => {
    const blocks: DocBlock[] = [
      { kind: "paragraph", text: `a</w:t><w:t>b` },
      { kind: "paragraph", text: `</w:t></w:r></w:p><w:p><w:r><w:t>injected` },
      { kind: "heading", level: 1, text: `]]><!-- x --><?pi?>&amp;` },
    ];
    const bytes = docx({ title: `</dc:title><x/>`, watermarks: [`</w:t></w:r></w:p></w:hdr>`], blocks }, AT);
    expect(await textOf(bytes)).toBe(expected(blocks));
    const parts = await partsOf(bytes);
    expect(parts.get("word/document.xml")).toContain("a&lt;/w:t&gt;&lt;w:t&gt;b");
    expect(parts.get("word/document.xml")!.match(/<w:p>/g)).toHaveLength(3); // one paragraph per block, none injected
    expect(parts.get("docProps/core.xml")).toContain("<dc:title>&lt;/dc:title&gt;&lt;x/&gt;</dc:title>");
    for (const [name, xml] of parts) expect(() => wellFormed(xml), name).not.toThrow();
  });

  it("writes a tab and a line break inside a text as Word's own tab and break, read back as the same characters; CR LF becomes LF", async () => {
    const blocks: DocBlock[] = [{ kind: "paragraph", text: "one\ttwo\nthree\r\nfour\rfive" }];
    const bytes = docx({ title: "t", watermarks: [], blocks }, AT);
    expect(await textOf(bytes)).toBe("one\ttwo\nthree\nfour\nfive\n");
    expect((await partsOf(bytes)).get("word/document.xml")).toContain("<w:tab/>");
  });

  it("writes a vertical tab as a line break and a form feed as a page break, never deleting them; in the title both become LF", async () => {
    const bytes = docx({ title: "t\u000Bu\u000Cv", watermarks: [], blocks: [{ kind: "paragraph", text: "line one\u000Bline two\u000Cpage two" }] }, AT);
    expect(await textOf(bytes)).toBe("line one\nline two\npage two\n");
    const parts = await partsOf(bytes);
    expect(parts.get("word/document.xml")).toContain(`line one</w:t><w:br/><w:t xml:space="preserve">line two</w:t><w:br w:type="page"/><w:t xml:space="preserve">page two`);
    expect(parts.get("docProps/core.xml")).toContain("<dc:title>t\nu\nv</dc:title>");
    for (const [name, xml] of parts) expect(() => wellFormed(xml), name).not.toThrow();
  });

  it("strips the characters XML 1.0 forbids (other controls than tab, LF, CR, VT and FF; U+FFFE, U+FFFF; lone surrogates), DEL and C1 (ruling T20-d), and keeps the rest", async () => {
    const blocks: DocBlock[] = [{ kind: "paragraph", text: "a\u0000b\u0008c\u001Fd\uFFFEe\uFFFFf\uD800g\uDC00h \u{1F600} \u0085\u007F\u009F constructor \u00A0" }];
    const bytes = docx({ title: "t\u0001", watermarks: ["w\u0002"], blocks }, AT);
    expect(await textOf(bytes)).toBe("abcdefgh \u{1F600}  constructor \u00A0\n");
    for (const [name, xml] of await partsOf(bytes)) expect(() => wellFormed(xml), name).not.toThrow();
  });

  it("puts an empty paragraph between two adjacent tables, so Word does not merge them, and nowhere else", async () => {
    const one = { kind: "table" as const, header: ["A"], rows: [["1"]] };
    const two = { kind: "table" as const, header: ["B"], rows: [["2"]] };
    const bytes = docx({ title: "t", watermarks: [], blocks: [one, two, { kind: "paragraph", text: "after" }, one] }, AT);
    const document = (await partsOf(bytes)).get("word/document.xml")!;
    expect(document).toContain("</w:tbl><w:p/><w:tbl>");
    expect(document.match(/<w:p\/>/g)).toHaveLength(1);
    expect(await textOf(bytes)).toBe("A\n1\n\nB\n2\nafter\nA\n1\n");
  });

  it("marks a highlighted paragraph's text, and only that one", async () => {
    const document = (await partsOf(docx({ title: "t", watermarks: [], blocks: BLOCKS }, AT))).get("word/document.xml")!;
    expect(document.match(/<w:highlight w:val="yellow"\/>/g)).toHaveLength(1);
    expect(document).toMatch(/<w:highlight w:val="yellow"\/><\/w:rPr><w:t xml:space="preserve">Information needed: /);
  });

  it("styles headings by level and writes the title and the date given into the core properties", async () => {
    const parts = await partsOf(docx({ title: "Fish & chips — ñ", watermarks: [], blocks: BLOCKS }, AT));
    expect(parts.get("word/document.xml")!.match(/<w:pStyle w:val="Heading1"\/>/g)).toHaveLength(1);
    expect(parts.get("word/document.xml")!.match(/<w:pStyle w:val="Heading2"\/>/g)).toHaveLength(1);
    expect(parts.get("word/styles.xml")).toContain(`w:styleId="Heading1"`);
    expect(parts.get("word/styles.xml")).toContain(`w:styleId="Heading2"`);
    expect(parts.get("docProps/core.xml")).toContain("<dc:title>Fish &amp; chips — ñ</dc:title>");
    expect(parts.get("docProps/core.xml")).toContain(`<dcterms:created xsi:type="dcterms:W3CDTF">2026-11-19T10:20:30Z</dcterms:created>`);
    expect(parts.get("docProps/core.xml")).toContain(`<dcterms:modified xsi:type="dcterms:W3CDTF">2026-11-19T10:20:30Z</dcterms:modified>`);
  });

  it("gives identical bytes for the same input and date twice", () => {
    const doc = { title: "Narrative", watermarks: ["Draft, not for submission"], blocks: BLOCKS };
    expect(Buffer.from(docx(doc, AT)).equals(Buffer.from(docx(structuredClone(doc), new Date(AT))))).toBe(true);
    expect(Buffer.from(docx(doc, AT)).equals(Buffer.from(docx(doc, new Date("2026-11-19T10:20:32Z"))))).toBe(false);
  });

  // Golden bytes. A download rebuilds an export's bytes and compares their sha-256 with the stored content_hash (spec §15.6), so a change
  // to this hash makes every older export fail with GR115 ("can no longer be rebuilt exactly"). Changing it needs a ruling first.
  it("gives the pinned bytes for one fixed document", () => {
    const bytes = docx(
      {
        title: "Golden narrative",
        watermarks: ["Draft, not for submission", "TEST DATA. NOT FOR SUBMISSION."],
        blocks: [
          { kind: "heading", level: 1, text: "Need" },
          { kind: "paragraph", text: "We serve 120 families — in Niño County & nearby.", highlight: true },
          { kind: "heading", level: 2, text: "Budget" },
          { kind: "table", header: ["Line", "Amount"], rows: [["Staff", "$12,000"]] },
        ],
      },
      AT,
    );
    expect(createHash("sha256").update(bytes).digest("hex")).toBe("086f493bcec2f4ac1420fac4e8fc72de2fa985be3eae5924e6329235d23e8f55");
  });

  // Task 21 fix round 1, ruling T21-c: an optional format sets the type size (headings scale with it), the page margins, the header's
  // distance and the table width; the default format gives the bytes of no format
  it("takes an optional format: type size and margins; the default format changes no byte", async () => {
    const doc = { title: "t", watermarks: ["w"], blocks: [{ kind: "heading" as const, level: 1 as const, text: "H" }, { kind: "table" as const, header: ["A", "B"], rows: [["1", "2"]] }] };
    const parts = await partsOf(docx({ ...doc, format: { fontSizePt: 11, marginPt: 36 } }, AT));
    const styles = parts.get("word/styles.xml")!;
    expect(styles).toContain(`<w:sz w:val="22"/><w:szCs w:val="22"/>`);
    expect(styles).toContain(`<w:sz w:val="29"/>`); // heading 1 at 4/3 of the type, in half points
    const document = parts.get("word/document.xml")!;
    expect(document).toContain(`<w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720" w:header="360" w:footer="360" w:gutter="0"/>`);
    expect(document).toContain(`<w:tblW w:w="10800" w:type="dxa"/>`); // 8.5 inches less two half-inch margins
    for (const [name, xml] of parts) expect(() => wellFormed(xml), name).not.toThrow();
    expect(Buffer.from(docx({ ...doc, format: { fontSizePt: 12, marginPt: 72 } }, AT)).equals(Buffer.from(docx(doc, AT)))).toBe(true);
  });

  it("refuses a table with no columns or a row whose cell count is not the header's", () => {
    const doc = (header: string[], rows: string[][]) => ({ title: "t", watermarks: [], blocks: [{ kind: "table" as const, header, rows }] });
    expect(() => docx(doc([], []), AT)).toThrow(RangeError);
    expect(() => docx(doc(["A", "B"], [["1"]]), AT)).toThrow(RangeError);
    expect(() => docx(doc(["A"], [["1", "2"]]), AT)).toThrow(RangeError);
    expect(() => docx(doc(["A", "B"], [["1", "2"]]), AT)).not.toThrow();
  });
});
