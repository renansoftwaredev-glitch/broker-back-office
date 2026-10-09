// Vault encryption, the same module in the browser and on the server: WebCrypto through globalThis.crypto only, no imports.
//
// A sealed item is [SEAL_VERSION] || a 12-byte random IV || AES-256-GCM ciphertext and its 16-byte tag. The GCM additional
// data is the input's own version byte followed by the optional context, so a changed version byte fails the tag, and a
// later format can be told apart. The context (ruling FR19: the vault row's id and class) binds a blob to its row: sealed
// with one context, it opens only with the same one, so it cannot be swapped onto another row.
// A data key is wrapped by sealing it with the KEK; which KEK did it is stored beside the wrapped key (kek_version, "v1" =
// VAULT_KEK_V1), so the KEK can rotate. Nothing here logs, and errors never carry a key or plain text.

export class VaultCryptoError extends Error {
  name = "VaultCryptoError";
}

export const SEAL_VERSION = 1;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEAD_BYTES = 1 + IV_BYTES;

// WebCrypto's subtle half exists only on https pages (and localhost); on plain http it is missing.
function webCrypto(): Crypto {
  const crypto = globalThis.crypto as Crypto | undefined;
  if (!crypto?.subtle) throw new VaultCryptoError("Secure upload needs a secure (https) connection.");
  return crypto;
}

// WebCrypto takes ArrayBuffer-backed views; a Uint8Array over a SharedArrayBuffer is refused by WebCrypto itself.
const view = (bytes: Uint8Array) => bytes as Uint8Array<ArrayBuffer>;

function additionalData(version: Uint8Array, context: Uint8Array): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(version.length + context.length);
  data.set(version);
  data.set(context, version.length);
  return data;
}

export const generateDataKey = (): Uint8Array => webCrypto().getRandomValues(new Uint8Array(KEY_BYTES));

async function aesKey(key: Uint8Array): Promise<CryptoKey> {
  const { subtle } = webCrypto();
  // importKey would take 16 bytes as AES-128, so the length is checked here.
  if (key.length !== KEY_BYTES) throw new VaultCryptoError("key must be 32 bytes");
  return subtle.importKey("raw", view(key), "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function seal(key: Uint8Array, plain: Uint8Array, context: Uint8Array = new Uint8Array(0)): Promise<Uint8Array> {
  const cryptoKey = await aesKey(key);
  const sealed = new Uint8Array(HEAD_BYTES + plain.length + TAG_BYTES);
  sealed[0] = SEAL_VERSION;
  // A fresh random IV for every seal, never reused. Each data key seals one item and the KEK wraps one key per item, far
  // below the 2^32 random-IV seals NIST SP 800-38D allows one key.
  const iv = webCrypto().getRandomValues(sealed.subarray(1, HEAD_BYTES));
  const aad = additionalData(sealed.subarray(0, 1), context);
  sealed.set(new Uint8Array(await webCrypto().subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, cryptoKey, view(plain))), HEAD_BYTES);
  return sealed;
}

// Throws VaultCryptoError("cannot decrypt") for a wrong key or context, any changed byte, an unknown version or a cut-short input.
export async function unseal(key: Uint8Array, sealed: Uint8Array, context: Uint8Array = new Uint8Array(0)): Promise<Uint8Array> {
  const cryptoKey = await aesKey(key);
  if (sealed.length < HEAD_BYTES + TAG_BYTES || sealed[0] !== SEAL_VERSION) throw new VaultCryptoError("cannot decrypt");
  const iv = view(sealed.subarray(1, HEAD_BYTES));
  const aad = additionalData(sealed.subarray(0, 1), context);
  try {
    return new Uint8Array(await webCrypto().subtle.decrypt({ name: "AES-GCM", iv, additionalData: aad }, cryptoKey, view(sealed.subarray(HEAD_BYTES))));
  } catch {
    throw new VaultCryptoError("cannot decrypt");
  }
}

export const wrapKey = (kek: Uint8Array, dataKey: Uint8Array, context?: Uint8Array): Promise<Uint8Array> => seal(kek, dataKey, context);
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
