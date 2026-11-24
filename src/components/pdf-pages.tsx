"use client";

import type { PDFDocumentProxy } from "pdfjs-dist";
import { type ReactNode, useEffect, useRef, useState } from "react";

// A PDF's pages drawn in the browser (engine Task 85b), for the field editor and the signer page. The PDF may be anyone's (an upload, a
// signer's document), so pdf.js runs here only, never on the server (I24), loaded on demand (never at import, so a server render never
// evaluates it), with eval and XFA off (GHSA-wgrm-67xf-hhpq; 6.3.289 has no eval path left, the option is passed anyway) and canvas only:
// no pdf_viewer, no text, annotation or scripting layer. Each canvas is hidden from screen readers; the page says "Page n of N" in text.
// The worker is pdf.js's own module, bundled by Next (Turbopack) through `new Worker(new URL(..., import.meta.url))` (row 25).

export const MAX_PAGES = 100; // as MAX_PDF_PAGES: a longer PDF was refused at upload

let worker: Worker | null = null;

/** Opens a PDF's bytes with pdf.js: eval off, XFA off, no scripting. */
export async function loadPdf(data: Uint8Array): Promise<PDFDocumentProxy> {
  const pdfjs = await import("pdfjs-dist");
  if (typeof Worker !== "undefined" && !pdfjs.GlobalWorkerOptions.workerPort) {
    worker ??= new Worker(new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url), { type: "module" });
    pdfjs.GlobalWorkerOptions.workerPort = worker;
  }
  const options = { data, isEvalSupported: false, enableXfa: false } as Parameters<typeof pdfjs.getDocument>[0];
  return pdfjs.getDocument(options).promise;
}

/** A page as displayed (after its rotation, inside its crop box), in PDF points: the boxes placed on it are fractions of this. */
export type PageSize = { width: number; height: number };

/**
 * Fetches `src` (the same origin, no cache), or takes its bytes (Task 88: a preview made by the server), and draws every page to a canvas as wide as its column. `overlay(page, size)` draws over a page
 * (the fields); `onPages` gets each page's displayed size once loaded; `onRefused` gets a refusal (its status and text, such as 401 for a
 * fresh MFA code) and `retry` changes to fetch again.
 */
export function PdfPages({
  src,
  retry = 0,
  overlay,
  onPages,
  onRefused,
}: {
  src: string | Uint8Array;
  retry?: number;
  overlay?: (page: number, size: PageSize) => ReactNode;
  onPages?: (sizes: PageSize[]) => void;
  onRefused?: (status: number, text: string) => void;
}) {
  const want = typeof src === "string" ? `${src}#${retry}` : `bytes#${retry}`;
  const [loaded, setLoaded] = useState<{ key: string; doc: PDFDocumentProxy | null; sizes: PageSize[] } | null>(null);
  const hooks = useRef({ onPages, onRefused });
  useEffect(() => {
    hooks.current = { onPages, onRefused };
  });

  useEffect(() => {
    let live = true;
    let opened: PDFDocumentProxy | null = null;
    const failed = (status: number, text: string) => {
      if (!live) return;
      setLoaded({ key: want, doc: null, sizes: [] });
      hooks.current.onRefused?.(status, text);
    };
    (async () => {
      let data: Uint8Array;
      if (typeof src === "string") {
        const answer = await fetch(src, { cache: "no-store", credentials: "same-origin" });
        if (!answer.ok) return failed(answer.status, answer.headers.get("content-type")?.startsWith("text/plain") ? await answer.text() : "");
        data = new Uint8Array(await answer.arrayBuffer());
      } else data = src.slice(); // pdf.js takes the buffer it is given
      opened = await loadPdf(data);
      const found: PageSize[] = [];
      for (let n = 1; n <= Math.min(opened.numPages, MAX_PAGES); n += 1) {
        const { width, height } = (await opened.getPage(n)).getViewport({ scale: 1 });
        found.push({ width, height });
      }
      if (!live) return;
      setLoaded({ key: want, doc: opened, sizes: found });
      hooks.current.onPages?.(found);
    })().catch(() => failed(0, ""));
    return () => {
      live = false;
      void opened?.loadingTask.destroy();
    };
  }, [src, want]);

  const current = loaded?.key === want ? loaded : null;
  if (!current) return <p className="meta">Loading the pages…</p>;
  const { doc, sizes } = current;
  if (!doc) return <p className="meta">The pages could not be shown.</p>;
  return (
    <ol className="flex flex-col gap-4" aria-label="Pages of the document">
      {sizes.map((size, i) => (
        <li key={i} className="flex flex-col gap-1">
          <p className="text-sm font-medium">{`Page ${i + 1} of ${sizes.length}`}</p>
          <div className="relative w-full border border-border bg-white" style={{ aspectRatio: `${size.width} / ${size.height}` }}>
            <PageCanvas doc={doc} page={i + 1} />
            {overlay?.(i + 1, size)}
          </div>
        </li>
      ))}
    </ol>
  );
}

// One page, drawn at its box's width times the screen's pixel ratio (at most 2), drawn again when the box changes width. ES-2b fix round 1
// (correctness 8): drawn only once it comes within a screen of the view, so a long PDF on a phone never holds every page's canvas at once.
function PageCanvas({ doc, page }: { doc: PDFDocumentProxy; page: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let task: { cancel(): void; promise: Promise<void> } | null = null;
    let width = 0;
    let near = false;
    const draw = async () => {
      const box = element.parentElement?.clientWidth ?? 0;
      if (!near || box === 0 || box === width) return;
      width = box;
      task?.cancel();
      const proxy = await doc.getPage(page);
      const base = proxy.getViewport({ scale: 1 });
      const viewport = proxy.getViewport({ scale: (box / base.width) * Math.min(window.devicePixelRatio || 1, 2) });
      element.width = Math.floor(viewport.width);
      element.height = Math.floor(viewport.height);
      // fix round 1 (M4): no annotation is painted, so the canvas shows what the signed copy keeps (its pages lose /Annots)
      const { AnnotationMode } = await import("pdfjs-dist");
      task = proxy.render({ canvas: element, viewport, annotationMode: AnnotationMode.DISABLE });
      await task.promise.catch(() => undefined); // cancelled by a newer draw
    };
    const watch = new ResizeObserver(() => void draw());
    if (element.parentElement) watch.observe(element.parentElement);
    const sight = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        near = true;
        sight.disconnect();
        void draw();
      },
      { rootMargin: "100% 0px" },
    );
    sight.observe(element);
    return () => {
      watch.disconnect();
      sight.disconnect();
      task?.cancel();
    };
  }, [doc, page]);
  return <canvas ref={canvas} aria-hidden="true" className="absolute inset-0 h-full w-full" />;
}
