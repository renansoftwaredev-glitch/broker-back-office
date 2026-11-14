// Task 6 (spec §7.2, F3; ruling T6-d): a DOCX's text, read with yauzl + sax inside the parse worker (parse-worker.ts), never with
// hand-written ZIP or XML code. yauzl reads the zip and checks each entry's inflated size against its declared size; sax (strict, only the
// five XML entities) reads [Content_Types].xml and word/document.xml. Any DOCTYPE or other markup declaration is refused before more text is
// read, and so is a macro-enabled content type. Codes only, never document text. No server-only import: this runs in the worker.
import sax from "sax";
import yauzl, { type Entry, type ZipFile } from "yauzl";
import type { PageText, PageTextResult } from "./text";

// @types/sax 1.2.7 predates sax 1.6.1's strictEntities option, and leaves out the parser's state, its doctype and the state names, which the
// DTD refusal reads.
declare module "sax" {
  interface SAXOptions {
    strictEntities?: boolean;
  }
  interface SAXParser {
    state: number;
    doctype: string | boolean;
  }
  export const STATE: Record<string, number>;
}

export const DOCX_MAX_UNPACKED = 20 * 1024 * 1024; // [A] spec §16: bytes inflated from the parts read, all together
export const DOCX_MAX_ENTRIES = 2_000; // [A] spec §16
const PAGE_CHARS = 3_000; // [A] a DOCX has no pages of its own: one "page" per 3,000 characters
const CUT_WINDOW = 300; // [A] fix round 1: a page ends after the last line break, else the last space, in its final 300 characters
const MAIN = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
const MACRO = /macroenabled|vbaproject/i; // a macro-enabled main part (.docm) or a VBA project part
// sax's states inside a markup declaration. An error there comes from a DTD or entity construct, also before parser.doctype holds anything
// (a DOCTYPE after the root, a bare <!ENTITY never closed).
const DTD_STATES = new Set(["SGML_DECL", "SGML_DECL_QUOTED", "DOCTYPE", "DOCTYPE_QUOTED", "DOCTYPE_DTD", "DOCTYPE_DTD_QUOTED"].map((name) => sax.STATE[name]));
const BREAKS: Record<string, string> = { "w:tab": "\t", "w:br": "\n", "w:cr": "\n" }; // fix round 1: inside a run only (a tab stop is a w:tab too)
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

type XmlHandlers = { open?: (name: string, attributes: Record<string, string>) => void; close?: (name: string) => void; text?: (text: string) => void };

/** One entry's XML through a byte count shared by every part read (`budget.used`, stopped past DOCX_MAX_UNPACKED) into a strict sax parser. */
const readXml = (zip: ZipFile, entry: Entry, budget: { used: number }, on: XmlHandlers) =>
  new Promise<void>((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error || !stream) return reject(error ?? new Refused("docx_zip"));
      const parser = sax.parser(true, { strictEntities: true });
      // A throw inside a handler leaves parser.write() at once, so nothing after a refused construct is read. Fix round 1: sax fires
      // ondoctype only at a DOCTYPE's closing ">", and an internal subset never closed lets the tags after it through, so a DOCTYPE begun
      // (parser.doctype set) refuses the part before any tag or text is taken, and before the part counts as read.
      const clean = () => {
        if (parser.doctype) throw new Refused("docx_dtd");
      };
      parser.ondoctype = parser.onsgmldeclaration = () => {
        throw new Refused("docx_dtd");
      };
      parser.onerror = () => {
        throw new Refused(parser.doctype || DTD_STATES.has(parser.state) ? "docx_dtd" : "docx_xml");
      };
      // no xmlns option, so each attribute's value is a string
      parser.onopentag = (tag) => {
        clean();
        on.open?.(tag.name, tag.attributes as Record<string, string>);
      };
      parser.onclosetag = (name) => {
        clean();
        on.close?.(name);
      };
      parser.ontext = parser.oncdata = (text) => {
        clean();
        on.text?.(text);
      };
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
          clean();
        } catch (thrown) {
          return stop(thrown);
        }
        done = true;
        resolve();
      });
    });
  });

/** Fix round 1: pages of at most 3,000 characters, each cut after its last line break, else its last space, in the final CUT_WINDOW; else at
 * 3,000, but never between the two halves of a surrogate pair. */
function pagesOf(text: string): PageText[] {
  const pages: PageText[] = [];
  for (let at = 0; at < text.length; ) {
    let end = Math.min(at + PAGE_CHARS, text.length);
    if (end < text.length) {
      const window = text.slice(end - CUT_WINDOW, end);
      const cut = window.includes("\n") ? window.lastIndexOf("\n") : window.lastIndexOf(" ");
      if (cut >= 0) end += cut + 1 - CUT_WINDOW;
      else if (/[\uD800-\uDBFF]/.test(text[end - 1]!)) end -= 1;
    }
    pages.push({ page: pages.length + 1, text: text.slice(at, end) });
    at = end;
  }
  return pages;
}

/**
 * The DOCX's paragraphs in order: the text of its w:t runs, a tab or line break for w:tab, w:br and w:cr inside a run, a line break per
 * paragraph, and nothing inside mc:Fallback (the same content again, for older readers). Past `maxChars` it stops reading: too_large.
 */
export async function docxText(bytes: Uint8Array, maxChars = Infinity): Promise<PageTextResult> {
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
    await readXml(zip, types, budget, {
      open: (name, attributes) => {
        const type = String(attributes.ContentType ?? "");
        if (MACRO.test(type)) macro = true;
        if (name === "Override") declared.set(String(attributes.PartName ?? "").toLowerCase(), type);
      },
    });
    if (macro) throw new Refused("docx_macro");
    if (declared.get("/word/document.xml") !== MAIN) throw new Refused("docx_type");

    const parts: string[] = [];
    let chars = 0;
    const add = (text: string) => {
      chars += text.length;
      if (chars > maxChars) throw new Refused("too_many_chars");
      parts.push(text);
    };
    let [inText, runs, fallback] = [false, 0, 0]; // runs nest through a text box's paragraphs
    await readXml(zip, document, budget, {
      open: (name) => {
        if (name === "mc:Fallback") fallback += 1;
        if (fallback) return;
        if (name === "w:t") inText = true;
        else if (name === "w:r") runs += 1;
        else if (runs && BREAKS[name]) add(BREAKS[name]);
      },
      close: (name) => {
        if (name === "mc:Fallback") fallback -= 1;
        if (fallback) return;
        if (name === "w:t") inText = false;
        else if (name === "w:r") runs -= 1;
        else if (name === "w:p") add("\n");
      },
      text: (text) => {
        if (inText && !fallback) add(text);
      },
    });
    return { status: "read", pages: pagesOf(parts.join("")) };
  } catch (error) {
    if (error instanceof Refused) return error.code === "too_many_chars" ? { status: "too_large", code: error.code } : { status: "failed", code: error.code };
    return { status: "failed", code: error instanceof Error && SIZE_MISMATCH.test(error.message) ? "docx_size_mismatch" : "docx_zip" };
  } finally {
    zip?.close();
  }
}
