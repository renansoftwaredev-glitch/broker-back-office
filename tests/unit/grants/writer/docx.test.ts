// Grant writer Phase 4 Task 19 (spec §15.2): the ZIP and DOCX writers, read back with yauzl and the existing extract/docx-text.ts.
import { crc32 } from "node:zlib";
import sax from "sax";
import { describe, expect, it } from "vitest";
import yauzl, { type Entry } from "yauzl";
import { docxText } from "@/lib/grants/extract/docx-text";
import { type DocBlock, docx } from "@/lib/grants/writer/export/docx";
import { zip } from "@/lib/grants/writer/export/zip";

const AT = new Date("2026-11-19T10:20:30Z");
const SIX = ["[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml", "word/_rels/document.xml.rels", "docProps/core.xml"];

type Read = { entry: Entry; data: Buffer };
/** Every entry with its inflated bytes, in the order of the central directory. */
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

describe("zip", () => {
  it("opens with yauzl: each entry's data, CRC, size and time are what was written", async () => {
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
      expect(entry.compressionMethod).toBe(8);
      expect(entry.getLastModDate({ timezone: "UTC" }).toISOString()).toBe("2026-11-19T10:20:30.000Z");
    });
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
  it("holds exactly the six parts of spec §15.2 when there is no watermark, each well-formed XML", async () => {
    const parts = await partsOf(docx({ title: "Narrative", watermark: null, blocks: BLOCKS }, AT));
    expect([...parts.keys()]).toEqual(SIX);
    for (const [name, xml] of parts) expect(() => wellFormed(xml), name).not.toThrow();
  });

  it("puts the watermark in a page header part that the section references, escaped", async () => {
    const parts = await partsOf(docx({ title: "Narrative", watermark: "TEST DATA. NOT FOR SUBMISSION. <&>", blocks: BLOCKS }, AT));
    expect([...parts.keys()]).toEqual([...SIX, "word/header1.xml"]);
    for (const [name, xml] of parts) expect(() => wellFormed(xml), name).not.toThrow();
    expect(parts.get("word/header1.xml")).toContain("TEST DATA. NOT FOR SUBMISSION. &lt;&amp;&gt;</w:t>");
    expect(parts.get("[Content_Types].xml")).toContain(
      `<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>`,
    );
    const id = /Id="(rId\d+)" Type="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\/header" Target="header1\.xml"/.exec(
      parts.get("word/_rels/document.xml.rels")!,
    )?.[1];
    expect(id).toBeDefined();
    expect(parts.get("word/document.xml")).toContain(`<w:headerReference w:type="default" r:id="${id}"/>`);
    // the body's text is the blocks' only: the watermark is not body text
    expect(await textOf(docx({ title: "Narrative", watermark: "Draft, not for submission", blocks: BLOCKS }, AT))).toBe(expected(BLOCKS));
  });

  it("reads back every block's text exactly with extract/docx-text.ts, &, <, quotes, an em dash and ñ included", async () => {
    expect(await textOf(docx({ title: "Narrative", watermark: null, blocks: BLOCKS }, AT))).toBe(expected(BLOCKS));
  });

  it("keeps a text holding </w:t><w:t> or other markup as one literal text, never as markup", async () => {
    const blocks: DocBlock[] = [
      { kind: "paragraph", text: `a</w:t><w:t>b` },
      { kind: "paragraph", text: `</w:t></w:r></w:p><w:p><w:r><w:t>injected` },
      { kind: "heading", level: 1, text: `]]><!-- x --><?pi?>&amp;` },
    ];
    const bytes = docx({ title: `</dc:title><x/>`, watermark: `</w:t></w:r></w:p></w:hdr>`, blocks }, AT);
    expect(await textOf(bytes)).toBe(expected(blocks));
    const parts = await partsOf(bytes);
    expect(parts.get("word/document.xml")).toContain("a&lt;/w:t&gt;&lt;w:t&gt;b");
    expect(parts.get("word/document.xml")!.match(/<w:p>/g)).toHaveLength(3); // one paragraph per block, none injected
    expect(parts.get("docProps/core.xml")).toContain("<dc:title>&lt;/dc:title&gt;&lt;x/&gt;</dc:title>");
    for (const [name, xml] of parts) expect(() => wellFormed(xml), name).not.toThrow();
  });

  it("writes a tab and a line break inside a text as Word's own tab and break, read back as the same characters; CR LF becomes LF", async () => {
    const blocks: DocBlock[] = [{ kind: "paragraph", text: "one\ttwo\nthree\r\nfour\rfive" }];
    const bytes = docx({ title: "t", watermark: null, blocks }, AT);
    expect(await textOf(bytes)).toBe("one\ttwo\nthree\nfour\nfive\n");
    expect((await partsOf(bytes)).get("word/document.xml")).toContain("<w:tab/>");
  });

  it("strips the characters XML 1.0 forbids (controls other than tab, LF and CR, U+FFFE, U+FFFF, lone surrogates) and keeps the rest", async () => {
    const blocks: DocBlock[] = [{ kind: "paragraph", text: "a\u0000b\u0008c\u000Bd\u000Ce\u001Ff￾g￿h\uD800i\uDC00j \u{1F600} \u0085" }];
    const bytes = docx({ title: "t\u0001", watermark: "w\u0002", blocks }, AT);
    expect(await textOf(bytes)).toBe("abcdefghij \u{1F600} \u0085\n");
    for (const [name, xml] of await partsOf(bytes)) expect(() => wellFormed(xml), name).not.toThrow();
  });

  it("marks a highlighted paragraph's text, and only that one", async () => {
    const document = (await partsOf(docx({ title: "t", watermark: null, blocks: BLOCKS }, AT))).get("word/document.xml")!;
    expect(document.match(/<w:highlight w:val="yellow"\/>/g)).toHaveLength(1);
    expect(document).toMatch(/<w:highlight w:val="yellow"\/><\/w:rPr><w:t xml:space="preserve">Information needed: /);
  });

  it("styles headings by level and writes the title and the date given into the core properties", async () => {
    const parts = await partsOf(docx({ title: "Fish & chips — ñ", watermark: null, blocks: BLOCKS }, AT));
    expect(parts.get("word/document.xml")!.match(/<w:pStyle w:val="Heading1"\/>/g)).toHaveLength(1);
    expect(parts.get("word/document.xml")!.match(/<w:pStyle w:val="Heading2"\/>/g)).toHaveLength(1);
    expect(parts.get("word/styles.xml")).toContain(`w:styleId="Heading1"`);
    expect(parts.get("word/styles.xml")).toContain(`w:styleId="Heading2"`);
    expect(parts.get("docProps/core.xml")).toContain("<dc:title>Fish &amp; chips — ñ</dc:title>");
    expect(parts.get("docProps/core.xml")).toContain(`<dcterms:created xsi:type="dcterms:W3CDTF">2026-11-19T10:20:30Z</dcterms:created>`);
    expect(parts.get("docProps/core.xml")).toContain(`<dcterms:modified xsi:type="dcterms:W3CDTF">2026-11-19T10:20:30Z</dcterms:modified>`);
  });

  it("gives identical bytes for the same input and date twice", () => {
    const doc = { title: "Narrative", watermark: "Draft, not for submission", blocks: BLOCKS };
    expect(Buffer.from(docx(doc, AT)).equals(Buffer.from(docx(structuredClone(doc), new Date(AT))))).toBe(true);
    expect(Buffer.from(docx(doc, AT)).equals(Buffer.from(docx(doc, new Date("2026-11-19T10:20:32Z"))))).toBe(false);
  });

  it("refuses a table with no columns or a row whose cell count is not the header's", () => {
    const doc = (header: string[], rows: string[][]) => ({ title: "t", watermark: null, blocks: [{ kind: "table" as const, header, rows }] });
    expect(() => docx(doc([], []), AT)).toThrow(RangeError);
    expect(() => docx(doc(["A", "B"], [["1"]]), AT)).toThrow(RangeError);
    expect(() => docx(doc(["A"], [["1", "2"]]), AT)).toThrow(RangeError);
    expect(() => docx(doc(["A", "B"], [["1", "2"]]), AT)).not.toThrow();
  });
});
