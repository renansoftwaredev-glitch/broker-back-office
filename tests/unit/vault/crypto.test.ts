import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import {
  fromBase64,
  generateDataKey,
  SEAL_VERSION,
  seal,
  toBase64,
  unseal,
  unwrapKey,
  VaultCryptoError,
  wrapKey,
} from "@/lib/vault/crypto";

// Every key here is made by the test itself; nothing reads .env.local.
const text = new TextEncoder().encode("Bank statement, March: account ending 6789");
const flip = (sealed: Uint8Array, at: number) => {
  const copy = sealed.slice();
  copy[at] = (copy[at] ?? 0) ^ 0x01;
  return copy;
};

describe("seal and unseal", () => {
  test("seal then unseal returns the bytes, and each seal uses a new IV", async () => {
    const key = generateDataKey();
    const a = await seal(key, text);
    const b = await seal(key, text);
    expect(a[0]).toBe(SEAL_VERSION);
    expect(a.length).toBe(1 + 12 + text.length + 16); // version, IV, ciphertext, tag
    expect(toBase64(a.subarray(1, 13))).not.toBe(toBase64(b.subarray(1, 13)));
    expect(toBase64(a)).not.toBe(toBase64(b));
    expect(await unseal(key, a)).toEqual(text);
    expect(await unseal(key, b)).toEqual(text);
  });

  test("an empty file seals and unseals", async () => {
    const key = generateDataKey();
    expect(await unseal(key, await seal(key, new Uint8Array(0)))).toEqual(new Uint8Array(0));
  });

  test("a wrong key or one changed byte cannot decrypt", async () => {
    const key = generateDataKey();
    const otherKey = generateDataKey();
    const sealed = await seal(key, text);
    await expect(unseal(otherKey, sealed)).rejects.toThrow("cannot decrypt");
    await expect(unseal(key, flip(sealed, 20))).rejects.toThrow("cannot decrypt"); // ciphertext
    await expect(unseal(key, flip(sealed, 0))).rejects.toThrow("cannot decrypt"); // version byte
    await expect(unseal(key, flip(sealed, 5))).rejects.toThrow("cannot decrypt"); // IV
    await expect(unseal(key, flip(sealed, sealed.length - 1))).rejects.toThrow("cannot decrypt"); // tag
    await expect(unseal(key, sealed)).resolves.toEqual(text); // the original still opens
  });

  test("truncated or short input cannot decrypt", async () => {
    const key = generateDataKey();
    const sealed = await seal(key, text);
    for (const cut of [sealed.subarray(0, sealed.length - 1), sealed.subarray(0, 29), sealed.subarray(0, 13), new Uint8Array(0)]) {
      await expect(unseal(key, cut)).rejects.toThrow("cannot decrypt");
    }
    await expect(unseal(key, sealed.subarray(1))).rejects.toThrow("cannot decrypt"); // version byte dropped
  });

  test("the failure is a VaultCryptoError whose message holds no key or plain text", async () => {
    const key = generateDataKey();
    const error = await unseal(generateDataKey(), await seal(key, text)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(VaultCryptoError);
    expect((error as Error).message).toBe("cannot decrypt");
  });

  test("the version byte is GCM additional data: a blob sealed without it cannot decrypt", async () => {
    // Raw AES-GCM with no additional data, then the 0x01 + IV header in front: right key, right IV, right tag for no AAD.
    const key = generateDataKey();
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const raw = await globalThis.crypto.subtle.importKey("raw", new Uint8Array(key), "AES-GCM", false, ["encrypt"]);
    const body = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: "AES-GCM", iv }, raw, text));
    const blob = new Uint8Array([SEAL_VERSION, ...iv, ...body]);
    await expect(unseal(key, blob)).rejects.toThrow("cannot decrypt");
  });

  test("a context binds the blob to its row: sealed with context A, it opens only with A", async () => {
    const key = generateDataKey();
    const a = new TextEncoder().encode("document:41:bank_statement");
    const b = new TextEncoder().encode("document:42:bank_statement");
    const sealed = await seal(key, text, a);
    expect(await unseal(key, sealed, a)).toEqual(text);
    await expect(unseal(key, sealed, b)).rejects.toThrow("cannot decrypt");
    await expect(unseal(key, sealed)).rejects.toThrow("cannot decrypt");
    await expect(unseal(key, await seal(key, text), a)).rejects.toThrow("cannot decrypt");
  });

  test("no context on both sides opens", async () => {
    const key = generateDataKey();
    expect(await unseal(key, await seal(key, text))).toEqual(text);
    expect(await unseal(key, await seal(key, text, new Uint8Array(0)))).toEqual(text);
  });

  test("a key that is not 32 bytes is refused, so a 16-byte key never means AES-128", async () => {
    const short = generateDataKey().subarray(0, 16);
    await expect(seal(short, text)).rejects.toThrow(VaultCryptoError);
    await expect(seal(new Uint8Array(33), text)).rejects.toThrow(VaultCryptoError);
    await expect(unseal(short, await seal(generateDataKey(), text))).rejects.toThrow(VaultCryptoError);
  });
});

describe("data keys and the KEK", () => {
  test("generateDataKey gives 32 fresh random bytes", () => {
    const a = generateDataKey();
    expect(a).toBeInstanceOf(Uint8Array);
    expect(a.length).toBe(32);
    expect(toBase64(a)).not.toBe(toBase64(generateDataKey()));
  });

  test("a wrapped data key unwraps only with its KEK", async () => {
    const kek = generateDataKey();
    const dataKey = generateDataKey();
    const wrapped = await wrapKey(kek, dataKey);
    expect(wrapped[0]).toBe(SEAL_VERSION);
    expect(toBase64(wrapped)).not.toContain(toBase64(dataKey));
    const unwrapped = await unwrapKey(kek, wrapped);
    expect(unwrapped).toEqual(dataKey);
    await expect(unwrapKey(generateDataKey(), wrapped)).rejects.toThrow("cannot decrypt");
    await expect(unwrapKey(kek, flip(wrapped, 20))).rejects.toThrow("cannot decrypt");
    expect(await unseal(unwrapped, await seal(dataKey, text))).toEqual(text);
  });

  test("a wrapped key sealed with a context unwraps only with that context", async () => {
    const kek = generateDataKey();
    const dataKey = generateDataKey();
    const row = new TextEncoder().encode("value:7:ssn");
    const wrapped = await wrapKey(kek, dataKey, row);
    expect(await unwrapKey(kek, wrapped, row)).toEqual(dataKey);
    await expect(unwrapKey(kek, wrapped, new TextEncoder().encode("value:8:ssn"))).rejects.toThrow("cannot decrypt");
  });
});

describe("without WebCrypto (a plain http page)", () => {
  const message = "Secure upload needs a secure (https) connection.";

  test.each([
    ["no crypto at all", undefined],
    ["crypto without subtle", { getRandomValues: (a: Uint8Array) => a }],
  ])("%s gives a plain-words error, not a TypeError", async (_, stub) => {
    const key = generateDataKey();
    const sealed = await seal(key, text);
    vi.stubGlobal("crypto", stub);
    try {
      expect(() => generateDataKey()).toThrow(message);
      await expect(seal(key, text)).rejects.toThrow(message);
      await expect(unseal(key, sealed)).rejects.toThrow(message);
      await expect(seal(key, text)).rejects.toBeInstanceOf(VaultCryptoError);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(await unseal(key, sealed)).toEqual(text);
  });
});

describe("base64", () => {
  test("every byte value round-trips", () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    expect(fromBase64(toBase64(all))).toEqual(all);
    expect(toBase64(new Uint8Array(0))).toBe("");
  });

  test("a large buffer round-trips", () => {
    const big = Uint8Array.from({ length: 200_000 }, (_, i) => (i * 31) % 256);
    expect(fromBase64(toBase64(big))).toEqual(big);
  });

  test("Postgres encode(..., 'base64') line breaks are accepted", () => {
    const all = Uint8Array.from({ length: 120 }, (_, i) => i);
    const wrappedLines = toBase64(all).replace(/(.{76})/g, "$1\n");
    expect(wrappedLines).toContain("\n");
    expect(fromBase64(wrappedLines)).toEqual(all);
  });

  test("text that is not base64 is refused", () => {
    expect(() => fromBase64("not base64!")).toThrow(VaultCryptoError);
    expect(() => fromBase64("abcde")).toThrow(VaultCryptoError);
  });
});

test("crypto.ts imports nothing, so the browser bundle can use it (WebCrypto through globalThis only)", () => {
  const source = readFileSync(new URL("../../../src/lib/vault/crypto.ts", import.meta.url), "utf8");
  expect(source).not.toMatch(/^\s*import\s/m);
  expect(source).not.toMatch(/\brequire\(|node:|\bBuffer\b/);
  expect(source).not.toMatch(/console\./);
});
