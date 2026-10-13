import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFFont, type PDFPage, rgb, StandardFonts } from "@pdfme/pdf-lib";

// The signing PDFs (Task 84a), pure so the routes, the send action and the tests share them: checking an uploaded PDF before it is sent,
// turning typed text into a PDF, and building the signed copy (the original pages, flat, with a footer; a signature page; a certificate).
// Every PDF made here names the business as its producer and creator, never the tool that made it (I6), and holds no script, form or
// attached file (I8). Only the standard fonts are used.
// ponytail: winAnsi() prints "?" for characters outside Windows-1252 (the events keep the exact text); embed a Unicode font with fontkit when a client needs it.

export const MAX_PDF_BYTES = 10 * 1024 * 1024; // [A]
export const MAX_PDF_PAGES = 100; // [A]
export const CERTIFICATE_EVENTS = 50; // [A]
const LOAD = { updateMetadata: false, throwOnInvalidObject: true } as const;

// ---------------------------------------------------------------- text the standard fonts can print

// Windows-1252's characters between 0x80 and 0x9F.
const WIN_ANSI_EXTRA = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");
// Spaces of other widths (Intl puts U+202F before "PM") print as a plain space.
const SPACES = /[ -   　]/g;

/** The text with every character the standard fonts cannot encode replaced by "?" (I7); line breaks and controls too. */
export function winAnsi(text: string): string {
  return Array.from(text.replace(SPACES, " "), (c) => {
    const n = c.codePointAt(0)!;
    return (n >= 0x20 && n <= 0x7e) || (n >= 0xa0 && n <= 0xff) || WIN_ANSI_EXTRA.has(c) ? c : "?";
  }).join("");
}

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

/**
 * A PDF that can be sent for signing: under 10 MB, 1 to 100 pages, readable, not encrypted, not an XFA form (I8). `markup`: it carries notes,
 * stamps, drawings or layers the signed copy would not keep (the sender prints it to PDF first).
 */
export async function checkPdf(bytes: Uint8Array): Promise<{ pages: number } | { error: "SG007"; markup?: true }> {
  const refused = { error: "SG007" } as const;
  if (bytes.length > MAX_PDF_BYTES || new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") return refused;
  try {
    const doc = await PDFDocument.load(bytes, LOAD);
    const pages = doc.getPageCount();
    // read from the catalog: getForm() would quietly drop an XFA form instead of saying it is there
    const xfa = doc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict)?.has(PDFName.of("XFA")) ?? false;
    if (doc.isEncrypted || pages < 1 || pages > MAX_PDF_PAGES || xfa) return refused;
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

// The lines `text` takes at this size and width: words wrapped, a word longer than the width cut by character. Already winAnsi'd.
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = "";
    for (const word of winAnsi(paragraph).split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      let rest = word;
      while (font.widthOfTextAtSize(rest, size) > width) {
        let cut = rest.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > width) cut -= 1;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    }
    lines.push(line);
  }
  return lines;
}

// Writes lines down pages, starting on `page` at `y`, adding pages as they fill; refuses past MAX_PDF_PAGES. Returns where it ended.
function writeLines(doc: PDFDocument, start: { page: PDFPage; y: number }, lines: string[], font: PDFFont, size: number) {
  let { page, y } = start;
  const step = size * 1.4;
  for (const line of lines) {
    if (y < MARGIN) {
      if (doc.getPageCount() >= MAX_PDF_PAGES * 2 + 2) throw new RangeError("SG007");
      page = doc.addPage(LETTER);
      y = LETTER[1] - MARGIN;
    }
    if (line) page.drawText(line, { x: MARGIN, y, size, font, color: rgb(0, 0, 0) });
    y -= step;
  }
  return { page, y };
}

/** A typed document as a PDF: the title, who it is from, and the body wrapped onto Letter pages. Over 100 pages throws RangeError("SG007"). */
export async function textToPdf(title: string, body: string, business: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const first = doc.addPage(LETTER);
  let at = writeLines(doc, { page: first, y: LETTER[1] - MARGIN }, wrap(business, regular, 10, WIDTH), regular, 10);
  at = writeLines(doc, { page: at.page, y: at.y - 6 }, wrap(title, bold, 16, WIDTH), bold, 16);
  writeLines(doc, { page: at.page, y: at.y - 8 }, wrap(body, regular, 11, WIDTH), regular, 11);
  if (doc.getPageCount() > MAX_PDF_PAGES) throw new RangeError("SG007");
  setMetadata(doc, title, business);
  return doc.save();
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
};

export type StampInput = {
  original: Uint8Array;
  title: string;
  business: string;
  timeZone: string;
  originalSha256: string;
  requestRef: string;
  signers: StampSigner[];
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
};

const utc = (at: Date) => `${at.toISOString().slice(0, 19).replace("T", " ")} UTC`;
const local = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "long", timeZone }).format(at);
const inPerson = (host: string) => `Signed in person on the business's device, hosted by ${host}`;
const inOrder = (signers: StampSigner[]) => [...signers].sort((a, b) => a.position - b.position);

/** The certificate's lines, before wrapping: what was signed, then each signer in order with how they signed and their first 50 events. */
export function certificateLines(input: StampInput & { pages: number }): string[] {
  return [
    `Document: ${input.title}`,
    `Reference: ${input.requestRef}`,
    `Pages in the original: ${input.pages}`,
    `Original document SHA-256: ${input.originalSha256}`,
    `Sent by: ${input.business}`,
    `Signers, in the order they signed: ${input.signers.length}`,
    ...inOrder(input.signers).flatMap((signer) => {
      const shown = signer.events.slice(0, CERTIFICATE_EVENTS);
      const more = signer.events.length - shown.length;
      return [
        "",
        `Signer ${signer.position} (${signer.role}): ${signer.name} <${signer.email}>`,
        `Agreement to electronic records: version ${signer.consent.version}, text SHA-256 ${signer.consent.sha256}`,
        `Opened the document before signing: ${signer.opened === "opened" ? "Yes, opened it" : signer.opened === "shown" ? "Yes, shown on the signing page" : "No"}`,
        `Signature: ${signer.method === "typed" ? "typed name" : "drawn by hand"}, adopted by pressing "Sign and agree"`,
        `Signed at: ${utc(signer.signedAt)} (${local(signer.signedAt, input.timeZone)})`,
        ...signedFrom(signer.events).map((line) => `Signed ${line.charAt(0).toLowerCase()}${line.slice(1)}`),
        ...(signer.inPersonHost ? [inPerson(signer.inPersonHost)] : []),
        `Events (UTC, then ${input.timeZone}):`,
        ...shown.map((e) => {
          const at = new Date(e.at);
          return `${utc(at)} | ${local(at, input.timeZone)} | ${EVENT_WORDS[e.kind] ?? e.kind} | IP ${e.ip ?? "not recorded"} | ${(e.userAgent ?? "no browser recorded").slice(0, 120)}`;
        }),
        ...(more > 0 ? [`and ${more} more, kept with the request`] : []),
      ];
    }),
  ];
}

// Where the signing came from, as its signed event recorded it (the caller adds that event: it is written with the same time).
function signedFrom(events: CertificateEvent[]): string[] {
  const signed = events.findLast((e) => e.kind === "signed");
  return signed ? [`From IP ${signed.ip ?? "not recorded"}, ${(signed.userAgent ?? "no browser recorded").slice(0, 120)}`] : [];
}

/** The signed copy: a new document with the original's pages (form flattened; scripts, forms, links and attachments left behind, I8). */
export async function stampSigned(input: StampInput): Promise<Uint8Array> {
  const source = await PDFDocument.load(input.original, LOAD);
  source.getForm().flatten(); // the filled-in values become page content before the pages are copied
  // Nothing the pages point at past their content is copied (review I2): copyPages takes every object a page reaches, so links, page
  // actions and attachments are cut from the source first, and no script or file sits in the signed copy, even unreachable.
  for (const page of source.getPages()) {
    page.node.delete(PDFName.of("Annots"));
    page.node.delete(PDFName.of("AA"));
  }
  const doc = await PDFDocument.create({ updateMetadata: false });
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const script = await doc.embedFont(StandardFonts.TimesRomanItalic);
  const footer = winAnsi(`Signed electronically · Ref ${input.requestRef}`);

  // ponytail: links on the original pages are dropped with the scripts (markup is refused at send); keep plain URI links if clients ask.
  for (const page of await doc.copyPages(source, source.getPageIndices())) {
    doc.addPage(page);
    page.drawText(footer, { x: 24, y: 12, size: 8, font: regular, color: rgb(0.2, 0.2, 0.2) });
  }

  // the signature pages: every signer in order, with their drawing or their typed name; a new page when the next one would not fit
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
      page.drawText(winAnsi(`Signer ${signer.position}, ${signer.role}`), { x: MARGIN, y: y - 11, size: 11, font: bold });
      y -= 17;
    }
    y -= 12;
    if (signer.method === "drawn" && signer.png) {
      const image = await doc.embedPng(signer.png);
      const scale = Math.min(300 / image.width, 100 / image.height, 1);
      y -= image.height * scale;
      page.drawImage(image, { x: MARGIN, y, width: image.width * scale, height: image.height * scale });
    } else {
      y -= 28;
      page.drawText(winAnsi(signer.name), { x: MARGIN, y, size: 28, font: script });
    }
    page.drawLine({ start: { x: MARGIN, y: y - 6 }, end: { x: MARGIN + 300, y: y - 6 }, thickness: 0.5 });
    at = writeLines(
      doc,
      { page, y: y - 24 },
      [
        ...wrap(`${signer.name} (${signer.email})`, regular, 11, WIDTH),
        `Signed ${local(signer.signedAt, input.timeZone)} (${utc(signer.signedAt)})`,
        ...signedFrom(signer.events),
        ...(signer.inPersonHost ? wrap(inPerson(signer.inPersonHost), regular, 11, WIDTH) : []),
      ].map(winAnsi),
      regular,
      11,
    );
    page = at.page;
    y = at.y - 18;
  }
  writeLines(doc, { page, y }, [`Reference ${input.requestRef}`], regular, 11);

  // the certificate
  const certificate = doc.addPage(LETTER);
  at = writeLines(doc, { page: certificate, y: LETTER[1] - MARGIN }, ["Signing certificate"], bold, 16);
  const lines = certificateLines({ ...input, pages: source.getPageCount() }).flatMap((line) => wrap(line, regular, 8, WIDTH));
  writeLines(doc, { page: at.page, y: at.y - 6 }, lines, regular, 8);

  setMetadata(doc, input.title, input.business);
  return doc.save();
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
