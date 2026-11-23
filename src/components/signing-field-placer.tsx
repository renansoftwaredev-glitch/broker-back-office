"use client";

import { type Dispatch, type DragEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type SetStateAction, useRef, useState } from "react";
import { PdfPages, type PageSize } from "@/components/pdf-pages";
import { SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { PLACEHOLDERS } from "@/lib/automation/placeholders";
import { CHOICE_KINDS, FIELD_KINDS, FIELD_WORDS, type FieldKind, FILLED_KINDS, MAX_FIELDS, MAX_OPTIONS, PREFILL_KEYS } from "@/lib/signing/fields";
import { floorOf, type Handle, nextZoom, placeAt, resizeBox, ZOOMS } from "@/lib/signing/placing";

// The fields on a document's pages (engine Task 85b), for the template editor and, Task ES-2b (item 2), a one-off send. The pages are drawn
// by pdf.js in this browser (PdfPages); a field is a box over a page, as fractions of the page as displayed. Ways to place one (WCAG 2.5.7):
// press a kind, then click the page where it goes (ES-2b); drag a kind onto a page; or "Add field" (the chosen kind, signer and page, at the
// page's centre). A field is a button: arrows move it 1 %, Shift+arrows 10 %, Delete removes it, and its page, place and size have number
// boxes. ES-2b: the chosen field has a handle on each corner to resize it, and the pages zoom from 50 % to 200 %. A click, a drag of a kind
// and a handle never make a box smaller than the ES-2a floors (placing.ts); a size typed in its boxes is refused in words at save, as before.
// Every field says its kind, its signer and its page in words; colour only repeats the signer. The outcome is said in a live region.

export type Box = { key: number; signer: number; kind: FieldKind; page: number; x: number; y: number; w: number; h: number; required: boolean; label: string; prefill: string; options: string };
export type PlacerSigner = { key: number; role: string };

export const COLOURS = ["#2563eb", "#b45309", "#047857", "#7c3aed", "#be123c", "#0e7490", "#4d7c0f", "#a21caf", "#c2410c", "#334155"]; // one per signer, AA on white
const round = (n: number) => Math.round(n * 100_000) / 100_000;
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
const HANDLES: [Handle, string][] = [
  ["nw", "cursor-nwse-resize"],
  ["ne", "cursor-nesw-resize"],
  ["sw", "cursor-nesw-resize"],
  ["se", "cursor-nwse-resize"],
];

/** A box's fields as a send or a template save takes them (the signer by position). */
export function boxFields(boxes: Box[], signers: PlacerSigner[]) {
  const position = (key: number) => signers.findIndex((s) => s.key === key) + 1;
  return boxes.map((b) => ({
    signer_position: position(b.signer),
    kind: b.kind,
    page: b.page,
    x: b.x,
    y: b.y,
    w: b.w,
    h: b.h,
    required: FILLED_KINDS.includes(b.kind) ? b.required : true,
    label: b.label.trim() || null,
    prefill: b.kind === "text" && b.prefill ? (b.prefill as (typeof PREFILL_KEYS)[number]) : null,
    options: CHOICE_KINDS.includes(b.kind) ? b.options.split("\n").map((o) => o.trim()).filter(Boolean) : null,
  }));
}

export function FieldPlacer({
  src,
  emptyWords,
  retry,
  onRefused,
  signers,
  boxes,
  setBoxes,
  selected,
  setSelected,
  pages,
  setPages,
}: {
  src: string | Uint8Array | null;
  emptyWords: string;
  retry?: number;
  onRefused?: (status: number, text: string) => void;
  signers: PlacerSigner[];
  boxes: Box[];
  setBoxes: Dispatch<SetStateAction<Box[]>>;
  selected: number | null;
  setSelected: (key: number | null) => void;
  pages: PageSize[];
  setPages: (sizes: PageSize[]) => void;
}) {
  const nextBox = useRef(boxes.reduce((n, b) => Math.max(n, b.key + 1), 0));
  const [addKind, setAddKind] = useState<FieldKind>("signature");
  const [addSigner, setAddSigner] = useState(signers[0]?.key ?? 0);
  const [addPage, setAddPage] = useState(1);
  const [armed, setArmed] = useState<FieldKind | null>(null);
  const [zoom, setZoom] = useState(1);
  const [announce, setAnnounce] = useState("");
  const signer = signers.some((s) => s.key === addSigner) ? addSigner : (signers[0]?.key ?? 0);

  const position = (key: number) => signers.findIndex((s) => s.key === key) + 1;
  const signerWords = (key: number) => {
    const at = position(key);
    return at > 0 ? `signer ${at} (${signers[at - 1]!.role.trim() || "no role yet"})` : "a removed signer";
  };
  const boxWords = (b: Box) => `${b.label.trim() || FIELD_WORDS[b.kind]} for ${signerWords(b.signer)}, page ${b.page}`;
  const colour = (b: Box) => COLOURS[(position(b.signer) - 1 + COLOURS.length) % COLOURS.length];
  const pageCount = pages.length;

  const changeBox = (key: number, values: Partial<Box>) =>
    setBoxes((list) =>
      list.map((b) => {
        if (b.key !== key) return b;
        const next = { ...b, ...values };
        next.w = round(clamp(next.w, 0.01, 1));
        next.h = round(clamp(next.h, 0.01, 1));
        next.x = round(clamp(next.x, 0, 1 - next.w));
        next.y = round(clamp(next.y, 0, 1 - next.h));
        return next;
      }),
    );
  const focusBox = (key: number) => requestAnimationFrame(() => document.getElementById(`tfield-${key}`)?.focus());

  function addBox(kind: FieldKind, who: number, page: number, at?: { x: number; y: number }) {
    if (boxes.length >= MAX_FIELDS) return setAnnounce(`At most ${MAX_FIELDS} fields can be placed.`);
    const key = nextBox.current++;
    // ES-2b: at the kind's usual size, or the floor the save checks when the page is small, and inside the page
    const rect = placeAt(kind, at ?? { x: 0.5, y: 0.5 }, pages[page - 1]);
    const box: Box = { key, signer: who, kind, page, required: true, label: "", prefill: "", options: "", ...rect };
    setBoxes((list) => [...list, box]);
    setSelected(key);
    setAnnounce(`Added ${boxWords(box)}. Move it with the arrow keys.`);
    focusBox(key);
  }
  function removeBox(key: number) {
    const box = boxes.find((b) => b.key === key);
    setBoxes((list) => list.filter((b) => b.key !== key));
    setSelected(null);
    if (box) setAnnounce(`Removed ${boxWords(box)}.`);
    requestAnimationFrame(() => document.getElementById("tfield-add")?.focus());
  }

  function onBoxKey(event: KeyboardEvent<HTMLButtonElement>, b: Box) {
    const step = event.shiftKey ? 0.1 : 0.01;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (event.key in moves) {
      event.preventDefault();
      const [dx, dy] = moves[event.key]!;
      changeBox(b.key, { x: b.x + dx, y: b.y + dy });
      setSelected(b.key);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      removeBox(b.key);
    }
  }

  // pointer: a field follows the pointer while pressed, within its page; a corner handle resizes it (ES-2b)
  const drag = useRef<{ key: number; startX: number; startY: number; box: Box; width: number; height: number; handle?: Handle } | null>(null);
  function onDown(event: PointerEvent<HTMLElement>, b: Box, handle?: Handle) {
    const page = event.currentTarget.closest("[data-page]")?.getBoundingClientRect();
    if (!page) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { key: b.key, startX: event.clientX, startY: event.clientY, box: b, width: page.width, height: page.height, handle };
    setSelected(b.key);
  }
  function onMove(event: PointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d) return;
    const dx = (event.clientX - d.startX) / d.width;
    const dy = (event.clientY - d.startY) / d.height;
    if (!d.handle) return changeBox(d.key, { x: d.box.x + dx, y: d.box.y + dy });
    const sized = resizeBox(d.box, d.handle, dx, dy, floorOf(d.box.kind, pages[d.box.page - 1]));
    setBoxes((list) => list.map((b) => (b.key === d.key ? { ...b, ...sized } : b)));
  }
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    const b = d && boxes.find((x) => x.key === d.key);
    if (d?.handle && b) setAnnounce(`Resized ${boxWords(b)} to ${Math.round(b.w * 1000) / 10} % by ${Math.round(b.h * 1000) / 10} % of the page.`);
  };

  // dragging a kind from the list onto a page adds it where it is dropped
  function onDrop(event: DragEvent<HTMLDivElement>, page: number) {
    const kind = event.dataTransfer.getData("text/x-field-kind") as FieldKind;
    if (!FIELD_KINDS.includes(kind)) return;
    event.preventDefault();
    const box = event.currentTarget.getBoundingClientRect();
    addBox(kind, signer, page, { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height });
  }
  // ES-2b: with a kind pressed, a click on a page (not on a field) places it there
  function onPageClick(event: MouseEvent<HTMLDivElement>, page: number) {
    if (!armed || event.target !== event.currentTarget) return;
    const box = event.currentTarget.getBoundingClientRect();
    addBox(armed, signer, page, { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height });
    setArmed(null);
  }

  const chosen = boxes.find((b) => b.key === selected) ?? null;
  return (
    <>
      <p className="text-sm">
        Press a kind of field, then click the page where it goes. You can also drag a kind onto a page, or choose it below and press Add field. Select a
        field to move it: drag it, or use the arrow keys (Shift and an arrow key move it more); drag a corner to resize it; Delete removes it.
      </p>
      <p role="status" aria-live="polite" className="sr-only">
        {announce}
      </p>
      <div className="flex flex-wrap gap-2" aria-label="Kinds of field: press one, then click a page" role="group">
        {FIELD_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            draggable
            aria-pressed={armed === kind}
            disabled={!src || pageCount === 0}
            onDragStart={(event) => event.dataTransfer.setData("text/x-field-kind", kind)}
            onClick={() => {
              const next = armed === kind ? null : kind;
              setArmed(next);
              setAnnounce(next ? `${FIELD_WORDS[kind]}: click the page where it goes, for ${signerWords(signer)}.` : "Stopped placing.");
            }}
            onKeyDown={(event) => event.key === "Escape" && setArmed(null)}
            className="min-h-8 cursor-grab rounded-md border px-3 py-1.5 text-sm aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground disabled:opacity-50"
          >
            {FIELD_WORDS[kind]}
          </button>
        ))}
      </div>
      {armed && <p className="text-sm font-medium">{`Click the page where the ${FIELD_WORDS[armed].toLowerCase()} goes, for ${signerWords(signer)}. Press the kind again to stop.`}</p>}
      <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-4">
        <SelectField label="Kind of field to add" id="tfield-kind" value={addKind} onChange={(event) => setAddKind(event.target.value as FieldKind)}>
          {FIELD_KINDS.map((kind) => (
            <option key={kind} value={kind}>{FIELD_WORDS[kind]}</option>
          ))}
        </SelectField>
        <SelectField label="Who fills it" id="tfield-signer" value={signer} onChange={(event) => setAddSigner(Number(event.target.value))}>
          {signers.map((s, i) => (
            <option key={s.key} value={s.key}>{`Signer ${i + 1} (${s.role.trim() || "no role yet"})`}</option>
          ))}
        </SelectField>
        <TextField label="On page" id="tfield-page" type="number" inputMode="numeric" min={1} max={Math.max(1, pageCount)} value={addPage} onChange={(event) => setAddPage(clamp(Math.trunc(Number(event.target.value) || 1), 1, Math.max(1, pageCount)))} />
        <Button type="button" id="tfield-add" disabled={!src || pageCount === 0 || boxes.length >= MAX_FIELDS} onClick={() => addBox(addKind, signer, Math.min(addPage, Math.max(1, pageCount)))}>
          Add field
        </Button>
      </div>

      <p className="text-sm font-medium">{`Fields placed: ${boxes.length} of at most ${MAX_FIELDS}`}</p>
      {/* fix round 1 (M6): every placed field is also a full-size button here, so a small box is never hard to choose (WCAG 2.5.8) */}
      {boxes.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Placed fields">
          {boxes.map((b) => (
            <li key={b.key}>
              <Button type="button" variant={b.key === selected ? "default" : "outline"} size="sm" className="h-auto min-h-6 max-w-full whitespace-normal text-left [overflow-wrap:anywhere]" aria-pressed={b.key === selected} onClick={() => (setSelected(b.key), focusBox(b.key))}>
                {`Choose ${boxWords(b)}`}
              </Button>
            </li>
          ))}
        </ul>
      )}

      {chosen && (
        <fieldset className="flex min-w-0 flex-col gap-3 rounded-md border p-3">
          <legend className="text-sm font-medium">{`Selected: ${boxWords(chosen)}`}</legend>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <TextField label="Page of this field" id="tbox-page" type="number" min={1} max={Math.max(1, pageCount)} value={chosen.page} onChange={(event) => changeBox(chosen.key, { page: clamp(Math.trunc(Number(event.target.value) || 1), 1, Math.max(1, pageCount)) })} />
            {(["x", "y", "w", "h"] as const).map((part) => (
              <TextField
                key={part}
                label={{ x: "From left (%)", y: "From top (%)", w: "Width (%)", h: "Height (%)" }[part]}
                id={`tbox-${part}`}
                type="number"
                step={0.1}
                min={part === "w" || part === "h" ? 1 : 0}
                max={100}
                value={Math.round(chosen[part] * 1000) / 10}
                onChange={(event) => event.target.value !== "" && changeBox(chosen.key, { [part]: Number(event.target.value) / 100 })}
              />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <SelectField label="Kind of this field" id="tbox-kind" value={chosen.kind} onChange={(event) => changeBox(chosen.key, { kind: event.target.value as FieldKind })}>
              {FIELD_KINDS.map((kind) => (
                <option key={kind} value={kind}>{FIELD_WORDS[kind]}</option>
              ))}
            </SelectField>
            <SelectField label="Who fills this field" id="tbox-signer" value={chosen.signer} onChange={(event) => changeBox(chosen.key, { signer: Number(event.target.value) })}>
              {signers.map((s, i) => (
                <option key={s.key} value={s.key}>{`Signer ${i + 1} (${s.role.trim() || "no role yet"})`}</option>
              ))}
            </SelectField>
            <TextField label="Label (optional)" id="tbox-label" maxLength={80} autoComplete="off" value={chosen.label} onChange={(event) => changeBox(chosen.key, { label: event.target.value })} hint="What the signer sees, such as Company name." />
            {chosen.kind === "text" && (
              <SelectField label="Filled in from the record" id="tbox-prefill" value={chosen.prefill} onChange={(event) => changeBox(chosen.key, { prefill: event.target.value })}>
                <option value="">No: the signer types it</option>
                {PREFILL_KEYS.map((key) => (
                  <option key={key} value={key}>{PLACEHOLDERS[key]!.label}</option>
                ))}
              </SelectField>
            )}
          </div>
          {CHOICE_KINDS.includes(chosen.kind) && (
            <TextAreaField
              label="Options, one on each line"
              id="tbox-options"
              rows={4}
              value={chosen.options}
              onChange={(event) => changeBox(chosen.key, { options: event.target.value })}
              hint={`What the signer chooses from, in this order: 1 to ${MAX_OPTIONS}, each 80 characters or fewer.`}
            />
          )}
          {FILLED_KINDS.includes(chosen.kind) && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-5" checked={chosen.required} onChange={(event) => changeBox(chosen.key, { required: event.target.checked })} />
              Required
            </label>
          )}
          <div>
            <Button type="button" variant="outline" onClick={() => removeBox(chosen.key)}>
              Remove field<span className="sr-only">{`: ${boxWords(chosen)}`}</span>
            </Button>
          </div>
        </fieldset>
      )}

      {src ? (
        <>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Zoom">
            <Button type="button" variant="outline" size="sm" disabled={zoom <= ZOOMS[0]} onClick={() => setZoom((z) => nextZoom(z, -1))}>
              Zoom out
            </Button>
            <span className="meta tabular-nums" aria-live="polite">{`${Math.round(zoom * 100)} %`}</span>
            <Button type="button" variant="outline" size="sm" disabled={zoom >= ZOOMS[ZOOMS.length - 1]!} onClick={() => setZoom((z) => nextZoom(z, 1))}>
              Zoom in
            </Button>
            {zoom !== 1 && (
              <Button type="button" variant="outline" size="sm" onClick={() => setZoom(1)}>
                Fit to the width
              </Button>
            )}
          </div>
          <div className="overflow-x-auto">
            <div style={{ width: `${zoom * 100}%` }}>
              <PdfPages
                key={typeof src === "string" ? src : `bytes-${src.length}`}
                src={src}
                retry={retry}
                onPages={(sizes) => {
                  setPages(sizes);
                  setAddPage((p) => Math.min(p, sizes.length));
                }}
                onRefused={onRefused}
                overlay={(page) => (
                  <div
                    data-page={page}
                    className={`absolute inset-0 ${armed ? "cursor-crosshair" : ""}`}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => onDrop(event, page)}
                    onClick={(event) => onPageClick(event, page)}
                  >
                    {boxes
                      .filter((b) => b.page === page)
                      .map((b) => (
                        <button
                          key={b.key}
                          id={`tfield-${b.key}`}
                          type="button"
                          aria-label={boxWords(b)}
                          aria-pressed={b.key === selected}
                          onFocus={() => setSelected(b.key)}
                          onKeyDown={(event) => onBoxKey(event, b)}
                          onPointerDown={(event) => onDown(event, b)}
                          onPointerMove={onMove}
                          onPointerUp={onUp}
                          className="absolute flex touch-none items-start overflow-hidden border-2 bg-white/60 text-left text-xs leading-tight focus-visible:outline-3 focus-visible:outline-offset-2"
                          style={{
                            left: `${b.x * 100}%`,
                            top: `${b.y * 100}%`,
                            width: `${b.w * 100}%`,
                            height: `${b.h * 100}%`,
                            borderColor: colour(b),
                            outlineColor: colour(b),
                            borderStyle: b.key === selected ? "solid" : "dashed",
                          }}
                        >
                          <span aria-hidden="true" className="bg-white px-0.5 text-black">{`${FIELD_WORDS[b.kind]} · ${position(b.signer)}`}</span>
                        </button>
                      ))}
                    {/* ES-2b: the chosen field's corner handles (its size boxes above are the keyboard's way) */}
                    {chosen?.page === page &&
                      HANDLES.map(([handle, cursor]) => (
                        <span
                          key={handle}
                          aria-hidden="true"
                          data-handle={handle}
                          onPointerDown={(event) => onDown(event, chosen, handle)}
                          onPointerMove={onMove}
                          onPointerUp={onUp}
                          className={`absolute z-10 size-4 -translate-x-1/2 -translate-y-1/2 touch-none rounded-sm border-2 bg-white ${cursor}`}
                          style={{
                            left: `${(chosen.x + (handle.endsWith("e") ? chosen.w : 0)) * 100}%`,
                            top: `${(chosen.y + (handle.startsWith("s") ? chosen.h : 0)) * 100}%`,
                            borderColor: colour(chosen),
                          }}
                        />
                      ))}
                  </div>
                )}
              />
            </div>
          </div>
        </>
      ) : (
        <p className="meta">{emptyWords}</p>
      )}
    </>
  );
}
