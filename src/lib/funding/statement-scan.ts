import "server-only";
// Task F1-3a (funding spec §16.5; fix round 1 EN647 I1, M1, M5, M13): the checks before the reader's call, server-only. EN645 makes this
// the one server file that loads pdfjs-dist (tests/unit/signing/pdf-pages.test.ts guards it): pdfjs-dist 6.3.289 has no eval path left
// (GHSA-wgrm-67xf-hhpq), and it runs here on demand, with XFA off and no fonts, never with the web layers.
// pdfjs-dist parses in the thread that calls it, and a crafted file (one Flate stream shared by 60 pages) can keep it busy for minutes, so
// the PDF is opened in a worker thread with heap limits, no environment (no keys), and terminated at the deadline (20 s [A]) or when its
// memory outside the heap (inflated streams, fix round 2 I-1) passes 256 MB [A]: the file is then refused with the plain "could not be
// read" words, before any call. The worker sends back only the page count, the metadata strings, and per page its
// text items (string, position, height) and its notes' text, capped per page; everything is matched here (statements.ts scanPage).
import { createHash } from "node:crypto";
import { Worker } from "node:worker_threads";
import { DAY_MS } from "@/lib/time";
import { type Changed, instructionLike, MAX_PAGES, type PageScan, READ_WORDS, type ReadRefusal, scanPage, type TextItem } from "./statements";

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

export type PdfCheck =
  | { ok: true; pageCount: number; sha256: string; changed: Changed[]; scan: PageScan[]; meta_instructions: boolean }
  | { ok: false; refusal: ReadRefusal; words: string };

type WorkerAnswer =
  | { refusal: ReadRefusal }
  | { numPages: number; created: number | null; modified: number | null; tool: string; linearized: boolean; signed: boolean; strings: string[]; pages: { items: TextItem[]; notes: string[] }[] };

// The worker's code, plain JavaScript run in a worker thread (its own heap, LIMITS): it opens the copy of the PDF it is given and posts back
// one answer. pdfjs-dist is loaded here only.
const WORKER = `
const { parentPort, workerData } = require("node:worker_threads");
const post = (answer) => parentPort.postMessage(answer);
(async () => {
  let pdfjs;
  try {
    pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  } catch {
    return post({ refusal: "scanner" }); // F1-6b C457: the checker did not load, told apart from a file that cannot be read
  }
  const task = pdfjs.getDocument({ data: workerData.bytes, isEvalSupported: false, enableXfa: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  let doc;
  try {
    doc = await task.promise;
  } catch (error) {
    return post({ refusal: error && error.name === "PasswordException" ? "locked" : "unreadable" });
  }
  if (!(doc.numPages >= 1)) return post({ refusal: "unreadable" });
  if (doc.numPages > workerData.maxPages) return post({ refusal: "pages" });
  const info = (await doc.getMetadata()).info || {};
  const when = (value) => {
    const date = typeof value === "string" ? pdfjs.PDFDateString.toDateObject(value) : null;
    return date && Number.isFinite(date.getTime()) ? date.getTime() : null;
  };
  const text = (value) => (typeof value === "string" ? value : "");
  const pages = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const page = await doc.getPage(n);
    const items = [];
    let chars = 0;
    const reader = page.streamTextContent().getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      for (const item of value.items) {
        if (typeof item.str !== "string" || !Array.isArray(item.transform)) continue;
        chars += item.str.length;
        if (items.length >= workerData.maxItems || chars > workerData.maxChars) {
          await reader.cancel();
          return post({ refusal: "unreadable" });
        }
        const t = item.transform;
        items.push({ str: item.str, x: t[4] || 0, y: t[5] || 0, height: Math.hypot(t[2] || 0, t[3] || 0) });
      }
    }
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
})().catch(() => post({ refusal: "unreadable" }));
`;

/** The PDF opened in a worker thread: its one answer, or null when it ran past the deadline or its memory, or failed. */
function openInWorker(bytes: Uint8Array, deadlineMs: number): Promise<WorkerAnswer | null> {
  return new Promise((resolve) => {
    const startRss = process.memoryUsage.rss();
    const worker = new Worker(WORKER, {
      eval: true,
      env: {}, // fix round 2 M-9: the parser of an untrusted file sees no key
      workerData: { bytes: new Uint8Array(bytes), maxPages: MAX_PAGES, maxItems: MAX_PAGE_ITEMS, maxChars: MAX_PAGE_CHARS },
      resourceLimits: LIMITS,
    });
    let ended = false;
    const end = (answer: WorkerAnswer | null) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      clearInterval(memory);
      void worker.terminate();
      resolve(answer);
    };
    const timer = setTimeout(() => end(null), deadlineMs);
    const memory = setInterval(() => {
      if (typeof worker.getHeapStatistics !== "function") {
        if (process.memoryUsage.rss() - startRss > RSS_RISE_MAX) end(null);
        return;
      }
      worker.getHeapStatistics().then(
        (stats) => {
          if (stats.external_memory > EXTERNAL_MAX) end(null);
        },
        () => {},
      );
    }, MEMORY_EVERY_MS);
    worker.once("message", (answer: WorkerAnswer) => end(answer));
    worker.once("error", () => end(null));
    worker.once("exit", () => end(null));
  });
}

/**
 * The checks before the call (no model spend when they fail): a PDF at all (else the photo words), not locked, 1 to 60 pages, readable
 * within `deadlineMs` and the worker's memory (its heap, and what it inflates outside the heap). Then the file's own record of edits (the modified date more than 1 day after the created
 * date; more end-of-file markers than one, plus one each for a linearized and a signed file [A]; a producer or creator that is an editing
 * tool [A]), its SHA-256, the text-layer scan per page, and instruction-like text in the file's properties (M1).
 */
export async function checkPdf(bytes: Uint8Array, opts: { deadlineMs?: number } = {}): Promise<PdfCheck> {
  const refuse = (refusal: ReadRefusal): PdfCheck => ({ ok: false, refusal, words: READ_WORDS[refusal] });
  if (!new TextDecoder("latin1").decode(bytes.subarray(0, 1024)).includes("%PDF-")) return refuse("photo");
  const read = await openInWorker(bytes, opts.deadlineMs ?? SCAN_DEADLINE_MS);
  if (!read) return refuse("unreadable");
  if ("refusal" in read) return refuse(read.refusal);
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
  };
}
