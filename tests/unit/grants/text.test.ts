// Task 6 (spec §7.2, F3; Review Focus 3): a document's page text for fact extraction, and the files that must end with a plain status:
// locked, scanned, huge and crafted. The real worker threads run here (the parse worker and the PDF scan's); no model and no network.
import { readFileSync } from "node:fs";
import type { WorkerOptions } from "node:worker_threads";
import { crc32, deflateRawSync } from "node:zlib";
import { PDFDocument, StandardFonts } from "@pdfme/pdf-lib";
import sax from "sax";
import { describe, expect, it, vi } from "vitest";
import { pdfPageTexts } from "@/lib/funding/statement-scan";
import { DOCX_MAX_ENTRIES, DOCX_MAX_UNPACKED, docxText } from "@/lib/grants/extract/docx-text";
import { documentPages, EXTRACT_MAX_CHARS, EXTRACT_MAX_PAGES, OFFICIAL_LIMITS } from "@/lib/grants/extract/text";

// The real Worker, watched. Only the parse worker (started from a file URL) is touched; the PDF scan's worker is code text and runs as is.
// `flag` passes the test-only workerData flag, `hang` posts "__test_hang" before the job, `replace` starts other code in its place,
// `fail` makes every Worker constructor throw. `jobs` keeps the char cap each parse job was sent, `pdfCaps` the PDF worker's caps.
const watch = vi.hoisted(() => ({
  flag: false,
  hang: false,
  fail: false,
  replace: null as URL | null,
  started: 0,
  exited: 0,
  options: [] as unknown[],
  jobs: [] as unknown[],
  pdfCaps: [] as unknown[],
}));
vi.mock("node:worker_threads", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:worker_threads")>();
  class Watched extends real.Worker {
    constructor(file: string | URL, options: WorkerOptions) {
      if (watch.fail) throw new Error("no threads");
      const parse = file instanceof URL;
      super(parse && watch.replace ? watch.replace : file, parse && watch.flag ? { ...options, workerData: { testHooks: true } } : options);
      if (!parse) {
        const data = options.workerData as { maxPages: number; maxTotalChars: number };
        watch.pdfCaps.push({ maxPages: data.maxPages, maxTotalChars: data.maxTotalChars });
        return;
      }
      watch.started += 1;
      watch.options.push(options);
      this.once("exit", () => (watch.exited += 1));
      if (watch.hang) this.postMessage("__test_hang");
    }
    override postMessage(value: unknown, transferList?: Parameters<InstanceType<typeof real.Worker>["postMessage"]>[1]) {
      if (typeof value === "object" && value) watch.jobs.push((value as { maxChars?: unknown }).maxChars);
      super.postMessage(value, transferList);
    }
  }
  return { ...real, default: { ...real, Worker: Watched }, Worker: Watched };
});

const PDF = "application/pdf";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MAIN = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
const FIXTURES = "tests/fixtures/grants/docs";

// A PDF drawn here: each page's lines in Helvetica.
async function pdfOf(pages: string[][]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage([612, 792]);
    lines.forEach((line, i) => page.drawText(line, { x: 50, y: 740 - i * 16, size: 11, font }));
  }
  return doc.save();
}

// The fixture writer (this file only): a zip with Deflate entries, each declaring its true size unless `declared` says otherwise.
type ZipEntry = { name: string; data: string; declared?: number };
function zipOf(entries: ZipEntry[]): Uint8Array {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const data = Buffer.from(entry.data);
    const packed = deflateRawSync(data);
    const name = Buffer.from(entry.name);
    const [crc, size] = [crc32(data), entry.declared ?? data.length];
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    parts.push(local, name, packed);
    directory.push(central, name);
    offset += local.length + name.length + packed.length;
  }
  const listing = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(listing.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, listing, end]));
}

const typesXml = (body = `<Override PartName="/word/document.xml" ContentType="${MAIN}"/>`) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${body}</Types>`;
const documentXml = (body: string, prolog = "") =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${prolog}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`;
const paragraphs = (texts: string[]) => texts.map((text) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`).join("");
const docxOf = (document: string, opts: { types?: string; declared?: number; extra?: ZipEntry[] } = {}) =>
  zipOf([{ name: "[Content_Types].xml", data: opts.types ?? typesXml() }, { name: "word/document.xml", data: document, declared: opts.declared }, ...(opts.extra ?? [])]);
const failed = (code: string) => ({ status: "failed", code });

// Each PDF check opens a worker that loads the PDF library, which a loaded machine takes past the 5 s default.
const LOADED_MS = 60_000;

describe("documentPages", { timeout: LOADED_MS }, () => {
  it("uses the limits of the global constraints", () => {
    expect([EXTRACT_MAX_PAGES, EXTRACT_MAX_CHARS, DOCX_MAX_UNPACKED, DOCX_MAX_ENTRIES]).toEqual([150, 400_000, 20 * 1024 * 1024, 2_000]);
  });

  it("a 2-page text PDF returns 2 pages with their words", async () => {
    const bytes = await pdfOf([["Acme Farms Cooperative", "Founded in 1998"], ["Annual budget 250,000"]]);
    const read = await documentPages(bytes, PDF);
    expect(read.status).toBe("read");
    if (read.status !== "read") return;
    expect(read.pages.map((p) => p.page)).toEqual([1, 2]);
    expect(read.pages[0]!.text).toContain("Acme Farms Cooperative");
    expect(read.pages[0]!.text).toContain("Founded in 1998");
    expect(read.pages[1]!.text).toContain("Annual budget 250,000");
    expect(read.pages[0]!.text).not.toContain("Annual budget");
  });

  it("an image-only PDF returns no_text", async () => {
    const doc = await PDFDocument.create();
    const image = await doc.embedPng(readFileSync(`${FIXTURES}/scan.png`));
    doc.addPage([612, 792]).drawImage(image, { x: 0, y: 0, width: 612, height: 792 });
    expect(await documentPages(await doc.save(), PDF)).toEqual({ status: "no_text", code: "no_text" });
  });

  it("an encrypted PDF returns failed, code pdf_locked", async () => {
    expect(await documentPages(new Uint8Array(readFileSync(`${FIXTURES}/locked.pdf`)), PDF)).toEqual(failed("pdf_locked"));
  });

  it("a 151-page PDF returns too_large", async () => {
    const bytes = await pdfOf(Array.from({ length: EXTRACT_MAX_PAGES + 1 }, () => []));
    expect(await documentPages(bytes, PDF)).toEqual({ status: "too_large", code: "too_many_pages" });
  });

  it("a 300-page PDF is too_large at the customer limits and read at the official ones", async () => {
    const bytes = await pdfOf(Array.from({ length: 300 }, (_, i) => [`Page ${i + 1} of the announcement`]));
    expect(OFFICIAL_LIMITS).toEqual({ maxPages: 400, maxChars: 1_500_000 });
    expect(await documentPages(bytes, PDF)).toEqual({ status: "too_large", code: "too_many_pages" });
    const read = await documentPages(bytes, PDF, OFFICIAL_LIMITS);
    expect(read.status).toBe("read");
    if (read.status === "read") expect(read.pages).toHaveLength(300);
  });

  it("bytes that are not a PDF, sent as a PDF, return failed", async () => {
    expect(await documentPages(new TextEncoder().encode("hello"), PDF)).toEqual(failed("pdf_invalid"));
  });

  it("a DOCX returns its paragraphs in order, runs joined, the XML entities and character references as text", async () => {
    const before = watch.options.length;
    const body =
      "<w:p><w:r><w:t>Acme </w:t></w:r><w:r><w:t>Farms</w:t></w:r></w:p>" +
      paragraphs(["Smith &amp; Sons &lt;LLC&gt; &quot;quoted&quot; &apos;x&apos;", "Caf&#233; &#x41;"]) +
      "<w:p><w:r><w:delText>deleted</w:delText></w:r></w:p>" +
      paragraphs(["Third"]);
    expect(await documentPages(docxOf(documentXml(body)), DOCX)).toEqual({
      status: "read",
      pages: [{ page: 1, text: "Acme Farms\nSmith & Sons <LLC> \"quoted\" 'x'\nCafé A\n\nThird\n" }],
    });
    // the worker's own heap limit and no environment (the parser of an untrusted file sees no key)
    expect(watch.options.slice(before)).toEqual([expect.objectContaining({ env: {}, resourceLimits: { maxOldGenerationSizeMb: 256 } })]);
  });

  it("a DOCX gives one page per 3,000 characters", async () => {
    const read = await documentPages(docxOf(documentXml(paragraphs(["a".repeat(6_999)]))), DOCX);
    expect(read.status === "read" && read.pages.map((p) => [p.page, p.text.length])).toEqual([[1, 3_000], [2, 3_000], [3, 1_000]]);
  });

  it("a DOCX over EXTRACT_MAX_CHARS returns too_large; an empty one returns no_text", async () => {
    expect(await documentPages(docxOf(documentXml(paragraphs(["a".repeat(EXTRACT_MAX_CHARS)]))), DOCX)).toEqual({ status: "too_large", code: "too_many_chars" });
    expect(await documentPages(docxOf(documentXml(paragraphs([" "]))), DOCX)).toEqual({ status: "no_text", code: "no_text" });
  });

  it("a DOCX whose document.xml declares a small size but inflates past it returns failed, code docx_size_mismatch", async () => {
    expect(await documentPages(docxOf(documentXml(paragraphs(["a".repeat(100_000)])), { declared: 1_000 }), DOCX)).toEqual(failed("docx_size_mismatch"));
  });

  it("an honest entry over DOCX_MAX_UNPACKED returns failed, code docx_too_big, and stops reading at the limit", async () => {
    // whitespace outside any w:t: no text is collected, so the char cap does not end the read first
    const bytes = docxOf(documentXml(`<w:p>${" ".repeat(DOCX_MAX_UNPACKED * 2)}</w:p>`));
    expect(await documentPages(bytes, DOCX)).toEqual(failed("docx_too_big"));
    // here in this thread: the XML parser is handed no more than the limit
    let written = 0;
    const parser = sax.parser;
    const spy = vi.spyOn(sax, "parser").mockImplementation((strict, opt) => {
      const made = parser(strict, opt);
      const write = made.write.bind(made);
      made.write = (s: string) => {
        written += s?.length ?? 0; // close() writes null
        return write(s);
      };
      return made;
    });
    try {
      expect(await docxText(bytes)).toEqual(failed("docx_too_big"));
    } finally {
      spy.mockRestore();
    }
    expect(written).toBeGreaterThan(DOCX_MAX_UNPACKED / 2);
    expect(written).toBeLessThanOrEqual(DOCX_MAX_UNPACKED);
  });

  it("a zip with 2,001 entries returns failed, code docx_entries; 2,000 entries read", async () => {
    const filler = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `word/media/f${i}.txt`, data: "x" }));
    const document = documentXml(paragraphs(["Hello"]));
    expect(await documentPages(docxOf(document, { extra: filler(DOCX_MAX_ENTRIES - 1) }), DOCX)).toEqual(failed("docx_entries"));
    expect((await documentPages(docxOf(document, { extra: filler(DOCX_MAX_ENTRIES - 2) }), DOCX)).status).toBe("read");
  });

  it("document.xml containing <!DOCTYPE or <!ENTITY returns failed, code docx_dtd", async () => {
    const hello = paragraphs(["Hello"]);
    const laughs = `<!DOCTYPE w:document [<!ENTITY a "lol"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]>`;
    for (const document of [
      documentXml(paragraphs(["&b;"]), laughs), // a billion laughs
      documentXml(hello, `<!DOCTYPE w:document SYSTEM "file:///etc/passwd">`), // an external DTD
      documentXml(hello, `<!ENTITY a "lol">`), // an entity declaration outside any DOCTYPE
      `<?xml version="1.0"?><!DOCTYPE w:document [<!ENTITY a "lol"`, // a DOCTYPE that never closes (a parse error inside it)
      documentXml(`${hello}<!DOCTYPE w:document>${hello}`), // a DOCTYPE after the text has begun (a parse error inside it)
    ]) {
      expect(await documentPages(docxOf(document), DOCX)).toEqual(failed("docx_dtd"));
    }
    expect(await documentPages(docxOf(documentXml(hello), { types: `<!DOCTYPE Types [<!ENTITY a "lol">]>${typesXml()}` }), DOCX)).toEqual(failed("docx_dtd"));
  });

  it("an entity that is not one of the five XML ones is never expanded: failed, code docx_xml; so is broken XML", async () => {
    expect(await documentPages(docxOf(documentXml(paragraphs(["a&nbsp;b"]))), DOCX)).toEqual(failed("docx_xml"));
    expect(await documentPages(docxOf(documentXml("<w:p><w:r><w:t>open")), DOCX)).toEqual(failed("docx_xml"));
  });

  it("a macro-enabled content type returns failed, code docx_macro; a zip that is not a Word document returns docx_type", async () => {
    const document = documentXml(paragraphs(["Hello"]));
    const macroMain = typesXml(`<Override PartName="/word/document.xml" ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/>`);
    const vba = typesXml(`<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/><Override PartName="/word/document.xml" ContentType="${MAIN}"/>`);
    expect(await documentPages(docxOf(document, { types: macroMain }), DOCX)).toEqual(failed("docx_macro"));
    expect(await documentPages(docxOf(document, { types: vba }), DOCX)).toEqual(failed("docx_macro"));
    expect(await documentPages(docxOf(document, { types: typesXml("") }), DOCX)).toEqual(failed("docx_type"));
    expect(await documentPages(zipOf([{ name: "[Content_Types].xml", data: typesXml() }]), DOCX)).toEqual(failed("docx_type"));
  });

  it("a non-zip returns failed", async () => {
    expect(await documentPages(new TextEncoder().encode("hello, not a zip"), DOCX)).toEqual(failed("docx_zip"));
    expect(await documentPages(await pdfOf([["A PDF sent as a DOCX"]]), DOCX)).toEqual(failed("docx_zip"));
  });

  it("another type returns unsupported_type without starting a worker", async () => {
    const before = watch.started;
    expect(await documentPages(new TextEncoder().encode("hello"), "text/plain")).toEqual(failed("unsupported_type"));
    expect(watch.started).toBe(before);
  });

  it("a worker that crashes, runs out of memory or stops returns failed, code parse_crashed, and never throws", async () => {
    const code = (js: string) => new URL(`data:text/javascript,${encodeURIComponent(js)}`);
    try {
      for (const js of ['throw new Error("boom")', "const a = []; for (;;) a.push(new Array(1e6).fill(1));", "process.exit(3)"]) {
        watch.replace = code(js);
        expect(await documentPages(docxOf(documentXml(paragraphs(["Hello"]))), DOCX)).toEqual(failed("parse_crashed"));
      }
    } finally {
      watch.replace = null;
    }
  });

  it("without the test-only flag, a __test_hang message does not hang (T6-b)", async () => {
    watch.hang = true;
    try {
      expect(await documentPages(docxOf(documentXml(paragraphs(["Hello"]))), DOCX)).toEqual({ status: "read", pages: [{ page: 1, text: "Hello\n" }] });
    } finally {
      watch.hang = false;
    }
  }, 10_000);

  // Fix round 1
  it("an unclosed DOCTYPE subset never lets the body through: failed, code docx_dtd", async () => {
    const body = paragraphs(["Hello"]);
    expect(await documentPages(docxOf(documentXml(body, "<!DOCTYPE w:document [")), DOCX)).toEqual(failed("docx_dtd"));
    expect(await documentPages(docxOf(documentXml(body, `<!DOCTYPE w:document [<!ENTITY a "lol">`)), DOCX)).toEqual(failed("docx_dtd"));
    expect(await docxText(docxOf(documentXml(body, "<!DOCTYPE w:document [")))).toEqual(failed("docx_dtd"));
  });

  it("w:tab, w:br and w:cr in a run become a tab and line breaks; a tab stop's w:tab adds nothing", async () => {
    const body =
      '<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr>' +
      "<w:r><w:t>Name:</w:t><w:tab/><w:t>Acme</w:t><w:br/><w:t>LLC</w:t><w:cr/><w:t>Inc</w:t></w:r></w:p>";
    expect(await documentPages(docxOf(documentXml(body)), DOCX)).toEqual({ status: "read", pages: [{ page: 1, text: "Name:\tAcme\nLLC\nInc\n" }] });
  });

  it("text inside mc:Fallback is skipped, so a text box's text from mc:Choice is read once", async () => {
    const box = (text: string) => `<w:txbxContent><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:txbxContent>`;
    const body =
      `<w:p><w:r><w:t>Before</w:t></w:r><w:r><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">` +
      `<mc:Choice Requires="wps">${box("Box text")}</mc:Choice><mc:Fallback>${box("Box text")}</mc:Fallback></mc:AlternateContent></w:r>` +
      `<w:r><w:tab/><w:t>After</w:t></w:r></w:p>`;
    expect(await documentPages(docxOf(documentXml(body)), DOCX)).toEqual({ status: "read", pages: [{ page: 1, text: "BeforeBox text\n\tAfter\n" }] });
  });

  it("each worker stops collecting past the char cap: the DOCX worker and the PDF text mode are sent EXTRACT_MAX_CHARS", async () => {
    const [jobs, caps] = [watch.jobs.length, watch.pdfCaps.length];
    expect(await documentPages(docxOf(documentXml(paragraphs(["Hello"]))), DOCX)).toMatchObject({ status: "read" });
    expect(await documentPages(await pdfOf([["Hello"]]), PDF)).toMatchObject({ status: "read" });
    expect(watch.jobs.slice(jobs)).toEqual([EXTRACT_MAX_CHARS]);
    expect(watch.pdfCaps.slice(caps)).toEqual([{ maxPages: EXTRACT_MAX_PAGES, maxTotalChars: EXTRACT_MAX_CHARS }]);
    // here in this thread, a small cap
    expect(await docxText(docxOf(documentXml(paragraphs(["a".repeat(5_000)]))), 1_000)).toEqual({ status: "too_large", code: "too_many_chars" });
    expect(await docxText(docxOf(documentXml(paragraphs(["a".repeat(999)]))), 1_000)).toMatchObject({ status: "read" });
    expect(await pdfPageTexts(await pdfOf([["Acme Farms Cooperative"], ["Annual budget"]]), { maxChars: 10 })).toEqual({ status: "too_large", code: "too_many_chars" });
  });

  it("a PDF over EXTRACT_MAX_CHARS returns too_large; a DOCX of exactly EXTRACT_MAX_CHARS reads", async () => {
    // 5 pages of 900 lines of 100 characters in 2-point type (the PDF library reads only text inside the page): about 90,900 each
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const lines = Array.from({ length: 900 }, () => "a".repeat(100)).join("\n");
    for (let i = 0; i < 5; i++) doc.addPage([612, 792]).drawText(lines, { x: 20, y: 780, size: 2, lineHeight: 0.8, font });
    expect(await documentPages(await doc.save(), PDF)).toEqual({ status: "too_large", code: "too_many_chars" });
    const read = await documentPages(docxOf(documentXml(paragraphs(["a".repeat(EXTRACT_MAX_CHARS - 1)]))), DOCX);
    expect(read.status === "read" && read.pages.reduce((sum, page) => sum + page.text.length, 0)).toBe(EXTRACT_MAX_CHARS);
  });

  it("a DOCX page is cut after a line break or a space near the 3,000th character, and never inside a surrogate pair", async () => {
    const words = "abcdef ".repeat(1_000); // 7,000 characters, the last space before the 3,000th at index 2,995
    const read = await documentPages(docxOf(documentXml(paragraphs([words]))), DOCX);
    expect(read.status).toBe("read");
    if (read.status !== "read") return;
    expect(read.pages.map((p) => p.text).join("")).toBe(`${words}\n`);
    expect(read.pages[0]!.text.length).toBe(2_996);
    expect(read.pages.slice(0, -1).every((p) => p.text.endsWith(" "))).toBe(true);
    expect(read.pages.slice(1).every((p) => p.text.startsWith("abcdef"))).toBe(true);

    const lines = await documentPages(docxOf(documentXml(paragraphs(["a".repeat(2_800), `${"b".repeat(150)} ${"c".repeat(500)}`]))), DOCX);
    expect(lines.status === "read" && lines.pages[0]!.text).toBe(`${"a".repeat(2_800)}\n`); // the line break wins over the later space

    const emoji = await documentPages(docxOf(documentXml(paragraphs([`${"a".repeat(2_999)}😀${"b".repeat(100)}`]))), DOCX);
    expect(emoji.status === "read" && emoji.pages.map((p) => p.text.length)).toEqual([2_999, 103]);
    expect(emoji.status === "read" && emoji.pages[1]!.text.startsWith("😀")).toBe(true);
  });

  it("documentPages never throws: a Worker that cannot start returns failed, code parse_crashed, for a PDF and a DOCX", async () => {
    const [pdf, docx] = [await pdfOf([["Hello"]]), docxOf(documentXml(paragraphs(["Hello"])))];
    watch.fail = true;
    try {
      expect(await documentPages(pdf, PDF)).toEqual(failed("parse_crashed"));
      expect(await documentPages(docx, DOCX)).toEqual(failed("parse_crashed"));
    } finally {
      watch.fail = false;
    }
  });

  it("a declared size larger than the real one returns docx_size_mismatch; CDATA inside w:t is text", async () => {
    expect(await documentPages(docxOf(documentXml(paragraphs(["Hello"])), { declared: 100_000 }), DOCX)).toEqual(failed("docx_size_mismatch"));
    expect(await documentPages(docxOf(documentXml("<w:p><w:r><w:t><![CDATA[a < b & c]]></w:t></w:r></w:p>")), DOCX)).toEqual({
      status: "read",
      pages: [{ page: 1, text: "a < b & c\n" }],
    });
  });

  it("a parse that runs past 20 s is terminated and returns failed, code parse_timeout, and the process is still healthy afterwards", async () => {
    const [started, exited] = [watch.started, watch.exited];
    watch.flag = watch.hang = true;
    const begun = Date.now();
    try {
      expect(await documentPages(docxOf(documentXml(paragraphs(["Hello"]))), DOCX)).toEqual(failed("parse_timeout"));
    } finally {
      watch.flag = watch.hang = false;
    }
    expect(Date.now() - begun).toBeGreaterThanOrEqual(19_900);
    await vi.waitFor(() => expect([watch.started - started, watch.exited - exited]).toEqual([1, 1])); // the hung thread is gone
    expect(await documentPages(docxOf(documentXml(paragraphs(["After"]))), DOCX)).toEqual({ status: "read", pages: [{ page: 1, text: "After\n" }] });
  });
});
