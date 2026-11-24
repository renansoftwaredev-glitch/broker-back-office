import "server-only";
// Task F1-3a (funding spec §16.5; fix round 1 EN647 I1, M1, M5, M13): the checks before the reader's call, server-only. EN645 makes this
// the one server file that loads pdfjs-dist (tests/unit/signing/pdf-pages.test.ts guards it): pdfjs-dist 6.3.289 has no eval path left
// (GHSA-wgrm-67xf-hhpq), and it runs here on demand, with XFA off and no fonts, never with the web layers.
// pdfjs-dist parses in the thread that calls it, and a crafted file (one Flate stream shared by 60 pages) can keep it busy for minutes, so
// the PDF is opened in a worker thread with heap limits, no environment (no keys), and terminated at the deadline (20 s [A]) or when its
// memory outside the heap (inflated streams, fix round 2 I-1) passes 256 MB [A]: the file is then refused with the plain "could not be
// read" words, before any call. The worker sends back only the page count, the metadata strings, and per page its
// text items (string, position, height) and its notes' text, capped per page; everything is matched here (statements.ts scanPage). C487: a
// failed check also says why (ScanFailure: the step, the error's name and message), for the worker's log line (statement-server.ts).
// Grants Task 6 (grant spec §7.2): pdfPageTexts, each page's text for fact extraction, from the same worker, open call and deadline.
import { createHash } from "node:crypto";
import { Worker } from "node:worker_threads";
import { DAY_MS } from "@/lib/time";
import { type Changed, instructionLike, MAX_PAGES, type PageScan, pageLines, READ_WORDS, type ReadRefusal, scanPage, type TextItem } from "./statements";

export const SCAN_DEADLINE_MS = 20_000; // [A] inside the worker route's 300 s, leaving the call its time
const LIMITS = { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 }; // [A] the worker's heap
// [A] memory the heap limits do not see: pdfjs-dist inflates a stream into ArrayBuffers (its native DecompressionStream). The worker's own
// external memory is read every 25 ms (Worker.getHeapStatistics, Node 22.16 and 24 on); where a Node has no such call, the process's growth
// since the scan began is the measure instead (then one scan at a time per process, F1-3b).
const EXTERNAL_MAX = 256 * 1_048_576;
const RSS_RISE_MAX = 512 * 1_048_576;
const MEMORY_EVERY_MS = 25;
const MAX_PAGE_ITEMS = 20_000; // [A] a statement page holds a few thousand text items
const MAX_PAGE_CHARS = 100_000; // [A] and far fewer characters than this

// [A] Producers and creators that edit an existing PDF (a bank's own statement service, a browser's or a system's print to PDF are not).
const EDITING_TOOLS = [
  "ilovepdf", "smallpdf", "sejda", "pdfescape", "pdffiller", "foxit phantompdf", "foxit pdf editor", "nitro pro", "nitro pdf",
  "pdf-xchange editor", "pdfelement", "soda pdf", "pdf candy", "docfly", "canva", "acrobat pro", "acrobat standard", "pdf expert",
  "inkscape", "libreoffice draw",
];

/** C487: why a check failed, for the worker's log line only (never shown, never stored): the step, the error's name and its message, one line. */
export type ScanFailure = { step: string; name: string; message: string };

export type PdfCheck =
  // AIO-1 B16: `texts`, each page's text layer as lines (pageLines), for checking the payees read off it; in memory only, never stored or logged
  | { ok: true; pageCount: number; sha256: string; changed: Changed[]; scan: PageScan[]; meta_instructions: boolean; texts: string[] }
  | { ok: false; refusal: ReadRefusal; words: string; failed?: ScanFailure };

/** Grants Task 6: a document's text by page (pages numbered from 1), or a plain status with a code (codes only, never document text). */
export type PageText = { page: number; text: string };
export type PageTextResult = { status: "read"; pages: PageText[] } | { status: "no_text" | "too_large" | "failed"; code: string };

type WorkerAnswer =
  | { refusal: ReadRefusal; failed?: ScanFailure }
  | { texts: string[] }
  | { numPages: number; created: number | null; modified: number | null; tool: string; linearized: boolean; signed: boolean; strings: string[]; pages: { items: TextItem[]; notes: string[] }[] };

// C487: an error as the log may hold it: its name and message on one line, capped (pdfjs-dist's messages name structure, never page text).
// The worker's code below holds the same function as text.
const failureOf = `(step, error) => ({ step, name: String((error && error.name) || "Error").slice(0, 80), message: String((error && error.message) || "").replace(/[\\u0000-\\u001f\\u007f]+/g, " ").slice(0, 200) })`;
const failure = (step: string, error: unknown): ScanFailure => {
  const e = error as { name?: unknown; message?: unknown } | null;
  return { step, name: String(e?.name || "Error").slice(0, 80), message: String(e?.message || "").replace(/[\u0000-\u001f\u007f]+/g, " ").slice(0, 200) };
};

// The worker's code, plain JavaScript run in a worker thread (its own heap, LIMITS): it opens the copy of the PDF it is given and posts back
// one answer, and for a failure the step it was on (C487). pdfjs-dist is loaded here only.
const WORKER = `
const { parentPort, workerData } = require("node:worker_threads");
const post = (answer) => parentPort.postMessage(answer);
const failure = ${failureOf};
let step = "load";
(async () => {
  let pdfjs;
  try {
    pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  } catch (error) {
    return post({ refusal: "scanner", failed: failure("load", error) }); // F1-6b C457: the checker did not load, told apart from a file that cannot be read
  }
  step = "open";
  const task = pdfjs.getDocument({ data: workerData.bytes, isEvalSupported: false, enableXfa: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  let doc;
  try {
    doc = await task.promise;
  } catch (error) {
    if (error && error.name === "PasswordException") return post({ refusal: "locked" });
    return post({ refusal: "unreadable", failed: failure("open", error) });
  }
  if (!(doc.numPages >= 1)) return post({ refusal: "unreadable", failed: failure("open", { name: "NoPages", message: "the file has no page" }) });
  if (doc.numPages > workerData.maxPages) return post({ refusal: "pages" });
  // a page's text items, each handed to \`each\`; false past the caps per page, or when \`each\` answers false. C487: no reader.cancel()
  // (pdfjs-dist threw "cancel must have a valid reason", so the cap answered from the outer catch); the worker is terminated on its answer
  const readPage = async (page, each) => {
    let items = 0;
    let chars = 0;
    const reader = page.streamTextContent().getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return true;
      for (const item of value.items) {
        if (typeof item.str !== "string" || !Array.isArray(item.transform)) continue;
        chars += item.str.length;
        if (items >= workerData.maxItems || chars > workerData.maxChars) return false;
        items += 1;
        if (each(item) === false) return false;
      }
    }
  };
  const tooMuch = () => post({ refusal: "unreadable", failed: failure(step, { name: "TooMuchText", message: "more text than a statement page prints" }) });
  if (workerData.text) {
    // Grants Task 6: each page's text only, a line break where the page ends a line (no metadata, no notes), and no more collected past
    // the document's char cap (fix round 1)
    const texts = [];
    let total = 0;
    for (let n = 1; n <= doc.numPages; n += 1) {
      step = "page " + n;
      let pageText = "";
      const read = await readPage(await doc.getPage(n), (item) => {
        pageText += item.str + (item.hasEOL ? "\\n" : "");
        return total + pageText.length <= workerData.maxTotalChars;
      });
      if (!read) return tooMuch();
      total += pageText.length;
      texts.push(pageText);
    }
    return post({ texts });
  }
  step = "metadata";
  const info = (await doc.getMetadata()).info || {};
  const when = (value) => {
    const date = typeof value === "string" ? pdfjs.PDFDateString.toDateObject(value) : null;
    return date && Number.isFinite(date.getTime()) ? date.getTime() : null;
  };
  const text = (value) => (typeof value === "string" ? value : "");
  const pages = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    step = "page " + n;
    const page = await doc.getPage(n);
    const items = [];
    const read = await readPage(page, (item) => {
      const t = item.transform;
      items.push({ str: item.str, x: t[4] || 0, y: t[5] || 0, height: Math.hypot(t[2] || 0, t[3] || 0) });
    });
    if (!read) return tooMuch();
    const notes = (await page.getAnnotations()).map((note) => (note.contentsObj && typeof note.contentsObj.str === "string" ? note.contentsObj.str : "")).filter(Boolean);
    pages.push({ items, notes });
  }
  post({
    numPages: doc.numPages,
    created: when(info.CreationDate),
    modified: when(info.ModDate),
    tool: (text(info.Producer) + " " + text(info.Creator)).toLowerCase(),
    linearized: info.IsLinearized === true,
    signed: info.IsSignaturesPresent === true,
    strings: [info.Title, info.Subject, info.Keywords, info.Author, info.Creator, info.Producer].map(text),
    pages,
  });
})().catch((error) => post({ refusal: "unreadable", failed: failure(step, error) }));
`;

const unreadable = (step: string, name: string, message: string): WorkerAnswer => ({ refusal: "unreadable", failed: { step, name, message } });
const isPdf = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes.subarray(0, 1024)).includes("%PDF-");

/** The PDF opened in a worker thread: its one answer, or "unreadable" with why when it ran past the deadline or its memory, or failed. */
function openInWorker(bytes: Uint8Array, deadlineMs: number, mode: { maxPages: number; text: boolean; maxTotalChars?: number }): Promise<WorkerAnswer> {
  return new Promise((resolve) => {
    const startRss = process.memoryUsage.rss();
    const worker = new Worker(WORKER, {
      eval: true,
      env: {}, // fix round 2 M-9: the parser of an untrusted file sees no key
      workerData: {
        bytes: new Uint8Array(bytes),
        maxPages: mode.maxPages,
        maxItems: MAX_PAGE_ITEMS,
        maxChars: MAX_PAGE_CHARS,
        text: mode.text,
        maxTotalChars: mode.maxTotalChars ?? Infinity,
      },
      resourceLimits: LIMITS,
    });
    let ended = false;
    const end = (answer: WorkerAnswer) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      clearInterval(memory);
      void worker.terminate();
      resolve(answer);
    };
    const timer = setTimeout(() => end(unreadable("deadline", "Timeout", `no answer in ${deadlineMs} ms`)), deadlineMs);
    const memory = setInterval(() => {
      if (typeof worker.getHeapStatistics !== "function") {
        if (process.memoryUsage.rss() - startRss > RSS_RISE_MAX) end(unreadable("memory", "MemoryLimit", `the process grew past ${RSS_RISE_MAX / 1_048_576} MB`));
        return;
      }
      worker.getHeapStatistics().then(
        (stats) => {
          if (stats.external_memory > EXTERNAL_MAX) end(unreadable("memory", "MemoryLimit", `the worker's memory outside its heap passed ${EXTERNAL_MAX / 1_048_576} MB`));
        },
        () => {},
      );
    }, MEMORY_EVERY_MS);
    worker.once("message", (answer: WorkerAnswer) => end(answer));
    worker.once("error", (error) => end({ refusal: "unreadable", failed: failure("worker", error) })); // its heap limit, or a throw outside the script
    worker.once("exit", (code) => end(unreadable("worker", "Exit", `the worker stopped (exit code ${code}) before it answered`)));
  });
}

/**
 * The checks before the call (no model spend when they fail): a PDF at all (else the photo words), not locked, 1 to 60 pages, readable
 * within `deadlineMs` and the worker's memory (its heap, and what it inflates outside the heap). Then the file's own record of edits (the modified date more than 1 day after the created
 * date; more end-of-file markers than one, plus one each for a linearized and a signed file [A]; a producer or creator that is an editing
 * tool [A]), its SHA-256, the text-layer scan per page, and instruction-like text in the file's properties (M1).
 */
export async function checkPdf(bytes: Uint8Array, opts: { deadlineMs?: number } = {}): Promise<PdfCheck> {
  const refuse = (refusal: ReadRefusal, failed?: ScanFailure): PdfCheck => ({ ok: false, refusal, words: READ_WORDS[refusal], ...(failed && { failed }) });
  if (!isPdf(bytes)) return refuse("photo");
  const read = await openInWorker(bytes, opts.deadlineMs ?? SCAN_DEADLINE_MS, { maxPages: MAX_PAGES, text: false });
  if ("refusal" in read) return refuse(read.refusal, read.failed);
  if ("texts" in read) return refuse("unreadable"); // not this mode's answer
  const markers = new TextDecoder("latin1").decode(bytes).split("%%EOF").length - 1;
  const changed: Changed[] = [];
  if (read.created !== null && read.modified !== null && read.modified - read.created > DAY_MS) changed.push("modified_later");
  if (markers > 1 + (read.linearized ? 1 : 0) + (read.signed ? 1 : 0)) changed.push("saved_again");
  if (EDITING_TOOLS.some((name) => read.tool.includes(name))) changed.push("editing_tool");
  return {
    ok: true,
    pageCount: read.numPages,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    changed,
    scan: read.pages.map((page, i) => scanPage(i + 1, page.items, page.notes)),
    meta_instructions: read.strings.some(instructionLike),
    texts: read.pages.map((page) => pageLines(page.items).join("\n")),
  };
}

/**
 * Grants Task 6 (grant spec §7.2, Review Focus 3): each page's text, opened as checkPdf opens it (the same worker, open call, limits and
 * deadline). Codes: pdf_invalid (not a PDF), pdf_locked, too_many_pages (over `maxPages`, before any page is read), too_many_chars (a page
 * past the worker's caps per page, or the document past `maxChars`, where the worker stops collecting), parse_timeout, parse_crashed (its
 * memory, or the worker stopped), pdf_scanner (the PDF library did not load), pdf_unreadable.
 */
export async function pdfPageTexts(bytes: Uint8Array, opts: { deadlineMs?: number; maxPages?: number; maxChars?: number } = {}): Promise<PageTextResult> {
  if (!isPdf(bytes)) return { status: "failed", code: "pdf_invalid" };
  const read = await openInWorker(bytes, opts.deadlineMs ?? SCAN_DEADLINE_MS, { maxPages: opts.maxPages ?? MAX_PAGES, text: true, maxTotalChars: opts.maxChars });
  if ("texts" in read) return { status: "read", pages: read.texts.map((text, i) => ({ page: i + 1, text })) };
  if (!("refusal" in read)) return { status: "failed", code: "pdf_unreadable" }; // not this mode's answer
  if (read.refusal === "locked") return { status: "failed", code: "pdf_locked" };
  if (read.refusal === "pages") return { status: "too_large", code: "too_many_pages" };
  if (read.refusal === "scanner") return { status: "failed", code: "pdf_scanner" };
  if (read.failed?.name === "TooMuchText") return { status: "too_large", code: "too_many_chars" };
  const step = read.failed?.step;
  return { status: "failed", code: step === "deadline" ? "parse_timeout" : step === "memory" || step === "worker" ? "parse_crashed" : "pdf_unreadable" };
}
