"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { buttonVariants } from "@/components/ui/button";

// The signer page's scripts (Task 84a). Without JavaScript the page signs with a typed name in one form post; with it, the page also
// reports the view (POST, never on a GET, I2) and offers a drawn signature. Drawing has the typed name as its alternative (WCAG 2.5.7).

/** Tells the link the page was seen. Its own path plus /view; nothing on the page changes. */
export function ViewNotice() {
  useEffect(() => {
    void fetch(`${window.location.pathname.replace(/\/$/, "")}/view`, { method: "POST", headers: { Accept: "application/json" } }).catch(() => undefined);
  }, []);
  return null;
}

const subscribeNothing = () => () => undefined;

const WIDE = "(min-width: 768px)";
const subscribeWide = (onChange: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

/**
 * The document in the signing page, on screens 768 px and wider only, and only once that is known: a frame hidden by CSS still loads, and
 * every load is recorded as the document being seen (review I3). Narrower screens use the "Open the document" link; a page without
 * JavaScript gets the frame from <noscript>.
 */
export function DocumentFrame({ src, title }: { src: string; title: string }) {
  const wide = useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => false);
  return wide ? <iframe title={title} src={src} className="h-[70vh] w-full rounded-md border border-border" /> : null;
}
const WIDTH = 1200; // the drawing's pixels; the server refuses more than 1200 x 400
const HEIGHT = 400;

/**
 * "Draw instead": a pad that writes the drawing as a PNG data URL into the form's `signature` field and sets `method` to drawn. Shown only
 * once the script runs, so a page without JavaScript never offers a button that does nothing.
 */
export function SignaturePad() {
  // true once the script runs (false in the server's HTML)
  const ready = useSyncExternalStore(subscribeNothing, () => true, () => false);
  const [drawing, setDrawing] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const signature = useRef<HTMLInputElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);

  const method = (value: "typed" | "drawn") => {
    const field = signature.current?.form?.elements.namedItem("method");
    if (field instanceof HTMLInputElement) field.value = value;
  };
  const point = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: ((event.clientX - box.left) / box.width) * WIDTH, y: ((event.clientY - box.top) / box.height) * HEIGHT };
  };
  const clear = () => {
    canvas.current?.getContext("2d")?.clearRect(0, 0, WIDTH, HEIGHT);
    if (signature.current) signature.current.value = "";
    setDrawn(false);
  };

  if (!ready) return null;
  return (
    <div className="flex flex-col gap-2">
      <input ref={signature} type="hidden" name="signature" />
      <button
        type="button"
        aria-expanded={drawing}
        className={buttonVariants({ variant: "outline" }) + " self-start"}
        onClick={() => {
          const next = !drawing;
          setDrawing(next);
          method(next ? "drawn" : "typed");
          if (!next) clear();
        }}
      >
        {drawing ? "Type instead" : "Draw instead"}
      </button>
      {drawing && (
        <>
          <p id="pad-help" className="meta">
            Draw your signature in the box with a finger, pen or mouse. Your typed name above is still printed beside it.
          </p>
          <canvas
            ref={canvas}
            width={WIDTH}
            height={HEIGHT}
            aria-label="Signature drawing area"
            aria-describedby="pad-help"
            className="aspect-[3/1] w-full max-w-xl touch-none rounded-md border border-border bg-white"
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              last.current = point(event);
            }}
            onPointerMove={(event) => {
              const ctx = event.currentTarget.getContext("2d");
              if (!last.current || !ctx) return;
              const next = point(event);
              ctx.lineWidth = 6;
              ctx.lineCap = "round";
              ctx.strokeStyle = "#111";
              ctx.beginPath();
              ctx.moveTo(last.current.x, last.current.y);
              ctx.lineTo(next.x, next.y);
              ctx.stroke();
              last.current = next;
            }}
            onPointerUp={(event) => {
              last.current = null;
              if (signature.current) signature.current.value = event.currentTarget.toDataURL("image/png");
              setDrawn(true);
            }}
          />
          <div className="flex items-center gap-3">
            <button type="button" className={buttonVariants({ variant: "outline", size: "sm" })} onClick={clear}>
              Clear the drawing
            </button>
            <p role="status" className="meta">
              {drawn ? "Drawing ready." : "Nothing drawn yet."}
            </p>
          </div>
        </>
      )}
    </div>
  );
}
