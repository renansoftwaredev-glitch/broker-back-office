// Task 6 (spec §7.2, F3; ruling T6-d): a DOCX's text, read with yauzl + sax inside the parse worker (parse-worker.ts), never with
// hand-written ZIP or XML code. yauzl reads the zip and checks each entry's inflated size against its declared size; sax (strict, only the
// five XML entities) reads [Content_Types].xml and word/document.xml. Any DOCTYPE or other markup declaration is refused before more text is
// read, and so is a macro-enabled content type. Codes only, never document text. No server-only import: this runs in the worker.
import sax from "sax";
import yauzl, { type Entry, type ZipFile } from "yauzl";
import type { PageTextResult } from "./text";

// @types/sax 1.2.7 predates sax 1.6.1's strictEntities option, and leaves out the parser's state and the state names, which onerror reads.
declare module "sax" {
  interface SAXOptions {
    strictEntities?: boolean;
  }
  interface SAXParser {
    state: number;
  }
  export const STATE: Record<string, number>;
}

export const DOCX_MAX_UNPACKED = 20 * 1024 * 1024; // [A] spec §16: bytes inflated from the parts read, all together
export const DOCX_MAX_ENTRIES = 2_000; // [A] spec §16
const PAGE_CHARS = 3_000; // [A] a DOCX has no pages of its own: one "page" per 3,000 characters
const MAIN = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
const MACRO = /macroenabled|vbaproject/i; // a macro-enabled main part (.docm) or a VBA project part
// sax's states inside a markup declaration: an error there comes from a DTD or entity construct
const DTD_STATES = new Set(["SGML_DECL", "SGML_DECL_QUOTED", "DOCTYPE", "DOCTYPE_QUOTED", "DOCTYPE_DTD", "DOCTYPE_DTD_QUOTED"].map((name) => sax.STATE[name]));
// yauzl's words when an entry's inflated size is not the size it declares (validateEntrySizes), stored or deflated
const SIZE_MISMATCH = /bytes in the stream|size mismatch/;

// no parameter property: Node strips this file's types itself in the tests (only erasable syntax)
class Refused extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

const open = (bytes: Uint8Array) =>
  new Promise<ZipFile>((resolve, reject) =>
    yauzl.fromBuffer(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), { lazyEntries: true, validateEntrySizes: true, strictFileNames: true }, (error, zip) =>
      error || !zip ? reject(error ?? new Refused("docx_zip")) : resolve(zip),
    ),
  );

/** Every entry by its lowercased name (part names are case-insensitive); a name twice is refused, as readers would disagree on which one counts. */
const entriesOf = (zip: ZipFile) =>
  new Promise<Map<string, Entry>>((resolve, reject) => {
    const entries = new Map<string, Entry>();
    zip.on("entry", (entry: Entry) => {
      const name = entry.fileName.toLowerCase();
      if (entries.has(name)) return reject(new Refused("docx_zip"));
      entries.set(name, entry);
      zip.readEntry();
    });
    zip.once("end", () => resolve(entries));
    zip.once("error", reject);
    zip.readEntry();
  });

/** One entry's XML through a byte count shared by every part read (`budget.used`, stopped past DOCX_MAX_UNPACKED) into a strict sax parser. */
const readXml = (zip: ZipFile, entry: Entry, budget: { used: number }, listen: (parser: sax.SAXParser) => void) =>
  new Promise<void>((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error || !stream) return reject(error ?? new Refused("docx_zip"));
      const parser = sax.parser(true, { strictEntities: true });
      // a throw inside a handler leaves parser.write() at once, so nothing after a refused construct is read
      parser.ondoctype = parser.onsgmldeclaration = () => {
        throw new Refused("docx_dtd");
      };
      parser.onerror = () => {
        throw new Refused(DTD_STATES.has(parser.state) ? "docx_dtd" : "docx_xml");
      };
      listen(parser);
      const decoder = new TextDecoder();
      let done = false;
      const stop = (reason: unknown) => {
        if (done) return;
        done = true;
        stream.destroy();
        reject(reason);
      };
      stream.on("data", (chunk: Buffer) => {
        if (done) return;
        budget.used += chunk.length;
        if (budget.used > DOCX_MAX_UNPACKED) return stop(new Refused("docx_too_big"));
        try {
          parser.write(decoder.decode(chunk, { stream: true }));
        } catch (thrown) {
          stop(thrown);
        }
      });
      stream.on("error", stop);
      stream.on("end", () => {
        if (done) return;
        try {
          parser.write(decoder.decode()).close();
        } catch (thrown) {
          return stop(thrown);
        }
        done = true;
        resolve();
      });
    });
  });

/** The DOCX's paragraphs in order (the text of its w:t runs, a line break per paragraph), one "page" per 3,000 characters. */
export async function docxText(bytes: Uint8Array): Promise<PageTextResult> {
  let zip: ZipFile | undefined;
  try {
    zip = await open(bytes);
    if (zip.entryCount > DOCX_MAX_ENTRIES) throw new Refused("docx_entries");
    const entries = await entriesOf(zip);
    const types = entries.get("[content_types].xml");
    const document = entries.get("word/document.xml");
    if (!types || !document) throw new Refused("docx_type");
    const budget = { used: 0 };

    const declared = new Map<string, string>(); // part name (lowercased) to its content type, from the Override elements
    let macro = false;
    await readXml(zip, types, budget, (parser) => {
      parser.onopentag = (tag) => {
        const type = String(tag.attributes.ContentType ?? "");
        if (MACRO.test(type)) macro = true;
        if (tag.name === "Override") declared.set(String(tag.attributes.PartName ?? "").toLowerCase(), type);
      };
    });
    if (macro) throw new Refused("docx_macro");
    if (declared.get("/word/document.xml") !== MAIN) throw new Refused("docx_type");

    const parts: string[] = [];
    let inText = false;
    await readXml(zip, document, budget, (parser) => {
      parser.onopentag = (tag) => {
        if (tag.name === "w:t") inText = true;
      };
      parser.onclosetag = (name) => {
        if (name === "w:t") inText = false;
        else if (name === "w:p") parts.push("\n");
      };
      parser.ontext = parser.oncdata = (text) => {
        if (inText) parts.push(text);
      };
    });

    const text = parts.join("");
    const pages = [];
    for (let at = 0; at < text.length; at += PAGE_CHARS) pages.push({ page: pages.length + 1, text: text.slice(at, at + PAGE_CHARS) });
    return { status: "read", pages };
  } catch (error) {
    const code = error instanceof Refused ? error.code : error instanceof Error && SIZE_MISMATCH.test(error.message) ? "docx_size_mismatch" : "docx_zip";
    return { status: "failed", code };
  } finally {
    zip?.close();
  }
}
