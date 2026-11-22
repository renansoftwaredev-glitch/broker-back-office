import { createHash, createVerify, generateKeyPairSync, X509Certificate } from "node:crypto";
import { PDFDict, PDFDocument, PDFName } from "@pdfme/pdf-lib";
import forge from "node-forge";
import { afterEach, expect, test, vi } from "vitest";
import { fromPkcs12, sealPdf, selfSigned } from "@/lib/signing/seal";
import { textToPdf } from "@/lib/signing/pdf";

// Task ES-2a (item 1): the seal is a PAdES B-B signature over the whole file. Each test checks it the way a reader does: the byte range
// covers the file but the signature, the CMS's message digest is that range's SHA-256, the signature verifies over the signed attributes
// with the certificate's key, and signing-certificate-v2 names that certificate.

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const identity = selfSigned(privateKey.export({ type: "pkcs8", format: "pem" }) as string, publicKey.export({ type: "spki", format: "pem" }) as string);
const OPTIONS = { name: "Łódź Plumbing & Heating", reason: "Signed electronically; sealed so any later change shows", timestampUrl: null };

afterEach(() => vi.unstubAllGlobals());

type Checked = { digestOk: boolean; signatureOk: boolean; certificateOk: boolean; subFilter: string; unsigned: boolean; covers: boolean };

// What a reader checks, from the file alone.
function check(file: Uint8Array): Checked {
  const text = Buffer.from(file).toString("latin1");
  const range = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(text)!.slice(1).map(Number) as [number, number, number, number];
  const signedBytes = Buffer.concat([Buffer.from(file.subarray(range[0], range[0] + range[1])), Buffer.from(file.subarray(range[2], range[2] + range[3]))]);
  const hex = text.slice(range[0] + range[1] + 1, range[2] - 1); // the CMS, then zeros padding the placeholder
  const cms = forge.asn1.fromDer(forge.util.hexToBytes(hex), { parseAllBytes: false } as unknown as boolean); // by its DER length: the CMS may end in a zero byte of its own
  const signedData = ((cms.value as forge.asn1.Asn1[])[1]!.value as forge.asn1.Asn1[])[0]!;
  const parts = signedData.value as forge.asn1.Asn1[];
  const certificates = parts[3]!.value as forge.asn1.Asn1[];
  const signerInfo = ((parts[4]!.value as forge.asn1.Asn1[])[0]!.value as forge.asn1.Asn1[]);
  const signedAttributes = signerInfo[3]!;
  const attribute = (oid: string) =>
    ((signedAttributes.value as forge.asn1.Asn1[]).find((a) => forge.asn1.derToOid((a.value as forge.asn1.Asn1[])[0]!.value as string) === oid)!.value as forge.asn1.Asn1[])[1]!;
  const digest = ((attribute("1.2.840.113549.1.9.4").value as forge.asn1.Asn1[])[0]!.value as string);
  const certificateDer = Buffer.from(forge.asn1.toDer(certificates[0]!).getBytes(), "binary");
  const essDigest = (((((attribute("1.2.840.113549.1.9.16.2.47").value as forge.asn1.Asn1[])[0]!.value as forge.asn1.Asn1[])[0]!.value as forge.asn1.Asn1[])[0]!.value as forge.asn1.Asn1[])[0]!.value as string);
  // the signature covers the attributes encoded as a SET (RFC 5652 5.4)
  const asSet = forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SET, true, signedAttributes.value as forge.asn1.Asn1[]);
  const verifier = createVerify("sha256");
  verifier.update(Buffer.from(forge.asn1.toDer(asSet).getBytes(), "binary"));
  const certificate = new X509Certificate(certificateDer);
  return {
    digestOk: Buffer.from(digest, "binary").equals(createHash("sha256").update(signedBytes).digest()),
    signatureOk: verifier.verify(certificate.publicKey, Buffer.from(signerInfo[5]!.value as string, "binary")),
    certificateOk: Buffer.from(essDigest, "binary").equals(createHash("sha256").update(certificateDer).digest()),
    subFilter: /\/SubFilter\s*\/([\w.]+)/.exec(text)![1]!,
    unsigned: signerInfo.length > 6,
    covers: range[0] === 0 && range[2] + range[3] === file.length,
  };
}

test("a sealed copy opens, and its PAdES signature verifies over the whole file but the signature itself", async () => {
  const sealed = await sealPdf(await textToPdf("Service agreement", "Terms.", "Acme"), identity, OPTIONS);
  const doc = await PDFDocument.load(sealed);
  expect(doc.getPageCount()).toBe(1);
  const form = doc.catalog.lookup(PDFName.of("AcroForm"), PDFDict);
  expect(form.get(PDFName.of("SigFlags"))?.toString()).toBe("3");
  expect(check(sealed)).toEqual({ digestOk: true, signatureOk: true, certificateOk: true, subFilter: "ETSI.CAdES.detached", unsigned: false, covers: true });
});

test("one changed byte in the sealed file no longer matches its seal", async () => {
  const sealed = await sealPdf(await textToPdf("Service agreement", "Terms.", "Acme"), identity, OPTIONS);
  const changed = sealed.slice();
  const at = Buffer.from(changed).toString("latin1").indexOf("/Title"); // the document information, inside the signed range
  expect(at).toBeGreaterThan(0);
  changed[at + 1] = "t".charCodeAt(0);
  expect(check(changed).digestOk).toBe(false);
});

test("a time-stamping service that is down never stops the seal: it is made without the time (B-B)", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const sealed = await sealPdf(await textToPdf("Service agreement", "Terms.", "Acme"), identity, { ...OPTIONS, timestampUrl: "https://tsa.example/" });
  expect(check(sealed)).toMatchObject({ digestOk: true, signatureOk: true, unsigned: false });
  expect(errors).toHaveBeenCalledWith("signing seal: time-stamping failed, sealed without it", expect.anything());
  expect(JSON.stringify(errors.mock.calls)).not.toContain("BEGIN"); // no key in the log
});

test("a certificate authority's PKCS#12 bundle is read as its key with its own certificate first", () => {
  const key = forge.pki.privateKeyFromPem(identity.privateKeyPem);
  const certificate = forge.pki.certificateFromPem(identity.certificateChainPem[0]!);
  const p12 = forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(key, [certificate], "secret", { algorithm: "3des" })).getBytes();
  const read = fromPkcs12(Buffer.from(p12, "binary"), "secret");
  expect(read.certificateChainPem[0]).toBe(identity.certificateChainPem[0]);
  expect(() => fromPkcs12(Buffer.from(p12, "binary"), "wrong")).toThrow();
});

test("the self-made certificate is for signing only, not a certificate authority", () => {
  const certificate = new X509Certificate(identity.certificateChainPem[0]!);
  expect(certificate.subject).toBe("CN=Signed document seal");
  expect(certificate.ca).toBe(false);
  expect(certificate.verify(certificate.publicKey)).toBe(true); // signed by its own key
});
