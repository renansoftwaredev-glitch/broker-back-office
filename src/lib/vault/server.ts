import "server-only";
import { fail } from "@/lib/actions/result";
import { VAULT_URL_SECONDS } from "@/lib/funding/thresholds";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { fromBase64, generateDataKey, unwrapKey, wrapKey } from "./crypto";

// The vault's server half (spec §6, ruling 54): the key-encryption key and Storage. The KEK lives only in the server's environment, never
// in the database or a browser. Storage is reached with the service role because the vault bucket has no policy: every object goes in
// through a signed upload URL and out through a 60-second signed URL, issued here only after the database has checked and logged the
// caller. Nothing here logs a key, a path's contents or a value.

// The KEKs by the kek_version stored beside each wrapped key: an allow-list, so a stored version can only pick one of these and never
// names an environment variable itself. A new KEK (rotation) is a new line here.
const KEKS = { v1: () => process.env.VAULT_KEK_V1 } as const;
type KekVersion = keyof typeof KEKS;

// The KEK of `version` ("v1" for new keys): base64, exactly 32 bytes. The error never carries the value.
export function kek(version = "v1"): { version: KekVersion; key: Uint8Array } {
  if (!Object.hasOwn(KEKS, version)) throw new Error("Unknown vault key version");
  const raw = KEKS[version as KekVersion]();
  let key: Uint8Array | null = null;
  try {
    key = raw ? fromBase64(raw) : null;
  } catch {
    key = null; // not base64
  }
  if (key?.length !== 32) throw new Error("VAULT_KEK_V1 is missing or not 32 bytes");
  return { version: version as KekVersion, key };
}

// A new data key for one item, and the same key wrapped with the current KEK (what the database keeps).
export async function newWrappedKey(): Promise<{ dataKey: Uint8Array; wrapped: Uint8Array; version: string }> {
  const { version, key } = kek();
  const dataKey = generateDataKey();
  return { dataKey, wrapped: await wrapKey(key, dataKey), version };
}

// The data key inside a wrapped key, with the KEK its stored version names.
export const openDataKey = (wrapped: Uint8Array, version: string): Promise<Uint8Array> => unwrapKey(kek(version).key, wrapped);

// ---------------------------------------------------------------- Storage

const bucket = () => createAdminSupabase().storage.from("vault");

// A vault object's path is "<client id>/<uuid>" (vault_document_begin). Anything else, another client's folder included, is refused
// before Storage is called (here and in the disposal, dispose.ts).
export function checkPath(clientId: number, path: string) {
  if (!Number.isSafeInteger(clientId) || clientId < 1 || !new RegExp(`^${clientId}/[0-9a-f-]{36}$`).test(path)) {
    throw new Error("Vault path outside the client");
  }
}

// Storage's own error text stays out of the result; only its HTTP status goes to the log.
function storageFailure(what: string, error: object) {
  console.error(`vault storage: could not ${what}`, { status: "status" in error ? error.status : undefined });
  return fail("Could not reach the file store. Please try again.");
}

// A signed upload URL for the path, and its token (valid for 2 hours, Storage's fixed lifetime). The browser uploads the sealed file with
// the token (the vault panel) or straight to the URL (the document link page, which loads no Storage client).
export async function signedUpload(clientId: number, path: string): Promise<{ path: string; uploadToken: string; url: string }> {
  checkPath(clientId, path);
  const { data, error } = await bucket().createSignedUploadUrl(path);
  if (error) throw storageFailure("sign an upload", error);
  return { path: data.path, uploadToken: data.token, url: data.signedUrl };
}

// A download URL for the path that works for VAULT_URL_SECONDS (60). The object behind it is sealed; the browser unseals it.
export async function signedDownload(clientId: number, path: string): Promise<string> {
  checkPath(clientId, path);
  const { data, error } = await bucket().createSignedUrl(path, VAULT_URL_SECONDS);
  if (error) throw storageFailure("sign a download", error);
  return data.signedUrl;
}

// Whether the upload has arrived.
export async function objectExists(clientId: number, path: string): Promise<boolean> {
  checkPath(clientId, path);
  const { data } = await bucket().exists(path);
  return data === true;
}
