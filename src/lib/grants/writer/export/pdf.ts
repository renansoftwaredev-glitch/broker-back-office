// Grant writer Phase 4 Task 20 (spec §15.3, GR116; global constraints "Default PDF format"; fix round 1, rulings T20-a, T20-b): headings,
// paragraphs and tables as a PDF on US Letter, in standard fonts only: Times Roman (headings Times Bold) for the narrative, Helvetica (the
// header row Helvetica Bold) for tables, all at the format's size with line height 1.2 × size, inside the format's margin on every side.
// The characters the DOCX strips (docx.ts FORBIDDEN: C0 controls other than the layout ones, DEL and C1, U+FFFE, U+FFFF, lone surrogates) are
// dropped here too, so both files carry the same text. The standard fonts print WinAnsi (Windows-1252) only, as @pdfme/pdf-lib's own
// encoding table has it: pdf() refuses any other character, in the title and the watermarks too, with GR116 and the characters, and makes
// no bytes, because a changed character in a submission is an accuracy error. Tab, CR, LF, VT and FF are layout, never glyphs: a tab is
// four spaces (as pdf-lib's own drawText), CR LF, CR and VT a line break, FF a page break in a paragraph and a line break elsewhere. Lines
// wrap at spaces, measured as Tj draws them (each glyph's width, no kerning); a word wider than its line is cut between characters. A
// heading, and a run of headings, moves to the next page with the line after it. A table is a grid of equal columns, each at least as
// wide as the widest glyph of the table fonts, whose cells wrap inside their column; a row moves whole to the next page (one taller than
// a page is cut into pieces), and the header row repeats on each page the table reaches. A highlighted paragraph's lines sit on yellow,
// as Word's highlight. The watermarks (at most two: the draft mark and the test-data mark) share one centred red line in the top margin of
// every page. Same input and date, same bytes: no default metadata (updateMetadata false, which would write the library's name and the
// clock), producer and creator "Grant writer", both dates createdAt, no /ID, the fonts named F1 to F4 on every page (no generated
// name), and pdf-lib compresses with pako (JavaScript, pinned in the lockfile), never node:zlib. Pure.
import { degrees, drawText, PDFDocument, type PDFFont, PDFName, type PDFPage, rgb, StandardFontEmbedder, StandardFonts } from "@pdfme/pdf-lib";
import { type DocBlock, FORBIDDEN } from "./docx";

const [PAGE_WIDTH, PAGE_HEIGHT] = [612, 792]; // US Letter, as the DOCX
const LINE = 1.2; // line height per point of type
const NAME = "Grant writer";
const BLACK = rgb(0, 0, 0);
const RED = rgb(0.75, 0, 0); // the DOCX watermark's C00000
const YELLOW = rgb(1, 1, 0); // Word's yellow highlight
const MARK_SIZE = 9; // [A] watermark type, smaller only when the marks are wider than the text
const MARKS_MAX = 2; // spec §15.1: the draft mark and the test-data mark
const MARK_GAP = 2; // ems between two marks on their line
// StandardFonts' values are the names the embedder takes; its parameter type is @pdf-lib/standard-fonts' FontNames, a package we do not
// depend on directly
const embedderOf = (name: StandardFonts) => StandardFontEmbedder.for(name as unknown as Parameters<typeof StandardFontEmbedder.for>[0]);
// Times and Helvetica encode with the same WinAnsi table (the tests check every code point against all four fonts)
const WIN_ANSI = embedderOf(StandardFonts.TimesRoman).encoding;
const LAYOUT = new Set(["\t", "\n", "\v", "\f", "\r"]);
// the widest glyph of the table fonts per point of type (Helvetica's "@", 1.015 em): a narrower cell could not hold every character
const WIDEST = Math.max(
  ...[StandardFonts.Helvetica, StandardFonts.HelveticaBold].flatMap((name) => {
    const embedder = embedderOf(name);
    return embedder.encoding.supportedCodePoints.map((code) => embedder.widthOfTextAtSize(String.fromCodePoint(code), 1));
  }),
);

/** The distinct characters the standard fonts cannot print (layout characters and the dropped ones aside), in the order they first appear. */
export function unprintable(text: string): string[] {
  const out = new Set<string>();
  for (const char of text.replace(FORBIDDEN, "")) if (!LAYOUT.has(char) && !WIN_ANSI.canEncodeUnicodeCodePoint(char.codePointAt(0)!)) out.add(char);
  return [...out];
}

/** The dropped characters removed, line breaks as LF, a tab as four spaces. */
const flat = (text: string) => text.replace(FORBIDDEN, "").replace(/\r\n?|[\v\f]/g, "\n").replace(/\t/g, "    ");
/** The width Tj draws: each glyph's own width. widthOfTextAtSize on a whole line adds kerning, which Tj does not apply. */
const measure = (font: PDFFont, text: string, size: number) => [...text].reduce((sum, char) => sum + font.widthOfTextAtSize(char, size), 0);

/** The lines `text` takes in `width`: wrapped at spaces (the space at a break is dropped), a word wider than the line cut between characters. */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const fits = (line: string) => measure(font, line, size) <= width;
  const lines: string[] = [];
  for (const part of text.split("\n")) {
    let line: string | null = null;
    for (let word of part.split(" ")) {
      if (line !== null && fits(`${line} ${word}`)) {
        line = `${line} ${word}`;
        continue;
      }
      if (line !== null) lines.push(line);
      while (word.length > 1 && !fits(word)) {
        let cut = 1;
        while (cut + 1 < word.length && fits(word.slice(0, cut + 1))) cut += 1;
        lines.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      line = word;
    }
    lines.push(line ?? "");
  }
  return lines;
}

/** One piece of the page flow, drawn from its top down. A space is dropped at the top of a page; `keep` holds it on the page of the next. */
type Unit = { height: number; draw?: (page: PDFPage, top: number) => void; keep?: boolean; space?: boolean; pageBreak?: boolean; header?: Unit[] };

export async function pdf(
  doc: { title: string; watermarks: string[]; blocks: DocBlock[]; format: { fontSizePt: number; marginPt: number } },
  createdAt: Date,
): Promise<{ ok: true; bytes: Uint8Array; pages: number } | { ok: false; code: "GR116"; characters: string[] }> {
  const { fontSizePt: size, marginPt: margin } = doc.format;
  // [A] what a funder's format rule may set: 6 to 36 pt type, margins from half an inch (the mark line fits above the text) to two inches
  if (!(size >= 6 && size <= 36 && margin >= 36 && margin <= 144)) throw new RangeError("pdf_format");
  if (Number.isNaN(createdAt.getTime())) throw new RangeError("pdf_date");
  if (doc.watermarks.length > MARKS_MAX) throw new RangeError("pdf_marks");
  const width = PAGE_WIDTH - 2 * margin;
  const pad = size / 3; // a cell's padding on each side
  for (const item of doc.blocks)
    if (item.kind === "table" && (!item.header.length || item.rows.some((row) => row.length !== item.header.length) || width / item.header.length - 2 * pad < WIDEST * size))
      throw new RangeError("pdf_table");
  const texts = [doc.title, ...doc.watermarks, ...doc.blocks.flatMap((item) => (item.kind === "table" ? [...item.header, ...item.rows.flat()] : [item.text]))];
  const characters = unprintable(texts.join("\n"));
  if (characters.length) return { ok: false, code: "GR116", characters };

  const file = await PDFDocument.create({ updateMetadata: false });
  const fonts = [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.Helvetica, StandardFonts.HelveticaBold].map((name) => file.embedStandardFont(name));
  const [times, timesBold, helvetica, helveticaBold] = fonts as [PDFFont, PDFFont, PDFFont, PDFFont];
  const keys = new Map(fonts.map((font, i) => [font, PDFName.of(`F${i + 1}`)])); // ruling T20-a: fixed names, set on each page
  const textHeight = PAGE_HEIGHT - 2 * margin;

  const write = (page: PDFPage, text: string, x: number, top: number, font: PDFFont, fontSize: number, color = BLACK) => {
    if (!text) return;
    const y = top - LINE * fontSize + 0.25 * fontSize; // the baseline inside the line's box
    page.pushOperators(...drawText(font.encodeText(text), { color, font: keys.get(font)!, size: fontSize, x, y, rotate: degrees(0), xSkew: degrees(0), ySkew: degrees(0) }));
  };

  const units: Unit[] = [];
  const space = (height: number, keep = false) => units.push({ height, space: true, keep });
  const lines = (text: string, font: PDFFont, fontSize: number, { keep = false, highlight = false } = {}) => {
    const height = LINE * fontSize;
    for (const line of wrap(text, font, fontSize, width))
      units.push({
        height,
        keep,
        draw: (page, top) => {
          if (highlight && line) page.drawRectangle({ x: margin, y: top - height, width: measure(font, line, fontSize), height, color: YELLOW });
          write(page, line, margin, top, font, fontSize);
        },
      });
  };
  /** A table row as units: its cells wrapped in their columns, cut into pieces of at most `room` points of height. */
  const row = (cells: string[], font: PDFFont, room: number): Unit[] => {
    const column = width / cells.length;
    const height = LINE * size;
    const wrapped = cells.map((cell) => wrap(flat(cell), font, size, column - 2 * pad));
    const most = Math.max(...wrapped.map((cellLines) => cellLines.length));
    const per = Math.max(1, Math.floor((room - 2 * pad) / height));
    const pieces: Unit[] = [];
    for (let from = 0; from < most; from += per) {
      const n = Math.min(per, most - from);
      const pieceHeight = n * height + 2 * pad;
      pieces.push({
        height: pieceHeight,
        draw: (page, top) =>
          wrapped.forEach((cellLines, c) => {
            const x = margin + c * column;
            page.drawRectangle({ x, y: top - pieceHeight, width: column, height: pieceHeight, borderColor: BLACK, borderWidth: 0.5 });
            cellLines.slice(from, from + n).forEach((line, k) => write(page, line, x + pad, top - pad - k * height, font, size));
          }),
      });
    }
    return pieces;
  };

  for (const item of doc.blocks) {
    if (item.kind === "heading") {
      space(size, true); // kept, so a heading right after a heading stays with it (fix round 1, M1)
      lines(flat(item.text), timesBold, size * (item.level === 1 ? 4 / 3 : 7 / 6), { keep: true }); // 16 and 14 pt at 12, as the DOCX
      space(size / 2, true);
    } else if (item.kind === "paragraph") {
      item.text.split("\f").forEach((part, i) => {
        if (i > 0) units.push({ height: 0, pageBreak: true });
        lines(flat(part), times, size, { highlight: item.highlight });
      });
      space(size / 2);
    } else {
      const head = row(item.header, helveticaBold, textHeight);
      // the header repeats on a new page when it is one piece of at most half a page; body rows are cut to fit under it
      const repeat = head.length === 1 && head[0]!.height <= textHeight / 2 ? head : undefined;
      for (const unit of head) unit.keep = true;
      units.push(...head);
      for (const cells of item.rows) units.push(...row(cells, helvetica, textHeight - (repeat?.[0]!.height ?? 0)).map((unit) => ({ ...unit, header: repeat })));
      space(size / 2);
    }
  }

  // the marks on one centred line whose box ends 4 pt above the text, at 9 pt unless together they are wider than the text
  const marks = doc.watermarks.map((mark) => flat(mark).replace(/\n/g, " "));
  const marksWidth = (markSize: number) => marks.reduce((sum, mark) => sum + measure(helveticaBold, mark, markSize), 0) + MARK_GAP * markSize * (marks.length - 1);
  const markSize = Math.min(MARK_SIZE, (MARK_SIZE * width) / Math.max(marksWidth(MARK_SIZE), 1));
  let page = file.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = 0;
  let fresh = true;
  const newPage = (first = false) => {
    if (!first) page = file.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    [y, fresh] = [PAGE_HEIGHT - margin, true];
    for (const [font, key] of keys) page.node.setFontDictionary(key, font.ref);
    let x = (PAGE_WIDTH - marksWidth(markSize)) / 2;
    for (const mark of marks) {
      write(page, mark, x, PAGE_HEIGHT - margin + 4 + LINE * markSize, helveticaBold, markSize, RED);
      x += measure(helveticaBold, mark, markSize) + MARK_GAP * markSize;
    }
  };
  const place = (unit: Unit) => {
    unit.draw?.(page, y);
    [y, fresh] = [y - unit.height, false];
  };
  newPage(true);
  units.forEach((unit, i) => {
    if (unit.pageBreak) return newPage();
    if (unit.space) {
      if (!fresh) y -= unit.height;
      return;
    }
    // the room this unit needs: itself and every unit it keeps with, unless together they are taller than a page
    let need = unit.height;
    for (let j = i; units[j]!.keep && j + 1 < units.length && !units[j + 1]!.pageBreak; j += 1) need += units[j + 1]!.height;
    if (need > textHeight) need = unit.height;
    if (!fresh && y - need < margin) {
      newPage();
      unit.header?.forEach(place);
    }
    place(unit);
  });

  file.setTitle(doc.title.replace(FORBIDDEN, ""));
  file.setProducer(NAME);
  file.setCreator(NAME);
  file.setCreationDate(createdAt);
  file.setModificationDate(createdAt);
  return { ok: true, bytes: await file.save(), pages: file.getPageCount() };
}
