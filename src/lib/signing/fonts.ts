import fs from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import type { Color, PDFDocument, PDFFont, PDFPage, Rotation } from "@pdfme/pdf-lib";
import { degrees } from "@pdfme/pdf-lib";
import cjkTable from "@/assets/fonts/NotoSansCJKjp-metrics.json" with { type: "json" };
import type { CjkFontReader } from "./cjk-font";

// The signed copy's fonts (Task ES-2a, item 3): Noto Sans for every name and value, with Noto Sans CJK for Chinese, Japanese and Korean,
// and Great Vibes for a typed signature, so Polish, Vietnamese, Greek, Cyrillic and CJK names print as typed (the standard PDF fonts print
// only Windows-1252). Each PDF embeds only the characters it draws: the font is cut with HarfBuzz (pdf-lib's own subsetting writes fonts
// some readers cannot open), with its layout features dropped, so each character is one glyph and its width is the glyph's advance (the
// fit check below measures the same way). Right-to-left and shaped scripts (Arabic, Hebrew, Thai, Indic) and emoji are not handled.
// ES-2a fix round 1 (item 11, review m5): the CJK font is read only for Chinese, Japanese and Korean characters; a signer's name or entry
// holding a character no embedded font prints is refused when they sign (unprintable), and anything else (a name from the record, the
// title) prints such a character as its code, such as [U+05D0], never as U+FFFD.
// The loading, subsetting and run splitting follow SignuDoc's src/lib/services/pdf-fonts.ts (MIT, Copyright (c) 2026 Nyllon Software;
// THIRD_PARTY_NOTICES.md). The font files and their OFL licences are in src/assets/fonts.
// C606: the 14 MB CJK font is read only to stamp a copy, through the reader its caller hands in (./cjk-font.ts, which only the modules that
// stamp import, so the build traces the font into their routes alone); the fit and print checks, on every send path, read its characters
// and widths from NotoSansCJKjp-metrics.json (scripts/cjk-metrics.ts makes it from the font).

// each file read by its own call with its whole path written out, so the build's file tracing can follow it (next.config.ts lists them too);
// C606: never through a folder's path, which the tracer took whole, the 14 MB CJK font and the licences with it, into every route
const READERS = {
  regular: () => fs.readFile(path.join(process.cwd(), "src", "assets", "fonts", "NotoSans-Regular.ttf")),
  bold: () => fs.readFile(path.join(process.cwd(), "src", "assets", "fonts", "NotoSans-Bold.ttf")),
  script: () => fs.readFile(path.join(process.cwd(), "src", "assets", "fonts", "GreatVibes-Regular.ttf")),
} as const;
const SUBSETTER = path.join(process.cwd(), "node_modules", "harfbuzzjs", "dist", "harfbuzz-subset.wasm");

type FontName = keyof typeof READERS | "cjk";
type Metrics = { glyphForCodePoint(cp: number): { advanceWidth: number }; unitsPerEm: number; characterSet: number[] };
type Loaded = { bytes: Uint8Array; font: Metrics; characters: ReadonlySet<number> };

const loaded = new Map<FontName, Promise<Loaded>>();
function load(name: FontName, read: () => Promise<Uint8Array> = READERS[name as keyof typeof READERS]): Promise<Loaded> {
  let font = loaded.get(name);
  if (!font) {
    font = read().then((buffer) => {
      const bytes = new Uint8Array(buffer);
      const parsed = fontkit.create(bytes) as unknown as Metrics;
      return { bytes, font: parsed, characters: new Set(parsed.characterSet) };
    });
    font.catch(() => loaded.delete(name)); // a failed read is tried again by the next PDF
    loaded.set(name, font);
  }
  return font;
}

// ---------------------------------------------------------------- what is drawn

const SPACE = /[\s\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/u;
// controls, soft hyphen, zero-width and direction characters, the byte-order mark, variation selectors, lone surrogates
const INVISIBLE = /[\p{Cc}\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff\ufe00-\ufe0f\u{e0100}-\u{e01ef}\p{Cs}]/u;

/** Text as it is drawn: composed (NFC), every space or line break a plain space, nothing invisible. */
export function drawable(text: string): string {
  let out = "";
  for (const c of text.normalize("NFC")) out += SPACE.test(c) ? " " : INVISIBLE.test(c) ? "" : c;
  return out;
}

// Printable ASCII and Latin-1 plus the punctuation the copy's own words use, always in the subset.
const BASELINE = [
  ...Array.from({ length: 0x7f - 0x20 }, (_, i) => 0x20 + i),
  ...Array.from({ length: 0x100 - 0xa1 }, (_, i) => 0xa1 + i),
  0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2026,
];
// The characters the CJK font is read for (item 11): Han, kana, Hangul, Bopomofo, CJK punctuation, enclosed and compatibility forms, and
// the half- and full-width forms.
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\u{3000}-\u{303f}\u{3200}-\u{33ff}\u{ff00}-\u{ffef}]/u;
const isCjk = (c: string) => CJK.test(c);
// what the CJK font draws: its CJK characters, and the space that stays with them
export const cjkDraws = (cp: number) => cp === 0x20 || isCjk(String.fromCodePoint(cp));

// C606: the CJK font's characters (those it draws) and their widths, from the table: [first, last, width] runs in code point order
const CJK_RUNS = cjkTable.runs as [number, number, number][];
function cjkRun(cp: number): [number, number, number] | undefined {
  let low = 0;
  let high = CJK_RUNS.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const run = CJK_RUNS[mid]!;
    if (cp < run[0]) high = mid - 1;
    else if (cp > run[1]) low = mid + 1;
    else return run;
  }
  return undefined;
}
const CJK_MEASURED: Member = {
  characters: { has: (cp) => cjkRun(cp) !== undefined },
  metrics: { unitsPerEm: cjkTable.unitsPerEm, glyphForCodePoint: (cp) => ({ advanceWidth: cjkRun(cp)?.[2] ?? 0 }) },
};
// How a character no font prints is drawn: its code, in characters every font here has
const codeOf = (cp: number) => `[U+${cp.toString(16).toUpperCase().padStart(4, "0")}]`;

// ---------------------------------------------------------------- HarfBuzz

type Hb = {
  memory: WebAssembly.Memory;
  malloc(size: number): number;
  free(pointer: number): void;
  hb_blob_create(data: number, length: number, mode: number, user: number, destroy: number): number;
  hb_blob_destroy(blob: number): void;
  hb_blob_get_data(blob: number, length: number): number;
  hb_blob_get_length(blob: number): number;
  hb_face_create(blob: number, index: number): number;
  hb_face_destroy(face: number): void;
  hb_face_reference_blob(face: number): number;
  hb_set_add(set: number, value: number): void;
  hb_set_clear(set: number): void;
  hb_subset_input_create_or_fail(): number;
  hb_subset_input_destroy(input: number): void;
  hb_subset_input_set(input: number, kind: number): number;
  hb_subset_input_unicode_set(input: number): number;
  hb_subset_or_fail(face: number, input: number): number;
};
const WRITABLE = 2;
const LAYOUT_FEATURES = 6; // HB_SUBSET_SETS_LAYOUT_FEATURE_TAG: cleared, so no ligature or alternate survives

let harfbuzz: Promise<Hb> | null = null;
function subsetter(): Promise<Hb> {
  harfbuzz ??= fs.readFile(SUBSETTER).then(async (wasm) => (await WebAssembly.instantiate(wasm)).instance.exports as unknown as Hb);
  harfbuzz.catch(() => (harfbuzz = null));
  return harfbuzz;
}

/** The font cut down to these characters (a TrueType font, glyphs renumbered, layout features dropped). */
async function subset(bytes: Uint8Array, codePoints: Iterable<number>): Promise<Uint8Array> {
  const hb = await subsetter();
  const pointer = hb.malloc(bytes.byteLength);
  if (!pointer) throw new Error("The font subsetter is out of memory.");
  let face = 0;
  let input = 0;
  let cut = 0;
  let blob = 0;
  try {
    new Uint8Array(hb.memory.buffer).set(bytes, pointer); // read the buffer after malloc: growing the memory replaces it
    const source = hb.hb_blob_create(pointer, bytes.byteLength, WRITABLE, 0, 0);
    face = hb.hb_face_create(source, 0);
    hb.hb_blob_destroy(source);
    input = hb.hb_subset_input_create_or_fail();
    if (!input) throw new Error("The font subsetter could not start.");
    const unicodes = hb.hb_subset_input_unicode_set(input);
    for (const cp of codePoints) hb.hb_set_add(unicodes, cp);
    hb.hb_set_clear(hb.hb_subset_input_set(input, LAYOUT_FEATURES));
    cut = hb.hb_subset_or_fail(face, input);
    if (!cut) throw new Error("The font could not be subset.");
    blob = hb.hb_face_reference_blob(cut);
    const offset = hb.hb_blob_get_data(blob, 0);
    const length = hb.hb_blob_get_length(blob);
    if (!offset || length === 0) throw new Error("The font subset came back empty.");
    return new Uint8Array(hb.memory.buffer).slice(offset, offset + length);
  } finally {
    if (blob) hb.hb_blob_destroy(blob);
    if (cut) hb.hb_face_destroy(cut);
    if (input) hb.hb_subset_input_destroy(input);
    if (face) hb.hb_face_destroy(face);
    hb.free(pointer);
  }
}

// ---------------------------------------------------------------- faces

type Member = { characters: { has(cp: number): boolean }; metrics: Pick<Metrics, "glyphForCodePoint" | "unitsPerEm">; font?: PDFFont };
export type Run = { member: Member; text: string };
export type DrawOptions = { x: number; y: number; size: number; color?: Color; rotate?: Rotation };

/**
 * A font with fallbacks: each character is drawn by the first font that has it, else as its code ([U+05D0]). Widths are glyph advances.
 * A whole face (the typed signature's, item 10) draws a value in its first font only when that font has every character of it; else the
 * whole value goes to the fallbacks, so a name never mixes the script with Noto Sans.
 */
export class Face {
  constructor(private readonly members: Member[], private readonly whole = false) {}

  runs(text: string): Run[] {
    const shown = drawable(text);
    const first = this.members[0]!;
    const members = this.whole && this.members.length > 1 && [...shown].some((c) => c !== " " && !first.characters.has(c.codePointAt(0)!)) ? this.members.slice(1) : this.members;
    const runs: Run[] = [];
    for (const c of shown) {
      const cp = c.codePointAt(0)!;
      const last = runs.at(-1);
      // a space stays with the text before it
      let member = cp === 0x20 && last ? last.member : members.find((m) => m.characters.has(cp));
      let drawn = c;
      if (!member) {
        member = members.find((m) => m.characters.has(0x5b)) ?? members[0]!; // the code is ASCII: the first font with it
        drawn = codeOf(cp);
      }
      if (last && last.member === member) last.text += drawn;
      else runs.push({ member, text: drawn });
    }
    return runs;
  }

  // a run's width: its glyphs' advances in its own font
  private static width(run: Run, size: number): number {
    let units = 0;
    const m = run.member.metrics;
    for (const c of run.text) units += m.glyphForCodePoint(c.codePointAt(0)!).advanceWidth / m.unitsPerEm;
    return units * size;
  }

  widthOfTextAtSize(text: string, size: number): number {
    return this.runs(text).reduce((sum, run) => sum + Face.width(run, size), 0);
  }

  /** Draws the text from (x, y) along its baseline, turned by `rotate` with the page (a run after another follows the turned line). */
  draw(page: PDFPage, text: string, { x, y, size, color, rotate }: DrawOptions) {
    const angle = ((rotate?.angle ?? 0) * Math.PI) / 180;
    for (const run of this.runs(text)) {
      if (!run.member.font) throw new Error("A face measured only cannot draw");
      page.drawText(run.text, { x, y, size, font: run.member.font, color, rotate: rotate ?? degrees(0) });
      const width = Face.width(run, size);
      x += width * Math.cos(angle);
      y += width * Math.sin(angle);
    }
  }
}

export type Faces = { regular: Face; bold: Face; script: Face };

// Every code point of every string in a value, however deep.
function codePoints(value: unknown, into: Set<number>): Set<number> {
  if (typeof value === "string") for (const c of drawable(value)) into.add(c.codePointAt(0)!);
  else if (Array.isArray(value)) for (const v of value) codePoints(v, into);
  else if (value && typeof value === "object" && !(value instanceof Uint8Array) && !(value instanceof Date)) for (const v of Object.values(value)) codePoints(v, into);
  return into;
}

/**
 * The faces to draw `text` with (any value: every string in it counts, plus Latin-1 and the copy's punctuation), each font embedded in
 * `doc` as a subset of the characters it will draw. The CJK font is read (by `readCjk`, C606) only when a character needs it.
 */
export async function embedFaces(doc: PDFDocument, text: unknown, readCjk: CjkFontReader): Promise<Faces> {
  const wanted = codePoints(text, new Set(BASELINE));
  doc.registerFontkit(fontkit);
  const [regular, bold, script] = await Promise.all([load("regular"), load("bold"), load("script")]);
  const cjk = [...wanted].some((cp) => needsCjk(regular, cp)) ? await load("cjk", readCjk) : null;
  const member = async (font: Loaded, only?: (cp: number) => boolean): Promise<Member> => {
    const characters = new Set([...wanted].filter((cp) => font.characters.has(cp) && (!only || only(cp))));
    return { characters, metrics: font.font, font: await doc.embedFont(await subset(font.bytes, characters)) };
  };
  const r = await member(regular);
  const fallbacks = cjk ? [await member(cjk, cjkDraws)] : [];
  return {
    regular: new Face([r, ...fallbacks]),
    bold: new Face([await member(bold), r, ...fallbacks]),
    script: new Face([await member(script), r, ...fallbacks], true),
  };
}

// A character Noto Sans lacks that the CJK font is read for
const needsCjk = (regular: Loaded, cp: number) => !regular.characters.has(cp) && isCjk(String.fromCodePoint(cp));

/**
 * The characters of `text` no embedded font prints (item 11), each once, in order: neither in Noto Sans nor a CJK character the CJK font
 * has. The sign post refuses a name or an entry holding one.
 */
export async function unprintable(text: string): Promise<string[]> {
  const regular = await load("regular");
  const missing = [...new Set(drawable(text))].filter((c) => c !== " " && !regular.characters.has(c.codePointAt(0)!));
  return missing.filter((c) => !(isCjk(c) && CJK_MEASURED.characters.has(c.codePointAt(0)!)));
}

/** The same faces for measuring `text` only (the fit check): nothing embedded, widths as drawn; CJK from the table when it needs it. */
export async function measureFaces(text: string): Promise<Faces> {
  const [regular, bold, script] = await Promise.all([load("regular"), load("bold"), load("script")]);
  const needed = [...drawable(text)].some((c) => needsCjk(regular, c.codePointAt(0)!));
  const m = (font: Loaded): Member => ({ characters: font.characters, metrics: font.font });
  // the CJK font prints its CJK characters only, as embedFaces cuts it (the table holds only those)
  const fallbacks: Member[] = needed ? [CJK_MEASURED] : [];
  return {
    regular: new Face([m(regular), ...fallbacks]),
    bold: new Face([m(bold), m(regular), ...fallbacks]),
    script: new Face([m(script), m(regular), ...fallbacks], true),
  };
}
