import { decodePDFRawStream, degrees, PDFArray, PDFDict, PDFDocument, PDFName, type PDFRawStream, PDFStream, PDFString } from "@pdfme/pdf-lib";
import { expect, test } from "vitest";
import { readCjkFont } from "@/lib/signing/cjk-font";
import { type CertificateEvent, certificateLines, checkPdf, stampSigned, textToPdf, winAnsi } from "@/lib/signing/pdf";

const PNG_1x1 = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"));

async function pdf(pages: number, build?: (doc: PDFDocument) => void): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) doc.addPage([612, 792]).drawText(`Page ${i + 1}`, { x: 540, y: 30, size: 12 }) // clear of every field box below;
  build?.(doc);
  return doc.save();
}

const event = (n: number): CertificateEvent => ({ kind: n === 0 ? "sent" : "viewed", at: new Date(Date.UTC(2026, 9, 13, 15, n % 60)).toISOString(), ip: "203.0.113.9", userAgent: "x".repeat(300), email: null });

type Input = Parameters<typeof stampSigned>[0];
type Signer = Input["signers"][number];

// One signer (Task 85a: the signed copy carries every signer, in order).
const signer = (over: Partial<Signer> = {}): Signer => ({
  position: 1,
  role: "Client",
  name: "Ann Lee",
  email: "ann@example.com",
  method: "typed",
  signedAt: new Date("2026-10-13T15:30:00Z"),
  opened: "opened",
  consent: { version: 2, sha256: "b".repeat(64) },
  events: [event(0), event(1)],
  ...over,
});

const input = async (over: Partial<Input> = {}, one: Partial<Signer> = {}): Promise<Input> => ({
  original: await pdf(3),
  title: "Service agreement",
  business: "Bright Plumbing",
  timeZone: "America/Chicago",
  originalSha256: "a".repeat(64),
  requestRef: "42",
  signers: [signer(one)],
  ...over,
});

// The images drawn into a PDF (each drawn signature is one; its transparency mask, a second image, is not counted).
const images = (doc: PDFDocument) => {
  const all = [...doc.context.enumerateIndirectObjects()].filter(([, o]) => o instanceof PDFStream && o.dict.get(PDFName.of("Subtype"))?.toString() === "/Image");
  const masks = new Set(all.map(([, o]) => (o as PDFStream).dict.get(PDFName.of("SMask"))?.toString()).filter(Boolean));
  return all.filter(([ref]) => !masks.has(ref.toString())).length;
};

test("the signed PDF keeps every original page and adds a signature page and a certificate", async () => {
  const signed = await PDFDocument.load(await stampSigned(await input(), readCjkFont));
  expect(signed.getPageCount()).toBe(5);
  const drawn = await PDFDocument.load(await stampSigned(await input({}, { method: "drawn", png: PNG_1x1 }), readCjkFont));
  expect(drawn.getPageCount()).toBe(5);
});

test("the certificate prints the original SHA-256, whether the document was opened, and the first 50 events", async () => {
  const many = Array.from({ length: 60 }, (_, n) => event(n));
  const lines = certificateLines({ ...(await input({}, { events: many })), pages: 3 }).join("\n");
  expect(lines).toContain(`Original document SHA-256: ${"a".repeat(64)}`);
  expect(lines).toContain(`version 2, text SHA-256 ${"b".repeat(64)}`);
  expect(lines).toContain("Pages in the original: 3");
  expect(lines).toContain("Reference: 42");
  expect(lines.match(/203\.0\.113\.9/g)).toHaveLength(50);
  expect(lines).toContain("and 10 more, kept with the request");
  expect(lines).not.toContain("x".repeat(121)); // the user agent is cut to 120 characters
  expect(lines).toContain("2026-10-13 15:00:00 UTC");
  // the signing act itself (review M4): its IP and browser, from the signed event the route adds
  const signedEvent = { kind: "signed", at: "2026-10-13T15:30:00.000Z", ip: "198.51.100.4", userAgent: "Signer Browser", email: null };
  expect(certificateLines({ ...(await input({}, { events: [...many, signedEvent] })), pages: 3 }).join("\n")).toContain("Signed from IP 198.51.100.4, Signer Browser");
  expect(lines).toContain("Opened the document before signing: Yes, opened it");
  expect(certificateLines({ ...(await input({}, { opened: "shown" })), pages: 3 }).join("\n")).toContain("Opened the document before signing: Yes, shown on the signing page");
  expect(certificateLines({ ...(await input({}, { opened: null })), pages: 3 }).join("\n")).toContain("Opened the document before signing: No");
  // C425 (F1-2e): a request made in the portal (its first event is "portal") says the page showed the application, never "No"; fix round
  // 1 (M2): only what the system knows, that it was shown, not that it was read
  const portal: CertificateEvent = { kind: "portal", at: "2026-11-08T15:00:00.000Z", ip: null, userAgent: null, email: null };
  const inPortal = certificateLines({ ...(await input({}, { opened: null, events: [portal, event(1)] })), pages: 3 });
  expect(inPortal).toContain("Shown the application on the page before signing");
  expect(inPortal.join("\n")).not.toContain("Read the application");
  expect(inPortal.join("\n")).not.toContain("Opened the document before signing");
  expect(certificateLines({ ...(await input({}, { opened: null, events: [event(0), portal] })), pages: 3 })).toContain("Opened the document before signing: No");
  // 60 events still fit: the certificate runs on to more pages
  expect((await PDFDocument.load(await stampSigned(await input({}, { events: many }), readCjkFont))).getPageCount()).toBeGreaterThanOrEqual(5);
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

// Task 92-2 (C71, T88 review m6): the signer sees the original in the browser's own PDF viewer, so a PDF that runs a script or an action,
// or carries an attached file, is refused, wherever it hides it (the catalog, a page, an annotation, a form field, the name tree). The way out
// is the same as for markup: print it to PDF first. Opening at a page (a destination, or a GoTo action) and web links stay allowed.
const script = (doc: PDFDocument) => doc.context.obj({ S: "JavaScript", JS: PDFString.of("app.alert(1)") });
const ACTIVE: [string, (doc: PDFDocument) => void][] = [
  ["a script when it opens", (doc) => doc.catalog.set(PDFName.of("OpenAction"), script(doc))],
  ["a script when it opens, held by reference", (doc) => doc.catalog.set(PDFName.of("OpenAction"), doc.context.register(script(doc)))],
  ["a program to launch when it opens", (doc) => doc.catalog.set(PDFName.of("OpenAction"), doc.context.obj({ S: "Launch", F: PDFString.of("calc.exe") }))],
  ["document actions", (doc) => doc.catalog.set(PDFName.of("AA"), doc.context.obj({ WC: script(doc) }))],
  ["page actions", (doc) => doc.getPage(0).node.set(PDFName.of("AA"), doc.context.obj({ O: script(doc) }))],
  ["named scripts", (doc) => doc.catalog.set(PDFName.of("Names"), doc.context.obj({ JavaScript: { Names: [PDFString.of("x"), doc.context.register(script(doc))] } }))],
  ["attached files", (doc) => void doc.attach(new TextEncoder().encode("secret"), "a.txt", { mimeType: "text/plain" })],
  ["a link that runs a script", (doc) => link(doc, { A: script(doc) })],
  ["a link that submits a form", (doc) => link(doc, { A: doc.context.obj({ S: "SubmitForm", F: PDFString.of("https://example.test") }) })],
  ["a link that opens another file", (doc) => link(doc, { A: doc.context.obj({ S: "GoToR", F: PDFString.of("other.pdf"), D: [0, PDFName.of("Fit")] }) })],
  ["a form field with a script", (doc) => {
    const field = doc.getForm().createTextField("total");
    field.addToPage(doc.getPage(0), { x: 72, y: 600 });
    field.acroField.dict.set(PDFName.of("AA"), doc.context.obj({ K: script(doc) }));
  }],
];
function link(doc: PDFDocument, extra: Record<string, unknown>) {
  const annot = doc.context.register(doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [72, 500, 200, 520], ...extra } as never));
  doc.getPage(0).node.set(PDFName.of("Annots"), doc.context.obj([annot]));
}

test.each(ACTIVE)("a PDF with %s is refused (SG007): print it to PDF first", async (_, build) => {
  expect(await checkPdf(await pdf(1, build))).toEqual({ error: "SG007", active: true });
});

// Fix round 1 (I1): a name may spell any character as #xx, in either case ("/#4aS" is /JS to a viewer), and pdf-lib decodes only upper-case
// hex. pdf-lib writes "#" as #23 itself, so these files are saved plainly and their bytes changed afterwards, as a crafted file would be.
async function crafted(build: (doc: PDFDocument) => void, swaps: [string, string][]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  build(doc);
  let text = Buffer.from(await doc.save({ useObjectStreams: false })).toString("latin1");
  for (const [from, to] of swaps) {
    expect(text, from).toContain(from);
    text = text.split(from).join(to);
  }
  return Uint8Array.from(Buffer.from(text, "latin1"));
}
test.each<[string, (doc: PDFDocument) => void, [string, string][]]>([
  ["/JS and /JavaScript in lower-case hex", (doc) => link(doc, { A: script(doc) }), [["/JavaScript", "/#4aavaScript"], ["/JS ", "/#4aS "]]],
  ["/Launch in lower-case hex", (doc) => link(doc, { A: doc.context.obj({ S: "Launch", F: PDFString.of("calc.exe") }) }), [["/Launch", "/#4caunch"]]],
  ["/SubmitForm in mixed-case hex", (doc) => link(doc, { A: doc.context.obj({ S: "SubmitForm", F: PDFString.of("https://example.test") }) }), [["/SubmitForm", "/Sub#6dit#46orm"]]],
  ["/EmbeddedFiles in lower-case hex", (doc) => void doc.attach(new TextEncoder().encode("secret"), "a.txt", { mimeType: "text/plain" }), [["/EmbeddedFiles", "/E#6dbeddedFiles"]]],
  ["/OpenAction in lower-case hex, opening a web page", (doc) => doc.catalog.set(PDFName.of("OpenAction"), doc.context.obj({ S: "URI", URI: PDFString.of("https://example.test") })), [["/OpenAction", "/#4fpenAction"]]],
])("a PDF with %s is refused (SG007)", async (_, build, swaps) => {
  expect(await checkPdf(await crafted(build, swaps))).toEqual({ error: "SG007", active: true });
});
test("an action named by reference is read through the reference", async () => {
  const launch = await pdf(1, (doc) => link(doc, { A: doc.context.obj({ S: doc.context.register(PDFName.of("Launch")), F: PDFString.of("calc.exe") }) }));
  expect(await checkPdf(launch)).toEqual({ error: "SG007", active: true });
  const open = await pdf(1, (doc) => doc.catalog.set(PDFName.of("OpenAction"), doc.context.obj({ S: doc.context.register(PDFName.of("GoTo")), D: [doc.getPage(0).ref, PDFName.of("Fit")] })));
  expect(await checkPdf(open)).toEqual({ pages: 1 }); // a GoTo by reference still only opens at a page
});

test("a PDF that opens at a page, links to a web page, a page or a destination, or has a plain fill-in field, is allowed", async () => {
  const allowed: ((doc: PDFDocument) => void)[] = [
    (doc) => doc.catalog.set(PDFName.of("OpenAction"), doc.context.obj([doc.getPage(0).ref, PDFName.of("Fit")])),
    (doc) => doc.catalog.set(PDFName.of("OpenAction"), doc.context.obj({ S: "GoTo", D: [doc.getPage(0).ref, PDFName.of("Fit")] })),
    (doc) => link(doc, { A: doc.context.obj({ S: "URI", URI: PDFString.of("https://example.test") }) }),
    (doc) => link(doc, { A: doc.context.obj({ S: "GoTo", D: [doc.getPage(0).ref, PDFName.of("Fit")] }) }),
    (doc) => link(doc, { Dest: [doc.getPage(0).ref, PDFName.of("Fit")] }),
    (doc) => doc.catalog.set(PDFName.of("Names"), doc.context.obj({ Dests: { Names: [] } })),
    (doc) => doc.getForm().createTextField("name").addToPage(doc.getPage(0), { x: 72, y: 600 }), // a plain fill-in field
  ];
  for (const [i, build] of allowed.entries()) expect(await checkPdf(await pdf(1, build)), String(i)).toEqual({ pages: 1 });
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
  for (const bytes of [await stampSigned(await input(), readCjkFont), await textToPdf("Terms", "Body", "Bright Plumbing")]) {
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
  const signed = await stampSigned(await input({ title: "Contrato 契約" }, { name: "李雷 Zoë", email: "li@example.com" }), readCjkFont);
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
  const signed = await PDFDocument.load(await stampSigned(await input({ original }), readCjkFont));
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
  const signed = await stampSigned(await input({ original }), readCjkFont);
  const text = Buffer.from(signed).toString("latin1");
  expect(text).not.toMatch(/JavaScript|AcroForm|EmbeddedFiles|OpenAction|\/AA\b/);
  const doc = await PDFDocument.load(signed);
  expect(doc.getPageCount()).toBe(3);
  expect(doc.getForm().getFields()).toHaveLength(0);
});

// Task 85a: several signers in order.
test("the signature page shows each signer's typed name or drawing", async () => {
  const two = await input({ signers: [signer({ method: "drawn", png: PNG_1x1 }), signer({ position: 2, role: "Countersigner", name: "Mia Owner", email: "mia@example.com" })] });
  const doc = await PDFDocument.load(await stampSigned(two, readCjkFont));
  expect(doc.getPageCount()).toBe(5); // 3 pages, one signature page for both, the certificate
  expect(images(doc)).toBe(1);
  const both = await PDFDocument.load(await stampSigned(await input({ signers: [signer({ method: "drawn", png: PNG_1x1 }), signer({ position: 2, method: "drawn", png: PNG_1x1 })] }), readCjkFont));
  expect(images(both)).toBe(2);
  const typed = await PDFDocument.load(await stampSigned(await input(), readCjkFont));
  expect(images(typed)).toBe(0);
  // ten signers run on to more signature pages
  const ten = await input({ signers: Array.from({ length: 10 }, (_, i) => signer({ position: i + 1, role: `Signer ${i + 1}`, method: "drawn", png: PNG_1x1 })) });
  expect((await PDFDocument.load(await stampSigned(ten, readCjkFont))).getPageCount()).toBeGreaterThan(5);
});

test("the certificate lists signers in order and marks in-person signing", async () => {
  const lines = certificateLines({
    ...(await input({
      signers: [
        signer({ inPersonHost: "Sam Staff (sam@example.com)", events: [{ kind: "consented", at: "2026-10-13T15:10:00.000Z", ip: "198.51.100.1", userAgent: "Desk", email: null }] }),
        signer({ position: 2, role: "Countersigner", name: "Mia Owner", email: "mia@example.com", opened: null, events: [{ kind: "link_sent", at: "2026-10-13T15:31:00.000Z", ip: null, userAgent: null, email: null }] }),
      ],
    })),
    pages: 3,
  }).join("\n");
  const first = lines.indexOf("Signer 1 (Client): Ann Lee <ann@example.com>");
  const second = lines.indexOf("Signer 2 (Countersigner): Mia Owner <mia@example.com>");
  expect(first).toBeGreaterThan(-1);
  expect(second).toBeGreaterThan(first);
  expect(lines).toContain("Signed in person on the business's device, hosted by Sam Staff (sam@example.com)");
  expect(lines.indexOf("198.51.100.1")).toBeGreaterThan(first);
  expect(lines.indexOf("198.51.100.1")).toBeLessThan(second);
  expect(lines.indexOf("Link sent when their turn came")).toBeGreaterThan(second);
  expect(lines.match(/Signed in person/g)).toHaveLength(1);
});

// ---------------------------------------------------------------- Task 85b: fields drawn into the pages

type Field = NonNullable<Input["fields"]>[number];
const fieldOf = (over: Partial<Field> = {}): Field => ({
  page: 1, x: 0.1, y: 0.1, w: 0.4, h: 0.05, kind: "text", value: "Acme LLC", signerPosition: 1, filledAt: new Date("2026-10-13T15:20:00Z"), label: "Company", ...over,
});

// Every text position (Tm) and image placement (cm before Do) drawn on a page, read from its decoded content streams.
function marks(doc: PDFDocument, index: number): { kind: "text" | "image"; m: number[] }[] {
  const contents = doc.getPage(index).node.Contents();
  const streams = contents instanceof PDFArray ? Array.from({ length: contents.size() }, (_, i) => contents.lookup(i)) : [contents];
  const text = streams.map((s) => new TextDecoder("latin1").decode(decodePDFRawStream(s as PDFRawStream).decode())).join("\n");
  const found: { kind: "text" | "image"; m: number[] }[] = [];
  for (const match of text.matchAll(/((?:-?[\d.]+\s+){6})Tm/g)) found.push({ kind: "text", m: match[1]!.trim().split(/\s+/).map(Number) });
  // an image is placed by the first cm after its q (a move to its corner), then turned and scaled
  for (const match of text.matchAll(/q\s+((?:-?[\d.]+\s+){6})cm[^Q]*?\sDo/g)) found.push({ kind: "image", m: match[1]!.trim().split(/\s+/).map(Number) });
  return found;
}
const inside = (point: [number, number], rect: { x0: number; y0: number; x1: number; y1: number }) =>
  point[0] >= rect.x0 - 0.01 && point[0] <= rect.x1 + 0.01 && point[1] >= rect.y0 - 0.01 && point[1] <= rect.y1 + 0.01;

test("each field is drawn inside its box on its page", async () => {
  const fields = [
    fieldOf({ page: 1, x: 0.1, y: 0.1, w: 0.4, h: 0.05 }),
    fieldOf({ page: 2, x: 0.5, y: 0.8, w: 0.3, h: 0.06, kind: "signature", value: "Ann Lee" }),
    fieldOf({ page: 3, x: 0.05, y: 0.5, w: 0.2, h: 0.05, kind: "date_signed", value: "October 13, 2026" }),
    fieldOf({ page: 3, x: 0.6, y: 0.5, w: 0.05, h: 0.03, kind: "checkbox", value: "yes" }),
    fieldOf({ page: 3, x: 0.7, y: 0.5, w: 0.05, h: 0.03, kind: "checkbox", value: null, filledAt: null }),
  ];
  const signed = await PDFDocument.load(await stampSigned(await input({ fields }), readCjkFont));
  // with fields, the pages carry the signatures: no separate signature page, then the certificate
  expect(signed.getPageCount()).toBe(4);
  const rect = (f: Field) => ({ x0: f.x * 612, x1: (f.x + f.w) * 612, y0: (1 - f.y - f.h) * 792, y1: (1 - f.y) * 792 });
  for (const f of fields.filter((f) => f.value)) {
    const drawn = marks(signed, f.page - 1).filter((m) => m.kind === "text" && inside([m.m[4]!, m.m[5]!], rect(f)));
    expect(drawn.length, `${f.kind} on page ${f.page}`).toBeGreaterThan(0);
  }
  // nothing drawn for the empty checkbox's box
  const empty = fields[4]!;
  expect(marks(signed, 2).filter((m) => inside([m.m[4]!, m.m[5]!], rect(empty)))).toHaveLength(0);
  // a drawn signature is the signer's image, inside the box
  const drawnSig = await PDFDocument.load(await stampSigned(await input({ fields: [fieldOf({ page: 2, x: 0.5, y: 0.8, w: 0.3, h: 0.06, kind: "signature", value: "Ann Lee" })] }, { method: "drawn", png: PNG_1x1 }), readCjkFont));
  const image = marks(drawnSig, 1).find((m) => m.kind === "image")!;
  expect(inside([image.m[4]!, image.m[5]!], rect(fieldOf({ x: 0.5, y: 0.8, w: 0.3, h: 0.06 })))).toBe(true);
});

test("a field on a 90°-rotated, cropped page is drawn inside its box", async () => {
  const original = await pdf(1, (doc) => {
    const page = doc.getPage(0);
    page.setCropBox(50, 100, 400, 500);
    page.setRotation(degrees(90));
  });
  // as displayed (rotated, cropped): 500 wide, 400 tall; the box is a quarter in, half down
  const field = fieldOf({ page: 1, x: 0.25, y: 0.5, w: 0.5, h: 0.1, kind: "text", value: "Acme LLC" });
  const signed = await PDFDocument.load(await stampSigned(await input({ original, fields: [field] }), readCjkFont));
  // in the page's own space: x from 50 + 0.5 * 400 to 50 + 0.6 * 400, y from 100 + 0.25 * 500 to 100 + 0.75 * 500
  const text = marks(signed, 0).filter((m) => m.kind === "text" && inside([m.m[4]!, m.m[5]!], { x0: 250, x1: 290, y0: 225, y1: 350 }));
  expect(text.length).toBeGreaterThan(0);
  // turned with the page, so it reads upright on screen
  expect(text[0]!.m.slice(0, 4).map((n) => Math.round(n * 100) / 100 + 0)).toEqual([0, 1, -1, 0]);
});

test("the certificate lists each signer's fields filled and when", async () => {
  const fields = [fieldOf({ label: "Company" }), fieldOf({ kind: "initials", label: null, page: 2, value: "AL", filledAt: new Date("2026-10-13T15:30:00Z") })];
  const lines = certificateLines({ ...(await input({ fields })), pages: 3 }).join("\n");
  expect(lines).toContain("Field filled: Company, page 1, 2026-10-13 15:20:00 UTC");
  expect(lines).toContain("Field filled: Initials, page 2, 2026-10-13 15:30:00 UTC");
});

// Task ES-2a (item 10)
test("the certificate names each copy-only recipient and prints a chosen option or a number as filled", async () => {
  const fields = [fieldOf({ kind: "dropdown", label: "Plan", value: "Growth plan" }), fieldOf({ kind: "number", label: "Seats", value: "-12.5" })];
  const lines = certificateLines({ ...(await input({ fields, copies: [{ name: "Lee Counsel", email: "counsel@example.com" }, { name: null, email: "boss@example.com" }] })), pages: 3 }).join("\n");
  expect(lines).toContain("Copy sent to: Lee Counsel <counsel@example.com> (does not sign)");
  expect(lines).toContain("Copy sent to: boss@example.com (does not sign)");
  expect(lines).toContain("Field filled: Plan, page 1, 2026-10-13 15:20:00 UTC: Growth plan");
  expect(lines).toContain("Field filled: Seats, page 1, 2026-10-13 15:20:00 UTC: -12.5");
});

// ---------------------------------------------------------------- Task 85b fix round 1 (task-85b-review.md I2, I3, M2, M5, M8)

// The text drawn on a page as a reader extracts it (Task ES-2a: the copy draws with embedded Unicode fonts, through their ToUnicode maps).
async function strings(bytes: Uint8Array, index: number): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: bytes.slice(), disableFontFace: true, useSystemFonts: false }).promise;
  const content = await (await doc.getPage(index + 1)).getTextContent();
  return content.items.flatMap((item) => ("str" in item && item.str.trim() ? [item.str] : []));
}

test("a long value wraps and shrinks to fit its box; one that cannot fit at 6 pt is cut; the certificate prints every value in full", async () => {
  const long = "Acme Holdings International Limited Liability Company of Springfield";
  const fields = [fieldOf({ x: 0.1, w: 0.12, value: long, label: "Company" })];
  const drawn = (await strings(await stampSigned(await input({ fields }), readCjkFont), 0)).filter((s) => !s.startsWith("Signed electronically") && !s.startsWith("Page "));
  expect(drawn.length).toBeGreaterThan(1); // on several lines
  expect(drawn.join(" ")).toBe(long);
  const tiny = [fieldOf({ x: 0.1, w: 0.03, h: 0.008, value: long, label: "Company" })];
  const cut = (await strings(await stampSigned(await input({ fields: tiny }), readCjkFont), 0)).filter((s) => s.startsWith("A"));
  expect(cut).toHaveLength(1);
  expect(cut[0]!.endsWith("…")).toBe(true);
  expect(cut[0]!.length).toBeLessThan(long.length);
  const lines = certificateLines({ ...(await input({ fields })), pages: 3 }).join(" ");
  expect(lines).toContain(`Field filled: Company, page 1, 2026-10-13 15:20:00 UTC: ${long}`);
});

test("a value filled in from the record is the request's, never the signer's own entry", async () => {
  const fields = [fieldOf({ kind: "text", prefill: "contact.first_name", label: "First name", value: "Ann", filledAt: new Date("2026-10-13T15:00:00Z") }), fieldOf({ label: "Company", page: 2 })];
  const lines = certificateLines({ ...(await input({ fields })), pages: 3 }).join("\n");
  expect(lines).toContain("Filled in from the record when sent: First name, page 1, 2026-10-13 15:00:00 UTC: Ann");
  expect(lines).not.toContain("Field filled: First name");
  expect(lines.indexOf("Filled in from the record when sent")).toBeLessThan(lines.indexOf("Signer 1 (Client)"));
  expect(lines).toContain("Field filled: Company, page 2");
});

test("with a drawn signature, the initials boxes get the typed initials, and the certificate says so", async () => {
  const fields = [fieldOf({ kind: "signature", page: 1, y: 0.5, value: "Ann Lee" }), fieldOf({ kind: "initials", page: 2, y: 0.5, w: 0.1, value: "AL" })];
  const bytes = await stampSigned(await input({ fields }, { method: "drawn", png: PNG_1x1 }), readCjkFont);
  const signed = await PDFDocument.load(bytes);
  expect(marks(signed, 0).filter((m) => m.kind === "image")).toHaveLength(1);
  expect(marks(signed, 1).filter((m) => m.kind === "image")).toHaveLength(0);
  expect(await strings(bytes, 1)).toContain("AL");
  const lines = certificateLines({ ...(await input({ fields }, { method: "drawn", png: PNG_1x1 })), pages: 3 }).join("\n");
  expect(lines).toContain("Initials: typed from the signed name");
});

test("a field on a page whose CropBox is larger than its MediaBox is drawn inside its box as displayed", async () => {
  // pdf.js shows the CropBox cut to the MediaBox: the page as displayed is the MediaBox here
  const original = await pdf(1, (doc) => doc.getPage(0).setCropBox(-100, -100, 812, 992));
  const field = fieldOf({ page: 1, x: 0.3, y: 0.3, w: 0.2, h: 0.05 });
  const signed = await PDFDocument.load(await stampSigned(await input({ original, fields: [field] }), readCjkFont));
  const text = marks(signed, 0).filter((m) => m.kind === "text" && inside([m.m[4]!, m.m[5]!], { x0: 183.6, x1: 306, y0: 514.8, y1: 554.4 }));
  expect(text.length).toBeGreaterThan(0);
});

test("a field on a page the document does not have is refused, never left out", async () => {
  await expect(stampSigned(await input({ fields: [fieldOf({ page: 4 })] }), readCjkFont)).rejects.toThrow("FIELD_PAGE");
});

// Task 87 (EN175), fix round 1 (I2): every hand-off of a signer's place is printed under that signer, oldest first, naming who it went from
// and to, who did it and why; each event of an earlier person carries the address it was for, so their consent and device are never read
// as the current signer's
test("the certificate names each hand-off from and to, and marks the earlier person's events", async () => {
  const handoffs = [
    { at: new Date("2026-10-14T15:00:00Z"), fromName: "Ann Lee", fromEmail: "ann@example.com", toName: "Jo Lane", toEmail: "jo@example.com", byName: "Ann Lee", reason: "Jo signs contracts for us" },
    { at: new Date("2026-10-14T16:00:00Z"), fromName: "Jo Lane", fromEmail: "jo@example.com", toName: "Kim Park", toEmail: "kim@example.com", byName: "Mia Owner", reason: "Jo is away" },
  ];
  const at = (minute: number) => new Date(Date.UTC(2026, 9, 14, 14, minute)).toISOString();
  const events: CertificateEvent[] = [
    { kind: "consented", at: at(1), ip: "203.0.113.9", userAgent: "Ann Browser", email: "ann@example.com" },
    { kind: "handed_off", at: at(2), ip: "203.0.113.9", userAgent: "Ann Browser", email: "ann@example.com" },
    { kind: "sent", at: at(3), ip: null, userAgent: null, email: "Kim@Example.com" },
    { kind: "consented", at: at(4), ip: "198.51.100.4", userAgent: "Kim Browser", email: "kim@example.com" },
  ];
  const lines = certificateLines({ ...(await input({}, { name: "Kim Park", email: "kim@example.com", handoffs, events })), pages: 3 });
  const text = lines.join("\n");
  expect(text).toContain("Handed from Ann Lee <ann@example.com> to Jo Lane <jo@example.com> by Ann Lee: Jo signs contracts for us (2026-10-14 15:00:00 UTC)");
  expect(text).toContain("Handed from Jo Lane <jo@example.com> to Kim Park <kim@example.com> by Mia Owner: Jo is away (2026-10-14 16:00:00 UTC)");
  expect(lines.findIndex((l) => l.startsWith("Handed from Ann"))).toBeLessThan(lines.findIndex((l) => l.startsWith("Handed from Jo")));
  expect(lines.findIndex((l) => l.startsWith("Signer 1 (Client): Kim Park"))).toBeLessThan(lines.findIndex((l) => l.startsWith("Handed from Ann")));
  // the earlier person's events say whose they are; the current person's do not
  const ann = lines.filter((l) => l.includes("Ann Browser"));
  expect(ann).toHaveLength(2);
  for (const line of ann) expect(line).toMatch(/\| for ann@example\.com$/);
  expect(lines.find((l) => l.includes("Kim Browser"))).not.toContain("| for ");
  expect(lines.find((l) => l.includes("| Link sent |"))).not.toContain("| for "); // the same address, written differently
  expect(text).toContain("| Handed to someone else |");
  // a signer never handed on has no such line and no marks
  const plain = certificateLines({ ...(await input()), pages: 3 }).join("\n");
  expect(plain).not.toContain("Handed ");
  expect(plain).not.toContain("| for ");
});

test("Task ES-2a (item 8): the certificate says which identity check each signer passed and when, or that none was asked", async () => {
  const at = new Date("2026-11-22T15:04:05.000Z");
  const lines = async (one: Partial<Signer>) => certificateLines({ ...(await input({}, one)), pages: 1 }).join("\n");
  expect(await lines({ identity: { check: "access_code", at } })).toContain("Identity check: an access code the sender gave them, passed 2026-11-22 15:04:05 UTC");
  expect(await lines({ email: "ann@example.com", identity: { check: "email_code", at } })).toContain("Identity check: a code emailed to ann@example.com, passed 2026-11-22 15:04:05 UTC");
  expect(await lines({ identity: null })).toContain("Identity check: none, the emailed link alone");
  expect(await lines({ inPersonHost: "mia@example.com", identity: { check: "email_code", at } })).toContain(
    "Identity check: not asked, signed in person on the business's device with the host present",
  );
  const portal: CertificateEvent = { kind: "portal", at: at.toISOString(), ip: null, userAgent: null, email: null };
  expect(await lines({ events: [portal] })).toContain("Identity check: not asked, signed in the applicant's own portal");
  expect(await lines({ events: [{ ...portal, kind: "identity_passed" }] })).toContain("Identity check passed");
});

test("ES-2a fix round 1 (item 1): a portal signature says the emailed code it passed, and that it was signed in the portal", async () => {
  const at = new Date("2026-11-22T15:04:05.000Z");
  const lines = async (one: Partial<Signer>) => certificateLines({ ...(await input({}, one)), pages: 1 }).join("\n");
  const sent: CertificateEvent = { kind: "sent", at: at.toISOString(), ip: null, userAgent: null, email: "ann@example.com" };
  const portal: CertificateEvent = { ...sent, kind: "portal", email: null };
  // a new portal request (its first event the portal's) and one staff emailed first (sent, then portal): both say what really happened
  for (const events of [[portal], [sent, portal]]) {
    const text = await lines({ email: "ann@example.com", events, identity: { check: "email_code", at, portal: true } });
    expect(text).toContain("Identity check: a code emailed to ann@example.com, passed 2026-11-22 15:04:05 UTC, signed in the applicant's own portal");
    expect(text).toContain("Signed through the applicant's own portal");
  }
  // a request staff emailed and the portal signed before the code was asked there: never "the emailed link alone"
  expect(await lines({ events: [sent, portal], identity: null })).toContain("Identity check: not asked, signed in the applicant's own portal");
});
