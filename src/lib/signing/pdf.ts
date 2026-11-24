import { type Color, degrees, PDFArray, PDFDict, PDFDocument, type PDFFont, type PDFImage, PDFName, type PDFObject, type PDFPage, PDFStream, rgb, type Rotation, StandardFonts } from "@pdfme/pdf-lib";
import { PLACEHOLDERS } from "@/lib/automation/placeholders";
import { type Run, type TextBlockType, type WRITE_FIELD_KINDS, type WrittenDocument, winAnsi } from "./document";
import type { CjkFontReader } from "./cjk-font";
import { drawable, embedFaces, type Face, type Faces } from "./fonts";

export { winAnsi }; // in document.ts since Task 88 fix round 1 (the writer warns about characters the PDF cannot print)
import { FIELD_WORDS, fieldName, type FieldKind, type PrefillKey, tooNarrowToPrint } from "./fields";

// The signing PDFs (Task 84a), pure so the routes, the send action and the tests share them: checking an uploaded PDF before it is sent,
// turning typed text into a PDF, and building the signed copy (the original pages, flat, with a footer; a signature page; a certificate).
// Every PDF made here names the business as its producer and creator, never the tool that made it (I6), and holds no script, form or
// attached file (I8). The signed copy draws with Noto Sans, Noto Sans CJK and Great Vibes (Task ES-2a, src/lib/signing/fonts.ts), so every
// name and value prints as typed; a document typed or written in the app keeps the standard fonts (the writer warns about characters
// outside Windows-1252, winAnsi).

export const MAX_PDF_BYTES = 10 * 1024 * 1024; // [A]
export const MAX_PDF_PAGES = 100; // [A]
export const CERTIFICATE_EVENTS = 50; // [A]
const LOAD = { updateMetadata: false, throwOnInvalidObject: true } as const;

// ---------------------------------------------------------------- text the standard fonts can print

// ---------------------------------------------------------------- checking an upload

// Annotations the signed copy can do without: links (no action is kept), form fields (flattened into the page) and their pop-up notes.
// Anything else (a typed note, a stamp, a drawing, a highlight, an attached file) shows in a viewer but would not be in the signed copy,
// so such a PDF is refused (review I1); so are optional-content layers, which a viewer may hide and the copy may print.
const KEPT_ANNOTATIONS = new Set(["/Link", "/Widget", "/Popup"]);

function hasMarkup(doc: PDFDocument): boolean {
  if (doc.catalog.has(PDFName.of("OCProperties"))) return true;
  return doc.getPages().some((page) => {
    const annots = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    if (!annots) return false;
    for (let i = 0; i < annots.size(); i += 1) {
      const annot = annots.lookupMaybe(i, PDFDict);
      if (!annot || !KEPT_ANNOTATIONS.has(String(annot.get(PDFName.of("Subtype"))))) return true;
    }
    return false;
  });
}

// Script, actions and attached files (Task 92-2, C71; T88 review m6): the signer sees the original in the browser's own PDF viewer, so a PDF
// that would run something there is refused, wherever it keeps it. Every object is read, and each one's direct values (a reference is read
// as its own object): additional actions (AA), a script (JS, the JavaScript name tree), an attached file (the EmbeddedFiles name tree, a
// file spec's EF, an EmbeddedFile stream), or an action that runs, launches, submits, imports or opens another file. Opening at a page (a
// destination or a GoTo action), web links (URI) and links to a page stay.
// A name as a viewer reads it (fix round 1, I1): any character may be written #xx, in either case. pdf-lib decodes only upper-case hex, so
// "/#4aS" reaches us as the text "#4aS", which a viewer reads as /JS.
const nameOf = (value: PDFObject | undefined): string | undefined =>
  value instanceof PDFName ? value.decodeText().replace(/#([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))) : undefined;
const ACTIVE_KEYS = new Set(["AA", "JS", "JavaScript", "EmbeddedFiles", "EF"]);
const ACTIVE_ACTIONS = new Set(["JavaScript", "Launch", "SubmitForm", "ImportData", "GoToR", "GoToE", "RichMediaExecute"]);

function hasActiveContent(doc: PDFDocument): boolean {
  // only "open at a page" when it opens: a destination, or a GoTo action (its /S read through a reference too)
  const openKey = doc.catalog.keys().find((key) => nameOf(key) === "OpenAction");
  const open = openKey && doc.catalog.lookup(openKey);
  if (open instanceof PDFDict && nameOf(open.lookup(PDFName.of("S"))) !== "GoTo") return true;
  const active = (value: PDFObject | undefined): boolean => {
    if (value instanceof PDFArray) return value.asArray().some(active);
    const dict = value instanceof PDFStream ? value.dict : value instanceof PDFDict ? value : null;
    if (!dict) return false;
    if (dict.keys().some((key) => ACTIVE_KEYS.has(nameOf(key)!))) return true;
    const S = dict.keys().find((key) => nameOf(key) === "S");
    const type = dict.keys().find((key) => nameOf(key) === "Type");
    if ((S && ACTIVE_ACTIONS.has(nameOf(dict.lookup(S)) ?? "")) || (type && nameOf(dict.lookup(type)) === "EmbeddedFile")) return true;
    return dict.values().some(active);
  };
  return doc.context.enumerateIndirectObjects().some(([, object]) => active(object));
}

/**
 * A PDF that can be sent for signing: under 10 MB, 1 to 100 pages, readable, not encrypted, not an XFA form (I8). `active`: it holds a
 * script, an action or an attached file (C71); `markup`: notes, stamps, drawings or layers the signed copy would not keep. For both, the
 * sender prints it to PDF first.
 */
export async function checkPdf(bytes: Uint8Array): Promise<{ pages: number } | { error: "SG007"; markup?: true; active?: true }> {
  const refused = { error: "SG007" } as const;
  if (bytes.length > MAX_PDF_BYTES || new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") return refused;
  try {
    const doc = await PDFDocument.load(bytes, LOAD);
    const pages = doc.getPageCount();
    // read from the catalog: getForm() would quietly drop an XFA form instead of saying it is there
    const xfa = doc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict)?.has(PDFName.of("XFA")) ?? false;
    if (doc.isEncrypted || pages < 1 || pages > MAX_PDF_PAGES || xfa) return refused;
    if (hasActiveContent(doc)) return { error: "SG007", active: true };
    if (hasMarkup(doc)) return { error: "SG007", markup: true };
    return { pages };
  } catch {
    return refused; // unreadable, or encrypted (the loader refuses those)
  }
}

// ---------------------------------------------------------------- writing

const LETTER: [number, number] = [612, 792];
const MARGIN = 72;
const WIDTH = LETTER[0] - 2 * MARGIN;

function setMetadata(doc: PDFDocument, title: string, business: string) {
  doc.setTitle(winAnsi(title));
  doc.setProducer(winAnsi(business));
  doc.setCreator(winAnsi(business));
  doc.setKeywords([]);
  doc.setSubject("");
}

// What text is written with: a standard font (its text through winAnsi) or a Unicode face (Task ES-2a).
type Pen = {
  clean: (text: string) => string;
  widthOfTextAtSize: (text: string, size: number) => number;
  draw: (page: PDFPage, text: string, o: { x: number; y: number; size: number; color?: Color; rotate?: Rotation }) => void;
};
const standardPen = (font: PDFFont): Pen => ({
  clean: winAnsi,
  widthOfTextAtSize: (text, size) => font.widthOfTextAtSize(text, size),
  draw: (page, text, o) => page.drawText(text, { ...o, font }),
});
export const facePen = (face: Face): Pen => ({
  clean: drawable,
  widthOfTextAtSize: (text, size) => face.widthOfTextAtSize(text, size),
  draw: (page, text, o) => face.draw(page, text, o),
});

// The lines `text` takes at this size and width: words wrapped, a word longer than the width cut by character (by code point, Task ES-2a:
// never inside a surrogate pair). Already cleaned for the pen.
function wrap(text: string, font: Pen, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = "";
    for (const word of font.clean(paragraph).split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      let rest = [...word];
      while (rest.length > 1 && font.widthOfTextAtSize(rest.join(""), size) > width) {
        let cut = rest.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut).join(""), size) > width) cut -= 1;
        lines.push(rest.slice(0, cut).join(""));
        rest = rest.slice(cut);
      }
      line = rest.join("");
    }
    lines.push(line);
  }
  return lines;
}

// Writes lines down pages, starting on `page` at `y`, adding pages as they fill; refuses past MAX_PDF_PAGES. Returns where it ended.
function writeLines(doc: PDFDocument, start: { page: PDFPage; y: number }, lines: string[], font: Pen, size: number) {
  let { page, y } = start;
  const step = size * 1.4;
  for (const line of lines) {
    if (y < MARGIN) {
      if (doc.getPageCount() >= MAX_PDF_PAGES * 2 + 2) throw new RangeError("SG007");
      page = doc.addPage(LETTER);
      y = LETTER[1] - MARGIN;
    }
    if (line) font.draw(page, line, { x: MARGIN, y, size, color: rgb(0, 0, 0) });
    y -= step;
  }
  return { page, y };
}

/** A typed document as a PDF: the title, who it is from, and the body wrapped onto Letter pages. Over 100 pages throws RangeError("SG007"). */
export async function textToPdf(title: string, body: string, business: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const regular = standardPen(await doc.embedFont(StandardFonts.Helvetica));
  const bold = standardPen(await doc.embedFont(StandardFonts.HelveticaBold));
  const first = doc.addPage(LETTER);
  let at = writeLines(doc, { page: first, y: LETTER[1] - MARGIN }, wrap(business, regular, 10, WIDTH), regular, 10);
  at = writeLines(doc, { page: at.page, y: at.y - 6 }, wrap(title, bold, 16, WIDTH), bold, 16);
  writeLines(doc, { page: at.page, y: at.y - 8 }, wrap(body, regular, 11, WIDTH), regular, 11);
  if (doc.getPageCount() > MAX_PDF_PAGES) throw new RangeError("SG007");
  setMetadata(doc, title, business);
  return doc.save();
}

// ---------------------------------------------------------------- a document written in the app (Task 88)

// The space a value from the record takes on its line, in points [A]; a longer value shrinks to fit its box when it is filled in, and the
// certificate keeps it whole.
const MERGE_WIDTH: Record<PrefillKey, number> = {
  "contact.first_name": 96,
  "contact.last_name": 108,
  "contact.email": 180,
  "opportunity.name": 156,
  "opportunity.value": 84,
  "business.name": 156,
  "business.address": 240,
  "business.phone": 108,
};
// a signing box: width and height in points [A]
const BOX: Record<(typeof WRITE_FIELD_KINDS)[number], [number, number]> = { signature: [216, 42], initials: [72, 30], date_signed: [144, 20], text: [216, 20] };
const STYLE: Record<TextBlockType, { size: number; before: number; after: number; indent: number }> = {
  heading: { size: 18, before: 14, after: 6, indent: 0 },
  subheading: { size: 14, before: 10, after: 4, indent: 0 },
  paragraph: { size: 11, before: 0, after: 8, indent: 0 },
  bullets: { size: 11, before: 0, after: 8, indent: 22 },
  numbers: { size: 11, before: 0, after: 8, indent: 22 },
};
const LOGO_MAX: [number, number] = [216, 54]; // [A] points

type Fonts = { regular: PDFFont; bold: PDFFont; italic: PDFFont; boldItalic: PDFFont };
type Piece = { word: string; font: PDFFont; width: number } | { merge: PrefillKey; width: number } | { gap: string; width: number };

// A line's runs as unbreakable units (the pieces between spaces, so "**bo**ld" or a value and its comma stay together), each with the
// width of the space before it.
function units(runs: Run[], fonts: Fonts, size: number): { space: number; gap: string; pieces: Piece[] }[] {
  const out: { space: number; gap: string; pieces: Piece[] }[] = [];
  let space = 0;
  let gap = "";
  let current: Piece[] | null = null;
  const push = (piece: Piece) => {
    if (!current) out.push({ space, gap, pieces: (current = []) });
    current.push(piece);
  };
  for (const r of runs) {
    if ("merge" in r) {
      push({ merge: r.merge, width: MERGE_WIDTH[r.merge] });
      continue;
    }
    const font = r.bold && r.italic ? fonts.boldItalic : r.bold ? fonts.bold : r.italic ? fonts.italic : fonts.regular;
    for (const part of winAnsi(r.text).split(/( +)/)) {
      if (part === "") continue;
      if (part.startsWith(" ")) {
        current = null;
        space = font.widthOfTextAtSize(part, size);
        gap = part; // drawn as typed (fix round 1, Minor 9): two spaces take the width of two
      } else push({ word: part, font, width: font.widthOfTextAtSize(part, size) });
    }
  }
  return out;
}

// The units laid out in lines no wider than `width`: greedy; a unit too wide for a line of its own is cut by character.
function layout(list: { space: number; gap: string; pieces: Piece[] }[], width: number, size: number): Piece[][] {
  const lines: Piece[][] = [];
  let line: Piece[] = [];
  let used = 0;
  const flush = () => {
    lines.push(line);
    line = [];
    used = 0;
  };
  for (const unit of list) {
    const total = unit.pieces.reduce((sum, p) => sum + p.width, 0);
    if (line.length > 0 && used + unit.space + total > width) flush();
    if (line.length > 0) {
      used += unit.space;
      line.push({ gap: unit.gap, width: unit.space });
    }
    for (const piece of unit.pieces) {
      if (!("word" in piece) || used + piece.width <= width) {
        if (used + piece.width > width && line.length > 0) flush();
        line.push(piece);
        used += piece.width;
        continue;
      }
      let rest = piece.word;
      while (rest) {
        let cut = rest.length;
        while (cut > 1 && piece.font.widthOfTextAtSize(rest.slice(0, cut), size) > width - used) cut -= 1;
        if (piece.font.widthOfTextAtSize(rest.slice(0, cut), size) > width - used && line.length > 0) {
          flush();
          continue;
        }
        const word = rest.slice(0, cut);
        line.push({ word, font: piece.font, width: piece.font.widthOfTextAtSize(word, size) });
        used += line.at(-1)!.width;
        rest = rest.slice(cut);
        if (rest) flush();
      }
    }
  }
  if (line.length > 0 || lines.length === 0) lines.push(line);
  return lines;
}

/** A field made from a written document: as fieldSchema's input. */
export type ComposedField = {
  signer_position: number;
  kind: FieldKind;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  required: boolean;
  label: string | null;
  prefill: PrefillKey | null;
};

/**
 * A written document as a Letter PDF (Task 88): the logo (a PNG, checked by the caller) at the top of page 1, then each block in order;
 * every signing box and value from the record becomes a field in its place (fractions of the page, top-left origin). `roles` names the
 * signers under their boxes. Over 100 pages throws RangeError("SG007").
 */
export async function composePdf(
  written: WrittenDocument,
  { title, business, roles, logo }: { title: string; business: string; roles: string[]; logo?: Uint8Array | null },
): Promise<{ bytes: Uint8Array; fields: ComposedField[]; pages: number }> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    italic: await doc.embedFont(StandardFonts.HelveticaOblique),
    boldItalic: await doc.embedFont(StandardFonts.HelveticaBoldOblique),
  };
  const fields: ComposedField[] = [];
  const top = LETTER[1] - MARGIN;
  let page = doc.addPage(LETTER);
  let y = top;
  const newPage = () => {
    if (doc.getPageCount() >= MAX_PDF_PAGES) throw new RangeError("SG007");
    page = doc.addPage(LETTER);
    y = top;
  };
  // room for `height` points below y, else a new page
  const room = (height: number) => {
    if (y - height < MARGIN && y < top) newPage();
  };
  const place = (f: Omit<ComposedField, "page" | "x" | "y" | "w" | "h">, left: number, upper: number, width: number, height: number) =>
    fields.push({ ...f, page: doc.getPageCount(), x: left / LETTER[0], y: (LETTER[1] - upper) / LETTER[1], w: width / LETTER[0], h: height / LETTER[1] });
  const grey = rgb(0.45, 0.45, 0.45);

  if (logo) {
    const image = await doc.embedPng(logo).catch(() => {
      throw new Error("LOGO"); // only a logo that cannot be read is blamed on the logo (fix round 1, Minor 8)
    });
    const scale = Math.min(LOGO_MAX[0] / image.width, LOGO_MAX[1] / image.height, 1);
    const height = image.height * scale;
    page.drawImage(image, { x: MARGIN, y: y - height, width: image.width * scale, height });
    y -= height + 18;
  }

  for (const b of written.blocks) {
    if (b.type === "page_break") {
      newPage();
      continue;
    }
    if (b.type === "field") {
      const [width, height] = BOX[b.kind];
      const caption = winAnsi(b.label?.trim() || (b.kind === "text" ? roles[b.signer - 1] ?? `Signer ${b.signer}` : `${FIELD_WORDS[b.kind]}: ${roles[b.signer - 1] ?? `Signer ${b.signer}`}`));
      room(12 + height + 14);
      y -= 12;
      place({ signer_position: b.signer, kind: b.kind, required: b.kind === "text" ? b.required : true, label: b.label?.trim() || null, prefill: null }, MARGIN, y, width, height);
      y -= height;
      page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + width, y }, thickness: 0.75, color: rgb(0.2, 0.2, 0.2) });
      page.drawText(caption, { x: MARGIN, y: y - 10, size: 8.5, font: fonts.regular, color: grey });
      y -= 14;
      continue;
    }
    const style = STYLE[b.type];
    const size = style.size;
    const step = size * (b.type === "heading" || b.type === "subheading" ? 1.25 : 1.4);
    const bold = b.type === "heading" || b.type === "subheading";
    if (y < top) y -= style.before;
    b.lines.forEach((runs, item) => {
      const styled = bold ? runs.map((r) => ("text" in r ? { ...r, bold: true } : r)) : runs;
      const laid = layout(units(styled, fonts, size), WIDTH - style.indent, size);
      laid.forEach((line, n) => {
        room(step);
        const baseline = y - size * 1.1;
        if (n === 0 && b.type === "bullets") page.drawText(winAnsi("•"), { x: MARGIN + 6, y: baseline, size, font: fonts.regular });
        if (n === 0 && b.type === "numbers") page.drawText(`${item + 1}.`, { x: MARGIN, y: baseline, size, font: fonts.regular });
        let x = MARGIN + style.indent;
        // words of one font are drawn as one string with their spaces, so the PDF's text reads (and copies) as written
        let run: { text: string; font: PDFFont; x: number } | null = null;
        const flush = () => {
          if (run?.text.trim()) page.drawText(run.text.trimEnd(), { x: run.x, y: baseline, size, font: run.font, color: rgb(0, 0, 0) });
          run = null;
        };
        for (const piece of line) {
          if ("merge" in piece) {
            flush();
            const label = PLACEHOLDERS[piece.merge]?.label ?? null;
            place({ signer_position: 1, kind: "text", required: true, label, prefill: piece.merge }, x, baseline + size, piece.width, size * 1.3);
            page.drawLine({ start: { x, y: baseline - 2 }, end: { x: x + piece.width, y: baseline - 2 }, thickness: 0.5, color: rgb(0.7, 0.7, 0.7) });
          } else if ("word" in piece) {
            if (run && run.font !== piece.font) flush();
            run ??= { text: "", font: piece.font, x };
            run.text += piece.word;
          } else if (run) run.text += piece.gap;
          x += piece.width;
        }
        flush();
        y -= step;
      });
      if (b.type === "bullets" || b.type === "numbers") y -= 3;
    });
    y -= style.after;
  }

  setMetadata(doc, title, business);
  return { bytes: await doc.save(), fields, pages: doc.getPageCount() };
}

// ---------------------------------------------------------------- the signed copy

export type CertificateEvent = { kind: string; at: string; ip: string | null; userAgent: string | null; email?: string | null };

/** One signer of the signed copy (Task 85a: every signer, in order), with their own consent, events and, when hosted, the host. */
export type StampSigner = {
  position: number;
  role: string;
  name: string;
  email: string;
  method: "typed" | "drawn";
  png?: Uint8Array;
  signedAt: Date;
  // whether the signer saw the document before signing: opened it, saw it on the signing page, or neither (I14, review I3)
  opened: "opened" | "shown" | null;
  consent: { version: number; sha256: string };
  events: CertificateEvent[];
  // signed in person on the business's device: the member who hosted it, in words (name or email)
  inPersonHost?: string;
  // Task 87: each hand-off of this place, oldest first (the signer handed it on, or the sender replaced them)
  handoffs?: Handoff[];
  // Task ES-2a (item 8): the identity check this signer passed before signing, and when (null or left out: the link alone)
  // portal: ES-2a fix round 1 (item 1); email: the address the code went to, demo: a demo code shown on screen (fix round 2, N2 and I1)
  identity?: { check: "access_code" | "email_code"; at: Date; portal?: boolean; email?: string | null; demo?: boolean } | null;
};

/** One hand-off of a signer's place (Task 87): when, from whom, to whom, by whom and why. */
export type Handoff = { at: Date; fromName: string; fromEmail: string; toName: string; toEmail: string; byName: string; reason: string };

/**
 * A field drawn into the pages (Task 85b): its box as a fraction of the page as displayed (after /Rotate, inside the CropBox), top-left
 * origin (I20), what it holds (a signature or initials: the signer's drawing when they drew, else the typed value) and when it was filled.
 */
export type StampField = {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  kind: FieldKind;
  value: string | null;
  signerPosition: number;
  filledAt: Date | null;
  label?: string | null;
  // filled in from the record when the request was sent (fix round 1, I3): the request's value, never the signer's own entry
  prefill?: string | null;
};

export type StampInput = {
  original: Uint8Array;
  title: string;
  business: string;
  timeZone: string;
  originalSha256: string;
  requestRef: string;
  signers: StampSigner[];
  // with fields, each signer signs in their boxes and the signature page is left out; with none, Task 85a's signature page
  fields?: StampField[];
  // Task ES-2a (item 7): the audit trail's fingerprint, the SHA-256 chain head of the request's events recorded before this signature (the
  // signing's own event continues the chain), and the Verify page's address for "How to check this record"
  audit?: { sha256: string; events: number };
  verifyUrl?: string;
  // Task ES-2a (item 10): the copy-only recipients, who get the signed copy by email once it is sealed
  copies?: { name: string | null; email: string }[];
};

const EVENT_WORDS: Record<string, string> = {
  sent: "Link sent",
  link_sent: "Link sent when their turn came",
  email_sent: "Email sent",
  email_blocked: "Email not sent",
  email_unknown: "Not known whether the email went",
  viewed: "Signing page opened",
  opened: "Document opened",
  consented: "Agreed to electronic records",
  in_person_started: "In-person signing started",
  fields_filled: "Fields filled in",
  signed: "Signed",
  reminded: "Reminder sent",
  paper_requested: "Asked for paper",
  declined: "Declined to sign",
  voided: "Request voided",
  expired: "Link expired",
  downloaded: "Signed copy downloaded",
  tamper_detected: "File check failed",
  handed_off: "Handed to someone else", // Task 87
  // Task F1-2d (m8): the request made where the applicant signs; ES-2a fix round 1 (item 1): or one staff emailed, signed there
  portal: "Signed through the applicant's own portal",
  deadline_changed: "Deadline changed", // Task ES-2a (item 10)
  // Task ES-2a (item 8)
  code_sent: "Code emailed",
  code_not_sent: "Code not emailed",
  identity_passed: "Identity check passed",
  identity_failed: "Wrong code typed",
  identity_locked: "Link locked after 5 wrong codes",
};

const utc = (at: Date) => `${at.toISOString().slice(0, 19).replace("T", " ")} UTC`;
const local = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "long", timeZone }).format(at);
const inPerson = (host: string) => `Signed in person on the business's device, hosted by ${host}`;
// Task ES-2a (item 8): how the signer showed who they are before the document opened
function identityLine(signer: StampSigner): string {
  if (signer.inPersonHost) return "Identity check: not asked, signed in person on the business's device with the host present";
  // ES-2a fix round 1 (item 1): signed in the portal (any portal event, a request staff emailed first and then signed there too), with the
  // emailed code the portal asks since; a copy signed there before then says it was not asked
  const portal = signer.events.some((e) => e.kind === "portal") || !!signer.identity?.portal;
  if (!signer.identity) return portal ? "Identity check: not asked, signed in the applicant's own portal" : "Identity check: none, the emailed link alone";
  const how = signer.identity.check === "access_code" ? "an access code the sender gave them"
    : signer.identity.demo ? "a demo code shown on screen (a demo client: no email goes out)"
    : `a code emailed to ${signer.identity.email || signer.email}`;
  return `Identity check: ${how}, passed ${utc(signer.identity.at)}${portal ? ", signed in the applicant's own portal" : ""}`;
}
const inOrder = (signers: StampSigner[]) => [...signers].sort((a, b) => a.position - b.position);

// A field's value as the certificate prints it: a ticked box in words, anything else whole.
const valueWords = (f: StampField) => (f.kind === "checkbox" ? "ticked" : f.value ?? "");

/** The certificate's lines, before wrapping: what was signed, then each signer in order with how they signed and their first 50 events. */
export function certificateLines(input: StampInput & { pages: number }): string[] {
  return [
    `Document: ${input.title}`,
    `Reference: ${input.requestRef}`,
    `Pages in the original: ${input.pages}`,
    `Original document SHA-256: ${input.originalSha256}`,
    `Sent by: ${input.business}`,
    // fix round 1 (I3): the values the business filled in from its records when it sent the request, in full (I2)
    ...(input.fields ?? [])
      .filter((f) => f.prefill && f.value)
      .sort((a, b) => a.page - b.page || a.y - b.y)
      .map((f) => `Filled in from the record when sent: ${fieldName(f)}${f.filledAt ? `, ${utc(f.filledAt)}` : ""}: ${valueWords(f)}`),
    // Task ES-2a (item 10): who gets a copy without signing
    ...(input.copies ?? []).map((c) => `Copy sent to: ${c.name ? `${c.name} <${c.email}>` : c.email} (does not sign)`),
    `Signers, in the order they signed: ${input.signers.length}`,
    ...inOrder(input.signers).flatMap((signer) => {
      const shown = signer.events.slice(0, CERTIFICATE_EVENTS);
      const more = signer.events.length - shown.length;
      return [
        "",
        `Signer ${signer.position} (${signer.role}): ${signer.name} <${signer.email}>`,
        ...(signer.handoffs ?? []).map((h) => `Handed from ${h.fromName} <${h.fromEmail}> to ${h.toName} <${h.toEmail}> by ${h.byName}: ${h.reason} (${utc(h.at)})`),
        identityLine(signer),
        `Agreement to electronic records: version ${signer.consent.version}, text SHA-256 ${signer.consent.sha256}`,
        // C425 (F1-2e): a request made in the portal (its first event) is signed on the page that shows the application's answers; the
        // certificate says only what the system knows (fix round 1, M2): shown, not read
        signer.events[0]?.kind === "portal"
          ? "Shown the application on the page before signing"
          : `Opened the document before signing: ${signer.opened === "opened" ? "Yes, opened it" : signer.opened === "shown" ? "Yes, shown on the signing page" : "No"}`,
        `Signature: ${signer.method === "typed" ? "typed name" : "drawn by hand"}, adopted by pressing "Sign and agree"`,
        `Signed at: ${utc(signer.signedAt)} (${local(signer.signedAt, input.timeZone)})`,
        ...signedFrom(signer.events).map((line) => `Signed ${line.charAt(0).toLowerCase()}${line.slice(1)}`),
        ...(signer.inPersonHost ? [inPerson(signer.inPersonHost)] : []),
        // what they filled in, when, and its whole value (the context of the signing: verify-first row 23; fix round 1, I2 and I3)
        ...(input.fields ?? [])
          .filter((f) => f.signerPosition === signer.position && f.filledAt && f.value && !f.prefill)
          .sort((a, b) => a.filledAt!.getTime() - b.filledAt!.getTime() || a.page - b.page)
          .map((f) => `Field filled: ${fieldName(f)}, ${utc(f.filledAt!)}: ${valueWords(f)}`),
        // fix round 1 (M2): a drawn signature goes in the signature boxes; the initials boxes get the initials of the typed name
        ...(signer.method === "drawn" && (input.fields ?? []).some((f) => f.signerPosition === signer.position && f.kind === "initials")
          ? ["Initials: typed from the signed name"]
          : []),
        `Events (UTC, then ${input.timeZone}):`,
        ...shown.map((e) => {
          const at = new Date(e.at);
          // fix round 1 (I2): an earlier person's event (before a hand-off) says whose it was
          const earlier = e.email && e.email.toLowerCase() !== signer.email.toLowerCase() ? ` | for ${e.email}` : "";
          return `${utc(at)} | ${local(at, input.timeZone)} | ${EVENT_WORDS[e.kind] ?? e.kind} | IP ${e.ip ?? "not recorded"} | ${(e.userAgent ?? "no browser recorded").slice(0, 120)}${earlier}`;
        }),
        ...(more > 0 ? [`and ${more} more, kept with the request`] : []),
      ];
    }),
    // Task ES-2a (item 7): the audit trail's fingerprint, and how anyone holding the file can check it
    ...(input.audit
      ? [
          "",
          `Audit trail fingerprint: ${input.audit.sha256}`,
          `(SHA-256 chained over the ${input.audit.events} ${input.audit.events === 1 ? "event" : "events"} recorded for this request before the last signature, in order; each event the request records stores the one before it, and the last signature's own event continues the chain)`,
        ]
      : []),
    ...(input.verifyUrl
      ? [
          "",
          "How to check this record",
          `This file is sealed with a digital signature, so a PDF reader's signature panel shows whether anything in it changed after it was signed. To check that it is the file that was signed, open ${input.verifyUrl} and drop the file on the page: your browser works out the file's SHA-256 fingerprint and sends only that, never the file, and the page says whether it matches a document signed through ${input.business}. The same fingerprint is in the email everyone got when the document was signed. A copy that was changed in any way, even by one character, does not match.`,
        ]
      : []),
  ];
}

// Where the signing came from, as its signed event recorded it (the caller adds that event: it is written with the same time).
function signedFrom(events: CertificateEvent[]): string[] {
  const signed = events.findLast((e) => e.kind === "signed");
  return signed ? [`From IP ${signed.ip ?? "not recorded"}, ${(signed.userAgent ?? "no browser recorded").slice(0, 120)}`] : [];
}

/** The signed copy: a new document with the original's pages (form flattened; scripts, forms, links and attachments left behind, I8).
 *  `readCjk` reads the CJK font when a character needs it (C606: readCjkFont, from ./cjk-font, which only the stamping modules import). */
export async function stampSigned(input: StampInput, readCjk: CjkFontReader): Promise<Uint8Array> {
  const source = await PDFDocument.load(input.original, LOAD);
  source.getForm().flatten(); // the filled-in values become page content before the pages are copied
  // Nothing the pages point at past their content is copied (review I2): copyPages takes every object a page reaches, so links, page
  // actions and attachments are cut from the source first, and no script or file sits in the signed copy, even unreachable.
  for (const page of source.getPages()) {
    page.node.delete(PDFName.of("Annots"));
    page.node.delete(PDFName.of("AA"));
  }
  const doc = await PDFDocument.create({ updateMetadata: false });
  const footer = `Signed electronically · Ref ${input.requestRef}`;
  const certificate = certificateLines({ ...input, pages: source.getPageCount() });
  // Task ES-2a (item 3): every character the copy draws, each font embedded as a subset of them
  const faces = await embedFaces(doc, [footer, certificate, input, signatureWords(input)], readCjk);
  const regular = facePen(faces.regular);
  const bold = facePen(faces.bold);

  // ponytail: links on the original pages are dropped with the scripts (markup is refused at send); keep plain URI links if clients ask.
  const pages = await doc.copyPages(source, source.getPageIndices());
  for (const page of pages) {
    doc.addPage(page);
    regular.draw(page, footer, { x: 24, y: 12, size: 8, color: rgb(0.2, 0.2, 0.2) });
  }

  const fields = input.fields ?? [];
  if (fields.length > 0) {
    // Task 85b: every filled field in its box, in the page's own space (rotation and CropBox)
    const drawings = new Map<number, PDFImage>();
    for (const signer of input.signers) if (signer.method === "drawn" && signer.png) drawings.set(signer.position, await doc.embedPng(signer.png));
    for (const field of fields) {
      const page = pages[field.page - 1];
      // fix round 1 (M8): a field never silently left out of the signed copy
      if (!page) throw new Error("FIELD_PAGE");
      drawField(page, field, faces, drawings.get(field.signerPosition));
    }
  } else {
    await signaturePages(doc, input, faces);
  }

  // the certificate
  const at = writeLines(doc, { page: doc.addPage(LETTER), y: LETTER[1] - MARGIN }, ["Signing certificate"], bold, 16);
  writeLines(doc, { page: at.page, y: at.y - 6 }, certificate.flatMap((line) => wrap(line, regular, 8, WIDTH)), regular, 8);

  setMetadata(doc, input.title, input.business);
  return doc.save();
}

// The signature pages (Task 85a; with no fields): every signer in order, with their drawing or their typed name; a new page when the next one
// would not fit.
// The words of the signature pages for one signer (also counted for the fonts' subsets).
const signerWords = (signer: StampSigner, timeZone: string) => [
  `${signer.name} (${signer.email})`,
  `Signed ${local(signer.signedAt, timeZone)} (${utc(signer.signedAt)})`,
  ...signedFrom(signer.events),
  ...(signer.inPersonHost ? [inPerson(signer.inPersonHost)] : []),
];
const signatureWords = (input: StampInput) => [`${input.title}, from ${input.business}`, ...input.signers.flatMap((s) => [`Signer ${s.position}, ${s.role}`, ...signerWords(s, input.timeZone)])];

async function signaturePages(doc: PDFDocument, input: StampInput, faces: Faces) {
  const [regular, bold] = [facePen(faces.regular), facePen(faces.bold)];
  let at = writeLines(doc, { page: doc.addPage(LETTER), y: LETTER[1] - MARGIN }, [input.signers.length === 1 ? "Signature" : "Signatures"], bold, 16);
  at = writeLines(doc, { page: at.page, y: at.y - 6 }, wrap(`${input.title}, from ${input.business}`, regular, 11, WIDTH), regular, 11);
  let { page, y } = at;
  y -= 12;
  for (const signer of inOrder(input.signers)) {
    if (y < MARGIN + 200) {
      page = doc.addPage(LETTER);
      y = LETTER[1] - MARGIN;
    }
    if (input.signers.length > 1) {
      bold.draw(page, `Signer ${signer.position}, ${signer.role}`, { x: MARGIN, y: y - 11, size: 11 });
      y -= 17;
    }
    y -= 12;
    if (signer.method === "drawn" && signer.png) {
      const image = await doc.embedPng(signer.png);
      const scale = Math.min(300 / image.width, 100 / image.height, 1);
      y -= image.height * scale;
      page.drawImage(image, { x: MARGIN, y, width: image.width * scale, height: image.height * scale });
    } else {
      // Task ES-2a: the typed name in the script face, made smaller (down to 12 pt) until it fits the 300-point line
      let size = 28;
      while (size > 12 && faces.script.widthOfTextAtSize(signer.name, size) > 300) size -= 1;
      y -= 28;
      faces.script.draw(page, signer.name, { x: MARGIN, y, size });
    }
    page.drawLine({ start: { x: MARGIN, y: y - 6 }, end: { x: MARGIN + 300, y: y - 6 }, thickness: 0.5 });
    at = writeLines(
      doc,
      { page, y: y - 24 },
      signerWords(signer, input.timeZone).flatMap((line) => wrap(line, regular, 11, WIDTH)),
      regular,
      11,
    );
    page = at.page;
    y = at.y - 18;
  }
  writeLines(doc, { page, y }, [`Reference ${input.requestRef}`], regular, 11);
}

// ---------------------------------------------------------------- fields on the pages (Task 85b)

type PageBox = { x: number; y: number; width: number; height: number; rotation: number };

/**
 * A point given as fractions of the page as displayed (u across, v down, from the top-left corner, after /Rotate and inside the CropBox),
 * in the page's own space (I20). The editor and the signer page draw pages as pdf.js displays them, so a box placed there lands here.
 */
export function pagePoint(page: PageBox, u: number, v: number): [number, number] {
  const { x, y, width: w, height: h } = page;
  switch (((page.rotation % 360) + 360) % 360) {
    case 90:
      return [x + v * w, y + u * h];
    case 180:
      return [x + (1 - u) * w, y + v * h];
    case 270:
      return [x + (1 - v) * w, y + (1 - u) * h];
    default:
      return [x + u * w, y + (1 - v) * h];
  }
}

// The page as pdf.js displays it (fix round 1, M5): the CropBox, corners in order, cut to the MediaBox.
function shownBox(page: PDFPage): { x: number; y: number; width: number; height: number } {
  const ordered = (r: { x: number; y: number; width: number; height: number }) => ({
    x0: Math.min(r.x, r.x + r.width), x1: Math.max(r.x, r.x + r.width), y0: Math.min(r.y, r.y + r.height), y1: Math.max(r.y, r.y + r.height),
  });
  const crop = ordered(page.getCropBox());
  const media = ordered(page.getMediaBox());
  const x0 = Math.max(crop.x0, media.x0);
  const y0 = Math.max(crop.y0, media.y0);
  const x1 = Math.min(crop.x1, media.x1);
  const y1 = Math.min(crop.y1, media.y1);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : { x: media.x0, y: media.y0, width: media.x1 - media.x0, height: media.y1 - media.y0 };
}

// The page as displayed, in points (after /Rotate, inside the CropBox).
function displayed(page: PDFPage): { across: number; down: number } {
  const crop = shownBox(page);
  return page.getRotation().angle % 180 === 0 ? { across: crop.width, down: crop.height } : { across: crop.height, down: crop.width };
}

/** Each page's displayed size in points (Task ES-2a: the fit check measures a field's box with them). */
export async function pageSizes(original: Uint8Array): Promise<{ across: number; down: number }[]> {
  return (await PDFDocument.load(original, LOAD)).getPages().map(displayed);
}

// ---------------------------------------------------------------- text fitting (Task ES-2a, item 4)

/** The smallest size a value is printed at [A]: a value that fits its box only below it is refused when the signer signs. */
export const MIN_FIT_SIZE = 6;
const CUT_SIZE = 4; // what does not fit even at the smallest size prints cut at this size, ending in "…"
const NAMED: readonly FieldKind[] = ["name", "initials", "signature"];
const LEADING = 1.15;
// a text field, a dropdown's choice and a radio group's choice wrap onto lines; every other kind keeps one line
const wraps = (kind: FieldKind) => kind === "text" || kind === "dropdown" || kind === "radio";
const padOf = (width: number, height: number) => Math.min(2, width / 10, height / 10);

/**
 * How a value prints in a box `width` by `height` points: the largest size from min(0.75 x height, 24) down to MIN_FIT_SIZE at which it
 * fits, wrapped onto lines where the kind allows, else null. ES-2a fix round 1 (item 6, review R2): a box under 8 points tall (sent before
 * the editor and the send refused one) goes down to 0.75 x its height instead, so its request is never stuck.
 */
// `floor`: the smallest size tried (MIN_FIT_SIZE; a name, initials or a typed signature prints down to CUT_SIZE, fix round 2, I2).
export function fitValue(pen: Pen, kind: FieldKind, value: string, width: number, height: number, floor = MIN_FIT_SIZE): { size: number; lines: string[] } | null {
  const pad = padOf(width, height);
  const inner = width - 2 * pad;
  const smallest = Math.min(floor, height * 0.75);
  for (let size = Math.min(height * 0.75, 24); size >= smallest - 1e-9; size -= 0.5) {
    const lines = wraps(kind) ? wrap(value, pen, size, inner) : [pen.clean(value)];
    const wide = lines.some((line) => pen.widthOfTextAtSize(line, size) > inner);
    if (!wide && (lines.length === 1 || lines.length * size * LEADING <= height - 2 * pad)) return { size, lines };
  }
  return null;
}

/** An entry to check: a field's kind, its box as fractions of its page, and the value it would print. */
export type FitEntry = { kind: FieldKind; w: number; h: number; value: string };

/** Whether each entry fits its box at MIN_FIT_SIZE or more, measured with the faces the copy draws with (a page's displayed size). */
export function fits(faces: Faces, page: { across: number; down: number }, entry: FitEntry): boolean {
  // ES-2a fix round 1b: a box too narrow for one character (sent before the editor and the send refused one) refuses nothing, so its
  // request is never stuck; its value prints cut, as a prefill's does, and the certificate holds it whole
  if (tooNarrowToPrint(entry.kind, entry.w * page.across)) return true;
  const face = entry.kind === "signature" || entry.kind === "initials" ? faces.script : faces.regular;
  return fitValue(facePen(face), entry.kind, entry.value, entry.w * page.across, entry.h * page.down) !== null;
}

// One field in its box: a checkbox's mark, a drawn signature as the signer's image, anything else (initials too, fix round 1 M2) as text
// fitted to the box (Task ES-2a: wrapped and made smaller down to 6 pt). It is turned with the page, so it reads upright as displayed, and
// starts from the box's displayed top-left corner. A value that does not fit even at 6 pt (only one the signer did not type: the signer
// page refuses theirs) prints on one line at 4 pt, cut and ending in "…"; the certificate holds it whole (fix round 1, I2).
function drawField(page: PDFPage, field: StampField, faces: Faces, drawing?: PDFImage) {
  if (!field.value) return;
  const crop = shownBox(page);
  const angle = (((page.getRotation().angle % 360) + 360) % 360);
  const box: PageBox = { ...crop, rotation: angle };
  const { across, down } = displayed(page);
  const width = field.w * across;
  const height = field.h * down;
  const rotate = degrees(angle);
  const pad = padOf(width, height);
  // a point `dx` points right of and `dy` points above the box's displayed bottom-left corner
  const from = (dx: number, dy: number) => pagePoint(box, field.x + dx / across, field.y + field.h - dy / down);

  if (field.kind === "signature" && drawing) {
    const scale = Math.min((width - 2 * pad) / drawing.width, (height - 2 * pad) / drawing.height);
    const [x, y] = from(pad, pad);
    page.drawImage(drawing, { x, y, width: drawing.width * scale, height: drawing.height * scale, rotate });
    return;
  }
  const pen = facePen(field.kind === "signature" || field.kind === "initials" ? faces.script : faces.regular);
  const value = field.kind === "checkbox" ? "X" : field.value;
  // fix round 2 (I2): the signer's own name (name, initials, a typed signature) never refused, so it goes smaller first, then is cut
  let fitted = fitValue(pen, field.kind, value, width, height, NAMED.includes(field.kind) ? CUT_SIZE : MIN_FIT_SIZE);
  if (!fitted) {
    let shown = [...pen.clean(value)];
    while (shown.length > 1 && pen.widthOfTextAtSize(`${shown.join("")}…`, CUT_SIZE) > width - 2 * pad) shown = shown.slice(0, -1);
    fitted = { size: CUT_SIZE, lines: [`${shown.join("")}…`] };
  }
  const { size, lines } = fitted;
  const step = size * LEADING;
  // the lines as one block, centred in the box's height
  const top = height - Math.max(pad, (height - (size + (lines.length - 1) * step)) / 2);
  lines.forEach((line, i) => {
    const dx = field.kind === "checkbox" ? Math.max(pad, (width - pen.widthOfTextAtSize(line, size)) / 2) : pad;
    const [x, y] = from(dx, top - size * 0.8 - i * step);
    pen.draw(page, line, { x, y, size, rotate, color: rgb(0, 0, 0) });
  });
}

// ---------------------------------------------------------------- a drawn signature

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A drawn signature the page may send: a PNG (by its first bytes, then its IHDR) of at most 1200 x 400 pixels. */
export function checkPng(bytes: Uint8Array): boolean {
  if (bytes.length < 24 || !PNG_MAGIC.every((b, i) => bytes[i] === b)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ihdr = String.fromCharCode(...bytes.subarray(12, 16));
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return ihdr === "IHDR" && width >= 1 && height >= 1 && width <= 1200 && height <= 400;
}
