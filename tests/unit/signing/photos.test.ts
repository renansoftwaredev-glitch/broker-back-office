import { PDFDocument } from "@pdfme/pdf-lib";
import { expect, test } from "vitest";
import { checkPdf } from "@/lib/signing/pdf";
import { imagesToPdf, letterFit, PDF_BUDGET, PHOTO_STEPS, photoProblem, stripJpegMetadata, TOO_BIG, withinBudget } from "@/lib/signing/photos";

// Task 88: photos or scans of a document's pages, made into one PDF in the browser. A 16 x 8 JPEG (ffmpeg's, with its own COM segment
// naming the encoder), and the same with an EXIF block holding a "GPS" marker in front of it.
const JPEG = Uint8Array.from(
  Buffer.from(
    "/9j/4AAQSkZJRgABAgAAAQABAAD//gAPTGF2YzYzLjEuMTAxAP/bAEMACBQUFxQXGxsbGxsbIB4gISEhICAgICEhISQkJCoqKiQkJCEhJCQoKCoqLi8uKysqKy8vMjIyPDw5OUZGSFZWZ//EAEwAAQEAAAAAAAAAAAAAAAAAAAAGAQEBAAAAAAAAAAAAAAAAAAAGBxABAAAAAAAAAAAAAAAAAAAAABEBAAAAAAAAAAAAAAAAAAAAAP/AABEIAAgAEAMBIgACEQADEQD/2gAMAwEAAhEDEQA/AIsATX9//9k=",
    "base64",
  ),
);
const head = (bytes: Uint8Array) => bytes.subarray(0, 16);
const latin = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);

function withExif(jpeg: Uint8Array): Uint8Array {
  const payload = Buffer.from("Exif\0\0GPSLatitude 41.8781 N secret-camera-serial");
  const segment = Buffer.concat([Buffer.from([0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 0xff]), payload]);
  return Uint8Array.from(Buffer.concat([Buffer.from(jpeg.subarray(0, 2)), segment, Buffer.from(jpeg.subarray(2))]));
}

test("the fixture is what the test thinks it is", () => {
  expect(latin(JPEG)).toContain("Lavc");
  expect(latin(withExif(JPEG))).toContain("GPSLatitude");
});

test("metadata segments (EXIF, comments) are removed; the picture data is kept", () => {
  const stripped = stripJpegMetadata(withExif(JPEG));
  expect(latin(stripped)).not.toMatch(/GPSLatitude|secret|Lavc/);
  expect(Array.from(stripped.subarray(0, 2))).toEqual([0xff, 0xd8]);
  expect(Array.from(stripped.subarray(-2))).toEqual([0xff, 0xd9]);
  expect(latin(stripped)).toContain("JFIF");
  expect(() => stripJpegMetadata(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]))).toThrow();
});

test("files are checked by their first bytes, not their names: JPG or PNG, 1 to 20, each up to 25 MB [A]", () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
  const heic = Uint8Array.from([0, 0, 0, 24, ...Buffer.from("ftypheic"), 0, 0, 0, 0]);
  const pdf = Uint8Array.from(Buffer.from("%PDF-1.7 0000000"));
  const one = (h: Uint8Array, size = 1000) => [{ size, head: h }];
  expect(photoProblem(one(head(JPEG)))).toBeNull();
  expect(photoProblem(one(png))).toBeNull();
  expect(photoProblem([])).toBe("Choose at least one photo");
  expect(photoProblem(Array.from({ length: 21 }, () => ({ size: 10, head: head(JPEG) })))).toBe("Choose 20 photos or fewer, one for each page");
  expect(photoProblem(one(head(JPEG), 25 * 1024 * 1024 + 1))).toBe("Use photos of 25 MB or less each");
  expect(photoProblem(one(head(JPEG), 0))).toBe("One of the photos is empty");
  expect(photoProblem(one(heic))).toMatch(/^HEIC photos cannot be read here/);
  expect(photoProblem(one(pdf))).toBe("Choose JPG or PNG photos. For a PDF, use Or upload a PDF.");
  expect(photoProblem(one(Uint8Array.from(Buffer.from("<html><script>x"))))).toBe("Choose JPG or PNG photos. For a PDF, use Or upload a PDF.");
});

test("a photo is fitted to a Letter page: portrait for a tall one, landscape for a wide one, never stretched", () => {
  const tall = letterFit(1000, 2000);
  expect(tall.page).toEqual([612, 792]);
  expect(tall.width / tall.height).toBeCloseTo(0.5, 5);
  expect(tall.height).toBeCloseTo(792 - 36, 5);
  expect(tall.x).toBeCloseTo((612 - tall.width) / 2, 5);
  const wide = letterFit(3000, 2000);
  expect(wide.page).toEqual([792, 612]);
  expect(wide.width / wide.height).toBeCloseTo(1.5, 5);
  expect(wide.width).toBeLessThanOrEqual(792 - 36);
  expect(wide.height).toBeLessThanOrEqual(612 - 36);
});

test("the photos become one PDF, a page each, in order, with no metadata, passing the signing upload check", async () => {
  const bytes = await imagesToPdf([{ jpeg: withExif(JPEG), width: 16, height: 8 }, { jpeg: JPEG, width: 8, height: 16 }]);
  expect(await checkPdf(bytes)).toEqual({ pages: 2 });
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  expect(doc.getPages().map((page) => [page.getWidth(), page.getHeight()])).toEqual([[792, 612], [612, 792]]);
  expect(latin(bytes)).not.toMatch(/GPSLatitude|secret|Lavc|pdf-lib|pdfme/i);
  expect(doc.getProducer()).toBeUndefined();
});

// fix round 1 (I4): 20 phone photos can pass 10 MB at the first size; the PDF is made again smaller, step by step, within about 9.5 MB [A]
test("the photos' PDF is made smaller until it fits the budget, and says so in words when it cannot", async () => {
  expect(PDF_BUDGET).toBeLessThan(10 * 1024 * 1024);
  expect(PHOTO_STEPS.map(([edge]) => edge)).toEqual([...PHOTO_STEPS.map(([edge]) => edge)].sort((a, b) => b - a));
  const tried: [number, number][] = [];
  const sizes = [PDF_BUDGET + 1, PDF_BUDGET, 10];
  const fits = await withinBudget(async (edge, quality) => {
    tried.push([edge, quality]);
    return new Uint8Array(sizes[tried.length - 1]!);
  });
  expect(fits?.length).toBe(PDF_BUDGET);
  expect(tried).toEqual(PHOTO_STEPS.slice(0, 2));
  expect(await withinBudget(async () => new Uint8Array(PDF_BUDGET + 1))).toBeNull();
  expect(TOO_BIG).toBe("These photos make a file over 10 MB. Choose fewer pages, or photos taken closer to the page.");
});
