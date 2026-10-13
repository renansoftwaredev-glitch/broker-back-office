import { PDFDict, PDFDocument, PDFName, PDFStream, PDFString } from "@pdfme/pdf-lib";
import { expect, test } from "vitest";
import { type CertificateEvent, certificateLines, checkPdf, stampSigned, textToPdf, winAnsi } from "@/lib/signing/pdf";

const PNG_1x1 = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"));

async function pdf(pages: number, build?: (doc: PDFDocument) => void): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) doc.addPage([612, 792]).drawText(`Page ${i + 1}`, { x: 72, y: 700, size: 12 });
  build?.(doc);
  return doc.save();
}

const event = (n: number): CertificateEvent => ({ kind: n === 0 ? "sent" : "viewed", at: new Date(Date.UTC(2026, 9, 13, 15, n % 60)).toISOString(), ip: "203.0.113.9", userAgent: "x".repeat(300), email: null });

const input = async (over: Partial<Parameters<typeof stampSigned>[0]> = {}): Promise<Parameters<typeof stampSigned>[0]> => ({
  original: await pdf(3),
  title: "Service agreement",
  business: "Bright Plumbing",
  signer: { name: "Ann Lee", email: "ann@example.com" },
  method: "typed",
  signedAt: new Date("2026-10-13T15:30:00Z"),
  timeZone: "America/Chicago",
  originalSha256: "a".repeat(64),
  opened: "opened",
  consent: { version: 1, sha256: "b".repeat(64) },
  events: [event(0), event(1)],
  requestRef: "42",
  ...over,
});

test("the signed PDF keeps every original page and adds a signature page and a certificate", async () => {
  const signed = await PDFDocument.load(await stampSigned(await input()));
  expect(signed.getPageCount()).toBe(5);
  const drawn = await PDFDocument.load(await stampSigned(await input({ method: "drawn", png: PNG_1x1 })));
  expect(drawn.getPageCount()).toBe(5);
});

test("the certificate prints the original SHA-256, whether the document was opened, and the first 50 events", async () => {
  const many = Array.from({ length: 60 }, (_, n) => event(n));
  const lines = certificateLines({ ...(await input({ events: many })), pages: 3 }).join("\n");
  expect(lines).toContain(`Original document SHA-256: ${"a".repeat(64)}`);
  expect(lines).toContain(`version 1, text SHA-256 ${"b".repeat(64)}`);
  expect(lines).toContain("Pages in the original: 3");
  expect(lines).toContain("Reference: 42");
  expect(lines.match(/203\.0\.113\.9/g)).toHaveLength(50);
  expect(lines).toContain("and 10 more, kept with the request");
  expect(lines).not.toContain("x".repeat(121)); // the user agent is cut to 120 characters
  expect(lines).toContain("2026-10-13 15:00:00 UTC");
  // the signing act itself (review M4): its IP and browser, from the signed event the route adds
  const signedEvent = { kind: "signed", at: "2026-10-13T15:30:00.000Z", ip: "198.51.100.4", userAgent: "Signer Browser", email: null };
  expect(certificateLines({ ...(await input({ events: [...many, signedEvent] })), pages: 3 }).join("\n")).toContain("Signed from IP 198.51.100.4, Signer Browser");
  expect(lines).toContain("Opened the document before signing: Yes, opened it");
  expect(certificateLines({ ...(await input({ opened: "shown" })), pages: 3 }).join("\n")).toContain("Opened the document before signing: Yes, shown on the signing page");
  expect(certificateLines({ ...(await input({ opened: null })), pages: 3 }).join("\n")).toContain("Opened the document before signing: No");
  // 60 events still fit: the certificate runs on to more pages
  expect((await PDFDocument.load(await stampSigned(await input({ events: many })))).getPageCount()).toBeGreaterThanOrEqual(5);
});

test("an encrypted, XFA, broken or over-10-MB PDF is refused (SG007)", async () => {
  expect(await checkPdf(await pdf(2))).toEqual({ pages: 2 });
  const encrypted = await pdf(1, (doc) => {
    doc.context.trailerInfo.Encrypt = doc.context.obj({ Filter: "Standard", V: 1, R: 2, O: PDFString.of("o".repeat(32)), U: PDFString.of("u".repeat(32)), P: -4 });
  });
  expect(await checkPdf(encrypted)).toEqual({ error: "SG007" });
  const xfa = await pdf(1, (doc) => {
    doc.catalog.set(PDFName.of("AcroForm"), doc.context.obj({ Fields: [], XFA: PDFString.of("<xdp/>") }));
  });
  expect(await checkPdf(xfa)).toEqual({ error: "SG007" });
  expect(await checkPdf(new TextEncoder().encode("%PDF-1.7\nnot a pdf at all"))).toEqual({ error: "SG007" });
  expect(await checkPdf(new TextEncoder().encode("hello"))).toEqual({ error: "SG007" });
  const big = new Uint8Array(10 * 1024 * 1024 + 1);
  big.set(new TextEncoder().encode("%PDF-1.7\n"));
  expect(await checkPdf(big)).toEqual({ error: "SG007" });
  expect(await checkPdf(await pdf(101))).toEqual({ error: "SG007" });
});

// An annotation on page 1 of a fresh PDF, as a viewer's markup tools write it.
const annotated = (subtype: string) =>
  pdf(1, (doc) => {
    const annot = doc.context.register(doc.context.obj({ Type: "Annot", Subtype: subtype, Rect: [72, 600, 300, 650], Contents: PDFString.of("PRICE $5,000") }));
    doc.getPage(0).node.set(PDFName.of("Annots"), doc.context.obj([annot]));
  });

// Review I1: markup the signed copy cannot keep (it drops annotations) and hidden layers are refused, with a way out in words.
test("a PDF with notes, stamps, drawings or layers is refused (SG007): print it to PDF first", async () => {
  for (const subtype of ["FreeText", "Stamp", "Ink", "Highlight", "FileAttachment"]) expect(await checkPdf(await annotated(subtype)), subtype).toEqual({ error: "SG007", markup: true });
  for (const subtype of ["Link", "Widget", "Popup"]) expect(await checkPdf(await annotated(subtype)), subtype).toEqual({ pages: 1 });
  const layers = await pdf(1, (doc) => doc.catalog.set(PDFName.of("OCProperties"), doc.context.obj({ OCGs: [], D: {} })));
  expect(await checkPdf(layers)).toEqual({ error: "SG007", markup: true });
});

test("text becomes a wrapped, paged PDF", async () => {
  const short = await PDFDocument.load(await textToPdf("Terms", "One short line.", "Bright Plumbing"));
  expect(short.getPageCount()).toBe(1);
  const long = await PDFDocument.load(await textToPdf("Terms", `${"word ".repeat(4000)}\n${"averyveryverylongwordwithoutspaces".repeat(20)}`, "Bright Plumbing"));
  expect(long.getPageCount()).toBeGreaterThan(1);
  expect(long.getTitle()).toBe("Terms");
  await expect(textToPdf("Terms", "\n".repeat(50_000), "Bright Plumbing")).rejects.toThrow("SG007");
});

test("the signed PDF's metadata names no tool", async () => {
  for (const bytes of [await stampSigned(await input()), await textToPdf("Terms", "Body", "Bright Plumbing")]) {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    expect(doc.getProducer()).toBe("Bright Plumbing");
    expect(doc.getCreator()).toBe("Bright Plumbing");
    expect(doc.getKeywords() ?? "").toBe("");
    expect(doc.getSubject() ?? "").toBe("");
    expect(Buffer.from(bytes).toString("latin1")).not.toMatch(/pdf-lib|pdfme|hopding/i);
  }
});

test("a typed name with non-Latin letters signs; the PDF shows ? and the event keeps the exact text", async () => {
  expect(winAnsi("Zoë Ünal 李雷 – “ok” €5")).toBe("Zoë Ünal ?? – “ok” €5");
  expect(winAnsi("3:00 PM")).toBe("3:00 PM");
  const signed = await stampSigned(await input({ signer: { name: "李雷 Zoë", email: "li@example.com" }, title: "Contrato 契約" }));
  expect((await PDFDocument.load(signed)).getPageCount()).toBe(5);
});

// Review I2: nothing the original's pages pointed at is copied, so no script or attached file sits in the file, even unreachable.
test("the signed file holds no script, attachment or annotation object at all", async () => {
  const original = await pdf(1, (doc) => {
    const js = doc.context.register(doc.context.obj({ S: "JavaScript", JS: PDFString.of("app.alert(3)") }));
    const link = doc.context.register(doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [72, 500, 200, 520], A: js }));
    const file = doc.context.register(doc.context.flateStream("secret payload", { Type: "EmbeddedFile" }));
    const spec = doc.context.register(doc.context.obj({ Type: "Filespec", F: PDFString.of("a.txt"), EF: { F: file } }));
    const attachment = doc.context.register(doc.context.obj({ Type: "Annot", Subtype: "FileAttachment", Rect: [72, 400, 90, 420], FS: spec }));
    doc.getPage(0).node.set(PDFName.of("Annots"), doc.context.obj([link, attachment]));
  });
  const signed = await PDFDocument.load(await stampSigned(await input({ original })));
  const found: string[] = [];
  for (const [, object] of signed.context.enumerateIndirectObjects()) {
    const dict = object instanceof PDFStream ? object.dict : object instanceof PDFDict ? object : null;
    if (!dict) continue;
    const name = (key: string) => dict.get(PDFName.of(key))?.toString();
    if (name("S") === "/JavaScript" || name("Type") === "/Filespec" || name("Type") === "/EmbeddedFile" || name("Type") === "/Annot") found.push(String(name("Type") ?? name("S")));
  }
  expect(found).toEqual([]);
});

test("a PDF with a fill-in form and a script is signed flat, with no script", async () => {
  const original = await pdf(1, (doc) => {
    const field = doc.getForm().createTextField("name");
    field.setText("Filled in");
    field.addToPage(doc.getPage(0), { x: 72, y: 600 });
    doc.catalog.set(PDFName.of("OpenAction"), doc.context.obj({ S: "JavaScript", JS: PDFString.of("app.alert(1)") }));
    doc.getPage(0).node.set(PDFName.of("AA"), doc.context.obj({ O: { S: "JavaScript", JS: PDFString.of("app.alert(2)") } }));
  });
  const signed = await stampSigned(await input({ original }));
  const text = Buffer.from(signed).toString("latin1");
  expect(text).not.toMatch(/JavaScript|AcroForm|EmbeddedFiles|OpenAction|\/AA\b/);
  const doc = await PDFDocument.load(signed);
  expect(doc.getPageCount()).toBe(3);
  expect(doc.getForm().getFields()).toHaveLength(0);
});
