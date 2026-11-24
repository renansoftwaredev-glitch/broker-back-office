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
const WIDTH = 1200; // the drawing's largest size in pixels; the server refuses more than 1200 x 400
const HEIGHT = 400;
const INK = 0.005; // the line's width as a share of the pad's width (6 px at 1200)

type Point = { x: number; y: number }; // a share of the pad's width and height, 0 to 1

/**
 * "Draw instead": a pad that writes the drawing as a PNG data URL into the form's `signature` field and sets `method` to drawn. Shown only
 * once the script runs, so a page without JavaScript never offers a button that does nothing. Task ES-2a (item 6): the strokes are kept as
 * shares of the pad, so the canvas is redrawn sharp after a resize or a turn of the phone, at the screen's pixel density (at most 1200 x
 * 400); a tap leaves a dot; a stroke that the browser cancels (a scroll, a palm, an incoming call) or that leaves the pad is kept as drawn.
 */
export function SignaturePad() {
  // true once the script runs (false in the server's HTML)
  const ready = useSyncExternalStore(subscribeNothing, () => true, () => false);
  const [drawing, setDrawing] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const signature = useRef<HTMLInputElement>(null);
  const strokes = useRef<Point[][]>([]);
  const active = useRef<Point[] | null>(null);

  const method = (value: "typed" | "drawn") => {
    const field = signature.current?.form?.elements.namedItem("method");
    if (!(field instanceof HTMLInputElement)) return;
    field.value = value;
    // ES-2a fix round 1 (item 9, review m3): a script's change fires no input event, so say it, and the fit check (signing-fit.tsx) runs again
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const point = (element: HTMLCanvasElement, { clientX, clientY }: { clientX: number; clientY: number }): Point => {
    const box = element.getBoundingClientRect();
    return { x: Math.min(Math.max((clientX - box.left) / box.width, 0), 1), y: Math.min(Math.max((clientY - box.top) / box.height, 0), 1) };
  };
  // one stroke (a dot when it has one point) at the canvas's own size
  const paint = (ctx: CanvasRenderingContext2D, stroke: Point[], from = 0) => {
    const { width, height } = ctx.canvas;
    ctx.lineWidth = Math.max(1, width * INK);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = ctx.fillStyle = "#111";
    if (stroke.length === 1) {
      ctx.beginPath();
      ctx.arc(stroke[0]!.x * width, stroke[0]!.y * height, ctx.lineWidth / 2, 0, 2 * Math.PI);
      ctx.fill();
      return;
    }
    ctx.beginPath();
    const first = stroke[Math.max(from - 1, 0)]!;
    ctx.moveTo(first.x * width, first.y * height);
    for (const p of stroke.slice(Math.max(from, 1))) ctx.lineTo(p.x * width, p.y * height);
    ctx.stroke();
  };
  const save = () => {
    if (signature.current && canvas.current) signature.current.value = strokes.current.length > 0 ? canvas.current.toDataURL("image/png") : "";
    setDrawn(strokes.current.length > 0);
    // Task ES-2b: a script's change fires no input event, so say it (the signing layer places this drawing in each signature box)
    signature.current?.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const end = () => {
    if (!active.current) return;
    active.current = null;
    save();
  };
  const clear = () => {
    strokes.current = [];
    active.current = null;
    const ctx = canvas.current?.getContext("2d");
    ctx?.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    save();
  };

  // the canvas follows its shown size at the screen's density, and every stroke is drawn again
  useEffect(() => {
    const element = canvas.current;
    if (!drawing || !element) return;
    const fit = () => {
      const width = Math.round(Math.min(WIDTH, Math.max(1, element.clientWidth * (window.devicePixelRatio || 1))));
      const height = Math.round(Math.min(HEIGHT, width / 3));
      if (element.width === width && element.height === height) return;
      element.width = width;
      element.height = height;
      const ctx = element.getContext("2d");
      if (!ctx) return;
      for (const stroke of strokes.current) paint(ctx, stroke);
      if (strokes.current.length > 0 && signature.current) signature.current.value = element.toDataURL("image/png");
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [drawing]);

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
              const stroke = [point(event.currentTarget, event)];
              strokes.current.push(stroke);
              active.current = stroke;
              const ctx = event.currentTarget.getContext("2d");
              if (ctx) paint(ctx, stroke); // a tap is a dot
            }}
            onPointerMove={(event) => {
              const stroke = active.current;
              const ctx = event.currentTarget.getContext("2d");
              if (!stroke || !ctx) return;
              const from = stroke.length;
              for (const e of event.nativeEvent.getCoalescedEvents?.() ?? [event.nativeEvent]) stroke.push(point(event.currentTarget, e));
              paint(ctx, stroke, from);
            }}
            onPointerUp={end}
            onPointerCancel={end}
            onPointerLeave={end}
            onLostPointerCapture={end}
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
