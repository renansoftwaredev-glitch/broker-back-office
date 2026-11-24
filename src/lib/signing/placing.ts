import { type FieldKind, MIN_TEXT_BOX, minTextWidth } from "./fields";

// Placing fields on a page in the editor (Task ES-2b, item 2), pure, so the editor and its tests share it: a click places a field of a kind
// where it lands, a corner handle resizes it, and neither ever makes a box smaller than the floors the save checks again (ES-2a fix rounds:
// one line of text at 6 pt, MIN_TEXT_BOX tall and minTextWidth wide; a checkbox has none). A box is fractions of its page as displayed.

export type Rect = { x: number; y: number; w: number; h: number };
export type PageSize = { width: number; height: number }; // PDF points, as displayed
export type Handle = "nw" | "ne" | "sw" | "se";

// a new field's size, as fractions of the page as displayed [A]
export const DEFAULT_SIZES: Record<FieldKind, [number, number]> = {
  signature: [0.3, 0.06],
  initials: [0.1, 0.05],
  name: [0.3, 0.04],
  date_signed: [0.2, 0.04],
  text: [0.3, 0.04],
  checkbox: [0.04, 0.03],
  number: [0.15, 0.04],
  dropdown: [0.25, 0.04],
  radio: [0.25, 0.04],
};
export const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const; // [A]
const SMALLEST = 0.01; // any box, a checkbox too: 1 % of the page

const round = (n: number) => Math.round(n * 100_000) / 100_000; // stored to 5 places (numeric(6,5))
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

/** The smallest box a kind may have on this page, as fractions of it (none known yet: 1 %). Never more than the whole page. */
export function floorOf(kind: FieldKind, page: PageSize | undefined): { w: number; h: number } {
  if (!page || kind === "checkbox") return { w: SMALLEST, h: SMALLEST };
  return { w: clamp(minTextWidth(kind) / page.width, SMALLEST, 1), h: clamp(MIN_TEXT_BOX / page.height, SMALLEST, 1) };
}

/** A box made at least the floor and kept inside its page, rounded as it is stored (rounding up, so a floor is never lost to it). */
export function fitBox(box: Rect, floor: { w: number; h: number }): Rect {
  const up = (n: number) => Math.ceil(n * 100_000) / 100_000;
  const w = clamp(Math.max(box.w, up(floor.w)), SMALLEST, 1);
  const h = clamp(Math.max(box.h, up(floor.h)), SMALLEST, 1);
  return { w: round(w), h: round(h), x: round(clamp(box.x, 0, 1 - w)), y: round(clamp(box.y, 0, 1 - h)) };
}

/** A new field of `kind` centred where the click landed (`at`, fractions of the page), at its usual size or the floor if that is bigger. */
export function placeAt(kind: FieldKind, at: { x: number; y: number }, page: PageSize | undefined): Rect {
  const [w, h] = DEFAULT_SIZES[kind];
  const floor = floorOf(kind, page);
  const size = { w: Math.max(w, floor.w), h: Math.max(h, floor.h) };
  return fitBox({ x: at.x - size.w / 2, y: at.y - size.h / 2, ...size }, floor);
}

/**
 * The box after its `handle` corner moved by dx, dy (fractions of the page): the opposite corner stays where it is, the box never gets
 * smaller than the floor (it stops there) and never leaves the page.
 */
export function resizeBox(box: Rect, handle: Handle, dx: number, dy: number, floor: { w: number; h: number }): Rect {
  const left = handle === "nw" || handle === "sw";
  const top = handle === "nw" || handle === "ne";
  const right = box.x + box.w;
  const bottom = box.y + box.h;
  const x = left ? clamp(box.x + dx, 0, right - floor.w) : box.x;
  const y = top ? clamp(box.y + dy, 0, bottom - floor.h) : box.y;
  const w = left ? right - x : clamp(box.w + dx, floor.w, 1 - box.x);
  const h = top ? bottom - y : clamp(box.h + dy, floor.h, 1 - box.y);
  return fitBox({ x, y, w, h }, floor);
}

/** The next zoom in or out from `zoom`, or the same at either end. */
export function nextZoom(zoom: number, by: 1 | -1): number {
  const at = ZOOMS.findIndex((z) => z >= zoom - 1e-9);
  const index = at < 0 ? ZOOMS.length - 1 : at;
  return ZOOMS[clamp(index + by, 0, ZOOMS.length - 1)]!;
}
