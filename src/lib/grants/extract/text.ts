import "server-only";
// Task 6 (spec §7.2, F3; Review Focus 3): a grant document's text by page, for fact extraction (Task 7). A locked, scanned, huge or crafted
// file ends with a plain status (failed, no_text, too_large) and a code: never a throw, a hang, or document text in a code. PDFs are read
// by statement-scan.ts, the one file that loads the PDF library (no eval, XFA off, a worker with heap limits and the 20 s scan deadline);
// DOCX by parse-worker.ts, in a worker thread with a 256 MB heap, no environment and a 20 s terminate.
import { Worker } from "node:worker_threads";
import { type PageTextResult, pdfPageTexts } from "@/lib/funding/statement-scan";

export type { PageText, PageTextResult } from "@/lib/funding/statement-scan";

export const EXTRACT_MAX_PAGES = 150; // [A] spec §16
export const EXTRACT_MAX_CHARS = 400_000; // [A] spec §16
export const OFFICIAL_LIMITS = { maxPages: 400, maxChars: 1_500_000 }; // Phase 3 spec §16: an official funder document, never a customer upload
export type ReadLimits = { maxPages: number; maxChars: number };
const PARSE_TIMEOUT_MS = 20_000; // [A] spec §16: the parse worker's hard timeout
const PARSE_LIMITS = { maxOldGenerationSizeMb: 256 }; // [A] spec §16
const PDF = "application/pdf";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const failed = (code: string): PageTextResult => ({ status: "failed", code });

/** The DOCX read in the parse worker: its answer, or parse_timeout past 20 s, or parse_crashed (a throw, its heap limit, an exit). */
function docxInWorker(bytes: Uint8Array, maxChars: number): Promise<PageTextResult> {
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./parse-worker.ts", import.meta.url), { env: {}, resourceLimits: PARSE_LIMITS });
    } catch {
      return resolve(failed("parse_crashed"));
    }
    let ended = false;
    const end = (answer: PageTextResult) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve(answer);
    };
    const timer = setTimeout(() => end(failed("parse_timeout")), PARSE_TIMEOUT_MS);
    worker.once("message", end);
    worker.on("error", () => end(failed("parse_crashed"))); // kept until the exit, so a late error event is never unheard
    worker.once("exit", () => {
      end(failed("parse_crashed")); // an exit before any answer
      worker.removeAllListeners();
    });
    const copy = new Uint8Array(bytes);
    worker.postMessage({ bytes: copy, maxChars }, [copy.buffer]);
  });
}

/**
 * The document's text by page, with `limits` applied (the customer limits EXTRACT_MAX_PAGES and EXTRACT_MAX_CHARS unless a caller passes OFFICIAL_LIMITS) (each worker also stops collecting past the char cap,
 * so a small file that inflates to megabytes of text never ships them here); a type other than PDF or DOCX starts no worker.
 */
export async function documentPages(bytes: Uint8Array, mime: string, limits: ReadLimits = { maxPages: EXTRACT_MAX_PAGES, maxChars: EXTRACT_MAX_CHARS }): Promise<PageTextResult> {
  const read =
    mime === PDF
      ? await pdfPageTexts(bytes, limits).catch(() => failed("parse_crashed")) // fix round 1: never a throw
      : mime === DOCX
        ? await docxInWorker(bytes, limits.maxChars)
        : failed("unsupported_type");
  if (read.status !== "read") return read;
  if (read.pages.length > limits.maxPages) return { status: "too_large", code: "too_many_pages" };
  if (read.pages.reduce((sum, page) => sum + page.text.length, 0) > limits.maxChars) return { status: "too_large", code: "too_many_chars" };
  if (read.pages.every((page) => !page.text.trim())) return { status: "no_text", code: "no_text" };
  return read;
}
