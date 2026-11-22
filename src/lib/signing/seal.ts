import "server-only";
import { createHash, createSign, generateKeyPairSync, randomBytes } from "node:crypto";
import { PDFArray, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString } from "@pdfme/pdf-lib";
import { SignPdf } from "@signpdf/signpdf";
import { DEFAULT_BYTE_RANGE_PLACEHOLDER, Signer, SUBFILTER_ETSI_CADES_DETACHED } from "@signpdf/utils";
import forge from "node-forge";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { seal, unseal } from "@/lib/vault/crypto";
import { newWrappedKey, openDataKey } from "@/lib/vault/server";
import { bytea } from "./store";

// The signed copy's seal (Task ES-2a, item 1): a PAdES baseline signature over the whole finished file (B-B; B-T when SEAL_TIMESTAMP_URL
// names an RFC 3161 time-stamping service), so any PDF reader shows whether the file changed after it was signed. It is made last, over
// the copy with its certificate, and the stored signed_sha256 is the sealed file's.
// The key: SEAL_P12_BASE64 (with SEAL_P12_PASSWORD), a certificate from a certificate authority, when Renan adds one (readers then show the
// name as verified); else the install's own RSA key and self-signed certificate, made on first use. Its private key is sealed with a data
// key the vault's KEK wraps (newWrappedKey, as every vault file), never derived from an auth secret, and only the server, which holds the
// KEK, can open it: the database keeps it in private.signing_seal_keys, reached through two service-role functions.
// The CMS signature, the time-stamp request and the certificate follow SignuDoc's src/lib/services/pdf-seal.ts (MIT, Copyright (c) 2026
// Nyllon Software); the placeholder follows @signpdf/placeholder-pdf-lib (MIT, Copyright (c) 2019 The Authors, github.com/vbuch/node-signpdf), written for
// @pdfme/pdf-lib (THIRD_PARTY_NOTICES.md).

const asn1 = forge.asn1;
const OID = {
  contentType: "1.2.840.113549.1.9.3",
  data: "1.2.840.113549.1.7.1",
  messageDigest: "1.2.840.113549.1.9.4",
  sha256: "2.16.840.1.101.3.4.2.1",
  sha256WithRsa: "1.2.840.113549.1.1.11",
  signedData: "1.2.840.113549.1.7.2",
  signingCertificateV2: "1.2.840.113549.1.9.16.2.47",
  timeStampToken: "1.2.840.113549.1.9.16.2.14",
  tstInfo: "1.2.840.113549.1.9.16.1.4",
} as const;

const SIGNATURE_BYTES = 24_576; // room for the CMS, a certificate chain and a time-stamp token
const TIMESTAMP_MS = 10_000;
const KEY_CONTEXT = new TextEncoder().encode("signing-seal-key");

export type SealIdentity = { certificateChainPem: string[]; privateKeyPem: string };

// ---------------------------------------------------------------- the CMS signature

const oid = (value: string) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OID, false, asn1.oidToDer(value).getBytes());
const seq = (values: forge.asn1.Asn1[]) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, values);
const set = (values: forge.asn1.Asn1[]) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, values);
const octets = (binary: string) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, binary);
const integer = (binary: string) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.INTEGER, false, binary);
const nothing = () => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.NULL, false, "");
const tagged = (tag: number, values: forge.asn1.Asn1[]) => asn1.create(asn1.Class.CONTEXT_SPECIFIC, tag, true, values);
const attribute = (type: string, value: forge.asn1.Asn1) => seq([oid(type), set([value])]);
const der = (value: forge.asn1.Asn1) => asn1.toDer(value).getBytes();
// fromDer reads bit strings as they are (forge takes an options object here; its type names only the old boolean)
const KEEP_BITS = { decodeBitStrings: false } as unknown as boolean;

// The issuer Name exactly as the certificate encodes it (RFC 5280 4.1): [0] version is optional, then serial, signature, issuer.
function issuerOf(certificate: forge.asn1.Asn1): forge.asn1.Asn1 {
  const fields = (certificate.value as forge.asn1.Asn1[])[0]!.value as forge.asn1.Asn1[];
  return fields[(fields[0]!.tagClass === asn1.Class.CONTEXT_SPECIFIC ? 1 : 0) + 2]!;
}

/** A detached CAdES SignedData over `content` (signing-certificate-v2, content type and digest signed; a time-stamp token unsigned). */
export async function cadesSignature(content: Uint8Array, identity: SealIdentity, timestampUrl: string | null): Promise<Uint8Array> {
  if (identity.certificateChainPem.length === 0) throw new Error("The seal has no certificate.");
  // the certificates byte for byte as issued: re-encoding through forge's parsed form can change a non-ASCII name
  const chain = identity.certificateChainPem.map((pem) => asn1.fromDer(forge.pem.decode(pem)[0]!.body, KEEP_BITS));
  const certificate = forge.pki.certificateFromPem(identity.certificateChainPem[0]!);
  const contentDigest = createHash("sha256").update(content).digest();
  const certificateDigest = createHash("sha256").update(Buffer.from(der(chain[0]!), "binary")).digest();
  const signed = [
    attribute(OID.contentType, oid(OID.data)),
    attribute(OID.messageDigest, octets(contentDigest.toString("binary"))),
    attribute(OID.signingCertificateV2, seq([seq([seq([octets(certificateDigest.toString("binary"))])])])), // ESSCertIDv2, SHA-256
  ];
  const signer = createSign("sha256");
  signer.update(Buffer.from(der(set(signed)), "binary")); // the signature covers the attributes as a SET (RFC 5652 5.4)
  const value = signer.sign(identity.privateKeyPem);
  const unsigned = timestampUrl ? [attribute(OID.timeStampToken, await timestampToken(value, timestampUrl))] : [];
  const signerInfo = seq([
    integer(String.fromCharCode(1)),
    seq([issuerOf(chain[0]!), integer(forge.util.hexToBytes(certificate.serialNumber))]),
    seq([oid(OID.sha256), nothing()]),
    tagged(0, signed),
    seq([oid(OID.sha256WithRsa), nothing()]),
    octets(value.toString("binary")),
    ...(unsigned.length > 0 ? [tagged(1, unsigned)] : []),
  ]);
  const signedData = seq([integer(String.fromCharCode(1)), set([seq([oid(OID.sha256), nothing()])]), seq([oid(OID.data)]), tagged(0, chain), set([signerInfo])]);
  return new Uint8Array(Buffer.from(der(seq([oid(OID.signedData), tagged(0, [signedData])])), "binary"));
}

// An RFC 3161 token over the signature value, checked to answer this request (its imprint and nonce, RFC 3161 2.4.2).
async function timestampToken(signatureValue: Buffer, url: string): Promise<forge.asn1.Asn1> {
  const imprint = createHash("sha256").update(signatureValue).digest();
  const nonce = randomBytes(8);
  nonce[0] = nonce[0]! & 0x7f;
  const request = seq([
    integer(String.fromCharCode(1)),
    seq([seq([oid(OID.sha256), nothing()]), octets(imprint.toString("binary"))]),
    integer(nonce.toString("binary")),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.BOOLEAN, false, String.fromCharCode(0xff)), // certReq
  ]);
  const response = await fetch(url, {
    method: "POST",
    body: Buffer.from(der(request), "binary"),
    headers: { "content-type": "application/timestamp-query" },
    signal: AbortSignal.timeout(TIMESTAMP_MS),
  });
  if (!response.ok) throw new Error(`The time-stamping service answered ${response.status}.`);
  const parts = asn1.fromDer(Buffer.from(await response.arrayBuffer()).toString("binary"), KEEP_BITS).value as forge.asn1.Asn1[];
  const status = (parts[0]?.value as forge.asn1.Asn1[] | undefined)?.[0]?.value;
  const granted = typeof status === "string" ? status.charCodeAt(status.length - 1) : -1;
  if ((granted !== 0 && granted !== 1) || !parts[1]) throw new Error("The time-stamping service refused the request.");
  const token = parts[1];
  // ContentInfo { type, [0] SignedData { version, digests, encapContentInfo { type, [0] OCTET STRING TSTInfo } } }
  const encapsulated = ((token.value as forge.asn1.Asn1[])[1]!.value as forge.asn1.Asn1[])[0]!.value as forge.asn1.Asn1[];
  const [type, content] = encapsulated[2]!.value as forge.asn1.Asn1[];
  if (asn1.derToOid(type!.value as string) !== OID.tstInfo) throw new Error("not a TSTInfo");
  const info = asn1.fromDer(((content!.value as forge.asn1.Asn1[])[0]!.value as string), KEEP_BITS).value as forge.asn1.Asn1[];
  const hashed = (info[2]!.value as forge.asn1.Asn1[])[1]!.value as string;
  const theirs = info.slice(5).find((f) => f.tagClass === asn1.Class.UNIVERSAL && f.type === asn1.Type.INTEGER)?.value as string | undefined;
  const bare = (bytes: string) => bytes.replace(/^\x00+/, "");
  if (hashed !== imprint.toString("binary") || theirs === undefined || bare(theirs) !== bare(nonce.toString("binary"))) {
    throw new Error("The time-stamping service sent a token that does not answer this request.");
  }
  return token;
}

class CadesSigner extends Signer {
  constructor(private readonly identity: SealIdentity, private readonly timestampUrl: string | null) {
    super();
  }
  async sign(content: Buffer): Promise<Buffer> {
    return Buffer.from(await cadesSignature(new Uint8Array(content), this.identity, this.timestampUrl));
  }
}

// ---------------------------------------------------------------- the placeholder and the sealed file

const text = (value: string) => (/^[\x20-\x7e]*$/.test(value) ? PDFString.of(value) : PDFHexString.fromText(value));

/** The PDF with a CAdES seal over all of it (an invisible signature field on its last page). Nothing may change the file after this. */
export async function sealPdf(bytes: Uint8Array, identity: SealIdentity, { name, reason, timestampUrl }: { name: string; reason: string; timestampUrl: string | null }): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const page = doc.getPage(doc.getPageCount() - 1);
  const signingTime = new Date();
  const range = PDFArray.withContext(doc.context);
  range.push(PDFNumber.of(0));
  for (let i = 0; i < 3; i += 1) range.push(PDFName.of(DEFAULT_BYTE_RANGE_PLACEHOLDER));
  const signature = doc.context.register(
    doc.context.obj({
      Type: "Sig",
      Filter: "Adobe.PPKLite",
      SubFilter: SUBFILTER_ETSI_CADES_DETACHED,
      ByteRange: range,
      Contents: PDFHexString.of("0".repeat(SIGNATURE_BYTES * 2)),
      Reason: text(reason),
      M: PDFString.fromDate(signingTime),
      Name: text(name),
      Prop_Build: { Filter: { Name: "Adobe.PPKLite" } },
    }),
  );
  const widget = doc.context.register(
    doc.context.obj({ Type: "Annot", Subtype: "Widget", FT: "Sig", Rect: [0, 0, 0, 0], V: signature, T: PDFString.of("Seal"), F: 4, P: page.ref }),
  );
  page.node.set(PDFName.of("Annots"), doc.context.obj([widget]));
  doc.catalog.set(PDFName.of("AcroForm"), doc.context.obj({ SigFlags: 3, Fields: [widget] })); // signatures exist, append only
  const unsigned = await doc.save({ useObjectStreams: false });
  try {
    return new Uint8Array(await new SignPdf().sign(Buffer.from(unsigned), new CadesSigner(identity, timestampUrl), signingTime));
  } catch (caught) {
    if (!timestampUrl) throw caught;
    // a time-stamping service that is down never stops a signing: the copy is sealed, only without the independent time (B-B)
    console.error("signing seal: time-stamping failed, sealed without it", { message: caught instanceof Error ? caught.message.slice(0, 120) : "UNEXPECTED" });
    return new Uint8Array(await new SignPdf().sign(Buffer.from(unsigned), new CadesSigner(identity, null), signingTime));
  }
}

// ---------------------------------------------------------------- the key

/** A self-signed certificate for the key: it proves only that this key sealed the file, which is what tamper evidence needs. */
export function selfSigned(privateKeyPem: string, publicKeyPem: string): SealIdentity {
  const certificate = forge.pki.createCertificate();
  const serial = randomBytes(16);
  serial[0] = serial[0]! & 0x7f;
  certificate.serialNumber = serial.toString("hex");
  certificate.publicKey = forge.pki.publicKeyFromPem(publicKeyPem);
  certificate.validity.notBefore = new Date();
  certificate.validity.notAfter = new Date(Date.now() + 20 * 365.25 * 86_400_000);
  const subject = [{ name: "commonName", value: "Signed document seal" }];
  certificate.setSubject(subject);
  certificate.setIssuer(subject);
  certificate.setExtensions([
    { name: "basicConstraints", cA: false, critical: true },
    { name: "keyUsage", critical: true, digitalSignature: true, nonRepudiation: true },
    { name: "subjectKeyIdentifier" },
  ]);
  certificate.sign(forge.pki.privateKeyFromPem(privateKeyPem), forge.md.sha256.create());
  return { certificateChainPem: [forge.pki.certificateToPem(certificate)], privateKeyPem };
}

/** A PKCS#12 bundle from a certificate authority: its key and the certificate that matches it first, then the rest of its chain. */
export function fromPkcs12(p12: Uint8Array, passphrase: string): SealIdentity {
  const parsed = forge.pkcs12.pkcs12FromAsn1(asn1.fromDer(Buffer.from(p12).toString("binary")), false, passphrase);
  const bag = (type: string) => parsed.getBags({ bagType: type })[type] ?? [];
  const key = (bag(forge.pki.oids.pkcs8ShroudedKeyBag!)[0] ?? bag(forge.pki.oids.keyBag!)[0])?.key as forge.pki.rsa.PrivateKey | undefined;
  const certificates = bag(forge.pki.oids.certBag!).flatMap((b) => (b.cert ? [b.cert] : []));
  const own = key && certificates.find((c) => (c.publicKey as forge.pki.rsa.PublicKey).n.compareTo(key.n) === 0);
  if (!key || !own) throw new Error("SEAL_P12_BASE64 must hold one private key and its certificate.");
  return { certificateChainPem: [own, ...certificates.filter((c) => c !== own)].map((c) => forge.pki.certificateToPem(c)), privateKeyPem: forge.pki.privateKeyToPem(key) };
}

type KeyRow = { id: number; certificate_pem: string; sealed_key: string; wrapped_key: string; kek_version: string };
// PostgREST returns a bytea as "\x" and hex
const fromHex = (value: string) => new Uint8Array(Buffer.from(value.replace(/^\\x/, ""), "hex"));

async function opened(row: KeyRow): Promise<SealIdentity> {
  const dataKey = await openDataKey(fromHex(row.wrapped_key), row.kek_version);
  const pkcs8 = Buffer.from(await unseal(dataKey, fromHex(row.sealed_key), KEY_CONTEXT));
  return { certificateChainPem: [row.certificate_pem], privateKeyPem: `-----BEGIN PRIVATE KEY-----\n${pkcs8.toString("base64").replace(/.{64}/g, "$&\n").trimEnd()}\n-----END PRIVATE KEY-----\n` };
}

// The install's key from the database, made on first use. Two servers making it at once both store theirs through signing_seal_key_put,
// which keeps the first under a lock and hands it back to both.
async function installKey(admin: SupabaseClient<Database>): Promise<SealIdentity> {
  const current = await admin.rpc("signing_seal_key");
  if (current.error) throw Object.assign(new Error("Could not read the seal key"), { code: current.error.code });
  const row = (current.data as KeyRow[] | null)?.[0];
  if (row) return opened(row);
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
  const pkcs8 = privateKey.export({ type: "pkcs8", format: "der" });
  const identity = selfSigned(privateKey.export({ type: "pkcs8", format: "pem" }) as string, publicKey.export({ type: "spki", format: "pem" }) as string);
  const { dataKey, wrapped, version } = await newWrappedKey();
  const put = await admin.rpc("signing_seal_key_put", {
    p_certificate_pem: identity.certificateChainPem[0]!,
    p_sealed_key: bytea(await seal(dataKey, new Uint8Array(pkcs8), KEY_CONTEXT)),
    p_wrapped_key: bytea(wrapped),
    p_kek_version: version,
  });
  if (put.error) throw Object.assign(new Error("Could not store the seal key"), { code: put.error.code });
  const kept = (put.data as KeyRow[] | null)?.[0];
  if (!kept) throw new Error("The seal key was not stored");
  return opened(kept);
}

let cached: Promise<SealIdentity> | null = null;

/** The seal's key and certificate: SEAL_P12_BASE64 when set, else the install's own. Kept for the life of the server instance. */
export function sealIdentity(admin: SupabaseClient<Database>): Promise<SealIdentity> {
  if (!cached) {
    const p12 = process.env.SEAL_P12_BASE64?.trim();
    cached = p12 ? Promise.resolve(fromPkcs12(Buffer.from(p12, "base64"), process.env.SEAL_P12_PASSWORD ?? "")) : installKey(admin);
    cached.catch(() => (cached = null)); // a failure is tried again by the next signing
  }
  return cached;
}

/** The signed copy, sealed with the install's key (B-T with SEAL_TIMESTAMP_URL). */
export async function sealSigned(admin: SupabaseClient<Database>, bytes: Uint8Array, business: string): Promise<Uint8Array> {
  return sealPdf(bytes, await sealIdentity(admin), {
    name: business,
    reason: "Signed electronically; sealed so any later change shows",
    timestampUrl: process.env.SEAL_TIMESTAMP_URL?.trim() || null,
  });
}
