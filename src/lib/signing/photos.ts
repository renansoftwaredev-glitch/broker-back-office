import { sniffType } from "@/lib/vault/files";

// Photos or scans of a document's pages made into one PDF (Task 88, EN176), in the browser, before the vault's own upload encrypts it: each
// is checked by its first bytes, decoded by the browser, turned upright from its camera orientation, drawn at most PHOTO_EDGE pixels long
// and re-encoded as a JPEG (no camera or location details survive a canvas), then its metadata segments are cut again (stripJpegMetadata)
// and it is fitted to a Letter page. The PDF then goes through uploadContract and, when the template is saved, checkPdf like any upload.
// imagesToPdf, letterFit, photoProblem and stripJpegMetadata are pure (the unit tests run them); photosToPdf needs a browser.

export const MAX_PHOTOS = 20; // [A] pages
export const MAX_PHOTO_BYTES = 25 * 1024 * 1024; // [A] each, as chosen
// each photo's long side in pixels and its JPEG quality [A]: the first, about 180 dpi on a Letter page; then smaller, until the PDF fits
export const PHOTO_STEPS: [number, number][] = [
  [2000, 0.8],
  [1600, 0.7],
  [1300, 0.6],
];
export const PDF_BUDGET = Math.floor(9.5 * 1024 * 1024); // [A] under the 10 MB contract limit, with room to spare
export const TOO_BIG = "These photos make a file over 10 MB. Choose fewer pages, or photos taken closer to the page.";
const PAGE_MARGIN = 18; // points
const NOT_PHOTO = "Choose JPG or PNG photos. For a PDF, use Or upload a PDF.";
export const HEIC_WORDS =
  "HEIC photos cannot be read here. On an iPhone, choose the photos in Safari (it sends them as JPG), or set Settings, Camera, Formats to Most Compatible.";

/** What is wrong with the chosen photos (their sizes and first 16 bytes), in words, or null. */
export function photoProblem(files: { size: number; head: Uint8Array }[]): string | null {
  if (files.length === 0) return "Choose at least one photo";
  if (files.length > MAX_PHOTOS) return `Choose ${MAX_PHOTOS} photos or fewer, one for each page`;
  for (const file of files) {
    if (file.size === 0) return "One of the photos is empty";
    if (file.size > MAX_PHOTO_BYTES) return "Use photos of 25 MB or less each";
    const type = sniffType(file.head);
    if (type === "image/heic") return HEIC_WORDS;
    if (type !== "image/jpeg" && type !== "image/png") return NOT_PHOTO;
  }
  return null;
}

/** A JPEG without its APPn segments but JFIF (EXIF, XMP, ICC, maker notes) and comments; the picture data is untouched. */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error("not a JPEG");
  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) throw new Error("not a JPEG");
    const marker = bytes[at + 1]!;
    if (marker === 0xda) break; // start of scan: the rest is picture data
    const length = (bytes[at + 2]! << 8) | bytes[at + 3]!;
    const end = at + 2 + length;
    if (length < 2 || end > bytes.length) throw new Error("not a JPEG");
    const metadata = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!metadata) kept.push(bytes.subarray(at, end));
    at = end;
  }
  kept.push(bytes.subarray(at));
  const out = new Uint8Array(kept.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of kept) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Where a photo of width x height pixels goes: a portrait Letter page for a tall photo, landscape for a wide one, fitted, centred. */
export function letterFit(width: number, height: number): { page: [number, number]; x: number; y: number; width: number; height: number } {
  const page: [number, number] = width > height ? [792, 612] : [612, 792];
  const scale = Math.min((page[0] - 2 * PAGE_MARGIN) / width, (page[1] - 2 * PAGE_MARGIN) / height);
  const w = width * scale;
  const h = height * scale;
  return { page, x: (page[0] - w) / 2, y: (page[1] - h) / 2, width: w, height: h };
}

/** The pages as one PDF, a page each in order, with no metadata (no producer, no creator). */
export async function imagesToPdf(images: { jpeg: Uint8Array; width: number; height: number }[]): Promise<Uint8Array> {
  const { PDFDocument } = await import("@pdfme/pdf-lib"); // only when photos are chosen: the editor does not carry it otherwise
  const doc = await PDFDocument.create({ updateMetadata: false });
  for (const image of images) {
    const embedded = await doc.embedJpg(stripJpegMetadata(image.jpeg));
    const fit = letterFit(image.width, image.height);
    doc.addPage(fit.page).drawImage(embedded, { x: fit.x, y: fit.y, width: fit.width, height: fit.height });
  }
  return doc.save();
}

/** The first PDF within the budget, built at each step's size and quality in turn (fix round 1, I4); null when none fits. */
export async function withinBudget(build: (edge: number, quality: number) => Promise<Uint8Array>, budget = PDF_BUDGET): Promise<Uint8Array | null> {
  for (const [edge, quality] of PHOTO_STEPS) {
    const bytes = await build(edge, quality);
    if (bytes.length <= budget) return bytes;
  }
  return null;
}

// One photo, upright and at most `edge` pixels long, re-encoded as a JPEG by a canvas.
async function redraw(file: Blob, edge: number, quality: number): Promise<{ jpeg: Uint8Array; width: number; height: number }> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no canvas");
    context.fillStyle = "#fff"; // a PNG's transparent parts print white
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));
    if (!blob) throw new Error("not encoded");
    return { jpeg: new Uint8Array(await blob.arrayBuffer()), width, height };
  } finally {
    bitmap.close();
  }
}

/** The chosen photos as one PDF, or what went wrong in words. `say` reports progress for a live region. */
export async function photosToPdf(files: File[], say: (status: string) => void): Promise<{ pdf: File } | { error: string }> {
  const problem = photoProblem(await Promise.all(files.map(async (f) => ({ size: f.size, head: new Uint8Array(await f.slice(0, 16).arrayBuffer()) }))));
  if (problem) return { error: problem };
  let unreadable: number | null = null;
  const bytes = await withinBudget(async (edge, quality) => {
    if (edge !== PHOTO_STEPS[0]![0]) say("Making the file smaller to fit…");
    const images: { jpeg: Uint8Array; width: number; height: number }[] = [];
    for (const [i, file] of files.entries()) {
      if (edge === PHOTO_STEPS[0]![0]) say(`Preparing photo ${i + 1} of ${files.length}…`);
      try {
        images.push(await redraw(file, edge, quality));
      } catch {
        unreadable = i + 1;
        return new Uint8Array(0); // stops here: the error below names the photo
      }
    }
    return imagesToPdf(images);
  });
  if (unreadable !== null) return { error: `Photo ${unreadable} could not be read. Choose another photo of that page.` };
  if (!bytes) return { error: TOO_BIG };
  return { pdf: new File([bytes as BlobPart], "photos.pdf", { type: "application/pdf" }) };
}
