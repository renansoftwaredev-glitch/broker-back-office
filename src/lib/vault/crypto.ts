// Vault encryption, the same module in the browser and on the server: WebCrypto through globalThis.crypto only, no imports.
//
// A sealed item is [SEAL_VERSION] || a 12-byte random IV || AES-256-GCM ciphertext and its 16-byte tag. The version byte is
// also the GCM additional data, so it cannot be changed without failing the tag, and a later format can be told apart.
// A data key is wrapped by sealing it with the KEK; which KEK did it is stored beside the wrapped key (kek_version, "v1" =
// VAULT_KEK_V1), so the KEK can rotate. Nothing here logs, and errors never carry a key or plain text.

export class VaultCryptoError extends Error {
  name = "VaultCryptoError";
}

export const SEAL_VERSION = 1;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER = Uint8Array.of(SEAL_VERSION);
const subtle = () => globalThis.crypto.subtle;

// WebCrypto takes ArrayBuffer-backed views; a Uint8Array over a SharedArrayBuffer is refused by WebCrypto itself.
const view = (bytes: Uint8Array) => bytes as Uint8Array<ArrayBuffer>;

export const generateDataKey = (): Uint8Array => globalThis.crypto.getRandomValues(new Uint8Array(KEY_BYTES));

async function aesKey(key: Uint8Array): Promise<CryptoKey> {
  // importKey would take 16 bytes as AES-128, so the length is checked here.
  if (key.length !== KEY_BYTES) throw new VaultCryptoError("key must be 32 bytes");
  return subtle().importKey("raw", view(key), "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function seal(key: Uint8Array, plain: Uint8Array): Promise<Uint8Array> {
  const cryptoKey = await aesKey(key);
  // A fresh random IV for every seal, never reused. Each data key seals one item and the KEK wraps one key per item, far
  // below the 2^32 random-IV seals NIST SP 800-38D allows one key.
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const body = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv, additionalData: HEADER }, cryptoKey, view(plain)));
  const sealed = new Uint8Array(HEADER.length + IV_BYTES + body.length);
  sealed.set(HEADER);
  sealed.set(iv, HEADER.length);
  sealed.set(body, HEADER.length + IV_BYTES);
  return sealed;
}

// Throws VaultCryptoError("cannot decrypt") for a wrong key, any changed byte, an unknown version or a cut-short input.
export async function unseal(key: Uint8Array, sealed: Uint8Array): Promise<Uint8Array> {
  const cryptoKey = await aesKey(key);
  if (sealed.length < HEADER.length + IV_BYTES + TAG_BYTES || sealed[0] !== SEAL_VERSION) throw new VaultCryptoError("cannot decrypt");
  const iv = view(sealed.subarray(HEADER.length, HEADER.length + IV_BYTES));
  try {
    return new Uint8Array(
      await subtle().decrypt({ name: "AES-GCM", iv, additionalData: HEADER }, cryptoKey, view(sealed.subarray(HEADER.length + IV_BYTES))),
    );
  } catch {
    throw new VaultCryptoError("cannot decrypt");
  }
}

export const wrapKey = (kek: Uint8Array, dataKey: Uint8Array): Promise<Uint8Array> => seal(kek, dataKey);
export const unwrapKey = unseal;

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

// Line breaks and spaces are skipped (atob's rule), so Postgres encode(..., 'base64') output reads as is.
export function fromBase64(text: string): Uint8Array {
  let binary: string;
  try {
    binary = atob(text);
  } catch {
    throw new VaultCryptoError("not base64");
  }
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}
